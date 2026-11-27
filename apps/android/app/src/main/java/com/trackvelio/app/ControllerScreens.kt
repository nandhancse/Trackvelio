package com.trackvelio.app

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.DateFormat
import java.util.Date

@Composable
internal fun RaceScreen(race: RaceDemo, elapsed: Long, onRunner: (String) -> Unit) {
    val active = race.startedAt != null
    val results = race.runners(elapsed)
    val resultConfig = if (active) race.config else race.lastRace?.config ?: race.config
    Eyebrow("RACE CONTROLLER · SIMULATED RACE")
    Heading("Race controller")
    PairingStatus(if (race.calibrated) "Camera ready" else "Calibration required")
    Column(Modifier.fillMaxWidth().background(Color.White).padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Eyebrow(if (active) "RACE ${race.nextSequence} · IN PROGRESS" else "RACE ${race.nextSequence} · ELAPSED TIME")
        Text(elapsedText(elapsed), fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 45.sp)
        if (active) Text(eventText(race.config), color = Muted)
    }
    if (active) {
        Action("END RACE", race::end)
    } else {
        RaceSettings(race.config, race::updateConfig)
        if (!race.calibrated) Action("Simulate calibration", { race.calibrated = true }, primary = false)
        Action("START RACE", race::start, enabled = race.calibrated && race.config.valid)
    }
    HorizontalDivider(color = Line)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Text(if (race.lastRace == null) "Live results" else "Race ${race.lastRace?.sequence} results", fontSize = 23.sp, fontWeight = FontWeight.Bold)
        Text("${results.count { it.position != null }} finished", color = Muted)
    }
    if (race.lastRace != null) Text("Saved to history. Camera ready for the next race.", color = Muted)
    RunnerList(results, resultConfig, !active, onRunner)
}

@Composable
private fun RaceSettings(config: RaceConfig, update: (RaceConfig) -> Unit) {
    var custom by rememberSaveable { mutableStateOf(config.distance !in distances) }
    Text("Event format", fontWeight = FontWeight.Bold)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Action("Single finish", { update(config.copy(isLapRace = false)) }, Modifier.weight(1f), primary = !config.isLapRace)
        Action("Lap race", { update(config.copy(isLapRace = true).withCourse()) }, Modifier.weight(1f), primary = config.isLapRace)
    }
    Text("Race distance", fontWeight = FontWeight.Bold)
    (distances + 0).chunked(3).forEach { group ->
        Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
            group.forEach { distance ->
                val special = distance == 0
                Action(if (special) "Custom" else "$distance m", {
                    custom = special
                    if (!special) update(config.withCourse(distance = distance))
                }, Modifier.weight(1f), primary = if (special) custom else !custom && distance == config.distance)
            }
            repeat(3 - group.size) { Spacer(Modifier.weight(1f)) }
        }
    }
    if (custom) NumberInput("Custom distance (m)", config.distance) { update(config.withCourse(distance = it)) }
    if (config.isLapRace) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            NumberInput("Track length (m)", config.trackLength, Modifier.weight(1f)) { update(config.withCourse(trackLength = it)) }
            NumberInput("Required crossings", config.crossings, Modifier.weight(1f)) { update(config.copy(crossings = it)) }
        }
        Text("Count crossings after departure. Adjust for staggered starts or a partial first lap.", color = Muted)
    }
}

