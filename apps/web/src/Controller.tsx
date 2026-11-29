import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowLeft, Camera, ChevronRight, CircleHelp, Flag, History, Timer, X } from 'lucide-react'
import type { PairedSession } from './pairing'
import { SessionDevices } from './SessionDevices'
import { LiveRace } from './LiveRace'
import { useSessionSocket } from './useSessionSocket'
import { DISTANCES, formatElapsed, loadConfig, loadHistory, runnerPhoto, saveDemoData, simulateRunners, suggestedCrossings, validConfig } from './race'
import type { RaceConfig, RaceRecord, Runner } from './race'

type SavedPage = { kind: 'saved'; id: string; fromHistory?: boolean }
type Page = { kind: 'race' } | { kind: 'history' } | SavedPage | { kind: 'evidence'; id: string; backTo?: SavedPage }

function ConfigFields({ config, onChange, manualCrossings = false }: {
  config: RaceConfig; onChange: (value: RaceConfig) => void; manualCrossings?: boolean
}) {
  const [custom, setCustom] = useState(() => !DISTANCES.some(distance => distance === config.distance))

  function changeCourse(distance: number, trackLength: number) {
    onChange({ ...config, distance, trackLength,
      crossings: manualCrossings ? config.crossings : suggestedCrossings(distance, trackLength) })
  }

  return <div className="config-fields">
    <fieldset><legend>Event format</legend><div className="race-format-options">
      <button type="button" aria-pressed={config.format === 'single'} onClick={() => onChange({ ...config, format: 'single' })}>Single finish</button>
      <button type="button" aria-pressed={config.format === 'laps'} onClick={() => onChange({ ...config, format: 'laps',
        crossings: manualCrossings ? config.crossings : suggestedCrossings(config.distance, config.trackLength) })}>Lap race</button>
    </div></fieldset>
    <fieldset><legend>Race distance</legend><div className="distance-grid">
      {DISTANCES.map(distance => <button type="button" key={distance} aria-pressed={!custom && config.distance === distance}
        onClick={() => { setCustom(false); changeCourse(distance, config.trackLength) }}>{distance} m</button>)}
      <button type="button" aria-pressed={custom} onClick={() => setCustom(true)}>Custom</button>
    </div></fieldset>
    {custom && <label className="number-field">Custom distance (m)<input type="number" min="1" step="1" value={config.distance || ''}
      onChange={event => changeCourse(event.currentTarget.valueAsNumber || 0, config.trackLength)} /></label>}
    {config.format === 'laps' && <>
      <div className="numeric-fields">
        <label className="number-field">Track length (m)<input type="number" min="1" step="1" value={config.trackLength || ''}
          onChange={event => changeCourse(config.distance, event.currentTarget.valueAsNumber || 0)} /></label>
        <label className="number-field">Required crossings<input type="number" min="1" step="1" value={config.crossings || ''}
          onChange={event => onChange({ ...config, crossings: event.currentTarget.valueAsNumber || 0 })} /></label>
      </div>
      {manualCrossings && <label className="number-field">Distance to first counted crossing (m, optional)
        <input type="number" min="1" max={config.trackLength || undefined} step="1" value={config.firstCrossing || ''}
          onChange={event => onChange({ ...config, firstCrossing: event.currentTarget.valueAsNumber || 0 })} />
      </label>}
      {manualCrossings && <label className="number-field">Minimum return interval (seconds)
        <input type="number" min="0" max="600" step="1" value={(config.minLapIntervalMs ?? 2000) / 1000}
          onChange={event => onChange({ ...config, minLapIntervalMs: Math.round((event.currentTarget.valueAsNumber || 0) * 1000) })} />
      </label>}
      <p className="field-note">Count finish-line crossings after departure. Adjust for a staggered start or a partial first lap.</p>
    </>}
  </div>
}

function reviewReason(runner: Runner, runners: Runner[], config: RaceConfig, completed: boolean) {
  if (runner.review) return 'Chest number unreadable'
  if (runners.some(other => other.id !== runner.id && other.number === runner.number)) return 'Duplicate chest number'
  if (completed && config.format === 'laps' && runner.laps < config.crossings) return 'Incomplete laps'
  return null
}

