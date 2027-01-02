package computer.mine.android.page

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.displayCutoutPadding
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import computer.mine.android.Mine
import computer.mine.android.ui.Icons
import computer.mine.android.ui.LocalRadius
import computer.mine.android.ui.MineButton
import computer.mine.android.ui.Type
import computer.mine.android.ui.Words
import computer.mine.android.ui.colors
import kotlin.math.roundToInt

// Draws a page's nodes with native controls. Every value is read where it's
// drawn, so a change redraws that one thing and not the page around it. A page
// that scrolls is a lazy list of its body's children, and a list on it is lazy
// too, so a thousand rows cost no more than the dozen in view.

val LocalMine = staticCompositionLocalOf<Mine> { error("no mine") }

private val EDGE = 20.dp
private val GAP = 12.0
/** A list inside something else can't be lazy, so it stops somewhere. */
private const val NESTED = 100

private fun Node.gap() = (number("gap") ?: GAP).dp

@Composable
fun PageView(run: PageRun, insets: PaddingValues) {
    val mine = LocalMine.current
    val page = run.page
    val scope = remember(run) { Scope(run, mine.reading) }
    val body = page.body
    val pad = if (page.full) PaddingValues() else PaddingValues(EDGE, insets.calculateTopPadding() + 8.dp, EDGE, insets.calculateBottomPadding() + 24.dp)
    // a body that's more than a plain column (a fill, a tap) is drawn whole
    val plain = body.type == "column" && listOf("fill", "tap", "width", "height", "round", "if", "pad").none(body::has)
    // a page with the whole screen paints all of it, and keeps its parts clear of the camera
    val whole = if (page.full) Modifier.background(paint(body, "fill", scope) ?: colors.page).displayCutoutPadding() else Modifier
    when {
        !page.scroll -> Box(Modifier.fillMaxSize().then(whole).padding(pad), if (page.center) Alignment.Center else Alignment.TopStart) {
            Draw(body, scope, if (body.has("width") || body.has("height") || page.center) Modifier else Modifier.fillMaxSize(), page.center)
        }
        else -> LazyColumn(
            Modifier.fillMaxSize().then(whole),
            contentPadding = pad,
            verticalArrangement = if (page.center) Arrangement.Center else Arrangement.Top,
        ) {
            if (plain) rows(body, scope, body.word("align") ?: if (page.center) "center" else "start")
            else item { Line(body, scope, 0.dp, if (page.center) "center" else "start") }
        }
    }
}

private fun LazyListScope.rows(column: Node, scope: Scope, align: String) {
    var first = true
    fun space(d: Dp): Dp = if (first) 0.dp.also { first = false } else d
    column.children.forEachIndexed { at, n ->
        if (!n.shows(scope)) return@forEachIndexed
        if (n.type == "list" && !n.yes("across") && MOTION.none(n::has) && !n.has("height") && !n.has("pad")) {
            val docs = n.entries(scope)
            val item = n.item
            if (docs.isEmpty() || item == null) {
                if (n.has("empty")) space(column.gap()).let { g -> item("$at.empty") { Box(Modifier.padding(top = g)) { Empty(n, scope) } } }
            } else {
                val before = space(column.gap())
                val between = n.gap()
                items(
                    docs.size,
                    key = { i -> "$at." + (docs[i].obj()["id"] ?: "#$i") },
                    contentType = { item.type },
                ) { i -> Line(item, scope.copy(item = docs[i], index = i), if (i == 0) before else between, align, Modifier.animateItem()) }
            }
        } else space(column.gap()).let { g -> item(at, n.type) { Line(n, scope, g, align) } }
    }
}

@Composable
private fun Line(n: Node, scope: Scope, above: Dp, align: String, modifier: Modifier = Modifier) =
    Box(modifier.fillMaxWidth().padding(top = above), contentAlignment = when (align) {
        "center" -> Alignment.Center
        "end" -> Alignment.CenterEnd
        else -> Alignment.CenterStart
    }) { Draw(n, scope, if (align == "stretch") Modifier.fillMaxWidth() else Modifier, align == "center") }

