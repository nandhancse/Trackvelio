package com.trackvelio.app

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay

@Composable
internal fun CameraPairing(connected: Boolean, onConnected: () -> Unit) {
    val context = LocalContext.current
    var feedback by remember { mutableStateOf("") }
    var scan by rememberSaveable { mutableStateOf(false) }
    var pending by remember { mutableStateOf(false) }
    val link = BuildConfig.CONTROLLER_URL

    if (!BuildConfig.DEBUG) {
        Heading("Connect a controller")
        PairingStatus("Device pairing is unavailable in this build.")
        return
    }
    LaunchedEffect(pending) {
        if (pending) {
            delay(650)
            pending = false
            onConnected()
        }
    }
    Eyebrow("CAMERA MODE · SIMULATED SESSION")
    Heading("Connect a controller")
    Text("Open Race Controller on another phone, or open the Admin Panel link in a browser.")
    PairingStatus(when {
        pending -> "Connecting… Waiting for simulated controller confirmation."
        connected -> "Controller connected · simulated"
        else -> "Waiting for connection"
    })
    Column(Modifier.fillMaxWidth().background(Color.White, Corners.Panel).padding(Space.Large),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Space.Small)) {
        Eyebrow("CONNECTION CODE")
        Text(DemoCode, color = Ink, fontFamily = FontFamily.Monospace, fontSize = 35.sp, letterSpacing = 4.sp,
            fontWeight = FontWeight.Bold)
        Image(painterResource(R.drawable.camera_demo_qr), "Demo QR code for the native Race Controller",
            Modifier.size(152.dp).clip(Corners.Card), contentScale = ContentScale.Fit)
        Text("Scan with the native Race Controller app.", color = Muted)
    }
    Text("Web controller link", fontWeight = FontWeight.Bold)
    Text(link, color = Muted)
    Row(horizontalArrangement = Arrangement.spacedBy(Space.Small)) {
        Action("Copy Link", {
            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            clipboard.setPrimaryClip(ClipData.newPlainText("TrackVelio controller", link))
            feedback = "Web controller link copied."
        }, Modifier.weight(1f), primary = false)
        Action("Share Link", {
            val share = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link)
            context.startActivity(Intent.createChooser(share, "Share TrackVelio link"))
        }, Modifier.weight(1f), primary = false)
    }
    if (feedback.isNotEmpty()) PairingStatus(feedback)
    Action("Scan browser QR", { scan = true }, primary = false, enabled = !pending)
    Action(if (connected) "Open calibration" else "Simulate controller connection",
        { if (connected) onConnected() else pending = true }, enabled = !pending)
    if (scan) SimulateScan("Scan browser QR", "The Camera app scans the QR shown on the web Admin Panel.",
        onCancel = { scan = false }, onConfirm = { scan = false; pending = true })
}

@Composable
internal fun ControllerPairing(reconnecting: Boolean, onConnected: () -> Unit) {
    var code by rememberSaveable(stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue()) }
    var pending by remember { mutableStateOf<Boolean?>(null) }
    var failed by rememberSaveable { mutableStateOf(false) }
    var scan by rememberSaveable { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current

    if (!BuildConfig.DEBUG) {
        Heading("Connect camera")
        PairingStatus("Device pairing is unavailable in this build.")
        return
    }
    LaunchedEffect(Unit) {
        if (!scan) {
            withFrameNanos {}
            focus.requestFocus()
            keyboard?.show()
        }
    }
    LaunchedEffect(pending) {
        val valid = pending ?: return@LaunchedEffect
        keyboard?.hide()
        delay(650)
        pending = null
        if (valid) onConnected() else failed = true
    }

    Eyebrow("RACE CONTROLLER · SIMULATED PAIRING")
    Heading("Connect camera")
    Row(horizontalArrangement = Arrangement.spacedBy(Space.Small)) {
        Action("Type Code", { focus.requestFocus(); keyboard?.show() },
            Modifier.weight(1f).semantics { selected = !scan }, enabled = pending == null)
        Action("Scan QR Code", { keyboard?.hide(); scan = true },
            Modifier.weight(1f).semantics { selected = scan }, enabled = pending == null, primary = false)
    }
    Text("Enter the six-digit code from the Camera app. Demo code $DemoCode.", color = Muted)
    Text("Six-digit connection code", fontWeight = FontWeight.Bold)
    ConnectionCode(code, focus, pending == null, failed) { value ->
        val inserted = value.text.substring(code.selection.min.coerceAtMost(value.selection.end), value.selection.end)
            .filter { it in '0'..'9' }
        val digits = value.text.filter { it in '0'..'9' }.take(6)
        code = if (inserted.length == 6) TextFieldValue(inserted, TextRange(6))
        else if (digits == value.text) value
        else TextFieldValue(digits, TextRange(value.text.take(value.selection.end).count { it in '0'..'9' }.coerceAtMost(digits.length)))
        failed = false
    }
    Action(if (pending == null) "Connect" else "Confirming…", {
        if (pending == null) pending = code.text == DemoCode
    }, enabled = pending == null && code.text.length == 6)
    PairingStatus(when {
        pending != null -> (if (reconnecting) "Reconnecting…" else "Connecting…") + " Waiting for simulated camera confirmation."
        failed -> "Connection failed. Check the six digits and try again."
        code.text.length in 1..5 -> "Enter all six digits."
        reconnecting -> "Disconnected · ready to reconnect"
        else -> "Waiting for connection"
    })
    if (scan) SimulateScan("Scan QR Code", "The Race Controller scans the QR displayed on the Camera phone.",
        onCancel = { scan = false }, onConfirm = { scan = false; pending = true })
}

