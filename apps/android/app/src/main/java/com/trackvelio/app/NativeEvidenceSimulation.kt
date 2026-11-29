package com.trackvelio.app

import android.content.Context
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

private data class CaptureRace(val id: String, val offsetMs: Long, val observedAt: Long)

private fun timestampFormat() = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US).apply {
    timeZone = TimeZone.getTimeZone("UTC")
    isLenient = false
}

private fun captureRace(state: JSONObject, deviceId: String): CaptureRace? {
    val race = state.optJSONObject("current_race") ?: return null
    if (race.optString("status") != "running") return null
    val participants = race.getJSONArray("participants")
    if ((0 until participants.length()).none { participants.getJSONObject(it).optString("device_id") == deviceId }) return null
    val server = state.getString("server_time").replace(Regex("\\.(\\d{3})\\d*"), ".$1")
    val observed = System.currentTimeMillis()
    val serverTime = checkNotNull(timestampFormat().parse(server)).time
    return CaptureRace(UUID.fromString(race.getString("id")).toString(), serverTime - observed, observed)
}

@Composable
internal fun NativeEvidenceSimulation(grant: CameraGrant) {
    val context = LocalContext.current.applicationContext
    val queue = remember(context) { CameraEvidenceQueue.get(context) }
    val preferences = remember(context) { context.getSharedPreferences("trackvelio-camera-state", Context.MODE_PRIVATE) }
    val cacheKey = "${grant.activeSessionId}:${grant.deviceId}"
    var race by remember(cacheKey) { mutableStateOf(runCatching {
        val stored = JSONObject(preferences.getString(cacheKey, null) ?: "{}")
        CaptureRace(stored.getString("race"), stored.getLong("offset"), stored.getLong("observed"))
    }.getOrNull()) }
    var connected by remember(cacheKey) { mutableStateOf(false) }
    var authorized by remember(cacheKey) { mutableStateOf(true) }
    var summary by remember(cacheKey) { mutableStateOf(NativeEvidenceSummary(0, 0)) }
    var message by remember(cacheKey) { mutableStateOf("") }
    var busy by remember(cacheKey) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(grant) {
        while (isActive) {
            try {
                val state = PairingApi.cameraRace(grant)
                val active = captureRace(state, grant.deviceId)
                race = active
                connected = true
                val edit = preferences.edit()
                if (active == null) edit.remove(cacheKey)
                else edit.putString(cacheKey, JSONObject().put("race", active.id).put("offset", active.offsetMs)
                    .put("observed", active.observedAt).toString())
                edit.apply()
                withContext(Dispatchers.IO) {
                    repeat(10) { if (!queue.syncNext(grant)) return@withContext }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                connected = false
                if ((failure as? PairingFailure)?.status in listOf(401, 403, 404)) authorized = false
            }
            summary = withContext(Dispatchers.IO) { queue.summary(grant) }
            if (!authorized) break
            delay(5000)
        }
    }

    fun record(number: String?) {
        val active = race ?: return
        busy = true
        val now = System.currentTimeMillis()
        val event = JSONObject().put("id", UUID.randomUUID().toString())
            .put("runner_tracking_id", "android-sim-${number ?: "unknown"}")
            .put("chest_number", number ?: JSONObject.NULL)
            .put("crossed_at", timestampFormat().format(Date(now + active.offsetMs)))
            .put("crossing_kind", "finish_plane").put("checkpoint", "finish")
            .put("passage_id", UUID.randomUUID().toString()).put("snapshot_expected", true)
            .put("clock_uncertainty_ms", (40 + (now - active.observedAt).coerceAtLeast(0) / 10_000).coerceAtMost(60_000))
            .put("confidence", "0.99").put("source", "SIMULATED").put("captured_offline", !connected)
        scope.launch {
            try {
                summary = withContext(Dispatchers.IO) {
                    val sample = context.resources.openRawResource(R.drawable.runner_1).use { it.readBytes() }
                    queue.enqueue(grant, active.id, event, sample)
                    queue.summary(grant)
                }
                message = "Crossing and sample photo saved on this device."
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                message = failure.message ?: "Could not save local evidence."
            } finally {
                busy = false
            }
        }
    }

    Eyebrow("DEVELOPMENT EVIDENCE QUEUE")
    Text(when {
        !authorized -> "Could not authorize this camera. Pending evidence is still on this device."
        connected && race == null -> "Waiting for an active backend race."
        connected -> "Backend race synchronized."
        else -> "Connection unavailable. Pending evidence stays on this device."
    })
    Text("${summary.pending} pending · ${summary.failed} failed")
    Action("Queue simulated crossing 018", { record("018") }, primary = false, enabled = authorized && race != null && !busy)
    Action("Queue simulated unknown runner", { record(null) }, primary = false, enabled = authorized && race != null && !busy)
    if (summary.failed > 0) Action("Retry evidence uploads", {
        scope.launch {
            summary = withContext(Dispatchers.IO) { queue.retry(grant); queue.summary(grant) }
        }
    }, primary = false)
    if (message.isNotEmpty()) PairingStatus(message)
}
