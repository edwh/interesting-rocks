package io.github.edwh.interestingrocks.alerts.engine

import java.io.File
import java.nio.ByteBuffer

/**
 * Finds the shared fixture files of the repository by walking up from the working directory (the module folder
 * under Gradle) to the folder that holds `core/fixtures/alerts/index.json`. Nothing is copied.
 */
object Fixtures {
    val root: File by lazy {
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            if (File(dir, "core/fixtures/alerts/index.json").isFile) return@lazy dir
            dir = dir.parentFile
        }
        error("the repository root (the folder with core/fixtures/alerts/index.json) is not above ${File("").absolutePath}")
    }

    fun file(relative: String): File = File(root, relative)

    fun text(relative: String): String = file(relative).readText(Charsets.UTF_8)

    fun json(relative: String): Any? = Json.parse(text(relative))

    /** A fixture of hex byte pairs separated by white space, as the .hex files are. */
    fun hexBytes(relative: String): ByteArray {
        val parts = text(relative).split(Regex("\\s+")).filter { it.isNotEmpty() }
        return ByteArray(parts.size) { parts[it].toInt(16).toByte() }
    }

    fun buffer(bytes: ByteArray): ByteBuffer = ByteBuffer.wrap(bytes)
}