function ResultFilters({ reviewOnly, count, onChange }: { reviewOnly: boolean; count: number; onChange: (value: boolean) => void }) {
  return <div className="result-filters" role="group" aria-label="Filter race results">
    <button aria-pressed={!reviewOnly} onClick={() => onChange(false)}>All results</button>
    <button aria-pressed={reviewOnly} onClick={() => onChange(true)}>Needs review <span className="numeric">{count}</span></button>
  </div>
}

function Results({ runners, config, onOpen, completed = false, reviewOnly = false }: {
  runners: Runner[]; config: RaceConfig; onOpen: (id: string) => void; completed?: boolean; reviewOnly?: boolean
}) {
  const rows = runners.map(runner => ({ runner, review: reviewReason(runner, runners, config, completed) }))
    .filter(({ review }) => !reviewOnly || review)

  if (rows.length === 0) return <div className="results-empty">
    <Flag size={23} strokeWidth={1.5} aria-hidden="true" />
    <p>{reviewOnly ? 'No results need review.' : completed ? 'No crossings were recorded.' : 'No runner crossings yet.'}</p>
  </div>

  if (completed) return <ol className="snapshot-gallery">{rows.map(({ runner, review }) => <li key={runner.id}>
    <button className="snapshot-result" onClick={() => onOpen(runner.id)}>
      <span className="snapshot-frame">
        <img src={runnerPhoto(runner.photo)} alt="Illustrative runner snapshot" width="560" height="560" />
        <span className="snapshot-place numeric">{runner.rank === null ? 'Unfinished' : `Place ${String(runner.rank).padStart(2, '0')}`}</span>
      </span>
      <span className="snapshot-details">
        <strong>{runner.number ? `#${runner.number}` : 'Unknown'}</strong>
        <strong className="numeric">{runner.finishMs === null ? '—' : formatElapsed(runner.finishMs)}</strong>
        <small>{runner.number ? 'Chest number' : `Temporary ID ${runner.id}`}{config.format === 'laps' ? ` · ${runner.laps}/${config.crossings} laps` : ''}</small>
        <small>{runner.finishMs === null ? 'Finish pending' : 'Estimated finish'}</small>
      </span>
      {review && <small className="review-label"><CircleHelp size={14} aria-hidden="true" /> {review}</small>}
    </button>
  </li>)}</ol>

  return <div className="result-table">
    <div className="result-columns" aria-hidden="true"><span>Place</span><span>Runner</span><span>Finish time</span></div>
    <ol className="result-list">{rows.map(({ runner, review }) => <li key={runner.id}>
      <button className="runner-row" onClick={() => onOpen(runner.id)}>
        <span className="runner-rank numeric" aria-label={runner.rank ? `Position ${runner.rank}` : 'Position pending'}>
          {runner.rank ? String(runner.rank).padStart(2, '0') : '—'}
        </span>
        <span className="runner-identity">
          <img src={runnerPhoto(runner.photo)} alt="Illustrative runner snapshot" width="52" height="52" />
          <span className="runner-copy"><strong>{runner.number ? `#${runner.number}` : 'Unknown'}</strong>
            <small>{runner.number ? 'Chest number' : `Temporary ID ${runner.id}`}{config.format === 'laps' ? ` · ${runner.laps}/${config.crossings} laps` : ''}</small>
            {config.format === 'laps' && <progress className="lap-progress" max={config.crossings} value={runner.laps}
              aria-label={`Lap progress for ${runner.number ?? runner.id}`} />}
            {review && <small className="review-label"><CircleHelp aria-hidden="true" size={14} /> Review required</small>}
          </span>
        </span>
        <span className="runner-time numeric">{runner.finishMs === null ? 'In progress' : formatElapsed(runner.finishMs)}</span>
        <ChevronRight className="row-caret" aria-hidden="true" size={18} />
      </button>
    </li>)}</ol>
  </div>
}

