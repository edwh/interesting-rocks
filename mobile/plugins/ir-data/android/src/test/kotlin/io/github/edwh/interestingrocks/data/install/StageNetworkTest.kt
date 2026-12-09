package io.github.edwh.interestingrocks.data.install

import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.net.SocketTimeoutException
import java.net.UnknownHostException

/** data.stage.resume and data.stage.hashes of data.md 15, and the network rows of the failure table (11.5). */
class StageNetworkTest {
    @get:Rule val tmp = TemporaryFolder()
    private val server = TestServer()
    private val release = Release()

    @After fun stop() = server.close()

    private fun rig() = Rig(tmp.root).also { server.files.putAll(release.files()) }
    private fun staged(r: Rig, name: String) = File(r.dataDir, "staging/$name")

    @Test
    fun `JV-DATA-10 a fresh download stages both files verified and leaves no partial REQ-05`() {
        val r = rig()
        val m = release.manifest()
        r.stage(r.installer(), m, StageSource.Network(server.base))
        assertArrayEquals(release.db, staged(r, m.db.rawName).readBytes())
        assertArrayEquals(release.points, staged(r, m.points.rawName).readBytes())
        assertEquals(listOf(m.db.rawName, m.points.rawName).sorted(), r.stagingNames())
        assertEquals(listOf("db.downloaded", "db.unpacked", "db.checked", "points.downloaded", "points.unpacked", "points.checked"), r.steps)
        assertTrue(r.requests().all { it.headers["accept-encoding"] == "identity" })
        // the clock does not move, so the gate lets only the first event through
        assertEquals(listOf(Progress("r1", "download", "db", r.progress[0].done, m.db.gzipBytes)), r.progress)
    }

    @Test
    fun `JV-DATA-11 a cut-off download keeps its part and resumes with Range and If-Range then 206 REQ-05`() {
        val r = rig()
        val m = release.manifest()
        server.cutAfter = 10_000
        val e = expectInstall(InstallCode.IO) { r.stage(r.installer(), m, StageSource.Network(server.base)) }
        assertTrue(e.detail, e.detail.contains("closed"))
        assertEquals(10_000L, staged(r, release.dbFile + ".part").length())
        assertTrue(staged(r, release.dbFile + ".part.json").isFile)

        server.cutAfter = null
        server.requests.clear()
        r.stage(r.installer(), m, StageSource.Network(server.base))
        val first = server.requests.first()
        assertEquals(release.dbFile, first.path)
        assertEquals("bytes=10000-", first.headers["range"])
        assertEquals("\"${sha256Hex(release.dbGz).take(16)}\"", first.headers["if-range"])
        assertArrayEquals(release.db, staged(r, m.db.rawName).readBytes())
    }

    @Test
    fun `JV-DATA-12 a 200 where a range was asked restarts from zero REQ-05`() {
        val r = rig()
        val m = release.manifest()
        server.cutAfter = 10_000
        expectInstall(InstallCode.IO) { r.stage(r.installer(), m, StageSource.Network(server.base)) }
        server.cutAfter = null
        server.ranges = false
        r.stage(r.installer(), m, StageSource.Network(server.base))
        assertArrayEquals(release.db, staged(r, m.db.rawName).readBytes())
    }

    @Test
    fun `JV-DATA-13 a changed file on the server fails If-Range and restarts from zero REQ-05`() {
        val r = rig()
        val m = release.manifest()
        server.cutAfter = 10_000
        expectInstall(InstallCode.IO) { r.stage(r.installer(), m, StageSource.Network(server.base)) }
        server.cutAfter = null
        server.etags[release.dbFile] = "\"another\""
        server.requests.clear()
        r.stage(r.installer(), m, StageSource.Network(server.base))
        assertEquals("bytes=10000-", server.requests.first().headers["range"])
        assertArrayEquals(release.db, staged(r, m.db.rawName).readBytes())
    }