/** What a list shows, in order: its documents, narrowed, sorted and cut as it asks. */
private fun Node.entries(s: Scope): List<Any?> {
    val from = props["from"]
    var out = when {
        from is String && !from.contains("{{") -> s.data.look(from)
        else -> fill(from, s).let { if (it is Number) List(it.toInt().coerceIn(0, NESTED)) { i -> i.toDouble() } else it }
    }.arr()
    (props["where"] as? Map<*, *>)?.let { w ->
        val want = w.entries.map { it.key.toString() to toJson(fill(it.value, s)) }
        out = out.filter { d -> want.all { (k, v) -> toJson(d.obj()[k]) == v } }
    }
    text("sort", s).takeIf { it.isNotEmpty() }?.let { f ->
        val by = Comparator<Any?> { a, b ->
            val x = a.obj()[f]
            val y = b.obj()[f]
            val n = num(x)
            val m = num(y)
            when {
                x == null || y == null -> (x == null).compareTo(y == null)
                n != null && m != null -> n.compareTo(m)
                else -> toText(x).compareTo(toText(y), ignoreCase = true)
            }
        }
        out = out.sortedWith(by)
    }
    if (flag("desc", s)) out = out.reversed()
    number("limit")?.let { out = out.take(it.toInt().coerceAtLeast(0)) }
    return out
}

@Composable
private fun Empty(n: Node, s: Scope) = Words(n.text("empty", s), Type.body, colors.faint)

@Composable
private fun paint(n: Node, k: String, s: Scope): Color? = if (n.has(k)) colors.named(n.text(k, s)) else null

private fun Modifier.sized(n: Node): Modifier {
    var m = this
    n.props["width"]?.let { m = if (it == "fill") m.fillMaxWidth() else m.width((num(it) ?: 0.0).dp) }
    n.props["height"]?.let { m = if (it == "fill") m.fillMaxHeight() else m.height((num(it) ?: 0.0).dp) }
    return m
}

private val MOTION = listOf("scale", "scaleX", "scaleY", "moveX", "moveY", "turn", "opacity")

/** How a part is drawn, never how it's laid out. Read while drawing, so following the clock composes nothing again. */
private fun Modifier.moved(n: Node, s: Scope): Modifier = if (MOTION.none(n::has)) this else graphicsLayer {
    fun at(k: String, or: Float) = if (n.has(k)) num(n.value(k, s))?.toFloat() ?: or else or
    val all = at("scale", 1f)
    scaleX = all * at("scaleX", 1f)
    scaleY = all * at("scaleY", 1f)
    translationX = at("moveX", 0f).dp.toPx()
    translationY = at("moveY", 0f).dp.toPx()
    rotationZ = at("turn", 0f)
    alpha = at("opacity", 1f).coerceIn(0f, 1f)
}

/** Answers as the finger lands, not when it lifts: lit at once, and fading back after. */
@Composable
private fun Modifier.pressable(n: Node, s: Scope, fill: Color?, shape: Shape): Modifier {
    val mine = LocalMine.current
    val node by rememberUpdatedState(n)
    val scope by rememberUpdatedState(s)
    var down by remember { mutableStateOf(false) }
    val rest = fill ?: Color.Transparent
    val shown = animateColorAsState(if (down) paint(n, "lit", s) ?: rest else rest, if (down) snap() else tween(180), label = "lit")
    val give = animateFloatAsState(if (down) 0.97f else 1f, spring(dampingRatio = 0.6f, stiffness = 1_500f), label = "press")
    return graphicsLayer {
        scaleX = give.value
        scaleY = give.value
    }.clip(shape).drawBehind { drawRect(shown.value) }.pointerInput(Unit) {
        awaitEachGesture {
            awaitFirstDown()
            down = true
            try {
                mine.act(node.actions("press"), scope)
                if (waitForUpOrCancellation() != null) mine.act(node.actions("tap"), scope)
            } finally {
                down = false
            }
        }
    }.semantics(mergeDescendants = true) {
        role = Role.Button
        onClick {
            mine.act(node.actions("press"), scope)
            mine.act(node.actions("tap"), scope)
            true
        }
    }
}

