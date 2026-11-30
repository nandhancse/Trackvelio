package com.trackvelio.app

import android.content.Context
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.CaptureResult
import android.hardware.camera2.TotalCaptureResult
import android.os.SystemClock
import android.util.Range
import android.util.Size
import android.view.Surface
import androidx.camera.camera2.interop.Camera2CameraControl
import androidx.camera.camera2.interop.Camera2CameraInfo
import androidx.camera.camera2.interop.Camera2Interop
import androidx.camera.camera2.interop.CaptureRequestOptions
import androidx.camera.camera2.interop.ExperimentalCamera2Interop
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ExperimentalSessionConfig
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.SessionConfig
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.lifecycle.LifecycleOwner
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import kotlin.math.max

private val DIRECT_EXECUTOR = Executor { it.run() }

private suspend fun <T> ListenableFuture<T>.awaitResult(): T = suspendCancellableCoroutine { continuation ->
    addListener({ if (continuation.isActive) continuation.resumeWith(runCatching { get() }) }, DIRECT_EXECUTOR)
}

internal data class CameraCapabilities(
    val shutterDenominators: List<Int> = emptyList(),
    val isoRange: Range<Int>? = null,
    val focusDiopters: Float = 0f,
    val realtimeSensor: Boolean = false,
)

internal data class CameraTelemetry(
    val ready: Boolean = false,
    val error: String? = null,
    val requestedRange: Range<Int>? = null,
    val resolution: Size? = null,
    val captureFps: Double? = null,
    val analysisFps: Double? = null,
    val analysisMs: Double? = null,
    val estimatedDrops: Long? = null,
    val bufferMiB: Double = 0.0,
    val exposureNs: Long? = null,
    val iso: Int? = null,
    val focusDiopters: Float? = null,
    val capabilities: CameraCapabilities = CameraCapabilities(),
)

@androidx.annotation.OptIn(ExperimentalCamera2Interop::class)
@OptIn(ExperimentalSessionConfig::class)
internal class NativeCameraEngine(private val context: Context) {
    val frames = CameraFrames()
    private val executor = Executors.newSingleThreadExecutor()
    private val stats = MutableStateFlow(CameraTelemetry())
    val telemetry = stats.asStateFlow()
    private var provider: ProcessCameraProvider? = null
    private var camera: Camera? = null
    private var analysis: ImageAnalysis? = null
    @Volatile private var generation = 0
    private val measurements = Any()
    private var sequence = 0L
    private var windowStart = 0L
    private var captured = 0L
    private var delivered = 0L
    private var analysisNs = 0L
    private var lastSensorNs = Long.MIN_VALUE
    private var sensorOffsetNs = Long.MAX_VALUE
    private var exposureNs: Long? = null
    private var iso: Int? = null
    private var focus: Float? = null

