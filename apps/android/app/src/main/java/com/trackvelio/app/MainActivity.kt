package com.trackvelio.app

import android.os.Bundle
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModelProvider
import kotlinx.coroutines.delay

internal val Paper = Color(0xFFF7F7F5)
internal val Ink = Color(0xFF171717)
internal val Muted = Color(0xFF595959)
internal val Line = Color(0xFFDEDED9)
internal val Square = RoundedCornerShape(2.dp)

private val BrandFont = FontFamily(Font(R.font.barlow_extrabold_italic, FontWeight.ExtraBold, FontStyle.Italic))
private val Palette = lightColorScheme(primary = Ink, onPrimary = Color.White, primaryContainer = Ink,
    onPrimaryContainer = Color.White, background = Paper, onBackground = Ink, surface = Color.White, onSurface = Ink,
    surfaceVariant = Paper, onSurfaceVariant = Muted, outline = Muted, outlineVariant = Line,
    secondary = Ink, secondaryContainer = Color(0xFFE8E8E5), onSecondaryContainer = Ink,
    error = Ink, onError = Color.White, errorContainer = Color(0xFFE8E8E5), onErrorContainer = Ink)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val race = ViewModelProvider(this)[RaceDemo::class.java]
        setContent { MaterialTheme(colorScheme = Palette) { TrackVelio(race) } }
    }
}

private enum class Screen { Roles, CameraPair, Calibration, ControllerPair, Race, History, Saved, Evidence }

@Composable
private fun TrackVelio(race: RaceDemo) {
    var screen by rememberSaveable { mutableStateOf(Screen.Roles) }
    var savedSequence by rememberSaveable { mutableStateOf<Int?>(null) }
    var selectedRunner by rememberSaveable { mutableStateOf<String?>(null) }
    var cameraConnected by rememberSaveable { mutableStateOf(false) }
    var controllerConnected by rememberSaveable { mutableStateOf(false) }
    var line by rememberSaveable { mutableFloatStateOf(.5f) }
    var cameraReady by rememberSaveable { mutableStateOf(false) }
    var recording by rememberSaveable { mutableStateOf(false) }
    var elapsed by remember { mutableLongStateOf(0L) }
    val start = race.startedAt
    val active = start != null

    LaunchedEffect(start) {
        elapsed = 0
        if (start != null) while (true) {
            elapsed = SystemClock.elapsedRealtime() - start
            delay(60)
        }
    }

    fun back() {
        screen = when (screen) {
            Screen.Roles -> Screen.Roles
            Screen.CameraPair, Screen.ControllerPair -> Screen.Roles
            Screen.Calibration -> Screen.CameraPair
            Screen.Race -> if (active) Screen.Race else Screen.Roles
            Screen.History -> Screen.Race
            Screen.Saved -> Screen.History
            Screen.Evidence -> if (savedSequence == null) Screen.Race else Screen.Saved
        }
    }

    BackHandler(enabled = screen != Screen.Roles) { back() }
    Surface(color = Paper, modifier = Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxSize().safeDrawingPadding(), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 620.dp).fillMaxWidth().fillMaxHeight()) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp).heightIn(min = 58.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (screen != Screen.Roles && (screen != Screen.Race || !active)) TextButton(onClick = ::back) { Text("Back") }
                    Column(Modifier.weight(1f)) {
                        Wordmark()
                        if (screen == Screen.Race) Text("Camera connected", color = Muted, fontSize = 12.sp)
                    }
                    if (screen == Screen.Race) TextButton(onClick = { screen = Screen.History }) { Text("History") }
                }
                HorizontalDivider(color = Line)
                key(screen) {
                    Column(Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState())
                        .padding(horizontal = 22.dp, vertical = 22.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        when (screen) {
                            Screen.Roles -> RoleSelection(
                                onCamera = { screen = if (cameraConnected) Screen.Calibration else Screen.CameraPair },
                                onController = { screen = if (controllerConnected) Screen.Race else Screen.ControllerPair },
                            )
                            Screen.CameraPair -> CameraPairing(cameraConnected) { cameraConnected = true; screen = Screen.Calibration }
                            Screen.Calibration -> CameraCalibration(line, cameraReady, recording,
                                onLine = { line = it; cameraReady = false }, onConfirm = { cameraReady = true },
                                onRecording = { recording = !recording },
                            )
                            Screen.ControllerPair -> ControllerPairing { controllerConnected = true; screen = Screen.Race }
                            Screen.Race -> RaceScreen(race, elapsed, onRunner = { id ->
                                savedSequence = null; selectedRunner = id; screen = Screen.Evidence
                            })
                            Screen.History -> RaceHistory(race.history) { number -> savedSequence = number; screen = Screen.Saved }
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
}

@Composable
internal fun Wordmark(modifier: Modifier = Modifier) {
    Text("TRACKVELIO.", modifier, fontFamily = BrandFont, fontWeight = FontWeight.ExtraBold,
        fontStyle = FontStyle.Italic, fontSize = 27.sp, maxLines = 1)
}

@Composable
internal fun Heading(text: String) {
    Text(text, fontFamily = BrandFont, fontWeight = FontWeight.ExtraBold, fontStyle = FontStyle.Italic,
        fontSize = 38.sp, lineHeight = 38.sp, color = Ink)
}

@Composable
internal fun Eyebrow(text: String) {
    Text(text, color = Muted, fontSize = 13.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
}

@Composable
internal fun Action(text: String, onClick: () -> Unit, modifier: Modifier = Modifier.fillMaxWidth(), enabled: Boolean = true, primary: Boolean = true) {
    if (primary) Button(onClick = onClick, enabled = enabled, modifier = modifier.heightIn(min = 48.dp), shape = Square) {
        Text(text, fontWeight = FontWeight.Bold)
    } else OutlinedButton(onClick = onClick, enabled = enabled, modifier = modifier.heightIn(min = 48.dp), shape = Square,
        border = BorderStroke(1.dp, if (enabled) Ink else Line)) {
        Text(text, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun RoleSelection(onCamera: () -> Unit, onController: () -> Unit) {
    Image(painterResource(R.drawable.track), "Parallel lanes on an empty athletics track",
        Modifier.fillMaxWidth().height(220.dp).background(Line), contentScale = ContentScale.Crop)
    Heading("Beyond the finish line.")
    Action("Camera", onCamera)
    Text("Capture and analyze the race.", color = Muted)
    Action("Race Controller", onController, primary = false)
    Text("Manage races and view results.", color = Muted)
}
