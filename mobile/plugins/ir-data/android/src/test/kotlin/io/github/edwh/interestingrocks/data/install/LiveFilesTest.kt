package io.github.edwh.interestingrocks.data.install

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/** promote, data.active.atomic, data.cleanup.pattern, and a kill between any two steps (data.md 11.5, 15). */
class LiveFilesTest {
    @get:Rule val tmp = TemporaryFolder()
    private val v1 = Release()
    private val v2 = Release(dataVersion = "2026-12-07.0.0badf00d", db = Release.standInDb(300_000, 2))
    private val asset = StageSource.Asset("public/data/snapshot")

    private fun rig() = Rig(tmp.root).also { it.assetFiles.putAll(v1.files()); it.assetFiles.putAll(v2.files()) }

    /** stage, promote and point at a release, as the app does on a first start. */
    private fun install(r: Rig, rel: Release, previous: ManifestInfo? = null): ManifestInfo {
        val m = rel.manifest()
        val i = r.installer()
        r.stage(i, m, asset)
        i.promote(m, force = false)
        i.writeActive(r.activeJson(m, previous))
        return m
    }

    @Test
    fun `JV-DATA-40 promote moves the staged files to their live names REQ-05`() {
        val r = rig()
        val m = v1.manifest()
        val i = r.installer()
        r.stage(i, m, asset)
        i.promote(m, force = false)
        assertArrayEquals(v1.db, File(r.dbDir, "places_2026_11_30_0_6c13c002SQLite.db").readBytes())
        assertArrayEquals(v1.points, File(r.dataDir, "points/places-2026-11-30.0.6c13c002.pts").readBytes())
        assertEquals(emptyList<String>(), r.stagingNames())
        // repeating it after a crash is harmless
        i.promote(m, force = false)
        assertEquals(File(r.dataDir, m.pointsFile).absolutePath, i.pointsPath(m.pointsFile).absolutePath)
    }

    @Test
    fun `JV-DATA-41 promote refuses the active database name unless forced REQ-05`() {
        val r = rig()
        val m = install(r, v1)
        val i = r.installer()
        r.stage(i, m, asset)
        val e = expectInstall(InstallCode.IO) { i.promote(m, force = false) }
        assertTrue(e.detail.contains("active"))
        i.promote(m, force = true)
        assertEquals(emptyList<String>(), r.stagingNames())
    }

    @Test
    fun `JV-DATA-42 a failed second rename undoes the first REQ-05`() {
        val r = rig()
        val m = v1.manifest()
        val i = r.installer()
        r.stage(i, m, asset)
        r.fs.failRename = { _, to -> to.name.endsWith(".pts") }
        expectInstall(InstallCode.IO) { i.promote(m, force = false) }
        assertFalse(File(r.dbDir, m.dbFileName).exists())
        assertEquals(listOf(m.db.rawName, m.points.rawName).sorted(), r.stagingNames())
    }

    @Test
    fun `JV-DATA-43 active json is written by temporary file and rename, a crash between leaves the old one REQ-05`() {
        val r = rig()
        val m1 = install(r, v1)
        val before = File(r.dataDir, "active.json").readText()
        assertEquals(before, r.installer().readActiveText())

        val m2 = v2.manifest()
        val i = r.installer()
        r.stage(i, m2, asset)
        i.promote(m2, force = false)
        r.killAt = "active.tmp"
        try { i.writeActive(r.activeJson(m2, m1)) } catch (_: Killed) {}
        assertEquals(before, File(r.dataDir, "active.json").readText())
        assertTrue(File(r.dataDir, "active.json.tmp").exists())

        r.killAt = null
        val next = r.activeJson(m2, m1)
        r.installer().writeActive(next)
        assertEquals(next, File(r.dataDir, "active.json").readText())
        assertFalse(File(r.dataDir, "active.json.tmp").exists())
    }

    @Test
    fun `JV-DATA-44 active json naming files that are not live, or of a bad shape, is refused REQ-05`() {
        val r = rig()
        val i = r.installer()
        expectInstall(InstallCode.IO) { i.writeActive(r.activeJson(v1.manifest())) }
        assertNull(i.readActiveText())
        install(r, v1)
        for (bad in listOf("[]", "{\"format\":2}", r.activeJson(v1.manifest()).replace("points/places-", "../places-"),
            r.activeJson(v1.manifest()).replace("\"dbName\":\"places_", "\"dbName\":\"me"))) {
            expectInstall(InstallCode.IO) { i.writeActive(bad) }
        }
    }

