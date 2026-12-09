package io.github.edwh.interestingrocks.data.install

import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * The points file check of data.md 11.5 step 5 (layout in section 2.1): magic, formatVersion, header and
 * offsets, fileBytes, recordCount against the manifest, contentHash16 against the manifest's contentHash, and
 * the cell directory ascending. Returns null when the file is good, else the detail.
 */
object PointsCheck {
    const val HEADER_BYTES = 64

    fun check(bytes: ByteArray, expectedRecords: Long, contentHash: String, formatVersion: Long = 1): String? {
        if (bytes.size < HEADER_BYTES) return "shorter than the header (${bytes.size} bytes)"
        val b = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        if (bytes[0] != 0x49.toByte() || bytes[1] != 0x52.toByte() || bytes[2] != 0x50.toByte() || bytes[3] != 0x54.toByte()) {
            return "bad magic"
        }
        val version = b.getShort(4).toInt() and 0xffff
        if (version.toLong() != formatVersion) return "formatVersion $version, expected $formatVersion"
        val headerBytes = b.getShort(6).toInt() and 0xffff
        if (headerBytes != HEADER_BYTES) return "headerBytes $headerBytes"
        val records = u32(b, 8)
        val cells = u32(b, 12)
        val dirOffset = u32(b, 16)
        val recOffset = u32(b, 20)
        val fileBytes = u32(b, 24)
        if (dirOffset != 64L) return "dirOffset $dirOffset"
        if (recOffset != 64L + 8L * cells) return "recOffset $recOffset for $cells cells"
        if (fileBytes != bytes.size.toLong()) return "fileBytes $fileBytes but the file has ${bytes.size}"
        if (fileBytes != recOffset + 16L * records) return "fileBytes $fileBytes for $records records"
        if (records != expectedRecords) return "recordCount $records, expected $expectedRecords"
        val want = hexToBytes(contentHash) ?: return "the manifest's contentHash is not hex"
        for (i in 0 until 16) if (bytes[48 + i] != want[i]) return "contentHash16 differs from the manifest"
        var prevCell = -1L
        var prevFirst = -1L
        for (j in 0 until cells.toInt()) {
            val cell = u32(b, 64 + 8 * j)
            val first = u32(b, 64 + 8 * j + 4)
            if (j == 0 && first != 0L) return "the first cell does not start at record 0"
            if (cell <= prevCell) return "cell directory not ascending at entry $j"
            if (first < prevFirst || first >= records) return "cell directory record index out of order at entry $j"
            prevCell = cell
            prevFirst = first
        }
        return null
    }

    private fun u32(b: ByteBuffer, at: Int): Long = b.getInt(at).toLong() and 0xffffffffL

    private fun hexToBytes(hex: String): ByteArray? {
        if (hex.length < 32 || hex.length % 2 != 0) return null
        val out = ByteArray(hex.length / 2)
        for (i in out.indices) {
            val v = hex.substring(2 * i, 2 * i + 2).toIntOrNull(16) ?: return null
            out[i] = v.toByte()
        }
        return out
    }
}
