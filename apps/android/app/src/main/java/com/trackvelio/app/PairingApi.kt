package com.trackvelio.app

import android.app.Application
import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

internal data class CameraGrant(
    val id: String,
    val token: String,
    val status: String,
    val connectionCode: String?,
    val activeSessionId: String,
    val deviceId: String,
)

internal data class ControllerGrant(val id: String, val token: String)

internal class PairingFailure(message: String, val status: Int? = null) : IOException(message)

internal object PairingApi {
    private val baseUrl = BuildConfig.PAIRING_API_URL.trimEnd('/')
    val configured = baseUrl.isNotEmpty()
    private val codePattern = Regex("[0-9]{6}")
    private val tokenPattern = Regex("[A-Za-z0-9_-]{43}")

    suspend fun createCamera(): CameraGrant {
        val data = request("sessions/", JSONObject())
        return cameraGrant(data, token(data, "session_token"))
    }

    suspend fun cameraStatus(camera: CameraGrant): CameraGrant {
        val data = request("sessions/${camera.id}/", bearer = camera.token)
        return cameraGrant(data, camera.token)
    }

    suspend fun pair(code: String): ControllerGrant {
        val data = request("pair/", JSONObject().put("connection_code", code))
        if (data.optString("status") != "paired" || !data.optBoolean("is_active")) {
            throw PairingFailure("The server did not confirm pairing.")
        }
        return ControllerGrant(sessionId(data), token(data, "controller_token"))
    }

    suspend fun verify(controller: ControllerGrant) {
        val data = request("sessions/${controller.id}/", bearer = controller.token)
        if (sessionId(data) != controller.id || data.optString("status") != "paired" || !data.optBoolean("is_active")) {
            throw PairingFailure("This camera session is unavailable.")
        }
    }

    private fun cameraGrant(data: JSONObject, credential: String) = CameraGrant(
        sessionId(data), credential, data.getString("status"),
        data.optString("connection_code").takeIf(codePattern::matches),
        UUID.fromString(data.getString("active_session_id")).toString(),
        UUID.fromString(data.getJSONObject("device").getString("device_id")).toString(),
    )

    private fun sessionId(data: JSONObject): String = UUID.fromString(data.getString("session_id")).toString()

    private fun token(data: JSONObject, field: String): String =
        data.getString(field).takeIf(tokenPattern::matches)
            ?: throw PairingFailure("The server did not return a usable session credential.")

    suspend fun cameraRace(camera: CameraGrant) = exchange("races/sessions/${camera.activeSessionId}/current/", camera.token)

    suspend fun crossing(camera: CameraGrant, raceId: String, payload: JSONObject) =
        exchange(resultsPath(camera, raceId), camera.token, payload.toString().toByteArray())

    suspend fun snapshot(camera: CameraGrant, raceId: String, id: String, image: ByteArray): JSONObject {
        val boundary = "trackvelio-${UUID.randomUUID()}"
        val body = ByteArrayOutputStream().apply {
            write("--$boundary\r\nContent-Disposition: form-data; name=\"snapshot\"; filename=\"sample.webp\"\r\nContent-Type: image/webp\r\n\r\n".toByteArray())
            write(image)
            write("\r\n--$boundary--\r\n".toByteArray())
        }
        return exchange(resultsPath(camera, raceId) + "$id/snapshot/", camera.token, body.toByteArray(),
            "multipart/form-data; boundary=$boundary")
    }

    private fun resultsPath(camera: CameraGrant, raceId: String) =
        "results/sessions/${camera.activeSessionId}/races/$raceId/crossings/"

    private suspend fun request(path: String, body: JSONObject? = null, bearer: String? = null) =
        exchange("devices/$path", bearer, body?.toString()?.toByteArray(Charsets.UTF_8))

    private suspend fun exchange(
        path: String, bearer: String?, body: ByteArray? = null, contentType: String = "application/json",
    ): JSONObject =
        withContext(Dispatchers.IO) {
            val url = URL("$baseUrl/api/$path")
            if (url.protocol != "https" && !(BuildConfig.DEBUG && url.protocol == "http")) {
                throw PairingFailure("Use an HTTPS endpoint for this build.")
            }
            val connection = url.openConnection() as HttpURLConnection
            try {
                connection.connectTimeout = 5000
                connection.readTimeout = 8000
                connection.instanceFollowRedirects = false
                connection.useCaches = false
                connection.setRequestProperty("Accept", "application/json")
                if (bearer != null) connection.setRequestProperty("Authorization", "Bearer $bearer")
                if (body != null) {
                    connection.requestMethod = "POST"
                    connection.doOutput = true
                    connection.setRequestProperty("Content-Type", contentType)
                    connection.setFixedLengthStreamingMode(body.size)
                    connection.outputStream.use { it.write(body) }
                }
                val status = connection.responseCode
                val stream = if (status in 200..299) connection.inputStream else connection.errorStream
                val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
                if (status !in 200..299) {
                    val detail = runCatching { JSONObject(text).optString("detail") }.getOrDefault("")
                    throw PairingFailure(detail.ifEmpty { "The server returned HTTP $status." }, status)
                }
                JSONObject(text)
            } finally {
                connection.disconnect()
            }
        }
}

internal class PairingState(application: Application) : AndroidViewModel(application) {
    private val preferences = application.getSharedPreferences("trackvelio-device", Context.MODE_PRIVATE)
    var camera by mutableStateOf(rememberedCamera())
        private set
    var controller by mutableStateOf<ControllerGrant?>(null)
        private set
    var working by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var verified by mutableStateOf(false)
        private set

    private fun rememberedCamera(): CameraGrant? = runCatching {
        val saved = JSONObject(preferences.getString("camera", null) ?: return null)
        CameraGrant(saved.getString("id"), saved.getString("token"), "paired", null,
            saved.getString("session"), saved.getString("device"))
    }.getOrNull()

    private fun saveCamera(grant: CameraGrant) {
        camera = grant
        val edit = preferences.edit()
        if (grant.status == "paired") {
            edit.putString("camera", JSONObject().put("id", grant.id).put("token", grant.token)
                .put("session", grant.activeSessionId).put("device", grant.deviceId).toString())
        } else edit.remove("camera")
        edit.apply()
    }

    fun createCamera() = request {
        camera?.takeIf { it.status == "paired" }?.let { existing ->
            val pending = withContext(Dispatchers.IO) { CameraEvidenceQueue.get(getApplication()).summary(existing).pending }
            if (pending > 0) throw PairingFailure("Sync the camera’s saved evidence before changing its pairing.")
        }
        saveCamera(PairingApi.createCamera())
    }

    fun refreshCamera() {
        val current = camera ?: return
        request { saveCamera(PairingApi.cameraStatus(current)) }
    }

    fun pair(code: String) = request { controller = PairingApi.pair(code) }

    fun verifyController() {
        val current = controller ?: return
        verified = false
        request { PairingApi.verify(current); verified = true }
    }

    fun clearError() { error = null }

    fun leaveController() {
        controller = null
        verified = false
        clearError()
    }

    private fun request(action: suspend () -> Unit) {
        if (working) return
        working = true
        clearError()
        viewModelScope.launch {
            try {
                action()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: PairingFailure) {
                error = failure.message
            } catch (_: Exception) {
                error = "Could not reach the pairing service or read its response."
            } finally {
                working = false
            }
        }
    }
}
