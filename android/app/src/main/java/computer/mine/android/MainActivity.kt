package computer.mine.android

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.HapticFeedbackConstants
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.SystemBarStyle
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import computer.mine.android.ui.App
import computer.mine.android.ui.MineTheme
import computer.mine.android.ui.isDark

class MainActivity : ComponentActivity() {
    private val mine get() = (application as MineApp).mine

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        mine.buzz = { window.decorView.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS) }
        mine.browse = { url ->
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)) }
                .onFailure { mine.toast = "Nothing on this phone opens that link." }
        }
        setContent {
            val dark = isDark(mine.look)
            // the status bar follows mine's theme, which may not be the phone's
            LaunchedEffect(dark) {
                val none = Color.Transparent.toArgb()
                val bar = if (dark) SystemBarStyle.dark(none) else SystemBarStyle.light(none, none)
                enableEdgeToEdge(bar, bar)
            }
            MineTheme(mine.look) { App(mine) }
        }
    }

    override fun onStart() {
        super.onStart()
        mine.wake()
    }

    override fun onStop() {
        super.onStop()
        mine.rest()
    }

    override fun onDestroy() {
        // the window these speak to is going
        if (isFinishing) {
            mine.buzz = {}
            mine.browse = {}
        }
        super.onDestroy()
    }
}