@Composable
private fun ConnectionCode(value: TextFieldValue, focus: FocusRequester, enabled: Boolean, failed: Boolean,
    onChange: (TextFieldValue) -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    BasicTextField(value, onChange, modifier = Modifier.fillMaxWidth().focusRequester(focus)
        .onFocusChanged { focused = it.isFocused }.semantics { contentDescription = "Six-digit connection code" },
        enabled = enabled, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        decorationBox = { field ->
            Box {
                Row(Modifier.clearAndSetSemantics {}, horizontalArrangement = Arrangement.spacedBy(Space.Small)) {
                    repeat(6) { index ->
                        val selected = focused && index == value.selection.end.coerceAtMost(5)
                        Box(Modifier.weight(1f).height(56.dp).background(Color.White, Corners.Control)
                            .border(if (selected || failed) 2.dp else 1.dp, if (selected || failed) Ink else Muted, Corners.Control),
                            contentAlignment = Alignment.Center) {
                            Text(value.text.getOrNull(index)?.toString().orEmpty(), fontFamily = FontFamily.Monospace,
                                fontSize = 24.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
                Box(Modifier.matchParentSize().alpha(0f), contentAlignment = Alignment.CenterStart) { field() }
            }
        },
    )
}

@Composable
private fun SimulateScan(title: String, directions: String, onCancel: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(onDismissRequest = onCancel, title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(Space.Medium)) {
                Box(Modifier.fillMaxWidth().height(112.dp).background(Ink, Corners.Panel), contentAlignment = Alignment.Center) {
                    Box(Modifier.size(72.dp).border(2.dp, Color.White, Corners.Control))
                }
                Text(directions)
                Text("Scanner preview · simulated", color = Muted)
            }
        },
        confirmButton = { TextButton(onClick = onConfirm, modifier = Modifier.heightIn(min = Target)) { Text("Simulate scan") } },
        dismissButton = { TextButton(onClick = onCancel, modifier = Modifier.heightIn(min = Target)) { Text("Cancel") } },
        containerColor = Color.White, shape = Corners.Dialog)
}

@Composable
internal fun CameraCalibration(
    line: Float, ready: Boolean, recording: Boolean, onLine: (Float) -> Unit, onConfirm: () -> Unit, onRecording: () -> Unit,
) {
    Eyebrow("CAMERA MODE · SIMULATED CONNECTION")
    Heading(if (recording) "Monitoring race" else if (ready) "Camera standby" else "Calibrate finish line")
    Text(if (recording) "Keep the camera fixed until the race ends." else if (ready) "Finish line set. Waiting for the next race."
        else "Secure the phone on an elevated stand. Keep the finish line and all lanes visible.")
    Box(Modifier.fillMaxWidth().aspectRatio(1.55f).clip(Corners.Panel).background(Ink)) {
        Image(painterResource(R.drawable.track), "Simulated finish area", Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        Canvas(Modifier.fillMaxSize()) {
            val x = line * size.width
            drawLine(Ink, Offset(x, 0f), Offset(x, size.height), 7.dp.toPx())
            drawLine(Color.White, Offset(x, 0f), Offset(x, size.height), 3.dp.toPx())
        }
        Text("Simulated camera preview", Modifier.align(Alignment.BottomStart).padding(Space.Small)
            .background(Ink, Corners.Small).padding(Space.Small),
            color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
    }
    if (!recording) {
        Text("Adjust virtual finish line", fontWeight = FontWeight.Bold)
        Slider(value = line, onValueChange = onLine, valueRange = 0.1f..0.9f,
            modifier = Modifier.semantics { contentDescription = "Virtual finish line position" })
        Action("Suggest finish line", { onLine(.54f) }, primary = false)
        if (!ready) Action("Confirm calibration", onConfirm)
    }
    if (ready) Action(if (recording) "Simulate End Race" else "Simulate Start Race", onRecording)
    PairingStatus(if (recording) "Simulated capture active" else if (ready) "Camera ready · standby" else "Waiting for calibration")
}
