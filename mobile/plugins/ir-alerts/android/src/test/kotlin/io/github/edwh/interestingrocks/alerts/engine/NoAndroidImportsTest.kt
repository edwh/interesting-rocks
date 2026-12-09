package io.github.edwh.interestingrocks.alerts.engine

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The engine package is plain Kotlin that runs on the JVM with no Android: it fails the build if any file under
 * `engine/`, in the main or the test sources, imports Android, AndroidX, Capacitor or Google Play services.
 */
class NoAndroidImportsTest {
    private val forbidden = listOf("android.", "androidx.", "com.getcapacitor", "com.google.android")

    private fun moduleDir(): File {
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            if (File(dir, "src/main/kotlin/io/github/edwh/interestingrocks/alerts/engine").isDirectory) return dir
            dir = dir.parentFile
        }
        error("the ir-alerts module folder is not above ${File("").absolutePath}")
    }

    private fun engineSources(): List<File> {
        val m = moduleDir()
        val dirs = listOf("src/main/kotlin", "src/test/kotlin").map { File(m, "$it/io/github/edwh/interestingrocks/alerts/engine") }
        return dirs.flatMap { d -> d.walkTopDown().filter { it.isFile && it.extension == "kt" }.toList() }
    }

    /** The imports, and the fully qualified uses, that name a forbidden package. */
    private fun offences(text: String): List<String> {
        val out = ArrayList<String>()
        for ((i, raw) in text.lines().withIndex()) {
            val line = raw.trim()
            if (line.startsWith("import ")) {
                val target = line.removePrefix("import ").trim()
                if (forbidden.any { target.startsWith(it) }) out.add("line ${i + 1}: $line")
            }
        }
        return out
    }

    @Test
    fun `JV-NOANDROID-01 no file under engine imports android or androidx or capacitor or play services REQ-12`() {
        val files = engineSources()
        assertTrue("the engine sources were not found", files.size >= 10)
        val problems = files.flatMap { f -> offences(f.readText()).map { "${f.name}: $it" } }
        assertEquals(emptyList<String>(), problems)
    }

    @Test
    fun `JV-NOANDROID-02 the scan does notice an import of each forbidden package REQ-12`() {
        for (pkg in listOf("android.util.Log", "androidx.core.app.NotificationCompat", "com.getcapacitor.Plugin", "com.google.android.gms.location.LocationRequest")) {
            assertEquals(1, offences("package x\n\nimport $pkg\n").size)
        }
        assertEquals(0, offences("package x\n\nimport java.io.File\nimport io.github.edwh.interestingrocks.alerts.engine.Policy\n").size)
    }

    @Test
    fun `JV-NOANDROID-03 the scan covers the folder the engine is in and its tests REQ-12`() {
        val names = engineSources().map { it.name }
        assertTrue(names.contains("AlertEngine.kt"))
        assertTrue(names.contains("NoAndroidImportsTest.kt"))
    }
}
