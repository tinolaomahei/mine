package computer.mine.android.link

import computer.mine.android.page.num
import computer.mine.android.page.obj
import computer.mine.android.page.parseJson
import computer.mine.android.page.str
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.SocketTimeoutException

const val PORT = 47610

/** A computer with mine on it, as it answered. What it says isn't proof of who it is; the handshake is. */
data class Found(val id: String, val name: String, val host: String, val port: Int)

/** The address of the computer an emulator runs on, as the emulator sees it. Nothing answers there on a real phone. */
private const val EMULATOR_HOST = "10.0.2.2"

/**
 * Ask the network "is there a mine here?" and hear who answers for [ms]. mine
 * answers each ask directly, so this needs no multicast and no location access.
 */
fun find(ms: Int, until: (Found) -> Boolean = { false }): List<Found> {
    val out = LinkedHashMap<String, Found>()
    runCatching {
        DatagramSocket().use { s ->
            s.broadcast = true
            val ask = """{"mine":"find","v":1}""".toByteArray()
            val to = buildList {
                add("255.255.255.255")
                add(EMULATOR_HOST)
                for (n in NetworkInterface.getNetworkInterfaces()) if (n.isUp && !n.isLoopback) for (a in n.interfaceAddresses) a.broadcast?.hostAddress?.let(::add)
            }.distinct()
            fun send() = to.forEach { h -> runCatching { s.send(DatagramPacket(ask, ask.size, InetAddress.getByName(h), PORT)) } }
            send()
            val end = System.currentTimeMillis() + ms
            var again = System.currentTimeMillis() + ms / 2
            val buf = ByteArray(2048)
            while (true) {
                val now = System.currentTimeMillis()
                if (now >= end) break
                // once more, in case the first was lost on the air
                if (now >= again) {
                    send()
                    again = Long.MAX_VALUE
                }
                s.soTimeout = (minOf(end, again) - now).coerceIn(1, 1000).toInt()
                val p = DatagramPacket(buf, buf.size)
                try {
                    s.receive(p)
                } catch (_: SocketTimeoutException) {
                    continue
                }
                val m = runCatching { parseJson(String(p.data, 0, p.length)).obj() }.getOrNull() ?: continue
                val port = num(m["port"])?.toInt() ?: continue
                val id = m["id"].str() ?: continue
                if (m["mine"] != "here" || port !in 1..65535) continue
                val f = Found(id, (m["name"].str() ?: "Your computer").take(60), p.address.hostAddress ?: continue, port)
                out.putIfAbsent(id, f)
                if (until(f)) break
            }
        }
    }
    return out.values.toList()
}
