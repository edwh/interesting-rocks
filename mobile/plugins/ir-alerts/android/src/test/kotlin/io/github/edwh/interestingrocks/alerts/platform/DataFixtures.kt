package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.Fixtures
import io.github.edwh.interestingrocks.alerts.engine.Json
import java.io.File
import java.util.zip.GZIPInputStream

/**
 * The places fixture dataset built by `make data-fixture` (build/fixture-data/v1: a manifest, a gzipped places database
 * and a gzipped points file of 267 places), unpacked into folders laid out as data.md 11.2 says they are on a phone.
 */
object DataFixtures {
    /** Read from the manifest, whose version and hash change with every change to the fixture's places. */
    private val manifest: Map<String, Any?> by lazy { Json.obj(Fixtures.json("build/fixture-data/v1/manifest.json")) }
    val DATA_VERSION: String by lazy { Json.str(manifest["dataVersion"]) }
    val CONTENT_HASH: String by lazy { Json.str(manifest["contentHash"]) }
    val DB_NAME: String by lazy { "places_" + DATA_VERSION.replace(Regex("[^A-Za-z0-9]"), "_") }
    val POINTS_FILE: String by lazy { "points/places-$DATA_VERSION.pts" }
    val PHOTO_BASE: String by lazy { Json.str(manifest["photoBase"]) }
    const val PLACE_COUNT = 267
    const val LAYER_COUNT = 18

    class Installed(val dataDir: File, val dbDir: File) {
        val pointsFile: File get() = File(dataDir, POINTS_FILE)
        val dbFile: File get() = File(dbDir, "${DB_NAME}SQLite.db")
        val activeFile: File get() = File(dataDir, "active.json")
    }

    private fun source(): File {
        val dir = Fixtures.file("build/fixture-data/v1")
        check(dir.isDirectory) { "the fixture dataset is not built: run `make data-fixture` (looked in $dir)" }
        return dir
    }

    private fun gunzip(from: File, to: File) {
        to.parentFile!!.mkdirs()
        GZIPInputStream(from.inputStream()).use { input -> to.outputStream().use { input.copyTo(it) } }
    }

    fun activeJson(
        dbName: String = DB_NAME,
        pointsFile: String = POINTS_FILE,
        dataVersion: String = DATA_VERSION,
        contentHash: String = CONTENT_HASH,
        schemaVersion: Int = 1,
        pointsFormat: Int = 1,
        photoBase: String? = PHOTO_BASE,
    ): String {
        val pb = if (photoBase == null) "null" else "\"$photoBase\""
        return """{ "format": 1, "current": { "dataVersion": "$dataVersion", "dataDate": "2026-11-30", "revision": 0,
            "contentHash": "$contentHash", "schemaVersion": $schemaVersion, "pointsFormat": $pointsFormat, "foldVersion": 1,
            "dbName": "$dbName", "pointsFile": "$pointsFile", "photoBase": $pb, "places": $PLACE_COUNT,
            "installedAt": 1796713200000, "source": "asset" }, "previous": null, "healthyStarts": 0 }"""
    }

    /** Unpacks both files under `root` (`nb/data` and `databases`) and writes active.json. */
    fun install(root: File, writeActive: Boolean = true): Installed {
        val src = source()
        val inst = Installed(File(root, "nb/data"), File(root, "databases"))
        gunzip(File(src, "places-$DATA_VERSION.db.gz"), inst.dbFile)
        gunzip(File(src, "places-$DATA_VERSION.pts.gz"), inst.pointsFile)
        if (writeActive) inst.activeFile.writeText(activeJson())
        return inst
    }
}
