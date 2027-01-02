package computer.mine.android

import android.app.Application

class MineApp : Application() {
    /** One for the whole app, so turning the phone or coming back changes nothing. */
    val mine by lazy { Mine(this) }
}
