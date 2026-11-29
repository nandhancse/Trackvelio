package com.trackvelio.app

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.DateFormat
import java.util.Date

@Composable
internal fun RaceScreen(race: RaceDemo, elapsed: Long, realPairing: Boolean, onDevices: () -> Unit, onEnd: () -> Unit, onRunner: (String) -> Unit) {
    val active = race.startedAt != null
    val results = if (active) race.runners(elapsed) else emptyList()
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically) {
        Eyebrow("RACE SIMULATION")
        TextButton(onClick = onDevices, modifier = Modifier.heightIn(min = Target), shape = Corners.Control,
            contentPadding = PaddingValues(horizontal = Space.Small)) {
            Text(if (realPairing) "Camera paired" else "Camera connected", fontWeight = FontWeight.Bold)
        }
    }
    Heading("Race controller")
    Column(Modifier.fillMaxWidth().background(Ink, Corners.Panel).padding(Space.Large),
        verticalArrangement = Arrangement.spacedBy(Space.Medium)) {
        val state = when {
            active -> "Race in progress"
            !race.calibrated -> "Calibration required"
            !race.config.valid -> "Check race setup"
            race.history.isNotEmpty() -> "Ready for next race"
            else -> "Ready to start"
        }
        Text("Race ${race.nextSequence.toString().padStart(2, '0')} · Elapsed time", color = Color(0xFFD1D1D1),
            style = MaterialTheme.typography.labelLarge)
        Text(elapsedText(if (active) elapsed else 0), color = Color.White, style = LocalTextStyle.current.copy(fontFeatureSettings = "tnum"),
            fontWeight = FontWeight.Bold, fontSize = 48.sp, lineHeight = 52.sp)
        Text(state, color = Color.White, fontWeight = FontWeight.SemiBold)
        Text(eventText(race.config), color = Color(0xFFD1D1D1))
        if (active) Action("End Race", onEnd, inverted = true)
        else {
            if (!race.calibrated) Action("Simulate calibration", { race.calibrated = true }, inverted = true)
            Action("Start Race", race::start, enabled = race.calibrated && race.config.valid, inverted = true)
        }
    }
    if (active) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("Live results", fontSize = 23.sp, fontWeight = FontWeight.Bold)
            Text("${results.count { it.position != null }} finished", color = Muted)
        }
        RunnerList(results, race.config, false, onRunner)
    } else {
        Text("Race setup", fontSize = 23.sp, fontWeight = FontWeight.Bold)
        RaceSettings(race.config, race::updateConfig)
    }
}

