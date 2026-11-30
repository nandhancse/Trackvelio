package com.trackvelio.app

import android.os.SystemClock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.random.Random

internal data class NativeRace(
    val id: String,
    val status: String,
    val description: String,
    val startId: String?,
    val endId: String?,
    val startStatus: String,
    val endStatus: String,
    val startRecovered: Boolean,
    val endRecovered: Boolean,
    val openGap: Boolean,
)

internal data class RaceClockSample(val utcMillis: Long, val atNs: Long, val transportMarginMs: Int?) {
    fun captureTime(stamp: FrameStamp): String =
        timestampFormat().format(Date(utcMillis + (stamp.captureElapsedNs - atNs) / 1_000_000L))

    fun uncertainty(stamp: FrameStamp): Int? {
        if (!stamp.realtimeSensor) return null
        val margin = transportMarginMs ?: return null
        val elapsedMs = (stamp.deliveredNs - atNs).coerceAtLeast(0) / 1_000_000
        return (40 + margin + elapsedMs / 10000).coerceAtMost(60_000).toInt()
    }
}

private fun timestampFormat() = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US).apply {
    timeZone = TimeZone.getTimeZone("UTC")
    isLenient = false
}

private fun parseUtc(value: String): Long {
    val parts = Regex("(.*T[0-9:]{8})(?:\\.([0-9]{1,9}))?(Z|[+-][0-9]{2}:[0-9]{2})").matchEntire(value)
        ?: error("Invalid race time.")
    val fraction = parts.groupValues[2].padEnd(3, '0').take(3)
    return requireNotNull(timestampFormat().parse("${parts.groupValues[1]}.$fraction${parts.groupValues[3]}")).time
}

internal data class NativeLinkState(
    val connection: String = "Waiting for camera",
    val synchronized: Boolean = false,
    val unauthorized: Boolean = false,
    val race: NativeRace? = null,
    val latestEnded: NativeRace? = null,
    val clock: RaceClockSample? = null,
) {
    val monitoring: Boolean get() = race?.status == "running"
}

internal class NativeCameraLink {
    private data class Packet(val text: String? = null, val close: Int? = null)
    private val snapshots = MutableStateFlow(NativeLinkState())
    val state = snapshots.asStateFlow()

    fun waiting(message: String) {
        snapshots.value = snapshots.value.copy(connection = message, synchronized = false)
    }

    suspend fun stayConnected(grant: CameraGrant, queue: () -> NativeEvidenceSummary) {
        val request = try { PairingApi.cameraSocket(grant) }
        catch (failure: Exception) { waiting("Check the backend and Teacher Dashboard addresses."); return }
        var attempts = 0
        while (currentCoroutineContext().isActive) {
            if (snapshots.value.unauthorized) return
            waiting(if (attempts == 0) "Connecting" else "Connection lost. Reconnecting…")
            val started = SystemClock.elapsedRealtime()
            val ended = connect(grant, request, queue)
            if (ended == 4401) {
                snapshots.value = snapshots.value.copy(connection = "Camera authorization expired or was revoked.",
                    unauthorized = true, synchronized = false)
                return
            }
            if (SystemClock.elapsedRealtime() - started > 15000) attempts = 0
            waiting("Connection lost. Reconnecting…")
            delay((750L shl attempts.coerceAtMost(5)).coerceAtMost(20_000) + Random.nextLong(250))
            attempts++
        }
    }

