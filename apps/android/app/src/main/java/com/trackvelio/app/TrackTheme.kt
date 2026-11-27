package com.trackvelio.app

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

internal val Paper = Color(0xFFF7F7F5)
internal val Ink = Color(0xFF171717)
internal val Muted = Color(0xFF595959)
internal val Line = Color(0xFFDEDED9)
internal val Wash = Color(0xFFEAEAE7)
internal val Target = 48.dp
internal const val MotionMillis = 180

internal object Corners {
    val Small = RoundedCornerShape(8.dp)
    val Control = RoundedCornerShape(12.dp)
    val Card = RoundedCornerShape(16.dp)
    val Panel = RoundedCornerShape(20.dp)
    val Dialog = RoundedCornerShape(24.dp)
}

internal object Space {
    val ExtraSmall = 4.dp
    val Small = 8.dp
    val Medium = 12.dp
    val Large = 16.dp
    val ExtraLarge = 24.dp
    val Section = 32.dp
}

internal val TrackShapes = Shapes(
    extraSmall = Corners.Small, small = Corners.Control, medium = Corners.Card,
    large = Corners.Panel, extraLarge = Corners.Dialog,
)

internal val TrackPalette = lightColorScheme(
    primary = Ink, onPrimary = Color.White, primaryContainer = Ink, onPrimaryContainer = Color.White,
    background = Paper, onBackground = Ink, surface = Color.White, onSurface = Ink,
    surfaceVariant = Paper, onSurfaceVariant = Muted, outline = Muted, outlineVariant = Line,
    secondary = Ink, secondaryContainer = Wash, onSecondaryContainer = Ink,
    error = Ink, onError = Color.White, errorContainer = Wash, onErrorContainer = Ink,
)

@Composable
internal fun Action(text: String, onClick: () -> Unit, modifier: Modifier = Modifier.fillMaxWidth(), enabled: Boolean = true, primary: Boolean = true, inverted: Boolean = false) {
    val target = modifier.heightIn(min = Target)
    val padding = PaddingValues(horizontal = Space.Medium, vertical = Space.Small)
    if (primary) Button(onClick = onClick, enabled = enabled, modifier = target, shape = Corners.Control,
        contentPadding = padding, colors = if (inverted) ButtonDefaults.buttonColors(
            containerColor = Color.White, contentColor = Ink,
            disabledContainerColor = Color(0xFF353535), disabledContentColor = Color(0xFFD1D1D1),
        ) else ButtonDefaults.buttonColors(),
    ) {
        Text(text, fontWeight = FontWeight.Bold)
    } else OutlinedButton(onClick = onClick, enabled = enabled, modifier = target, shape = Corners.Control,
        contentPadding = padding, border = BorderStroke(1.dp, if (enabled) Muted else Line),
    ) {
        Text(text, fontWeight = FontWeight.Bold)
    }
}

@Composable
internal fun PairingStatus(label: String, modifier: Modifier = Modifier.fillMaxWidth()) {
    Row(modifier.background(Wash, Corners.Small).semantics { liveRegion = LiveRegionMode.Polite }
        .padding(Space.Medium), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Space.Small)) {
        Box(Modifier.size(8.dp).background(Ink, Corners.Small))
        Text(label, color = Ink, fontWeight = FontWeight.SemiBold)
    }
}
