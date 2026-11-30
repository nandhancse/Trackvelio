export type Box = readonly [left: number, top: number, right: number, bottom: number]
export type Detection = { box: Box; score: number }
export type Track = { id: number; detection: Detection; seenMs: number; velocity: readonly [number, number] }

const center = (box: Box) => [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] as const
const offset = ([x1, y1, x2, y2]: Box, x: number, y: number): Box => [x1 + x, y1 + y, x2 + x, y2 + y]

function overlap(a: Box, b: Box) {
  const intersection = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
  const area = (q: Box) => Math.max(0, q[2] - q[0]) * Math.max(0, q[3] - q[1])
  return intersection ? intersection / (area(a) + area(b) - intersection) : 0
}

export class RunnerTracker {
  private tracks: Track[] = []
  private sequence = 0
  private last = -1

  update(detections: Detection[], timeMs: number): Track[] {
    if (!Number.isFinite(timeMs) || timeMs <= this.last) return []
    this.last = timeMs
    this.tracks = this.tracks.filter(track => timeMs - track.seenMs <= 600)
    const available = new Set(this.tracks)
    const updated: Track[] = []
    const good = detections.filter(item => Number.isFinite(item.score) && item.score >= 0.25 &&
      item.box.every(value => Number.isFinite(value) && value >= 0 && value <= 1) &&
      item.box[2] > item.box[0] && item.box[3] > item.box[1])
    const primary = good.filter(item => item.score >= 0.55)
    const secondary = good.filter(item => item.score < 0.55)
    const first = this.associate(primary, available, timeMs, updated, 0.22)
    this.associate(secondary, available, timeMs, updated, 0.38)
    for (const detection of primary) {
      if (!first.has(detection)) updated.push({ id: ++this.sequence, detection, seenMs: timeMs, velocity: [0, 0] })
    }
    this.tracks = [...available, ...updated]
    return updated
  }

  private associate(candidates: Detection[], available: Set<Track>, timeMs: number, updated: Track[], limit: number) {
    const matches = candidates.flatMap(detection => [...available].map(track => {
      const dt = Math.min(timeMs - track.seenMs, 200)
      const estimated = offset(track.detection.box, track.velocity[0] * dt, track.velocity[1] * dt)
      return { detection, track, score: Math.max(overlap(detection.box, estimated), 0.85 * overlap(detection.box, track.detection.box)) }
    })).filter(item => item.score >= limit).sort((a, b) => b.score - a.score)
    const matched = new Set<Detection>()
    for (const { detection, track } of matches) {
      if (matched.has(detection) || !available.delete(track)) continue
      matched.add(detection)
      const before = center(track.detection.box)
      const now = center(detection.box)
      const elapsed = timeMs - track.seenMs
      updated.push({ id: track.id, detection, seenMs: timeMs,
        velocity: [(now[0] - before[0]) / elapsed, (now[1] - before[1]) / elapsed] })
    }
    return matched
  }
}

export class BibVotes {
  private samples: string[] = []

  add(candidate: string | null) {
    if (candidate && /^[0-9]{1,4}$/.test(candidate)) this.samples = [...this.samples.slice(-5), candidate]
  }

  number(): string | null {
    const latest = this.samples.at(-1)
    if (!latest || this.samples.filter(sample => sample === latest).length < 3) return null
    return this.samples.filter(sample => sample !== latest).length <= 1 ? latest : null
  }
}
