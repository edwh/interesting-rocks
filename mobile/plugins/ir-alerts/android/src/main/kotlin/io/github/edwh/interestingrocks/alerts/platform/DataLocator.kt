package io.github.edwh.interestingrocks.alerts.platform

import java.io.File
import java.io.IOException

/** The folders the plugin may be told about: `setDataFiles` accepts a path only when its canonical form is inside one. */
class AllowedRoots(roots: List<File>) {
    private val canonical: List<File> = roots.mapNotNull { r -> try { r.canonicalFile } catch (e: IOException) { null } }

    /** True for an absolute path that, once links and `..` are resolved, lies strictly inside one of the folders. */
    fun allows(path: String): Boolean {
        if (path.isEmpty()) return false
        val f = File(path)
        if (!f.isAbsolute) return false
        val c = try { f.canonicalFile } catch (e: IOException) { return false }
        return canonical.any { r -> c.path.startsWith(r.path + File.separator) }
    }
}

/**
 * Finds the live files each time the service wakes (data.md 11.2: the pointer is read afresh, never cached across an
 * update). The pointer `active.json` is the first authority; the paths the app stored with `setDataFiles` are the
 * fallback when there is no usable pointer or its files are gone.
 */
class DataLocator(
    private val dataDir: File,
    private val dbDir: File,
    private val roots: AllowedRoots,
    private val parseActive: (String) -> ActiveVersion?,
) {
    /** @throws DataException `MISSING` when neither the pointer nor the stored paths lead to both files. */
    fun locate(stored: StoredDataFiles?): DataFiles =
        fromPointer() ?: stored?.let { fromStored(it) } ?: throw DataException(DataProblem.MISSING, "missing")

    private fun fromPointer(): DataFiles? {
        val active = File(dataDir, "active.json")
        val text = try {
            if (active.isFile) active.readText(Charsets.UTF_8) else null
        } catch (e: IOException) {
            null
        } ?: return null
        val v = try { parseActive(text) } catch (e: RuntimeException) { null } ?: return null
        if (!DB_NAME.matches(v.dbName) || !POINTS_FILE.matches(v.pointsFile) || v.pointsFile.contains("..")) return null
        val points = File(dataDir, v.pointsFile)
        val db = File(dbDir, "${v.dbName}SQLite.db")
        if (!points.isFile || !db.isFile) return null
        return DataFiles(points, db, v.dataVersion, v.contentHash, v.photoBase, DataFiles.Source.ACTIVE_POINTER)
    }

    private fun fromStored(s: StoredDataFiles): DataFiles? {
        if (!roots.allows(s.pointsPath) || !roots.allows(s.placesPath)) return null
        val points = File(s.pointsPath)
        val db = File(s.placesPath)
        if (!points.isFile || !db.isFile) return null
        return DataFiles(points, db, s.dataVersion, s.contentHash, null, DataFiles.Source.STORED)
    }

    private companion object {
        // The same shapes the installer writes (mobile/plugins/ir-data), so a name from any other source is not followed.
        val DB_NAME = Regex("^places_[0-9a-z_]+$")
        val POINTS_FILE = Regex("^points/[0-9A-Za-z][0-9A-Za-z._-]*\\.pts$")
    }
}
