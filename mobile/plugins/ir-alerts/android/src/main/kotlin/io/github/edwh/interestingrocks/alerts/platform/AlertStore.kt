package io.github.edwh.interestingrocks.alerts.platform

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import io.github.edwh.interestingrocks.alerts.engine.AlertKind
import io.github.edwh.interestingrocks.alerts.engine.AlertModel
import io.github.edwh.interestingrocks.alerts.engine.FiredEntry
import io.github.edwh.interestingrocks.alerts.engine.PersistedEngineState
import io.github.edwh.interestingrocks.alerts.engine.StateOp
import org.json.JSONArray
import org.json.JSONObject

/**
 * The native store, `ir-alerts.db` (alerts.md section 10), over Android's own SQLite with write-ahead logging.
 * Every operation that the design calls one transaction is one transaction. The store reads no clock and makes no
 * random id: callers pass the times and the row ids in, so every test can fix them.
 *
 * Meant for the engine thread (alerts.md 3.4); SQLite itself would also serialise writers from other threads.
 */
class AlertStore(
    context: Context,
    name: String? = DB_NAME,
    private val migrations: List<List<String>> = Migrations.ALL,
    private val hook: StoreHook? = null,
) : SQLiteOpenHelper(context, name, null, migrations.size) {
    override fun onConfigure(db: SQLiteDatabase) {
        db.enableWriteAheadLogging()
    }

    override fun onCreate(db: SQLiteDatabase) {
        for (step in migrations) for (sql in step) db.execSQL(sql)
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        for (i in oldVersion until newVersion) for (sql in migrations[i]) db.execSQL(sql)
    }

    /** Runs `body` in one transaction and commits it, after giving a test the chance to die just before the commit. */
    private fun <T> tx(point: String, body: (SQLiteDatabase) -> T): T {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val result = body(db)
            hook?.at("$point.before_commit")
            db.setTransactionSuccessful()
            return result
        } finally {
            db.endTransaction()
        }
    }

    // ---- meta ----

    fun getMeta(key: String): String? =
        readableDatabase.rawQuery("SELECT value FROM meta WHERE key = ?", arrayOf(key)).use { if (it.moveToFirst()) it.getString(0) else null }

    fun putMeta(key: String, value: String) = putMetaAll(mapOf(key to value))

    /** All the values or none. */
    fun putMetaAll(values: Map<String, String>) {
        tx("meta") { db -> for ((k, v) in values) putMetaIn(db, k, v) }
    }

    private fun putMetaIn(db: SQLiteDatabase, key: String, value: String) {
        db.execSQL("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)", arrayOf<Any>(key, value))
    }

    fun deleteMeta(key: String) {
        tx("meta") { db -> db.execSQL("DELETE FROM meta WHERE key = ?", arrayOf<Any>(key)) }
    }

    // ---- told places and the alert log ----

    /** The meaning of each operation is that of `StateOps.applyOp`; every one can be applied again with no further effect. */
    private fun applyOpsIn(db: SQLiteDatabase, ops: List<StateOp>) {
        for (op in ops) {
            when (op) {
                is StateOp.Fire -> db.execSQL(
                    "INSERT OR REPLACE INTO fired(place_id, fired_ms, rearm_ms, left, lat5, lon5, radius_m) VALUES (?, ?, ?, 0, ?, ?, ?)",
                    arrayOf<Any>(op.placeId, op.firedMs, op.rearmMs, op.lat5, op.lon5, op.radiusM),
                )
                is StateOp.Left -> db.execSQL("UPDATE fired SET left = 1 WHERE place_id = ?", arrayOf<Any>(op.placeId))
                is StateOp.Rearm -> db.execSQL("UPDATE fired SET rearm_ms = ? WHERE place_id = ?", arrayOf<Any>(op.rearmMs, op.placeId))
                is StateOp.Forget -> db.execSQL("DELETE FROM fired WHERE place_id = ?", arrayOf<Any>(op.placeId))
                is StateOp.Log -> db.execSQL(
                    "INSERT INTO alert_log(at_ms) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM alert_log WHERE at_ms = ?)",
                    arrayOf<Any>(op.atMs, op.atMs),
                )
                is StateOp.PruneLog -> db.execSQL("DELETE FROM alert_log WHERE at_ms < ?", arrayOf<Any>(op.beforeMs))
            }
        }
    }

    /** One transaction for the whole list. */
    fun applyOps(ops: List<StateOp>) {
        tx("ops") { db -> applyOpsIn(db, ops) }
    }

    /** Entries by place id and the alert log ascending: the shape `AlertEngine.reload` takes. */
    fun loadEngineState(): PersistedEngineState {
        val db = readableDatabase
        val fired = db.rawQuery("SELECT place_id, fired_ms, rearm_ms, left, lat5, lon5, radius_m FROM fired ORDER BY place_id", null).use { c ->
            val out = ArrayList<FiredEntry>()
            while (c.moveToNext()) out.add(FiredEntry(c.getString(0), c.getLong(1), c.getLong(2), c.getInt(3) != 0, c.getInt(4), c.getInt(5), c.getInt(6)))
            out
        }
        val log = db.rawQuery("SELECT at_ms FROM alert_log ORDER BY at_ms", null).use { c ->
            val out = ArrayList<Long>()
            while (c.moveToNext()) out.add(c.getLong(0))
            out
        }
        return PersistedEngineState(fired, log)
    }

    // ---- marks (the mirror of the page's visited, wanted and hidden lists) ----

    private fun setBit(db: SQLiteDatabase, ids: Collection<String>, bit: Int) {
        val insert = db.compileStatement("INSERT OR IGNORE INTO marks(place_id, bits) VALUES (?, 0)")
        val update = db.compileStatement("UPDATE marks SET bits = bits | $bit WHERE place_id = ?")
        try {
            for (id in ids) {
                insert.bindString(1, id)
                insert.executeInsert()
                update.bindString(1, id)
                update.executeUpdateDelete()
            }
        } finally {
            insert.close()
            update.close()
        }
    }

    private fun clearBit(db: SQLiteDatabase, ids: Collection<String>, bit: Int) {
        val update = db.compileStatement("UPDATE marks SET bits = bits & ~$bit WHERE place_id = ?")
        try {
            for (id in ids) {
                update.bindString(1, id)
                update.executeUpdateDelete()
            }
        } finally {
            update.close()
        }
    }

    /**
     * Applies replace, then add, then remove. A replace of the visited list keeps every visited mark that still has an
     * outbox row the page has not acknowledged (alerts.md 7.4): the page's own list cannot hold a visit made from a
     * notification while the app was closed.
     */
    fun setMarks(change: MarksChange): MarkCounts =
        tx("marks") { db ->
            change.replace?.let { r ->
                r.visited?.let { ids ->
                    db.execSQL("UPDATE marks SET bits = bits & ~$BIT_VISITED WHERE (bits & $BIT_VISITED) != 0 AND place_id NOT IN (SELECT place_id FROM outbox)")
                    setBit(db, ids, BIT_VISITED)
                }
                r.wanted?.let { ids ->
                    db.execSQL("UPDATE marks SET bits = bits & ~$BIT_WANTED WHERE (bits & $BIT_WANTED) != 0")
                    setBit(db, ids, BIT_WANTED)
                }
                r.hidden?.let { ids ->
                    db.execSQL("UPDATE marks SET bits = bits & ~$BIT_HIDDEN WHERE (bits & $BIT_HIDDEN) != 0")
                    setBit(db, ids, BIT_HIDDEN)
                }
            }
            change.add?.let { a ->
                a.visited?.let { setBit(db, it, BIT_VISITED) }
                a.wanted?.let { setBit(db, it, BIT_WANTED) }
                a.hidden?.let { setBit(db, it, BIT_HIDDEN) }
            }
            change.remove?.let { r ->
                r.visited?.let { clearBit(db, it, BIT_VISITED) }
                r.wanted?.let { clearBit(db, it, BIT_WANTED) }
                r.hidden?.let { clearBit(db, it, BIT_HIDDEN) }
            }
            db.execSQL("DELETE FROM marks WHERE bits = 0")
            countsIn(db)
        }

    private fun countsIn(db: SQLiteDatabase): MarkCounts =
        db.rawQuery(
            "SELECT COALESCE(SUM((bits & $BIT_VISITED) != 0), 0), COALESCE(SUM((bits & $BIT_WANTED) != 0), 0), COALESCE(SUM((bits & $BIT_HIDDEN) != 0), 0) FROM marks",
            null,
        ).use {
            it.moveToFirst()
            MarkCounts(it.getInt(0), it.getInt(1), it.getInt(2))
        }

    fun markCounts(): MarkCounts = countsIn(readableDatabase)

    fun markIds(): MarkIds {
        fun ids(bit: Int): List<String> =
            readableDatabase.rawQuery("SELECT place_id FROM marks WHERE (bits & $bit) != 0 ORDER BY place_id", null).use { c ->
                val out = ArrayList<String>()
                while (c.moveToNext()) out.add(c.getString(0))
                out
            }
        return MarkIds(ids(BIT_VISITED), ids(BIT_WANTED), ids(BIT_HIDDEN))
    }

    // ---- alerts ----

    /**
     * Writes the alert row, applies the engine's operations and notes the time of the last alert, in one transaction, so
     * a notification is never posted for an alert the store does not know, nor a place told that has no alert row.
     */
    fun recordAlert(alertId: String, model: AlertModel, createdMs: Long, ops: List<StateOp> = emptyList()) {
        tx("alert") { db ->
            val ids = JSONArray()
            for (p in model.places) ids.put(p.placeId)
            db.execSQL(
                "INSERT OR REPLACE INTO alerts(alert_id, kind, place_ids, created_ms, tapped_ms, consumed) VALUES (?, ?, ?, ?, NULL, 0)",
                arrayOf<Any>(alertId, model.kind.wire, ids.toString(), createdMs),
            )
            applyOpsIn(db, ops)
            putMetaIn(db, "last_alert_ms", createdMs.toString())
        }
    }

    private fun alertIn(db: SQLiteDatabase, alertId: String): AlertRow? =
        db.rawQuery("SELECT alert_id, kind, place_ids, created_ms, tapped_ms, consumed FROM alerts WHERE alert_id = ?", arrayOf(alertId)).use {
            if (it.moveToFirst()) rowOf(it) else null
        }

    private fun rowOf(c: android.database.Cursor): AlertRow {
        val arr = JSONArray(c.getString(2))
        return AlertRow(
            alertId = c.getString(0),
            kind = if (c.getString(1) == AlertKind.CLUSTER.wire) AlertKind.CLUSTER else AlertKind.SINGLE,
            placeIds = List(arr.length()) { arr.getString(it) },
            createdMs = c.getLong(3),
            tappedMs = if (c.isNull(4)) null else c.getLong(4),
            consumed = c.getInt(5) != 0,
        )
    }

    fun getAlert(alertId: String): AlertRow? = alertIn(readableDatabase, alertId)

    /** Rows of `alerts` older than 7 days are removed (alerts.md 7.5); returns how many. */
    fun pruneAlerts(nowMs: Long): Int =
        tx("prune") { db ->
            val c = db.compileStatement("DELETE FROM alerts WHERE created_ms < ?")
            try {
                c.bindLong(1, nowMs - ALERT_EXPIRY_MS)
                c.executeUpdateDelete()
            } finally {
                c.close()
            }
        }

    // ---- Mark visited (alerts.md 7.2) ----

    /**
     * The database half of "Mark visited", in one transaction: the outbox row (`INSERT OR IGNORE`) and the visited bit,
     * with any engine operations the caller adds. Nothing is written when the alert is missing, older than 7 days at
     * `nowMs`, or does not hold the place.
     */
    fun visit(
        alertId: String,
        placeId: String,
        snapshot: VisitSnapshot?,
        atMs: Long,
        rowId: String,
        nowMs: Long,
        ops: List<StateOp> = emptyList(),
        /** The account the visit is marked for (I-36), as `configure` last named it; null when none was named. */
        account: String? = null,
    ): VisitResult =
        tx("visit") { db ->
            val alert = alertIn(db, alertId)
            if (alert == null || placeId !in alert.placeIds || nowMs - alert.createdMs > ALERT_EXPIRY_MS) return@tx VisitResult.AlertMissing
            val values = ContentValues().apply {
                put("id", rowId)
                put("alert_id", alertId)
                put("place_id", placeId)
                put("action", "visited")
                put("at_ms", atMs)
                put("snapshot", snapshot?.let { snapshotJson(it) })
                put("account", account)
            }
            val inserted = db.insertWithOnConflict("outbox", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1L
            hook?.at("visit.after_outbox")
            setBit(db, listOf(placeId), BIT_VISITED)
            applyOpsIn(db, ops)
            val pending = pendingIn(db)
            if (inserted) VisitResult.Recorded(pending) else VisitResult.AlreadyRecorded(pending)
        }

    private fun snapshotJson(s: VisitSnapshot): String =
        JSONObject().put("name", s.name).put("layerKey", s.layerKey).put("lat5", s.lat5).put("lon5", s.lon5).toString()

    private fun snapshotOf(text: String?): VisitSnapshot? {
        if (text == null) return null
        val o = JSONObject(text)
        return VisitSnapshot(o.getString("name"), o.getString("layerKey"), o.getInt("lat5"), o.getInt("lon5"))
    }

    private fun pendingIn(db: SQLiteDatabase): Int =
        db.rawQuery("SELECT COUNT(*) FROM outbox WHERE acked = 0", null).use { it.moveToFirst(); it.getInt(0) }

    fun pendingCount(): Int = pendingIn(readableDatabase)

    // ---- the outbox: drain and acknowledge (alerts.md 7.3) ----

    /** Unacknowledged rows in `seq` order, at most `limit`, and how many are left after them. Reads only. */
    fun drain(limit: Int): DrainResult {
        val db = readableDatabase
        val max = if (limit < 0) 0 else limit
        val rows = db.rawQuery(
            "SELECT seq, id, alert_id, place_id, at_ms, snapshot, account FROM outbox WHERE acked = 0 ORDER BY seq LIMIT $max",
            null,
        ).use { c ->
            val out = ArrayList<OutboxEntry>()
            while (c.moveToNext()) {
                out.add(
                    OutboxEntry(
                        c.getString(1), c.getLong(0), c.getString(2), c.getString(3), c.getLong(4),
                        snapshotOf(if (c.isNull(5)) null else c.getString(5)),
                        if (c.isNull(6)) null else c.getString(6),
                    ),
                )
            }
            out
        }
        return DrainResult(rows, pendingIn(db) - rows.size)
    }

    /** Deletes the rows named; ids that are not there are ignored. Returns how many rows went. */
    fun ack(ids: Collection<String>): Int =
        tx("ack") { db ->
            var removed = 0
            for (chunk in ids.toList().chunked(ACK_BATCH)) {
                val marks = chunk.joinToString(",") { "?" }
                val st = db.compileStatement("DELETE FROM outbox WHERE id IN ($marks)")
                try {
                    chunk.forEachIndexed { i, id -> st.bindString(i + 1, id) }
                    removed += st.executeUpdateDelete()
                } finally {
                    st.close()
                }
            }
            removed
        }

    // ---- taps (alerts.md 7.5) ----

    /**
     * Records that the alert was tapped. False (and nothing written) for an unknown alert, one already taken by the
     * page, or one older than 7 days.
     */
    fun markTapped(alertId: String, nowMs: Long, navigate: Boolean = false): Boolean =
        tx("tap") { db ->
            val st = db.compileStatement("UPDATE alerts SET tapped_ms = ?, navigate = ? WHERE alert_id = ? AND consumed = 0 AND created_ms >= ?")
            try {
                st.bindLong(1, nowMs)
                st.bindLong(2, if (navigate) 1 else 0)
                st.bindString(3, alertId)
                st.bindLong(4, nowMs - ALERT_EXPIRY_MS)
                st.executeUpdateDelete() > 0
            } finally {
                st.close()
            }
        }

    /** Every tapped alert the page has not taken, oldest tap first (so the newest is last). */
    fun takeTaps(): List<TapRow> =
        readableDatabase.rawQuery(
            "SELECT alert_id, kind, place_ids, created_ms, tapped_ms, consumed, navigate FROM alerts WHERE tapped_ms IS NOT NULL AND consumed = 0 ORDER BY tapped_ms, alert_id",
            null,
        ).use { c ->
            val out = ArrayList<TapRow>()
            while (c.moveToNext()) {
                val r = rowOf(c)
                out.add(TapRow(r.alertId, r.kind, r.placeIds, r.tappedMs ?: 0L, c.getInt(6) != 0))
            }
            out
        }

    /** The one-shot token: true the first time for a tapped alert, false for every later call and for an unknown id. */
    fun consumeTap(tapId: String): Boolean =
        tx("tap") { db ->
            val st = db.compileStatement("UPDATE alerts SET consumed = 1 WHERE alert_id = ? AND consumed = 0 AND tapped_ms IS NOT NULL")
            try {
                st.bindString(1, tapId)
                st.executeUpdateDelete() > 0
            } finally {
                st.close()
            }
        }

    // ---- diagnostics and history ----

    /** One row of the ring of 200. The caller passes a code and a short detail, never a position, a place id or a path. */
    fun diag(atMs: Long, code: String, detail: String = "") {
        tx("diag") { db ->
            db.execSQL("INSERT INTO diag(at_ms, code, detail) VALUES (?, ?, ?)", arrayOf<Any>(atMs, code, detail.take(DIAG_DETAIL_MAX)))
            db.execSQL("DELETE FROM diag WHERE seq NOT IN (SELECT seq FROM diag ORDER BY seq DESC LIMIT $DIAG_RING)")
        }
    }

    fun readDiag(): List<DiagEntry> =
        readableDatabase.rawQuery("SELECT at_ms, code, detail FROM diag ORDER BY seq", null).use { c ->
            val out = ArrayList<DiagEntry>()
            while (c.moveToNext()) out.add(DiagEntry(c.getLong(0), c.getString(1), c.getString(2)))
            out
        }

    /** Empties `fired`, `alert_log`, `alerts` and `diag`; leaves `marks`, `outbox` and `meta`. */
    fun clearHistory() {
        tx("clear") { db ->
            for (t in listOf("fired", "alert_log", "alerts", "diag")) db.execSQL("DELETE FROM $t")
        }
    }

    companion object {
        const val DB_NAME = "ir-alerts.db"
        const val ALERT_EXPIRY_MS = 7L * 24 * 3600 * 1000
        const val DIAG_RING = 200
        private const val DIAG_DETAIL_MAX = 200
        private const val ACK_BATCH = 500
        private const val BIT_VISITED = 1
        private const val BIT_WANTED = 2
        private const val BIT_HIDDEN = 4
    }
}

