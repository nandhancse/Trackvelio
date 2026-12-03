const assert = require('node:assert/strict')
const { spawn, spawnSync } = require('node:child_process')
const { once } = require('node:events')
const { existsSync, mkdtempSync, realpathSync, rmSync } = require('node:fs')
const { createServer } = require('node:net')
const { tmpdir } = require('node:os')
const { basename, dirname, join, resolve } = require('node:path')
const { setTimeout: sleep } = require('node:timers/promises')
const { chromium } = require('playwright-core')

const web = resolve(__dirname, '..')
const backendDirectory = resolve(web, '../../backend')
const windows = process.platform === 'win32'
const python = process.env.TRACKVELIO_TEST_PYTHON || join(
  backendDirectory, '.venv', windows ? 'Scripts/python.exe' : 'bin/python',
)
const isPost = suffix => response => response.request().method() === 'POST' && response.url().endsWith(suffix)
const headers = token => ({ Authorization: 'Bearer ' + token })
const running = new Set()
let log = ''

function start(command, args, cwd, env) {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, windowsHide: true })
  running.add(child)
  child.on('exit', () => running.delete(child))
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => {
    log = (log + chunk).slice(-6000)
  })
  child.on('error', error => { log = (log + error.message).slice(-6000) })
  return child
}

async function stop(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
  const exited = once(child, 'exit')
  if (windows) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
  else child.kill('SIGTERM')
  await Promise.race([exited, sleep(5000)])
}

function manage(args, env) {
  const result = spawnSync(python, ['manage.py', ...args], {
    cwd: backendDirectory, env: { ...process.env, ...env }, windowsHide: true, encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.error?.message || result.stderr)
}

async function port() {
  const listener = createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const result = listener.address().port
  await new Promise(resolve => listener.close(resolve))
  return result
}

async function until(check, label, timeout = 20_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await check()) return
    await sleep(100)
  }
  throw new Error(label)
}

async function ready(url) {
  await until(async () => {
    try { return (await fetch(url, { signal: AbortSignal.timeout(1000) })).ok }
    catch { return false }
  }, 'The test server did not start at ' + url)
}

async function network(page) {
  let blocked = false
  const sockets = new Set()
  const dropped = new Set()
  await page.routeWebSocket('**/ws/sessions/**', client => {
    if (blocked) {
      void client.close({ code: 1013 })
      return
    }
    const server = client.connectToServer()
    sockets.add(client)
    client.onClose((code, reason) => { sockets.delete(client); void server.close({ code, reason }) })
    server.onClose((code, reason) => { sockets.delete(client); void client.close({ code, reason }) })
    server.onMessage(message => {
      if (!dropped.has(JSON.parse(message.toString()).type)) client.send(message)
    })
  })
  return {
    dropped,
    offline() {
      blocked = true
      for (const socket of sockets) void socket.close({ code: 1012 })
      sockets.clear()
    },
    online() { blocked = false },
  }
}

