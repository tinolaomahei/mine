package computer.mine.android

import android.content.Context
import android.util.AtomicFile
import android.util.Log
import computer.mine.android.page.parseJson
import computer.mine.android.page.toJson
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * What mine keeps on the phone, so every page opens full before the computer
 * has said anything. Writes happen behind the screen, the latest of each file
 * only, and whole or not at all.
 */
class Disk(context: Context) {
    private val dir = File(context.noBackupFilesDir, "mine").apply { mkdirs() }
    private val later = Executors.newSingleThreadScheduledExecutor { Thread(it, "mine disk") }
    private val waiting = ConcurrentHashMap<String, Any>()

    private fun file(name: String) = AtomicFile(File(dir, name))

    fun read(name: String): Any? = runCatching { parseJson(String(file(name).readFully())) }.getOrNull()

    fun write(name: String, value: Any, soon: Long = 300) {
        if (waiting.put(name, value) == null) later.schedule({ flush(name) }, soon, TimeUnit.MILLISECONDS)
    }

    private fun flush(name: String) {
        val value = waiting.remove(name) ?: return
        val f = file(name)
        runCatching {
            val out = f.startWrite()
            try {
                out.write(toJson(value).toByteArray())
                f.finishWrite(out)
            } catch (e: Exception) {
                f.failWrite(out)
                throw e
            }
        }.onFailure { Log.w("mine", "Couldn’t keep $name", it) }
    }

    /** Write what's waiting now: the app is going out of sight. */
    fun settle() {
        later.execute { waiting.keys.toList().forEach(::flush) }
    }

    fun remove(name: String) {
        waiting.remove(name)
        later.execute { file(name).delete() }
    }

    fun names(): List<String> = dir.list()?.toList() ?: emptyList()
}
