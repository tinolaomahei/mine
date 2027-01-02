package computer.mine.android

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import computer.mine.android.link.Computer
import computer.mine.android.link.Found
import computer.mine.android.link.Keys
import computer.mine.android.link.Link
import computer.mine.android.link.LinkEvents
import computer.mine.android.page.Lookup
import computer.mine.android.page.Page
import computer.mine.android.page.PageRun
import computer.mine.android.page.Scope
import computer.mine.android.page.arr
import computer.mine.android.page.eventFits
import computer.mine.android.page.fill
import computer.mine.android.page.fillText
import computer.mine.android.page.num
import computer.mine.android.page.obj
import computer.mine.android.page.str
import computer.mine.android.page.toText
import computer.mine.android.page.truthy
import computer.mine.android.ui.Look
import java.util.UUID

sealed interface Status {
    data object Off : Status
    data object Connecting : Status
    data class Waiting(val name: String, val code: String) : Status
    data object On : Status
    data class Ended(val why: String) : Status
}

private typealias Doc = Map<String, Any?>

/** Something sent that the computer hasn't answered yet. */
private class Unsent(val id: String, val message: Map<String, Any?>, val keep: Boolean) {
    /** The document it changes, whose older echoes are ignored until it's answered. */
    val doc: String? = message["doc_key"].str()
}

/**
 * Everything mine knows on this phone: the computer it's joined to, the pages,
 * and the data on them. The screen reads it directly and redraws what changed.
 * All of it is touched on the main thread only; the link and the disk have
 * threads of their own.
 */
class Mine(private val app: Context) {
    private val disk = Disk(app)
    private val main = Handler(Looper.getMainLooper())

    var computer by mutableStateOf<Computer?>(null)
        private set
    var status by mutableStateOf<Status>(Status.Off)
        private set
    var look by mutableStateOf(Look())
        private set
    val pages = mutableStateListOf<Page>()

    /** Pages gone into, the one showing last. Empty is home. */
    val path = mutableStateListOf<String>()
    var toast by mutableStateOf<String?>(null)
    private val data = mutableStateMapOf<String, List<Doc>>()
    private val revs = HashMap<String, String>()
    private val runs = HashMap<String, PageRun>()
    /** Pages as they came, to keep. */
    private val raw = HashMap<String, Map<String, Any?>>()
    private val unsent = LinkedHashMap<String, Unsent>()
    val pictures = Pictures(app) { src -> link.send(mapOf("t" to "file", "src" to src)) }

    private val outbox: Outbox = Outbox(app, { computer?.name ?: "your computer" }, { link.send(it) }, { toast = it })

    /** Shared to mine from another app. */
    fun share(uris: List<Uri>) {
        if (computer == null) toast = "Connect to your computer first, then share it again."
        else outbox.add(uris)
    }

    val reading = Lookup { data[it] ?: emptyList<Any?>() }

    private val keys: Keys = disk.read("key").str()?.let { runCatching { Keys.load(it) }.getOrNull() }
        ?: Keys.fresh().also { disk.write("key", it.save(), 0) }

    private val phoneName = Settings.Global.getString(app.contentResolver, "device_name")?.takeIf { it.isNotBlank() } ?: Build.MODEL

    private val link = Link(keys, mapOf("name" to phoneName, "model" to "${Build.MANUFACTURER.replaceFirstChar { it.uppercase() }} ${Build.MODEL}"), object : LinkEvents {
        override fun waiting(name: String, code: String) = onMain { status = Status.Waiting(name, code) }
        override fun on(computer: Computer) = onMain { connected(computer) }
        override fun off() = onMain {
            outbox.away()
            if (status == Status.On || status is Status.Waiting) status = Status.Connecting
        }
        override fun ended(why: String, forget: Boolean) = onMain {
            outbox.away()
            if (forget) clear()
            status = Status.Ended(why)
        }
        override fun message(m: Map<String, Any?>) = onMain { take(m) }
    })

    private fun onMain(fn: () -> Unit) {
        main.post(fn)
    }

