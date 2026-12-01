import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowLeft, Camera, ChevronRight, Timer } from 'lucide-react'
import type { PairedSession } from './pairing'
import { RaceObservations } from './RaceObservations'
import { RaceStandings } from './RaceStandings'
import { cameraConnectionLabel } from './SessionDevices'
import { DEFAULT_CONFIG, formatElapsed, validConfig } from './race'
import type { RaceConfig } from './race'
import { commandRace, configureRace, newestRaceState, raceFormat, readRaceHistory, readRaceState, receivedRaceState } from './raceApi'
import type { AckStatus, LiveRaceRecord, RaceState } from './raceApi'
import type { useSessionSocket } from './useSessionSocket'
import { realtimeStatusText } from './useSessionSocket'

type LivePage = { kind: 'race' | 'history' } | { kind: 'saved'; id: string; fromHistory?: boolean }
type Realtime = ReturnType<typeof useSessionSocket>
const ackLabels: Record<AckStatus, string> = {
  not_requested: '—', pending: 'Pending', acknowledged: 'Acknowledged',
  timed_out: 'Timed out', superseded: 'Ended before acknowledgment',
}

function ackLabel(status: AckStatus, deadline: string | null, now: number) {
  return ackLabels[status === 'pending' && deadline && now >= Date.parse(deadline) ? 'timed_out' : status]
}

function useServerTime(state: RaceState | null, running: boolean, deadline: string | null) {
  const [tick, setTick] = useState(() => performance.now())
  useEffect(() => {
    if (!state) return
    const serverTime = Date.parse(state.server_time)
    if (running) {
      const interval = window.setInterval(() => setTick(performance.now()), 57)
      return () => window.clearInterval(interval)
    }
    if (deadline) {
      const delta = Date.parse(deadline) - serverTime - (performance.now() - state.receivedAt)
      const timer = window.setTimeout(() => setTick(performance.now()), Math.max(0, delta))
      return () => window.clearTimeout(timer)
    }
  }, [state, running, deadline])
  return state ? Date.parse(state.server_time) + Math.max(0, tick - state.receivedAt) : 0
}

function elapsedTime(race: LiveRaceRecord | null, now: number) {
  return formatElapsed(race?.started_at ? (race.ended_at ? Date.parse(race.ended_at) : now) - Date.parse(race.started_at) : 0)
}

function Acknowledgments({ race, realtime, now }: { race: LiveRaceRecord; realtime: Realtime; now: number }) {
  return <ul className="session-devices race-acknowledgments" aria-label="Camera acknowledgments">
    {race.participants.map(camera => {
      const device = realtime.devices.find(device => device.device_id === camera.device_id)
      const gaps = camera.monitoring_gaps ?? []
      return <li key={camera.device_id}>
        <div><strong>{camera.name}</strong><span>{realtime.status !== 'online' ? 'Status unavailable'
          : cameraConnectionLabel[device?.connection_status ?? 'disconnected']}</span>
          {gaps.length > 0 && <details>
            <summary>{gaps.some(gap => !gap.ended_at) ? 'Monitoring unverified · connection lost' : 'Monitoring interruptions'}</summary>
            {gaps.map(gap => <span key={gap.started_at}>
              {new Date(gap.started_at).toLocaleTimeString()} – {gap.ended_at ? new Date(gap.ended_at).toLocaleTimeString() : 'ongoing'}
            </span>)}
          </details>}
        </div>
        <div><span>Start · {ackLabel(camera.start_status, race.start_deadline_at, now)}</span>
          {camera.start_recovered_at && <span>Start state recovered</span>}
          {race.ended_at && <span>End · {ackLabel(camera.end_status, race.end_deadline_at, now)}</span>}
          {camera.end_recovered_at && <span>End state recovered</span>}
        </div>
      </li>
    })}
  </ul>
}

