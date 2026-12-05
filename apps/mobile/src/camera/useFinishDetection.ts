import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { HybridFrameConverter, type Frame } from 'react-native-vision-camera'
import { NitroModules } from 'react-native-nitro-modules'
import { createSynchronizable, scheduleOnRN } from 'react-native-worklets'
import { crossingClock, LiveFinish, uprightPoint, type ClockSample, type LivePose, type Marks } from '../analysis/liveFinish'
import { device, type EvidenceCounts } from '../services/device'
import type { Race } from '../services/protocol'

const converter = NitroModules.box(HybridFrameConverter)

type FrameSample = { path: string; raceId: string; atNs: number; marks: Marks; geometry: string }
type FinishContext = {
  race: Race | null
  marks: Marks | null
  clock: ClockSample | null
  realtime: boolean
  online: boolean
  scope: string
  deviceId: string
}

export function useFinishDetection(context: FinishContext, onEvidence: (counts: EvidenceCounts) => void,
  onMessage: (value: string) => void) {
  const latest = useRef<FinishContext | null>(context)
  latest.current = context
  const run = useRef<{
    raceId: string; geometry: string; marks: Marks | null; finish: LiveFinish; offsetMs: number
  }>(null)
  const saved = useRef<string>(null)
  const [savedRaceId, setSavedRaceId] = useState<string>()
  const [detected, setDetected] = useState<{ raceId: string; people: number }>()
  const sampling = useMemo(() => createSynchronizable({ busy: false, lastNs: 0 }), [])
  useEffect(() => () => { latest.current = null }, [])

  const receive = useCallback(async (sample: FrameSample) => {
    try {
      const current = latest.current
      const race = current?.race
      if (!current || race?.id !== sample.raceId || race.id === saved.current || !race.started_at || !current.clock) return
      const poses = JSON.parse(await device.inspectLiveCapture(sample.path)) as {
        people: LivePose[]; received_at_ms: number
      }
      if (latest.current?.race?.id !== race.id || latest.current.marks !== current.marks ||
          latest.current.scope !== current.scope) return
      setDetected(previous => previous?.raceId === race.id && previous.people === poses.people.length
        ? previous : { raceId: race.id, people: poses.people.length })
      if (!run.current || run.current.raceId !== race.id || run.current.geometry !== sample.geometry ||
          run.current.marks !== current.marks) {
        run.current = { raceId: race.id, geometry: sample.geometry, marks: current.marks,
          finish: new LiveFinish(), offsetMs: Number.POSITIVE_INFINITY }
      }
      const active = run.current
      active.offsetMs = Math.min(active.offsetMs, poses.received_at_ms - sample.atNs / 1e6)
      const offsetMs = current.realtime ? 0 : active.offsetMs
      const crossings = active.finish.observe(poses.people, sample.marks, sample.atNs)
      // This single-runner preview saves one finish per race.
      const crossing = crossings[0]
      if (!crossing) return
      const stamp = crossingClock(current.clock, crossing.atNs / 1e6 + offsetMs,
        crossing.uncertaintyNs, current.realtime)
      if (stamp.utcMs <= Date.parse(race.started_at)) return
      const id = await device.newEventId()
      await device.enqueue(current.scope, race.id, id, JSON.stringify({
        id, device_id: current.deviceId, runner_tracking_id: 'live-' + id,
        chest_number: null, crossed_at: new Date(stamp.utcMs).toISOString(),
        clock_uncertainty_ms: stamp.uncertaintyMs, confidence: crossing.confidence.toFixed(4),
        passage_id: id, source: 'CAMERA_AI', crossing_kind: 'finish_plane', checkpoint: 'finish',
        snapshot_expected: true, review_required: true, captured_offline: !latest.current?.online,
      }), sample.path)
      saved.current = race.id
      if (latest.current) {
        setSavedRaceId(race.id)
        onEvidence(await device.evidenceCounts(current.scope))
        onMessage('Finish saved. The result and snapshot will sync to the dashboard.')
      }
    } catch (failure) {
      if (latest.current) onMessage(failure instanceof Error ? failure.message : 'Could not save the live finish.')
    } finally {
      await device.discardLiveCapture(sample.path).catch(() => {})
      sampling.setBlocking({ busy: false, lastNs: sample.atNs })
    }
  }, [onEvidence, onMessage, sampling])

  const failed = useCallback(() => {
    if (latest.current?.race) onMessage('A camera frame could not be saved for analysis.')
  }, [onMessage])

  const raceId = context.race?.id === savedRaceId ? undefined : context.race?.id
  const marks = context.marks
  const captureFrame = (frame: Frame) => {
    'worklet'
    if (!raceId || !marks) return
    const atNs = frame.timestamp
    const prior = sampling.getBlocking()
    if (prior.busy || (atNs >= prior.lastNs && atNs - prior.lastNs < 120_000_000)) return
    const width = frame.width
    const height = frame.height
    const orientation = frame.orientation
    const mirrored = frame.isMirrored
    const geometry = width + ':' + height + ':' + orientation + ':' + mirrored
    sampling.setBlocking({ busy: true, lastNs: atNs })
    try {
      const points = marks.map(mark => uprightPoint(frame.convertCameraPointToFramePoint(mark),
        width, height, orientation, mirrored)) as unknown as Marks
      const original = converter.unbox().convertFrameToImage(frame)
      const scale = Math.min(1, 960 / Math.max(original.width, original.height))
      const photo = scale < 1 ? original.resize(Math.round(original.width * scale), Math.round(original.height * scale)) : original
      if (photo !== original) original.dispose()
      photo.saveToTemporaryFileAsync('jpg', 88).then(path => {
        photo.dispose()
        scheduleOnRN(receive, { path, atNs, raceId, marks: points, geometry })
      }, () => {
        photo.dispose()
        sampling.setBlocking({ busy: false, lastNs: atNs })
        scheduleOnRN(failed)
      })
    } catch {
      sampling.setBlocking({ busy: false, lastNs: atNs })
      scheduleOnRN(failed)
    }
  }
  return { captureFrame, people: detected?.raceId === raceId ? detected?.people : undefined }
}