    init {
        disk.read("computer").obj().let { c ->
            val key = c["key"].str()
            if (key != null) computer = Computer(c["id"].str() ?: "", c["name"].str() ?: "", c["host"].str() ?: "", num(c["port"])?.toInt() ?: 0, key)
        }
        if (computer != null) {
            disk.read("look")?.let { look = Look.from(it.obj()) }
            for (p in disk.read("pages").arr()) pages += pageOf(p.obj())
            path += disk.read("path").arr().mapNotNull { it.str() }.filter { n -> pages.any { it.name == n } }
            // what the page about to show needs is read before it's drawn, the rest just after
            val first = pages.find { it.name == path.lastOrNull() }?.data.orEmpty()
            first.forEach(::readData)
            main.post { (pages.flatMap { it.data }.distinct() - first.toSet()).forEach(::readData) }
            for (u in disk.read("unsent").arr()) u.obj().let { m -> unsent[m["id"].str() ?: return@let] = Unsent(m["id"].str()!!, m, true) }
        }
        app.getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                link.nudge()
            }
        })
    }

    private fun readData(c: String) {
        if (c in data) return
        val o = disk.read("data-$c").obj()
        data[c] = o["docs"].arr().map { it.obj() }
        revs[c] = o["rev"].str() ?: ""
    }

    private fun pageOf(o: Map<String, Any?>) = Page(o["name"].str() ?: "", o["hash"].str() ?: "", o["page"], o["icons"]).also { raw[it.name] = o }

    // --- the computer --------------------------------------------------------------

    private val goQuiet = Runnable {
        link.stop()
        outbox.away()
        if (status == Status.On) status = Status.Connecting
    }

    /** On screen: stay connected. */
    fun wake() {
        main.removeCallbacks(goQuiet)
        val c = computer ?: return
        when (status) {
            Status.Off, Status.Connecting, is Status.Ended -> {
                status = Status.Connecting
                link.start(c)
            }
            else -> link.nudge()
        }
    }

    /** Out of sight: hold on for a minute, in case they're straight back, then let go. */
    fun rest() {
        disk.settle()
        main.postDelayed(goQuiet, 60_000)
    }

    fun connect(f: Found) {
        status = Status.Connecting
        link.start(Computer(f.id, f.name, f.host, f.port, null))
    }

    fun cancel() {
        link.stop()
        status = Status.Off
    }

    /** Leave the computer, and take everything of its off this phone. */
    fun forget() {
        link.send(mapOf("t" to "leave"))
        main.postDelayed({
            link.stop()
            clear()
            status = Status.Off
        }, 150)
    }

    private fun clear() {
        computer = null
        pages.clear()
        path.clear()
        data.clear()
        revs.clear()
        runs.clear()
        unsent.clear()
        raw.clear()
        pictures.clear()
        outbox.clear()
        disk.names().filter { it != "key" }.forEach(disk::remove)
        look = Look()
    }

    private fun connected(c: Computer) {
        if (computer?.key != c.key) clear()
        computer = c
        disk.write("computer", mapOf("id" to c.id, "name" to c.name, "host" to c.host, "port" to c.port, "key" to c.key))
        status = Status.On
        // what was waiting goes first, so what comes back already has it in
        unsent.values.forEach { link.send(it.message) }
        link.send(mapOf("t" to "have", "pages" to pages.associate { it.name to it.hash }, "data" to revs.toMap()))
        pictures.askAgain()
        outbox.connected()
    }

    // --- what the computer says ------------------------------------------------------

    private fun take(m: Map<String, Any?>) {
        when (m["t"]) {
            "theme" -> {
                look = Look.from(m)
                disk.write("look", m)
            }
            "pages" -> takePages(m)
            "data" -> takeData(m)
            "event" -> heard(m["name"].str() ?: return, m["data"] ?: emptyMap<String, Any?>())
            "open" -> m["page"].str()?.let { open(it, fresh = true) }
            "file" -> pictures.take(m)
            "sent" -> outbox.take(m)
            "ack" -> {
                val u = unsent.remove(m["id"].str()) ?: return
                if (u.keep) keepUnsent()
                if (m["ok"] != true) toast = m["error"].str() ?: "That didn’t work."
            }
        }
    }

    private fun takePages(m: Map<String, Any?>) {
        val fresh = m["set"].arr().associate { it.obj().let { o -> (o["name"].str() ?: "") to pageOf(o) } }
        val names = m["names"].arr().mapNotNull { it.str() }
        val next = names.mapNotNull { n -> fresh[n] ?: pages.find { it.name == n } }
        if (next.map { it.hash to it.name } != pages.map { it.hash to it.name }) {
            pages.clear()
            pages += next
        }
        fresh.values.forEach { runs[it.name]?.change(it) }
        path.removeAll { it !in names }
        raw.keys.retainAll(names.toSet())
        disk.write("pages", next.mapNotNull { raw[it.name] })
        // data no page shows any more doesn't stay on the phone
        val wanted = next.flatMap { it.data }.toSet()
        for (c in data.keys.toList()) if (c !in wanted) {
            data.remove(c)
            revs.remove(c)
            disk.remove("data-$c")
        }
    }

    private fun takeData(m: Map<String, Any?>) {
        val c = m["collection"].str() ?: return
        val busy = unsent.values.mapNotNull { it.doc }.toSet()
        fun mine(id: Any?) = "$c/$id" in busy
        val now = data[c].orEmpty()
        data[c] = if (m["all"] != null) {
            // a change still on its way there isn't in this yet, so what's here stands until it's answered
            val here = now.associateBy { it["id"] }
            m["all"].arr().map { it.obj() }.mapNotNull { d -> if (mine(d["id"])) here[d["id"]] else d } + now.filter { d -> mine(d["id"]) && m["all"].arr().none { it.obj()["id"] == d["id"] } }
        } else {
            val set = m["set"].arr().map { it.obj() }.filter { !mine(it["id"]) }.associateBy { it["id"] }.toMutableMap()
            val gone = m["gone"].arr().filter { !mine(it) }.toSet()
            now.filter { it["id"] !in gone }.map { set.remove(it["id"]) ?: it } + set.values
        }
        // with something unanswered, this copy isn't quite the computer's: ask for all of it next time
        revs[c] = if (busy.any { it.startsWith("$c/") }) "" else m["rev"].str() ?: ""
        keepData(c)
    }

    private fun keepData(c: String) = disk.write("data-$c", mapOf("rev" to revs[c], "docs" to data[c]), 1_000)

    /** An event from the computer, for the page that's open. */
    private fun heard(name: String, body: Any?) {
        val run = path.lastOrNull()?.let(::run) ?: return
        val scope = Scope(run, reading, event = mapOf("name" to name, "data" to body))
        for ((pattern, actions) in run.page.on) if (eventFits(pattern, name)) act(actions, scope)
    }

    // --- pages ------------------------------------------------------------------------

    fun run(name: String): PageRun? {
        val page = pages.find { it.name == name } ?: return null
        return runs.getOrPut(name) { PageRun(page) }
    }

    /** fresh: the computer opened it, so back goes home rather than through wherever they were. */
    fun open(name: String, fresh: Boolean = false) {
        if (pages.none { it.name == name }) {
            toast = "That page isn’t on this phone."
            return
        }
        pages.find { it.name == name }?.data?.forEach(::readData)
        if (path.lastOrNull() == name) return
        if (fresh) path.clear()
        path += name
        disk.write("path", path.toList())
    }

    fun back() {
        path.removeLastOrNull()
        disk.write("path", path.toList())
    }

    // --- what a tap does -----------------------------------------------------------------

    /** Set by the screen: a vibration, and opening a link, need a window. */
    var buzz: (String) -> Unit = {}
    var browse: (String) -> Unit = {}

    fun act(actions: List<Map<String, Any?>>, s: Scope) {
        for (a in actions) {
            if (a["if"].let { it != null && !truthy(if (it is String) fillText(it, s) else it) }) continue
            fun text(k: String) = toText(fill(a[k], s))
            when (a["do"]) {
                "emit" -> emit(text("event"), fill(a["data"], s).obj(), truthy(fill(a["keep"], s)))
                "set" -> s.run.state[a["key"].str() ?: continue] = fill(a["value"], s)
                "put" -> {
                    val doc = fill(a["doc"], s).obj()
                    val id = doc["id"].let { if (it == null || it == "") UUID.randomUUID().toString() else toText(it) }
                    change("put", text("collection"), id, doc + ("id" to id))
                }
                "patch" -> change("patch", text("collection"), text("id"), fill(a["fields"], s).obj())
                "remove" -> change("remove", text("collection"), text("id"), emptyMap())
                "open" -> open(text("page"))
                "back" -> back()
                "toast" -> toast = text("text")
                "buzz" -> buzz(a["strength"].str() ?: "medium")
                "link" -> text("url").let { if (it.startsWith("https://")) browse(it) }
            }
        }
    }

    private fun emit(name: String, body: Map<String, Any?>, keep: Boolean) {
        val id = UUID.randomUUID().toString()
        send(Unsent(id, mapOf("t" to "event", "id" to id, "name" to name, "data" to body), keep))
        // a tap means now: one that can't get there soon is dropped and said so, not done an hour later
        if (!keep) main.postDelayed({
            if (unsent.remove(id) != null) toast = "${computer?.name ?: "Your computer"} didn’t answer, so that may not have happened."
        }, 8_000)
    }

    /** Change a document here straight away, and tell the computer. It always gets there, even if that's later. */
    private fun change(op: String, c: String, docId: String, fields: Map<String, Any?>) {
        val now = data[c].orEmpty()
        data[c] = when (op) {
            "remove" -> now.filter { it["id"] != docId }
            "patch" -> now.map { if (it["id"] == docId) it + fields else it }
            else -> if (now.any { it["id"] == docId }) now.map { if (it["id"] == docId) fields else it } else now + fields
        }
        revs[c] = ""
        keepData(c)
        val id = UUID.randomUUID().toString()
        val m = mutableMapOf<String, Any?>("t" to "change", "id" to id, "op" to op, "collection" to c, "doc_id" to docId, "doc_key" to "$c/$docId")
        if (op == "put") m["doc"] = fields else if (op == "patch") m["fields"] = fields
        send(Unsent(id, m, true))
    }

    private fun send(u: Unsent) {
        unsent[u.id] = u
        if (u.keep) keepUnsent()
        if (status == Status.On) link.send(u.message) else link.nudge()
    }

    private fun keepUnsent() = disk.write("unsent", unsent.values.filter { it.keep }.map { it.message }, 50)
}
