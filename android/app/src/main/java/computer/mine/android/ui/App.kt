package computer.mine.android.ui

import android.app.Activity
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.displayCutoutPadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import computer.mine.android.Mine
import computer.mine.android.Status
import computer.mine.android.link.Found
import computer.mine.android.link.PORT
import computer.mine.android.link.find
import computer.mine.android.page.LocalMine
import computer.mine.android.page.PageView
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

@Composable
fun App(mine: Mine) = CompositionLocalProvider(LocalMine provides mine) {
    WholeScreen(mine.status !is Status.Waiting && mine.computer != null && mine.path.lastOrNull()?.let(mine::run)?.page?.full == true)
    Box(Modifier.fillMaxSize().background(colors.page)) {
        val at = when {
            mine.computer == null || mine.status is Status.Waiting -> "connect"
            else -> mine.path.lastOrNull()?.let { "page:$it" } ?: "home"
        }
        AnimatedContent(
            at,
            transitionSpec = {
                // quick, and out of the way: into a page it slides in a touch, anything else just fades
                if (targetState.startsWith("page:")) (fadeIn(tween(140)) + slideInHorizontally(tween(180)) { it / 12 }) togetherWith fadeOut(tween(90))
                else fadeIn(tween(140)) togetherWith fadeOut(tween(90))
            },
            label = "screen",
        ) { where ->
            when {
                where == "connect" -> Connect(mine)
                where == "home" -> Home(mine)
                else -> OnePage(mine, where.removePrefix("page:"))
            }
        }
        Toast(mine, Modifier.align(Alignment.BottomCenter))
    }
}

/** Puts the status and navigation bars away while a page has the whole screen. A swipe from the edge brings them back for a moment. */
@Composable
private fun WholeScreen(on: Boolean) {
    val view = LocalView.current
    DisposableEffect(on) {
        val bars = (view.context as? Activity)?.window?.let { WindowCompat.getInsetsController(it, view) }
        if (on) {
            bars?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            bars?.hide(WindowInsetsCompat.Type.systemBars())
        }
        onDispose { if (on) bars?.show(WindowInsetsCompat.Type.systemBars()) }
    }
}

@Composable
private fun Toast(mine: Mine, modifier: Modifier) {
    val text = mine.toast
    // kept while it fades, so it doesn't empty on its way out
    var last by remember { mutableStateOf("") }
    if (text != null) last = text
    LaunchedEffect(text) {
        if (text != null) {
            delay(if (text.length > 50) 4_500 else 2_500)
            mine.toast = null
        }
    }
    AnimatedVisibility(text != null, modifier, enter = fadeIn() + slideInVertically { it / 2 }, exit = fadeOut() + slideOutVertically { it / 2 }) {
        Box(
            Modifier.navigationBarsPadding().imePadding().padding(20.dp).widthIn(max = 480.dp).clip(RoundedCornerShape(LocalRadius.current)).background(colors["solid"])
                .clickable { mine.toast = null }.padding(horizontal = 18.dp, vertical = 13.dp).semantics { liveRegion = LiveRegionMode.Polite },
        ) { Words(last, Type.small, colors["on-solid"]) }
    }
}

/** Said only when it isn't connected: when it is, there's nothing to say. */
@Composable
private fun Away(mine: Mine, over: Boolean = false) {
    // a blink while it comes back isn't worth a word
    var show by remember { mutableStateOf(false) }
    LaunchedEffect(mine.status) {
        if (mine.status == Status.On) show = false
        else {
            delay(1_500)
            show = true
        }
    }
    if (!show) return
    // over a page, it needs a ground of its own to be read on
    if (over) Words("Not connected", Type.label, colors["on-solid"], Modifier.padding(4.dp).clip(RoundedCornerShape(50)).background(colors["solid"]).padding(horizontal = 12.dp, vertical = 5.dp))
    else Words("Not connected", Type.label, colors.faint, Modifier.padding(end = 16.dp))
}

