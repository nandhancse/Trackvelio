package com.trackvelio.app

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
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
import androidx.compose.ui.graphics.asImageBitmap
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
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter

@Composable
internal fun CameraPairing(pairing: PairingState, connected: Boolean, onNewSession: () -> Unit, onConnected: () -> Unit) {
    val context = LocalContext.current
    var feedback by remember { mutableStateOf("") }
    var scan by rememberSaveable { mutableStateOf(false) }
    var demoPending by remember { mutableStateOf(false) }
    val real = PairingApi.configured
    val session = pairing.camera
    val pending = if (real) pairing.working else demoPending
    val code = if (real) session?.connectionCode else DemoCode
    val link = if (real) BuildConfig.CONTROLLER_URL else
        Uri.parse(BuildConfig.CONTROLLER_URL).buildUpon().appendQueryParameter("demo", "1").build().toString()

    if (!real && !BuildConfig.DEBUG) {
        Heading("Connect a controller")
        PairingStatus("Device pairing is unavailable in this build.")
        return
    }
    LaunchedEffect(Unit) {
        if (real && session == null && pairing.error == null) pairing.createCamera()
    }
    LaunchedEffect(session?.status) {
        if (real && session?.status == "paired" && !connected) onConnected()
    }
    LaunchedEffect(demoPending) {
        if (!real && demoPending) {
            delay(650)
            demoPending = false
            onConnected()
        }
    }
    Eyebrow(if (real) "CAMERA MODE" else "CAMERA MODE · SIMULATED SESSION")
    Heading("Connect a controller")
    Text("Open Race Controller on another phone, or open the Admin Panel link in a browser.")
    PairingStatus(if (real) when {
        pending -> "Contacting the pairing service…"
        pairing.error != null -> pairing.error.orEmpty()
        session?.status == "paired" -> "Controller paired"
        session?.status == "expired" -> "This code expired. Create a new code."
        else -> "Waiting for connection"
    } else when {
        pending -> "Connecting… Waiting for simulated controller confirmation."
        connected -> "Controller connected · simulated"
        else -> "Waiting for connection"
    })
    if (code != null) Column(Modifier.fillMaxWidth().background(Color.White, Corners.Panel).padding(Space.Large),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Space.Small)) {
        Eyebrow("CONNECTION CODE")
        Text(code, color = Ink, fontFamily = FontFamily.Monospace, fontSize = 35.sp, letterSpacing = 4.sp,
            fontWeight = FontWeight.Bold)
        if (real) {
            val qr = remember(link, code) {
                val destination = Uri.parse(link).buildUpon().fragment("pair=$code").build().toString()
                val matrix = QRCodeWriter().encode(destination, BarcodeFormat.QR_CODE, 240, 240)
                val pixels = IntArray(240 * 240) { index ->
                    if (matrix[index % 240, index / 240]) android.graphics.Color.BLACK else android.graphics.Color.WHITE
                }
                Bitmap.createBitmap(pixels, 240, 240, Bitmap.Config.ARGB_8888).asImageBitmap()
            }
            Image(qr, "Camera session pairing QR code", Modifier.size(152.dp).clip(Corners.Card))
            Text("Scan the QR code or enter the six digits on Teacher Dashboard.", color = Muted)
        }
        else {
            Image(painterResource(R.drawable.camera_demo_qr), "Demo QR code for the native Race Controller",
                Modifier.size(152.dp).clip(Corners.Card), contentScale = ContentScale.Fit)
            Text("Scan with the native Race Controller app.", color = Muted)
        }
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
    if (real) {
        if (session?.status == "waiting") Action("Check connection", pairing::refreshCamera, enabled = !pending)
        if (session?.status != "waiting" || pairing.error != null) {
            Action("Create new code", { onNewSession(); pairing.createCamera() }, enabled = !pending)
        }
        if (session?.status == "paired") Action("Open live camera", onConnected, primary = false)
    } else {
        Action("Scan browser QR", { scan = true }, primary = false, enabled = !pending)
        Action(if (connected) "Open calibration" else "Simulate controller connection",
            { if (connected) onConnected() else demoPending = true }, enabled = !pending)
        if (scan) SimulateScan("Scan browser QR", "The Camera app scans the QR shown on the web Admin Panel.",
            onCancel = { scan = false }, onConfirm = { scan = false; demoPending = true })
    }
}

