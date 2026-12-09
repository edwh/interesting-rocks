package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.Fixtures
import java.io.File
import java.util.zip.GZIPInputStream

/**
 * The places fixture dataset built by `make data-fixture` (build/fixture-data/v1: a manifest, a gzipped places database
 * and a gzipped points file of 267 places), unpacked into folders laid out as data.md 11.2 says they are on a phone.
 */
object DataFixtures {
    const val DATA_VERSION = "2026-11-30.0.6c13c002"
    const val CONTENT_HASH = "6c13c00295ec40bb3e3af57648786f1fd9230d43865a8dc2a842774f13522a0c"
    const val DB_NAME = "places_2026_11_30_0_6c13c002"
    const val POINTS_FILE = "points/places-2026-11-30.0.6c13c002.pts"
    const val PHOTO_BASE = "https://edwh.github.io/interesting-rocks/"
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
