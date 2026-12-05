package com.trackveliomobile

import android.content.Context
import android.content.pm.ActivityInfo
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.os.SystemClock
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.view.WindowManager
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.security.KeyStore
import java.util.UUID
import java.util.concurrent.Executors
import java.io.File
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class DevicePackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
        listOf(DeviceModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

internal class DeviceModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val settings = context.getSharedPreferences("trackvelio-mobile", Context.MODE_PRIVATE)
    private val alias = "TrackVelio.camera.v1"
    private val outbox by lazy { EvidenceStore(context) }
    private val inference = Executors.newSingleThreadExecutor()
    private var pose: PoseEngine? = null

    override fun getName() = "TrackVelioDevice"
    override fun getConstants(): Map<String, Any> = mapOf(
        "apiUrl" to BuildConfig.API_URL, "controllerUrl" to BuildConfig.CONTROLLER_URL, "debug" to BuildConfig.DEBUG,
    )

    @ReactMethod
    fun loadServer(promise: Promise) = promise.resolve(settings.getString("serverAddress", null))

    @ReactMethod
    fun saveServer(value: String, promise: Promise) {
        if (settings.edit().putString("serverAddress", value).commit()) promise.resolve(null)
        else promise.reject("storage", "Could not save the server address.")
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        return (store.getKey(alias, null) as? SecretKey) ?: KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore",
        ).run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            generateKey()
        }
    }

    @ReactMethod
    fun loadCamera(promise: Promise) {
        try {
            val stored = settings.getString("camera", null) ?: return promise.resolve(null)
            val parts = stored.split(".")
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)))
            promise.resolve(String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), Charsets.UTF_8))
        } catch (_: Exception) {
            promise.reject("storage", "Could not open the saved camera credential.")
        }
    }

    @ReactMethod
    fun saveCamera(value: String?, promise: Promise) {
        try {
            val change = settings.edit()
            if (value == null) change.remove("camera")
            else {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, key())
                val iv = Base64.encodeToString(cipher.iv, Base64.NO_WRAP)
                val data = Base64.encodeToString(cipher.doFinal(value.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
                change.putString("camera", "$iv.$data")
            }
            check(change.commit())
            promise.resolve(null)
        } catch (_: Exception) {
            promise.reject("storage", "Could not save the camera credential.")
        }
    }

    @ReactMethod
    fun setCameraWindow(landscape: Boolean, keepAwake: Boolean) {
        context.currentActivity?.let { activity ->
            activity.runOnUiThread {
                activity.requestedOrientation = if (landscape) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                if (keepAwake) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
    }

    @ReactMethod
    fun copy(text: String, promise: Promise) {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        clipboard.setPrimaryClip(android.content.ClipData.newPlainText("TrackVelio", text))
        promise.resolve(null)
    }

    @ReactMethod
    fun sampleClock(promise: Promise) = promise.resolve(SystemClock.elapsedRealtimeNanos() / 1_000_000.0)

    @ReactMethod
    fun newEventId(promise: Promise) = promise.resolve(UUID.randomUUID().toString())

    @ReactMethod
    fun enqueue(scope: String, race: String, id: String, payload: String, imagePath: String, promise: Promise) =
        storage(promise) { outbox.enqueue(scope, race, id, payload, imagePath) }

    @ReactMethod
    fun nextEvidence(scope: String, promise: Promise) = storage(promise) { outbox.next(scope) }

    @ReactMethod
    fun markEvidence(scope: String, id: String, stage: String, promise: Promise) =
        storage(promise) { outbox.mark(scope, id, stage) }

    @ReactMethod
    fun evidenceCounts(scope: String, promise: Promise) = storage(promise) {
        val counts = outbox.counts(scope)
        Arguments.createMap().apply {
            putInt("pending", counts.pending)
            putInt("failed", counts.failed)
        }
    }

    @ReactMethod
    fun retryFailedEvidence(scope: String, promise: Promise) = storage(promise) {
        outbox.retryFailed(scope)
        null
    }

    @ReactMethod
    fun checkPose(promise: Promise) = promise.resolve(PoseModel.included(context)?.label)

    @ReactMethod
    fun usesRealtimeCameraClock(cameraId: String, promise: Promise) {
        val cameraManager = context.getSystemService(CameraManager::class.java)
        val realtime = runCatching {
            cameraManager.getCameraCharacteristics(cameraId).get(CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE) ==
                CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE_REALTIME
        }.getOrDefault(false)
        promise.resolve(realtime)
    }

    private fun liveFrame(path: String): File = File(path).canonicalFile.also {
        require(it.parentFile == context.cacheDir.canonicalFile && it.name.startsWith("nitro_image_") && it.extension == "jpg")
    }

    @ReactMethod
    fun inspectLiveCapture(path: String, promise: Promise) {
        val receivedAtMs = SystemClock.elapsedRealtimeNanos() / 1_000_000.0
        inference.execute {
            try {
                val image = liveFrame(path)
                val engine = pose ?: PoseEngine(context).also { pose = it }
                promise.resolve(engine.inspectLive(image).put("received_at_ms", receivedAtMs).toString())
            } catch (_: Exception) {
                promise.reject("pose", "Could not analyze a live camera frame.")
            }
        }
    }

    @ReactMethod
    fun discardLiveCapture(path: String, promise: Promise) = storage(promise) {
        liveFrame(path).delete()
        null
    }

    @ReactMethod
    fun inspectCapture(imagePath: String, promise: Promise) {
        inference.execute {
            try {
                val image = File(imagePath).canonicalFile
                require(image.path.startsWith(context.cacheDir.canonicalPath + File.separator))
                try {
                    val engine = pose ?: PoseEngine(context).also { pose = it }
                    promise.resolve(engine.inspect(image).toString())
                } finally { image.delete() }
            } catch (_: Exception) {
                promise.reject("pose", "Could not analyze this photo with the local pose model.")
            }
        }
    }

    override fun invalidate() {
        inference.execute { pose?.close(); pose = null }
        inference.shutdown()
        outbox.close()
        super.invalidate()
    }

    private fun storage(promise: Promise, action: () -> Any?) {
        try { promise.resolve(action()) }
        catch (_: Exception) { promise.reject("evidence", "Could not update local evidence storage.") }
    }
}