    @Test
    fun `JV-DATA-14 a 416 deletes the part and restarts once, a second 416 is an http error REQ-05`() {
        val r = rig()
        val m = release.manifest()
        server.cutAfter = 10_000
        expectInstall(InstallCode.IO) { r.stage(r.installer(), m, StageSource.Network(server.base)) }
        server.cutAfter = null
        server.status[release.dbFile] = 416
        server.statusTimes = 1
        server.requests.clear()
        r.stage(r.installer(), m, StageSource.Network(server.base))
        assertEquals("bytes=10000-", server.requests[0].headers["range"])
        assertNull(server.requests[1].headers["range"])
        assertArrayEquals(release.db, staged(r, m.db.rawName).readBytes())

        val r2 = Rig(tmp.newFolder())
        server.statusTimes = Int.MAX_VALUE
        val e = expectInstall(InstallCode.HTTP) { r2.stage(r2.installer(), m, StageSource.Network(server.base)) }
        assertEquals(416, e.httpStatus)
        assertFalse(staged(r2, release.dbFile + ".part").exists())
    }

    @Test
    fun `JV-DATA-15 a flipped byte in the download is hash-gzip and the part is deleted REQ-05`() {
        val r = rig()
        val bad = release.dbGz.copyOf().also { it[it.size / 2] = (it[it.size / 2] + 1).toByte() }
        server.files[release.dbFile] = bad
        expectInstall(InstallCode.HASH_GZIP) { r.stage(r.installer(), release.manifest(), StageSource.Network(server.base)) }
        assertEquals(emptyList<String>(), r.stagingNames())
    }

    @Test
    fun `JV-DATA-16 a short or a long file is size and the part is deleted REQ-05`() {
        val r = rig()
        server.files[release.dbFile] = release.dbGz.copyOf(release.dbGz.size - 100)
        expectInstall(InstallCode.SIZE) { r.stage(r.installer(), release.manifest(), StageSource.Network(server.base)) }
        assertEquals(emptyList<String>(), r.stagingNames())

        server.files[release.dbFile] = release.dbGz + ByteArray(100)
        expectInstall(InstallCode.SIZE) { r.stage(r.installer(), release.manifest(), StageSource.Network(server.base)) }
        assertEquals(emptyList<String>(), r.stagingNames())
    }

    @Test
    fun `JV-DATA-17 a corrupt gzip stream or a wrong unzipped hash is hash-raw and staging is emptied REQ-05`() {
        val r = rig()
        // the download matches the manifest but does not unzip
        val corrupt = release.dbGz.copyOf().also { for (i in 20 until 60) it[i] = 0x55 }
        server.files[release.dbFile] = corrupt
        val m = release.manifest(dbOverride = mapOf("gzipSha256" to sha256Hex(corrupt)))
        expectInstall(InstallCode.HASH_RAW) { r.stage(r.installer(), m, StageSource.Network(server.base)) }
        assertTrue(r.stagingNames().none { it.endsWith(".tmp") || it == m.db.rawName })

        server.files[release.dbFile] = release.dbGz
        val m2 = release.manifest(dbOverride = mapOf("sha256" to "0".repeat(64)))
        expectInstall(InstallCode.HASH_RAW) { r.stage(r.installer(), m2, StageSource.Network(server.base)) }
        assertTrue(r.stagingNames().none { it.endsWith(".tmp") || it == m2.db.rawName })
    }

    @Test
    fun `JV-DATA-18 a database or points file that fails its check is deleted with its code REQ-05`() {
        val r = rig()
        r.dbVerdict = { "quick_check: page 3 bad" }
        val e = expectInstall(InstallCode.DB_INVALID) { r.stage(r.installer(), release.manifest(), StageSource.Network(server.base)) }
        assertEquals("quick_check: page 3 bad", e.detail)
        assertFalse(staged(r, release.manifest().db.rawName).exists())

        r.dbVerdict = { null }
        val m = release.manifest(pointsOverride = mapOf("records" to 266))
        val p = expectInstall(InstallCode.POINTS_INVALID) { r.stage(r.installer(), m, StageSource.Network(server.base)) }
        assertTrue(p.detail, p.detail.contains("recordCount"))
        assertFalse(staged(r, m.points.rawName).exists())
    }

