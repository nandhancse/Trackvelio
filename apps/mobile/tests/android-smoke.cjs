// Run against a disposable emulator and local test services or the hosted release.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { resolve } = require('node:path')
const { setTimeout: sleep } = require('node:timers/promises')
const { chromium } = require('../../web/node_modules/playwright-core')

const serial = process.env.TRACKVELIO_ANDROID_TEST_SERIAL
const base = process.env.TRACKVELIO_ANDROID_TEST_WEB
const configuredAddress = process.env.TRACKVELIO_ANDROID_TEST_SERVER
const expectedBib = process.env.TRACKVELIO_ANDROID_TEST_EXPECTED_BIB
const replay = process.env.TRACKVELIO_ANDROID_TEST_FINISH
const hostedRelease = base === 'https://trackvelio-production.up.railway.app'
if (!/^emulator-[0-9]+$/.test(serial || '') || (!hostedRelease && !/^http:\/\/127\.0\.0\.1:\d+$/.test(base || ''))) {
  throw Error('Set TRACKVELIO_ANDROID_TEST_SERIAL and TRACKVELIO_ANDROID_TEST_WEB for a disposable emulator.')
}
if (configuredAddress && !/^http:\/\/10\.0\.2\.2:\d+$/.test(configuredAddress)) {
  throw Error('Use the emulator host alias for TRACKVELIO_ANDROID_TEST_SERVER.')
}
if (expectedBib && !/^\d{1,4}$/.test(expectedBib)) throw Error('The test bib must contain up to four digits.')
if (replay && (!hostedRelease || !['forward', 'reverse', 'both'].includes(replay))) {
  throw Error('Use forward, reverse or both for a hosted finish replay.')
}
const adbBin = process.env.ANDROID_HOME ? resolve(process.env.ANDROID_HOME, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb') : 'adb'
const adb = (...args) => execFileSync(adbBin, ['-s', serial, ...args], { windowsHide: true, timeout: 60000, encoding: 'utf8' })
const app = process.env.TRACKVELIO_ANDROID_TEST_PACKAGE || 'com.trackveliomobile'
if (!['com.trackveliomobile', 'com.trackveliomobile.pose'].includes(app)) {
  throw Error('Use the standard TrackVelio or YOLO preview package.')
}

function nodes() {
  try {
    const result = adb('shell', 'uiautomator', 'dump', '/sdcard/trackvelio-smoke.xml')
    if (!result.includes('dumped to')) return []
    const xml = adb('exec-out', 'cat', '/sdcard/trackvelio-smoke.xml')
    return [...xml.matchAll(/<node [^>]+>/g)].map(([tag]) =>
      Object.fromEntries([...tag.matchAll(/([a-z-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value])))
  } catch { return [] }
}

async function until(check, message, millis = 70000) {
  const deadline = Date.now() + millis
  while (Date.now() < deadline) {
    const result = await check()
    if (result) return result
    await sleep(300)
  }
  throw new Error(message)
}

function findControl(matches, label, direction) {
  return until(() => {
    const ui = nodes()
    const item = ui.find(matches)
    if (!item && ui.some(node => node.text === "System UI isn't responding")) {
      const wait = ui.find(node => node.text === 'Wait' && node.clickable === 'true')
      if (wait) tapNode(wait)
      return null
    }
    if (item || !direction || !ui.length) return item
    const [, , width, height] = (ui[0].bounds.match(/\d+/g) || []).map(Number)
    const x = Math.round(width * 0.69)
    const top = Math.round(height * 0.35)
    const bottom = Math.round(height * 0.85)
    adb('shell', 'input', 'swipe', String(x), String(direction === 'down' ? bottom : top), String(x),
      String(direction === 'down' ? top : bottom), '250')
    return null
  }, 'Android did not show ' + label)
}

function tapNode(target) {
  const [l, t, r, b] = target.bounds.match(/\d+/g).map(Number)
  adb('shell', 'input', 'tap', String(Math.round((l + r) / 2)), String(Math.round((t + b) / 2)))
}

async function markReplayBoundary(approachX, existing = false) {
  await tap(existing ? 'Recalibrate' : 'Mark boundary', existing ? 'up' : 'down')
  const screen = await findControl(node => !!node.bounds, 'Android landscape screen')
  const [, , screenWidth, screenHeight] = screen.bounds.match(/\d+/g).map(Number)
  const x = String(Math.round(screenWidth * 0.72))
  adb('shell', 'input', 'swipe', x, String(Math.round(screenHeight * 0.78)), x,
    String(Math.round(screenHeight * 0.59)), '480')
  const preview = await findControl(node => node['content-desc'] === 'Position finish boundary in the camera preview',
    'finish boundary preview')
  const [left, top, right, bottom] = preview.bounds.match(/\d+/g).map(Number)
  for (const [fraction, y] of [[0.5, 0.08], [0.5, 0.96], [approachX, 0.5]]) {
    adb('shell', 'input', 'tap', String(Math.round(left + (right - left) * fraction)),
      String(Math.round(top + (bottom - top) * y)))
  }
  await tap('Confirm boundary', 'down')
}

async function tap(label, direction) {
  const target = await findControl(node => node.clickable === 'true' && node.enabled === 'true' && [node.text, node['content-desc']]
    .some(value => value?.toLowerCase() === label.toLowerCase()), label, direction)
  tapNode(target)
}

async function main() {
  adb('shell', 'am', 'start', '-W', '-n', app + '/com.trackveliomobile.MainActivity')
  if (!replay) {
    await tap('Teacher Dashboard')
    if (configuredAddress) {
      await findControl(item => item.text?.startsWith('Could not reach the dashboard.'), 'dashboard recovery screen')
      await tap('Server Settings')
      tapNode(await findControl(item => item.class === 'android.widget.EditText', 'dashboard address input'))
      adb('shell', 'input', 'text', configuredAddress)
      await tap('Save and connect', 'down')
    }
    await findControl(item => [item.text, item['content-desc']].some(value => value === 'Type Code'),
      'teacher pairing page')
    console.log('The Android Teacher Dashboard opened the existing pairing page.')
    if (configuredAddress) {
      adb('shell', 'am', 'force-stop', app)
      adb('shell', 'am', 'start', '-W', '-n', app + '/com.trackveliomobile.MainActivity')
      await tap('Teacher Dashboard')
      await findControl(item => item.text === 'Type Code' || item['content-desc'] === 'Type Code', 'saved dashboard address')
      console.log('Server Settings recovered from unreachable localhost and survived an app restart.')
    }
    await tap('Back')
  }
  await tap('Camera Mode')
  let retriedCode = false
  const code = await until(() => {
    const ui = nodes()
    const codeNode = ui.find(item => /^[0-9]{6}$/.test(item.text))
    const retry = ui.find(item => item.clickable === 'true' &&
      [item.text, item['content-desc']].includes('Create pairing code'))
    if (!codeNode && retry && !retriedCode) {
      retriedCode = true
      tapNode(retry)
    }
    return codeNode?.text
  }, 'Android did not show the pairing code')
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] })
  try {
    const teacher = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const screenshot = execFileSync(adbBin, ['-s', serial, 'exec-out', 'screencap', '-p'], {
      windowsHide: true, timeout: 20000, maxBuffer: 8 * 1024 * 1024,
    })
    await teacher.addScriptTag({ path: require.resolve('../../web/node_modules/jsqr') })
    const qr = await teacher.evaluate(async png => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob())
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(image, 0, 0)
      const { data } = ctx.getImageData(0, 0, image.width, image.height)
      return window.jsQR(data, image.width, image.height)?.data
    }, screenshot.toString('base64'))
    assert.ok(qr && new URL(qr).searchParams.get('connect') === '1' && new URL(qr).hash === '#pair=' + code,
      'The displayed Android QR did not decode to the same pairing code')
    if (configuredAddress) assert.equal(new URL(qr).origin, configuredAddress)
    if (hostedRelease) assert.equal(new URL(qr).origin, base)
    console.log('Android pairing QR decoded to the same code as the Camera Mode screen.')
    const button = name => teacher.getByRole('button', { name, exact: true })
    await teacher.goto(base + '/?connect=1')
    await teacher.getByLabel('Six-digit connection code').fill(code)
    const pairing = teacher.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/devices/pair/'))
    await button('Connect').click()
    const grant = await (await pairing).json()
    assert.ok(grant.controller_token)
    await tap('Allow camera access')
    await tap('While using the app')
    if (replay) await markReplayBoundary(replay === 'reverse' ? 0.8 : 0.2)
    await button('1 camera online').waitFor({ timeout: 40000 })
    console.log('Android paired and delivered frames using its rear camera.')
    await button('1 camera online').click()
    const deviceSettings = teacher.getByRole('dialog', { name: 'Device settings' })
    await deviceSettings.getByRole('button', { name: 'Send test to Camera 01' }).click()
    await deviceSettings.getByText('Acknowledged by Camera 01', { exact: true }).waitFor()
    await deviceSettings.getByLabel('Close device settings').click()
    console.log('Android acknowledged the teacher’s directed connection test.')
    const measurements = await findControl(item => /^Delivered [\d.]+ FPS/.test(item.text), 'delivered FPS', 'down')
    console.log(measurements.text)
    if (app === 'com.trackveliomobile.pose') {
      await findControl(item => item.text === 'Local pose model available · YOLO11n Pose', 'YOLO11n Pose asset', 'down')
    }
    if (process.env.TRACKVELIO_ANDROID_TEST_MODEL === '1' || expectedBib) {
      await tap('Analyze a camera photo', 'down')
      const inspection = await findControl(item => /^\d+ detected · Pose/.test(item.text), 'analyzed photograph', 'down')
      console.log(inspection.text)
      if (expectedBib) {
        const bibs = inspection.text.match(/Possible numbers (.*)\.$/)?.[1].split(', ')
        assert.ok(bibs?.includes(expectedBib), 'Android did not read the expected bib from the test image.')
      }
    }
    if (hostedRelease) {
      assert.ok(nodes().every(item => !/Development simulation|Queue simulated crossing/.test(item.text)))
      const runRace = async direction => {
        await button('Start Race').click()
        try {
          const race = await checkAcknowledgments(teacher, grant, 'current_race', 'start_status', 1)
          if (direction) await checkLiveFinish(teacher, grant, race, direction)
        } finally {
          await button('End Race').click()
          await teacher.getByRole('heading', { name: 'Race results', exact: true }).waitFor()
          await checkAcknowledgments(teacher, grant, 'latest_ended_race', 'end_status', 1)
        }
      }
      await runRace(replay === 'both' ? 'forward' : replay)
      if (replay === 'both') {
        await button('Back to dashboard').click()
        await markReplayBoundary(0.8, true)
        await button('1 camera online').waitFor()
        await runRace('reverse')
      }
      await button('1 camera online').waitFor()
      console.log('Release camera acknowledged Start and End on Railway and stayed paired.')
      return
    }

    const second = await browser.newPage()
    const deviceResponse = second.waitForResponse(response => response.request().method() === 'POST' &&
      response.url().endsWith('/api/devices/sessions/'))
    await second.goto(base + '/?camera=1')
    const additional = await (await deviceResponse).json()
    await button('1 camera online').click()
    const settings = teacher.getByRole('dialog', { name: 'Device settings' })
    await settings.getByRole('button', { name: 'Add Camera', exact: true }).click()
    const join = teacher.getByRole('dialog', { name: 'Add Camera' })
    await join.getByLabel('Six-digit connection code').fill(additional.connection_code)
    await join.getByRole('button', { name: 'Add Camera', exact: true }).click()
    await settings.getByLabel('Close device settings').click()
    await button('2 cameras online').waitFor()
    const started = teacher.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/start/'))
    await button('Start Race').click()
    const race = (await (await started).json()).race
    const currentRace = base + '/api/races/sessions/' + grant.session_id + '/current/'
    const auth = { headers: { Authorization: 'Bearer ' + grant.controller_token } }
    await until(async () => {
      const response = await teacher.request.get(currentRace, auth)
      const current = (await response.json()).current_race
      return current?.id === race.id && current.participants.length === 2 &&
        current.participants.every(participant => participant.start_status === 'acknowledged')
    }, 'Both cameras did not acknowledge the Start command')
    await tap('Queue simulated crossing with camera photo', 'down')
    const gallery = teacher.getByRole('button', { name: /Enlarge photograph for unknown runner/i }).first()
    await gallery.waitFor({ timeout: 40000 })
    await gallery.click()
    const original = teacher.getByRole('dialog', { name: /Crossing photograph/i }).getByRole('img')
    const dimensions = await original.evaluate(async image => {
      await image.decode()
      const bytes = new Uint8Array(await (await fetch(image.src)).arrayBuffer())
      return [image.naturalWidth, image.naturalHeight, bytes[0], bytes[1]]
    })
    assert.ok(dimensions[0] >= 320 && dimensions[1] >= 180)
    assert.deepEqual(dimensions.slice(2), [255, 216])
    console.log('Teacher opened the Android camera JPEG at ' + dimensions.slice(0, 2).join('×') + '.')
    await button('Close photograph').click()
    await findControl(item => /· 0 pending$/.test(item.text), 'confirmed local evidence receipt', 'up')
    await tap('Pause connection for test', 'down')
    await button('1 camera online').waitFor({ timeout: 40000 })
    await tap('Queue simulated crossing with camera photo', 'up')
    await findControl(item => /· 1 pending$/.test(item.text), 'saved offline observation', 'up')
    adb('shell', 'am', 'force-stop', app)
    adb('shell', 'am', 'start', '-W', '-n', app + '/com.trackveliomobile.MainActivity')
    await tap('Camera Mode')
    await button('2 cameras online').waitFor({ timeout: 40000 })
    const crossings = base + '/api/results/sessions/' + grant.session_id + '/races/' + race.id + '/crossings/'
    await until(async () => {
      const response = await teacher.request.get(crossings, auth)
      return (await response.json()).filter(row => row.snapshot_available).length === 2
    }, 'The offline observation and photo were not synchronized after restart')
    console.log('Second camera stayed online. Android synchronized its queued observation and JPEG after restart.')
    await button('End Race').click()
    await teacher.getByRole('heading', { name: 'Race results', exact: true }).waitFor()
    await until(async () => {
      const response = await teacher.request.get(currentRace, auth)
      const ended = (await response.json()).latest_ended_race
      return ended?.id === race.id && ended.participants.length === 2 &&
        ended.participants.every(participant => participant.end_status === 'acknowledged')
    }, 'Both cameras did not acknowledge the End command')
    await button('2 cameras online').waitFor()
    console.log('End was acknowledged and pairing stayed active.')
  } finally { await browser.close() }
}

