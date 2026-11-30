export type Point = { x: number; y: number }
export type Landmark = Point & { confidence: number }
export type Calibration = { start: Point; end: Point; approach: Point; approachSign: number }
export type BoundaryObservation = { atNs: number; leadingDistance: number; along: number }
export type Crossing = { atNs: number; uncertaintyNs: number; reviewRequired: boolean }

const dot = (p: Point, q: Point) => p.x * q.x + p.y * q.y
const from = (p: Point, q: Point): Point => ({ x: p.x - q.x, y: p.y - q.y })
const normalized = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.y) &&
  p.x >= 0 && p.y >= 0 && p.x <= 1 && p.y <= 1

export function calibrate(start: Point, end: Point, approach: Point): Calibration | null {
  if (![start, end, approach].every(normalized)) return null
  const edge = from(end, start)
  const length = Math.hypot(edge.x, edge.y)
  if (length < 0.12) return null
  const side = dot(from(approach, start), { x: -edge.y, y: edge.x }) / length
  if (Math.abs(side) < 0.035) return null
  return { start, end, approach, approachSign: Math.sign(side) }
}

export function observeTorso(calibration: Calibration, shouldersAndHips: Landmark[], atNs: number): BoundaryObservation | null {
  if (!Number.isSafeInteger(atNs) || atNs < 0 || shouldersAndHips.length !== 4 ||
      shouldersAndHips.some(point => !normalized(point) || !Number.isFinite(point.confidence) || point.confidence < 0.45)) return null
  const edge = from(calibration.end, calibration.start)
  const length = Math.hypot(edge.x, edge.y)
  const tangent = { x: edge.x / length, y: edge.y / length }
  const normal = { x: -tangent.y * calibration.approachSign, y: tangent.x * calibration.approachSign }
  let leadingDistance = Number.POSITIVE_INFINITY
  let along = 0
  for (const point of shouldersAndHips) {
    const delta = from(point, calibration.start)
    const signedDistance = dot(delta, normal)
    if (signedDistance < leadingDistance) {
      leadingDistance = signedDistance
      along = dot(delta, tangent) / length
    }
  }
  return { atNs, leadingDistance, along }
}

export class CrossingGate {
  private prior: BoundaryObservation | null = null
  private approaching = false
  private finished = false

  observe(observation: BoundaryObservation | null): Crossing | null {
    if (this.finished || !observation) return null
    const before = this.prior
    if (before && observation.atNs <= before.atNs) return null
    if (observation.leadingDistance === 0) return null
    this.prior = observation
    if (observation.leadingDistance > 0.025 && observation.along >= 0 && observation.along <= 1) this.approaching = true
    if (!before || !this.approaching || before.leadingDistance <= 0 || observation.leadingDistance >= 0) return null
    const interval = observation.atNs - before.atNs
    const portion = before.leadingDistance / (before.leadingDistance - observation.leadingDistance)
    const along = before.along + (observation.along - before.along) * portion
    this.approaching = false
    if (along < 0 || along > 1 || interval > 400_000_000) return null
    this.finished = true
    return { atNs: before.atNs + Math.round(interval * portion),
      uncertaintyNs: Math.max(Math.ceil(interval * portion), Math.ceil(interval * (1 - portion))),
      reviewRequired: true }
  }
}
