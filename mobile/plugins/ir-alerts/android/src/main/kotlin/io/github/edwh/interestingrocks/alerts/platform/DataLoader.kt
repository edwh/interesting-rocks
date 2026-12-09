package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.PointsFile
import java.io.Closeable

/** The two files of one data version, open and checked together. Closing it closes the database. */
class LoadedData(
    val index: PointsFile,
    val directory: PlacesDb,
    val files: DataFiles,
    /** The address a relative photo address resolves against: the pointer's, else the database's own meta row. */
    val photoBase: String?,
) : Closeable {
    override fun close() {
        directory.close()
    }
}

/** Opens the points file and the places database and checks they belong together (alerts.md 5.3). */
object DataLoader {
    /**
     * Checks, in order: the points file's own layout and, when given, that `files.contentHash` is its hash; the
     * database's application id and schema version; that the database's `data_version` and `content_hash` are the
     * ones expected; that both know the same number of layers; and that the first points record's row exists in the
     * database (the one test lookup of alerts.md 5.4).
     *
     * @throws DataException with `MISSING`, `MISMATCH` or `UNSUPPORTED`; nothing stays open on failure.
     */
    fun load(files: DataFiles): LoadedData {
        val points = PointsLoader.load(files.pointsFile, files.dataVersion, files.contentHash)
        val db = PlacesDb.open(files.placesDb)
        try {
            if (db.meta("data_version") != files.dataVersion) throw DataException(DataProblem.MISMATCH, "data_version")
            if (!files.contentHash.equals(db.meta("content_hash"), ignoreCase = true)) throw DataException(DataProblem.MISMATCH, "content_hash")
            if (db.layers().size != points.layerCount) throw DataException(DataProblem.MISMATCH, "layer_count")
            if (points.recordCount > 0 && db.place(points.nAt(0)) == null) throw DataException(DataProblem.MISMATCH, "first_record")
            return LoadedData(points, db, files, files.photoBase ?: db.photoBase)
        } catch (e: Throwable) {
            db.close()
            throw e
        }
    }
}
