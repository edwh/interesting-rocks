package io.github.edwh.interestingrocks.data.install

import org.junit.Assert.assertEquals
import org.junit.Test

class HexTest {
    @Test
    fun `JV-DATA-00 bytes are written as lower-case hex REQ-05`() {
        assertEquals("00ff10", toHex(byteArrayOf(0, -1, 16)))
    }
}
