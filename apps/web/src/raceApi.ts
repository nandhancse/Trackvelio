import type { PairedSession } from './pairing'
import type { RaceConfig } from './race'

export type AckStatus = 'not_requested' | 'pending' | 'acknowledged' | 'timed_out' | 'superseded'
export type RaceCamera = {
  device_id: string
  name: string
  started_ack_at: string | null
  start_recovered_at?: string | null
  end_recovered_at?: string | null
  monitoring_gaps?: { started_at: string; ended_at: string | null }[]
  start_status: AckStatus
  end_status: AckStatus
}
export type LiveRaceRecord = {
  id: string
  race_type: RaceConfig['format']
  distance_m: number
  track_length_m: number | null
  crossings_required: number | null
  first_crossing_m: number | null
  status: 'configured' | 'running' | 'ended'
  started_at: string | null
  ended_at: string | null
  start_command_id?: string | null
  end_command_id?: string | null
  start_deadline_at: string | null
  end_deadline_at: string | null
  primary_camera_id: string | null
  participants: RaceCamera[]
}
export type RaceState = {
  current_race: LiveRaceRecord | null
  latest_ended_race: LiveRaceRecord | null
  server_time: string
  receivedAt: number
}
type RaceStatePayload = Omit<RaceState, 'receivedAt'>
type RaceResponse = { race: LiveRaceRecord; state: RaceStatePayload }

export function receivedRaceState(state: RaceStatePayload): RaceState {
  return { ...state, receivedAt: performance.now() }
}

export function newestRaceState(first: RaceState | null, second: RaceState | null) {
  return second && (!first || second.server_time >= first.server_time) ? second : first
}

async function raceRequest<T>(pairing: PairedSession, path: string, body?: object): Promise<T> {
  const response = await fetch(`/api/races/sessions/${pairing.sessionId}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${pairing.controllerToken}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) {
    const fieldError = data && Object.values(data).find(value => Array.isArray(value) && typeof value[0] === 'string')
    throw new Error(typeof data?.detail === 'string' ? data.detail
      : Array.isArray(fieldError) ? fieldError[0] : 'Could not reach the race service.')
  }
  return data as T
}

export async function readRaceState(pairing: PairedSession) {
  return receivedRaceState(await raceRequest<RaceStatePayload>(pairing, 'current/'))
}

export function readRaceHistory(pairing: PairedSession) {
  return raceRequest<LiveRaceRecord[]>(pairing, 'history/')
}

export function configureRace(pairing: PairedSession, config: RaceConfig) {
  return raceRequest<RaceResponse>(pairing, '', {
    race_type: config.format,
    distance_m: config.distance,
    ...(config.format === 'laps' && {
      track_length_m: config.trackLength,
      crossings_required: config.crossings,
      first_crossing_m: config.firstCrossing || null,
      min_lap_interval_ms: config.minLapIntervalMs ?? 2000,
    }),
  })
}

export function commandRace(pairing: PairedSession, id: string, command: 'start' | 'end') {
  return raceRequest<RaceResponse>(pairing, `${id}/${command}/`, {})
}

export function raceFormat(race: LiveRaceRecord) {
  return race.race_type === 'laps' ? `Lap race · ${race.crossings_required} crossings` : 'Single finish'
}