@Composable
fun Draw(n: Node, s: Scope, modifier: Modifier = Modifier, center: Boolean = false) {
    if (!n.shows(s)) return
    val mine = LocalMine.current
    val c = colors
    var m = modifier.sized(n).moved(n, s)
    val box = n.type == "column" || n.type == "row" || n.type == "card"
    if (box) {
        val card = n.type == "card"
        val fill = paint(n, "fill", s) ?: if (card) c.surface else null
        val shape = RoundedCornerShape(n.number("round")?.dp ?: if (card) LocalRadius.current else 0.dp)
        val touch = n.has("press") || n.has("lit")
        if (touch) m = m.pressable(n, s, fill, shape)
        else {
            if (fill != null || n.has("tap")) m = m.clip(shape)
            if (fill != null) m = m.background(fill)
        }
        if (card) m = m.fillMaxWidth().border(1.dp, c.border, shape)
        if (n.has("tap") && !touch) m = m.clickable(role = Role.Button) { mine.act(n.actions("tap"), s) }
        m = m.padding((n.number("pad") ?: if (card) 16.0 else 0.0).dp)
    } else n.number("pad")?.let { m = m.padding(it.dp) }

    when (n.type) {
        "column", "card" -> Column(
            m,
            when (n.word("justify")) {
                "center" -> Arrangement.spacedBy(n.gap(), Alignment.CenterVertically)
                "end" -> Arrangement.spacedBy(n.gap(), Alignment.Bottom)
                "between" -> Arrangement.SpaceBetween
                else -> Arrangement.spacedBy(n.gap())
            },
            when (n.word("align") ?: if (center) "center" else "start") {
                "center" -> Alignment.CenterHorizontally
                "end" -> Alignment.End
                else -> Alignment.Start
            },
        ) { Children(n, s, center) }

        "row" -> {
            val across = when (n.word("justify")) {
                "center" -> Arrangement.spacedBy(n.gap(), Alignment.CenterHorizontally)
                "end" -> Arrangement.spacedBy(n.gap(), Alignment.End)
                "between" -> Arrangement.SpaceBetween
                else -> Arrangement.spacedBy(n.gap())
            }
            // a row that shares space out has to have it
            val wide = n.has("justify") || n.children.any { it.has("grow") }
            if (wide) m = m.fillMaxWidth()
            if (n.yes("wrap")) FlowRow(m, across, Arrangement.spacedBy(n.gap())) { n.children.forEach { Draw(it, s) } }
            else Row(m, across, when (n.word("align")) {
                "start" -> Alignment.Top
                "end" -> Alignment.Bottom
                else -> Alignment.CenterVertically
            }) { Children(n, s) }
        }

        "grid" -> {
            val columns = (n.number("columns") ?: 2.0).toInt().coerceIn(1, 12)
            val shown = n.children.filter { it.shows(s) }
            Column(m.fillMaxWidth(), Arrangement.spacedBy(n.gap())) {
                shown.chunked(columns).forEach { line ->
                    // a grid told how tall to be shares its height out too
                    Row(if (n.has("height") || n.has("grow")) Modifier.weight(1f) else Modifier, Arrangement.spacedBy(n.gap())) {
                        line.forEach { Draw(it, s, Modifier.weight(1f).then(if (n.has("height") || n.has("grow")) Modifier.fillMaxHeight() else Modifier)) }
                        repeat(columns - line.size) { Spacer(Modifier.weight(1f)) }
                    }
                }
            }
        }

        "text" -> {
            val align = n.word("align") ?: if (center) "center" else null
            var style = Type.named(n.word("size"))
            when (n.word("weight")) {
                "normal" -> style = style.copy(fontWeight = FontWeight(400))
                "medium" -> style = style.copy(fontWeight = FontWeight(500))
                "bold" -> style = style.copy(fontWeight = FontWeight(700))
            }
            if (align != null) style = style.copy(textAlign = if (align == "center") TextAlign.Center else if (align == "end") TextAlign.End else TextAlign.Start)
            if (n.flag("strike", s)) style = style.copy(textDecoration = TextDecoration.LineThrough)
            Words(n.text("text", s), style, paint(n, "color", s) ?: if (n.word("size") in listOf("small", "label")) c.muted else c.ink, m, n.number("lines")?.toInt()?.coerceAtLeast(1) ?: Int.MAX_VALUE)
        }

        "button" -> MineButton(
            n.text("text", s),
            m,
            s.run.page.drawing(n.word("icon")),
            n.word("look") ?: "solid",
            n.word("size") ?: "normal",
            n.word("shape") ?: "pill",
            !n.flag("disabled", s),
            paint(n, "color", s),
            if (n.has("hold")) ({ mine.buzz("medium"); mine.act(n.actions("hold"), s) }) else null,
        ) { mine.act(n.actions("tap"), s) }

        "icon" -> s.run.page.drawing(n.word("name"))?.let { Icon(it, null, m.size((n.number("size") ?: 24.0).dp), tint = paint(n, "color", s) ?: c.ink) }
        "image" -> Picture(n, s, m)
        "input" -> Input(n, s, m)
        "toggle" -> Toggle(n, s, m)
        "slider" -> Slide(n, s, m)
        "choice" -> Choice(n, s, m)
        "list" -> if (n.yes("across")) Row(m.fillMaxWidth(), Arrangement.spacedBy(n.gap()), Alignment.CenterVertically) {
            val item = n.item
            if (item != null) n.entries(s).take(NESTED).forEachIndexed { i, d ->
                val share = item.number("grow")?.toFloat() ?: 0f
                key(d.obj()["id"] ?: i) { Draw(item, s.copy(item = d, index = i), if (share > 0) Modifier.weight(share) else Modifier) }
            }
        } else Column(m, Arrangement.spacedBy(n.gap()), if (center) Alignment.CenterHorizontally else Alignment.Start) {
            val docs = n.entries(s)
            val item = n.item
            if (docs.isEmpty() || item == null) {
                if (n.has("empty")) Empty(n, s)
            } else docs.take(NESTED).forEachIndexed { i, d -> key(d.obj()["id"] ?: i) { Draw(item, s.copy(item = d, index = i), center = center) } }
        }

        "progress" -> Column(m.fillMaxWidth(), Arrangement.spacedBy(6.dp)) {
            if (n.has("label")) Words(n.text("label", s), Type.small, c.muted)
            val part = (num(n.value("value", s)) ?: 0.0).toFloat().coerceIn(0f, 1f)
            Box(Modifier.fillMaxWidth().height(8.dp).clip(CircleShape).background(c.subtle)) {
                Box(Modifier.fillMaxWidth(part).fillMaxHeight().clip(CircleShape).background(paint(n, "color", s) ?: c.accentStrong))
            }
        }

        "stat" -> Column(m, horizontalAlignment = if (center) Alignment.CenterHorizontally else Alignment.Start) {
            if (n.has("label")) Words(n.text("label", s), Type.label, c.muted)
            Words(n.text("value", s), Type.display.copy(fontFeatureSettings = "tnum"), paint(n, "color", s) ?: c.ink, lines = 1)
            if (n.has("detail")) Words(n.text("detail", s), Type.small, c.faint)
        }

        "badge" -> Words(
            n.text("text", s),
            Type.label,
            paint(n, "color", s) ?: c.ink,
            m.clip(CircleShape).background(c.subtle).padding(horizontal = 10.dp, vertical = 4.dp),
            1,
        )

        "divider" -> Box(m.fillMaxWidth().height(1.dp).background(paint(n, "color", s) ?: c.border))
        "spacer" -> Spacer(m.size((n.number("size") ?: if (n.has("grow")) 0.0 else 12.0).dp))
        // a newer mine than this app
        else -> Words("Update mine on this phone to see this.", Type.small, c.faint, m)
    }
}

