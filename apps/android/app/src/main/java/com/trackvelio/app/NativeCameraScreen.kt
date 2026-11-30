package com.trackvelio.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.view.PreviewView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.UUID

@Composable
internal fun NativeCameraScreen(activity: Activity, grant: CameraGrant) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    fun permissionGranted() = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
        PackageManager.PERMISSION_GRANTED

    var permitted by remember { mutableStateOf(permissionGranted()) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { permitted = it }
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) permitted = permissionGranted()
        }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }

    Eyebrow("Camera mode")
    if (!permitted) {
        Heading("Enable the rear camera")
        Text("Camera access is required for the live preview and finish-line analysis.", color = Muted)
        Action("Allow camera", { permission.launch(Manifest.permission.CAMERA) })
        Action("Open camera permission settings", {
            context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", context.packageName, null)))
        }, primary = false)
        return
    }

    val engine = remember { NativeCameraEngine(context.applicationContext) }
    val preview = remember {
        PreviewView(context).apply { implementationMode = PreviewView.ImplementationMode.COMPATIBLE; scaleType = PreviewView.ScaleType.FIT_CENTER }
    }
    val link = remember(grant.deviceId) { NativeCameraLink() }
    val queue = remember { CameraEvidenceQueue.get(context) }
    val telemetry by engine.telemetry.collectAsState()
    val connection by link.state.collectAsState()
    var summary by remember(grant.deviceId) { mutableStateOf(NativeEvidenceSummary()) }
    var prefer60 by rememberSaveable { mutableStateOf(true) }
    var testOffline by rememberSaveable { mutableStateOf(false) }
    var retryCamera by remember { mutableIntStateOf(0) }
    var advisory by remember { mutableStateOf("") }
    var stalled by remember { mutableStateOf(false) }

    DisposableEffect(engine) { onDispose { engine.close() } }
    LaunchedEffect(engine, owner, prefer60, retryCamera) {
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            try {
                advisory = ""
                stalled = false
                engine.bind(owner, preview, prefer60)
                if (engine.telemetry.value.requestedRange?.upper == 60 &&
                    withTimeoutOrNull(6000) { engine.telemetry.first { it.ready || it.error != null } }?.ready != true) {
                    advisory = "60 FPS did not start. Using the 30 FPS profile."
                    engine.bind(owner, preview, false)
                }
                if (withTimeoutOrNull(10000) { engine.telemetry.first { it.ready || it.error != null } } == null) {
                    engine.stop()
                    stalled = true
                }
                awaitCancellation()
            } finally {
                engine.stop()
            }
        }
    }
    LaunchedEffect(link, owner, telemetry.ready, testOffline) {
        if (!telemetry.ready || testOffline) {
            link.waiting(if (testOffline) "Offline test" else "Waiting for camera frames")
        } else {
            owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
                try { link.stayConnected(grant) { summary } }
                finally { if (!link.state.value.unauthorized) link.waiting("Reconnecting…") }
            }
        }
    }
    LaunchedEffect(grant, connection.synchronized, owner) {
        try {
            summary = queue.summary(grant)
            if (!connection.synchronized) return@LaunchedEffect
            owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
                while (isActive) {
                    val work = queue.syncNext(grant)
                    summary = queue.summary(grant)
                    delay(if (work) 50 else 700)
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            advisory = "Local evidence storage could not be opened. Existing evidence stays on this device."
        }
    }

    val monitoring = connection.monitoring && telemetry.ready && !connection.unauthorized
    DisposableEffect(activity, monitoring) {
        if (monitoring) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        onDispose { if (monitoring) activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
    }

    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.Large)) {
        Column(Modifier.weight(1.65f), verticalArrangement = Arrangement.spacedBy(Space.Small)) {
            Heading(when {
                monitoring && !connection.synchronized -> "Monitoring offline"
                monitoring -> "Monitoring race"
                connection.race?.status == "configured" -> "Preparing race"
                else -> "Camera standby"
            })
            AndroidView(factory = { preview }, modifier = Modifier.fillMaxWidth().aspectRatio(16f / 9f)
                .clip(Corners.Panel).background(Ink))
            PairingStatus(connection.connection)
            connection.race?.let { Text(it.description, color = Muted) }
            telemetry.error?.let {
                PairingStatus(it)
                Action("Retry camera", { retryCamera++ }, primary = false)
            }
            if (stalled) {
                PairingStatus("The camera opened without delivering frames.")
                Action("Retry camera", { retryCamera++ }, primary = false)
            }
            if (advisory.isNotBlank()) PairingStatus(advisory)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Space.Small)) {
            CameraControls(engine, preview, telemetry)
            if (BuildConfig.DEBUG) CameraDebug(grant, engine, telemetry, connection, queue, summary,
                updateSummary = { summary = it }, prefer60 = prefer60, changeRate = { prefer60 = !prefer60 },
                testOffline = testOffline, changeNetwork = { testOffline = !testOffline })
        }
    }
}