@Composable
private fun OnePage(mine: Mine, name: String) {
    // the one fading out may be gone already
    val run = remember(name) { mine.run(name) } ?: return
    BackHandler { mine.back() }
    val view = LocalView.current
    DisposableEffect(run.page.awake) {
        view.keepScreenOn = run.page.awake
        onDispose { view.keepScreenOn = false }
    }
    LaunchedEffect(run.page.ticks) {
        if (!run.page.ticks) return@LaunchedEffect
        val from = run.clock
        var first = -1L
        while (true) withFrameNanos {
            if (first < 0) first = it
            run.clock = from + (it - first) / 1e9
        }
    }
    if (run.page.full) {
        Box(Modifier.fillMaxSize().imePadding()) {
            PageView(run, PaddingValues())
            Box(Modifier.align(Alignment.TopCenter).displayCutoutPadding()) { Away(mine, over = true) }
        }
        return
    }
    val inset = WindowInsets.safeDrawing.asPaddingValues()
    Column(Modifier.fillMaxSize().imePadding()) {
        Row(
            Modifier.fillMaxWidth().statusBarsPadding().padding(start = 8.dp, top = 4.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconTap(Icons.back, "Back") { mine.back() }
            Words(run.page.title, Type.heading, colors.ink, Modifier.weight(1f).padding(start = 4.dp), 1)
            Away(mine)
        }
        val dir = androidx.compose.ui.platform.LocalLayoutDirection.current
        Box(Modifier.weight(1f).padding(start = inset.calculateStartPadding(dir), end = inset.calculateEndPadding(dir)).consumeWindowInsets(WindowInsets.systemBars)) {
            PageView(run, PaddingValues(bottom = WindowInsets.systemBars.asPaddingValues().calculateBottomPadding()))
        }
    }
}

@Composable
private fun Home(mine: Mine) {
    val c = colors
    var asking by remember { mutableStateOf(false) }
    val bars = WindowInsets.safeDrawing.asPaddingValues()
    LazyVerticalGrid(
        GridCells.Adaptive(150.dp),
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(20.dp, bars.calculateTopPadding() + 24.dp, 20.dp, bars.calculateBottomPadding() + 24.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            Row(Modifier.fillMaxWidth().padding(bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Mark(Modifier.weight(1f))
                Away(mine)
            }
        }
        if (mine.pages.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) {
            Column(Modifier.padding(vertical = 32.dp), Arrangement.spacedBy(8.dp)) {
                Words("Nothing here yet", Type.title, c.ink)
                Words("Ask mine on ${mine.computer?.name ?: "your computer"} for something on your phone, like “put a button on my phone that plays my music”. It shows here as soon as it’s made.", Type.body, c.muted)
            }
        }
        items(mine.pages, key = { it.name }) { p ->
            Column(
                Modifier.animateItem().aspectRatio(1.15f).clip(RoundedCornerShape(LocalRadius.current + 4.dp)).background(c.surface)
                    .border(1.dp, c.border, RoundedCornerShape(LocalRadius.current + 4.dp)).clickable { mine.open(p.name) }.padding(16.dp),
                Arrangement.SpaceBetween,
            ) {
                Icon(p.drawing(p.icon) ?: Icons.page, null, Modifier.size(28.dp), tint = c.accentStrong)
                Words(p.title, Type.heading, c.ink, lines = 2)
            }
        }
        item(span = { GridItemSpan(maxLineSpan) }) {
            Column(Modifier.padding(top = 24.dp), Arrangement.spacedBy(10.dp)) {
                when (val s = mine.status) {
                    is Status.Ended -> {
                        Words(s.why, Type.small, c.danger)
                        MineButton("Try again", look = "outline", size = "small") { mine.wake() }
                    }
                    Status.On -> Words("Connected to ${mine.computer?.name}", Type.small, c.faint)
                    else -> Words("Looking for ${mine.computer?.name}. What’s here is as it last was.", Type.small, c.faint)
                }
                if (!asking) MineButton("Disconnect", look = "outline", size = "small") { asking = true }
                else {
                    Words("Disconnect from ${mine.computer?.name}? Its pages and data come off this phone. They stay on the computer.", Type.small, c.ink)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        MineButton("Disconnect", look = "danger", size = "small") { mine.forget() }
                        MineButton("Stay", look = "quiet", size = "small") { asking = false }
                    }
                }
            }
        }
    }
}

@Composable
private fun Mark(modifier: Modifier = Modifier) = Row(modifier.semantics(mergeDescendants = true) { contentDescription = "mine" }) {
    Words("mine", Type.title, colors.ink)
    Words(".", Type.title, colors.accentStrong)
}

@Composable
private fun Connect(mine: Mine) {
    val c = colors
    val status = mine.status
    var found by remember { mutableStateOf(emptyList<Found>()) }
    var typing by remember { mutableStateOf(false) }
    val looking = status !is Status.Waiting && status != Status.Connecting
    // keep looking while this is open: someone may be turning it on right now
    LaunchedEffect(looking) {
        while (looking) {
            val now = withContext(Dispatchers.IO) { find(1_600) }
            if (now.isNotEmpty() || found.isEmpty()) found = now
            delay(400)
        }
    }
    val bars = WindowInsets.safeDrawing.asPaddingValues()
    Column(
        Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(24.dp, bars.calculateTopPadding() + 24.dp, 24.dp, bars.calculateBottomPadding() + 24.dp),
        Arrangement.spacedBy(12.dp),
    ) {
        Mark(Modifier.padding(bottom = 28.dp))
        if (status is Status.Waiting) {
            BackHandler { mine.cancel() }
            Words("Check ${status.name}", Type.title, c.ink)
            Words("mine is asking about this phone there. If it shows the same code, press Connect.", Type.body, c.muted)
            Words("${status.code.take(3)} ${status.code.drop(3)}", Type.display.copy(fontFeatureSettings = "tnum"), c.ink, Modifier.padding(vertical = 20.dp))
            MineButton("Cancel", look = "outline") { mine.cancel() }
            return@Column
        }
        if (status == Status.Connecting) {
            BackHandler { mine.cancel() }
            Words("Connecting", Type.title, c.ink)
            MineButton("Cancel", look = "outline") { mine.cancel() }
            return@Column
        }
        Words(if (found.isEmpty()) "Looking for your computer" else "Connect to your computer", Type.title, c.ink)
        if (status is Status.Ended && status.why.isNotEmpty()) Words(status.why, Type.body, c.danger)
        for (f in found) Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(LocalRadius.current)).background(c.surface).border(1.dp, c.border, RoundedCornerShape(LocalRadius.current))
                .clickable { mine.connect(f) }.padding(18.dp),
            Arrangement.spacedBy(14.dp),
            Alignment.CenterVertically,
        ) {
            Icon(Icons.monitor, null, tint = c.accentStrong)
            Column(Modifier.weight(1f)) {
                Words(f.name, Type.heading, c.ink, lines = 1)
                Words(f.host, Type.small, c.faint)
            }
        }
        Words(
            if (found.isEmpty()) "Open mine on your computer and say “connect my phone”. Both need to be on the same Wi-Fi." else "Tap it, then press Connect there.",
            Type.body,
            c.muted,
        )
        if (!typing) MineButton("Type its address", look = "quiet", size = "small", color = c.muted) { typing = true }
        else Address { host, port -> mine.connect(Found("", host, host, port)) }
    }
}

