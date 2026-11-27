package com.trackvelio.app

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay

@Composable
internal fun CameraPairing(connected: Boolean, onConnected: () -> Unit) {
    val context = LocalContext.current
    var feedback by remember { mutableStateOf("") }
    var scan by rememberSaveable { mutableStateOf(false) }
    val link = BuildConfig.CONTROLLER_URL

    Eyebrow("CAMERA MODE · SIMULATED SESSION")
    Heading("Connect a controller")
    Text("Open Race Controller on another phone, or open the Admin Panel link in a browser.")
    PairingStatus(if (connected) "Controller connected · simulated" else "Waiting for a controller")
    Column(Modifier.fillMaxWidth().background(Color.White).padding(18.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Eyebrow("CONNECTION CODE")
        Text(DemoCode, color = Ink, fontFamily = FontFamily.Monospace, fontSize = 35.sp, letterSpacing = 4.sp,
            fontWeight = FontWeight.Bold)
        Image(painterResource(R.drawable.camera_demo_qr), "Demo QR code for the native Race Controller",
            Modifier.size(150.dp), contentScale = ContentScale.Fit)
        Text("Scan with the native Race Controller app.", color = Muted)
    }
    Text("Web controller link", fontWeight = FontWeight.Bold)
    Text(link, color = Muted)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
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
    Action("Scan browser QR", { scan = true }, primary = false)
    Action(if (connected) "Open calibration" else "Simulate controller connection", onConnected)
    if (scan) SimulateScan("Scan browser QR", "The Camera app scans the QR shown on the web Admin Panel.",
        onCancel = { scan = false }, onConfirm = { scan = false; onConnected() })
}

@Composable
internal fun ControllerPairing(onConnected: () -> Unit) {
    var code by rememberSaveable { mutableStateOf("") }
    var pending by remember { mutableStateOf<Boolean?>(null) }
    var failed by rememberSaveable { mutableStateOf(false) }
    var scan by rememberSaveable { mutableStateOf(false) }

    LaunchedEffect(pending) {
        val valid = pending ?: return@LaunchedEffect
        delay(500)
        pending = null
        if (valid) onConnected() else failed = true
    }

    Eyebrow("RACE CONTROLLER · SIMULATED PAIRING")
    Heading("Connect camera")
    Text("Enter the six-digit code from the Camera app. The demo code is $DemoCode.")
    OutlinedTextField(code, { code = it.filter(Char::isDigit).take(6); failed = false }, Modifier.fillMaxWidth(),
        singleLine = true, label = { Text("Six-digit connection code") }, enabled = pending == null,
        isError = failed, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), shape = Square)
    Action("Connect", { pending = code == DemoCode }, enabled = pending == null && code.length == 6)
    Action("Scan QR Code", { scan = true }, enabled = pending == null, primary = false)
    PairingStatus(when {
        pending != null -> "Waiting for simulated camera confirmation…"
        failed -> "Code not recognized. Check the six digits and try again."
        else -> "Waiting to connect"
    })
    if (scan) SimulateScan("Scan QR Code", "The Race Controller scans the QR displayed on the Camera phone.",
        onCancel = { scan = false }, onConfirm = { scan = false; pending = true })
}

@Composable
private fun SimulateScan(title: String, directions: String, onCancel: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(onDismissRequest = onCancel, title = { Text(title) },
        text = { Text("$directions\n\nSimulate a successful scan in this preview.") },
        confirmButton = { TextButton(onClick = onConfirm) { Text("Simulate scan") } },
        dismissButton = { TextButton(onClick = onCancel) { Text("Cancel") } },
        containerColor = Color.White, shape = Square)
}

@Composable
internal fun PairingStatus(label: String) {
    Text(label, Modifier.fillMaxWidth().background(Color(0xFFEAEAE7)).padding(12.dp),
        color = Ink, fontWeight = FontWeight.SemiBold)
}

@Composable
internal fun CameraCalibration(
    line: Float, ready: Boolean, recording: Boolean, onLine: (Float) -> Unit, onConfirm: () -> Unit, onRecording: () -> Unit,
) {
    Eyebrow("CAMERA MODE · CONNECTED")
    Heading("Calibrate finish line")
    Text("Secure the phone on an elevated stand. Keep the finish line and all lanes visible as runners approach.")
    Box(Modifier.fillMaxWidth().aspectRatio(1.55f).background(Ink)) {
        Image(painterResource(R.drawable.track), "Simulated finish area", Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        Canvas(Modifier.fillMaxSize()) {
            val x = line * size.width
            drawLine(Ink, Offset(x, 0f), Offset(x, size.height), 7.dp.toPx())
            drawLine(Color.White, Offset(x, 0f), Offset(x, size.height), 3.dp.toPx())
        }
        Text("SIMULATED CAMERA PREVIEW", Modifier.align(Alignment.BottomStart).background(Ink).padding(8.dp),
            color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
    }
    Text("Adjust virtual finish line", fontWeight = FontWeight.Bold)
    Slider(value = line, onValueChange = onLine, enabled = !recording, valueRange = 0.1f..0.9f)
    Action("Suggest finish line", { onLine(.54f) }, enabled = !recording, primary = false)
    Action(if (ready) "Calibration confirmed" else "Confirm calibration", onConfirm, enabled = !ready && !recording)
    PairingStatus(if (ready) "AI readiness · Ready (simulated)" else "AI readiness · Waiting for calibration")
    PairingStatus(if (recording) "Recording · Simulated capture active" else "Recording · Standby")
    if (ready) Action(if (recording) "Simulate End Race" else "Simulate Start Race", onRecording, primary = false)
}