@Composable
private fun CameraControls(engine: NativeCameraEngine, preview: PreviewView, telemetry: CameraTelemetry) {
    if (!telemetry.ready) return
    val caps = telemetry.capabilities
    var shutter by remember { mutableStateOf<Int?>(null) }
    var iso by remember { mutableIntStateOf(200) }
    var manualFocus by remember { mutableStateOf<Float?>(null) }
    var focused by remember { mutableStateOf(false) }
    var feedback by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()

    LaunchedEffect(shutter, iso, manualFocus) {
        delay(120)
        try { engine.controls(shutter, iso, manualFocus); feedback = "" }
        catch (cancelled: CancellationException) { throw cancelled }
        catch (failure: Exception) { feedback = "The camera did not apply that control." }
    }
    Eyebrow("Camera controls")
    Text(if (shutter == null) "Automatic exposure" else "Manual exposure · 1/$shutter s", color = Muted)
    if (caps.shutterDenominators.isNotEmpty()) {
        caps.shutterDenominators.forEach { speed ->
            Action("1/$speed s", { shutter = speed }, primary = false, enabled = shutter != speed)
        }
        if (shutter != null) {
            Action("Automatic exposure", { shutter = null }, primary = false)
            val range = caps.isoRange
            if (range != null && range.upper > range.lower) {
                Text("ISO ${range.clamp(iso)}", color = Muted)
                Slider(range.clamp(iso).toFloat(), { iso = it.toInt() }, valueRange = range.lower.toFloat()..range.upper.toFloat())
            }
        }
    }
    Action(if (focused) "Unlock focus" else "Focus and lock center", {
        scope.launch {
            try {
                if (focused) engine.cancelFocus()
                else engine.focusCenter(preview, lock = true)
                focused = !focused
                feedback = ""
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (failure: Exception) { feedback = failure.message ?: "Focus lock was not available." }
        }
    }, primary = false, enabled = manualFocus == null)
    if (caps.focusDiopters > 0) {
        Action(if (manualFocus == null) "Manual focus" else "Automatic focus", {
            manualFocus = if (manualFocus == null) telemetry.focusDiopters ?: 0f else null
        }, primary = false, enabled = !focused)
        manualFocus?.let { position ->
            Text("Focus ${"%.1f".format(Locale.US, position)} D", color = Muted)
            Slider(position.coerceIn(0f, caps.focusDiopters), { manualFocus = it }, valueRange = 0f..caps.focusDiopters)
        }
    }
    val exposure = telemetry.exposureNs?.takeIf { it > 0 }?.let { "1/${1_000_000_000L / it} s" } ?: "—"
    Text("Exposure $exposure · ISO ${telemetry.iso ?: "—"}", color = Muted)
    if (feedback.isNotBlank()) Text(feedback, color = Muted)
}

@Composable
private fun CameraDebug(
    grant: CameraGrant, engine: NativeCameraEngine, stats: CameraTelemetry, state: NativeLinkState,
    queue: CameraEvidenceQueue, summary: NativeEvidenceSummary, updateSummary: (NativeEvidenceSummary) -> Unit,
    prefer60: Boolean, changeRate: () -> Unit, testOffline: Boolean, changeNetwork: () -> Unit,
) {
    val context = LocalContext.current
    val file = remember { File(context.filesDir, "debug-camera/latest-frame.jpg") }
    val scope = rememberCoroutineScope()
    data class SavedFrame(val stamp: FrameStamp, val raceId: String?, val clock: RaceClockSample?, val offline: Boolean)
    var selected by remember { mutableStateOf<SavedFrame?>(null) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }

    fun perform(action: suspend () -> String) {
        if (busy) return
        busy = true
        scope.launch {
            try { message = action() }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (failure: Exception) { message = failure.message ?: "The camera action failed." }
            finally { busy = false }
        }
    }

    fun measured(value: Double?) = value?.let { "%.1f".format(Locale.US, it) } ?: "—"
    Eyebrow("Development camera diagnostics")
    val requested = stats.requestedRange?.let { "${it.lower}–${it.upper} FPS" } ?: "Auto"
    val resolution = stats.resolution?.let { "${it.width}×${it.height}" } ?: "—"
    Text("Requested $requested · Analysis $resolution", color = Muted)
    Text("Capture ${measured(stats.captureFps)} FPS · Delivered ${measured(stats.analysisFps)} FPS", color = Muted)
    Text("Analysis ${measured(stats.analysisMs)} ms · Estimated drops ${stats.estimatedDrops ?: "—"}/window", color = Muted)
    Text("Frame buffer ${measured(stats.bufferMiB)} MiB · ${summary.pending} pending · ${summary.failed} failed", color = Muted)
    Action(if (prefer60) "Prefer 30 FPS" else "Prefer 60 FPS", changeRate, primary = false, enabled = !state.monitoring)
    Action("Save latest frame", {
        perform {
            val stamp = withContext(Dispatchers.IO) { engine.frames.saveLatest(file) }
            selected = SavedFrame(stamp, state.race?.id?.takeIf { state.monitoring }, state.clock, !state.synchronized)
            "Saved frame ${stamp.sequence} on this device."
        }
    }, primary = false, enabled = !busy && stats.ready)
    Action("Queue simulated crossing 018", {
        perform {
            val saved = requireNotNull(selected)
            val frame = saved.stamp
            val race = requireNotNull(state.race)
            val clock = requireNotNull(saved.clock)
            val event = JSONObject().put("id", UUID.randomUUID().toString()).put("device_id", grant.deviceId)
                .put("runner_tracking_id", "android-sim-018").put("chest_number", "018")
                .put("crossed_at", clock.captureTime(frame)).put("sensor_timestamp_ns", frame.sensorNs)
                .put("frame_sequence", frame.sequence).put("frame_rotation_degrees", frame.rotation)
                .put("clock_uncertainty_ms", clock.uncertainty(frame) ?: JSONObject.NULL)
                .put("passage_id", UUID.randomUUID().toString()).put("crossing_kind", "finish_plane")
                .put("checkpoint", "finish").put("confidence", "0.99").put("source", "SIMULATED")
                .put("snapshot_expected", true).put("captured_offline", saved.offline)
            withContext(Dispatchers.IO) { queue.enqueue(grant, race.id, event, file) }
            updateSummary(queue.summary(grant))
            "Simulated crossing and captured photograph saved to the queue."
        }
    }, primary = false, enabled = selected?.clock != null && selected?.raceId == state.race?.id &&
        state.monitoring && !busy && !state.unauthorized)
    Action(if (testOffline) "Reconnect test connection" else "Pause network for test", changeNetwork, primary = false)
    if (summary.failed > 0) Action("Retry failed uploads", {
        perform { queue.retry(grant); updateSummary(queue.summary(grant)); "Failed uploads are ready to retry." }
    }, primary = false, enabled = !busy)
    if (message.isNotBlank()) PairingStatus(message)
}