    @Test
    fun `JV-DATA-19 a 404 deletes the partial, a 500 keeps it REQ-05`() {
        val r = rig()
        val m = release.manifest()
        server.cutAfter = 10_000
        expectInstall(InstallCode.IO) { r.stage(r.installer(), m, StageSource.Network(server.base)) }
        server.cutAfter = null

        server.status[release.dbFile] = 500
        assertEquals(500, expectInstall(InstallCode.HTTP) { r.stage(r.installer(), m, StageSource.Network(server.base)) }.httpStatus)
        assertEquals(10_000L, staged(r, release.dbFile + ".part").length())

        server.status[release.dbFile] = 429
        assertEquals(429, expectInstall(InstallCode.HTTP) { r.stage(r.installer(), m, StageSource.Network(server.base)) }.httpStatus)
        assertTrue(staged(r, release.dbFile + ".part").exists())

        server.status[release.dbFile] = 404
        assertEquals(404, expectInstall(InstallCode.HTTP) { r.stage(r.installer(), m, StageSource.Network(server.base)) }.httpStatus)
        assertEquals(emptyList<String>(), r.stagingNames())
    }

    @Test
    fun `JV-DATA-20 no network is offline, a stalled read is timeout, both keep the partial REQ-05`() {
        val r = rig()
        val m = release.manifest()
        server.cutAfter = 10_000
        expectInstall(InstallCode.IO) { r.stage(r.installer(), m, StageSource.Network(server.base)) }

        r.http = FakeHttp { _, _ -> throw UnknownHostException("data.example.invalid") }
        expectInstall(InstallCode.OFFLINE) { r.stage(r.installer(), m, StageSource.Network(server.base)) }
        assertEquals(10_000L, staged(r, release.dbFile + ".part").length())

        r.http = FakeHttp { _, _ ->
            HttpResponse(206, mapOf("content-range" to "bytes 10000-${release.dbGz.size - 1}/${release.dbGz.size}"),
                object : java.io.InputStream() {
                    override fun read(): Int = throw SocketTimeoutException("Read timed out")
                })
        }
        expectInstall(InstallCode.TIMEOUT) { r.stage(r.installer(), m, StageSource.Network(server.base)) }
        assertEquals(10_000L, staged(r, release.dbFile + ".part").length())

        // a refused connection on a closed port is offline too
        server.close()
        r.http = UrlConnectionHttp()
        expectInstall(InstallCode.OFFLINE) { r.stage(r.installer(), m, StageSource.Network(server.base)) }
    }

    @Test
    fun `JV-DATA-21 cancel stops the stage, keeps the part, and the next stage resumes it REQ-05`() {
        val r = rig()
        val m = release.manifest()
        val i = r.installer()
        val e = expectInstall(InstallCode.CANCELLED) {
            i.stage("r9", m, StageSource.Network(server.base)) { p ->
                r.clock.now += 1000
                if (p.phase == "download") i.cancel("r9")
            }
        }
        assertEquals("cancelled", e.code.wire)
        val kept = staged(r, release.dbFile + ".part").length()
        assertTrue(kept > 0)
        server.requests.clear()
        r.stage(i, m, StageSource.Network(server.base), id = "r10")
        assertEquals("bytes=$kept-", server.requests.first().headers["range"])
        assertArrayEquals(release.points, staged(r, m.points.rawName).readBytes())
    }

    @Test
    fun `JV-DATA-22 the manifest fetch returns any status with its text and never throws for one REQ-05`() {
        server.files["manifest.json"] = "{\"format\":1}".toByteArray()
        val i = Rig(tmp.root).installer()
        assertEquals(200 to "{\"format\":1}", i.fetchManifest(server.base + "manifest.json"))
        assertEquals(404, i.fetchManifest(server.base + "nothing.json").first)
        server.close()
        expectInstall(InstallCode.OFFLINE) { i.fetchManifest(server.base + "manifest.json") }
    }

    private fun Rig.requests() = server.requests.toList()
}
