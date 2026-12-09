package io.github.edwh.interestingrocks.alerts.engine

import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Why a points file was refused. `code` is stable and never carries a path or a position. */
class PointsFormatException(val code: String, message: String) : Exception("points file: $message")

/**
 * The grid of data.md 1.6 and 2.1: a cell is 0.01 degree of latitude by 0.02 degree of longitude, numbered
 * `row * STRIDE + column` from an origin south-west of the data. The same numbers as core/src/geo/cell.ts.
 */
object Grid {
    const val ORIGIN_LAT5 = 4900000
    const val ORIGIN_LON5 = -1100000
    const val CELL_LAT5 = 1000
    const val CELL_LON5 = 2000
    const val STRIDE = 2048

    /** The data bounds the build enforces: latitude 49.8 to 61, longitude -10.7 to 2. */
    const val BOUND_LAT0 = 4980000
    const val BOUND_LAT1 = 6100000
    const val BOUND_LON0 = -1070000
    const val BOUND_LON1 = 200000

    /** Mean earth radius of the points reader's distance (the TypeScript reader uses the same value). */
    const val EARTH_RADIUS_M = 6371000.0

    fun rowOf(lat5: Int): Int = Math.floorDiv(lat5 - ORIGIN_LAT5, CELL_LAT5)

    fun colOf(lon5: Int): Int = Math.floorDiv(lon5 - ORIGIN_LON5, CELL_LON5)

    fun cellOf(lat5: Int, lon5: Int): Int = rowOf(lat5) * STRIDE + colOf(lon5)
}

/** A box in integers of 1e-5 degree, both ends inclusive. */
data class Box(val la0: Int, val la1: Int, val lo0: Int, val lo1: Int)

/** One record found by [PointsFile.within], with its distance from the centre in metres. */
data class PointHit(
    val index: Int,
    val n: Int,
    val lat5: Int,
    val lon5: Int,
    val layer: Int,
    val access: Int,
    val tier: Int,
    val flags: Int,
    val distM: Double,
)

/**
 * The points file (data.md section 2) read in place from a [ByteBuffer]: 16 bytes a place, grouped by grid cell, with
 * a directory of the non-empty cells. Nothing is copied and no object is built per record; the buffer given is not
 * changed (the reader works on its own little-endian slice of it).
 *
 * Refuses (with [PointsFormatException]): a bad magic, an unknown format version, a size that does not match the
 * header, a grid it was not built for, a broken directory, a record outside its cell or out of order, and a record
 * whose layer is not below the layer count. `contentHash`, when given, must begin with the file's own 16 bytes.
 */
