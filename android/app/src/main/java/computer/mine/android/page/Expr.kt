package computer.mine.android.page

import java.math.BigDecimal
import java.math.RoundingMode
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.pow
import kotlin.math.sin

// The small language pages use to put values in text, the same as
// desktop/src/shared/expr.ts. spec/mobile-expressions.json holds cases both must
// agree on: change one side, change the other and add a case.
//
// Each piece of text is compiled once and kept, so drawing a page only runs
// small lambdas, and Compose redraws just what read a value that changed.

/** Something a name can be looked up in: a page's state, its data, or a whole scope. */
fun interface Lookup {
    fun look(key: String): Any?
}

private typealias Fn = (Lookup) -> Any?

private val NUMBER = Regex("""\s*-?\d+(\.\d+)?\s*""")

fun num(v: Any?): Double? = when (v) {
    is Number -> v.toDouble().takeIf { it.isFinite() }
    is String -> if (NUMBER.matches(v)) v.trim().toDouble() else null
    else -> null
}

fun truthy(v: Any?): Boolean = when (v) {
    null, false, "" -> false
    is Number -> v.toDouble() != 0.0
    is List<*> -> v.isNotEmpty()
    else -> true
}

fun toText(v: Any?): String = when (v) {
    null -> ""
    is String -> v
    is Number -> numberText(v.toDouble())
    is Boolean -> v.toString()
    is Map<*, *>, is List<*> -> toJson(v)
    else -> ""
}

private fun same(a: Any?, b: Any?): Boolean = when {
    a is Number && b is Number -> a.toDouble() == b.toDouble()
    (a is Map<*, *> || a is List<*>) && (b is Map<*, *> || b is List<*>) -> toJson(a) == toJson(b)
    else -> a == b
}

private fun get(o: Any?, k: Any?): Any? = when (o) {
    is Lookup -> o.look(toText(k))
    is List<*> -> when {
        k is Number -> k.toDouble().let { if (it == floor(it)) o.getOrNull(it.toInt()) else null }
        k == "length" -> o.size.toDouble()
        else -> null
    }
    is Map<*, *> -> o[toText(k)]
    else -> null
}

private fun day(v: Any?): Instant? {
    num(v)?.let { return Instant.ofEpochMilli(it.toLong()) }
    val s = v as? String ?: return null
    return runCatching { Instant.parse(s) }.getOrNull()
        ?: runCatching { OffsetDateTime.parse(s).toInstant() }.getOrNull()
        ?: runCatching { LocalDate.parse(s).atStartOfDay(ZoneOffset.UTC).toInstant() }.getOrNull()
}

private fun whenText(v: Any?, skeleton: String): String {
    val at = day(v) ?: return ""
    val locale = Locale.getDefault()
    val pattern = android.text.format.DateFormat.getBestDateTimePattern(locale, skeleton)
    return DateTimeFormatter.ofPattern(pattern, locale).format(at.atZone(ZoneId.systemDefault()))
}

private fun List<Any?>.at(i: Int) = getOrNull(i)
private fun sum(v: Any?, field: Any?, by: Boolean) = v.arr().sumOf { num(if (by) get(it, field) else it) ?: 0.0 }
private fun one(a: List<Any?>, f: (Double) -> Double): Any? = num(a.at(0))?.let(f)

/** A number from 0 to 1 that looks random but is always the same for the same whole number. */
private fun noise(v: Double): Double {
    val m = 233280.0
    val n = ((floor(v) % m) + m) % m
    return ((n * n * 7919 + n * 104729 + 49297) % m) / m
}

