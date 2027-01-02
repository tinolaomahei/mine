package computer.mine.android

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.util.LruCache
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import computer.mine.android.page.str
import java.io.File
import java.util.Base64
import java.util.concurrent.Executors

/**
 * Pictures on pages. They're kept by mine on the computer and come over the
 * same link as everything else; the app never fetches one from the internet.
 * Each is named by its contents, so one that's here never needs asking for again.
 */
class Pictures(context: Context, private val ask: (String) -> Boolean) {
    private val dir = File(context.cacheDir, "pictures").apply { mkdirs() }
    private val work = Executors.newFixedThreadPool(2)
    private val main = Handler(Looper.getMainLooper())
    private val memory = object : LruCache<String, ImageBitmap>((Runtime.getRuntime().maxMemory() / 8).toInt()) {
        override fun sizeOf(key: String, value: ImageBitmap) = value.width * value.height * 4
    }
    /** Goes up when a picture arrives, so whatever shows it looks again. */
    private val arrived = mutableStateMapOf<String, Int>()
    private val wanted = HashSet<String>()
    private val name = Regex("""/_files/[a-z0-9][a-z0-9_-]{0,47}/([a-f0-9]{32}\.[a-z0-9]{2,5})""")

    fun get(src: String): ImageBitmap? {
        arrived[src]
        memory[src]?.let { return it }
        val file = File(dir, name.matchEntire(src)?.groupValues?.get(1) ?: return null)
        if (wanted.add(src)) work.execute {
            val bytes = runCatching { file.takeIf { it.exists() }?.readBytes() }.getOrNull()
            if (bytes == null || !show(src, bytes)) main.post { ask(src) }
        }
        return null
    }

    fun take(m: Map<String, Any?>) {
        val src = m["src"].str() ?: return
        val text = m["bytes"].str() ?: return
        val to = File(dir, name.matchEntire(src)?.groupValues?.get(1) ?: return)
        work.execute {
            val bytes = runCatching { Base64.getDecoder().decode(text) }.getOrNull() ?: return@execute
            if (show(src, bytes)) runCatching { to.writeBytes(bytes) }
        }
    }

    private fun show(src: String, bytes: ByteArray): Boolean {
        // no bigger than a phone's screen needs
        val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, size)
        var by = 1
        while (maxOf(size.outWidth, size.outHeight) / (by * 2) >= 1600) by *= 2
        val b: Bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = by }) ?: return false
        val image = b.asImageBitmap()
        main.post {
            memory.put(src, image)
            wanted.remove(src)
            arrived[src] = (arrived[src] ?: 0) + 1
        }
        return true
    }

    /** Connected again: whatever was asked for and never came. */
    fun askAgain() = wanted.toList().forEach { ask(it) }

    fun clear() {
        memory.evictAll()
        wanted.clear()
        arrived.clear()
        work.execute { dir.listFiles()?.forEach { it.delete() } }
    }
}
