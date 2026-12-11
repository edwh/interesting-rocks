package io.github.edwh.interestingrocks.alerts.platform

import java.util.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The small plain parts: the ids of alerts and outbox rows, and the rate of the running notice's updates. */
class SmallPartsTest {
    // ---- ids ----

    @Test
    fun `JV-IDS-01 an alert id is eight lowercase hex characters REQ-12`() {
        val ids = IdSource(Random(7))
        repeat(200) {
            val id = ids.alertId()
            assertTrue(id, Regex("^[0-9a-f]{8}$").matches(id))
        }
    }

    @Test
    fun `JV-IDS-02 the same random source gives the same ids and different ones give different ids REQ-12`() {
        assertEquals(IdSource(Random(42)).alertId(), IdSource(Random(42)).alertId())
        val ids = IdSource(Random(1))
        val seen = (1..2000).map { ids.alertId() }.toSet()
        assertEquals(2000, seen.size)
    }

    @Test
    fun `JV-IDS-03 a row id is a version 4 uuid in lowercase REQ-12`() {
        val ids = IdSource(Random(3))
        repeat(100) {
            val u = ids.uuid()
            assertTrue(u, Regex("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$").matches(u))
        }
        assertEquals(100, (1..100).map { ids.uuid() }.toSet().size)
    }

    @Test
    fun `JV-IDS-04 the default source is a secure random one REQ-12`() {
        assertTrue(IdSource().isSecure)
        assertFalse(IdSource(Random(1)).isSecure)
    }

    // ---- the running notice's rate ----

    @Test
    fun `JV-STATUS-01 the first text is posted at once REQ-12`() {
        assertTrue(StatusThrottle().offer("Finding your position…", 0))
    }

    @Test
    fun `JV-STATUS-02 the same text is never posted again REQ-12`() {
        val t = StatusThrottle()
        t.offer("a", 0)
        assertFalse(t.offer("a", 100_000))
        assertFalse(t.offer("a", 1_000_000))
    }

    @Test
    fun `JV-STATUS-03 a changed text waits until 30 seconds after the last post REQ-12`() {
        val t = StatusThrottle()
        assertTrue(t.offer("a", 1_000))
        assertFalse(t.offer("b", 1_000 + 29_999))
        assertTrue(t.offer("b", 1_000 + 30_000))
        assertFalse(t.offer("c", 1_000 + 30_000 + 29_999))
        assertTrue(t.offer("c", 1_000 + 60_000))
    }

    @Test
    fun `JV-STATUS-04 a text held back is posted by a later offer of it, and one that changed back to the posted text is not REQ-12`() {
        val t = StatusThrottle()
        t.offer("a", 0)
        assertFalse(t.offer("b", 10_000))
        assertFalse(t.offer("a", 20_000))
        assertTrue(t.offer("b", 40_000))
    }

    @Test
    fun `JV-STATUS-05 a forced text is posted whatever the time, and starts the 30 seconds again REQ-12`() {
        val t = StatusThrottle()
        t.offer("a", 0)
        assertTrue(t.force("Location is off. Tap to turn it on", 5_000))
        assertFalse(t.offer("b", 6_000))
        assertTrue(t.offer("b", 35_000))
    }

    @Test
    fun `JV-STATUS-06 forcing the text already shown posts nothing REQ-12`() {
        val t = StatusThrottle()
        t.offer("a", 0)
        assertFalse(t.force("a", 5_000))
    }

    @Test
    fun `JV-STATUS-07 after reset the next text is posted at once REQ-12`() {
        val t = StatusThrottle()
        t.offer("a", 0)
        t.reset()
        assertTrue(t.offer("a", 1))
    }
}