@Composable
private fun NumberInput(label: String, value: Int, modifier: Modifier = Modifier.fillMaxWidth(), onChange: (Int) -> Unit) {
    OutlinedTextField(if (value == 0) "" else value.toString(), { entry ->
        onChange(entry.filter(Char::isDigit).take(9).toIntOrNull() ?: 0)
    }, modifier, shape = Square, singleLine = true, label = { Text(label) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
}

private fun eventText(config: RaceConfig) = "${config.distance} m · ${if (config.isLapRace) "Lap race" else "Single finish"}"
private fun dateText(value: Long) = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(value))
private fun snapshot(photo: Int) = when (photo) {
    1 -> R.drawable.runner_1
    2 -> R.drawable.runner_2
    else -> R.drawable.runner_3
}

@Composable
internal fun RaceHistory(races: List<SavedRace>, onOpen: (Int) -> Unit) {
    Eyebrow("RACE CONTROLLER · SIMULATED HISTORY")
    Heading("Race history")
    if (races.isEmpty()) Text("Completed races will appear here.", color = Muted)
    races.forEach { race ->
        Column(Modifier.fillMaxWidth().background(Color.White).clickable(role = Role.Button) { onOpen(race.sequence) }.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("Race ${race.sequence}", fontSize = 19.sp, fontWeight = FontWeight.Bold)
            Text(eventText(race.config))
            Text("${dateText(race.dateMs)} · ${race.runners.count { it.position != null }} finishers", color = Muted)
        }
    }
}

@Composable
internal fun SavedResults(race: SavedRace, onOpen: (String) -> Unit) {
    Eyebrow("SAVED SIMULATED RACE")
    Heading("Race ${race.sequence}")
    Text("${eventText(race.config)} · ${dateText(race.dateMs)}", color = Muted)
    RunnerList(race.runners, race.config, true, onOpen)
}

private fun reviewReason(runner: Runner, runners: List<Runner>, config: RaceConfig, completed: Boolean) = when {
    runner.review -> "Chest number unreadable"
    runners.any { it.id != runner.id && it.number == runner.number } -> "Duplicate chest number"
    completed && config.isLapRace && runner.laps < config.crossings -> "Incomplete laps"
    else -> null
}

@Composable
private fun RunnerList(runners: List<Runner>, config: RaceConfig, completed: Boolean, onOpen: (String) -> Unit) {
    if (runners.isEmpty()) Text("No runner crossings yet.", color = Muted)
    runners.forEach { runner ->
        Row(Modifier.fillMaxWidth().background(Color.White).clickable(role = Role.Button) { onOpen(runner.id) }.padding(9.dp),
            horizontalArrangement = Arrangement.spacedBy(9.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(runner.position?.let { "#$it" } ?: "—", Modifier.width(28.dp), fontWeight = FontWeight.Bold)
            Image(painterResource(snapshot(runner.photo)), "Illustrative runner snapshot", Modifier.size(52.dp), contentScale = ContentScale.Crop)
            Column(Modifier.weight(1f)) {
                Text(runner.number?.let { "#$it" } ?: "Unknown", fontWeight = FontWeight.Bold)
                val identity = if (runner.number == null) "Temporary ID ${runner.id}" else "Chest number"
                Text(if (config.isLapRace) "$identity · ${runner.laps}/${config.crossings} laps" else identity,
                    color = Muted, fontSize = 13.sp)
                if (reviewReason(runner, runners, config, completed) != null) Text("Review required", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            }
            Text(runner.finishMs?.let(::elapsedText) ?: if (completed) "Unfinished" else "In progress", fontSize = 13.sp,
                fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
internal fun EvidenceScreen(runner: Runner, config: RaceConfig, others: List<Runner>, completed: Boolean, onSave: (String) -> Unit) {
    var number by rememberSaveable(runner.id) { mutableStateOf(runner.number.orEmpty()) }
    var feedback by rememberSaveable(runner.id) { mutableStateOf("") }
    Eyebrow("SIMULATED EVIDENCE · ${runner.id}")
    Heading("Finish evidence")
    Image(painterResource(snapshot(runner.photo)), "Illustrative runner evidence photograph",
        Modifier.fillMaxWidth().aspectRatio(1.24f), contentScale = ContentScale.Crop)
    Text("Chest number  ${runner.number ?: "Unknown"}", fontWeight = FontWeight.Bold)
    Text("Finishing position  ${runner.position ?: "Pending"}")
    Text("Estimated finish  ${runner.finishMs?.let(::elapsedText) ?: "Pending"}")
    if (config.isLapRace) Text("Completed laps  ${runner.laps} / ${config.crossings}")
    Text("Replay unavailable for simulated evidence.", color = Muted)
    reviewReason(runner, others, config, completed)?.let { PairingStatus("Review required · $it") }
    OutlinedTextField(number, { number = it.filter(Char::isDigit).take(8); feedback = "" }, Modifier.fillMaxWidth(),
        singleLine = true, shape = Square, label = { Text("Correct chest number") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
    Action("Save correction", {
        if (others.any { it.id != runner.id && it.number == number }) {
            feedback = "That chest number is already assigned in this race."
        } else {
            onSave(number)
            feedback = "Chest number saved."
        }
    }, enabled = number.isNotEmpty(), primary = false)
    if (feedback.isNotEmpty()) PairingStatus(feedback)
}
