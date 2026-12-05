import { calibrate, CrossingGate, observeTorso, type Landmark, type Point } from './geometry'
import { RunnerTracker, type Detection } from './tracking'

export type Marks = readonly [Point, Point, Point]
export type LivePose = Detection & { torso: Landmark[] }
export type ClockSample = { sampledAtMs: number; utcMs: number; roundTripMs: number }

export function uprightPoint(point: Point, width: number, height: number, orientation: string, mirrored: boolean): Point {
  'worklet'
  const x = point.x / width
  const y = point.y / height
  const rotated = orientation === 'right' ? { x: 1 - y, y: x }
    : orientation === 'left' ? { x: y, y: 1 - x }
    : orientation === 'down' ? { x: 1 - x, y: 1 - y } : { x, y }
  return { x: mirrored ? 1 - rotated.x : rotated.x, y: rotated.y }
}

export function crossingClock(sample: ClockSample, hostMs: number, frameUncertaintyNs: number, realtime: boolean) {
  const ageMs = Math.abs(hostMs - sample.sampledAtMs)
  return {
    utcMs: sample.utcMs + hostMs - sample.sampledAtMs,
    uncertaintyMs: realtime && ageMs <= 60_000
      ? Math.ceil(sample.roundTripMs / 2 + frameUncertaintyNs / 1e6 + ageMs * 0.0001) : null,
  }
}

export class LiveFinish {
  private tracker = new RunnerTracker()
  private gates = new Map<number, { gate: CrossingGate; seenMs: number }>()
  private originNs: number | undefined

  observe(poses: LivePose[], marks: Marks, atNs: number) {
    const boundary = calibrate(...marks)
    if (!boundary || !Number.isFinite(atNs) || atNs <= 0) return []
    this.originNs ??= atNs
    const relativeNs = Math.round(atNs - this.originNs)
    const timeMs = relativeNs / 1e6
    for (const [id, entry] of this.gates) {
      if (timeMs - entry.seenMs > 600) this.gates.delete(id)
    }
    const crossings: { trackId: number; atNs: number; uncertaintyNs: number; confidence: number }[] = []
    for (const track of this.tracker.update(poses, timeMs)) {
      const pose = track.detection as LivePose
      const entry = this.gates.get(track.id) ?? { gate: new CrossingGate(), seenMs: timeMs }
      entry.seenMs = timeMs
      this.gates.set(track.id, entry)
      const crossing = entry.gate.observe(observeTorso(boundary, pose.torso, relativeNs))
      if (crossing) crossings.push({ trackId: track.id, atNs: this.originNs + crossing.atNs,
        uncertaintyNs: crossing.uncertaintyNs, confidence: pose.score })
    }
    return crossings
  }
}
