export type Device = { device_id: string; name: string; role: 'CAMERA' | 'CONTROLLER'; connection_status: string }
export type CameraSession = {
  session_id: string
  active_session_id: string
  status: 'waiting' | 'paired' | 'expired'
  connection_code: string | null
  code_expires_at: string
  device: Device
  token: string
}
export type Participant = {
  device_id: string
  start_status: string
  end_status: string
  start_recovered_at: string | null
  end_recovered_at: string | null
  monitoring_gaps: { ended_at: string | null }[]
}
export type Race = {
  id: string
  status: 'configured' | 'running' | 'ended'
  distance_m: number
  race_type: 'single' | 'laps'
  started_at: string | null
  ended_at: string | null
  start_command_id: string | null
  end_command_id: string | null
  participants: Participant[]
}
export type RaceState = { current_race: Race | null; latest_ended_race: Race | null; server_time: string }
export type Command = { type: string; race_id: string; command_id: string }

export function readCameraSession(data: unknown, currentToken?: string): CameraSession {
  const session = data as Partial<CameraSession> & { is_active?: boolean; session_token?: string }
  const token = currentToken ?? session?.session_token
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
  if (!session?.session_id || !uuid.test(session.session_id) || !session.active_session_id ||
      !uuid.test(session.active_session_id) || !session.device?.device_id || !uuid.test(session.device.device_id) ||
      session.device.role !== 'CAMERA' || !session.status ||
      !['waiting', 'paired', 'expired'].includes(session.status) || !token || !/^[A-Za-z0-9_-]{43}$/.test(token) ||
      (session.status === 'waiting' && !/^[0-9]{6}$/.test(session.connection_code ?? ''))) {
    throw new Error('The server did not return a usable camera session.')
  }
  return { session_id: session.session_id, active_session_id: session.active_session_id,
    device: session.device, status: session.status, connection_code: session.connection_code ?? null,
    code_expires_at: session.code_expires_at ?? '', token }
}

export function acknowledgments(state: RaceState, deviceId: string): Command[] {
  const commands: Command[] = []
  const race = state.current_race
  const participant = race?.participants.find(item => item.device_id === deviceId)
  if (race?.status === 'running' && race.start_command_id && participant) {
    if (participant.start_status === 'pending') {
      commands.push({ type: 'race.started_ack', race_id: race.id, command_id: race.start_command_id })
    }
    if ((participant.start_status === 'timed_out' && !participant.start_recovered_at) ||
        participant.monitoring_gaps.some(gap => gap.ended_at === null)) {
      commands.push({ type: 'race.recovered', race_id: race.id, command_id: race.start_command_id })
    }
  }
  const ended = state.latest_ended_race
  const endParticipant = ended?.participants.find(item => item.device_id === deviceId)
  if (ended?.end_command_id && endParticipant) {
    if (endParticipant.end_status === 'pending') {
      commands.push({ type: 'race.ended_ack', race_id: ended.id, command_id: ended.end_command_id })
    } else if (endParticipant.end_status === 'timed_out' && !endParticipant.end_recovered_at) {
      commands.push({ type: 'race.recovered', race_id: ended.id, command_id: ended.end_command_id })
    }
  }
  return commands
}
