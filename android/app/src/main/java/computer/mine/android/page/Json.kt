package computer.mine.android.page

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

// JSON as plain Kotlin values: Map, List, String, Double, Boolean and null.
// Everything in a page, and every document, is one of these.

fun parseJson(text: String): Any? = plain(Json.parseToJsonElement(text))

private fun plain(e: JsonElement): Any? = when (e) {
    is JsonNull -> null
    is JsonPrimitive -> if (e.isString) e.content else when (e.content) {
        "true" -> true
        "false" -> false
        else -> e.content.toDouble()
    }
    is JsonArray -> e.map(::plain)
    is JsonObject -> e.mapValues { plain(it.value) }
}

/** A number the way JavaScript writes it: 3, not 3.0. */
fun numberText(n: Double): String =
    if (n == Math.rint(n) && Math.abs(n) < 1e15) n.toLong().toString() else n.toString()

fun toJson(v: Any?): String = StringBuilder().also { write(v, it) }.toString()

private fun write(v: Any?, out: StringBuilder) {
    when (v) {
        null -> out.append("null")
        is String -> out.append(JsonPrimitive(v).toString())
        is Number -> v.toDouble().let { out.append(if (it.isFinite()) numberText(it) else "null") }
        is Boolean -> out.append(v)
        is Map<*, *> -> {
            out.append('{')
            var first = true
            for ((k, x) in v) {
                if (!first) out.append(',')
                first = false
                out.append(JsonPrimitive(k.toString()).toString()).append(':')
                write(x, out)
            }
            out.append('}')
        }
        is List<*> -> {
            out.append('[')
            v.forEachIndexed { i, x ->
                if (i > 0) out.append(',')
                write(x, out)
            }
            out.append(']')
        }
        else -> out.append(JsonPrimitive(v.toString()).toString())
    }
}

@Suppress("UNCHECKED_CAST")
fun Any?.obj(): Map<String, Any?> = this as? Map<String, Any?> ?: emptyMap()
fun Any?.arr(): List<Any?> = this as? List<Any?> ?: emptyList()
fun Any?.str(): String? = this as? String
