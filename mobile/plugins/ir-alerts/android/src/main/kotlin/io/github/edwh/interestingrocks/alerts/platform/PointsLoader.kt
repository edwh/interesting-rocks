package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.PointsFile
import io.github.edwh.interestingrocks.alerts.engine.PointsFormatException
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer

/** Reads the whole points file into a heap buffer (about 2 MB for 120,000 places) for the engine's reader. */
object PointsLoader {
    /**
     * @throws DataException `MISSING` when there is no such file or it cannot be read, `MISMATCH` when `contentHash` is not
     * the file's, `UNSUPPORTED` for any other refusal of the reader (its code is the detail).
     */
    fun load(file: File, dataVersion: String, contentHash: String?): PointsFile {
        if (!file.isFile) throw DataException(DataProblem.MISSING, "points_missing")
        val bytes = try {
            file.readBytes()
        } catch (e: IOException) {
            throw DataException(DataProblem.MISSING, "points_unreadable", e)
        }
        try {
            return PointsFile(ByteBuffer.wrap(bytes), dataVersion, contentHash)
        } catch (e: PointsFormatException) {
            val problem = if (e.code == "content_hash") DataProblem.MISMATCH else DataProblem.UNSUPPORTED
            throw DataException(problem, e.code, e)
        } catch (e: RuntimeException) {
            throw DataException(DataProblem.UNSUPPORTED, "points_damaged", e)
        }
    }
}