@Composable
private fun RaceSettings(config: RaceConfig, update: (RaceConfig) -> Unit) {
    var custom by rememberSaveable { mutableStateOf(config.distance !in distances) }
    Text("Event format", fontWeight = FontWeight.Bold)
    Row(horizontalArrangement = Arrangement.spacedBy(Space.Small)) {
        Action("Single finish", { update(config.copy(isLapRace = false)) },
            Modifier.weight(1f).semantics { selected = !config.isLapRace }, primary = !config.isLapRace)
        Action("Lap race", { update(config.copy(isLapRace = true).withCourse()) },
            Modifier.weight(1f).semantics { selected = config.isLapRace }, primary = config.isLapRace)
    }
    Text("Race distance", fontWeight = FontWeight.Bold)
    (distances + 0).chunked(3).forEach { group ->
        Row(horizontalArrangement = Arrangement.spacedBy(Space.Small)) {
            group.forEach { distance ->
                val special = distance == 0
                val chosen = if (special) custom else !custom && distance == config.distance
                Action(if (special) "Custom" else "$distance m", {
                    custom = special
                    if (!special) update(config.withCourse(distance = distance))
                }, Modifier.weight(1f).semantics { selected = chosen }, primary = chosen)
            }
            repeat(3 - group.size) { Spacer(Modifier.weight(1f)) }
        }
    }
    if (custom) NumberInput("Custom distance (m)", config.distance) { update(config.withCourse(distance = it)) }
    if (config.isLapRace) {
        Row(horizontalArrangement = Arrangement.spacedBy(Space.Small)) {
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
    }, modifier, shape = Corners.Control, singleLine = true, label = { Text(label) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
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
    if (races.isEmpty()) PairingStatus("Completed races will appear here.")
    races.forEach { race ->
        Column(Modifier.fillMaxWidth().clip(Corners.Card).background(Color.White)
            .clickable(role = Role.Button) { onOpen(race.sequence) }.padding(Space.Large),
            verticalArrangement = Arrangement.spacedBy(Space.ExtraSmall)) {
            Text("Race ${race.sequence.toString().padStart(2, '0')}", fontSize = 19.sp, fontWeight = FontWeight.Bold)
            Text(eventText(race.config))
            Text("${dateText(race.dateMs)} · ${race.runners.count { it.position != null }} finishers", color = Muted)
        }
    }
}

@Composable
internal fun SavedResults(race: SavedRace, onOpen: (String) -> Unit) {
    Eyebrow("RACE ${race.sequence} · ${eventText(race.config)}")
    Heading("Race results")
    Text("${dateText(race.dateMs)} · Simulated results", color = Muted)
    val needsReview = race.runners.count { reviewReason(it, race.runners, race.config, true) != null }
    Row(Modifier.fillMaxWidth().background(Wash, Corners.Panel).padding(Space.Large),
        horizontalArrangement = Arrangement.spacedBy(Space.Small)) {
        ResultMetric("Elapsed time", elapsedText(race.elapsedMs), Modifier.weight(1.4f))
        ResultMetric("Finishers", race.runners.count { it.position != null }.toString(), Modifier.weight(1f))
        ResultMetric("Need review", needsReview.toString(), Modifier.weight(1f))
    }
    Text("Finish snapshots", fontWeight = FontWeight.Bold, fontSize = 23.sp)
    RunnerList(race.runners, race.config, true, onOpen)
}

@Composable
private fun ResultMetric(label: String, value: String, modifier: Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(Space.ExtraSmall)) {
        Text(label, color = Muted, style = MaterialTheme.typography.labelMedium)
        Text(value, style = LocalTextStyle.current.copy(fontFeatureSettings = "tnum"), fontSize = 19.sp, fontWeight = FontWeight.Bold)
    }
}

private fun reviewReason(runner: Runner, runners: List<Runner>, config: RaceConfig, completed: Boolean) = when {
    runner.review -> "Chest number unreadable"
    runners.any { it.id != runner.id && it.number == runner.number } -> "Duplicate chest number"
    completed && config.isLapRace && runner.laps < config.crossings -> "Incomplete laps"
    else -> null
}

@Composable
private fun RunnerList(runners: List<Runner>, config: RaceConfig, completed: Boolean, onOpen: (String) -> Unit) {
    if (runners.isEmpty()) PairingStatus(if (completed) "No crossings were recorded." else "No runner crossings yet.")
    runners.forEach { runner -> key(runner.id) {
        val appearance = remember { Animatable(if (completed) 1f else 0f) }
        LaunchedEffect(Unit) { if (!completed) appearance.animateTo(1f, tween(MotionMillis)) }
        val card = Modifier.fillMaxWidth().graphicsLayer { alpha = appearance.value }
            .clip(Corners.Card).background(Color.White).clickable(role = Role.Button) { onOpen(runner.id) }
            .padding(if (completed) Space.Medium else Space.Small)
        val review = reviewReason(runner, runners, config, completed)
        if (completed) {
            Column(card, verticalArrangement = Arrangement.spacedBy(Space.Small)) {
                Box {
                    Image(painterResource(snapshot(runner.photo)), "Illustrative runner snapshot",
                        Modifier.fillMaxWidth().aspectRatio(4f / 3f).clip(Corners.Control), contentScale = ContentScale.Crop)
                    Text(runner.position?.let { "Place ${it.toString().padStart(2, '0')}" } ?: "Unfinished",
                        Modifier.align(Alignment.TopStart).padding(Space.Small).background(Paper, Corners.Small).padding(Space.Small),
                        color = Ink, fontWeight = FontWeight.Bold)
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.Small)) {
                    RunnerIdentity(runner, config, review, Modifier.weight(1f), completed)
                    RunnerTime(runner, true)
                }
            }
        } else {
            Row(card, horizontalArrangement = Arrangement.spacedBy(Space.Small), verticalAlignment = Alignment.CenterVertically) {
                Text(runner.position?.let { it.toString().padStart(2, '0') } ?: "—", Modifier.widthIn(min = 22.dp),
                    style = LocalTextStyle.current.copy(fontFeatureSettings = "tnum"), fontWeight = FontWeight.Bold)
                Image(painterResource(snapshot(runner.photo)), "Illustrative runner snapshot",
                    Modifier.size(48.dp).clip(Corners.Small), contentScale = ContentScale.Crop)
                RunnerIdentity(runner, config, review, Modifier.weight(1f), completed)
                RunnerTime(runner, false)
            }
        }
    } }
}

