import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { calibrate, CrossingGate, observeTorso } from '../src/analysis/geometry.ts'
import { BibVotes, RunnerTracker } from '../src/analysis/tracking.ts'

const metroImports = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('/analysis/liveFinish.ts') && ['./geometry', './tracking'].includes(specifier)) {
      return next(specifier + '.ts', context)
    }
    return next(specifier, context)
  },
})
const { LiveFinish, crossingClock, uprightPoint } = await import('../src/analysis/liveFinish.ts')
metroImports.deregister()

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

test('live pose tracking emits one forward crossing without a bib and ignores reverse travel', () => {
  const marks = [{ x: 0.5, y: 0.1 }, { x: 0.5, y: 0.9 }, { x: 0.25, y: 0.5 }]
  const samples = [0.39, 0.44, 0.49, 0.54, 0.59, 0.64]
  const startNs = 8_000_000_000
  const stepNs = 125_000_000
  const replay = positions => {
    const finish = new LiveFinish()
    return positions.flatMap((x, i) => finish.observe([
      { box: [x - 0.12, 0.18, x + 0.12, 0.84], torso: torso(x), score: 0.9 },
    ], marks, startNs + i * stepNs))
  }
  const crossings = replay(samples)
  assert.equal(crossings.length, 1)
  assert.ok(crossings[0].atNs > startNs + 2 * stepNs)
  assert.ok(crossings[0].atNs < startNs + 3 * stepNs)
  assert.deepEqual(replay(samples.toReversed()), [])
})

test('live analysis transforms frame points and uses an explicit clock uncertainty', () => {
  assert.deepEqual(uprightPoint({ x: 48, y: 144 }, 192, 288, 'right', false), { x: 0.5, y: 0.25 })
  assert.deepEqual(uprightPoint({ x: 48, y: 72 }, 192, 288, 'left', true), { x: 0.75, y: 0.75 })
  const sample = { sampledAtMs: 32_000, utcMs: 1_700_000_000_000, roundTripMs: 80 }
  assert.deepEqual(crossingClock(sample, 32_250, 25_000_000, true),
    { utcMs: 1_700_000_000_250, uncertaintyMs: 66 })
  assert.equal(crossingClock(sample, 32_250, 25_000_000, false).uncertaintyMs, null)
})
