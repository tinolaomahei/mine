package computer.mine.android.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.material3.Icon
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
fun Words(text: String, style: TextStyle, color: Color, modifier: Modifier = Modifier, lines: Int = Int.MAX_VALUE) =
    BasicText(text, modifier, style.copy(color = color), maxLines = lines, overflow = TextOverflow.Ellipsis)

/** As wide as it's tall, and only as big as what's inside (or the room it's told to fill). */
private fun Modifier.square() = layout { inside, c ->
    val side = maxOf(inside.maxIntrinsicWidth(Constraints.Infinity), inside.maxIntrinsicHeight(Constraints.Infinity), c.minWidth).coerceAtMost(minOf(c.maxWidth, c.maxHeight))
    val placed = inside.measure(Constraints.fixed(side, side))
    layout(side, side) { placed.place(0, 0) }
}

/** The one button, in all its looks: pages and the app's own screens both use it. */
@Composable
fun MineButton(
    text: String,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    look: String = "solid",
    size: String = "normal",
    shape: String = "pill",
    enabled: Boolean = true,
    color: Color? = null,
    onHold: (() -> Unit)? = null,
    onTap: () -> Unit,
) {
    val c = colors
    val touch = remember { MutableInteractionSource() }
    val pressed by touch.collectIsPressedAsState()
    // gives a little under the thumb; only the layer moves, so nothing is laid out again
    val scale by animateFloatAsState(if (pressed) 0.96f else 1f, spring(dampingRatio = 0.6f, stiffness = 900f), label = "press")
    val fill = when (look) {
        "accent" -> c["accent"]
        "outline", "quiet" -> Color.Transparent
        "danger" -> c.danger
        else -> c["solid"]
    }
    val ink = color ?: when (look) {
        "accent" -> c["on-accent"]
        "outline", "quiet" -> c.ink
        "danger" -> c.page
        else -> c["on-solid"]
    }
    val stacked = shape != "pill"
    val outline = when (shape) {
        "circle" -> CircleShape
        "tile" -> RoundedCornerShape(LocalRadius.current + 4.dp)
        else -> CircleShape
    }
    val (least, glyph, letters) = when (size) {
        "small" -> Triple(if (stacked) 64.dp else 40.dp, 18.dp, 15.sp)
        "large" -> Triple(if (stacked) 120.dp else 60.dp, 26.dp, 19.sp)
        "huge" -> Triple(if (stacked) 184.dp else 76.dp, if (stacked) 52.dp else 30.dp, 22.sp)
        else -> Triple(if (stacked) 88.dp else 52.dp, 22.dp, 17.sp)
    }
    Box(
        modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
                alpha = if (enabled) 1f else 0.45f
            }
            .defaultMinSize(minWidth = least, minHeight = least)
            .then(if (shape == "circle") Modifier.square() else Modifier)
            .clip(outline)
            .background(fill)
            .then(if (look == "outline") Modifier.border(BorderStroke(1.5.dp, c.border), outline) else Modifier)
            .combinedClickable(touch, ripple(), enabled, role = Role.Button, onLongClick = onHold, onClick = onTap)
            .padding(horizontal = if (stacked) 12.dp else if (size == "small") 16.dp else 24.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        val inside: @Composable () -> Unit = {
            if (icon != null) Icon(icon, null, Modifier.size(glyph), tint = ink)
            if (text.isNotEmpty()) Words(text, Type.body.copy(fontSize = letters, fontWeight = FontWeight(600), textAlign = TextAlign.Center), ink, lines = 2)
        }
        if (stacked) Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(if (size == "huge") 10.dp else 6.dp)) { inside() }
        else Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) { inside() }
    }
}

@Composable
fun IconTap(icon: ImageVector, label: String, modifier: Modifier = Modifier, color: Color = colors.ink, onTap: () -> Unit) = Box(
    modifier
        .size(48.dp)
        .clip(CircleShape)
        .combinedClickable(onClick = onTap, role = Role.Button)
        .semantics { contentDescription = label },
    contentAlignment = Alignment.Center,
) { Icon(icon, null, Modifier.size(22.dp), tint = color) }
