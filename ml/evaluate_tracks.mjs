import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { calibrate, CrossingGate, observeTorso } from '../apps/mobile/src/analysis/geometry.ts'
import { RunnerTracker } from '../apps/mobile/src/analysis/tracking.ts'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { boundary: { type: 'string' } },
})
const [file] = positionals
const coordinates = values.boundary?.split(',').map(Number)
if (!file || coordinates?.length !== 6) {
  throw new Error('Pass the detection JSONL and --boundary=x1,y1,x2,y2,approachX,approachY in normalized image coordinates.')
}
const [x1, y1, x2, y2, x3, y3] = coordinates
const boundary = calibrate({ x: x1, y: y1 }, { x: x2, y: y2 }, { x: x3, y: y3 })
if (!boundary) throw new Error('The axis, lane extent, or approach point is invalid.')

const tracker = new RunnerTracker()
const gates = new Map()
let frames = 0
let trackedFrames = 0
let previousMs = -1
const tracksSeen = new Set()
const crossings = []
for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
  if (!line.trim()) continue
  const { frame, video_position_ms: timeMs, people } = JSON.parse(line)
  if (typeof timeMs !== 'number' || timeMs <= previousMs) {
    throw new Error('Tracking requires strictly increasing decoded video timestamps.')
  }
  previousMs = timeMs
  frames++
  const detections = people.map(person => ({ ...person, frame }))
  const tracks = tracker.update(detections, timeMs)
  if (tracks.length) trackedFrames++
  for (const [id, gate] of gates) {
    if (timeMs - gate.seenMs > 600) gates.delete(id)
  }
  for (const track of tracks) {
    tracksSeen.add(track.id)
    const torso = [5, 6, 11, 12].map(index => {
      const [x, y, confidence] = track.detection.keypoints[index]
      return { x, y, confidence }
    })
    const observation = observeTorso(boundary, torso, Math.round(timeMs * 1_000_000))
    if (!observation) continue
    const previous = gates.get(track.id)
    const gate = previous?.gate ?? new CrossingGate()
    const crossing = gate.observe(observation)
    if (crossing) {
      const evidenceFrame = previous && Math.abs(previous.seenMs * 1_000_000 - crossing.atNs) <=
        Math.abs(observation.atNs - crossing.atNs) ? previous.frame : frame
      crossings.push({ track_id: track.id, video_position_ms: crossing.atNs / 1_000_000,
        uncertainty_ms: crossing.uncertaintyNs / 1_000_000, evidence_frame: evidenceFrame, review_required: true })
    }
    gates.set(track.id, { gate, seenMs: timeMs, frame })
  }
}
console.log(JSON.stringify({ frames, frames_with_tracks: trackedFrames, temporary_tracks: tracksSeen.size, crossings }, null, 2))
