import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_CONFIG, formatElapsed, simulateRunners, suggestedCrossings, validConfig } from '../apps/web/src/race.ts'

const lapRace = { format: 'laps', distance: 1600, trackLength: 400, crossings: 4 }

test('initial departure does not count toward a lap or a finish', () => {
  assert.deepEqual(simulateRunners(lapRace, 0), [])
  assert.deepEqual(simulateRunners(lapRace, 3499), [])
  const [runner] = simulateRunners(lapRace, 3500)
  assert.equal(runner.laps, 1)
  assert.equal(runner.rank, null)
})

test('rank follows the required crossing, and an unreadable number stays unknown', () => {
  assert.equal(simulateRunners(lapRace, 11599)[0].rank, null)
  assert.equal(simulateRunners(lapRace, 11600)[0].rank, 1)
  const unknown = simulateRunners(lapRace, 17000).find(runner => runner.id === 'R3')
  assert.equal(unknown.number, null)
  assert.equal(unknown.review, true)
  assert.equal(unknown.laps, 4)
})

test('custom course supports partial laps and rejects invalid setup', () => {
  assert.equal(suggestedCrossings(1500, 400), 4)
  assert.equal(validConfig({ ...lapRace, crossings: 0 }), false)
  assert.equal(validConfig({ ...lapRace, trackLength: 0 }), false)
  assert.equal(validConfig({ ...lapRace, crossings: 3 }), true)
})

test('single finish uses the first crossing and a stable elapsed clock', () => {
  const [runner] = simulateRunners(DEFAULT_CONFIG, 3500)
  assert.equal(runner.finishMs, 3500)
  assert.equal(runner.rank, 1)
  assert.equal(formatElapsed(123456), '02:03.45')
})