function Evidence({ runner, config, others, completed, onSave }: { runner: Runner; config: RaceConfig; others: Runner[]; completed: boolean; onSave: (number: string) => void }) {
  const [number, setNumber] = useState(runner.number ?? '')
  const [status, setStatus] = useState('')
  const review = reviewReason(runner, others, config, completed)

  function correct(event: FormEvent) {
    event.preventDefault()
    if (others.some(other => other.id !== runner.id && other.number === number)) {
      setStatus('That chest number is already assigned in this race.')
      return
    }
    if (number) { onSave(number); setStatus('Chest number saved.') }
  }

  return <section className="screen-enter" aria-labelledby="evidence-title">
    <h1 className="section-title evidence-title" id="evidence-title" tabIndex={-1}>Finish evidence</h1>
    <div className="evidence-grid">
      <figure><img src={runnerPhoto(runner.photo)} alt="Full illustrative runner evidence photograph" /><figcaption>Simulated snapshot · {runner.id}</figcaption></figure>
      <div>
        <dl className="data-list">
          <div><dt>Chest number</dt><dd>{runner.number ?? 'Unknown'}</dd></div>
          <div><dt>Finishing position</dt><dd>{runner.rank ?? 'Pending'}</dd></div>
          <div><dt>Estimated finish</dt><dd className="numeric">{runner.finishMs === null ? 'Pending' : formatElapsed(runner.finishMs)}</dd></div>
          {config.format === 'laps' && <div><dt>Completed laps</dt><dd>{runner.laps} / {config.crossings}</dd></div>}
          <div><dt>Replay</dt><dd>Unavailable for simulated evidence</dd></div>
        </dl>
        {review && <p className="review-label"><CircleHelp size={15} aria-hidden="true" /> Review required · {review}</p>}
        <form className="correction-form" onSubmit={correct}>
          <label className="number-field">Correct chest number<input inputMode="numeric" pattern="[0-9]+" maxLength={8} value={number}
            onChange={event => { setNumber(event.target.value.replace(/\D/g, '')); setStatus('') }} /></label>
          <button type="submit" className="button secondary" disabled={!number}>Save correction</button>
          <p role="status">{status}</p>
        </form>
      </div>
    </div>
  </section>
}

