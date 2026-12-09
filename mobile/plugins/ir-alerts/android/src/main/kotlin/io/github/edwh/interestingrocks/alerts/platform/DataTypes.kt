package io.github.edwh.interestingrocks.alerts.platform

import java.io.File

/** Why the data could not be used (alerts.md 5.3, 5.4). `wire` is the plugin's error code. */
enum class DataProblem(val wire: String) {
    /** A file the pointer names is not there, or cannot be read. */
    MISSING("DATA_MISSING"),

    /** The two files, or a file and what the app said, are not the same data version. */
    MISMATCH("DATA_MISMATCH"),

    /** A format or schema this code does not read, or a file that is damaged. */
    UNSUPPORTED("DATA_UNSUPPORTED"),

    /** The app has not told the plugin where the files are. */
    NOT_READY("DATA_NOT_READY"),
}

/** `detail` is a short stable code such as `magic` or `content_hash`; it never holds a path or a position. */
class DataException(val problem: DataProblem, val detail: String, cause: Throwable? = null) :
    Exception("${problem.wire}: $detail", cause) {
    /** What the diagnostics ring records for it. */
    val diagCode: String get() = "data_${detail}"
}

/** One version of active.json (data.md 11.2): what the alert code reads each time it wakes. */
data class ActiveVersion(
    val dataVersion: String,
    val contentHash: String,
    val schemaVersion: Int,
    val pointsFormat: Int,
    /** For example `places_2026_11_30_0_286e0343`; the file is `<databases>/<dbName>SQLite.db`. */
    val dbName: String,
    /** Relative to the data folder, for example `points/places-2026-11-30.0.286e0343.pts`. */
    val pointsFile: String,
    val photoBase: String?,
)

/** What `setDataFiles` stored in `meta` (alerts.md 5.2). */
data class StoredDataFiles(val pointsPath: String, val placesPath: String, val dataVersion: String, val contentHash: String)

/** The two live files and what they must be. */
data class DataFiles(
    val pointsFile: File,
    val placesDb: File,
    val dataVersion: String,
    val contentHash: String,
    val photoBase: String?,
    val source: Source,
) {
    enum class Source { ACTIVE_POINTER, STORED }
}