    suspend fun bind(owner: LifecycleOwner, view: PreviewView, prefer60: Boolean) {
        stop()
        val binding = generation
        try {
            val available = ProcessCameraProvider.getInstance(context).awaitResult()
            if (generation != binding) return
            provider = available
            val selector = CameraSelector.DEFAULT_BACK_CAMERA
            check(available.hasCamera(selector)) { "Rear camera unavailable" }
            val info = available.getCameraInfo(selector)
            val camera2 = Camera2CameraInfo.from(info)
            val capabilities = capabilities(camera2)
            val sizes = camera2.getCameraCharacteristic(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
                ?.getOutputSizes(ImageFormat.YUV_420_888).orEmpty().toSet()
            val full = Size(1920, 1080)
            val hd = Size(1280, 720)
            val choices = buildList {
                if (prefer60 && full in sizes) add(full to 60)
                if (full in sizes) add(full to 30)
                if (hd in sizes) add(hd to 30)
                add(null to 30)
                add(null to null)
            }
            val rotation = view.display?.rotation ?: Surface.ROTATION_90
            for ((size, fps) in choices) {
                try {
                    val resolution = ResolutionSelector.Builder()
                        .setAspectRatioStrategy(AspectRatioStrategy.RATIO_16_9_FALLBACK_AUTO_STRATEGY)
                        .setResolutionStrategy(ResolutionStrategy(
                            size ?: full, if (size == null) ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER
                            else ResolutionStrategy.FALLBACK_RULE_NONE,
                        )).build()
                    val previewBuilder = Preview.Builder().setTargetRotation(rotation).setResolutionSelector(resolution)
                    Camera2Interop.Extender(previewBuilder).setSessionCaptureCallback(captureCallback(binding))
                    val preview = previewBuilder.build()
                    val analyzer = ImageAnalysis.Builder()
                        .setTargetRotation(rotation)
                        .setResolutionSelector(resolution)
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .build()
                    val builder = SessionConfig.Builder(listOf(preview, analyzer))
                    val range = if (fps == null) null else info.getSupportedFrameRateRanges(builder.build())
                        .filter { it.upper == fps }.maxByOrNull { it.lower }
                    if (fps != null && range == null) continue
                    if (range != null) builder.setFrameRateRange(range)
                    stats.value = CameraTelemetry(requestedRange = range, capabilities = capabilities)
                    preview.setSurfaceProvider(view.surfaceProvider)
                    analyzer.setAnalyzer(executor) { image -> analyze(image, binding, capabilities.realtimeSensor) }
                    analysis = analyzer
                    camera = available.bindToLifecycle(owner, selector, builder.build())
                    return
                } catch (failure: IllegalArgumentException) {
                    analysis?.clearAnalyzer()
                    available.unbindAll()
                }
            }
            error("The rear camera could not open a supported preview and analysis stream.")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            stop()
            stats.value = CameraTelemetry(error = "Camera initialization failed. Check rear-camera access and retry.")
        }
    }

    fun stop() {
        generation++
        analysis?.clearAnalyzer()
        provider?.unbindAll()
        provider = null
        analysis = null
        camera = null
        synchronized(measurements) {
            frames.clear()
            windowStart = 0
            captured = 0
            delivered = 0
            analysisNs = 0
            lastSensorNs = Long.MIN_VALUE
            sensorOffsetNs = Long.MAX_VALUE
            exposureNs = null
            iso = null
            focus = null
            stats.value = CameraTelemetry()
        }
    }

    fun close() {
        stop()
        executor.shutdown()
    }

    suspend fun controls(shutter: Int?, isoValue: Int, focusDistance: Float?) {
        val active = camera ?: return
        val caps = telemetry.value.capabilities
        val builder = CaptureRequestOptions.Builder()
        if (shutter != null && shutter in caps.shutterDenominators && caps.isoRange != null) {
            builder.setCaptureRequestOption(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_OFF)
                .setCaptureRequestOption(CaptureRequest.SENSOR_EXPOSURE_TIME, 1_000_000_000L / shutter)
                .setCaptureRequestOption(CaptureRequest.SENSOR_SENSITIVITY, caps.isoRange.clamp(isoValue))
            telemetry.value.requestedRange?.let {
                builder.setCaptureRequestOption(CaptureRequest.SENSOR_FRAME_DURATION, 1_000_000_000L / it.upper)
            }
        }
        if (focusDistance != null && caps.focusDiopters > 0) {
            builder.setCaptureRequestOption(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_OFF)
                .setCaptureRequestOption(CaptureRequest.LENS_FOCUS_DISTANCE, focusDistance.coerceIn(0f, caps.focusDiopters))
        }
        Camera2CameraControl.from(active.cameraControl).setCaptureRequestOptions(builder.build()).awaitResult()
    }

    suspend fun focusCenter(view: PreviewView, lock: Boolean) {
        val active = camera ?: return
        val point = view.meteringPointFactory.createPoint(view.width / 2f, view.height / 2f)
        val builder = FocusMeteringAction.Builder(point, FocusMeteringAction.FLAG_AF)
        if (lock) builder.disableAutoCancel()
        val action = builder.build()
        check(active.cameraInfo.isFocusMeteringSupported(action)) { "Focus adjustment is unavailable on this camera." }
        val outcome = active.cameraControl.startFocusAndMetering(action).awaitResult()
        check(outcome.isFocusSuccessful) { "The camera could not lock focus on the center." }
    }

    suspend fun cancelFocus() { camera?.cameraControl?.cancelFocusAndMetering()?.awaitResult() }

    private fun capabilities(info: Camera2CameraInfo): CameraCapabilities {
        val manual = info.getCameraCharacteristic(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES)
            ?.contains(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_MANUAL_SENSOR) == true
        val shutterRange = info.getCameraCharacteristic(CameraCharacteristics.SENSOR_INFO_EXPOSURE_TIME_RANGE)
        val isoRange = info.getCameraCharacteristic(CameraCharacteristics.SENSOR_INFO_SENSITIVITY_RANGE)
        val shutters = if (manual && shutterRange != null && isoRange != null)
            listOf(1000, 2000).filter { shutterRange.contains(1_000_000_000L / it) } else emptyList()
        val canFocus = info.getCameraCharacteristic(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES)
            ?.contains(CaptureRequest.CONTROL_AF_MODE_OFF) == true
        return CameraCapabilities(shutters, isoRange,
            if (canFocus) info.getCameraCharacteristic(CameraCharacteristics.LENS_INFO_MINIMUM_FOCUS_DISTANCE) ?: 0f else 0f,
            info.getCameraCharacteristic(CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE) ==
                CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE_REALTIME)
    }

    private fun captureCallback(binding: Int) = object : CameraCaptureSession.CaptureCallback() {
        override fun onCaptureCompleted(session: CameraCaptureSession, request: CaptureRequest, result: TotalCaptureResult) {
            synchronized(measurements) {
                if (generation != binding) return
                val timestamp = result[CaptureResult.SENSOR_TIMESTAMP]
                if (timestamp != null && timestamp != lastSensorNs) {
                    lastSensorNs = timestamp
                    captured++
                }
                exposureNs = result[CaptureResult.SENSOR_EXPOSURE_TIME]
                iso = result[CaptureResult.SENSOR_SENSITIVITY]
                focus = result[CaptureResult.LENS_FOCUS_DISTANCE]
            }
        }
    }

    private fun analyze(image: ImageProxy, binding: Int, realtimeSensor: Boolean) {
        val began = SystemClock.elapsedRealtimeNanos()
        try {
            synchronized(measurements) {
                if (generation != binding) return
                val sensor = image.imageInfo.timestamp
                sensorOffsetNs = minOf(sensorOffsetNs, began - sensor)
                val stamp = FrameStamp(sensor, began, if (realtimeSensor) sensor else sensor + sensorOffsetNs,
                    image.width, image.height,
                    image.imageInfo.rotationDegrees, ++sequence, realtimeSensor)
                frames.retain(image, stamp)
                val finished = SystemClock.elapsedRealtimeNanos()
                val current = stats.value
                if (!current.ready) {
                    windowStart = finished
                    captured = 0
                    stats.value = current.copy(ready = true, error = null, resolution = Size(image.width, image.height))
                } else {
                    delivered++
                    analysisNs += finished - began
                    val seconds = (finished - windowStart) / 1e9
                    if (seconds >= 1.0) {
                        stats.value = current.copy(captureFps = captured.takeIf { it > 0 }?.div(seconds),
                            analysisFps = delivered / seconds, analysisMs = analysisNs / delivered / 1e6,
                            estimatedDrops = captured.takeIf { it > 0 }?.let { max(0L, it - delivered) },
                            bufferMiB = frames.bytesHeld() / 1048576.0, exposureNs = exposureNs, iso = iso, focusDiopters = focus)
                        windowStart = finished
                        captured = 0
                        delivered = 0
                        analysisNs = 0
                    }
                }
            }
        } catch (failure: RuntimeException) {
            if (generation == binding) {
                stats.value = stats.value.copy(ready = false, error = "The camera returned an unreadable analysis frame.")
            }
        } finally {
            image.close()
        }
    }
}
