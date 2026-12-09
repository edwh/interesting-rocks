package io.github.edwh.interestingrocks.alerts.engine

import java.nio.ByteBuffer
import java.nio.ByteOrder

/** One record for the test encoder. `approx` is null when not stated, else 0 or 1. */
data class TestRecord(
    val n: Int,
    val lat5: Int,
    val lon5: Int,
    val layer: Int,
    val access: Int = 0,
    val tier: Int = 1,
    val photo: Boolean = false,
    val approx: Int? = null,
)

/**
 * Writes a points file as data.md section 2.1 lays it out, for the tests only (the app only reads the file; the
 * data build writes it). Records may come in any order: they are sorted by (cell, n).
 */
object TestPointsEncoder {
    fun encode(records: List<TestRecord>, layerCount: Int, hash16: ByteArray = ByteArray(16) { (0xa0 + it).toByte() }): ByteArray {
        require(hash16.size == 16)
        val sorted = records.sortedWith(compareBy<TestRecord> { Grid.cellOf(it.lat5, it.lon5) }.thenBy { it.n })
        val firsts = ArrayList<IntArray>() // cell id, first record
        sorted.forEachIndexed { i, r ->
            val cell = Grid.cellOf(r.lat5, r.lon5)
            if (i == 0 || cell != Grid.cellOf(sorted[i - 1].lat5, sorted[i - 1].lon5)) firsts.add(intArrayOf(cell, i))
        }
        val recOffset = 64 + 8 * firsts.size
        val fileBytes = recOffset + 16 * sorted.size
        val b = ByteBuffer.allocate(fileBytes).order(ByteOrder.LITTLE_ENDIAN)
        b.put(byteArrayOf(0x49, 0x52, 0x50, 0x54))
        b.putShort(4, 1)
        b.putShort(6, 64)
        b.putInt(8, sorted.size)
        b.putInt(12, firsts.size)
        b.putInt(16, 64)
        b.putInt(20, recOffset)
        b.putInt(24, fileBytes)
        b.putInt(28, 4900000)
        b.putInt(32, -1100000)
        b.putShort(36, 1000)
        b.putShort(38, 2000)
        b.putInt(40, 2048)
        b.putShort(44, layerCount.toShort())
        for (i in 0 until 16) b.put(48 + i, hash16[i])
        firsts.forEachIndexed { j, e ->
            b.putInt(64 + 8 * j, e[0])
            b.putInt(64 + 8 * j + 4, e[1])
        }
        sorted.forEachIndexed { i, r ->
            val o = recOffset + 16 * i
            b.putInt(o, r.lat5)
            b.putInt(o + 4, r.lon5)
            b.putInt(o + 8, r.n)
            b.put(o + 12, r.layer.toByte())
            b.put(o + 13, r.access.toByte())
            b.put(o + 14, r.tier.toByte())
            val flags = (if (r.photo) 1 else 0) or (if (r.approx == null) 0 else 4 or (if (r.approx == 1) 2 else 0))
            b.put(o + 15, flags.toByte())
        }
        return b.array()
    }
}