/** For a network that won't let the two find each other. The address is in mine's Settings, under Phone. */
@Composable
private fun Address(go: (String, Int) -> Unit) {
    val c = colors
    var text by remember { mutableStateOf("") }
    val m = Regex("""\s*([A-Za-z0-9.-]+)(?::(\d{1,5}))?\s*""").matchEntire(text)
    val port = m?.groupValues?.get(2)?.toIntOrNull() ?: PORT
    val ready = m != null && port in 1..65535
    fun send() {
        if (ready) go(m.groupValues[1], port)
    }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        BasicTextField(
            text,
            { text = it },
            Modifier.fillMaxWidth().semantics { contentDescription = "Your computer’s address" },
            singleLine = true,
            textStyle = Type.body.copy(color = c.ink),
            cursorBrush = SolidColor(c.accentStrong),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
            keyboardActions = KeyboardActions(onGo = { send() }),
            decorationBox = { field ->
                Box(
                    Modifier.clip(RoundedCornerShape(LocalRadius.current)).background(c.surface).border(1.dp, c.border, RoundedCornerShape(LocalRadius.current))
                        .defaultMinSize(minHeight = 52.dp).padding(16.dp, 13.dp),
                    Alignment.CenterStart,
                ) {
                    if (text.isEmpty()) Words("192.168.1.20:$PORT", Type.body, c.faint)
                    field()
                }
            },
        )
        MineButton("Connect", enabled = ready) { send() }
    }
}