class PointsFile(
    buffer: ByteBuffer,
    override val dataVersion: String = "",
    contentHash: String? = null,
) : PointIndex {
    private val b: ByteBuffer = buffer.slice().order(ByteOrder.LITTLE_ENDIAN)
    val recordCount: Int
    val cellCount: Int
    override val layerCount: Int
    val contentHash16Hex: String
    override val contentHash: String
    private val recOffset: Int
    private val dirOffset: Int

    private fun u16(o: Int): Int = b.getShort(o).toInt() and 0xffff

    private fun u32(o: Int): Long = b.getInt(o).toLong() and 0xffffffffL

    init {
        val length = b.capacity()
        if (length < HEADER_BYTES) throw PointsFormatException("too_short", "$length bytes is shorter than the header")
        for (i in 0 until 4) if (b.get(i) != MAGIC[i]) throw PointsFormatException("magic", "not a points file")
        val format = u16(4)
        if (format != FORMAT) throw PointsFormatException("format_version", "format $format is not $FORMAT")
        val headerBytes = u16(6)
        if (headerBytes != HEADER_BYTES) throw PointsFormatException("header_bytes", "header of $headerBytes bytes")
        val records = u32(8)
        val cells = u32(12)
        val dir = u32(16)
        val rec = u32(20)
        val fileBytes = u32(24)
        if (dir != HEADER_BYTES.toLong()) throw PointsFormatException("dir_offset", "directory at $dir")
        if (rec != HEADER_BYTES + DIR_ENTRY_BYTES * cells) throw PointsFormatException("rec_offset", "records at $rec")
        val needed = rec + RECORD_BYTES * records
        if (fileBytes != length.toLong() || fileBytes != needed) {
            throw PointsFormatException("file_bytes", "file is $length bytes, header says $fileBytes, layout needs $needed")
        }
        if (b.getInt(28) != Grid.ORIGIN_LAT5 || b.getInt(32) != Grid.ORIGIN_LON5 || u16(36) != Grid.CELL_LAT5 || u16(38) != Grid.CELL_LON5 || u32(40) != Grid.STRIDE.toLong()) {
            throw PointsFormatException("grid", "the grid is not the one this code was built with")
        }
        // the checks above bound every count by the file length, so they fit an Int
        recordCount = records.toInt()
        cellCount = cells.toInt()
        dirOffset = dir.toInt()
        recOffset = rec.toInt()
        layerCount = u16(44)
        val hex = StringBuilder()
        for (i in 0 until 16) hex.append(HEX[(b.get(48 + i).toInt() shr 4) and 15]).append(HEX[b.get(48 + i).toInt() and 15])
        contentHash16Hex = hex.toString()
        if (contentHash != null && !contentHash.startsWith(contentHash16Hex, ignoreCase = true)) {
            throw PointsFormatException("content_hash", "the content hash does not belong to this file")
        }
        this.contentHash = contentHash ?: contentHash16Hex

        // the directory is strictly ascending and its first-record numbers ascend from 0 and stay below the count
        var prevCell = -1L
        var prevFirst = -1L
        for (j in 0 until cellCount) {
            val cell = cellIdAtU(j)
            val first = u32(dirOffset + j * DIR_ENTRY_BYTES + 4)
            if (cell <= prevCell) throw PointsFormatException("directory_order", "cell $cell does not follow $prevCell")
            if ((j == 0 && first != 0L) || first <= prevFirst || first >= recordCount) {
                throw PointsFormatException("first_record", "entry $j starts at record $first")
            }
            prevCell = cell
            prevFirst = first
        }
        // every record is in its entry's cell, its row numbers ascend inside the cell, and its layer is a layer
        for (j in 0 until cellCount) {
            val cell = cellIdAtU(j)
            val from = firstOf(j)
            val to = firstOf(j + 1)
            var prevN = -1L
            for (i in from until to) {
                if (Grid.cellOf(latAt(i), lonAt(i)).toLong() != cell) throw PointsFormatException("cell_mismatch", "record $i is not in cell $cell")
                val n = u32(recOffset + i * RECORD_BYTES + 8)
                if (n <= prevN) throw PointsFormatException("n_order", "record $i: row $n does not follow $prevN in cell $cell")
                prevN = n
                if (layerAt(i) >= layerCount) throw PointsFormatException("layer_range", "record $i has layer ${layerAt(i)} of $layerCount")
            }
        }
    }

    // ---- one record by index, no object built ----

    private fun o(i: Int): Int = recOffset + i * RECORD_BYTES

    fun latAt(i: Int): Int = b.getInt(o(i))

    fun lonAt(i: Int): Int = b.getInt(o(i) + 4)

    /** The database row number. A row number past 2^31 would be negative here; the data has about 120,000. */
    fun nAt(i: Int): Int = b.getInt(o(i) + 8)

    fun layerAt(i: Int): Int = b.get(o(i) + 12).toInt() and 0xff

    fun accessAt(i: Int): Int = b.get(o(i) + 13).toInt() and 0xff

    fun tierAt(i: Int): Int = b.get(o(i) + 14).toInt() and 0xff

    fun flagsAt(i: Int): Int = b.get(o(i) + 15).toInt() and 0xff

    /** Bit 2 (approx stated) and bit 1 (approx is 1): a place is approximate only when both are set. */
    fun approxAt(i: Int): Boolean = (flagsAt(i) and FLAG_APPROX_STATED) != 0 && (flagsAt(i) and FLAG_APPROX) != 0

    private fun cellIdAtU(entry: Int): Long = u32(dirOffset + entry * DIR_ENTRY_BYTES)

    /** The cell id of a directory entry (cell ids are far below 2^31). */
    fun cellIdAt(entry: Int): Int = b.getInt(dirOffset + entry * DIR_ENTRY_BYTES)

    private fun firstOf(entry: Int): Int =
        if (entry >= cellCount) recordCount else b.getInt(dirOffset + entry * DIR_ENTRY_BYTES + 4)

    /** The first directory entry whose cell id is at least `cell` (cellCount when there is none). */
    private fun lowerBound(cell: Int): Int {
        var lo = 0
        var hi = cellCount
        while (lo < hi) {
            val mid = (lo + hi) ushr 1
            if (cellIdAt(mid) < cell) lo = mid + 1 else hi = mid
        }
        return lo
    }

    // ---- searches ----

    override fun forEachInBox(minLat5: Int, maxLat5: Int, minLon5: Int, maxLon5: Int, visitor: RecordVisitor) {
        val la0 = maxOf(minLat5, Grid.BOUND_LAT0)
        val la1 = minOf(maxLat5, Grid.BOUND_LAT1)
        val lo0 = maxOf(minLon5, Grid.BOUND_LON0)
        val lo1 = minOf(maxLon5, Grid.BOUND_LON1)
        if (la0 > la1 || lo0 > lo1) return
        val c0 = Grid.colOf(lo0)
        val c1 = Grid.colOf(lo1)
        val r1 = Grid.rowOf(la1)
        var r = Grid.rowOf(la0)
        while (r <= r1) {
            val from = r * Grid.STRIDE + c0
            val to = r * Grid.STRIDE + c1
            var e = lowerBound(from)
            while (e < cellCount && cellIdAt(e) <= to) {
                val end = firstOf(e + 1)
                var i = firstOf(e)
                while (i < end) {
                    val lat = latAt(i)
                    val lon = lonAt(i)
                    if (lat in la0..la1 && lon in lo0..lo1) {
                        visitor.visit(nAt(i), lat, lon, layerAt(i), tierAt(i), accessAt(i), approxAt(i))
                    }
                    i++
                }
                e++
            }
            r++
        }
    }

    /** The row numbers of the records inside the box, ascending. */
    fun rowsInBox(la0: Int, la1: Int, lo0: Int, lo1: Int): List<Int> {
        val out = ArrayList<Int>()
        forEachInBox(la0, la1, lo0, lo1) { n, _, _, _, _, _, _ -> out.add(n) }
        out.sort()
        return out
    }

    /**
     * Every record within `radiusM` metres of a position, nearest first, ties by row number (data.md 2.4). Objects are
     * built only for the hits. The records come from the covering box, whose longitude half-width is the exact extent
     * of a circle on the sphere, so a place at the east or west edge of a wide circle is not missed; the distance
     * test decides each place.
     */
    fun within(lat5: Int, lon5: Int, radiusM: Double): List<PointHit> {
        val box = coveringBox(lat5, lon5, radiusM) ?: return emptyList()
        val hits = ArrayList<PointHit>()
        forEachInBoxIndexed(box) { i ->
            val la = latAt(i)
            val lo = lonAt(i)
            val d = distanceM5(lat5, lon5, la, lo)
            if (d <= radiusM) hits.add(PointHit(i, nAt(i), la, lo, layerAt(i), accessAt(i), tierAt(i), flagsAt(i), d))
        }
        hits.sortWith(compareBy<PointHit> { it.distM }.thenBy { it.n })
        return hits
    }

    private inline fun forEachInBoxIndexed(box: Box, cb: (Int) -> Unit) {
        val c0 = Grid.colOf(box.lo0)
        val c1 = Grid.colOf(box.lo1)
        val r1 = Grid.rowOf(box.la1)
        var r = Grid.rowOf(box.la0)
        while (r <= r1) {
            val from = r * Grid.STRIDE + c0
            val to = r * Grid.STRIDE + c1
            var e = lowerBound(from)
            while (e < cellCount && cellIdAt(e) <= to) {
                val end = firstOf(e + 1)
                var i = firstOf(e)
                while (i < end) {
                    val lat = latAt(i)
                    val lon = lonAt(i)
                    if (lat >= box.la0 && lat <= box.la1 && lon >= box.lo0 && lon <= box.lo1) cb(i)
                    i++
                }
                e++
            }
            r++
        }
    }

    companion object {
        const val FORMAT = 1
        const val HEADER_BYTES = 64
        const val DIR_ENTRY_BYTES = 8
        const val RECORD_BYTES = 16
        const val FLAG_PHOTO = 1
        const val FLAG_APPROX = 2
        const val FLAG_APPROX_STATED = 4
        private val MAGIC = byteArrayOf(0x49, 0x52, 0x50, 0x54)
        private const val HEX = "0123456789abcdef"

        /** Great-circle distance in metres between two positions given as integers of 1e-5 degree (data.md 2.4). */
        fun distanceM5(lat5a: Int, lon5a: Int, lat5b: Int, lon5b: Int): Double {
            val rad = Math.PI / 180
            val la = (lat5a / 1e5) * rad
            val lb = (lat5b / 1e5) * rad
            val s1 = StrictMath.sin((lb - la) / 2)
            val s2 = StrictMath.sin((((lon5b - lon5a) / 1e5) * rad) / 2)
            val h = s1 * s1 + StrictMath.cos(la) * StrictMath.cos(lb) * s2 * s2
            return 2 * Grid.EARTH_RADIUS_M * StrictMath.asin(minOf(1.0, StrictMath.sqrt(h)))
        }

        private fun clamp(la0: Int, la1: Int, lo0: Int, lo1: Int): Box? {
            val a0 = maxOf(la0, Grid.BOUND_LAT0)
            val a1 = minOf(la1, Grid.BOUND_LAT1)
            val o0 = maxOf(lo0, Grid.BOUND_LON0)
            val o1 = minOf(lo1, Grid.BOUND_LON1)
            return if (a0 > a1 || o0 > o1) null else Box(a0, a1, o0, o1)
        }

        /**
         * A box that holds every place within `radiusM` metres of a centre, whatever the radius: the longitude
         * half-width is the exact extent of a circle on the sphere, asin(sin(r / R) / cos(latitude)), where a box
         * scaled by 1 / cos(latitude) alone misses places near the east and west edges of a circle of some kilometres.
         * The same as `coveringBox` in core/src/geo/cell.ts, clamped to the data bounds.
         */
        fun coveringBox(lat5: Int, lon5: Int, radiusM: Double): Box? {
            val angle = radiusM / Grid.EARTH_RADIUS_M
            val cosLat = StrictMath.cos(((lat5 / 1e5) * Math.PI) / 180)
            val dla5 = Math.ceil(((angle * 180) / Math.PI) * 1e5).toInt() + 1
            val ratio = StrictMath.sin(angle) / cosLat
            val dlo5 = if (ratio >= 1) 36000000 else Math.ceil(((StrictMath.asin(ratio) * 180) / Math.PI) * 1e5).toInt() + 1
            return clamp(lat5 - dla5, lat5 + dla5, lon5 - dlo5, lon5 + dlo5)
        }
    }
}
