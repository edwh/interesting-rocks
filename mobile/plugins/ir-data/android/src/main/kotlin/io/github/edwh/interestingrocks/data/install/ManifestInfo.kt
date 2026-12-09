package io.github.edwh.interestingrocks.data.install

/** One downloadable file of the manifest (data.md section 3). */
data class ManifestFile(
    val file: String,
    val bytes: Long,
    val sha256: String,
    val gzipBytes: Long,
    val gzipSha256: String,
) {
    /** The unzipped name in staging: the file name without ".gz". */
    val rawName: String get() = file.removeSuffix(".gz")
}

/** The parts of manifest.json the native steps need. The TypeScript side validates the rest. */
data class ManifestInfo(
    val dataVersion: String,
    val contentHash: String,
    val schemaVersion: Long,
    val pointsFormat: Long,
    val places: Long,
    val db: ManifestFile,
    val points: ManifestFile,
    val pointsRecords: Long,
) {
    /** The SQLite plugin's connection name: `places_` and dataVersion with every character outside [0-9a-z] as `_`. */
    val dbName: String get() = dbNameFor(dataVersion)

    /** The live database file name in the databases folder. */
    val dbFileName: String get() = "${dbName}SQLite.db"

    /** The live points file, relative to the data folder, as active.json writes it. */
    val pointsFile: String get() = "points/places-$dataVersion.pts"

    companion object {
        private val VERSION = Regex("^[0-9A-Za-z][0-9A-Za-z.-]{0,99}$")
        private val FILE = Regex("^[0-9A-Za-z][0-9A-Za-z._-]{0,199}\\.gz$")
        private val HEX64 = Regex("^[0-9a-f]{64}$")

        fun dbNameFor(dataVersion: String): String =
            "places_" + dataVersion.map { if (it in '0'..'9' || it in 'a'..'z') it else '_' }.joinToString("")

        /** Parses and checks the fields the native side uses; anything unsafe or missing is an error. */
        fun parse(json: String): ManifestInfo = from(MiniJson.parseObject(json))

        fun from(m: Map<String, Any?>): ManifestInfo {
            val version = m.str("dataVersion")
            if (!VERSION.matches(version) || version.contains("..")) throw MiniJson.ParseException("dataVersion: not a safe name")
            val hash = m.str("contentHash")
            if (!HEX64.matches(hash)) throw MiniJson.ParseException("contentHash: expected 64 hex")
            val points = m.obj("points")
            return ManifestInfo(
                dataVersion = version,
                contentHash = hash,
                schemaVersion = m.long("schemaVersion"),
                pointsFormat = m.long("pointsFormat"),
                places = m.obj("counts").long("places"),
                db = file(m.obj("db"), "db"),
                points = file(points, "points"),
                pointsRecords = points.long("records"),
            )
        }

        private fun file(m: Map<String, Any?>, what: String): ManifestFile {
            val name = m.str("file")
            if (!FILE.matches(name) || name.contains("..")) throw MiniJson.ParseException("$what.file: not a safe .gz name")
            val f = ManifestFile(name, m.long("bytes"), m.str("sha256"), m.long("gzipBytes"), m.str("gzipSha256"))
            if (!HEX64.matches(f.sha256) || !HEX64.matches(f.gzipSha256)) throw MiniJson.ParseException("$what: expected 64 hex hashes")
            if (f.bytes < 0 || f.gzipBytes <= 0) throw MiniJson.ParseException("$what: bad sizes")
            return f
        }
    }
}