    @Test
    fun `JV-DATA-45 a disk full while writing active json keeps the old pointer and no temporary file REQ-05`() {
        val r = rig()
        val m1 = install(r, v1)
        val before = File(r.dataDir, "active.json").readText()
        r.fs.diskFullAfter = r.fs.written + 10
        expectInstall(InstallCode.NO_SPACE) { r.installer().writeActive(r.activeJson(m1)) }
        assertEquals(before, File(r.dataDir, "active.json").readText())
        assertFalse(File(r.dataDir, "active.json.tmp").exists())
    }

    @Test
    fun `JV-DATA-46 cleanup touches only places databases, points and staging, never meSQLite db REQ-05 REQ-14`() {
        val r = rig()
        val m1 = install(r, v1)
        val m2 = install(r, v2, previous = m1)
        r.dbDir.mkdirs()
        val others = listOf("meSQLite.db", "meSQLite.db-journal", "places.db", "placesSQLite.db", "places_OLDSQLite.db", "notes.txt")
            .map { File(r.dbDir, it).apply { writeText("x") } }
        val oldDb = listOf("places_2020_01_01_0_aaaaaaaaSQLite.db", "places_2020_01_01_0_aaaaaaaaSQLite.db-wal",
            "places_2020_01_01_0_aaaaaaaaSQLite.db-shm", "places_2020_01_01_0_aaaaaaaaSQLite.db-journal")
            .map { File(r.dbDir, it).apply { writeText("x") } }
        File(r.dataDir, "points/places-2020-01-01.0.aaaaaaaa.pts").writeText("x")
        File(r.dataDir, "staging").mkdirs()
        File(r.dataDir, "staging/places-x.db.gz.part").writeText("x")
        File(r.dataDir, "active.json.tmp").writeText("x")

        // the caller keeps only the current one; active.json still names the previous, so it stays too
        val removed = r.installer().cleanup(listOf(m2.dbName), listOf(m2.pointsFile))
        assertEquals(
            (oldDb.map { "databases/${it.name}" } + listOf("points/places-2020-01-01.0.aaaaaaaa.pts", "staging/places-x.db.gz.part", "active.json.tmp")).sorted(),
            removed.sorted(),
        )
        assertTrue(others.all { it.exists() })
        assertTrue(File(r.dbDir, m1.dbFileName).exists())
        assertTrue(File(r.dataDir, m1.pointsFile).exists())
        assertTrue(File(r.dbDir, m2.dbFileName).exists())
    }

    @Test
    fun `JV-DATA-47 killed between any two steps, the pointer is whole and the next run completes REQ-05`() {
        val steps = listOf("db.downloaded", "db.unpacked", "db.checked", "points.downloaded", "points.unpacked",
            "points.checked", "promote.db", "promote.points", "active.tmp")
        val server = TestServer()
        try {
            server.files.putAll(v2.files())
            for (step in steps) {
                val r = Rig(tmp.newFolder()).also { it.assetFiles.putAll(v1.files()) }
                val m1 = install(r, v1)
                val old = File(r.dataDir, "active.json").readText()
                val m2 = v2.manifest()
                r.killAt = step
                try {
                    val i = r.installer()
                    r.stage(i, m2, StageSource.Network(server.base))
                    i.promote(m2, force = false)
                    i.writeActive(r.activeJson(m2, m1))
                    throw AssertionError("never reached $step")
                } catch (_: Killed) {
                }
                assertEquals("after a kill at $step", old, File(r.dataDir, "active.json").readText())

                // the next start: run the whole update again, then clean up
                r.killAt = null
                val i = r.installer()
                r.stage(i, m2, StageSource.Network(server.base))
                i.promote(m2, force = false)
                val next = r.activeJson(m2, m1)
                i.writeActive(next)
                assertEquals(next, File(r.dataDir, "active.json").readText())
                i.cleanup(listOf(m2.dbName, m1.dbName), listOf(m2.pointsFile, m1.pointsFile))
                assertEquals("staging after $step", emptyList<String>(), r.stagingNames())
                assertArrayEquals(v2.db, File(r.dbDir, m2.dbFileName).readBytes())
                assertArrayEquals(v2.points, File(r.dataDir, m2.pointsFile).readBytes())
                assertFalse(File(r.dataDir, "active.json.tmp").exists())
            }
        } finally {
            server.close()
        }
    }
}
