package computer.mine.android.ui

import computer.mine.android.page.lucide

/** The few icons the app's own screens use (Lucide, ISC). A page's icons come with the page. */
object Icons {
    val back by lazy { lucide("arrow-left", listOf("m12 19-7-7 7-7", "M19 12H5")) }
    val monitor by lazy { lucide("monitor", listOf("M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z", "M8 21h8", "M12 17v4")) }
    val page by lazy { lucide("square", listOf("M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z")) }
    val image by lazy { lucide("image", listOf("M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z", "M7 9a2 2 0 1 0 4 0a2 2 0 1 0-4 0", "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21")) }
}
