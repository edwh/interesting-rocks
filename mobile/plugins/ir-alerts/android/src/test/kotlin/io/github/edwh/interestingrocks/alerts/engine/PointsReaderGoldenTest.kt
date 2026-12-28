package io.github.edwh.interestingrocks.alerts.engine

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * The points file reader against the golden files that the TypeScript reader also runs: the 104-byte example of
 * data.md 2.2 and the 267-place file of fixture v1 with its 12 radius and 6 box queries.
 */
class PointsReaderGoldenTest {
    private val example: ByteArray by lazy { Fixtures.hexBytes("core/fixtures/places/points-example.hex") }
    private val v1: ByteArray by lazy { Fixtures.hexBytes("core/fixtures/places/v1/points.hex") }

    private fun open(bytes: ByteArray) = PointsFile(ByteBuffer.wrap(bytes))

    private fun codeOf(bytes: ByteArray): String =
        try {
            open(bytes)
            "ok"
        } catch (e: PointsFormatException) {
            e.code
        }

    private fun le(bytes: ByteArray): ByteBuffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)

    @Test
    fun `JV-POINTS-01 the example file is the 104 bytes of the design with the stated SHA-256 REQ-03`() {
        assertEquals(104, example.size)
        val hex = MessageDigest.getInstance("SHA-256").digest(example).joinToString("") { "%02x".format(it) }
        assertEquals("b44bf743653103bd4104faa11e25807e1c5c477fb6d9b87e2e217dadad82d465", hex)
    }

    @Test
    fun `JV-POINTS-02 the example parses to the stated header and records REQ-03`() {
        val f = open(example)
        assertEquals(2, f.recordCount)
        assertEquals(1, f.cellCount)
        assertEquals(4, f.layerCount)
        assertEquals(512543, f.cellIdAt(0))
        assertEquals("a0a1a2a3a4a5a6a7a8a9aaabacadaeaf", f.contentHash16Hex)
        // first record: lat5 5150740, lon5 -12780, n 1, layer 0, access 0, tier 1, a photo
        assertEquals(5150740, f.latAt(0))
        assertEquals(-12780, f.lonAt(0))
        assertEquals(1, f.nAt(0))
        assertEquals(0, f.layerAt(0))
        assertEquals(0, f.accessAt(0))
        assertEquals(1, f.tierAt(0))
        assertEquals(1, f.flagsAt(0))
        assertFalse(f.approxAt(0))
        // second record: n 2, layer 3, access 2, tier 2, approx stated and 1
        assertEquals(5150741, f.latAt(1))
        assertEquals(-12779, f.lonAt(1))
        assertEquals(2, f.nAt(1))
        assertEquals(3, f.layerAt(1))
        assertEquals(2, f.accessAt(1))
        assertEquals(2, f.tierAt(1))
        assertEquals(6, f.flagsAt(1))
        assertTrue(f.approxAt(1))
    }

    @Test
    fun `JV-POINTS-03 the fixture v1 file parses and holds the 267 places of 18 layers REQ-15`() {
        val f = open(v1)
        assertEquals(267, f.recordCount)
        assertEquals(18, f.layerCount)
        val manifest = Json.obj(Fixtures.json("build/fixture-data/v1/manifest.json"))
        assertEquals(Json.str(manifest["contentHash"]).take(32), f.contentHash16Hex)
    }

    @Test
    fun `JV-POINTS-04 the 12 radius queries return the stated row numbers nearest first REQ-06 REQ-12`() {
        val f = open(v1)
        val queries = Json.list(Json.obj(Fixtures.json("core/fixtures/places/points-queries.json"))["radiusQueries"])
        assertEquals(12, queries.size)
        for (q in queries) {
            val o = Json.obj(q)
            val want = Json.list(o["expect"]).map { Json.int(it) }
            val got = f.within(Json.int(o["lat5"]), Json.int(o["lon5"]), Json.num(o["radiusM"])).map { it.n }
            assertEquals(Json.str(o["name"]), want, got)
        }
    }

    @Test
    fun `JV-POINTS-05 the 6 box queries return the stated row numbers REQ-03`() {
        val f = open(v1)
        val queries = Json.list(Json.obj(Fixtures.json("core/fixtures/places/points-queries.json"))["boxQueries"])
        assertEquals(6, queries.size)
        for (q in queries) {
            val o = Json.obj(q)
            val b = Json.obj(o["box"])
            val want = Json.list(o["expect"]).map { Json.int(it) }
            val got = f.rowsInBox(Json.int(b["la0"]), Json.int(b["la1"]), Json.int(b["lo0"]), Json.int(b["lo1"]))
            assertEquals(Json.str(o["name"]), want, got)
        }
    }

    @Test
    fun `JV-POINTS-06 places on one identical point come back in row order at distance 0 REQ-12`() {
        val f = open(v1)
        val queries = Json.list(Json.obj(Fixtures.json("core/fixtures/places/points-queries.json"))["radiusQueries"])
        val q = Json.obj(queries.first { Json.str(Json.obj(it)["name"]).startsWith("six places") })
        val hits = f.within(Json.int(q["lat5"]), Json.int(q["lon5"]), 10.0)
        assertEquals(6, hits.size)
        assertTrue(hits.all { it.distM == 0.0 })
        assertEquals(hits.map { it.n }.sorted(), hits.map { it.n })
    }

    @Test
    fun `JV-POINTS-07 a file shorter than its header or with a wrong magic or an unknown version is refused REQ-03`() {
        assertEquals("too_short", codeOf(example.copyOf(63)))
        assertEquals("too_short", codeOf(ByteArray(0)))
        assertEquals("magic", codeOf(example.copyOf().also { it[0] = 0x4a }))
        assertEquals("format_version", codeOf(le(example.copyOf()).also { it.putShort(4, 2) }.array()))
        assertEquals("format_version", codeOf(le(example.copyOf()).also { it.putShort(4, 0) }.array()))
    }

    @Test
    fun `JV-POINTS-08 a truncated or extended file or one whose header size is wrong is refused REQ-03`() {
        assertEquals("file_bytes", codeOf(example.copyOf(103)))
        assertEquals("file_bytes", codeOf(example.copyOf(105)))
        assertEquals("file_bytes", codeOf(v1.copyOf(v1.size - 16)))
        assertEquals("file_bytes", codeOf(le(example.copyOf()).also { it.putInt(24, 112) }.array()))
        assertEquals("file_bytes", codeOf(le(example.copyOf()).also { it.putInt(8, 3) }.array()))
        assertEquals("header_bytes", codeOf(le(example.copyOf()).also { it.putShort(6, 65) }.array()))
        assertEquals("dir_offset", codeOf(le(example.copyOf()).also { it.putInt(16, 72) }.array()))
        assertEquals("rec_offset", codeOf(le(example.copyOf()).also { it.putInt(20, 80) }.array()))
    }

    @Test
    fun `JV-POINTS-09 a record whose layer is out of range is refused REQ-03`() {
        // the example has 4 layers; the second record's layer byte is at 72 + 16 + 12
        val bad = example.copyOf().also { it[72 + 16 + 12] = 4 }
        assertEquals("layer_range", codeOf(bad))
        assertEquals("ok", codeOf(example.copyOf().also { it[72 + 16 + 12] = 3 }))
        val big = example.copyOf().also { it[72 + 12] = 0xff.toByte() }
        assertEquals("layer_range", codeOf(big))
    }

    @Test
    fun `JV-POINTS-10 a grid that is not the one the code knows and a broken directory are refused REQ-03`() {
        assertEquals("grid", codeOf(le(example.copyOf()).also { it.putInt(28, 4900001) }.array()))
        assertEquals("grid", codeOf(le(example.copyOf()).also { it.putShort(38, 2001) }.array()))
        // first entry must start at record 0
        assertEquals("first_record", codeOf(le(example.copyOf()).also { it.putInt(68, 1) }.array()))
        // a record outside its entry's cell
        assertEquals("cell_mismatch", codeOf(le(example.copyOf()).also { it.putInt(72, 5250740) }.array()))
        // row numbers must ascend inside a cell
        assertEquals("n_order", codeOf(le(example.copyOf()).also { it.putInt(72 + 8, 2) }.array()))
        // directory strictly ascending
        val two = TestPointsEncoder.encode(
            listOf(
                TestRecord(1, 5000000, 0, 0),
                TestRecord(2, 5100000, 0, 0),
            ),
            layerCount = 1,
        )
        assertEquals("ok", codeOf(two))
        assertEquals("directory_order", codeOf(le(two.copyOf()).also { it.putInt(64 + 8, it.getInt(64)) }.array()))
    }

    @Test
    fun `JV-POINTS-11 a buffer that is a slice of a larger one and a big-endian buffer both read the same REQ-03`() {
        val padded = ByteArray(40 + example.size + 10)
        System.arraycopy(example, 0, padded, 40, example.size)
        val whole = ByteBuffer.wrap(padded)
        whole.position(40)
        whole.limit(40 + example.size)
        val f = PointsFile(whole)
        assertEquals(2, f.recordCount)
        assertEquals(5150741, f.latAt(1))
        // the caller's buffer is left as it was
        assertEquals(40, whole.position())
        assertEquals(ByteOrder.BIG_ENDIAN, whole.order())
    }

    @Test
    fun `JV-POINTS-12 an empty file of zero places is valid and answers every query with nothing REQ-03`() {
        val empty = TestPointsEncoder.encode(emptyList(), layerCount = 3)
        val f = open(empty)
        assertEquals(0, f.recordCount)
        assertEquals(0, f.cellCount)
        assertTrue(f.within(5150000, -10000, 5000.0).isEmpty())
        assertTrue(f.rowsInBox(4980000, 6100000, -1070000, 200000).isEmpty())
    }

    // ---- against a linear scan ----

    private class Lcg(var s: Long) {
        fun next(): Double {
            s = (s * 6364136223846793005L + 1442695040888963407L)
            return ((s ushr 11).toDouble()) / (1L shl 53).toDouble()
        }

        fun int(n: Int): Int = (next() * n).toInt()
    }

    /** Haversine on doubles with the radius the points reader uses, written out here as the scan's own reference. */
    private fun scanDistance(la1: Int, lo1: Int, la2: Int, lo2: Int): Double {
        val rad = Math.PI / 180
        val a = la1 / 1e5 * rad
        val b = la2 / 1e5 * rad
        val h = Math.pow(Math.sin((b - a) / 2), 2.0) + Math.cos(a) * Math.cos(b) * Math.pow(Math.sin((lo2 - lo1) / 1e5 * rad / 2), 2.0)
        return 2 * 6371000.0 * Math.asin(Math.min(1.0, Math.sqrt(h)))
    }

    private fun randomRecords(count: Int, seed: Long, clustered: Boolean): List<TestRecord> {
        val r = Lcg(seed)
        return (1..count).map { i ->
            val lat5 = if (clustered) 5150000 + r.int(9000) else 4980000 + r.int(6100000 - 4980000 + 1)
            val lon5 = if (clustered) -20000 + r.int(16000) else -1070000 + r.int(200000 + 1070000 + 1)
            TestRecord(i, lat5, lon5, r.int(18), r.int(4), if (r.next() < 0.4) 1 else 2, r.next() < 0.3, if (r.next() < 0.5) null else r.int(2))
        }
    }

    @Test
    fun `JV-POINTS-13 random radius queries equal a linear scan including wide circles at high latitude REQ-06 REQ-12`() {
        val recs = randomRecords(3000, 11, clustered = true) + randomRecords(3000, 12, clustered = false).map { it.copy(n = it.n + 3000) }
        val f = open(TestPointsEncoder.encode(recs, layerCount = 18))
        val r = Lcg(99)
        var nonEmpty = 0
        repeat(300) { q ->
            val c = recs[r.int(recs.size)]
            val radius = if (q % 3 == 0) 300.0 + r.int(30000) else 20.0 + r.int(3000)
            // a centre near a record, or anywhere, so that circles at the east and west edges are covered
            val lat5 = c.lat5 + r.int(2000) - 1000
            val lon5 = c.lon5 + r.int(4000) - 2000
            val want = recs.map { it to scanDistance(lat5, lon5, it.lat5, it.lon5) }
                .filter { it.second <= radius }
                .sortedWith(compareBy({ it.second }, { it.first.n }))
                .map { it.first.n }
            val got = f.within(lat5, lon5, radius).map { it.n }
            if (want.isNotEmpty()) nonEmpty++
            assertEquals("query $q at $lat5,$lon5 radius $radius", want, got)
        }
        assertTrue("the queries must find places", nonEmpty > 100)
    }

    @Test
    fun `JV-POINTS-14 a place at the east edge of a wide circle at 58 degrees north is found REQ-12`() {
        // The widest part of a circle on the sphere lies north of its centre, so a box scaled by 1 over cos(centre
        // latitude) misses a place there. 20 km radius, centre 58.0 N.
        val centreLat5 = 5800000
        val centreLon5 = -300000
        val recs = ArrayList<TestRecord>()
        var n = 1
        // places on the circle edge, found by walking east from the centre on the circle's widest latitude
        for (dLat in listOf(0, 3000, 6000, 9000, 12000, 15000, 17000)) {
            var lo = centreLon5
            val lat = centreLat5 + dLat
            while (scanDistance(centreLat5, centreLon5, lat, lo + 1) <= 19900.0) lo++
            recs.add(TestRecord(n++, lat, lo, 0))
            var lw = centreLon5
            while (scanDistance(centreLat5, centreLon5, lat, lw - 1) <= 19900.0) lw--
            recs.add(TestRecord(n++, lat, lw, 0))
        }
        val f = open(TestPointsEncoder.encode(recs, layerCount = 1))
        val got = f.within(centreLat5, centreLon5, 20000.0).map { it.n }.sorted()
        assertEquals(recs.map { it.n }, got)
    }

    @Test
    fun `JV-POINTS-15 random box queries equal a linear scan including boxes beyond the bounds and on cell borders REQ-03`() {
        val recs = randomRecords(2500, 5, clustered = true) + randomRecords(1500, 6, clustered = false).map { it.copy(n = it.n + 2500) }
        val f = open(TestPointsEncoder.encode(recs, layerCount = 18))
        val r = Lcg(7)
        repeat(300) { q ->
            val c = recs[r.int(recs.size)]
            val la0 = if (q % 5 == 0) 5150000 + 1000 * r.int(5) else c.lat5 - r.int(3000)
            val lo0 = if (q % 5 == 0) -20000 + 2000 * r.int(5) else c.lon5 - r.int(6000)
            val la1 = la0 + r.int(if (q % 7 == 0) 1200000 else 4000)
            val lo1 = lo0 + r.int(if (q % 7 == 0) 1500000 else 8000)
            val want = recs.filter { it.lat5 in la0..la1 && it.lon5 in lo0..lo1 }.map { it.n }.sorted()
            assertEquals("box $q", want, f.rowsInBox(la0, la1, lo0, lo1))
        }
    }

    @Test
    fun `JV-POINTS-16 forEachInBox hands primitives to the visitor and visits every record once REQ-03`() {
        val recs = randomRecords(1000, 21, clustered = true)
        val f = open(TestPointsEncoder.encode(recs, layerCount = 18))
        var count = 0
        var sumN = 0L
        var mismatches = 0
        val byN = recs.associateBy { it.n }
        f.forEachInBox(5150000, 5160000, -20000, -4000, RecordVisitor { n, lat5, lon5, layer, tier, access, approx ->
            count++
            sumN += n
            val r = byN.getValue(n)
            if (r.lat5 != lat5 || r.lon5 != lon5 || r.layer != layer || r.tier != tier || r.access != access || (r.approx == 1) != approx) mismatches++
        })
        assertEquals(1000, count)
        assertEquals(1000L * 1001 / 2, sumN)
        assertEquals(0, mismatches)
    }

    @Test
    fun `JV-POINTS-17 a record with approx not stated is not approximate and one stated 0 is not either REQ-12`() {
        val bytes = TestPointsEncoder.encode(
            listOf(
                TestRecord(1, 5150000, -10000, 0, approx = null),
                TestRecord(2, 5150001, -10000, 0, approx = 0),
                TestRecord(3, 5150002, -10000, 0, approx = 1),
            ),
            layerCount = 1,
        )
        val f = open(bytes)
        assertArrayEquals(booleanArrayOf(false, false, true), BooleanArray(3) { f.approxAt(it) })
    }

    @Test
    fun `JV-POINTS-18 reading never changes the data version or hash given to the index REQ-15`() {
        val f = PointsFile(ByteBuffer.wrap(example), dataVersion = "2026-11-30.0.abc", contentHash = "a0a1a2a3a4a5a6a7a8a9aaabacadaeaf" + "00".repeat(16))
        assertEquals("2026-11-30.0.abc", f.dataVersion)
        assertEquals(4, f.layerCount)
        assertTrue(f.contentHash.startsWith(f.contentHash16Hex))
        try {
            PointsFile(ByteBuffer.wrap(example), contentHash = "ff".repeat(32))
            fail("a content hash that does not start with the file's own 16 bytes must be refused")
        } catch (e: PointsFormatException) {
            assertEquals("content_hash", e.code)
        }
    }
}
