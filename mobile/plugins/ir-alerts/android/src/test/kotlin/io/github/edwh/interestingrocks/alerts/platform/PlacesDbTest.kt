package io.github.edwh.interestingrocks.alerts.platform

import android.database.sqlite.SQLiteDatabase
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The place directory over the fixture places database, opened read-only with Android's own SQLite. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PlacesDbTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private fun fixtureDb(): File = DataFixtures.install(tmp.root, writeActive = false).dbFile

    private fun opened(): PlacesDb = PlacesDb.open(fixtureDb())

    /** A writable copy of the fixture database that `change` may alter, for the refusal tests. */
    private fun altered(change: (SQLiteDatabase) -> Unit): File {
        val copy = File(tmp.root, "altered-${System.nanoTime()}.db")
        fixtureDb().copyTo(copy)
        val db = SQLiteDatabase.openDatabase(copy.path, null, SQLiteDatabase.OPEN_READWRITE)
        try {
            change(db)
        } finally {
            db.close()
        }
        return copy
    }

    @Test
    fun `RB-PLACES-01 the database is opened read-only and no side file appears REQ-12`() {
        val file = fixtureDb()
        val before = file.parentFile!!.list()!!.sorted()
        PlacesDb.open(file).use { p ->
            assertTrue(p.isReadOnly)
            p.layers()
            p.place(1)
            p.photo(1)
        }
        assertEquals(before, file.parentFile!!.list()!!.sorted())
    }

    @Test
    fun `RB-PLACES-02 the file is a places database of the schema this code reads REQ-12`() {
        opened().use { p ->
            assertEquals(0x49524B53, p.applicationId)
            assertEquals(1, p.schemaVersion)
        }
    }

    @Test
    fun `RB-PLACES-03 layers come back by index with the key, the name and the curated flag REQ-12`() {
        opened().use { p ->
            val layers = p.layers()
            assertEquals(DataFixtures.LAYER_COUNT, layers.size)
            assertEquals((0 until DataFixtures.LAYER_COUNT).toList(), layers.map { it.idx })
            assertEquals("goldsworthy", layers[0].key)
            assertEquals("Andy Goldsworthy", layers[0].name)
            assertTrue(layers[0].curated)
            assertEquals("wells", layers[5].key)
            assertEquals("Holy wells", layers[5].name)
            assertFalse(layers[5].curated)
        }
    }

    @Test
    fun `RB-PLACES-04 a place by row number has its id, name, kind, layer and position REQ-12`() {
        opened().use { p ->
            val a = p.place(1)!!
            assertEquals(1, a.n)
            assertEquals("arch-at-goodwood", a.id)
            assertEquals("Arch at Goodwood", a.name)
            assertEquals("Arch", a.kind)
            assertEquals(0, a.layerIdx)
            assertEquals(5090600, a.lat5)
            assertEquals(-75600, a.lon5)
            assertNull(p.place(0))
            assertNull(p.place(DataFixtures.PLACE_COUNT + 1))
            assertNull(p.place(-4))
        }
    }

    @Test
    fun `RB-PLACES-05 a place with no kind has a null kind REQ-12`() {
        val file = altered { it.execSQL("UPDATE places SET kind = NULL WHERE n = 2") }
        PlacesDb.open(file).use { p -> assertNull(p.place(2)!!.kind) }
    }

    @Test
    fun `RB-PLACES-06 row numbers of ids leave unknown ids out and take any number of ids REQ-12`() {
        opened().use { p ->
            assertEquals(mapOf("arch-at-goodwood" to 1, "bolton-pinfold-cone" to 2), p.nOfIds(listOf("arch-at-goodwood", "no-such-place", "bolton-pinfold-cone")))
            assertEquals(emptyMap<String, Int>(), p.nOfIds(emptyList()))
            val many = (1..1500).map { "unknown-$it" } + "gravestones"
            assertEquals(mapOf("gravestones" to 10), p.nOfIds(many))
        }
    }

    @Test
    fun `RB-PLACES-07 the first photo of a place is returned with its source, page, licence and artist and none gives null REQ-12`() {
        opened().use { p ->
            val one = p.photo(1)!!
            assertTrue(one.src.startsWith("https://upload.wikimedia.org/"))
            assertTrue(one.page.startsWith("https://commons.wikimedia.org/wiki/File:"))
            assertEquals("Public domain", one.licence)
            assertEquals("Edwilde at en.wikipedia.", one.artist)
            assertEquals("Andrew Curtis", p.photo(3)!!.artist)
            assertNull(p.photo(7))
            assertNull(p.photo(0))
        }
    }

    @Test
    fun `RB-PLACES-08 the meta rows give the data version, the content hash and the photo base REQ-12`() {
        opened().use { p ->
            assertEquals(DataFixtures.DATA_VERSION, p.meta("data_version"))
            assertEquals(DataFixtures.CONTENT_HASH, p.meta("content_hash"))
            assertEquals(DataFixtures.PHOTO_BASE, p.photoBase)
            assertNull(p.meta("no_such_key"))
        }
    }

    @Test
    fun `RB-PLACES-09 a database of another application id or schema version is DATA_UNSUPPORTED REQ-12`() {
        val otherApp = altered { it.execSQL("PRAGMA application_id = 12345") }
        val e1 = assertThrows(DataException::class.java) { PlacesDb.open(otherApp) }
        assertEquals(DataProblem.UNSUPPORTED, e1.problem)
        assertEquals("places_application_id", e1.detail)
        val otherSchema = altered { it.execSQL("PRAGMA user_version = 2") }
        val e2 = assertThrows(DataException::class.java) { PlacesDb.open(otherSchema) }
        assertEquals(DataProblem.UNSUPPORTED, e2.problem)
        assertEquals("places_schema", e2.detail)
    }

    @Test
    fun `RB-PLACES-10 a missing file is DATA_MISSING and a file that is not a database is DATA_UNSUPPORTED REQ-12`() {
        assertEquals(DataProblem.MISSING, assertThrows(DataException::class.java) { PlacesDb.open(File(tmp.root, "none.db")) }.problem)
        val junk = tmp.newFile("junk.db").apply { writeText("this is not a database at all, only some text") }
        val e = assertThrows(DataException::class.java) { PlacesDb.open(junk) }
        assertEquals(DataProblem.UNSUPPORTED, e.problem)
        assertEquals("places_open", e.detail)
    }
}
