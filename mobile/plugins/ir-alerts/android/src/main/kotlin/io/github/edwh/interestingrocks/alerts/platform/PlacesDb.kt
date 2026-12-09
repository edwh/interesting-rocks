package io.github.edwh.interestingrocks.alerts.platform

import android.database.DatabaseUtils
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteException
import io.github.edwh.interestingrocks.alerts.engine.LayerInfo
import io.github.edwh.interestingrocks.alerts.engine.PhotoInfo
import io.github.edwh.interestingrocks.alerts.engine.PlaceDirectory
import io.github.edwh.interestingrocks.alerts.engine.PlaceInfo
import java.io.Closeable
import java.io.File

/**
 * The engine's [PlaceDirectory] over the places database (data.md section 1), opened read-only with Android's own SQLite.
 * The file is never written, and because its journal mode is not WAL a read-only open leaves no side files.
 */
class PlacesDb private constructor(private val db: SQLiteDatabase) : PlaceDirectory, Closeable {
    private val layerList: List<LayerInfo> by lazy {
        db.rawQuery("SELECT idx, key, name, curated FROM layers ORDER BY idx", null).use { c ->
            val out = ArrayList<LayerInfo>()
            while (c.moveToNext()) out.add(LayerInfo(c.getInt(0), c.getString(1), c.getString(2), c.getInt(3) != 0))
            out
        }
    }

    val isReadOnly: Boolean get() = db.isReadOnly

    val applicationId: Int get() = DatabaseUtils.longForQuery(db, "PRAGMA application_id", null).toInt()

    val schemaVersion: Int get() = db.version

    fun meta(key: String): String? =
        db.rawQuery("SELECT value FROM meta WHERE key = ?", arrayOf(key)).use { if (it.moveToFirst()) it.getString(0) else null }

    /** The address a relative photo `src` resolves against, or null. */
    val photoBase: String? get() = meta("photo_base")

    override fun layers(): List<LayerInfo> = layerList

    override fun place(n: Int): PlaceInfo? =
        db.rawQuery("SELECT id, name, kind, layer, lat5, lon5 FROM places WHERE n = ?", arrayOf(n.toString())).use { c ->
            if (c.moveToFirst()) PlaceInfo(n, c.getString(0), c.getString(1), if (c.isNull(2)) null else c.getString(2), c.getInt(3), c.getInt(4), c.getInt(5)) else null
        }

    override fun nOfIds(ids: Collection<String>): Map<String, Int> {
        val out = LinkedHashMap<String, Int>()
        for (chunk in ids.toList().chunked(BATCH)) {
            val marks = chunk.joinToString(",") { "?" }
            db.rawQuery("SELECT id, n FROM places WHERE id IN ($marks)", chunk.toTypedArray()).use { c ->
                while (c.moveToNext()) out[c.getString(0)] = c.getInt(1)
            }
        }
        return out
    }

    override fun photo(n: Int): PhotoInfo? =
        db.rawQuery("SELECT src, page, licence, artist FROM photos WHERE n = ? AND pos = 0", arrayOf(n.toString())).use { c ->
            if (c.moveToFirst()) PhotoInfo(c.getString(0), c.getString(1), c.getString(2), c.getString(3)) else null
        }

    override fun close() {
        db.close()
    }

    companion object {
        /** At most this many ids in one SQL statement (alerts.md 5.1). */
        const val BATCH = 500
        const val APPLICATION_ID = 0x49524B53
        val SUPPORTED_SCHEMAS: Set<Int> = setOf(1)

        /**
         * @throws DataException `MISSING` for no such file, `UNSUPPORTED` when it is not a database, has another
         * application id, or a schema version this code does not read.
         */
        fun open(file: File, supportedSchemas: Set<Int> = SUPPORTED_SCHEMAS): PlacesDb {
            if (!file.isFile) throw DataException(DataProblem.MISSING, "places_missing")
            val raw = try {
                SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READONLY or SQLiteDatabase.NO_LOCALIZED_COLLATORS)
            } catch (e: SQLiteException) {
                throw DataException(DataProblem.UNSUPPORTED, "places_open", e)
            }
            val p = PlacesDb(raw)
            try {
                if (p.applicationId != APPLICATION_ID) throw DataException(DataProblem.UNSUPPORTED, "places_application_id")
                if (p.schemaVersion !in supportedSchemas) throw DataException(DataProblem.UNSUPPORTED, "places_schema")
            } catch (e: SQLiteException) {
                p.close()
                throw DataException(DataProblem.UNSUPPORTED, "places_open", e)
            } catch (e: DataException) {
                p.close()
                throw e
            }
            return p
        }
    }
}
