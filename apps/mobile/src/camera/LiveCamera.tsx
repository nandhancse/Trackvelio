import { useEffect, useMemo, useRef, useState } from 'react'
import { AppState, Linking, ScrollView, StyleSheet, View } from 'react-native'
import { Camera, CommonResolutions, useCameraDevice, useCameraPermission, useFrameOutput,
  usePhotoOutput, type CameraRef } from 'react-native-vision-camera'
import { createSynchronizable, scheduleOnRN } from 'react-native-worklets'
import type { Calibration, Point } from '../analysis/geometry'
import type { ClockSample, Marks } from '../analysis/liveFinish'
import { CalibrationControls, CalibrationOverlay } from '../calibration/FinishBoundary'
import { Button, Copy, Heading, Label, Panel, ink, styles } from '../components/ui'
import { activeRace } from '../services/api'
import { device, siteAddress, type Server } from '../services/device'
import { scopeFor, syncEvidence } from '../services/outbox'
import type { CameraSession } from '../services/protocol'
import { useRaceConnection } from '../services/useRaceConnection'
import { useFinishDetection } from './useFinishDetection'

type Sample = { fps: number; width: number; height: number; estimatedGaps: number }
type Inspection = { people: { possible_number?: string }[]; inference_ms: number; decode_ocr_ms: number }