export function LiveRace({ pairing, realtime, page, navigate, onExit, renderConfig }: {
  pairing: PairedSession; realtime: Realtime; page: LivePage | { kind: 'evidence' }
  navigate: (page: LivePage) => void; onExit: () => void
  renderConfig: (config: RaceConfig, onChange: (config: RaceConfig) => void) => ReactNode
}) {
  const [restState, setRestState] = useState<RaceState | null>(null)
  const [config, setConfig] = useState({ ...DEFAULT_CONFIG, crossings: 0 } as RaceConfig)
  const [history, setHistory] = useState<LiveRaceRecord[] | null>(null)
  const [saved, setSaved] = useState<LiveRaceRecord | null>(null)
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const [error, setError] = useState('')
  const state = newestRaceState(restState, realtime.raceState)
  const current = state?.current_race ?? null
  const running = current?.status === 'running'
  const ended = page.kind === 'saved' && saved?.id === page.id
    ? state?.latest_ended_race?.id === saved.id ? state.latest_ended_race : saved
    : null
  const now = useServerTime(state, running, ended?.end_deadline_at ?? null)
  const online = realtime.status === 'online' ? realtime.devices.filter(device => device.role === 'CAMERA' &&
    device.connection_status === 'online' && (!current || current.participants.some(camera => camera.device_id === device.device_id))) : []
  const configured = Boolean(current)
  const primaryReady = current ? online.some(device => device.device_id === current.primary_camera_id) : online.length > 0
  const waitingForCamera = configured ? 'Waiting for the primary timing camera' : 'Waiting for a camera'

  useEffect(() => {
    let mounted = true
    void readRaceState(pairing).then(data => {
      if (mounted) {
        setRestState(previous => newestRaceState(previous, data))
        setError(previous => previous === 'Could not load the current race.' ? '' : previous)
      }
    }, () => { if (mounted) setError('Could not load the current race.') })
    return () => { mounted = false }
  }, [pairing, realtime.synchronized])

  useEffect(() => {
    if (page.kind !== 'history') return
    let mounted = true
    void readRaceHistory(pairing).then(records => {
      if (mounted) setHistory(records)
    }, () => { if (mounted) setError('Could not load race history.') })
    return () => { mounted = false }
  }, [page.kind, pairing, state?.latest_ended_race?.id, realtime.synchronized])

  function accept(data: Parameters<typeof receivedRaceState>[0]) {
    const received = receivedRaceState(data)
    setRestState(previous => newestRaceState(previous, received))
  }

  function showResult(race: LiveRaceRecord, fromHistory = false) {
    setSaved(race)
    navigate({ kind: 'saved', id: race.id, fromHistory })
  }

  async function runCommand(kind: 'start' | 'end') {
    if (!realtime.synchronized || submitting.current || (kind === 'end' && !current)) return
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      let race = current
      if (!race) {
        const configured = await configureRace(pairing, config)
        accept(configured.state)
        race = configured.race
      }
      const result = await commandRace(pairing, race.id, kind)
      accept(result.state)
      if (kind === 'end') showResult(result.race)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not send the race command.')
      const recovered = await readRaceState(pairing).catch(() => null)
      if (recovered) {
        setRestState(previous => newestRaceState(previous, recovered))
        if (kind === 'end' && recovered.latest_ended_race?.id === current?.id && recovered.latest_ended_race) {
          setError('')
          showResult(recovered.latest_ended_race)
        }
      }
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return <>
    <div className="controller-top">
      {page.kind === 'race' ? <><span className="eyebrow">Teacher dashboard</span>
        {!running && <button className="text-button" onClick={onExit}>Leave session</button>}</>
        : <button className="text-button" onClick={() => { setError(''); navigate({ kind: page.kind === 'saved' && page.fromHistory ? 'history' : 'race' }) }}>
          <ArrowLeft size={16} aria-hidden="true" /> {page.kind === 'saved' && page.fromHistory ? 'Back to history' : 'Back to dashboard'}</button>}
    </div>
    {error && <p className="connection-status" data-error="true" role="alert">{error}</p>}
    {!realtime.synchronized && <p className="connection-status" role="status">{realtimeStatusText[realtime.status]}</p>}

    {page.kind === 'race' && <>
      <h1 className="section-title" tabIndex={-1}>Race controller</h1>
      <section className="race-scoreboard" aria-label="Race timing and controls">
        <div className="race-timing">
          <div className="timing-header"><span><Timer size={17} aria-hidden="true" /> Server elapsed time</span>
            <span className="timing-status" role="status">{running ? 'Race in progress' : primaryReady ? 'Ready to start' : waitingForCamera}</span></div>
          <div className="race-clock numeric">{elapsedTime(current, now)}</div>
        </div>
        <div className="race-summary">
          <div className="race-context"><span className="camera-state"><Camera size={16} aria-hidden="true" />
            {online.length} {online.length === 1 ? 'camera' : 'cameras'} online</span></div>
          <p className="race-event"><strong className="numeric">{(current?.distance_m ?? config.distance) || 'Set distance'}{(current?.distance_m ?? config.distance) > 0 && ' m'}</strong>
            <span>{current ? raceFormat(current) : config.format === 'laps' ? 'Lap race' : 'Single finish'}</span></p>
          <div className="race-actions">
            {running ? <button className="race-command" disabled={busy || !realtime.synchronized} onClick={() => void runCommand('end')}>End Race</button>
              : <button className="race-command" disabled={busy || !realtime.synchronized || !state || !primaryReady || (!configured && !validConfig(config))}
                onClick={() => void runCommand('start')}>Start Race</button>}
          </div>
        </div>
      </section>
      {running && current && <RaceStandings key={current.id} pairing={pairing} raceId={current.id}
        revision={realtime.scoreUpdates[current.id]} online={realtime.status === 'online'} lapRace={current.race_type === 'laps'} />}
      <section className="race-section">
        {current ? <><h2>Participating cameras</h2><Acknowledgments race={current} realtime={realtime} now={now} /></>
          : <><h2>Race setup</h2>{renderConfig(config, setConfig)}</>}
      </section>
      {running && current && <RaceObservations key={current.id} pairing={pairing} raceId={current.id}
        online={realtime.status === 'online'} subscribe={realtime.subscribeCrossings} />}
    </>}

    {page.kind === 'history' && <section className="screen-enter"><h1 className="section-title" tabIndex={-1}>Race history</h1>
      {history === null ? !error && <p role="status">Loading race history…</p> : history.length === 0 ?
        <p className="empty-state">Completed races will appear here.</p> : <ul className="history-list">{history.map(race => <li key={race.id}>
          <button onClick={() => showResult(race, true)}><span><strong>{race.distance_m} m · {raceFormat(race)}</strong>
            <small>{race.ended_at && new Date(race.ended_at).toLocaleString()}</small></span>
            <span className="numeric">{elapsedTime(race, now)}</span><ChevronRight aria-hidden="true" size={20} /></button>
        </li>)}</ul>}
    </section>}
    {ended && <section className="race-report" aria-labelledby="live-report-title">
      <p className="eyebrow report-event">{ended.distance_m} m · {raceFormat(ended)}</p>
      <h1 className="section-title" id="live-report-title" tabIndex={-1}>Race results</h1>
      <p className="saved-meta">{ended.ended_at && new Date(ended.ended_at).toLocaleString()}</p>
      <dl className="race-totals">
        <div><dt>Server elapsed time</dt><dd className="numeric">{elapsedTime(ended, now)}</dd></div>
        <div><dt>Participating cameras</dt><dd className="numeric">{ended.participants.length}</dd></div>
        {ended.track_length_m && <div><dt>Track length</dt><dd className="numeric">{ended.track_length_m} m</dd></div>}
      </dl>
      <RaceStandings key={ended.id} pairing={pairing} raceId={ended.id} revision={realtime.scoreUpdates[ended.id]}
        online={realtime.status === 'online'} lapRace={ended.race_type === 'laps'} />
      <div className="race-section"><h2>Camera acknowledgments</h2><Acknowledgments race={ended} realtime={realtime} now={now} /></div>
      <RaceObservations key={ended.id} pairing={pairing} raceId={ended.id}
        online={realtime.status === 'online'} subscribe={realtime.subscribeCrossings} />
    </section>}
  </>
}