private val FUNCTIONS: Map<String, (List<Any?>) -> Any?> = mapOf(
    "count" to { a -> ((a.at(0) as? String)?.length ?: a.at(0).arr().size).toDouble() },
    "sum" to { a -> sum(a.at(0), a.at(1), a.size > 1) },
    "avg" to { a -> a.at(0).arr().size.let { n -> if (n == 0) null else sum(a.at(0), a.at(1), a.size > 1) / n } },
    "min" to { a -> num(a.at(0))?.let { x -> num(a.at(1))?.let { y -> minOf(x, y) } } },
    "max" to { a -> num(a.at(0))?.let { x -> num(a.at(1))?.let { y -> maxOf(x, y) } } },
    "where" to { a -> a.at(0).arr().filter { same(get(it, a.at(1)), a.at(2)) } },
    "first" to { a -> a.at(0).arr().firstOrNull() },
    "last" to { a -> a.at(0).arr().lastOrNull() },
    "round" to { a -> one(a) { floor(it + 0.5) } },
    "floor" to { a -> one(a, ::floor) },
    "ceil" to { a -> one(a, ::ceil) },
    "abs" to { a -> one(a, ::abs) },
    "sin" to { a -> one(a, ::sin) },
    "cos" to { a -> one(a, ::cos) },
    "pow" to { a -> num(a.at(0))?.let { x -> num(a.at(1))?.let { y -> x.pow(y).takeIf { it.isFinite() } } } },
    "noise" to { a -> one(a, ::noise) },
    "fixed" to { a ->
        num(a.at(0))?.let { BigDecimal(it).setScale((num(a.at(1)) ?: 0.0).toInt().coerceIn(0, 6), RoundingMode.HALF_UP).toPlainString() } ?: ""
    },
    "upper" to { a -> toText(a.at(0)).uppercase(Locale.ROOT) },
    "lower" to { a -> toText(a.at(0)).lowercase(Locale.ROOT) },
    "text" to { a -> toText(a.at(0)) },
    "number" to { a -> num(a.at(0)) },
    "join" to { a -> a.at(0).arr().joinToString(if (a.size > 1) toText(a[1]) else ", ") { toText(if (a.size > 2) get(it, a[2]) else it) } },
    "contains" to { a ->
        (a.at(0) as? List<*>)?.any { same(it, a.at(1)) } ?: toText(a.at(0)).lowercase(Locale.ROOT).contains(toText(a.at(1)).lowercase(Locale.ROOT))
    },
    "date" to { a -> whenText(a.at(0), "dMMM") },
    "time" to { a -> whenText(a.at(0), "jmm") },
)

private enum class K { Num, Str, Id, Op, End }
private class Tok(val k: K, val v: String)

private val NUM_AT = Regex("""\d+(\.\d+)?""")
private val ID_AT = Regex("""[A-Za-z_][A-Za-z0-9_]*""")
private val TWO = setOf("==", "!=", "<=", ">=", "&&", "||")
private val LEVELS = listOf(setOf("||"), setOf("&&"), setOf("==", "!="), setOf("<", ">", "<=", ">="), setOf("+", "-"), setOf("*", "/", "%"))

private fun tokens(src: String): List<Tok> {
    val out = ArrayList<Tok>()
    var i = 0
    while (i < src.length) {
        val c = src[i]
        if (c.isWhitespace()) {
            i++
            continue
        }
        val m = (if (c in '0'..'9') NUM_AT else ID_AT).find(src, i)?.takeIf { it.range.first == i }
        when {
            m != null -> {
                out += Tok(if (c in '0'..'9') K.Num else K.Id, m.value)
                i += m.value.length
            }
            c == '\'' || c == '"' -> {
                val end = src.indexOf(c, i + 1)
                require(end >= 0) { "a $c is never closed" }
                out += Tok(K.Str, src.substring(i + 1, end))
                i = end + 1
            }
            i + 2 <= src.length && src.substring(i, i + 2) in TWO -> {
                out += Tok(K.Op, src.substring(i, i + 2))
                i += 2
            }
            c in "+-*/%<>!?:().,[]" -> {
                out += Tok(K.Op, c.toString())
                i++
            }
            else -> throw IllegalArgumentException("“$c” doesn’t belong there")
        }
    }
    out += Tok(K.End, "")
    return out
}

private fun apply(op: String, a: Any?, b: Any?): Any? {
    if (op == "==") return same(a, b)
    if (op == "!=") return !same(a, b)
    val x = num(a)
    val y = num(b)
    if (op == "+") return if (a is String || b is String || x == null || y == null) toText(a) + toText(b) else x + y
    if (op == "<" || op == ">" || op == "<=" || op == ">=") {
        val c = if (x != null && y != null) x.compareTo(y) else toText(a).compareTo(toText(b))
        return when (op) {
            "<" -> c < 0
            ">" -> c > 0
            "<=" -> c <= 0
            else -> c >= 0
        }
    }
    if (x == null || y == null) return null
    return when (op) {
        "-" -> x - y
        "*" -> x * y
        "/" -> x / y
        else -> x % y
    }.takeIf { it.isFinite() }
}

private class Compiler(src: String) {
    private val ts = tokens(src)
    private var p = 0
    private fun at(v: String) = ts[p].k == K.Op && ts[p].v == v
    private fun eat(v: String) {
        require(at(v)) { "“$v” should be there" }
        p++
    }

