package com.trackvelio.app

import android.app.Application
import android.content.Context
import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

internal const val DemoCode = "482731"
internal val distances = listOf(100, 200, 400, 500, 800, 1500, 1600, 3000, 5000)

internal data class RaceConfig(
    val isLapRace: Boolean = false,
    val distance: Int = 100,
    val trackLength: Int = 400,
    val crossings: Int = 1,
) {
    val valid: Boolean get() = distance > 0 && (!isLapRace || (trackLength > 0 && crossings > 0))

    fun withCourse(distance: Int = this.distance, trackLength: Int = this.trackLength): RaceConfig {
        val suggested = if (distance > 0 && trackLength > 0) {
            ((distance.toLong() + trackLength - 1) / trackLength).toInt()
        } else 1
        return copy(distance = distance, trackLength = trackLength, crossings = suggested)
    }

    fun toJson() = JSONObject().put("lap", isLapRace).put("distance", distance)
        .put("track", trackLength).put("crossings", crossings)
}

internal data class Runner(
    val id: String,
    val photo: Int,
    val number: String?,
    val laps: Int,
    val position: Int?,
    val finishMs: Long?,
) {
    val review: Boolean get() = number == null

    fun toJson() = JSONObject().put("id", id).put("photo", photo).put("number", number ?: JSONObject.NULL)
        .put("laps", laps).put("position", position ?: JSONObject.NULL).put("finish", finishMs ?: JSONObject.NULL)
}

internal data class SavedRace(
    val sequence: Int,
    val dateMs: Long,
    val elapsedMs: Long,
    val config: RaceConfig,
    val runners: List<Runner>,
) {
    fun toJson() = JSONObject().put("sequence", sequence).put("date", dateMs).put("elapsed", elapsedMs)
        .put("config", config.toJson()).put("runners", JSONArray(runners.map(Runner::toJson)))
}

private val numbers = listOf("108", "024", null)

internal fun simulatedRunners(config: RaceConfig, elapsed: Long): List<Runner> {
    val required = if (config.isLapRace) config.crossings else 1
    return numbers.mapIndexedNotNull { index, number ->
        val first = 3500L + index * 1400
        if (elapsed < first) return@mapIndexedNotNull null
        val interval = 2700L + index * 185
        val crossings = minOf(required.toLong(), 1 + (elapsed - first) / interval).toInt()
        val finish = if (crossings == required) first + (required - 1) * interval else null
        Runner("R${index + 1}", index + 1, number, if (config.isLapRace) crossings else 0, null, finish)
    }.sortedBy { it.finishMs ?: Long.MAX_VALUE }.mapIndexed { index, runner ->
        runner.copy(position = if (runner.finishMs == null) null else index + 1)
    }
}

internal fun elapsedText(ms: Long): String {
    val ticks = maxOf(0, ms) / 10
    return String.format(Locale.ROOT, "%02d:%02d.%02d", ticks / 6000, ticks / 100 % 60, ticks % 100)
}

private fun JSONObject.readConfig() = RaceConfig(getBoolean("lap"), getInt("distance"), getInt("track"), getInt("crossings"))

private fun JSONArray.readHistory() = List(length()) { index ->
    val row = getJSONObject(index)
    val stored = row.getJSONArray("runners")
    val runners = List(stored.length()) { runnerIndex ->
        val entry = stored.getJSONObject(runnerIndex)
        Runner(entry.getString("id"), entry.getInt("photo"), if (entry.isNull("number")) null else entry.getString("number"),
            entry.getInt("laps"), if (entry.isNull("position")) null else entry.getInt("position"),
            if (entry.isNull("finish")) null else entry.getLong("finish"))
    }
    SavedRace(row.getInt("sequence"), row.getLong("date"), row.getLong("elapsed"), row.getJSONObject("config").readConfig(), runners)
}

internal class RaceDemo(application: Application) : AndroidViewModel(application) {
    private val storage = application.getSharedPreferences("trackvelio-preview-v1", Context.MODE_PRIVATE)
    var config by mutableStateOf(runCatching { JSONObject(storage.getString("config", "{}").orEmpty()).readConfig() }.getOrDefault(RaceConfig()))
        private set
    var history by mutableStateOf(runCatching { JSONArray(storage.getString("history", "[]").orEmpty()).readHistory() }.getOrDefault(emptyList()))
        private set
    var startedAt by mutableStateOf<Long?>(null)
        private set
    var lastRace by mutableStateOf<SavedRace?>(null)
        private set
    var calibrated by mutableStateOf(false)
    private var corrections by mutableStateOf(emptyMap<String, String>())

    val nextSequence: Int get() = (history.maxOfOrNull(SavedRace::sequence) ?: 0) + 1

    fun updateConfig(value: RaceConfig) {
        config = value
        if (value.valid) storage.edit().putString("config", value.toJson().toString()).apply()
    }

    fun start() {
        if (!calibrated || startedAt != null || !config.valid) return
        corrections = emptyMap()
        lastRace = null
        startedAt = SystemClock.elapsedRealtime()
    }

    fun runners(elapsed: Long) = if (startedAt == null) lastRace?.runners.orEmpty() else {
        simulatedRunners(config, elapsed).map { runner ->
            corrections[runner.id]?.let { runner.copy(number = it) } ?: runner
        }
    }

    fun end() {
        val origin = startedAt ?: return
        val elapsed = SystemClock.elapsedRealtime() - origin
        val race = SavedRace(nextSequence, System.currentTimeMillis(), elapsed, config, runners(elapsed))
        lastRace = race
        history = listOf(race) + history
        startedAt = null
        saveHistory()
    }

    fun correctNumber(raceSequence: Int?, id: String, number: String) {
        val sequence = raceSequence ?: lastRace?.sequence
        if (sequence == null) {
            corrections = corrections + (id to number)
            return
        }
        fun update(race: SavedRace) = if (race.sequence == sequence) {
            race.copy(runners = race.runners.map { if (it.id == id) it.copy(number = number) else it })
        } else race
        history = history.map(::update)
        lastRace = lastRace?.let(::update)
        saveHistory()
    }

    private fun saveHistory() {
        storage.edit().putString("history", JSONArray(history.map(SavedRace::toJson)).toString()).apply()
    }
}