async function scenario(base, restartBackend, expireCamera, browsers) {
  const channel = process.env.TRACKVELIO_TEST_BROWSER || 'chrome'
  for (let index = 0; index < 3; index++) browsers.push(await chromium.launch({
    channel: channel === 'chromium' ? undefined : channel, headless: true, args: ['--disable-gpu'],
  }))
  const mobileTeacher = process.env.TRACKVELIO_TEST_TEACHER_MOBILE === '1'
  const [teacher, primary, secondary] = await Promise.all(browsers.map((browser, index) =>
    browser.newPage(index || mobileTeacher
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
      : { viewport: { width: 1080, height: 870 } })))
  const errors = []
  for (const page of [teacher, primary, secondary]) page.on('pageerror', error => errors.push(error.message))
  const [teacherLink, primaryLink] = await Promise.all([network(teacher), network(primary)])
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const teacherButton = name => button(teacher, name)
  const primaryButton = name => button(primary, name)
  const cameraQueue = primary.getByTestId('evidence-queue')
  const clock = teacher.locator('.race-clock')

  async function createCamera(page) {
    const response = page.waitForResponse(isPost('/api/devices/sessions/'))
    await page.goto(base + '/?camera=1')
    return (await response).json()
  }
  const [a, b] = await Promise.all([createCamera(primary), createCamera(secondary)])
  await teacher.goto(base + '/?connect=1')
  await teacher.getByLabel('Six-digit connection code').fill(a.connection_code)
  const paired = teacher.waitForResponse(isPost('/api/devices/pair/'))
  await teacherButton('Connect').click()
  const auth = await (await paired).json()
  assert.equal(auth.session_id, a.session_id)
  await teacherButton('1 camera online').click()
  const settings = teacher.getByRole('dialog', { name: 'Device settings' })
  await button(settings, 'Add Camera').click()
  const dialog = teacher.getByRole('dialog', { name: 'Add Camera' })
  await dialog.getByLabel('Six-digit connection code').fill(b.connection_code)
  await button(dialog, 'Add Camera').click()
  await settings.getByLabel('Close device settings').click()
  await teacherButton('2 cameras online').waitFor()

  primaryLink.offline()
  await teacherButton('1 camera online').waitFor()
  const blockedStart = teacher.waitForResponse(isPost('/start/'))
  await teacherButton('Start Race').click()
  assert.equal((await blockedStart).status(), 409)
  await teacher.getByText('Waiting for the primary timing camera', { exact: true }).waitFor()
  assert.equal(await teacherButton('Start Race').isDisabled(), true)
  primaryLink.online()
  await teacherButton('2 cameras online').waitFor()
  await button(secondary, 'Disconnect camera').click()
  await teacherButton('1 camera online').waitFor()

  const resultsBase = base + '/api/results/sessions/' + a.session_id + '/races/'
  const raceBase = base + '/api/races/sessions/' + a.session_id + '/'
  const read = async path => {
    const response = await teacher.request.get(path, { headers: headers(auth.controller_token) })
    assert.equal(response.status(), 200)
    return response.json()
  }
  const standings = race => read(resultsBase + race.id + '/standings/')
  const observations = race => read(resultsBase + race.id + '/crossings/')

  async function startRace() {
    const request = teacher.waitForResponse(isPost('/start/'))
    await teacherButton('Start Race').click()
    const response = await request
    assert.equal(response.status(), 200)
    return (await response.json()).race
  }
  async function endRace() {
    await teacherButton('End Race').click()
    await teacher.getByRole('heading', { name: 'Race results', exact: true }).waitFor()
  }
  async function pending(count) {
    await until(async () => (await cameraQueue.textContent()).startsWith(count + ' pending'), 'Wrong persistent queue count')
  }
  async function capture(label) {
    await primaryButton(label).click()
    await until(() => primaryButton(label).isEnabled(), 'The camera did not save the simulation locally')
  }

  primaryLink.dropped.add('race.start')
  const sprint = await startRace()
  assert.equal(sprint.distance_m, 100)
  assert.equal(sprint.primary_camera_id, a.device.device_id)
  await button(secondary, 'Reconnect camera').click()
  await secondary.getByText('Race started', { exact: true }).waitFor()
  await teacher.getByText('Start state recovered').waitFor({ timeout: 25_000 })
  const synchronized = await read(raceBase + 'current/')
  const first = synchronized.current_race.participants.find(item => item.device_id === a.device.device_id)
  assert.equal(first.start_status, 'timed_out')
  assert.ok(first.monitoring_gaps[0].ended_at)
  primaryLink.dropped.delete('race.start')
  console.log('Pairing, a camera offline before Start, normal acknowledgments and recovery from a lost Start passed.')

  primaryLink.offline()
  await teacherButton('1 camera online').waitFor()
  await teacher.getByText('Monitoring unverified · connection lost').waitFor()
  await capture('Simulate runner 018')
  await primaryButton('Upload sample photograph').click()
  await primary.getByText('Sample photograph queued on this device.').waitFor()
  await sleep(150)
  await capture('Simulate another runner')
  await pending(2)
  assert.equal((await observations(sprint)).length, 0)
  await primary.reload()
  await pending(2)

  let failedPhoto = false
  let lostResponse = false
  await primary.route('**/crossings/', async route => {
    if (route.request().method() === 'POST' && !lostResponse) {
      lostResponse = true
      const saved = await route.fetch()
      assert.equal(saved.status(), 201)
      await route.abort('failed')
    } else await route.continue()
  })
  await primary.route('**/snapshot/', async route => {
    if (route.request().method() === 'POST' && !failedPhoto) {
      failedPhoto = true
      await route.fulfill({ status: 503, json: { detail: 'Simulated temporary photo failure.' } })
    } else await route.continue()
  })
  primaryLink.online()
  await teacherButton('2 cameras online').waitFor()
  await pending(0)
  assert.ok(failedPhoto && lostResponse)
  const sprintEvidence = await observations(sprint)
  assert.equal(sprintEvidence.length, 2)
  const image = sprintEvidence.find(event => event.snapshot_available)
  const imagePath = resultsBase + sprint.id + '/crossings/' + image.id + '/snapshot/'
  assert.equal((await teacher.request.get(imagePath)).status(), 401)
  assert.equal((await teacher.request.get(imagePath, { headers: headers(b.session_token) })).status(), 404)
  assert.equal((await teacher.request.get(imagePath, { headers: headers(auth.controller_token) })).status(), 200)
  assert.equal((await standings(sprint)).results.length, 2)
  await teacher.getByRole('region', { name: 'Finishing positions' }).getByText('Place 1').waitFor()
  await teacherButton('2 cameras online').click()
  await settings.getByText(/Last evidence sync/).waitFor()
  await settings.getByLabel('Close device settings').click()
  console.log('IndexedDB preserved two crossings and a photo through refresh. A lost receipt and failed photo upload retried independently.')

  const previousTime = await clock.textContent()
  teacherLink.offline()
  await teacher.getByRole('main').getByText('Connection lost. Reconnecting…', { exact: true }).waitFor()
  await teacher.reload()
  await until(() => teacherButton('End Race').isDisabled(), 'The disconnected teacher could issue a command')
  teacherLink.online()
  await until(() => teacherButton('End Race').isEnabled(), 'The teacher did not reconnect')
  assert.notEqual(await clock.textContent(), previousTime)
  await restartBackend()
  await teacherButton('2 cameras online').waitFor()
  await until(() => teacherButton('End Race').isEnabled(), 'Active race was lost after Django restarted')
  assert.equal((await read(raceBase + 'current/')).current_race.id, sprint.id)
  assert.equal((await observations(sprint)).length, 2)
  assert.equal((await teacher.request.get(imagePath, { headers: headers(auth.controller_token) })).status(), 200)
  console.log('Teacher refresh and Django restart preserved the active timer, camera membership, standings and private photo.')

  primaryLink.dropped.add('race.end')
  primaryLink.offline()
  await teacherButton('1 camera online').waitFor()
  await capture('Simulate another runner')
  await endRace()
  // Allow for simulated clock uncertainty and scheduling delay after the End response.
  await sleep(2000)
  await capture('Simulate unreadable number')
  await pending(2)
  primaryLink.online()
  await pending(0)
  await teacher.getByText('End state recovered').waitFor({ timeout: 25_000 })
  const completedSprint = await standings(sprint)
  assert.equal(completedSprint.results.length, 2)
  assert.equal(completedSprint.delayed_count, 1, 'Exactly one delayed event should be eligible for review')
  assert.equal(completedSprint.timing_review_count, 1, 'The out-of-window event should stay outside scoring')
  assert.equal((await observations(sprint)).length, 4)
  primaryLink.dropped.delete('race.end')
  await teacherButton('2 cameras online').waitFor()
  console.log('End preserved frozen places. Delayed valid evidence stayed available and an out-of-window capture went to timing review.')

  await teacherButton('Back to dashboard').click()
  await teacherButton('Lap race').click()
  await teacherButton('1600 m').click()
  await teacher.getByLabel('Required crossings').fill('4')
  await teacher.getByLabel('Distance to first counted crossing (m, optional)').fill('400')
  await teacher.getByLabel('Minimum return interval (seconds)').fill('0')
  const lap = await startRace()
  await primary.getByText('Race started', { exact: true }).waitFor()
  await capture('Simulate departure')
  await pending(0)
  assert.equal((await standings(lap)).results[0].passages.length, 0)
  for (let index = 0; index < 4; index++) {
    const sent = primary.waitForResponse(isPost('/crossings/'))
    await capture('Simulate return crossing')
    assert.equal((await sent).status(), 201)
  }
  const repeat = primary.waitForResponse(isPost('/crossings/'))
  await capture('Repeat same passage')
  assert.equal((await repeat).status(), 201)
  const retry = primary.waitForResponse(isPost('/crossings/'))
  await capture('Resubmit same event')
  assert.equal((await retry).status(), 200)
  const lapStandings = await standings(lap)
  assert.equal(lapStandings.results[0].passages.length, 4)
  assert.equal(lapStandings.results[0].place, 1)
  await endRace()
  await teacherButton('History').click()
  await teacher.locator('.history-list li').nth(1).waitFor()
  assert.equal(await teacher.locator('.history-list li').count(), 2)
  await teacher.locator('.history-list').getByRole('button').first().click()
  await teacher.getByText('4 / 4 crossings').waitFor()
  assert.equal((await teacher.request.post(raceBase + lap.id + '/end/', {
    headers: headers(a.session_token), data: {},
  })).status(), 403)
  await teacherButton('Back to history').click()
  await teacherButton('TrackVelio current race').click()
  await teacherButton('Start Race').waitFor()
  await teacherButton('2 cameras online').waitFor()
  console.log('1600 m lap race, four splits, both duplicate protections, retained pairing and History passed.')

  const revoked = base + '/api/devices/sessions/' + a.session_id + '/devices/' + b.device.device_id + '/revoke/'
  assert.equal((await teacher.request.post(revoked, { headers: headers(auth.controller_token), data: {} })).status(), 204)
  await secondary.getByText('This device could not authenticate.').waitFor()
  await teacherButton('1 camera online').waitFor()
  const closed = await teacher.evaluate(async ({ session, token }) => new Promise(resolve => {
    const socket = new WebSocket('ws://' + location.host + '/ws/sessions/' + session + '/')
    socket.onopen = () => socket.send(JSON.stringify({ type: 'authenticate', token }))
    socket.onclose = event => resolve(event.code)
  }), { session: a.session_id, token: b.session_token })
  assert.equal(closed, 4401)
  expireCamera(a.device.device_id)
  await primary.getByText('This device could not authenticate.').waitFor({ timeout: 10_000 })
  assert.equal((await teacher.request.get(raceBase + 'current/', { headers: headers(a.session_token) })).status(), 404)
  assert.deepEqual(errors, [])
  console.log('Camera-only and teacher-only access, private photos, credential revocation and expiry passed.')
}