@Composable
private fun ColumnScope.Children(n: Node, s: Scope, center: Boolean) = n.children.forEach {
    var m: Modifier = Modifier
    if (n.word("align") == "stretch") m = m.fillMaxWidth()
    it.number("grow")?.let { g -> if (g > 0) m = m.weight(g.toFloat()) }
    Draw(it, s, m, center)
}

@Composable
private fun RowScope.Children(n: Node, s: Scope) = n.children.forEach {
    var m: Modifier = Modifier
    if (n.word("align") == "stretch") m = m.fillMaxHeight()
    it.number("grow")?.let { g -> if (g > 0) m = m.weight(g.toFloat()) }
    Draw(it, s, m)
}

// --- controls -------------------------------------------------------------------------

/** What a control shows, and what it does with a new value: into state, then its change actions. */
@Immutable
private class Bound(val n: Node, val s: Scope, val mine: Mine) {
    fun now(): Any? = n.word("bind")?.let { s.run.state[it] } ?: n.value("value", s)
    fun set(v: Any?, done: Boolean = true) {
        n.word("bind")?.let { s.run.state[it] = v }
        if (done) mine.act(n.actions("change"), s.copy(value = v))
    }
}

@Composable
private fun Input(n: Node, s: Scope, modifier: Modifier) {
    val mine = LocalMine.current
    val c = colors
    val focus = LocalFocusManager.current
    val bind = n.word("bind") ?: return
    val lines = (n.number("lines") ?: 1.0).toInt().coerceIn(1, 20)
    val kind = n.word("kind")
    val value = toText(s.run.state[bind])
    Column(modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp)) {
        if (n.has("label")) Words(n.text("label", s), Type.label, c.muted)
        BasicTextField(
            value,
            { s.run.state[bind] = it },
            Modifier.fillMaxWidth().semantics { if (!n.has("label")) contentDescription = n.text("placeholder", s) },
            textStyle = Type.body.copy(color = c.ink),
            singleLine = lines == 1,
            minLines = lines,
            cursorBrush = SolidColor(c.accentStrong),
            visualTransformation = if (kind == "password") PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(
                capitalization = if (kind == null || kind == "text") KeyboardCapitalization.Sentences else KeyboardCapitalization.None,
                keyboardType = when (kind) {
                    "number" -> KeyboardType.Decimal
                    "email" -> KeyboardType.Email
                    "url" -> KeyboardType.Uri
                    "password" -> KeyboardType.Password
                    else -> KeyboardType.Text
                },
                imeAction = if (lines == 1) ImeAction.Done else ImeAction.Default,
            ),
            // with something to do, the keyboard stays up for the next one
            keyboardActions = KeyboardActions(onDone = { if (n.has("submit")) mine.act(n.actions("submit"), s) else focus.clearFocus() }),
            decorationBox = { field ->
                Box(
                    Modifier.clip(RoundedCornerShape(LocalRadius.current)).background(c.surface).border(1.dp, c.border, RoundedCornerShape(LocalRadius.current))
                        .defaultMinSize(minHeight = 52.dp).padding(horizontal = 16.dp, vertical = 13.dp),
                    Alignment.CenterStart,
                ) {
                    if (value.isEmpty()) Words(n.text("placeholder", s), Type.body, c.faint, lines = 1)
                    field()
                }
            },
        )
    }
}

