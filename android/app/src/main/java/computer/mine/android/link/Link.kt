package computer.mine.android.link

import computer.mine.android.page.obj
import computer.mine.android.page.parseJson
import computer.mine.android.page.str
import computer.mine.android.page.toJson
import java.io.DataInputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** The computer to talk to. key is null until it has let this phone in. */
data class Computer(val id: String, val name: String, val host: String, val port: Int, val key: String?)

interface LinkEvents {
    /** Waiting for a click on the computer, with the code both show. */
    fun waiting(name: String, code: String)
    fun on(computer: Computer)
    fun off()
    /** It ended for good: turned away, forgotten, or not who it was. */
    fun ended(why: String, forget: Boolean)
    fun message(m: Map<String, Any?>)
}

/**
 * Keeps a line open to one computer: connects, comes back when it drops, and
 * looks for it again when its address changed. Reading has a thread of its own,
 * and so does sending, so nothing here ever holds up the screen.
 */
class Link(private val keys: Keys, private val phone: Map<String, String>, private val events: LinkEvents) {
    private val lock = Any()
    private var run: Run? = null

    fun start(to: Computer) = synchronized(lock) {
        run?.stop()
        run = Run(to).also { Thread(it, "mine link").start() }
    }

    fun stop() = synchronized(lock) {
        run?.stop()
        run = null
    }

    /** The network changed, or the person came back: don't wait out the pause. */
    fun nudge() = synchronized(lock) { run?.nudge() }

    fun send(m: Map<String, Any?>): Boolean = synchronized(lock) { run?.send(m) ?: false }

    private inner class Run(private var to: Computer) : Runnable {
        @Volatile private var going = true
        @Volatile private var socket: Socket? = null
        @Volatile private var line: Sealed? = null
        private val wake = LinkedBlockingQueue<Unit>()
        private val sender = Executors.newSingleThreadScheduledExecutor { Thread(it, "mine send") }

        fun stop() {
            going = false
            wake.offer(Unit)
            // closing a socket can touch the network, which the main thread mustn't
            sender.execute { runCatching { socket?.close() } }
            sender.shutdown()
        }

        fun nudge() {
            wake.offer(Unit)
        }

        fun send(m: Map<String, Any?>): Boolean {
            val l = line ?: return false
            val s = socket ?: return false
            return runCatching { sender.execute { write(s, l, m) } }.isSuccess
        }

        private fun write(s: Socket, l: Sealed, m: Map<String, Any?>) {
            try {
                frame(s, l.seal(toJson(m)))
            } catch (_: Exception) {
                runCatching { s.close() }
            }
        }

        override fun run() {
            val ping = sender.scheduleWithFixedDelay({ line?.let { l -> socket?.let { s -> write(s, l, mapOf("t" to "ping")) } } }, 8, 8, TimeUnit.SECONDS)
            var pause = 250L
            while (going) {
                val began = System.currentTimeMillis()
                try {
                    talk()
                } catch (e: Ended) {
                    if (going) events.ended(e.message ?: "", e.forget)
                    going = false
                } catch (_: Exception) {
                    /* dropped, or not there: try again below */
                }
                val was = line != null
                line = null
                runCatching { socket?.close() }
                if (!going) break
                if (was) events.off()
                if (System.currentTimeMillis() - began > 20_000) pause = 250
                wake.clear()
                // it may have moved to another address since
                find(700) { it.id == to.id }.firstOrNull { it.id == to.id }?.let {
                    if (it.host != to.host || it.port != to.port) {
                        to = to.copy(host = it.host, port = it.port)
                        pause = 50
                    }
                }
                if (wake.poll(pause, TimeUnit.MILLISECONDS) != null) pause = 250
                pause = (pause * 2).coerceAtMost(5_000)
            }
            ping.cancel(false)
            runCatching { socket?.close() }
        }

        private fun talk() {
            val s = Socket()
            socket = s
            if (!going) return
            s.tcpNoDelay = true
            s.connect(InetSocketAddress(to.host, to.port), 2_500)
            s.soTimeout = 10_000
            val input = DataInputStream(s.getInputStream().buffered(64 * 1024))
            fun read(max: Int): ByteArray {
                val n = input.readInt()
                if (n < 0 || n > max) throw IOException("Too big.")
                return ByteArray(n).also(input::readFully)
            }

            val a = Approach(keys)
            frame(s, a.first)
            val o = a.finish(read(4096))
            // a computer that's known is known by its key, whatever it calls itself
            if (to.key != null && to.key != o.computerKey) throw Ended("That isn’t the ${to.name} this phone knows. If mine was set up again there, forget it here and connect again.", false)
            frame(s, o.third)
            val l = o.link
            frame(s, l.seal(toJson(phone + ("t" to "hello"))))
            // pings are answered every few seconds, so a longer silence means it's gone
            s.soTimeout = 20_000
            line = l
            while (going) {
                val m = parseJson(l.open(read(64 * 1024 * 1024))).obj()
                when (m["t"]) {
                    "pong" -> {}
                    "wait" -> events.waiting(o.computerName, o.code)
                    "no" -> throw Ended(m["why"].str() ?: "The computer said no.", to.key == null)
                    "forgotten" -> throw Ended("${to.name} forgot this phone.", true)
                    "welcome" -> {
                        to = to.copy(id = o.computerId, name = o.computerName, key = o.computerKey)
                        events.on(to)
                    }
                    else -> if (to.key != null) events.message(m)
                }
            }
        }

        private fun frame(s: Socket, b: ByteArray) {
            val out = s.getOutputStream()
            val all = ByteArray(4 + b.size)
            for (i in 0..3) all[i] = (b.size ushr (24 - 8 * i)).toByte()
            b.copyInto(all, 4)
            out.write(all)
            out.flush()
        }
    }

    private class Ended(why: String, val forget: Boolean) : Exception(why)
}
