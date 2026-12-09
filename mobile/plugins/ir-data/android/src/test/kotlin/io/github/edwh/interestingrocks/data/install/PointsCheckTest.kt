package io.github.edwh.interestingrocks.data.install

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PointsCheckTest {
    private val exampleHash = "a0a1a2a3a4a5a6a7a8a9aaabacadaeaf" + "0".repeat(32)

    @Test
    fun `JV-DATA-01 the 104-byte example of data md 2-2 passes the check REQ-05`() {
        val b = Fixtures.hexFile("points-example.hex")
        assertEquals(104, b.size)
        assertEquals("b44bf743653103bd4104faa11e25807e1c5c477fb6d9b87e2e217dadad82d465", sha256Hex(b))
        assertNull(PointsCheck.check(b, 2, exampleHash))
    }

    @Test
    fun `JV-DATA-02 the fixture v1 points file matches its manifest numbers and passes REQ-05`() {
        val b = Fixtures.v1Points
        val pts = Fixtures.v1Expected["points"] as Map<*, *>
        assertEquals(pts["sha256"], sha256Hex(b))
        assertEquals(pts["bytes"], b.size.toLong())
        val records = (Fixtures.v1Expected["counts"] as Map<*, *>)["places"] as Long
        assertNull(PointsCheck.check(b, records, Fixtures.v1Expected["contentHash"] as String))
    }

    @Test
    fun `JV-DATA-03 each broken header field is found and named REQ-05`() {
        val good = Fixtures.hexFile("points-example.hex")
        fun broken(at: Int, v: Int): ByteArray = good.copyOf().also { it[at] = v.toByte() }
        assertTrue(PointsCheck.check(broken(0, 0x48), 2, exampleHash)!!.contains("magic"))
        assertTrue(PointsCheck.check(broken(4, 2), 2, exampleHash)!!.contains("formatVersion"))
        assertTrue(PointsCheck.check(broken(6, 65), 2, exampleHash)!!.contains("headerBytes"))
        assertTrue(PointsCheck.check(broken(24, 0x69), 2, exampleHash)!!.contains("fileBytes"))
        assertTrue(PointsCheck.check(good, 3, exampleHash)!!.contains("recordCount"))
        assertTrue(PointsCheck.check(broken(50, 0), 2, exampleHash)!!.contains("contentHash16"))
        assertTrue(PointsCheck.check(good.copyOf(103), 2, exampleHash)!!.contains("fileBytes"))
        assertTrue(PointsCheck.check(good.copyOf(40), 2, exampleHash)!!.contains("shorter"))
        // the first directory entry must start at record 0
        assertTrue(PointsCheck.check(broken(68, 1), 2, exampleHash)!!.contains("record 0"))
    }

    @Test
    fun `JV-DATA-04 a cell directory out of order fails REQ-05`() {
        val b = Fixtures.v1Points.copyOf()
        // swap the cell ids of the first two directory entries
        for (i in 0 until 4) {
            val t = b[64 + i]; b[64 + i] = b[72 + i]; b[72 + i] = t
        }
        val records = (Fixtures.v1Expected["counts"] as Map<*, *>)["places"] as Long
        assertTrue(PointsCheck.check(b, records, Fixtures.v1Expected["contentHash"] as String)!!.contains("ascending"))
    }
}