export function Controller({ onExit, pairing }: { onExit: () => void; pairing?: PairedSession }) {
  const main = useRef<HTMLElement>(null)
  const connectionDialog = useRef<HTMLDialogElement>(null)
  const realtime = useSessionSocket(pairing ? {
    sessionId: pairing.sessionId, deviceId: pairing.device.device_id, token: pairing.controllerToken, role: 'CONTROLLER',
  } : null)
  const cameraCount = realtime.status === 'online'
    ? realtime.devices.filter(device => device.role === 'CAMERA' && device.connection_status === 'online').length : 0
  const [config, setConfig] = useState(loadConfig)
  const [history, setHistory] = useState(loadHistory)
  const [page, setPage] = useState<Page>({ kind: 'race' })
  const [calibrated, setCalibrated] = useState(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [corrections, setCorrections] = useState<Record<string, string>>({})
  const [reviewOnly, setReviewOnly] = useState(false)
  const [storageError, setStorageError] = useState(false)
  const active = startedAt !== null
  const setupValid = validConfig(config)
  const nextNumber = Math.max(0, ...history.map(race => race.sequence)) + 1

  useEffect(() => {
    if (startedAt === null) return
    const interval = window.setInterval(() => setElapsed(performance.now() - startedAt), 57)
    return () => window.clearInterval(interval)
  }, [startedAt])

  useEffect(() => { if (!pairing) setStorageError(!saveDemoData(history, config)) }, [history, config, pairing])
  useEffect(() => { main.current?.querySelector('h1')?.focus({ preventScroll: true }) }, [page])

  function liveResults(ms: number) {
    return simulateRunners(config, ms).map(runner => corrections[runner.id]
      ? { ...runner, number: corrections[runner.id], review: false } : runner)
  }

  const runners = active ? liveResults(elapsed) : []
  const resultsPage = page.kind === 'saved' ? page : page.kind === 'evidence' ? page.backTo : undefined
  const saved = resultsPage ? history.find(race => race.id === resultsPage.id) : undefined
  const displayed = saved?.runners ?? runners
  const resultConfig = saved?.config ?? config
  const finishedCount = displayed.filter(runner => runner.rank !== null).length
  const reviewCount = displayed.filter(runner => reviewReason(runner, displayed, resultConfig, Boolean(saved))).length
  const evidence = page.kind === 'evidence' ? displayed.find(runner => runner.id === page.id) : undefined
  const clock = formatElapsed(elapsed)
  const raceState = active ? 'Race in progress' : !setupValid ? 'Check race setup'
    : history.length ? 'Ready for next race' : 'Ready to start'

  function navigate(next: Page) { setPage(next); window.scrollTo({ top: 0, behavior: 'instant' }) }

  function showResults(id: string, fromHistory = false) {
    setReviewOnly(false)
    navigate({ kind: 'saved', id, fromHistory })
  }

  function start() {
    if (!calibrated || active || !setupValid) return
    setCorrections({}); setReviewOnly(false); setElapsed(0); setStartedAt(performance.now())
  }

  function end() {
    if (startedAt === null) return
    const stopped = performance.now() - startedAt
    const record: RaceRecord = { id: `${Date.now()}-${nextNumber}`, sequence: nextNumber, date: new Date().toISOString(), elapsedMs: stopped, config, runners: liveResults(stopped) }
    setHistory(previous => [record, ...previous]); setStartedAt(null); setElapsed(0)
    showResults(record.id)
  }

  function saveNumber(id: string, number: string) {
    const raceId = saved?.id
    if (!raceId) { setCorrections(previous => ({ ...previous, [id]: number })); return }
    const update = (race: RaceRecord) => race.id === raceId ? { ...race, runners: race.runners.map(runner =>
      runner.id === id ? { ...runner, number, review: false } : runner) } : race
    setHistory(previous => previous.map(update))
  }

  return <div className="controller-view">
    <header className="controller-header shell">
      <button className="wordmark" onClick={() => navigate({ kind: 'race' })} aria-label="TrackVelio current race">TRACKVELIO.</button>
      <div className="controller-nav"><button className="connected-label" data-live={Boolean(pairing)} aria-haspopup="dialog" onClick={() => connectionDialog.current?.showModal()}>
        <span className="status-dot" aria-hidden="true" /> {pairing ? `${cameraCount} ${cameraCount === 1 ? 'camera' : 'cameras'} online` : 'Camera connected'}</button>
        <button className="history-link" onClick={() => navigate({ kind: 'history' })}><History size={17} aria-hidden="true" /> History</button></div>
    </header>
    <dialog className="connect-dialog" ref={connectionDialog} aria-labelledby="connection-settings-title"
      onClick={event => { if (event.currentTarget === event.target) event.currentTarget.close() }}>
      <div className="dialog-content">
        <button className="icon-button dialog-close" aria-label="Close device settings" onClick={() => connectionDialog.current?.close()}><X size={23} aria-hidden="true" /></button>
        <h2 className="section-title" id="connection-settings-title">Device settings</h2>
        {pairing ? <SessionDevices pairing={pairing} realtime={realtime}
          active={realtime.raceState?.current_race?.status === 'running'} onExit={onExit} /> : <>
          <p className="connection-status" role="status">Camera connected · simulated session</p>
          <p className="device-detail">{calibrated ? 'Camera ready' : 'Calibration required'}. {active ? 'End the race before disconnecting.' : 'Connection stays active between races.'}</p>
          <button className="button secondary wide" disabled={active} onClick={onExit}>Disconnect camera</button>
        </>}
      </div>
    </dialog>
    <main className="controller-main shell" ref={main}>
      {pairing ? <LiveRace pairing={pairing} realtime={realtime} page={page} navigate={navigate} onExit={onExit}
        renderConfig={(value, onChange) => <ConfigFields config={value} onChange={onChange} manualCrossings />} /> : <>
      <div className="controller-top">
        {page.kind === 'race' ? <><span className="eyebrow">Race simulation</span>
          {!active && <button className="text-button" onClick={onExit}>{pairing ? 'Leave session' : 'Leave demo'}</button>}</>
          : <button className="text-button" onClick={() => navigate(page.kind === 'evidence' && page.backTo ? page.backTo : page.kind === 'saved' && page.fromHistory ? { kind: 'history' } : { kind: 'race' })}>
            <ArrowLeft size={16} aria-hidden="true" /> {page.kind === 'saved' ? page.fromHistory ? 'Back to history' : 'Back to dashboard' : 'Back'}</button>}
      </div>
      {storageError && <p role="status">Local storage is unavailable. Results may be lost when you close this page.</p>}

      {page.kind === 'race' && <>
        <h1 className="section-title" tabIndex={-1}>Race controller</h1>
        <section className="race-scoreboard" aria-label="Race timing and controls">
          <div className="race-timing">
            <div className="timing-header"><span><Timer size={17} aria-hidden="true" /> Elapsed time</span>
              {calibrated && <span className="timing-status" role="status">{raceState}</span>}
            </div>
            <div className="race-clock numeric" aria-label={`Elapsed time ${clock}`}>{clock}</div>
          </div>
          <div className="race-summary">
            <div className="race-context"><span className="eyebrow">Race {String(nextNumber).padStart(2, '0')}</span>
              <span className="camera-state"><Camera size={16} aria-hidden="true" /> {calibrated ? 'Camera ready' : 'Calibration required'}</span></div>
            <p className="race-event"><strong className="numeric">{config.distance > 0 ? `${config.distance} m` : 'Set distance'}</strong>
              <span>{config.format === 'laps' ? `Lap race · ${config.crossings} crossings` : 'Single finish'}</span></p>
            <div className="race-actions" key={active ? 'active' : calibrated ? 'ready' : 'calibrate'}>
              {active ? <button className="race-command" onClick={end}>End Race</button> : <>
                {!calibrated && <button className="race-command" onClick={() => setCalibrated(true)}>Simulate calibration</button>}
                <button className="race-command" onClick={start} disabled={!calibrated || !setupValid}>Start Race</button>
              </>}
            </div>
          </div>
        </section>
        {active ? <section className="race-section" aria-labelledby="results-title">
          <div className="results-heading"><h2 id="results-title">Live results</h2><span><Flag size={15} aria-hidden="true" /> {finishedCount} finished</span></div>
          {runners.length > 0 && <ResultFilters reviewOnly={reviewOnly} count={reviewCount} onChange={setReviewOnly} />}
          <Results runners={runners} config={config} reviewOnly={reviewOnly} onOpen={id => navigate({ kind: 'evidence', id })} />
        </section> : <section className="race-section" aria-labelledby="setup-title">
            <h2 id="setup-title">Race setup</h2>
            <ConfigFields config={config} onChange={setConfig} />
        </section>}
      </>}

      {page.kind === 'history' && <section className="screen-enter"><h1 className="section-title" tabIndex={-1}>Race history</h1>
        {history.length === 0 ? <p className="empty-state">Completed races will appear here.</p> : <ul className="history-list">{history.map(race => <li key={race.id}>
          <button onClick={() => showResults(race.id, true)}>
            <span><strong>Race {String(race.sequence).padStart(2, '0')}</strong><small>{new Date(race.date).toLocaleString()}</small></span>
            <span>{race.config.distance} m · {race.config.format === 'laps' ? 'Lap race' : 'Single finish'}<small>{race.runners.filter(runner => runner.rank !== null).length} finishers</small></span>
            <ChevronRight aria-hidden="true" size={20} />
          </button></li>)}</ul>}
      </section>}
      {page.kind === 'saved' && saved && <section className="race-report" aria-labelledby="race-report-title">
        <p className="eyebrow report-event">Race {String(saved.sequence).padStart(2, '0')} · {saved.config.distance} m · {saved.config.format === 'laps' ? 'Lap race' : 'Single finish'}</p>
        <h1 className="section-title" id="race-report-title" tabIndex={-1}>Race results</h1>
        <p className="saved-meta">{new Date(saved.date).toLocaleString()} · Simulated results</p>
        <dl className="race-totals">
          <div><dt>Elapsed time</dt><dd className="numeric">{formatElapsed(saved.elapsedMs)}</dd></div>
          <div><dt>Finishers</dt><dd className="numeric">{finishedCount}</dd></div>
          <div><dt>Need review</dt><dd className="numeric">{reviewCount}</dd></div>
        </dl>
        <div className="race-section">
          <h2>Finish snapshots</h2>
          {saved.runners.length > 0 && <ResultFilters reviewOnly={reviewOnly} count={reviewCount} onChange={setReviewOnly} />}
          <Results runners={saved.runners} config={saved.config} completed reviewOnly={reviewOnly}
            onOpen={id => navigate({ kind: 'evidence', id, backTo: page })} />
        </div>
      </section>}
      {page.kind === 'evidence' && evidence && <Evidence key={`${page.backTo?.id ?? 'live'}-${evidence.id}`} runner={evidence}
        config={resultConfig} others={displayed} completed={Boolean(saved)} onSave={number => saveNumber(evidence.id, number)} />}
      </>}
    </main>
  </div>
}
