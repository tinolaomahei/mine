package computer.mine.android

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import computer.mine.android.page.num
import computer.mine.android.page.str
import java.io.File
import java.io.RandomAccessFile
import java.util.Base64
import java.util.UUID
import java.util.concurrent.Executors

/**
 * What the person shared to mine from another app, on its way to the computer.
 * It's copied first, since the other app only lends it, then sent a piece at a
 * time, each after the computer says it has the last. If the computer's away it
 * waits, and if the line drops halfway it starts again.
 */
class Outbox(private val app: Context, private val computer: () -> String, private val send: (Map<String, Any?>) -> Unit, private val say: (String) -> Unit) {
    private class Item(val id: String, val name: String, val file: File)

    private val dir = File(app.cacheDir, "outbox")
    private val work = Executors.newSingleThreadExecutor { Thread(it, "mine outbox") }
    private val main = Handler(Looper.getMainLooper())
    private val items = ArrayDeque<Item>()
    private var on = false
    private val unanswered = Runnable {
        if (on && items.isNotEmpty()) {
            say("${computer()} didn’t take it. mine may need updating there.")
            clear()
        }
    }

    init {
        // what was left when the app last closed
        work.execute { dir.deleteRecursively() }
    }

    fun add(uris: List<Uri>) {
        say("Sending to ${computer()}…")
        work.execute {
            var wrong: String? = null
            val got = uris.take(MOST).mapNotNull { uri ->
                runCatching { copy(uri) }.onFailure { wrong = if (it is TooBig) "That’s more than ${MAX / 1024 / 1024} MB, too big to send." else "mine couldn’t read that." }.getOrNull()
            }
            if (uris.size > MOST) wrong = "Only the first $MOST were sent."
            main.post {
                wrong?.let(say)
                val idle = items.isEmpty()
                items += got
                if (idle) next()
                if (got.isNotEmpty() && !on) main.postDelayed({ if (!on && items.isNotEmpty()) say("It goes when ${computer()} is back.") }, 4_000)
            }
        }
    }

    private class TooBig : Exception()

    private fun copy(uri: Uri): Item {
        // only what another app lends: a path would let one point at mine's own files
        require(uri.scheme == "content")
        val name = app.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
            ?: "shared.${MimeTypeMap.getSingleton().getExtensionFromMimeType(app.contentResolver.getType(uri)) ?: "bin"}"
        val id = UUID.randomUUID().toString()
        dir.mkdirs()
        val to = File(dir, id)
        try {
            requireNotNull(app.contentResolver.openInputStream(uri)).use { from ->
                to.outputStream().use { out ->
                    val some = ByteArray(64 * 1024)
                    var all = 0L
                    while (true) {
                        val n = from.read(some)
                        if (n < 0) break
                        all += n
                        if (all > MAX) throw TooBig()
                        out.write(some, 0, n)
                    }
                }
            }
        } catch (e: Exception) {
            to.delete()
            throw e
        }
        return Item(id, name, to)
    }

    fun connected() {
        on = true
        next()
    }

    fun away() {
        on = false
        main.removeCallbacks(unanswered)
    }

    private fun next() {
        if (on) items.firstOrNull()?.let { piece(it, 0) }
    }

    private fun piece(item: Item, at: Long) {
        main.removeCallbacks(unanswered)
        main.postDelayed(unanswered, 20_000)
        work.execute {
            val m = runCatching {
                RandomAccessFile(item.file, "r").use { f ->
                    f.seek(at)
                    val some = ByteArray(minOf(PIECE.toLong(), f.length() - at).toInt()).also(f::readFully)
                    mapOf("t" to "send", "id" to item.id, "name" to item.name, "size" to f.length(), "at" to at, "bytes" to Base64.getEncoder().encodeToString(some))
                }
            }.getOrNull()
            main.post { if (on && m != null && items.firstOrNull() === item) send(m) }
        }
    }

    /** The computer has this much of it, or all of it, or won't take it. */
    fun take(m: Map<String, Any?>) {
        val item = items.firstOrNull()?.takeIf { it.id == m["id"].str() } ?: return
        val error = m["error"].str()
        if (error == null && m["done"] != true) return piece(item, num(m["have"])?.toLong() ?: 0)
        main.removeCallbacks(unanswered)
        items.removeFirst()
        work.execute { item.file.delete() }
        if (error != null) say(error) else if (items.isEmpty()) say("Sent to ${computer()}")
        next()
    }

    fun clear() {
        main.removeCallbacks(unanswered)
        items.clear()
        work.execute { dir.deleteRecursively() }
    }

    private companion object {
        const val MAX = 50L * 1024 * 1024
        const val PIECE = 384 * 1024
        const val MOST = 20
    }
}