/** Forward-only numbered steps; step `i` brings the database from version `i` to `i + 1`. */
object Migrations {
    private val V1 = listOf(
        "CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID",
        """CREATE TABLE fired(
            place_id  TEXT PRIMARY KEY,
            fired_ms  INTEGER NOT NULL, rearm_ms INTEGER NOT NULL, left INTEGER NOT NULL DEFAULT 0,
            lat5 INTEGER NOT NULL, lon5 INTEGER NOT NULL, radius_m INTEGER NOT NULL
        ) WITHOUT ROWID""",
        "CREATE TABLE alert_log(seq INTEGER PRIMARY KEY AUTOINCREMENT, at_ms INTEGER NOT NULL)",
        "CREATE TABLE marks(place_id TEXT PRIMARY KEY, bits INTEGER NOT NULL) WITHOUT ROWID",
        """CREATE TABLE alerts(
            alert_id   TEXT PRIMARY KEY,
            kind       TEXT NOT NULL CHECK (kind IN ('single','cluster')),
            place_ids  TEXT NOT NULL,
            created_ms INTEGER NOT NULL,
            tapped_ms  INTEGER,
            consumed   INTEGER NOT NULL DEFAULT 0,
            navigate   INTEGER NOT NULL DEFAULT 0
        ) WITHOUT ROWID""",
        """CREATE TABLE outbox(
            seq       INTEGER PRIMARY KEY AUTOINCREMENT,
            id        TEXT NOT NULL UNIQUE,
            alert_id  TEXT NOT NULL, place_id TEXT NOT NULL, action TEXT NOT NULL CHECK (action IN ('visited')),
            at_ms     INTEGER NOT NULL,
            snapshot  TEXT,
            acked     INTEGER NOT NULL DEFAULT 0,
            UNIQUE (alert_id, place_id, action)
        )""",
        "CREATE TABLE diag(seq INTEGER PRIMARY KEY AUTOINCREMENT, at_ms INTEGER NOT NULL, code TEXT NOT NULL, detail TEXT NOT NULL)",
    )

    /** Decision I-36: the account a visit was marked for (its sync id); null on rows written before (0.2.1). */
    private val V2 = listOf(
        "ALTER TABLE outbox ADD COLUMN account TEXT",
    )

    val ALL: List<List<String>> = listOf(V1, V2)
}