export function LiveCamera({ server, camera, revoked }: { server: Server; camera: CameraSession; revoked: () => void }) {
  const { hasPermission, canRequestPermission, requestPermission } = useCameraPermission()
  const cameraDevice = useCameraDevice('back')
  const cameraRef = useRef<CameraRef>(null)
  const [currentAppState, setAppState] = useState(AppState.currentState)
  const [prefer60, setPrefer60] = useState(true)
  const [selectedRate, setSelectedRate] = useState<number>()
  const [sample, setSample] = useState<Sample>()
  const [previewReady, setPreviewReady] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState<'analysis' | 'evidence' | null>(null)
  const [offline, setOffline] = useState(false)
  const [evidence, setEvidence] = useState({ pending: 0, failed: 0 })
  const [poseModel, setPoseModel] = useState<string | null>()
  const [inspection, setInspection] = useState<Inspection>()
  const [analysisError, setAnalysisError] = useState('')
  const [previewSize, setPreviewSize] = useState({ width: 0, height: 0 })
  const [calibrating, setCalibrating] = useState(false)
  const [draft, setDraft] = useState<Point[]>([])
  const [boundary, setBoundary] = useState<Calibration | null>(null)
  const [sensorMarks, setSensorMarks] = useState<Marks | null>(null)
  const [generation, restart] = useState(0)
  const [clock, setClock] = useState<ClockSample | null>(null)
  const [realtimeClock, setRealtimeClock] = useState(false)
  const scope = scopeFor(camera, siteAddress(server.apiUrl).origin)
  const active = currentAppState === 'active' && hasPermission
  const livePose = poseModel === 'YOLO11n Pose'
  const ready = active && previewReady && !!sample && !offline && poseModel !== undefined &&
    (!livePose || (!!sensorMarks && !!clock && !calibrating))
  const link = useRaceConnection(server, camera, ready, evidence)
  const monitoring = link.race?.status === 'running' && active && previewReady && !link.revoked
  const requestedRate = prefer60 && cameraDevice?.supportsFPS(60) ? 60 : 30
  const boundaryPoints = calibrating ? draft : boundary ? [boundary.start, boundary.end, boundary.approach] : []
  const { captureFrame: captureFinishFrame, people: livePeople } = useFinishDetection({
    race: livePose && monitoring && link.race?.race_type === 'single' ? link.race : null,
    marks: sensorMarks, clock, realtime: realtimeClock, online: link.online && !offline,
    scope, deviceId: camera.device.device_id,
  }, setEvidence, setMessage)

  const counters = useMemo(() => createSynchronizable({ first: 0, last: 0, frames: 0, gaps: 0 }), [])
  const frames = useFrameOutput({
    targetResolution: CommonResolutions.FHD_16_9, pixelFormat: 'yuv', dropFramesWhileBusy: true,
    // Let CameraX rotate the buffer and its sensor matrix together before pose analysis.
    enablePhysicalBufferRotation: livePose,
    onFrame(frame) {
      'worklet'
      try {
        const count = counters.getBlocking()
        const now = frame.timestamp / 1_000_000_000
        const gaps = count.gaps + Math.max(0, Math.round((now - count.last) * (selectedRate ?? requestedRate)) - 1)
        if (count.first === 0 || now < count.first || now - count.first > 4) {
          counters.setBlocking({ first: now, last: now, frames: 0, gaps: 0 })
        } else if (now - count.first >= 2.5) {
          scheduleOnRN(setSample, { fps: (count.frames + 1) / (now - count.first),
            width: frame.width, height: frame.height, estimatedGaps: gaps })
          counters.setBlocking({ first: now, last: now, frames: 0, gaps: 0 })
        } else counters.setBlocking({ ...count, last: now, frames: count.frames + 1, gaps })
        captureFinishFrame(frame)
      } finally {
        frame.dispose()
      }
    },
  })
  const photos = usePhotoOutput({ targetResolution: CommonResolutions.FHD_16_9, containerFormat: 'jpeg',
    quality: 0.88, qualityPrioritization: 'speed' })
  const outputs = useMemo(() => [frames, photos], [frames, photos])
  const constraints = useMemo(() => [{ fps: requestedRate }, { resolutionBias: frames }], [requestedRate, frames])

  useEffect(() => {
    const sub = AppState.addEventListener('change', setAppState)
    return () => sub.remove()
  }, [])
  useEffect(() => {
    let mounted = true
    void device.checkPose().then(model => { if (mounted) setPoseModel(model) }, () => { if (mounted) setPoseModel(null) })
    return () => { mounted = false }
  }, [])
  useEffect(() => {
    let mounted = true
    if (cameraDevice) void device.usesRealtimeCameraClock(cameraDevice.id).then(value => {
      if (mounted) setRealtimeClock(value)
    }, () => {})
    return () => { mounted = false }
  }, [cameraDevice])
  useEffect(() => {
    device.setCameraWindow(true, monitoring)
  }, [monitoring])
  useEffect(() => () => device.setCameraWindow(false, false), [])
  useEffect(() => { if (link.revoked) revoked() }, [link.revoked, revoked])

  useEffect(() => {
    if (!active) {
      setPreviewReady(false)
      setSample(undefined)
    }
  }, [active])
  useEffect(() => {
    if (!active || sample || requestedRate !== 60 || !cameraDevice) return
    const fallback = setTimeout(() => {
      setPrefer60(false)
      setPreviewReady(false)
      restart(value => value + 1)
      setMessage('The 60 FPS profile did not deliver frames. Trying 30 FPS.')
    }, 7500)
    return () => clearTimeout(fallback)
  }, [active, cameraDevice, requestedRate, sample])
  useEffect(() => {
    let enabled = true
    let timer: ReturnType<typeof setTimeout>
    let failures = 0
    async function pump() {
      try {
        const progress = link.online && !offline ? await syncEvidence(server, camera, () => enabled) : false
        const counts = await device.evidenceCounts(scope)
        if (enabled) {
          setEvidence(previous => previous.pending === counts.pending && previous.failed === counts.failed ? previous : counts)
          failures = 0
          timer = setTimeout(pump, progress ? 100 : 1500)
        }
      } catch {
        if (enabled) {
          setMessage('Evidence is saved on this phone. Check the connection to resume uploads.')
          timer = setTimeout(pump, Math.min(20000, 1000 * 2 ** Math.min(failures++, 5)))
        }
      }
    }
    void pump()
    return () => { enabled = false; clearTimeout(timer) }
  }, [server, camera, scope, link.online, offline])

  useEffect(() => {
    if (!active || !previewReady || offline || (!livePose && !device.debug)) return
    let valid = true
    let timer: ReturnType<typeof setTimeout>
    async function calibrateClock() {
      try {
        const began = await device.sampleClock()
        const state = await activeRace(server, camera)
        const finished = await device.sampleClock()
        const utcMs = Date.parse(state.server_time)
        if (valid && Number.isFinite(utcMs)) {
          const candidate = { sampledAtMs: (began + finished) / 2, utcMs, roundTripMs: finished - began }
          setClock(previous => !previous || candidate.roundTripMs < previous.roundTripMs ||
            finished - previous.sampledAtMs > 20_000 ? candidate : previous)
        }
      } finally {
        if (valid) timer = setTimeout(() => { void calibrateClock().catch(() => {}) }, 8000)
      }
    }
    void calibrateClock().catch(() => {})
    return () => { valid = false; clearTimeout(timer) }
  }, [server, camera, active, previewReady, livePose, offline])

  function confirmBoundary(value: Calibration) {
    try {
      const preview = cameraRef.current
      if (!preview) throw new Error()
      const convert = (point: Point) => preview.convertViewPointToCameraPoint({
        x: point.x * previewSize.width, y: point.y * previewSize.height,
      })
      setSensorMarks([convert(value.start), convert(value.end), convert(value.approach)])
      setBoundary(value)
      setCalibrating(false)
      setMessage('')
    } catch {
      setMessage('Wait for the camera preview, then confirm the boundary again.')
    }
  }

  async function saveTestPhoto() {
    const race = link.race
    const anchor = clock
    if (busy || !monitoring || !race || !anchor) {
      setMessage('Wait for a running race and a server clock sample.')
      return
    }
    setBusy('evidence')
    try {
      const photo = await photos.capturePhotoToFile({}, {})
      const id = await device.newEventId()
      const captureMs = photo.timestamp * 1000
      const utcMs = anchor.utcMs + captureMs - anchor.sampledAtMs
      const age = Math.abs(captureMs - anchor.sampledAtMs)
      const payload = {
        id, device_id: camera.device.device_id, runner_tracking_id: 'camera-diagnostic-' + id,
        chest_number: null, crossed_at: new Date(utcMs).toISOString(), clock_uncertainty_ms: null,
        photo_host_timestamp_s: photo.timestamp, photo_orientation: photo.orientation,
        clock_sample_rtt_ms: anchor.roundTripMs, clock_sample_age_ms: age, passage_id: id, source: 'SIMULATED',
        crossing_kind: 'unclassified', checkpoint: 'finish', snapshot_expected: true, captured_offline: offline || !link.online,
      }
      await device.enqueue(scope, race.id, id, JSON.stringify(payload), photo.filePath)
      setEvidence(await device.evidenceCounts(scope))
      setMessage('Simulated observation and camera JPEG saved to the outbox.')
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : 'Could not save the camera photo.')
    } finally {
      setBusy(null)
    }
  }

  async function inspectPhoto() {
    setBusy('analysis')
    setInspection(undefined)
    setAnalysisError('')
    try {
      const photo = await photos.capturePhotoToFile({}, {})
      setInspection(JSON.parse(await device.inspectCapture(photo.filePath)) as Inspection)
    } catch (failure) {
      setAnalysisError(failure instanceof Error ? failure.message : 'Could not analyze the captured photo.')
    } finally {
      setBusy(null)
    }
  }

  return <ScrollView contentContainerStyle={live.content}>
    <View style={live.left}>
      <Label>{camera.device.name}</Label>
      <Heading>{monitoring ? 'Monitoring race' : link.race?.status === 'configured' ? 'Preparing race' : 'Camera standby'}</Heading>
      {!hasPermission && <Button title={canRequestPermission ? 'Allow camera access' : 'Open camera permission settings'}
        primary onPress={() => {
          if (canRequestPermission) {
            void requestPermission().catch(() => setMessage('Could not request camera access.'))
          } else {
            void Linking.openSettings().catch(() => setMessage('Open Android Settings and allow camera access for TrackVelio.'))
          }
        }} />}
      <View style={live.preview} onLayout={event => {
        const { width, height } = event.nativeEvent.layout
        if (previewSize.width === width && previewSize.height === height) return
        setPreviewSize({ width, height })
        setSensorMarks(null)
        setBoundary(null)
        setDraft([])
      }}>
        {hasPermission && cameraDevice && <Camera key={generation} ref={cameraRef} style={StyleSheet.absoluteFill}
          device={cameraDevice} isActive={active} outputs={outputs} constraints={constraints} orientationSource="interface"
          onPreviewStarted={() => setPreviewReady(true)} onPreviewStopped={() => setPreviewReady(false)}
          onSessionConfigSelected={config => setSelectedRate(config.selectedFPS)}
          onError={() => {
            setPreviewReady(false)
            if (requestedRate === 60) setPrefer60(false)
            else setMessage('The camera could not start. Retry initialization.')
          }} />}
        {previewReady && <CalibrationOverlay width={previewSize.width} height={previewSize.height}
          points={boundaryPoints} editing={calibrating && !monitoring} onPoint={point => setDraft(previous =>
            previous.length < 3 ? [...previous, point] : [point])} />}
      </View>
      {hasPermission && !cameraDevice && <Copy>The rear camera is unavailable.</Copy>}
      <Copy>Paired · {offline ? 'Offline test' : link.status}</Copy>
      {livePose && previewReady && !sensorMarks && <Copy>Mark and confirm the finish line before starting the race.</Copy>}
      {livePose && sensorMarks && !clock && <Copy>Synchronizing the race clock…</Copy>}
      {livePose && monitoring && link.race?.race_type === 'laps' && <Copy>Live finish detection is available for single-finish races.</Copy>}
      {!!link.race && <Copy>{link.race.distance_m} m · {link.race.race_type === 'laps' ? 'Lap race' : 'Single finish'}</Copy>}
      {livePeople !== undefined && <Copy>{livePeople} {livePeople === 1 ? 'person' : 'people'} detected in the live frame.</Copy>}
    </View>
    <View style={live.right}>
      {previewReady && !monitoring && <CalibrationControls points={boundaryPoints} editing={calibrating}
        setEditing={() => { setDraft([]); setCalibrating(true) }} reset={() => setDraft([])}
          confirm={confirmBoundary} />}
      {previewReady && cameraDevice?.supportsFocusMetering && <Button title="Focus and lock center" onPress={() => {
        void cameraRef.current?.focusTo({ x: previewSize.width / 2, y: previewSize.height / 2 },
          { modes: ['AF'], adaptiveness: 'locked', autoResetAfter: null })
          .then(() => setMessage('Focus locked.'), () => setMessage('Could not lock focus.'))
      }} />}
      {previewReady && cameraDevice?.supportsFocusMetering && <Button title="Reset focus" onPress={() => {
        void cameraRef.current?.resetFocus().catch(() => setMessage('Could not reset focus.'))
      }} />}
      <Copy>Automatic exposure · {evidence.pending} pending</Copy>
      {evidence.failed > 0 && <>
        <Copy>{evidence.failed} uploads need attention. The photos remain on this phone.</Copy>
        <Button title="Retry failed uploads" onPress={() => {
          void device.retryFailedEvidence(scope).then(() => device.evidenceCounts(scope)).then(setEvidence,
            () => setMessage('Could not retry the saved uploads.'))
        }} />
      </>}
      {hasPermission && <Panel>
        <Label>Camera tools</Label>
        <Copy>Requested {requestedRate} FPS · Selected {selectedRate ?? '—'} FPS</Copy>
        <Copy>{sample ? 'Delivered ' + sample.fps.toFixed(1) + ' FPS · ' + sample.width + '×' + sample.height +
          ' · Estimated frame gaps ' + sample.estimatedGaps : 'Waiting for frame measurements'}</Copy>
        <Copy>{poseModel ? `Local pose model available · ${poseModel}` : 'Local pose model unavailable'}</Copy>
        <Button disabled={busy !== null || !poseModel || !previewReady || monitoring} title="Analyze a camera photo"
          onPress={() => { void inspectPhoto() }} />
        <View accessibilityLiveRegion="polite">
          {busy === 'analysis' && <Copy>Analyzing photo…</Copy>}
          {!!analysisError && <Copy>{analysisError}</Copy>}
          {inspection && <Copy>{inspection.people.length} detected · Pose {inspection.inference_ms.toFixed(0)} ms ·
            Decode and OCR {inspection.decode_ocr_ms.toFixed(0)} ms. Possible numbers {inspection.people.map(person =>
              person.possible_number ?? 'Unknown').join(', ') || 'None'}.</Copy>}
        </View>
        <Button disabled={monitoring} title={prefer60 ? 'Prefer 30 FPS' : 'Prefer 60 FPS'} onPress={() => {
          setPreviewReady(false); setSample(undefined); setSensorMarks(null); setBoundary(null); setDraft([])
          setPrefer60(value => !value); restart(value => value + 1)
        }} />
        {device.debug && <>
          <Label>Development simulation</Label>
          <Button disabled={!monitoring || busy !== null} title="Queue simulated crossing with camera photo"
            onPress={() => { void saveTestPhoto() }} />
          <Button title={offline ? 'Resume connection' : 'Pause connection for test'} onPress={() => setOffline(value => !value)} />
        </>}
      </Panel>}
      {!!message && <Copy>{message}</Copy>}
      {hasPermission && !previewReady && <Button title="Retry camera" onPress={() => {
        setMessage(''); setSample(undefined); restart(value => value + 1)
      }} />}
    </View>
  </ScrollView>
}

const live = StyleSheet.create({
  content: { ...styles.content, maxWidth: 1080, flexDirection: 'row', alignItems: 'flex-start' },
  left: { flex: 1.4, gap: 10 },
  right: { flex: 1, gap: 10 },
  preview: { backgroundColor: ink, borderRadius: 20, aspectRatio: 16 / 9, overflow: 'hidden' },
})
