package io.github.edwh.interestingrocks.alerts.platform

import android.database.sqlite.SQLiteDatabase
import io.github.edwh.interestingrocks.alerts.engine.AlertEngine
import io.github.edwh.interestingrocks.alerts.engine.AlertSettings
import io.github.edwh.interestingrocks.alerts.engine.EngineParts
import io.github.edwh.interestingrocks.alerts.engine.Fix
import io.github.edwh.interestingrocks.alerts.engine.Marks
import io.github.edwh.interestingrocks.alerts.engine.Status
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Loading the two live files together, and checking they belong together (alerts.md 5.3). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class DataLoaderTest {
    @get:Rule
    val tmp = TemporaryFolder()

    /** 12:13 UTC on 15 November 2023: outside the default quiet hours. */
    private val MIDDAY_MS = 1_700_050_400_000L

    private fun filesOf(inst: DataFixtures.Installed, hash: String = DataFixtures.CONTENT_HASH, version: String = DataFixtures.DATA_VERSION) =
        DataFiles(inst.pointsFile, inst.dbFile, version, hash, DataFixtures.PHOTO_BASE, DataFiles.Source.ACTIVE_POINTER)

    private fun changeDb(inst: DataFixtures.Installed, change: (SQLiteDatabase) -> Unit) {
        val db = SQLiteDatabase.openDatabase(inst.dbFile.path, null, SQLiteDatabase.OPEN_READWRITE)
        try {
            change(db)
        } finally {
            db.close()
        }
    }

    private fun problemOf(files: DataFiles): DataException = assertThrows(DataException::class.java) { DataLoader.load(files).close() }

    @Test
    fun `RB-LOAD-01 the fixture files load together as an index, a directory and a photo base REQ-12`() {
        val inst = DataFixtures.install(tmp.root)
        DataLoader.load(filesOf(inst)).use { d ->
            assertEquals(DataFixtures.PLACE_COUNT, d.index.recordCount)
            assertEquals(DataFixtures.LAYER_COUNT, d.directory.layers().size)
            assertEquals("Arch at Goodwood", d.directory.place(1)!!.name)
            assertEquals(DataFixtures.PHOTO_BASE, d.photoBase)
            assertEquals(DataFixtures.DATA_VERSION, d.files.dataVersion)
        }
    }

    @Test
    fun `RB-LOAD-02 the photo base falls back to the database's own meta row when the pointer has none REQ-12`() {
        val inst = DataFixtures.install(tmp.root)
        val files = filesOf(inst).copy(photoBase = null)
        DataLoader.load(files).use { assertEquals(DataFixtures.PHOTO_BASE, it.photoBase) }
    }

    @Test
    fun `RB-LOAD-03 a data version the app named that the database does not carry is DATA_MISMATCH REQ-12`() {
        val inst = DataFixtures.install(tmp.root)
        val e = problemOf(filesOf(inst, version = "2026-12-01.0.00000000"))
        assertEquals(DataProblem.MISMATCH, e.problem)
        assertEquals("data_version", e.detail)
    }

    @Test
    fun `RB-LOAD-04 a content hash that is not the points file's is DATA_MISMATCH and one that is not the database's too REQ-12`() {
        val inst = DataFixtures.install(tmp.root)
        assertEquals("content_hash", problemOf(filesOf(inst, hash = "ab".repeat(32))).detail)
        // the points file begins with the right 16 bytes, but the database says another hash
        changeDb(inst) { it.execSQL("UPDATE meta SET value = '${DataFixtures.CONTENT_HASH.take(32)}${"0".repeat(32)}' WHERE key = 'content_hash'") }
        val e = problemOf(filesOf(inst))
        assertEquals(DataProblem.MISMATCH, e.problem)
        assertEquals("content_hash", e.detail)
    }

    @Test
    fun `RB-LOAD-05 a database with fewer layers than the points file knows is DATA_MISMATCH REQ-12`() {
        val inst = DataFixtures.install(tmp.root)
        changeDb(inst) { it.execSQL("DELETE FROM layers WHERE idx = 17") }
        val e = problemOf(filesOf(inst))
        assertEquals(DataProblem.MISMATCH, e.problem)
        assertEquals("layer_count", e.detail)
    }

    @Test
    fun `RB-LOAD-06 when the first points record names a row the database lacks it is DATA_MISMATCH REQ-12`() {
        val inst = DataFixtures.install(tmp.root)
        val first = DataLoader.load(filesOf(inst)).use { d -> d.index.nAt(0) }
        changeDb(inst) { it.execSQL("DELETE FROM places WHERE n = $first") }
        val e = problemOf(filesOf(inst))
        assertEquals(DataProblem.MISMATCH, e.problem)
        assertEquals("first_record", e.detail)
    }

    @Test
    fun `RB-LOAD-07 a schema version this code does not read is DATA_UNSUPPORTED, and a missing file is DATA_MISSING REQ-12`() {
        val inst = DataFixtures.install(tmp.root)
        changeDb(inst) { it.execSQL("PRAGMA user_version = 2") }
        assertEquals(DataProblem.UNSUPPORTED, problemOf(filesOf(inst)).problem)
        val other = DataFixtures.install(tmp.newFolder("again"))
        other.pointsFile.delete()
        assertEquals(DataProblem.MISSING, problemOf(filesOf(other)).problem)
    }

    @Test
    fun `RB-LOAD-08 a failed load leaves no database open so the files can be replaced afterwards REQ-12`() {
        val inst = DataFixtures.install(tmp.root)
        problemOf(filesOf(inst, version = "nope"))
        assertTrue(inst.dbFile.delete())
    }

    @Test
    fun `RB-LOAD-09 the loaded index and directory run the engine so a fix at a fixture place gives an alert after two fixes REQ-12`() {
        val inst = DataFixtures.install(tmp.root)
        DataLoader.load(filesOf(inst)).use { d ->
            // place 1 is marked gone in the fixture, so the second place stands in
            val place = d.directory.place(2)!!
            val settings = AlertSettings(layerKeys = d.directory.layers().map { it.key }, highlightsOnly = false)
            val engine = AlertEngine(EngineParts(d.index, d.directory, Marks(), settings))
            val lat = place.lat5 / 1e5
            val lon = place.lon5 / 1e5
            var alerted: Status? = null
            val reasons = ArrayList<String>()
            for (i in 0 until 4) {
                val t = MIDDAY_MS + i * 10_000L
                val decision = engine.onFix(Fix(t, 100_000L + i * 10_000L, lat, lon, 8.0, 0.0, 0))
                reasons.add(decision.reason?.wire ?: "alert")
                if (decision.status == Status.ALERT) {
                    alerted = decision.status
                    val model = decision.alert!!
                    assertTrue(model.places.any { it.placeId == "bolton-pinfold-cone" })
                    assertNotNull(model.photo)
                    break
                }
            }
            assertEquals(reasons.toString(), Status.ALERT, alerted)
        }
    }

    @Test
    fun `RB-LOAD-10 a points file that does not match the pointer's file is refused by the files, not read from the wrong place REQ-12`() {
        val inst = DataFixtures.install(tmp.root)
        val wrong = File(tmp.root, "other.pts").apply { writeBytes(ByteArray(64)) }
        val e = assertThrows(DataException::class.java) { DataLoader.load(filesOf(inst).copy(pointsFile = wrong)).close() }
        assertEquals(DataProblem.UNSUPPORTED, e.problem)
    }
}