@Composable
private fun Toggle(n: Node, s: Scope, modifier: Modifier) {
    val b = Bound(n, s, LocalMine.current)
    val c = colors
    val on = truthy(b.now())
    Row(
        (if (n.has("label")) modifier.fillMaxWidth() else modifier).clickable(role = Role.Switch) { b.set(!on) }.defaultMinSize(minHeight = 48.dp),
        Arrangement.spacedBy(12.dp),
        Alignment.CenterVertically,
    ) {
        if (n.has("label")) Column(Modifier.weight(1f)) {
            Words(n.text("label", s), Type.body, c.ink)
            if (n.has("detail")) Words(n.text("detail", s), Type.small, c.muted)
        }
        Switch(on, null, colors = SwitchDefaults.colors(
            checkedTrackColor = c.accentStrong, checkedThumbColor = c.page, uncheckedTrackColor = c.subtle, uncheckedThumbColor = c.faint, uncheckedBorderColor = c.border,
        ))
    }
}

@Composable
private fun Slide(n: Node, s: Scope, modifier: Modifier) {
    val b = Bound(n, s, LocalMine.current)
    val c = colors
    val min = (n.number("min") ?: 0.0).toFloat()
    val max = (n.number("max") ?: 100.0).toFloat().coerceAtLeast(min + 0.0001f)
    val step = (n.number("step") ?: 1.0).toFloat()
    // while it's being dragged the thumb follows the finger, whatever comes in
    var held by remember { mutableStateOf<Float?>(null) }
    val at = held ?: (num(b.now()) ?: min.toDouble()).toFloat()
    fun tidy(v: Float): Double {
        if (step <= 0f) return v.toDouble()
        val t = min + ((v - min) / step).roundToInt() * step
        return (t.coerceIn(min, max).toDouble() * 10_000).let { Math.rint(it) / 10_000 }
    }
    Column(modifier.fillMaxWidth()) {
        if (n.has("label")) Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
            Words(n.text("label", s), Type.body, c.ink)
            Words(numberText(tidy(at)), Type.body.copy(fontFeatureSettings = "tnum"), c.muted)
        }
        Slider(
            at.coerceIn(min, max),
            {
                held = it
                if (n.has("bind")) b.set(tidy(it), done = false)
            },
            onValueChangeFinished = {
                held?.let { b.set(tidy(it)) }
                held = null
            },
            valueRange = min..max,
            colors = SliderDefaults.colors(thumbColor = c.accentStrong, activeTrackColor = c.accentStrong, inactiveTrackColor = c.subtle),
        )
    }
}

