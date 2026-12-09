package io.github.edwh.interestingrocks.alerts.platform

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Which files the service reads, and which paths the plugin accepts (alerts.md 5.2, data.md 11.2). Plain JVM. */
class DataLocatorTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private lateinit var dataDir: File
    private lateinit var dbDir: File
    private lateinit var roots: AllowedRoots

    @Before
    fun setUp() {
        dataDir = tmp.newFolder("nb", "data")
        File(dataDir, "points").mkdirs()
        dbDir = tmp.newFolder("databases")
        roots = AllowedRoots(listOf(tmp.root))
    }

    private fun active(version: String = "v1", dbName: String = "places_v1", points: String = "points/places-v1.pts", photoBase: String? = "https://x.example/") =
        ActiveVersion(version, "abc$version", 1, 1, dbName, points, photoBase)

    /** A parser that reads `current` from a line of the form `version|dbName|pointsFile`, so no JSON is needed here. */
    private val parse: (String) -> ActiveVersion? = { text ->
        val p = text.trim().split("|")
        if (p.size == 3) active(p[0], p[1], p[2]) else null
    }

    private fun live(version: String): Pair<File, File> {
        val pts = File(dataDir, "points/places-$version.pts").apply { writeText("p") }
        val db = File(dbDir, "places_${version}SQLite.db").apply { writeText("d") }
        return pts to db
    }

    private fun locator() = DataLocator(dataDir, dbDir, roots, parse)

    @Test
    fun `JV-LOCATE-01 the pointer names the files with points under the data folder and the database under the databases folder REQ-12`() {
        val (pts, db) = live("v1")
        File(dataDir, "active.json").writeText("v1|places_v1|points/places-v1.pts")
        val f = locator().locate(null)
        assertEquals(pts, f.pointsFile)
        assertEquals(db, f.placesDb)
        assertEquals("v1", f.dataVersion)
        assertEquals("abcv1", f.contentHash)
        assertEquals("https://x.example/", f.photoBase)
        assertEquals(DataFiles.Source.ACTIVE_POINTER, f.source)
    }

    @Test
    fun `JV-LOCATE-02 the pointer is read afresh on every call, so an update is followed with no restart REQ-12`() {
        live("v1")
        live("v2")
        val active = File(dataDir, "active.json")
        active.writeText("v1|places_v1|points/places-v1.pts")
        val l = locator()
        assertEquals("v1", l.locate(null).dataVersion)
        active.writeText("v2|places_v2|points/places-v2.pts")
        assertEquals("v2", l.locate(null).dataVersion)
    }

    @Test
    fun `JV-LOCATE-03 with no pointer the paths the app stored are used, when they are inside the allowed folders REQ-12`() {
        val (pts, db) = live("v1")
        val stored = StoredDataFiles(pts.path, db.path, "v1", "abcv1")
        val f = locator().locate(stored)
        assertEquals(pts, f.pointsFile)
        assertEquals(db, f.placesDb)
        assertEquals(DataFiles.Source.STORED, f.source)
        assertNull(f.photoBase)
    }

    @Test
    fun `JV-LOCATE-04 a pointer whose files are gone falls back to the stored paths REQ-12`() {
        val (pts, db) = live("v1")
        File(dataDir, "active.json").writeText("v9|places_v9|points/places-v9.pts")
        val f = locator().locate(StoredDataFiles(pts.path, db.path, "v1", "abcv1"))
        assertEquals("v1", f.dataVersion)
        assertEquals(DataFiles.Source.STORED, f.source)
    }

    @Test
    fun `JV-LOCATE-05 nothing usable is DATA_MISSING when a pointer exists and DATA_MISSING when none does REQ-12`() {
        assertEquals(DataProblem.MISSING, assertThrows(DataException::class.java) { locator().locate(null) }.problem)
        File(dataDir, "active.json").writeText("v9|places_v9|points/places-v9.pts")
        val e = assertThrows(DataException::class.java) { locator().locate(null) }
        assertEquals(DataProblem.MISSING, e.problem)
        assertEquals("data_missing", e.diagCode)
    }

    @Test
    fun `JV-LOCATE-06 a pointer with a name that is not a places name or points name is not followed REQ-12`() {
        live("v1")
        for (line in listOf(
            "v1|places_v1/../x|points/places-v1.pts",
            "v1|Places_V1|points/places-v1.pts",
            "v1|places_v1|points/../places-v1.pts",
            "v1|places_v1|/etc/passwd",
            "v1|places_v1|points/places-v1.txt",
            "v1|places_v1|places-v1.pts",
        )) {
            File(dataDir, "active.json").writeText(line)
            assertThrows(line, DataException::class.java) { locator().locate(null) }
        }
    }

    @Test
    fun `JV-LOCATE-07 an unreadable or unparsable pointer is treated as no pointer REQ-12`() {
        val (pts, db) = live("v1")
        File(dataDir, "active.json").writeText("this is not a pointer")
        val f = locator().locate(StoredDataFiles(pts.path, db.path, "v1", "abcv1"))
        assertEquals(DataFiles.Source.STORED, f.source)
    }

    @Test
    fun `JV-LOCATE-08 stored paths outside the allowed folders are refused even when the files exist REQ-12`() {
        val outside = Files.createTempFile("outside", ".pts").toFile().apply { deleteOnExit() }
        val limited = AllowedRoots(listOf(dataDir, dbDir))
        val l = DataLocator(dataDir, dbDir, limited, parse)
        val (_, db) = live("v1")
        assertThrows(DataException::class.java) { l.locate(StoredDataFiles(outside.path, db.path, "v1", "abcv1")) }
    }

    // ---- AllowedRoots ----

    @Test
    fun `JV-LOCATE-09 a path is allowed only when it is absolute and its canonical form is inside a root REQ-12`() {
        val inside = File(tmp.root, "a/b.pts")
        val r = AllowedRoots(listOf(tmp.root))
        assertTrue(r.allows(inside.path))
        assertTrue(r.allows(File(tmp.root, "a/../a/b.pts").path))
        assertFalse(r.allows("relative/path.pts"))
        assertFalse(r.allows(""))
        assertFalse(r.allows(File(tmp.root, "../elsewhere.pts").path))
        assertFalse(r.allows(tmp.root.path))
        assertFalse(r.allows("/etc/passwd"))
    }

    @Test
    fun `JV-LOCATE-10 a folder whose name only starts like a root is not inside it REQ-12`() {
        val root = tmp.newFolder("files")
        val sibling = tmp.newFolder("files-evil")
        val r = AllowedRoots(listOf(root))
        assertFalse(r.allows(File(sibling, "x.pts").path))
        assertTrue(r.allows(File(root, "x.pts").path))
    }

    @Test
    fun `JV-LOCATE-11 a link inside a root that leads outside it is not allowed REQ-12`() {
        val root = tmp.newFolder("files2")
        val outside = tmp.newFolder("outside2")
        val link = File(root, "link")
        try {
            Files.createSymbolicLink(link.toPath(), outside.toPath())
        } catch (e: UnsupportedOperationException) {
            return
        }
        val r = AllowedRoots(listOf(root))
        assertFalse(r.allows(File(link, "x.pts").path))
    }
}
