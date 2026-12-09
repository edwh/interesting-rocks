package io.github.edwh.interestingrocks.data.install

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/** data.stage.asset, data.stage.nospace, disk full, and the progress gate (data.md 11.1, 11.3, 11.5, 15). */
class StageLocalTest {
    @get:Rule val tmp = TemporaryFolder()
    private val release = Release()
    private val asset = StageSource.Asset("public/data/snapshot")

    private fun rig() = Rig(tmp.root).also { it.assetFiles.putAll(release.files()) }

    @Test
    fun `JV-DATA-30 the bundled snapshot is unzipped straight from the asset stream with no copy of the gz REQ-05`() {
        val r = rig()
        val m = release.manifest()
        r.stage(r.installer(), m, asset)
        assertEquals(listOf("public/data/snapshot/${release.dbFile}", "public/data/snapshot/${release.pointsFile}"), r.assetOpens)
        assertEquals(listOf(m.db.rawName, m.points.rawName).sorted(), r.stagingNames())
        assertArrayEquals(release.db, File(r.dataDir, "staging/${m.db.rawName}").readBytes())
        assertFalse(r.steps.any { it.endsWith(".downloaded") })
    }

    @Test
    fun `JV-DATA-31 the asset's gzip size and hash are checked too REQ-05`() {
        val r = rig()
        expectInstall(InstallCode.SIZE) { r.stage(r.installer(), release.manifest(dbOverride = mapOf("gzipBytes" to release.dbGz.size + 1)), asset) }
        expectInstall(InstallCode.HASH_GZIP) { r.stage(r.installer(), release.manifest(dbOverride = mapOf("gzipSha256" to "1".repeat(64))), asset) }
        expectInstall(InstallCode.HASH_RAW) { r.stage(r.installer(), release.manifest(dbOverride = mapOf("bytes" to release.db.size - 1)), asset) }
        assertEquals(emptyList<String>(), r.stagingNames())
        r.assetFiles.remove(release.dbFile)
        expectInstall(InstallCode.IO) { r.stage(r.installer(), release.manifest(), asset) }
    }

    @Test
    fun `JV-DATA-32 free space must cover the four sizes plus 16 MB, or the unzipped sizes for the asset REQ-05`() {
        val r = rig()
        val m = release.manifest()
        val network = m.db.bytes + m.db.gzipBytes + m.points.bytes + m.points.gzipBytes + 16L * 1024 * 1024
        val local = m.db.bytes + m.points.bytes + 16L * 1024 * 1024
        r.fs.free = network - 1
        val e = expectInstall(InstallCode.NO_SPACE) { r.stage(r.installer(), m, StageSource.Network("http://127.0.0.1:1/")) }
        assertEquals("need $network bytes, have ${network - 1}", e.detail)
        assertFalse(File(r.dataDir, "staging").exists())

        r.fs.free = local - 1
        expectInstall(InstallCode.NO_SPACE) { r.stage(r.installer(), m, asset) }
        r.fs.free = local
        r.stage(r.installer(), m, asset)
        assertEquals(2, r.stagingNames().size)
    }

    @Test
    fun `JV-DATA-33 a disk that fills during the unzip is no-space and leaves no temporary file REQ-05`() {
        val r = rig()
        r.fs.diskFullAfter = 100_000
        val e = expectInstall(InstallCode.NO_SPACE) { r.stage(r.installer(), release.manifest(), asset) }
        assertTrue(e.detail, e.detail.contains("ENOSPC"))
        assertEquals(emptyList<String>(), r.stagingNames())
    }

    @Test
    fun `JV-DATA-34 a disk that fills during a download is no-space and keeps the resumable part REQ-05`() {
        val server = TestServer()
        try {
            server.files.putAll(release.files())
            val r = rig()
            r.fs.diskFullAfter = 50_000
            expectInstall(InstallCode.NO_SPACE) { r.stage(r.installer(), release.manifest(), StageSource.Network(server.base)) }
            assertTrue(r.stagingNames().contains(release.dbFile + ".part"))
            r.fs.diskFullAfter = null
            server.requests.clear()
            r.stage(r.installer(), release.manifest(), StageSource.Network(server.base))
            assertTrue(server.requests.first().headers["range"]!!.startsWith("bytes="))
        } finally {
            server.close()
        }
    }

    @Test
    fun `JV-DATA-35 progress passes at most once in 200 ms of the injected clock REQ-05`() {
        val clock = FakeClock(0)
        val out = ArrayList<Progress>()
        val gate = ProgressGate(clock.fn, { out.add(it) })
        for (t in 0L until 1000L step 50) {
            clock.now = t
            gate.emit(Progress("r", "download", "db", t, 1000))
        }
        assertEquals(listOf(0L, 200L, 400L, 600L, 800L), out.map { it.done })
    }

    /** The Android Gradle plugin unzips every asset whose name ends in .gz and drops the suffix (seen in the first APK). */
    private fun rigWithUnzippedAssets() = Rig(tmp.root).also {
        it.assetFiles[release.dbFile.removeSuffix(".gz")] = release.db
        it.assetFiles[release.pointsFile.removeSuffix(".gz")] = release.points
    }

    @Test
    fun `JV-DATA-50 an asset the build already unzipped is copied and checked by its raw hash REQ-05`() {
        val r = rigWithUnzippedAssets()
        val m = release.manifest()
        r.stage(r.installer(), m, asset)
        assertEquals(
            listOf(
                "public/data/snapshot/${release.dbFile}", "public/data/snapshot/${m.db.rawName}",
                "public/data/snapshot/${release.pointsFile}", "public/data/snapshot/${m.points.rawName}",
            ),
            r.assetOpens,
        )
        assertArrayEquals(release.db, File(r.dataDir, "staging/${m.db.rawName}").readBytes())
        assertArrayEquals(release.points, File(r.dataDir, "staging/${m.points.rawName}").readBytes())
        assertEquals(listOf(m.db.rawName, m.points.rawName).sorted(), r.stagingNames())
    }

    @Test
    fun `JV-DATA-51 an unzipped asset with the wrong length or hash is hash-raw and leaves nothing REQ-05`() {
        val r = rigWithUnzippedAssets()
        expectInstall(InstallCode.HASH_RAW) { r.stage(r.installer(), release.manifest(dbOverride = mapOf("bytes" to release.db.size - 1)), asset) }
        expectInstall(InstallCode.HASH_RAW) { r.stage(r.installer(), release.manifest(dbOverride = mapOf("sha256" to "2".repeat(64))), asset) }
        assertEquals(emptyList<String>(), r.stagingNames())
        r.assetFiles.remove(release.dbFile.removeSuffix(".gz"))
        expectInstall(InstallCode.IO) { r.stage(r.installer(), release.manifest(), asset) }
    }

    @Test
    fun `JV-DATA-36 an earlier verified file in staging is reused, not fetched again REQ-05`() {
        val r = rig()
        val m = release.manifest()
        r.killAt = "points.checked"
        try { r.stage(r.installer(), m, asset) } catch (_: Killed) {}
        r.killAt = null
        r.assetOpens.clear()
        r.stage(r.installer(), m, asset)
        assertEquals(emptyList<String>(), r.assetOpens)
    }
}
