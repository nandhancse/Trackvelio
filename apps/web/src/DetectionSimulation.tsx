import { useEffect, useState } from 'react'
import { runnerPhoto } from './race'
import type { RaceState } from './raceApi'
import { enqueue, hasFailed, queuePhoto, resend, retryFailed } from './cameraOutbox'
import type { CameraGrant, QueuedCrossing } from './cameraOutbox'
import type { useCameraOutbox } from './useCameraOutbox'
import { repeatedSimulatedPassage, simulatedCrossing } from './detectionAdapter'

export default function DetectionSimulation({ grant, outbox, state, online, authorized }: {
  grant: CameraGrant; outbox: ReturnType<typeof useCameraOutbox>; state: RaceState | null; online: boolean; authorized: boolean
}) {
  const [sample, setSample] = useState<Blob | null>(null)
  const [lapRunner, setLapRunner] = useState('018')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const race = state?.current_race
  const rows = outbox.rows
  const last = rows.at(-1)
  const numbers = Array.from(new Set(['018', ...rows.filter(row => row.raceId === race?.id)
    .map(row => row.data.chest_number).filter((chest): chest is string => chest !== null)]))
  const nextNumber = String(Math.max(...numbers.map(Number)) + 1).padStart(3, '0')
  const ready = authorized && outbox.loaded && race?.status === 'running' && race.participants.some(camera =>
    camera.device_id === grant.deviceId && (camera.started_ack_at || camera.start_recovered_at))
  const failed = rows.find(hasFailed)

  useEffect(() => {
    const controller = new AbortController()
    void fetch(runnerPhoto(1), { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error('The sample photograph could not be loaded.')
      return response.blob()
    }).then(blob => { if (!controller.signal.aborted) setSample(blob) }).catch(() => {})
    return () => controller.abort()
  }, [])

  async function perform(action: () => Promise<string>) {
    if (busy) return
    setBusy(true)
    setNotice('')
    setError('')
    try {
      const message = await action()
      await outbox.refresh()
      setNotice(message)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not send the simulation.')
    } finally {
      setBusy(false)
    }
  }

  function simulate(chestNumber: string | null, kind: 'finish_plane' | 'departure' = 'finish_plane') {
    if (!ready || !race?.started_at || !state || busy) return
    const crossedAt = Math.max(Date.parse(race.started_at), Date.parse(state.server_time) + performance.now() - state.receivedAt)
    void perform(async () => {
      await enqueue(grant, race.id, simulatedCrossing({
        chestNumber, captureMs: crossedAt, kind, offline: !online,
        uncertaintyMs: Math.min(60000, 40 + Math.ceil(Math.max(0, performance.now() - state.receivedAt) / 10000)),
      }))
      return `Crossing queued for ${chestNumber ?? 'Unknown'}.`
    })
  }

  function uploadSample(row: QueuedCrossing) {
    void perform(async () => {
      const image = sample ?? await fetch(runnerPhoto(1), { signal: AbortSignal.timeout(8000) }).then(response => {
        if (!response.ok) throw new Error('The sample photograph could not be loaded.')
        return response.blob()
      })
      if (!image) throw new Error('The sample photograph could not be loaded.')
      await queuePhoto(grant, row.id, image)
      return 'Sample photograph queued on this device.'
    })
  }

  return <section className="detection-simulation" aria-labelledby="detection-simulation-title">
    <h3 id="detection-simulation-title">Development simulation</h3>
    {!ready && <p>Start a race from the teacher dashboard to send a simulated crossing.</p>}
    <div className="role-actions">
      <button className="button secondary" disabled={!ready || busy} onClick={() => simulate('018')}>Simulate runner 018</button>
      <button className="button secondary" disabled={!ready || busy} onClick={() => simulate(nextNumber)}>Simulate another runner</button>
      <button className="button secondary" disabled={!ready || busy} onClick={() => simulate(null)}>Simulate unreadable number</button>
    </div>
    {race?.race_type === 'laps' && <div className="role-actions">
      <label className="number-field">Lap runner
        <select value={lapRunner} onChange={event => setLapRunner(event.currentTarget.value)}>
          {numbers.map(chest => <option key={chest}>{chest}</option>)}
          <option value="unknown">Unknown</option>
        </select>
      </label>
      <button className="button secondary" disabled={!ready || busy} onClick={() =>
        simulate(lapRunner === 'unknown' ? null : lapRunner, 'departure')}>Simulate departure</button>
      <button className="button secondary" disabled={!ready || busy} onClick={() =>
        simulate(lapRunner === 'unknown' ? null : lapRunner)}>Simulate return crossing</button>
    </div>}
    {last && <div className="role-actions">
      <button className="button secondary" disabled={busy || Boolean(last.photo)} onClick={() => uploadSample(last)}>Upload sample photograph</button>
      <button className="button secondary" disabled={busy || last.event.status !== 'acknowledged'} onClick={() => void perform(async () => {
        await resend(grant, last.id); return 'Observation queued for a retry.'
      })}>Resubmit same event</button>
      <button className="button secondary" disabled={busy || last.event.status !== 'acknowledged' || !ready}
        onClick={() => void perform(async () => {
          await enqueue(grant, last.raceId, repeatedSimulatedPassage(last.data))
          return 'Repeated passage queued.'
        })}>Repeat same passage</button>
    </div>}
    {(busy || notice) && <p role="status">{busy ? 'Saving simulation…' : notice}</p>}
    {outbox.loaded && <p role="status" data-testid="evidence-queue">
      {outbox.pending} pending · {rows.filter(row => row.event.status === 'uploading' || row.photo?.status === 'uploading').length} uploading · {outbox.failed} failed
    </p>}
    {last && <p>Last event: {last.event.status}{last.photo ? ` · Photo: ${last.photo.status}` : ''}</p>}
    {failed && <><p role="alert">Evidence kept on this device. {failed.event.error || failed.photo?.error}</p>
      <button className="button secondary" disabled={busy} onClick={() => void perform(async () => {
        await retryFailed(grant); return 'Failed uploads are ready to retry.'
      })}>Retry failed uploads</button></>}
    {(error || outbox.error) && <p role="alert">{error || outbox.error}</p>}
  </section>
}
