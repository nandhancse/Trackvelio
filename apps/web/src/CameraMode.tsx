import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowLeft, LayoutDashboard } from 'lucide-react'
import { createCameraSession, readCameraSession, readTabGrant, saveTabGrant, teacherLink } from './pairing'
import type { CameraSession } from './pairing'
import { raceFormat } from './raceApi'
import type { RaceState } from './raceApi'
import { realtimeStatusText, useSessionSocket } from './useSessionSocket'
import { useCameraOutbox } from './useCameraOutbox'

const cameraStorageKey = 'trackvelio.camera.v3'
const pauseStorageKey = 'trackvelio.camera.paused'
const raceCacheKey = 'trackvelio.camera.race'
const DetectionSimulation = import.meta.env.DEV ? lazy(() => import('./DetectionSimulation')) : null

export function CameraMode() {
  if (import.meta.env.DEV) return <BrowserCameraMode />
  return <main className="camera-workspace shell">
    <div className="camera-intro">
      <h1 className="section-title">Camera Mode</h1>
      <p>Open TrackVelio on an Android phone to connect a camera.</p>
      <a className="button secondary" href={location.pathname}><ArrowLeft size={17} aria-hidden="true" /> Back to TrackVelio</a>
    </div>
  </main>
}

function BrowserCameraMode() {
  const [remembered] = useState(() => readTabGrant<CameraSession>(cameraStorageKey))
  const [session, setSession] = useState<CameraSession | null>(() => remembered?.status === 'paired' ? remembered : null)
  const [error, setError] = useState('')
  const [statusError, setStatusError] = useState(false)
  const [paused, setPaused] = useState(() => readTabGrant<{ paused: boolean }>(pauseStorageKey)?.paused ?? false)
  const [cached, setCached] = useState(() => {
    const saved = readTabGrant<{ deviceId: string; state: RaceState; wallAt: number }>(raceCacheKey)
    return saved ? { ...saved, state: { ...saved.state, receivedAt: performance.now() - Math.max(0, Date.now() - saved.wallAt) } } : null
  })
  const [qr, setQr] = useState<{ link: string; image: string | null } | null>(null)
  const openingRequest = useRef<Promise<CameraSession> | null>(null)
  const link = session?.code ? teacherLink(session.code).href : null
  const grant = session?.status === 'paired' ? {
    sessionId: session.activeSessionId, deviceId: session.device.device_id, token: session.cameraToken,
  } : null
  const realtime = useSessionSocket(grant && !paused ? { ...grant, role: 'CAMERA' } : null)
  const outbox = useCameraOutbox(grant, realtime.synchronized)
  const state = realtime.raceState ?? (cached && cached.deviceId === grant?.deviceId ? cached.state : null)
  const test = realtime.activity.find(message => message.type === 'test.message')
  const race = state?.current_race ?? state?.latest_ended_race
  const participant = race?.participants.find(camera => camera.device_id === session?.device.device_id)
  const raceStatus = !participant || race?.status === 'configured' ? 'Waiting for race'
    : race?.status === 'ended' ? 'Race ended'
      : participant.started_ack_at || participant.start_recovered_at ? 'Race started'
        : participant.start_status === 'timed_out' ? 'Start acknowledgment timed out' : 'Waiting for start acknowledgment'

  useEffect(() => {
    if (remembered?.status === 'paired') return
    let mounted = true
    if (!openingRequest.current) {
      openingRequest.current = remembered
        ? readCameraSession(remembered, AbortSignal.timeout(8000)) : createCameraSession()
    }
    void openingRequest.current.then(result => {
      if (mounted) setSession(result)
    }, () => {
      if (mounted) setError('Could not create a camera session. Check that Django is running and try again.')
    })
    return () => { mounted = false }
  }, [remembered])

  useEffect(() => {
    if (session) saveTabGrant(cameraStorageKey, session)
  }, [session])

  useEffect(() => { saveTabGrant(pauseStorageKey, { paused }) }, [paused])
  const deviceId = grant?.deviceId
  useEffect(() => {
    const authoritative = realtime.raceState
    if (!deviceId || !authoritative || !realtime.synchronized) return
    const saved = { deviceId, state: authoritative, wallAt: Date.now() - (performance.now() - authoritative.receivedAt) }
    setCached(saved)
    saveTabGrant(raceCacheKey, saved)
  }, [deviceId, realtime.raceState, realtime.synchronized])

  useEffect(() => {
    realtime.reportQueue(outbox.loaded ? { pending: outbox.pending, failed: outbox.failed } : null)
  }, [realtime.reportQueue, outbox.loaded, outbox.pending, outbox.failed])

  useEffect(() => {
    if (!session || session.status !== 'waiting') return
    let watching = true
    let check: AbortController | null = null
    const timer = window.setInterval(async () => {
      if (check) return
      check = new AbortController()
      const timeout = window.setTimeout(() => check?.abort(), 5000)
      try {
        const result = await readCameraSession(session, check.signal)
        if (!watching) return
        setStatusError(false)
        if (result.status !== 'waiting') setSession(result)
      } catch {
        if (watching) setStatusError(true)
      } finally {
        window.clearTimeout(timeout)
        check = null
      }
    }, 2500)
    return () => { watching = false; window.clearInterval(timer); check?.abort() }
  }, [session])

  useEffect(() => {
    if (!link) return
    let current = true
    void import('qrcode').then(({ default: generator }) =>
      generator.toDataURL(link, { width: 240, margin: 4, errorCorrectionLevel: 'M' }),
    ).then(image => {
      if (current) setQr({ link, image })
    }, () => {
      if (current) setQr({ link, image: null })
    })
    return () => { current = false }
  }, [link])

  async function newCode() {
    if (grant && (!outbox.loaded || outbox.pending || outbox.failed)) return
    saveTabGrant(cameraStorageKey, null)
    saveTabGrant(raceCacheKey, null)
    setCached(null)
    setPaused(false)
    setSession(null)
    setError('')
    setStatusError(false)
    setQr(null)
    try {
      setSession(await createCameraSession())
    } catch {
      setError('Could not create a camera session. Check that Django is running and try again.')
    }
  }

  const status = error || (session?.status === 'paired' ? 'Teacher dashboard paired.'
    : session?.status === 'expired' ? 'This connection code has expired.'
      : session ? (statusError ? 'Could not check pairing status. Check that Django is running.' : 'Waiting for the teacher to connect.')
        : 'Creating a camera session…')

  return <>
    <header className="site-header shell">
      <a className="wordmark" href={location.pathname} aria-label="TrackVelio home">TRACKVELIO.</a>
      <a className="text-button" href={location.pathname}><ArrowLeft size={17} aria-hidden="true" /> Change role</a>
    </header>
    <main className="camera-workspace shell">
      <div className="camera-intro">
        <h1 className="section-title">Camera Mode</h1>
        <p>{session?.status === 'paired' ? 'This camera is paired to the teacher’s dashboard.'
          : 'Open Teacher Dashboard on the teacher’s device, then scan the session QR or enter the six-digit code.'}</p>
        <a className="button secondary" href={teacherLink().href}><LayoutDashboard size={18} aria-hidden="true" /> Teacher Dashboard link</a>
      </div>
      <section className="camera-session" aria-label="Camera session">
        {session?.code && <div className="camera-pairing-details">
          <div>
            <h2>Connection code</h2>
            <p className="camera-code numeric" data-testid="camera-connection-code">{session.code}</p>
            <p className="camera-expiry">Expires at <time dateTime={session.expiresAt}>{new Date(session.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time></p>
          </div>
          <div className="camera-qr">
            {qr?.link === link && qr?.image
              ? <img src={qr.image} alt="Camera session QR code" width="240" height="240" />
              : <p>{qr?.link === link ? 'QR unavailable. Use the six-digit code.' : 'Creating the session QR…'}</p>}
          </div>
        </div>}
        <p className="connection-status" role="status" data-error={Boolean(error) || statusError}>{status}</p>
        {session?.status === 'paired' && <div className="camera-realtime">
          <h2>{session.device.name}</h2>
          <p role="status">{realtimeStatusText[realtime.status]}</p>
          {realtime.status === 'online' && <>
            <p role="status">{raceStatus}</p>
            {!race && <p>Waiting for commands.</p>}
            {race && participant && <p>{race.distance_m} m · {raceFormat(race)}</p>}
          </>}
          {!realtime.synchronized && state?.current_race?.status === 'running' && <p>Offline · using the last confirmed race state.</p>}
          {test && <p role="status">Test received and acknowledged. {test.text}</p>}
          <button className="button secondary" onClick={() => setPaused(previous => !previous)}>
            {paused ? 'Reconnect camera' : 'Disconnect camera'}
          </button>
          {DetectionSimulation && grant && <Suspense>
            <DetectionSimulation key={session.activeSessionId} grant={grant} outbox={outbox}
              state={state} online={realtime.synchronized} authorized={realtime.status !== 'unauthorized'} />
          </Suspense>}
        </div>}
        {(error || session?.status === 'paired' || session?.status === 'expired') &&
          <button className="button primary" disabled={Boolean(grant && (!outbox.loaded || outbox.pending || outbox.failed))}
            onClick={newCode}>{error ? 'Try again' : 'Create new code'}</button>}
      </section>
    </main>
  </>
}