@Composable
private fun RunnerIdentity(runner: Runner, config: RaceConfig, review: String?, modifier: Modifier, completed: Boolean) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(Space.ExtraSmall)) {
        Text(runner.number?.let { "#$it" } ?: "Unknown", fontWeight = FontWeight.Bold, fontSize = if (completed) 21.sp else 17.sp)
        val identity = if (runner.number == null) "Temporary ID ${runner.id}" else "Chest number"
        Text(if (config.isLapRace) "$identity · ${runner.laps}/${config.crossings} laps" else identity,
            color = Muted, fontSize = 13.sp)
        if (config.isLapRace && config.crossings > 0 && !completed) LinearProgressIndicator(
            progress = { (runner.laps.toFloat() / config.crossings).coerceIn(0f, 1f) },
            modifier = Modifier.widthIn(max = 112.dp).fillMaxWidth().height(8.dp).clip(Corners.Small),
            color = Ink, trackColor = Wash,
        )
        if (review != null) Text(if (completed) review else "Review required", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun RunnerTime(runner: Runner, completed: Boolean) {
    Text(runner.finishMs?.let(::elapsedText) ?: if (completed) "Unfinished" else "In progress", fontSize = 13.sp,
        style = LocalTextStyle.current.copy(fontFeatureSettings = "tnum"), fontWeight = FontWeight.Bold)
}

@Composable
internal fun EvidenceScreen(runner: Runner, config: RaceConfig, others: List<Runner>, completed: Boolean, onSave: (String) -> Unit) {
    var number by rememberSaveable(runner.id) { mutableStateOf(runner.number.orEmpty()) }
    var feedback by rememberSaveable(runner.id) { mutableStateOf("") }
    Eyebrow("SIMULATED EVIDENCE · ${runner.id}")
    Heading("Finish evidence")
    Image(painterResource(snapshot(runner.photo)), "Illustrative runner evidence photograph",
        Modifier.fillMaxWidth().aspectRatio(1f).clip(Corners.Panel).background(Wash), contentScale = ContentScale.Fit)
    Text("Chest number  ${runner.number ?: "Unknown"}", fontWeight = FontWeight.Bold)
    Text("Finishing position  ${runner.position ?: "Pending"}")
    Text("Estimated finish  ${runner.finishMs?.let(::elapsedText) ?: "Pending"}")
    if (config.isLapRace) Text("Completed laps  ${runner.laps} / ${config.crossings}")
    Text("Replay unavailable for simulated evidence.", color = Muted)
    reviewReason(runner, others, config, completed)?.let { PairingStatus("Review required · $it") }
    OutlinedTextField(number, { number = it.filter(Char::isDigit).take(8); feedback = "" }, Modifier.fillMaxWidth(),
        singleLine = true, shape = Corners.Control, label = { Text("Correct chest number") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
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
