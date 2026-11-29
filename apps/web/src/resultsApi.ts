type ResultsGrant = { sessionId: string; token: string }

export type Crossing = {
  id: string
  race_id: string
  camera_id: string
  camera_name: string
  runner_tracking_id: string
  chest_number: string | null
  crossed_at: string
  received_at: string
  estimated_elapsed_ms: number | null
  snapshot_available: boolean
  snapshot_expected: boolean
  source: 'SIMULATED' | 'CAMERA_AI' | 'RFID' | 'HYBRID'
  review_required: boolean
  timing_review?: string
}

export type CrossingInput = Pick<Crossing, 'id' | 'runner_tracking_id' | 'chest_number' | 'crossed_at' | 'source' | 'snapshot_expected'> & {
  crossing_kind?: 'finish_plane' | 'departure' | 'unclassified' | 'zone'
  checkpoint?: string
  passage_id?: string
  clock_uncertainty_ms?: number
  confidence?: string
  captured_offline?: boolean
}

export type Standing = {
  participant_id: string
  tracking_id: string
  chest_number: string | null
  place: number | null
  status: 'provisional' | 'confirmed' | 'review_required' | 'unfinished'
  issues: string[]
  finish: Crossing | null
  finish_photo: Crossing | null
  passages: { event_id: string; sequence: number; split_ms: number; corroboration_ids: string[] }[]
}

export type Standings = {
  ended: boolean
  primary_camera_name: string | null
  required_crossings: number
  results: Standing[]
  delayed_count: number
  timing_review_count?: number
  uncorroborated_observations: string[]
}

export type ScoreCorrection = { reason: string } & (
  { action: 'identify'; participant_id: string; chest_number: string | null } | { action: 'apply_delayed' }
)

export class ResultsRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

function resultsUrl(sessionId: string, raceId: string) {
  return `/api/results/sessions/${sessionId}/races/${raceId}/`
}

function crossingsUrl(sessionId: string, raceId: string) {
  return resultsUrl(sessionId, raceId) + 'crossings/'
}

async function requestResults(grant: ResultsGrant, path: string, init: RequestInit) {
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${grant.token}`)
  const response = await fetch(path, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(10000) })
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    const fieldError = data && Object.values(data).find(value => Array.isArray(value) && typeof value[0] === 'string')
    throw new ResultsRequestError(typeof data?.detail === 'string' ? data.detail
      : Array.isArray(fieldError) ? fieldError[0] : 'Could not access race observations.', response.status)
  }
  return response
}

export async function readCrossings(grant: ResultsGrant, raceId: string, signal: AbortSignal): Promise<Crossing[]> {
  return (await requestResults(grant, crossingsUrl(grant.sessionId, raceId), { signal })).json()
}

export async function sendCrossing(grant: ResultsGrant, raceId: string, data: CrossingInput, signal?: AbortSignal) {
  const response = await requestResults(grant, crossingsUrl(grant.sessionId, raceId), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), signal,
  })
  return { crossing: await response.json() as Crossing, created: response.status === 201 }
}

export async function uploadSnapshot(grant: ResultsGrant, raceId: string, eventId: string, image: Blob, signal?: AbortSignal): Promise<Crossing> {
  const form = new FormData()
  form.append('snapshot', image, 'sample.webp')
  return (await requestResults(grant, `${crossingsUrl(grant.sessionId, raceId)}${eventId}/snapshot/`, {
    method: 'POST', body: form, signal,
  })).json()
}

export async function fetchSnapshot(grant: ResultsGrant, raceId: string, eventId: string, signal: AbortSignal) {
  return (await requestResults(grant, `${crossingsUrl(grant.sessionId, raceId)}${eventId}/snapshot/`, { signal })).blob()
}

export async function readStandings(grant: ResultsGrant, raceId: string, signal: AbortSignal): Promise<Standings> {
  return (await requestResults(grant, resultsUrl(grant.sessionId, raceId) + 'standings/', { signal })).json()
}

export async function correctStandings(grant: ResultsGrant, raceId: string, data: ScoreCorrection): Promise<Standings> {
  return (await requestResults(grant, resultsUrl(grant.sessionId, raceId) + 'standings/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })).json()
}
