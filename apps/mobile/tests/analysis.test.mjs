import assert from 'node:assert/strict'
import test from 'node:test'
import { calibrate, CrossingGate, observeTorso } from '../src/analysis/geometry.ts'
import { BibVotes, RunnerTracker } from '../src/analysis/tracking.ts'

const boundary = calibrate({ x: 0.5, y: 0.1 }, { x: 0.5, y: 0.9 }, { x: 0.25, y: 0.5 })
const torso = x => [0.35, 0.4, 0.5, 0.55].map((y, i) => ({ x: x - i * 0.003, y, confidence: 0.9 }))

test('a manually set direction and leading torso edge yield one provisional crossing', () => {
  const gate = new CrossingGate()
  assert.equal(gate.observe(observeTorso(boundary, torso(0.46), 100_000_000)), null)
  const crossed = gate.observe(observeTorso(boundary, torso(0.54), 160_000_000))
  assert.equal(crossed.atNs, 130_000_000)
  assert.ok(crossed.uncertaintyNs >= 30_000_000)
  assert.equal(crossed.reviewRequired, true)
  assert.equal(gate.observe(observeTorso(boundary, torso(0.59), 200_000_000)), null)
})

test('reverse, low-confidence, long-gap, and outside-lane observations yield no crossing', () => {
  assert.equal(calibrate({x:.2,y:.2},{x:.2,y:.3},{x:.1,y:.2}), null)
  const gate = new CrossingGate()
  assert.equal(gate.observe(observeTorso(boundary, torso(0.55), 100_000_000)), null)
  assert.equal(gate.observe(observeTorso(boundary, torso(0.44), 150_000_000)), null)
  const bad = torso(0.56)
  bad[0].confidence = 0.2
  assert.equal(observeTorso(boundary, bad, 170_000_000), null)
  assert.equal(gate.observe(observeTorso(boundary, torso(0.55), 850_000_000)), null)
  const elsewhere = torso(0.62).map(point => ({ ...point, y: 0.98 }))
  assert.equal(gate.observe(observeTorso(boundary, elsewhere, 890_000_000)), null)
})

test('tracking recovers a weak detection and expires temporary identities', () => {
  const tracker = new RunnerTracker()
  const a = { box: [.1,.1,.24,.38], score: .9 }
  const b = { box: [.6,.45,.75,.77], score: .9 }
  const [one, two] = tracker.update([a,b], 0)
  const next = tracker.update([{ ...b, score: .48 }, { ...a, score: .88 }], 44)
  assert.deepEqual(next.map(track => track.id), [one.id, two.id])
  assert.equal(tracker.update([a], 40).length, 0)
  assert.notEqual(tracker.update([a], 900)[0].id, one.id)
})

test('bib votes retain leading zeroes and keep uncertain identities unknown', () => {
  const votes = new BibVotes()
  for (const reading of ['018', '018', '019']) votes.add(reading)
  assert.equal(votes.number(), null)
  votes.add('018')
  assert.equal(votes.number(), '018')
  votes.add('019')
  assert.equal(votes.number(), null)
})
