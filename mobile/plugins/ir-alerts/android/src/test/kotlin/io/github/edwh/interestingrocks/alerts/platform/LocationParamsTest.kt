package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.Plan
import io.github.edwh.interestingrocks.alerts.engine.Priority
import io.github.edwh.interestingrocks.alerts.engine.RequestPlan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the two location sources ask the system for, from the engine's request plan (alerts.md 8.3), and how a position becomes a fix. */
class LocationParamsTest {
    private fun plan(priority: Priority, interval: Long, dist: Int, delay: Long, level: Int = 1) = RequestPlan(priority, interval, dist, delay, level)

    // ---- the fused provider ----

    @Test
    fun `JV-LOC-01 fused high plan asks for high accuracy at the plan interval, half of it as the fastest, and the plan distance REQ-12`() {
        val p = LocationParams.fused(plan(Priority.HIGH, 10000, 15, 20000))
        assertTrue(p.highAccuracy)
        assertEquals(10000L, p.intervalMs)
        assertEquals(5000L, p.minUpdateIntervalMs)
        assertEquals(15f, p.minDistM, 0f)
        assertEquals(20000L, p.maxDelayMs)
    }

    @Test
    fun `JV-LOC-02 fused balanced plan is the balanced priority REQ-12`() {
        assertFalse(LocationParams.fused(plan(Priority.BALANCED, 60000, 50, 120000, 3)).highAccuracy)
    }

    @Test
    fun `JV-LOC-03 no batching delay stays zero and a delay under the interval is lifted to it, which the fused builder would refuse REQ-12`() {
        assertEquals(0L, LocationParams.fused(plan(Priority.HIGH, 5000, 0, 0, 0)).maxDelayMs)
        assertEquals(10000L, LocationParams.fused(plan(Priority.HIGH, 10000, 0, 4000)).maxDelayMs)
    }

    @Test
    fun `JV-LOC-04 every row of the plan table gives a request the fused builder accepts REQ-12`() {
        for (level in 0..4) {
            val p = LocationParams.fused(Plan.requestFor(level, null, null))
            assertTrue("level $level interval", p.intervalMs > 0)
            assertTrue("level $level fastest", p.minUpdateIntervalMs in 1..p.intervalMs)
            assertTrue("level $level delay", p.maxDelayMs == 0L || p.maxDelayMs >= p.intervalMs)
            assertTrue("level $level distance", p.minDistM >= 0f)
        }
    }

    @Test
    fun `JV-LOC-05 two plans that ask the same thing of the system are the same request, so a plan change need not re-request REQ-12`() {
        val a = LocationParams.fused(plan(Priority.HIGH, 10000, 15, 20000, 1))
        val b = LocationParams.fused(plan(Priority.HIGH, 10000, 15, 20000, 2))
        assertEquals(a, b)
        assertNotEquals(a, LocationParams.fused(plan(Priority.HIGH, 10000, 25, 20000, 1)))
    }

    // ---- the framework provider ----

    @Test
    fun `JV-LOC-06 framework high plan uses GPS and network when the phone has both REQ-12`() {
        assertEquals(listOf("gps", "network"), LocationParams.frameworkProviders(plan(Priority.HIGH, 5000, 0, 0, 0), hasGps = true, hasNetwork = true))
    }

    @Test
    fun `JV-LOC-07 framework balanced plan uses network when there is one, else GPS REQ-12`() {
        val b = plan(Priority.BALANCED, 60000, 50, 0, 3)
        assertEquals(listOf("network"), LocationParams.frameworkProviders(b, hasGps = true, hasNetwork = true))
        assertEquals(listOf("gps"), LocationParams.frameworkProviders(b, hasGps = true, hasNetwork = false))
    }

    @Test
    fun `JV-LOC-08 a phone with only one provider gets that one, and one with none gets none REQ-12`() {
        val h = plan(Priority.HIGH, 5000, 0, 0, 0)
        assertEquals(listOf("gps"), LocationParams.frameworkProviders(h, hasGps = true, hasNetwork = false))
        assertEquals(listOf("network"), LocationParams.frameworkProviders(h, hasGps = false, hasNetwork = true))
        assertEquals(emptyList<String>(), LocationParams.frameworkProviders(h, hasGps = false, hasNetwork = false))
    }

    // ---- a position becomes a fix ----

    @Test
    fun `JV-LOC-09 a position becomes a fix with the monotonic time in milliseconds and the wall time given REQ-12`() {
        val f = FixMaker.make(51.5, -1.25, elapsedRealtimeNanos = 7_654_321_999_000L, wallMs = 1_800_000_000_000L, accuracyM = 12.5f, speedMps = 1.4f, utcOffsetMin = 60)
        assertEquals(7_654_321L, f.elapsedMs)
        assertEquals(1_800_000_000_000L, f.wallMs)
        assertEquals(51.5, f.lat, 0.0)
        assertEquals(-1.25, f.lon, 0.0)
        assertEquals(12.5, f.accuracyM!!, 0.0)
        assertEquals(1.4f.toDouble(), f.speedMps!!, 0.0)
        assertEquals(60, f.utcOffsetMin)
    }

    @Test
    fun `JV-LOC-10 an unknown accuracy or speed stays unknown, which the engine treats as unusable or as no gate REQ-12`() {
        val f = FixMaker.make(51.5, -1.0, 1_000_000L, 5L, accuracyM = null, speedMps = null, utcOffsetMin = 0)
        assertNull(f.accuracyM)
        assertNull(f.speedMps)
    }

    @Test
    fun `JV-LOC-11 the local offset is read at the fix's own wall time from the zone, so a zone change follows REQ-12`() {
        val zone = java.util.TimeZone.getTimeZone("Europe/London")
        val summer = java.time.LocalDateTime.of(2026, 7, 1, 12, 0).toInstant(java.time.ZoneOffset.UTC).toEpochMilli()
        val winter = java.time.LocalDateTime.of(2026, 12, 1, 12, 0).toInstant(java.time.ZoneOffset.UTC).toEpochMilli()
        assertEquals(60, FixMaker.offsetMin(zone, summer))
        assertEquals(0, FixMaker.offsetMin(zone, winter))
    }
}
