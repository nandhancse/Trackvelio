import { memo, useEffect, useRef, useState } from 'react'
import { Camera, CircleHelp, X } from 'lucide-react'
import type { PairedSession } from './pairing'
import { formatElapsed } from './race'
import { fetchSnapshot, readCrossings } from './resultsApi'
import type { Crossing } from './resultsApi'
import type { useSessionSocket } from './useSessionSocket'

type Subscription = ReturnType<typeof useSessionSocket>['subscribeCrossings']

function mergeCrossings(existing: Record<string, Crossing>, incoming: Crossing[]) {
  const next = { ...existing }
  for (const crossing of incoming) {
    if (!next[crossing.id]?.snapshot_available || crossing.snapshot_available) next[crossing.id] = crossing
  }
  return next
}

export function CrossingPhoto({ pairing, crossing }: { pairing: PairedSession; crossing: Crossing }) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const { sessionId, controllerToken } = pairing
  const { id, race_id: raceId, snapshot_available: available, snapshot_expected: expected } = crossing
  const runner = crossing.chest_number ? `runner ${crossing.chest_number}` : 'unknown runner'

  useEffect(() => {
    if (!available) return
    const controller = new AbortController()
    let objectUrl = ''
    void fetchSnapshot({ sessionId, token: controllerToken }, raceId, id,
      AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(image => {
      if (controller.signal.aborted) return
      objectUrl = URL.createObjectURL(image)
      setUrl(objectUrl)
    }, () => {
      if (!controller.signal.aborted) setError(true)
    })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [sessionId, controllerToken, raceId, id, available, retry])

  if (!url) return <div className="snapshot-frame crossing-placeholder">
    <Camera size={23} aria-hidden="true" />
    {error ? <button className="text-button" onClick={() => { setError(false); setRetry(attempt => attempt + 1) }}>
      Retry photo
    </button> : <span>{available ? 'Loading photograph…' : expected ? 'Awaiting snapshot' : 'No snapshot'}</span>}
  </div>

  return <>
    <button className="snapshot-frame crossing-photo" onClick={() => dialog.current?.showModal()}
      aria-label={`Enlarge photograph for ${runner} from ${crossing.camera_name}`}>
      <img src={url} alt={`Snapshot of ${runner}`} />
    </button>
    <dialog ref={dialog} className="connect-dialog crossing-dialog"
      aria-label={`Crossing photograph for ${runner}`}
      onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close() }}>
      <div className="dialog-content">
        <button className="icon-button dialog-close" aria-label="Close photograph" onClick={() => dialog.current?.close()}>
          <X size={23} aria-hidden="true" />
        </button>
        <img src={url} alt={`Original snapshot of ${runner} from ${crossing.camera_name}`} />
      </div>
    </dialog>
  </>
}

export const RaceObservations = memo(function RaceObservations({ pairing, raceId, online, subscribe }: {
  pairing: PairedSession; raceId: string; online: boolean; subscribe: Subscription
}) {
  const [crossings, setCrossings] = useState<Record<string, Crossing>>({})
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const { sessionId, controllerToken } = pairing

  useEffect(() => subscribe(crossing => {
    if (crossing.race_id === raceId) setCrossings(previous => mergeCrossings(previous, [crossing]))
  }), [raceId, subscribe])

  useEffect(() => {
    const controller = new AbortController()
    setError(false)
    void readCrossings({ sessionId, token: controllerToken }, raceId,
      AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(records => {
      if (controller.signal.aborted) return
      setCrossings(previous => mergeCrossings(previous, records))
      setLoaded(true)
    }, () => {
      if (!controller.signal.aborted) setError(true)
    })
    return () => controller.abort()
  }, [sessionId, controllerToken, raceId, online, retry])

  const rows = Object.values(crossings).sort((a, b) =>
    Date.parse(a.crossed_at) - Date.parse(b.crossed_at) || a.id.localeCompare(b.id))
  return <section className="race-section" aria-label="Crossing observations">
    <h2>Crossing observations</h2>
    <p className="field-note" role="status">{rows.length > 0
      ? `${rows.length} ${rows.length === 1 ? 'observation' : 'observations'}`
      : loaded ? 'No crossings received yet.' : error ? 'Could not load crossings.' : 'Loading crossings…'}</p>
    {error && <button className="text-button" onClick={() => setRetry(attempt => attempt + 1)}>Retry loading crossings</button>}
    {rows.length > 0 && <ul className="snapshot-gallery" aria-label="Runner observations">
      {rows.map(crossing => <li key={crossing.id}>
        <CrossingPhoto pairing={pairing} crossing={crossing} />
        <div className="snapshot-details">
          <strong>{crossing.chest_number ? `#${crossing.chest_number}` : 'Unknown'}</strong>
          <strong className="numeric">{crossing.estimated_elapsed_ms === null ? '—' : formatElapsed(crossing.estimated_elapsed_ms)}</strong>
          <small>{crossing.camera_name}{crossing.source === 'SIMULATED' ? ' · Simulated' : ''}</small>
          <small>Estimated race time</small>
        </div>
        {crossing.review_required && <small className="review-label"><CircleHelp size={14} aria-hidden="true" /> Review required</small>}
        {crossing.timing_review && <small className="review-label"><CircleHelp size={14} aria-hidden="true" /> {crossing.timing_review}</small>}
      </li>)}
    </ul>}
  </section>
})
