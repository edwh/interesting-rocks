package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.Fixtures
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** The loader that reads the live points file for the engine's reader, on the fixture dataset. Plain JVM. */
class PointsLoaderTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private fun installed() = DataFixtures.install(tmp.root, writeActive = false)

    @Test
    fun `JV-POINTS-01 the fixture points file loads with its 267 places and answers a box search REQ-12`() {
        val inst = installed()
        val p = PointsLoader.load(inst.pointsFile, DataFixtures.DATA_VERSION, DataFixtures.CONTENT_HASH)
        assertEquals(DataFixtures.PLACE_COUNT, p.recordCount)
        assertEquals(DataFixtures.LAYER_COUNT, p.layerCount)
        assertEquals(DataFixtures.DATA_VERSION, p.dataVersion)
        assertEquals(DataFixtures.CONTENT_HASH, p.contentHash)
        // the first place of the fixture: Arch at Goodwood, n = 1, latitude 50.906 longitude -0.756
        val found = ArrayList<Int>()
        p.forEachInBox(5090000, 5091000, -76000, -75000) { n, _, _, _, _, _, _ -> found.add(n) }
        assertTrue("n=1 is in the box: $found", 1 in found)
    }

    @Test
    fun `JV-POINTS-02 the content hash may be left out, then the file's own 16 bytes stand in for it REQ-12`() {
        val p = PointsLoader.load(installed().pointsFile, DataFixtures.DATA_VERSION, null)
        assertEquals(DataFixtures.CONTENT_HASH.substring(0, 32), p.contentHash)
    }

    @Test
    fun `JV-POINTS-03 a missing file is DATA_MISSING REQ-12`() {
        val e = assertThrows(DataException::class.java) { PointsLoader.load(File(tmp.root, "nope.pts"), "v", null) }
        assertEquals(DataProblem.MISSING, e.problem)
        assertEquals("points_missing", e.detail)
    }

    @Test
    fun `JV-POINTS-04 a content hash that is not the file's is DATA_MISMATCH REQ-12`() {
        val e = assertThrows(DataException::class.java) { PointsLoader.load(installed().pointsFile, DataFixtures.DATA_VERSION, "ff".repeat(32)) }
        assertEquals(DataProblem.MISMATCH, e.problem)
        assertEquals("content_hash", e.detail)
    }

    @Test
    fun `JV-POINTS-05 bad magic, an unknown format version and a truncated file are DATA_UNSUPPORTED with the reader's code REQ-12`() {
        val good = installed().pointsFile.readBytes()
        fun load(bytes: ByteArray): DataException {
            val f = tmp.newFile().apply { writeBytes(bytes) }
            return assertThrows(DataException::class.java) { PointsLoader.load(f, "v", null) }
        }
        val magic = good.copyOf().also { it[0] = 0 }
        assertEquals("magic", load(magic).detail)
        val version = good.copyOf().also { it[4] = 9 }
        assertEquals("format_version", load(version).detail)
        val cut = load(good.copyOf(good.size - 7))
        assertEquals("file_bytes", cut.detail)
        assertEquals(DataProblem.UNSUPPORTED, cut.problem)
        assertEquals("too_short", load(ByteArray(10)).detail)
    }

    @Test
    fun `JV-POINTS-06 a directory given for a file is DATA_MISSING and an empty file is DATA_UNSUPPORTED REQ-12`() {
        assertEquals(DataProblem.MISSING, assertThrows(DataException::class.java) { PointsLoader.load(tmp.root, "v", null) }.problem)
        val empty = tmp.newFile()
        assertEquals(DataProblem.UNSUPPORTED, assertThrows(DataException::class.java) { PointsLoader.load(empty, "v", null) }.problem)
    }

    @Test
    fun `JV-POINTS-07 the golden example of the data design loads, so the loader and the engine reader agree on the file REQ-12`() {
        val bytes = Fixtures.hexBytes("core/fixtures/places/points-example.hex")
        val f = tmp.newFile().apply { writeBytes(bytes) }
        val p = PointsLoader.load(f, "golden", null)
        assertTrue(p.recordCount > 0)
    }
}
