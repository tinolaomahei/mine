package computer.mine.android

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.SystemBarStyle
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.core.content.IntentCompat
import computer.mine.android.ui.App
import computer.mine.android.ui.MineTheme
import computer.mine.android.ui.isDark

class MainActivity : ComponentActivity() {
    private val mine get() = (application as MineApp).mine

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val motor = if (Build.VERSION.SDK_INT >= 31) getSystemService(VibratorManager::class.java).defaultVibrator else @Suppress("DEPRECATION") getSystemService(Vibrator::class.java)
        mine.buzz = { strength ->
            motor.vibrate(
                if (Build.VERSION.SDK_INT >= 29) VibrationEffect.createPredefined(when (strength) {
                    "light" -> VibrationEffect.EFFECT_TICK
                    "strong" -> VibrationEffect.EFFECT_HEAVY_CLICK
                    else -> VibrationEffect.EFFECT_CLICK
                })
                else VibrationEffect.createOneShot(if (strength == "light") 10 else if (strength == "strong") 35 else 20, VibrationEffect.DEFAULT_AMPLITUDE),
            )
        }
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
        // opened again from recents, or put back by the system, it still has what it was first opened with
        if (savedInstanceState == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) shared(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        shared(intent)
    }

    private fun shared(intent: Intent) {
        val uris = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            else -> return
        }
        if (uris.isNotEmpty()) mine.share(uris)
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
