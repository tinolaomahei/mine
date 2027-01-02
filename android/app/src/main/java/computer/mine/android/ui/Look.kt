package computer.mine.android.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import computer.mine.android.R
import computer.mine.android.page.num
import computer.mine.android.page.obj
import computer.mine.android.page.str

/** mine's colours by what they're for, the names pages use (COLORS in desktop/src/shared/mobile.ts). */
@Immutable
class Palette(private val by: Map<String, Color>) {
    operator fun get(name: String): Color = by[name] ?: Color.Magenta
    fun named(name: String?): Color? = when {
        name == null -> null
        name.startsWith("#") -> hex(name)
        else -> by[name]
    }

    val page = get("page")
    val surface = get("surface")
    val subtle = get("subtle")
    val border = get("border")
    val ink = get("ink")
    val muted = get("muted")
    val faint = get("faint")
    val danger = get("danger")
    val accentStrong = get("accent-strong")
}

private fun hex(s: String): Color? = s.removePrefix("#").takeIf { it.length == 6 }?.toLongOrNull(16)?.let { Color(0xFF000000 or it) }

/** mine's theme as the computer sent it, in light and dark. Until then, mine's own. */
@Immutable
class Look(val light: Palette = LIGHT, val dark: Palette = DARK, val radius: Dp = 14.dp, val mode: String = "system") {
    companion object {
        fun from(m: Map<String, Any?>) = Look(
            Palette(LIGHT_COLORS + colors(m["light"])),
            Palette(DARK_COLORS + colors(m["dark"])),
            (num(m["radius"]) ?: 14.0).dp,
            m["mode"].str() ?: "system",
        )

        private fun colors(v: Any?) = v.obj().mapNotNull { (k, x) -> x.str()?.let(::hex)?.let { k to it } }.toMap()
    }
}

private fun palette(vararg c: Pair<String, Long>) = c.associate { (k, v) -> k to Color(0xFF000000 or v) }

private val LIGHT_COLORS = palette(
    "page" to 0xfdfafb, "surface" to 0xffffff, "subtle" to 0xf5ecef, "border" to 0xdfd4da, "ink" to 0x261224, "muted" to 0x52394c, "faint" to 0x735b6a,
    "solid" to 0x321430, "on-solid" to 0xfaeef3, "accent" to 0xff99ca, "on-accent" to 0x210e20, "accent-strong" to 0xb5236e, "accent-wash" to 0xffd8e8,
    "danger" to 0xc13d34, "success" to 0x0e8c41, "on-success" to 0xf7fef8,
)
private val DARK_COLORS = palette(
    "page" to 0x181416, "surface" to 0x201b1e, "subtle" to 0x282226, "border" to 0x3a3337, "ink" to 0xf3ecef, "muted" to 0xc3bbbf, "faint" to 0x9e959a,
    "solid" to 0x3f303c, "on-solid" to 0xf6f0f2, "accent" to 0xff96c7, "on-accent" to 0x1f111a, "accent-strong" to 0xfa86b6, "accent-wash" to 0x351e28,
    "danger" to 0xf47c6e, "success" to 0x43b966, "on-success" to 0x041608,
)
private val LIGHT = Palette(LIGHT_COLORS)
private val DARK = Palette(DARK_COLORS)

@OptIn(ExperimentalTextApi::class)
private val Grotesk = FontFamily(
    listOf(400, 500, 600, 700).map { Font(R.font.familjen_grotesk, FontWeight(it), variationSettings = FontVariation.Settings(FontVariation.weight(it))) },
)

/** The sizes of text a page can ask for. */
object Type {
    private fun of(size: Int, line: Int, weight: Int = 400, track: Double = 0.0) =
        TextStyle(fontFamily = Grotesk, fontSize = size.sp, lineHeight = line.sp, fontWeight = FontWeight(weight), letterSpacing = track.sp)

    val display = of(52, 56, 600, -1.6)
    val title = of(28, 34, 600, -0.7)
    val heading = of(20, 26, 600, -0.3)
    val body = of(17, 24)
    val small = of(14, 20)
    val label = of(13, 18, 500)

    fun named(n: String?) = when (n) {
        "display" -> display
        "title" -> title
        "heading" -> heading
        "small" -> small
        "label" -> label
        else -> body
    }
}

val LocalPalette = staticCompositionLocalOf { LIGHT }
val LocalRadius = staticCompositionLocalOf { 14.dp }
val colors: Palette @Composable get() = LocalPalette.current

@Composable
fun isDark(look: Look) = when (look.mode) {
    "light" -> false
    "dark" -> true
    else -> isSystemInDarkTheme()
}

@Composable
fun MineTheme(look: Look, content: @Composable () -> Unit) {
    val dark = isDark(look)
    val p = if (dark) look.dark else look.light
    val scheme = (if (dark) darkColorScheme() else lightColorScheme()).copy(
        primary = p.accentStrong, onPrimary = p.page, surface = p.page, onSurface = p.ink, background = p.page, onBackground = p.ink,
        outline = p.border, surfaceContainerHighest = p.subtle, error = p.danger, secondaryContainer = p["accent-wash"], onSurfaceVariant = p.muted,
    )
    MaterialTheme(colorScheme = scheme) {
        CompositionLocalProvider(LocalPalette provides p, LocalRadius provides look.radius, content = content)
    }
}