@Composable
private fun Choice(n: Node, s: Scope, modifier: Modifier) {
    val b = Bound(n, s, LocalMine.current)
    val c = colors
    val now = toJson(b.now())
    val shape = RoundedCornerShape(LocalRadius.current)
    Row(modifier.fillMaxWidth().clip(shape).background(c.subtle).padding(4.dp), Arrangement.spacedBy(4.dp)) {
        for (o in fill(n.props["options"], s).arr()) {
            val v = if (o is Map<*, *>) o["value"] else o
            val on = toJson(v) == now
            Box(
                Modifier.weight(1f).clip(RoundedCornerShape(LocalRadius.current - 3.dp)).background(if (on) c.surface else Color.Transparent)
                    .clickable(role = Role.RadioButton) { b.set(v) }.defaultMinSize(minHeight = 44.dp).padding(horizontal = 6.dp),
                Alignment.Center,
            ) { Words(toText(if (o is Map<*, *>) o["label"] ?: v else o), Type.small.copy(fontWeight = FontWeight(if (on) 600 else 500)), if (on) c.ink else c.muted, lines = 1) }
        }
    }
}

@Composable
private fun Picture(n: Node, s: Scope, modifier: Modifier) {
    val src = n.text("src", s)
    val image = LocalMine.current.pictures.get(src)
    val shape = RoundedCornerShape(n.number("round")?.dp ?: LocalRadius.current)
    val m = (if (n.has("width")) modifier else modifier.fillMaxWidth()).clip(shape)
    if (image != null) Image(image, n.text("label", s).ifEmpty { null }, m, contentScale = when {
        n.word("fit") == "contain" -> ContentScale.Fit
        n.has("height") -> ContentScale.Crop
        else -> ContentScale.FillWidth
    })
    else Box(m.defaultMinSize(minHeight = 120.dp).background(colors.subtle), Alignment.Center) { Icon(Icons.image, null, tint = colors.faint) }
}