    private suspend fun connect(grant: CameraGrant, request: okhttp3.Request, queue: () -> NativeEvidenceSummary): Int {
        val inbox = Channel<Packet>(64)
        val socket = PairingApi.transport.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send(JSONObject().put("type", "authenticate").put("token", grant.token).toString())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                if (inbox.trySend(Packet(text = text)).isFailure) webSocket.cancel()
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(code, null)
                inbox.trySend(Packet(close = code))
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                inbox.trySend(Packet(close = if (response?.code == 403) 4401 else 1006))
            }
        })
        var ready = false
        var hasRaceState = false
        var interval = 5000L
        var unstableAt = 12000L
        var timeout = 25000L
        var nextPing = 0L
        var pingSent = 0L
        var marginMs: Int? = null
        var lastSeen = SystemClock.elapsedRealtime()
        var newestServerTime = ""

        try {
            while (currentCoroutineContext().isActive) {
                val now = SystemClock.elapsedRealtime()
                val silence = now - lastSeen
                if (!ready && silence >= 9000 || ready && silence >= timeout) return 4408
                if (ready && silence >= unstableAt) waiting("Connection unstable")
                if (ready && now >= nextPing) {
                    val summary = queue()
                    if (!socket.send(JSONObject().put("type", "heartbeat").put("queue",
                            JSONObject().put("pending", summary.pending).put("failed", summary.failed)).toString())) return 1006
                    pingSent = now
                    nextPing = now + interval
                }

                val packet = withTimeoutOrNull(250) { inbox.receive() } ?: continue
                packet.close?.let { return it }
                val data = runCatching { JSONObject(packet.text!!) }.getOrNull() ?: continue
                if (data.optString("session_id") != grant.activeSessionId) continue
                when (data.optString("type")) {
                    "session.updated" -> {
                        val devices = data.optJSONArray("devices") ?: continue
                        ready = (0 until devices.length()).any {
                            devices.getJSONObject(it).optString("device_id") == grant.deviceId &&
                                devices.getJSONObject(it).optString("connection_status") == "online"
                        }
                        if (ready) {
                            lastSeen = SystemClock.elapsedRealtime()
                            interval = data.optLong("heartbeat_interval_ms", interval).coerceAtLeast(1000)
                            unstableAt = data.optLong("unstable_after_ms", unstableAt).coerceAtLeast(interval + 1)
                            timeout = data.optLong("connection_timeout_ms", timeout).coerceAtLeast(unstableAt + 1)
                        }
                    }
                    "heartbeat" -> if (ready) {
                        lastSeen = SystemClock.elapsedRealtime()
                        if (pingSent != 0L) marginMs = ((lastSeen - pingSent) / 2).coerceIn(0, 60_000).toInt()
                        if (hasRaceState) snapshots.value = snapshots.value.copy(connection = "Online", synchronized = true)
                    }
                    "race.configured", "race.updated" -> if (ready) {
                        val update = data.optJSONObject("state") ?: continue
                        val serverTime = update.optString("server_time")
                        if (serverTime < newestServerTime) continue
                        val utc = runCatching { parseUtc(serverTime) }.getOrNull() ?: continue
                        newestServerTime = serverTime
                        hasRaceState = true
                        val race = race(update.optJSONObject("current_race"), grant.deviceId)
                        val ended = race(update.optJSONObject("latest_ended_race"), grant.deviceId)
                        val clock = RaceClockSample(utc, SystemClock.elapsedRealtimeNanos(), marginMs)
                        val online = SystemClock.elapsedRealtime() - lastSeen < unstableAt
                        snapshots.value = NativeLinkState(if (online) "Online" else "Connection unstable", online,
                            race = race, latestEnded = ended, clock = clock)
                        if (race?.status == "running" && race.startId != null) {
                            if (race.startStatus == "pending") send(socket, "race.started_ack", race.id, race.startId)
                            if (race.openGap || race.startStatus == "timed_out" && !race.startRecovered) {
                                send(socket, "race.recovered", race.id, race.startId)
                            }
                        }
                        if (ended?.endId != null) {
                            if (ended.endStatus == "pending") send(socket, "race.ended_ack", ended.id, ended.endId)
                            if (ended.endStatus == "timed_out" && !ended.endRecovered) {
                                send(socket, "race.recovered", ended.id, ended.endId)
                            }
                        }
                    }
                    "race.start", "race.end" -> if (ready && pingSent + 250 < now) nextPing = 0
                    "test.message" -> if (ready) socket.send(JSONObject().put("type", "test.acknowledged")
                        .put("reply_to", data.optString("message_id")).toString())
                }
            }
            return 1000
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            return 1006
        } finally {
            socket.cancel()
            inbox.close()
        }
    }

    private fun send(socket: WebSocket, type: String, race: String, command: String) {
        socket.send(JSONObject().put("type", type).put("race_id", race).put("command_id", command).toString())
    }

    private fun race(data: JSONObject?, device: String): NativeRace? {
        data ?: return null
        val people = data.optJSONArray("participants") ?: return null
        val camera = (0 until people.length()).map { people.getJSONObject(it) }
            .firstOrNull { it.optString("device_id") == device } ?: return null
        val gaps = camera.optJSONArray("monitoring_gaps")
        val openGap = gaps != null && (0 until gaps.length()).any { gaps.getJSONObject(it).isNull("ended_at") }
        val description = "${data.getInt("distance_m")} m" +
            if (data.optString("race_type") == "laps") " · ${data.getInt("crossings_required")} crossings" else ""
        return NativeRace(data.getString("id"), data.getString("status"), description,
            data.optString("start_command_id").takeUnless { data.isNull("start_command_id") },
            data.optString("end_command_id").takeUnless { data.isNull("end_command_id") },
            camera.getString("start_status"), camera.getString("end_status"),
            !camera.isNull("start_recovered_at"), !camera.isNull("end_recovered_at"), openGap)
    }
}
