package com.trackvelio.app

import android.os.Bundle
import android.os.SystemClock
import android.content.pm.ActivityInfo
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModelProvider
import kotlinx.coroutines.delay

private val BrandFont = FontFamily(Font(R.font.barlow_extrabold_italic, FontWeight.ExtraBold, FontStyle.Italic))

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val race = ViewModelProvider(this)[RaceDemo::class.java]
        val pairing = ViewModelProvider(this)[PairingState::class.java]
        setContent { MaterialTheme(colorScheme = TrackPalette, shapes = TrackShapes) { TrackVelio(this, race, pairing) } }
    }
}

private enum class Screen { Roles, CameraPair, Calibration, ControllerPair, Race, History, Saved, Evidence }

@Composable
private fun TrackVelio(activity: MainActivity, race: RaceDemo, pairing: PairingState) {
    var screen by rememberSaveable { mutableStateOf(Screen.Roles) }
    var savedSequence by rememberSaveable { mutableStateOf<Int?>(null) }
    var fromHistory by rememberSaveable { mutableStateOf(false) }
    var selectedRunner by rememberSaveable { mutableStateOf<String?>(null) }
    var cameraConnected by rememberSaveable { mutableStateOf(false) }
    var controllerConnected by rememberSaveable { mutableStateOf(false) }
    var controllerDisconnected by rememberSaveable { mutableStateOf(false) }
    var deviceSettings by rememberSaveable { mutableStateOf(false) }
    var line by rememberSaveable { mutableFloatStateOf(.5f) }
    var cameraReady by rememberSaveable { mutableStateOf(false) }
    var recording by rememberSaveable { mutableStateOf(false) }
    var elapsed by remember { mutableLongStateOf(0L) }
    val start = race.startedAt
    val active = start != null
    val real = PairingApi.configured
    val visibleScreen = if (real) when (screen) {
        Screen.Race, Screen.History, Screen.Saved, Screen.Evidence ->
            if (pairing.controller != null) screen else Screen.ControllerPair
        Screen.Calibration -> if (pairing.camera?.status == "paired") screen else Screen.CameraPair
        else -> screen
    } else screen
    val pairingBusy = real && pairing.working &&
        (visibleScreen == Screen.CameraPair || visibleScreen == Screen.ControllerPair)

    LaunchedEffect(visibleScreen, real) {
        activity.requestedOrientation = if (real && visibleScreen == Screen.Calibration)
            ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    }

    LaunchedEffect(start) {
        elapsed = 0
        if (start != null) while (true) {
            elapsed = SystemClock.elapsedRealtime() - start
            delay(60)
        }
    }

    fun back() {
        if (pairingBusy) return
        pairing.clearError()
        screen = when (visibleScreen) {
            Screen.Roles -> Screen.Roles
            Screen.CameraPair, Screen.ControllerPair -> Screen.Roles
            Screen.Calibration -> Screen.CameraPair
            Screen.Race -> if (active) Screen.Race else Screen.Roles
            Screen.History -> Screen.Race
            Screen.Saved -> if (fromHistory) Screen.History else Screen.Race
            Screen.Evidence -> if (savedSequence == null) Screen.Race else Screen.Saved
        }
    }

    BackHandler(enabled = visibleScreen != Screen.Roles) { back() }
    Surface(color = Paper, modifier = Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxSize().safeDrawingPadding(), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 620.dp).fillMaxWidth().fillMaxHeight()) {
                Row(Modifier.fillMaxWidth().padding(horizontal = Space.Large).heightIn(min = 64.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.Small)) {
                    if (visibleScreen != Screen.Roles && (visibleScreen != Screen.Race || !active)) {
                        TextButton(onClick = ::back, modifier = Modifier.heightIn(min = Target), shape = Corners.Control,
                            enabled = !pairingBusy,
                            contentPadding = PaddingValues(horizontal = Space.Small)) { Text("Back") }
                    }
                    Column(Modifier.weight(1f)) {
                        Wordmark()
                    }
                    if (visibleScreen == Screen.Race) TextButton(onClick = { screen = Screen.History },
                        modifier = Modifier.heightIn(min = Target), shape = Corners.Control) { Text("History") }
                }
                HorizontalDivider(color = Line)
                key(visibleScreen) {
                    val appearance = remember { Animatable(0f) }
                    LaunchedEffect(Unit) { appearance.animateTo(1f, tween(MotionMillis)) }
                    Column(Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState())
                        .graphicsLayer { alpha = appearance.value }
                        .padding(horizontal = Space.Large, vertical = if (visibleScreen == Screen.Roles) Space.Section else Space.ExtraLarge),
                        verticalArrangement = Arrangement.spacedBy(Space.Large)) {
                        when (visibleScreen) {
                            Screen.Roles -> RoleSelection(
                                onCamera = {
                                    val confirmed = if (real) pairing.camera?.status == "paired" else BuildConfig.DEBUG && cameraConnected
                                    screen = if (confirmed) Screen.Calibration else Screen.CameraPair
                                },
                                onController = {
                                    val confirmed = if (real) pairing.controller != null else BuildConfig.DEBUG && controllerConnected
                                    screen = if (confirmed) Screen.Race else Screen.ControllerPair
                                },
                            )
                            Screen.CameraPair -> CameraPairing(pairing, cameraConnected, onNewSession = {
                                cameraConnected = false; cameraReady = false; recording = false
                            }) { cameraConnected = true; screen = Screen.Calibration }
                            Screen.Calibration -> {
                                val grant = pairing.camera
                                if (real && grant != null) NativeCameraScreen(activity, grant)
                                else CameraCalibration(line, cameraReady, recording,
                                    onLine = { line = it; cameraReady = false }, onConfirm = { cameraReady = true },
                                    onRecording = { recording = !recording }, realPairing = real,
                                )
                            }
                            Screen.ControllerPair -> ControllerPairing(pairing, controllerDisconnected) {
                                controllerConnected = true; controllerDisconnected = false; screen = Screen.Race
                            }
                            Screen.Race -> RaceScreen(race, elapsed, realPairing = real, onDevices = {
                                deviceSettings = true
                                if (real) pairing.verifyController()
                            }, onEnd = {
                                race.end()
                                race.lastRace?.let {
                                    savedSequence = it.sequence; fromHistory = false; screen = Screen.Saved
                                }
                            }, onRunner = { id ->
                                savedSequence = null; selectedRunner = id; screen = Screen.Evidence
                            })
                            Screen.History -> RaceHistory(race.history) { number ->
                                savedSequence = number; fromHistory = true; screen = Screen.Saved
                            }
                            Screen.Saved -> race.history.find { it.sequence == savedSequence }?.let { saved ->
                                SavedResults(saved) { id -> selectedRunner = id; screen = Screen.Evidence }
                            }
                            Screen.Evidence -> {
                                val saved = race.history.find { it.sequence == savedSequence }
                                val runners = saved?.runners ?: race.runners(elapsed)
                                val config = saved?.config ?: if (active) race.config else race.lastRace?.config ?: race.config
                                val runner = runners.find { it.id == selectedRunner }
                                if (runner != null) EvidenceScreen(runner, config, runners, saved != null || !active) {
                                    race.correctNumber(savedSequence, runner.id, it)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    if (deviceSettings && visibleScreen == Screen.Race) AlertDialog(
        onDismissRequest = { deviceSettings = false }, shape = Corners.Dialog,
        title = { Text("Device settings") },
        text = { Text(if (real) when {
            pairing.working -> "Checking camera pairing…"
            pairing.error != null -> pairing.error.orEmpty()
            pairing.verified -> "Camera pairing verified. Race controls are a simulation."
            else -> "Camera paired. Race controls are a simulation."
        } else "Camera connected · simulated session\n\n" +
            if (active) "End the race before disconnecting." else "Connection stays active between races.") },
        confirmButton = {
            TextButton(onClick = {
                deviceSettings = false; controllerConnected = false; controllerDisconnected = true
                if (real) pairing.leaveController()
                race.calibrated = false; screen = Screen.ControllerPair
            }, enabled = !active && (!real || !pairing.working), modifier = Modifier.heightIn(min = Target)) {
                Text(if (real) "Leave session" else "Disconnect")
            }
        },
        dismissButton = {
            TextButton(onClick = { deviceSettings = false }, modifier = Modifier.heightIn(min = Target)) { Text("Close") }
        },
    )
}

@Composable
internal fun Wordmark(modifier: Modifier = Modifier) {
    Text("TRACKVELIO.", modifier, fontFamily = BrandFont, fontWeight = FontWeight.ExtraBold,
        fontStyle = FontStyle.Italic, fontSize = 27.sp, maxLines = 1)
}

@Composable
internal fun Heading(text: String, brand: Boolean = false) {
    Text(text, Modifier.semantics { heading() }, fontFamily = if (brand) BrandFont else FontFamily.SansSerif,
        fontWeight = if (brand) FontWeight.ExtraBold else FontWeight.Bold,
        fontStyle = if (brand) FontStyle.Italic else FontStyle.Normal,
        fontSize = if (brand) 38.sp else 32.sp, lineHeight = if (brand) 40.sp else 36.sp, color = Ink)
}

@Composable
internal fun Eyebrow(text: String) {
    Text(text, color = Muted, fontSize = 13.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
}

@Composable
private fun RoleSelection(onCamera: () -> Unit, onController: () -> Unit) {
    Image(painterResource(R.drawable.track), "Parallel lanes on an empty athletics track",
        Modifier.fillMaxWidth().height(220.dp).clip(Corners.Panel).background(Line), contentScale = ContentScale.Crop)
    Eyebrow("Intelligence in Motion.")
    Heading("BEYOND THE FINISH LINE.", brand = true)
    Column(verticalArrangement = Arrangement.spacedBy(Space.Small)) {
        Action("Camera", onCamera)
        Text("Capture and analyze the race.", color = Muted)
    }
    Column(verticalArrangement = Arrangement.spacedBy(Space.Small)) {
        Action("Teacher Dashboard", onController, primary = false)
        Text("Manage races and view results.", color = Muted)
    }
}
