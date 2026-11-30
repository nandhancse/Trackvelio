import assert from 'node:assert/strict'
import test from 'node:test'
import { acknowledgments, readCameraSession } from '../src/services/protocol.ts'

const camera = '10000000-0000-4000-8000-000000000001'
const session = '20000000-0000-4000-8000-000000000002'
const token = 'A'.repeat(43)
const pairing = { session_id: session, active_session_id: session, status: 'waiting',
  connection_code: '018021', session_token: token, device: { device_id: camera, role: 'CAMERA' } }

test('pairing preserves leading zeroes and rejects an incomplete server grant', () => {
  assert.equal(readCameraSession(pairing).connection_code, '018021')
  assert.equal(readCameraSession({ ...pairing, session_token: undefined }, token).token, token)
  assert.throws(() => readCameraSession({ ...pairing, session_token: undefined }))
  assert.throws(() => readCameraSession({ ...pairing, connection_code: 18021 }))
  assert.throws(() => readCameraSession({ ...pairing, device: { ...pairing.device, role: 'CONTROLLER' } }))
})

test('only a participating camera acknowledges a saved race command', () => {
  const state = { latest_ended_race: null, current_race: { id: 'race', status: 'running',
    start_command_id: 'command', participants: [{ device_id: camera, start_status: 'pending', monitoring_gaps: [] }] } }
  assert.deepEqual(acknowledgments(state, 'unrelated'), [])
  assert.deepEqual(acknowledgments(state, camera), [{ type: 'race.started_ack', race_id: 'race', command_id: 'command' }])
  state.current_race.participants[0].start_status = 'acknowledged'
  assert.deepEqual(acknowledgments(state, camera), [])
})

test('reconnect uses the original command ID and retains an ended race independently', () => {
  const state = { current_race: null, latest_ended_race: { id: 'race', status: 'ended',
    end_command_id: 'end-command', participants: [{ device_id: camera, end_status: 'timed_out', end_recovered_at: null }] } }
  assert.deepEqual(acknowledgments(state, camera), [{ type: 'race.recovered', race_id: 'race', command_id: 'end-command' }])
})
