package computer.mine.android.page

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp

// A page as it arrived, taken apart once so drawing it does no work: the tree
// of nodes, the actions, and the icons. The format is in spec/mine-mobile.md.

@Immutable
class Node(val type: String, val props: Map<String, Any?>) {
    val children: List<Node> = props["children"].arr().map(::node)
    val item: Node? = props["item"]?.let(::node)
    private val acts: Map<String, List<Map<String, Any?>>> =
        listOf("tap", "press", "hold", "change", "submit").filter { props[it] != null }.associateWith { k -> props[k].arr().map { it.obj() } }

    fun actions(k: String): List<Map<String, Any?>> = acts[k] ?: emptyList()
    fun number(k: String): Double? = num(props[k])
    fun word(k: String): String? = props[k].str()
    fun yes(k: String): Boolean = props[k] == true
    fun has(k: String) = props[k] != null

    /** What a prop comes to right now. Reading it in a composable redraws just that when it changes. */
    fun value(k: String, s: Scope): Any? = props[k].let { if (it is String) fillText(it, s) else it }
    fun text(k: String, s: Scope): String = toText(value(k, s))
    fun flag(k: String, s: Scope): Boolean = truthy(value(k, s))
    fun shows(s: Scope): Boolean = props["if"] == null || truthy(value("if", s))
}

private fun node(v: Any?) = v.obj().let { Node(it["type"].str() ?: "", it) }

@Immutable
class Page(val name: String, val hash: String, raw: Any?, icons: Any?) {
    private val page = raw.obj()
    val title = page["title"].str() ?: name
    val icon = page["icon"].str()
    val data: List<String> = page["data"].arr().mapNotNull { it.str() }
    val state: Map<String, Any?> = page["state"].obj()
    val on: Map<String, List<Map<String, Any?>>> = page["on"].obj().mapValues { (_, v) -> v.arr().map { it.obj() } }
    val center = page["center"] == true
    val scroll = page["scroll"] != false
    val full = page["full"] == true
    val awake = page["awake"] == true
    /** Whether anything on it follows the clock, which only runs for a page that does. */
    val ticks = toJson(page).contains("clock")
    val body = node(page["body"])
    private val drawings: Map<String, List<String>> = icons.obj().mapValues { (_, v) -> v.arr().mapNotNull { it.str() } }
    private val drawn = HashMap<String, ImageVector?>()

    fun drawing(name: String?): ImageVector? = name?.let { n -> synchronized(drawn) { drawn.getOrPut(n) { drawings[n]?.let { lucide(n, it) } } } }
}

/** A Lucide icon from its paths: 24 by 24, drawn with a round 2-wide line. */
fun lucide(name: String, paths: List<String>): ImageVector =
    ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
        for (d in paths)
            addPath(
                pathData = PathParser().parsePathString(d).toNodes(),
                stroke = SolidColor(Color.Black),
                strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round,
                strokeLineJoin = StrokeJoin.Round,
            )
    }.build()

/** A page being used: what it is now, and its own values, which outlive a change to the page. */
@Stable
class PageRun(first: Page) {
    var page by mutableStateOf(first)
        private set
    val state = mutableStateMapOf<String, Any?>().apply { putAll(first.state) }

    /** Seconds since it opened. Reading it where something's drawn draws just that again each frame. */
    var clock by mutableDoubleStateOf(0.0)

    fun change(next: Page) {
        for (k in state.keys.toList()) if (k !in next.state) state.remove(k)
        // a value the page still starts the same keeps what the person did; a new starting value is the agent's say
        for ((k, v) in next.state) if (k !in state || page.state[k] != v) state[k] = v
        page = next
    }
}

/** Everything a {{ }} can read, wherever it is on a page. */
@Immutable
data class Scope(
    val run: PageRun,
    val data: Lookup,
    val item: Any? = null,
    val index: Int = 0,
    val value: Any? = null,
    val event: Any? = null,
) : Lookup {
    override fun look(key: String): Any? = when (key) {
        "state" -> Lookup { run.state[it] }
        "data" -> data
        "item" -> item
        "index" -> index.toDouble()
        "value" -> value
        "clock" -> run.clock
        "event" -> event
        else -> null
    }
}

fun eventFits(pattern: String, name: String) =
    pattern == "*" || pattern == name || (pattern.endsWith(".*") && name.startsWith(pattern.dropLast(1)))