async function checkAcknowledgments(teacher, grant, field, status, expected) {
  return until(async () => {
    const response = await teacher.request.get(base + '/api/races/sessions/' + grant.session_id + '/current/',
      { headers: { Authorization: 'Bearer ' + grant.controller_token } })
    const race = (await response.json())[field]
    return race?.participants.length === expected && race.participants.every(item => item[status] === 'acknowledged') ? race : null
  }, 'Android did not acknowledge ' + status, 30000)
}

async function checkLiveFinish(teacher, grant, race, direction) {
  const url = base + '/api/results/sessions/' + grant.session_id + '/races/' + race.id + '/crossings/'
  const auth = { headers: { Authorization: 'Bearer ' + grant.controller_token } }
  const crossings = async () => {
    const response = await teacher.request.get(url, auth)
    assert.ok(response.ok(), 'Teacher could not retrieve the race crossings')
    return response.json()
  }
  if (direction === 'reverse') {
    await findControl(item => item.text === '1 person detected in the live frame.', 'live pose count', 'down')
    await sleep(22000)
    assert.deepEqual(await crossings(), [], 'Reverse travel should not create a crossing')
    console.log('The reverse replay generated zero crossing observations.')
    return
  }
  const event = await until(async () => {
    const rows = await crossings()
    assert.ok(rows.length <= 1, 'Live preview recorded more than one crossing')
    return rows.find(row => row.snapshot_available)
  }, 'The teacher did not receive a live crossing with a photograph', 45000)
  assert.equal(event.source, 'CAMERA_AI')
  assert.equal(event.chest_number, null)
  assert.equal(event.review_required, true)
  await teacher.getByRole('button', { name: /Enlarge photograph for unknown runner/i }).first().waitFor()
  const photo = await teacher.request.get(url + event.id + '/snapshot/', auth)
  assert.ok(photo.ok(), 'Teacher could not retrieve the live crossing photograph')
  assert.deepEqual([...((await photo.body()).subarray(0, 2))], [255, 216])
  await sleep(10000)
  assert.equal((await crossings()).length, 1)
  console.log('The forward replay delivered one review-required Unknown crossing with a JPEG, including after another replay.')
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
