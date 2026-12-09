package io.github.edwh.interestingrocks.alerts.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** State operations (alerts.md 4.3) and the settings defaults (2.2). Same cases as the TypeScript tests. */
class StateOpsTest {
    private val fire = StateOp.Fire("a", 1000, 5000, 5100000, -100000, 100)

    @Test
    fun `JV-STATEOPS-01 fire records the place as told and not yet left REQ-12`() {
        val s = StateOps.emptyState()
        StateOps.applyOp(s, fire)
        assertEquals(FiredEntry("a", 1000, 5000, false, 5100000, -100000, 100), s.fired["a"])
    }

    @Test
    fun `JV-STATEOPS-02 fire again replaces the entry and clears left REQ-12`() {
        val s = StateOps.emptyState()
        StateOps.applyOps(s, listOf(fire, StateOp.Left("a"), fire.copy(firedMs = 9000, rearmMs = 19000)))
        val e = s.fired.getValue("a")
        assertEquals(9000L, e.firedMs)
        assertEquals(19000L, e.rearmMs)
        assertFalse(e.left)
    }

    @Test
    fun `JV-STATEOPS-03 left marks an entry and does nothing for an unknown place REQ-12`() {
        val s = StateOps.emptyState()
        StateOps.applyOps(s, listOf(fire, StateOp.Left("a"), StateOp.Left("zz")))
        assertTrue(s.fired.getValue("a").left)
        assertFalse(s.fired.containsKey("zz"))
    }

    @Test
    fun `JV-STATEOPS-04 rearm sets the re-arm time of an existing entry only REQ-12`() {
        val s = StateOps.emptyState()
        StateOps.applyOps(s, listOf(fire, StateOp.Rearm("a", 2000), StateOp.Rearm("zz", 2000)))
        assertEquals(2000L, s.fired.getValue("a").rearmMs)
        assertFalse(s.fired.containsKey("zz"))
    }

    @Test
    fun `JV-STATEOPS-05 forget removes an entry also when it is not there REQ-12`() {
        val s = StateOps.emptyState()
        StateOps.applyOps(s, listOf(fire, StateOp.Forget("a"), StateOp.Forget("a")))
        assertEquals(0, s.fired.size)
    }

    @Test
    fun `JV-STATEOPS-06 log keeps the alert times ascending and without repeats and pruneLog drops those before a time REQ-12`() {
        val s = StateOps.emptyState()
        StateOps.applyOps(s, listOf(StateOp.Log(300), StateOp.Log(100), StateOp.Log(300), StateOp.Log(200)))
        assertEquals(listOf(100L, 200L, 300L), s.alertLog)
        StateOps.applyOp(s, StateOp.PruneLog(200))
        assertEquals(listOf(200L, 300L), s.alertLog)
    }

    @Test
    fun `JV-STATEOPS-07 every operation can be applied twice with the same result REQ-12`() {
        val ops = listOf(fire, StateOp.Left("a"), StateOp.Rearm("a", 77), StateOp.Log(5), StateOp.PruneLog(1), StateOp.Forget("b"))
        val once = StateOps.emptyState()
        StateOps.applyOps(once, ops)
        val twice = StateOps.emptyState()
        StateOps.applyOps(twice, ops)
        StateOps.applyOps(twice, ops)
        assertEquals(StateOps.toPersisted(once), StateOps.toPersisted(twice))
    }

    @Test
    fun `JV-STATEOPS-08 the persisted shape round-trips sorted by place id so it is stable REQ-12`() {
        val s = StateOps.emptyState()
        StateOps.applyOps(s, listOf(fire.copy(placeId = "b"), fire, StateOp.Log(9)))
        val p = StateOps.toPersisted(s)
        assertEquals(listOf("a", "b"), p.fired.map { it.placeId })
        assertEquals(listOf(9L), p.alertLog)
        assertEquals(p, StateOps.toPersisted(StateOps.fromPersisted(p)))
    }

    @Test
    fun `JV-STATEOPS-09 a persisted copy shares nothing with the state it came from REQ-12`() {
        val s = StateOps.emptyState()
        StateOps.applyOp(s, fire)
        val p = StateOps.toPersisted(s)
        StateOps.applyOp(s, StateOp.Left("a"))
        assertFalse(p.fired[0].left)
        val back = StateOps.fromPersisted(p)
        assertNotSame(p.fired[0], back.fired.getValue("a"))
    }

    @Test
    fun `JV-STATEOPS-10 the defaults are thirteen layers highlights only quiet hours 22-00 to 07-00 and no vehicles REQ-12`() {
        val d = AlertSettings()
        assertEquals(
            listOf("goldsworthy", "gormley", "landart", "artwork", "prehistoric", "wells", "greenman", "follies", "trees", "caves", "rocks", "writers", "ghostsigns"),
            d.layerKeys,
        )
        assertTrue(d.highlightsOnly)
        assertTrue(d.onlyUnvisited)
        assertEquals(Nearness.NORMAL, d.nearness)
        assertEquals(BuzzStyle.VIBRATE, d.buzz)
        assertEquals(QuietHours(true, 1320, 420), d.quietHours)
        assertFalse(d.includeVehicles)
        assertEquals(Units.MI, d.units)
        assertTrue(d.showNamesOnLockScreen)
        assertTrue(d.pictures)
        assertEquals(0, d.autoStopHours)
    }
}
