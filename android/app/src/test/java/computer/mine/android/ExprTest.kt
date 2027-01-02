package computer.mine.android

import computer.mine.android.page.Lookup
import computer.mine.android.page.arr
import computer.mine.android.page.checkText
import computer.mine.android.page.fillText
import computer.mine.android.page.obj
import computer.mine.android.page.parseJson
import computer.mine.android.page.toJson
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The page language, against the same cases the computer's side is held to (desktop/test/expr.test.ts). */
class ExprTest {
    private val spec = parseJson(File(System.getProperty("spec"), "mobile-expressions.json").readText()).obj()

    @Test
    fun agreesWithTheComputer() {
        val scope = spec["scope"].obj()
        val cases = spec["cases"].arr()
        assertTrue(cases.size > 40)
        for (c in cases) {
            val (text, want) = c.arr()
            assertEquals(text as String, toJson(want), toJson(fillText(text, Lookup { scope[it] })))
        }
    }

    @Test
    fun refusesWhatDoesNotParse() {
        for (text in spec["broken"].arr()) assertTrue("$text", runCatching { checkText(text as String) }.isFailure)
    }
}
