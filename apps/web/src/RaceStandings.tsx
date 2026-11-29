import { memo, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { PairedSession } from './pairing'
import { formatElapsed } from './race'
import { CrossingPhoto } from './RaceObservations'
import { correctStandings, readStandings } from './resultsApi'
import type { ScoreCorrection, Standing, Standings } from './resultsApi'

const STATUS: Record<Standing['status'], string> = {
  provisional: 'Provisional',
  confirmed: 'Confirmed',
  review_required: 'Review required',
  unfinished: 'Unfinished',
}

function IdentityCorrection({ result, saving, submit }: {
  result: Standing; saving: boolean; submit: (correction: ScoreCorrection) => Promise<boolean>
}) {
  async function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const reason = String(data.get('reason')).trim()
    const chest = String(data.get('chest')).trim()
    if (await submit({ action: 'identify', participant_id: result.participant_id, chest_number: chest || null, reason })) {
      form.reset()
      const details = form.closest('details')
      if (details) details.open = false
    }
  }

  return <details className="standings-detail">
    <summary>Correct chest number</summary>
    <form className="standings-form" onSubmit={submitForm}>
      <label className="number-field">Chest number<input name="chest" inputMode="numeric" pattern="[0-9]{1,8}"
        maxLength={8} defaultValue={result.chest_number ?? ''} placeholder="Unknown" /></label>
      <label className="number-field">Reason<input name="reason" required maxLength={300} /></label>
      <button className="button secondary" disabled={saving}>Save correction</button>
    </form>
  </details>
}

export const RaceStandings = memo(function RaceStandings({ pairing, raceId, revision, online, lapRace }: {
  pairing: PairedSession; raceId: string; revision?: string; online: boolean; lapRace: boolean
}) {
  const [standings, setStandings] = useState<Standings | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [retry, setRetry] = useState(0)
  const { sessionId, controllerToken: token } = pairing

  useEffect(() => {
    const controller = new AbortController()
    void readStandings({ sessionId, token }, raceId,
      AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(data => {
      if (!controller.signal.aborted) {
        setStandings(data)
        setError('')
      }
    }, () => {
      if (!controller.signal.aborted) setError('Could not load race standings.')
    })
    return () => controller.abort()
  }, [sessionId, token, raceId, revision, online, retry])

  async function saveCorrection(data: ScoreCorrection) {
    if (saving) return false
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await correctStandings({ sessionId, token }, raceId, data)
      setRetry(attempt => attempt + 1)
      setNotice(data.action === 'identify' ? 'Correction saved.' : 'Delayed evidence applied.')
      return true
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the correction.')
      return false
    } finally {
      setSaving(false)
    }
  }

  return <section className="race-section" aria-label={lapRace ? 'Lap progress' : 'Finishing positions'}>
    <h2>{lapRace ? 'Lap progress' : 'Finishing positions'}</h2>
    {error && <p className="connection-status" role="alert">{error} <button className="text-button"
      onClick={() => setRetry(attempt => attempt + 1)}>Reload standings</button></p>}
    {notice && <p className="field-note" role="status">{notice}</p>}
    {!standings && !error && <p className="field-note">Loading standings…</p>}
    {standings && <>
      <p className="field-note">{standings.primary_camera_name
        ? `${standings.primary_camera_name} · Primary finish-line camera` : 'Primary finish-line camera unavailable'}</p>
      {standings.uncorroborated_observations.length > 0 && <p className="field-note">Secondary observations for review
        <strong className="numeric"> {standings.uncorroborated_observations.length}</strong></p>}
      {Boolean(standings.timing_review_count) && <p className="field-note">
        {standings.timing_review_count} offline observations require timing review. See crossing observations.
      </p>}
      {standings.delayed_count > 0 && <details className="standings-detail">
        <summary>{standings.delayed_count} delayed {standings.delayed_count === 1 ? 'observation' : 'observations'} to review</summary>
        <form className="standings-form" onSubmit={event => {
          event.preventDefault()
          const reason = String(new FormData(event.currentTarget).get('reason')).trim()
          void saveCorrection({ action: 'apply_delayed', reason })
        }}>
          <p>Applying delayed evidence can change the saved standings.</p>
          <label className="number-field">Reason<input name="reason" required maxLength={300} /></label>
          <button className="button secondary" disabled={saving}>Apply delayed evidence</button>
        </form>
      </details>}
      {standings.results.length === 0 && <p className="field-note">No runners detected by the primary camera yet.</p>}
      <ul className={lapRace ? 'standings-laps' : 'snapshot-gallery'} aria-label="Runner standings">
        {standings.results.map(result => <li className="standing-row" key={result.participant_id}>
          {result.finish_photo && <div className="standing-photo">
            <CrossingPhoto key={result.finish_photo.id} pairing={pairing} crossing={result.finish_photo} />
          </div>}
          <div className="standing-info">
            <div className="snapshot-details">
              <strong>{result.chest_number ? `#${result.chest_number}` : 'Unknown'}</strong>
              <strong className="numeric">{result.place === null ? '—' : `Place ${result.place}`}</strong>
              <small>{STATUS[result.status]}</small>
              <small className="numeric">{result.finish?.estimated_elapsed_ms != null
                ? `Est. ${formatElapsed(result.finish.estimated_elapsed_ms)}` : 'Finish pending'}</small>
            </div>
            {result.chest_number === null && <p className="standing-track">Track {result.tracking_id}</p>}
            {lapRace && <div className="standing-progress">
              <progress aria-label={`Crossings for ${result.chest_number ?? 'unknown runner'}`}
                max={standings.required_crossings} value={result.passages.length} />
              <span className="numeric">{result.passages.length} / {standings.required_crossings} crossings</span>
              {result.passages.length > 0 && <details className="standings-detail">
                <summary>Split times</summary>
                <ol>{result.passages.map(passage => <li className="numeric" key={passage.event_id}>
                  Crossing {passage.sequence} · {formatElapsed(passage.split_ms)}
                </li>)}</ol>
              </details>}
            </div>}
            {result.issues.length > 0 && <ul className="standing-issues">
              {result.issues.map(issue => <li key={issue}>{issue}</li>)}
            </ul>}
            <IdentityCorrection key={result.chest_number ?? 'unknown'} result={result} saving={saving} submit={saveCorrection} />
          </div>
        </li>)}
      </ul>
    </>}
  </section>
})
