package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.Fixtures
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The debug hooks exist only in the debug source set (alerts.md 11): the main source set, the main manifest and the release
 * source set have none of them. These read the sources, so they hold in either variant; the release variant's own proof is
 * `ReleaseVariantHasNoDebugHooksTest` in `src/testRelease`.
 */
class DebugHooksAbsentTest {
    private val module = "mobile/plugins/ir-alerts/android/src"
    private val pkg = "io/github/edwh/interestingrocks/alerts"

    private fun sources(set: String): List<File> =
        Fixtures.file("$module/$set").walkTopDown().filter { it.isFile && (it.extension == "kt" || it.extension == "xml") }.toList()

    private val hookNames = listOf("DebugReceiver", "DebugBuild", "DebugHooks")

    @Test
    fun `JV-DBGFREE-01 no hook class is declared in the main source set REQ-12`() {
        for (f in sources("main")) {
            val text = f.readText()
            for (n in hookNames) {
                assertFalse("${f.name} declares $n", Regex("(class|object|interface)\\s+$n\\b").containsMatchIn(text))
            }
            assertFalse("${f.name} has a file named like a hook", f.nameWithoutExtension in hookNames)
        }
    }

    @Test
    fun `JV-DBGFREE-02 nothing in main refers to the receiver by name, and the manifest has no debug component REQ-12`() {
        for (f in sources("main")) {
            assertFalse(f.name, f.readText().contains("DebugReceiver"))
        }
        val manifest = Fixtures.text("$module/main/AndroidManifest.xml")
        assertFalse(manifest.contains("debug."))
        assertFalse(manifest.contains("DUMP"))
    }

    @Test
    fun `JV-DBGFREE-03 the only door from main to the hooks is the empty object and the constant REQ-12`() {
        val users = sources("main").filter { it.extension == "kt" && it.readText().contains("alerts.debug.") }.map { it.name }.toSet()
        assertEquals(setOf("IrAlertsPlugin.kt", "AlertRuntime.kt", "PluginHandlers.kt"), users)
        val handlerUse = Fixtures.text("$module/main/kotlin/$pkg/platform/PluginHandlers.kt")
        assertTrue(Regex("import io\\.github\\.edwh\\.interestingrocks\\.alerts\\.debug\\.DebugBuild\\b").containsMatchIn(handlerUse))
        assertFalse(handlerUse.contains("DebugHooks"))
    }

    @Test
    fun `JV-DBGFREE-04 the release source set has the constant false and an empty object, and no receiver REQ-12`() {
        val release = sources("release")
        assertEquals(setOf("DebugBuild.kt", "DebugHooks.kt"), release.map { it.name }.toSet())
        val build = release.single { it.name == "DebugBuild.kt" }.readText()
        assertTrue(build.contains("const val ENABLED = false"))
        val hooks = release.single { it.name == "DebugHooks.kt" }.readText()
        assertFalse(hooks.contains("BroadcastReceiver"))
        assertFalse(hooks.contains("INJECT_FIX"))
        assertTrue("an empty object has one do-nothing function", Regex("fun ").findAll(hooks).count() == 1)
        assertTrue(release.none { it.extension == "xml" })
    }

    @Test
    fun `JV-DBGFREE-05 the debug source set has the constant true, the receiver and the manifest entry REQ-12`() {
        val debug = sources("debug")
        assertTrue(debug.single { it.name == "DebugBuild.kt" }.readText().contains("const val ENABLED = true"))
        assertTrue(debug.any { it.name == "DebugReceiver.kt" })
        assertTrue(debug.any { it.name == "AndroidManifest.xml" })
    }

    @Test
    fun `JV-DBGFREE-06 the debug build says it is a debug build, here and only here REQ-12`() {
        assertTrue(io.github.edwh.interestingrocks.alerts.debug.DebugBuild.ENABLED == (this::class.java.classLoader.getResource("io/github/edwh/interestingrocks/alerts/debug/DebugReceiver.class") != null))
    }
}