    fun whole(): Fn {
        val out = ternary()
        require(ts[p].k == K.End) { "“${ts[p].v}” doesn’t belong there" }
        return out
    }

    private fun ternary(): Fn {
        val c = level(0)
        if (!at("?")) return c
        p++
        val a = ternary()
        eat(":")
        val b = ternary()
        return { s -> if (truthy(c(s))) a(s) else b(s) }
    }

    private fun level(n: Int): Fn {
        if (n == LEVELS.size) return unary()
        var a = level(n + 1)
        while (ts[p].k == K.Op && ts[p].v in LEVELS[n]) {
            val op = ts[p++].v
            val l = a
            val r = level(n + 1)
            a = when (op) {
                "&&" -> { s -> l(s).let { if (truthy(it)) r(s) else it } }
                "||" -> { s -> l(s).let { if (truthy(it)) it else r(s) } }
                else -> { s -> apply(op, l(s), r(s)) }
            }
        }
        return a
    }

    private fun unary(): Fn {
        if (at("!")) {
            p++
            val a = unary()
            return { s -> !truthy(a(s)) }
        }
        if (at("-")) {
            p++
            val a = unary()
            return { s -> num(a(s))?.let { 0.0 - it } }
        }
        return postfix()
    }

    private fun postfix(): Fn {
        var a = primary()
        while (true) {
            val o: Fn = a
            if (at(".")) {
                p++
                val t = ts[p++]
                require(t.k == K.Id || t.k == K.Num) { "a name should follow the dot" }
                val key: Any = if (t.k == K.Num) t.v.toDouble() else t.v
                a = { s -> get(o(s), key) }
            } else if (at("[")) {
                p++
                val k = ternary()
                eat("]")
                a = { s -> get(o(s), k(s)) }
            } else return a
        }
    }

    private fun primary(): Fn {
        val t = ts[p++]
        if (t.k == K.Num) return t.v.toDouble().let { n -> { _ -> n } }
        if (t.k == K.Str) return { _ -> t.v }
        if (t.k == K.Op && t.v == "(") {
            val a = ternary()
            eat(")")
            return a
        }
        require(t.k == K.Id) { "it ends too soon" }
        when (t.v) {
            "true" -> return { _ -> true }
            "false" -> return { _ -> false }
            "null" -> return { _ -> null }
        }
        if (at("(")) {
            val f = requireNotNull(FUNCTIONS[t.v]) { "there’s no ${t.v}()" }
            p++
            val args = ArrayList<Fn>()
            while (!at(")")) {
                args += ternary()
                if (!at(")")) eat(",")
            }
            p++
            return { s -> f(args.map { it(s) }) }
        }
        return { s -> s.look(t.v) }
    }
}

/** Text with {{ }} in it, ready to run. One {{ }} on its own keeps its value's type. */
private class Template(text: String) {
    private val parts = ArrayList<Any>()

    init {
        var i = 0
        while (true) {
            val a = text.indexOf("{{", i)
            if (a < 0) break
            val b = text.indexOf("}}", a + 2)
            require(b >= 0) { "a {{ is never closed" }
            if (a > i) parts += text.substring(i, a)
            parts += Compiler(text.substring(a + 2, b)).whole()
            i = b + 2
        }
        if (i < text.length) parts += text.substring(i)
    }

    @Suppress("UNCHECKED_CAST")
    fun run(s: Lookup): Any? {
        if (parts.size == 1 && parts[0] !is String) return (parts[0] as Fn)(s)
        return buildString { for (x in parts) append(if (x is String) x else toText((x as Fn)(s))) }
    }
}

private val compiled = ConcurrentHashMap<String, Template>()

/** Throws on text that doesn't parse. mine checks pages before sending them, so one that arrives always does. */
fun checkText(text: String) {
    Template(text)
}

fun fillText(text: String, s: Lookup): Any? {
    if (!text.contains("{{")) return text
    // a page from a newer mine might say something this app doesn't know: show nothing rather than fall over
    return runCatching { compiled.getOrPut(text) { Template(text) }.run(s) }.getOrNull()
}

/** Fill every string inside a value, keeping its shape. */
fun fill(v: Any?, s: Lookup): Any? = when (v) {
    is String -> fillText(v, s)
    is List<*> -> v.map { fill(it, s) }
    is Map<*, *> -> v.entries.associate { it.key.toString() to fill(it.value, s) }
    else -> v
}