@Composable
internal fun ControllerPairing(pairing: PairingState, reconnecting: Boolean, onConnected: () -> Unit) {
    var code by rememberSaveable(stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue()) }
    var demoAttempt by remember { mutableStateOf<Boolean?>(null) }
    var failed by rememberSaveable { mutableStateOf(false) }
    var scan by rememberSaveable { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val real = PairingApi.configured
    val pending = if (real) pairing.working else demoAttempt != null

    if (!real && !BuildConfig.DEBUG) {
        Heading("Connect camera")
        PairingStatus("Device pairing is unavailable in this build.")
        return
    }
    LaunchedEffect(Unit) {
        if (!scan && !pending) {
            withFrameNanos {}
            focus.requestFocus()
            keyboard?.show()
        }
    }
    LaunchedEffect(pairing.controller) {
        if (real && pairing.controller != null) onConnected()
    }
    LaunchedEffect(demoAttempt) {
        val valid = demoAttempt ?: return@LaunchedEffect
        keyboard?.hide()
        delay(650)
        demoAttempt = null
        if (valid) onConnected() else failed = true
    }

    Eyebrow(if (real) "RACE CONTROLLER" else "RACE CONTROLLER · SIMULATED PAIRING")
    Heading("Connect camera")
    Row(horizontalArrangement = Arrangement.spacedBy(Space.Small)) {
        Action("Type Code", { focus.requestFocus(); keyboard?.show() },
            Modifier.weight(1f).semantics { selected = !scan }, enabled = !pending)
        Action("Scan QR Code", { keyboard?.hide(); scan = true },
            Modifier.weight(1f).semantics { selected = scan }, enabled = !pending, primary = false)
    }
    Text("Enter the six-digit code from the Camera app." + if (real) "" else " Demo code $DemoCode.", color = Muted)
    Text("Six-digit connection code", fontWeight = FontWeight.Bold)
    ConnectionCode(code, focus, !pending, if (real) pairing.error != null else failed) { value ->
        val inserted = value.text.substring(code.selection.min.coerceAtMost(value.selection.end), value.selection.end)
            .filter { it in '0'..'9' }
        val digits = value.text.filter { it in '0'..'9' }.take(6)
        code = if (inserted.length == 6) TextFieldValue(inserted, TextRange(6))
        else if (digits == value.text) value
        else TextFieldValue(digits, TextRange(value.text.take(value.selection.end).count { it in '0'..'9' }.coerceAtMost(digits.length)))
        failed = false
        if (real) pairing.clearError()
    }
    Action(if (pending) "Confirming…" else "Connect", {
        if (!pending) {
            keyboard?.hide()
            if (real) pairing.pair(code.text) else demoAttempt = code.text == DemoCode
        }
    }, enabled = !pending && code.text.length == 6)
    PairingStatus(when {
        pending -> if (real) "Checking the session code…" else
            (if (reconnecting) "Reconnecting…" else "Connecting…") + " Waiting for simulated camera confirmation."
        real && pairing.error != null -> pairing.error.orEmpty()
        failed -> "Connection failed. Check the six digits and try again."
        code.text.length in 1..5 -> "Enter all six digits."
        reconnecting -> if (real) "Ask Camera mode for a new code to pair again." else "Disconnected · ready to reconnect"
        else -> "Waiting for connection"
    })
    if (scan) {
        if (real) AlertDialog(onDismissRequest = { scan = false }, shape = Corners.Dialog,
            title = { Text("Scan QR Code") }, text = { Text("QR pairing is coming later. Choose Type Code to connect.") },
            confirmButton = { TextButton(onClick = { scan = false }) { Text("Close") } })
        else SimulateScan("Scan QR Code", "The Race Controller scans the QR displayed on the Camera phone.",
            onCancel = { scan = false }, onConfirm = { scan = false; demoAttempt = true })
    }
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
    realPairing: Boolean,
) {
    Eyebrow(if (realPairing) "CAMERA MODE · CALIBRATION PREVIEW" else "CAMERA MODE · SIMULATED CONNECTION")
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