;(async () => {
  assert.ok(existsSync(python), 'Set up the Django virtual environment or TRACKVELIO_TEST_PYTHON first.')
  const temp = realpathSync(tmpdir())
  const runtime = mkdtempSync(join(temp, 'trackvelio-integration-'))
  const browsers = []
  try {
    const frontendPort = await port()
    const backendPort = await port()
    const base = 'http://127.0.0.1:' + frontendPort
    const api = 'http://127.0.0.1:' + backendPort
    const env = {
      TRACKVELIO_DB_PATH: join(runtime, 'test.sqlite3'), TRACKVELIO_MEDIA_ROOT: join(runtime, 'evidence'),
      TRACKVELIO_WS_ORIGINS: base, TRACKVELIO_HEARTBEAT_SECONDS: '1',
      TRACKVELIO_UNSTABLE_SECONDS: '3', TRACKVELIO_CONNECTION_TIMEOUT_SECONDS: '6',
    }
    manage(['migrate', '--noinput'], env)
    let backend = start(python, ['manage.py', 'runserver', '127.0.0.1:' + backendPort, '--noreload'],
                        backendDirectory, env)
    await ready(api + '/api/health/')
    start(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(frontendPort),
      '--strictPort'], web, { TRACKVELIO_API_TARGET: api })
    await ready(base + '/api/health/')
    await scenario(base, async () => {
      await stop(backend)
      backend = start(python, ['manage.py', 'runserver', '127.0.0.1:' + backendPort, '--noreload'], backendDirectory, env)
      await ready(api + '/api/health/')
    }, deviceId => {
      assert.match(deviceId, /^[a-f0-9-]{36}$/)
      manage(['shell', '-c', 'from django.utils import timezone; from devices.models import Device; ' +
        `Device.objects.filter(pk='${deviceId}').update(credential_expires_at=timezone.now())`], env)
    }, browsers)
  } finally {
    await Promise.all(browsers.map(browser => browser.close()))
    await Promise.all([...running].map(stop))
    const resolved = realpathSync(runtime)
    if (dirname(resolved) === temp && basename(resolved).startsWith('trackvelio-integration-')) {
      rmSync(resolved, { recursive: true, force: true, maxRetries: 3 })
    }
  }
})().catch(error => { console.error(error.stack || error.message); if (log) console.error(log); process.exitCode = 1 })
