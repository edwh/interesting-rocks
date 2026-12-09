package io.github.edwh.interestingrocks.alerts.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The request plan of alerts.md 4.7. Same cases as the TypeScript plan tests. */
class PlanTest {
    private val s = 4 // the stationary row

    private fun plan(priority: Priority, interval: Long, minDist: Int, maxDelay: Long, level: Int) = RequestPlan(priority, interval, minDist, maxDelay, level)

    @Test
    fun `JV-PLAN-01 inside a radius or a place under 300 m is level 0 and the bands below follow REQ-12`() {
        assertEquals(0, Plan.wantedLevel(null, inside = true, stationary = false))
        assertEquals(0, Plan.wantedLevel(299.0, inside = false, stationary = false))
        assertEquals(1, Plan.wantedLevel(300.0, inside = false, stationary = false))
        assertEquals(1, Plan.wantedLevel(999.0, inside = false, stationary = false))
        assertEquals(2, Plan.wantedLevel(1000.0, inside = false, stationary = false))
        assertEquals(2, Plan.wantedLevel(2999.0, inside = false, stationary = false))
        assertEquals(3, Plan.wantedLevel(3000.0, inside = false, stationary = false))
        assertEquals(3, Plan.wantedLevel(null, inside = false, stationary = false))
    }

    @Test
    fun `JV-PLAN-02 stationary and not inside is the stationary row and inside beats stationary REQ-12`() {
        assertEquals(s, Plan.wantedLevel(100.0, inside = false, stationary = true))
        assertEquals(s, Plan.wantedLevel(null, inside = false, stationary = true))
        assertEquals(0, Plan.wantedLevel(100.0, inside = true, stationary = true))
    }

    @Test
    fun `JV-PLAN-03 each row of the table with no cap when the nearest place is far REQ-12`() {
        assertEquals(plan(Priority.HIGH, 5000, 5, 0, 0), Plan.requestFor(0, 100.0, 1.4))
        assertEquals(plan(Priority.BALANCED, 20000, 30, 40000, 1), Plan.requestFor(1, 800.0, 1.4))
        assertEquals(plan(Priority.BALANCED, 45000, 75, 90000, 2), Plan.requestFor(2, 2500.0, 1.4))
        assertEquals(plan(Priority.BALANCED, 90000, 150, 180000, 3), Plan.requestFor(3, 4000.0, 1.4))
        assertEquals(plan(Priority.BALANCED, 90000, 150, 180000, 3), Plan.requestFor(3, null, null))
        assertEquals(plan(Priority.BALANCED, 120000, 50, 240000, 4), Plan.requestFor(s, 50.0, 0.0))
    }

    @Test
    fun `JV-PLAN-04 a walker at level 1 at the band edge is not capped because the table is smaller REQ-12`() {
        assertEquals(20000L, Plan.requestFor(1, 300.0, 1.4).intervalMs)
    }

    @Test
    fun `JV-PLAN-05 a cyclist over 3 m per s at level 1 and 400 m away gets 15625 ms and twice that as delay REQ-12`() {
        val r = Plan.requestFor(1, 400.0, 4.5)
        assertEquals(15625L, r.intervalMs)
        assertEquals(31250L, r.maxDelayMs)
    }

    @Test
    fun `JV-PLAN-06 the interval never goes below 5000 ms REQ-12`() {
        val r = Plan.requestFor(1, 200.0, 5.0)
        assertEquals(5000L, r.intervalMs)
        assertEquals(10000L, r.maxDelayMs)
    }

    @Test
    fun `JV-PLAN-07 a place closer than the 150 m gap gives the floor and not a negative interval REQ-12`() {
        assertEquals(5000L, Plan.requestFor(2, 100.0, 1.0).intervalMs)
    }

    @Test
    fun `JV-PLAN-08 an unknown speed uses the walking worst case and exactly 3 m per s is still walking REQ-12`() {
        assertEquals(20000L, Plan.requestFor(1, 400.0, null).intervalMs)
        assertEquals(20000L, Plan.requestFor(1, 400.0, 3.0).intervalMs)
        assertEquals(15625L, Plan.requestFor(1, 400.0, 3.01).intervalMs)
    }

    private class Far(val nearestM: Double, val stationary: Boolean = false, val inside: Boolean = false, val speed: Double = 1.4)

    private fun next(st: PlanState, c: Far, elapsedMs: Long) = Plan.next(st, PlanInput(c.nearestM, c.speed, c.stationary, c.inside, elapsedMs))

    @Test
    fun `JV-PLAN-09 the first plan is level 1 REQ-12`() {
        assertEquals(1, PlanState().level)
    }

    @Test
    fun `JV-PLAN-10 going faster happens at once REQ-12`() {
        val st = PlanState()
        assertEquals(0, next(st, Far(100.0), 1000).level)
        assertEquals(0, st.level)
    }

    @Test
    fun `JV-PLAN-11 going slower waits until the slower level has been wanted for 60 s of elapsed time REQ-12`() {
        val st = PlanState()
        st.level = 0
        val far = Far(2000.0)
        assertEquals(0, next(st, far, 10000).level)
        assertEquals(0, next(st, far, 69999).level)
        assertEquals(2, next(st, far, 70000).level)
        assertNull(st.slowerSinceMs)
    }

    @Test
    fun `JV-PLAN-12 a slower level wanted only for a moment resets the wait REQ-12`() {
        val st = PlanState()
        st.level = 0
        val far = Far(2000.0)
        val near = Far(100.0)
        next(st, far, 10000)
        next(st, near, 40000)
        assertNull(st.slowerSinceMs)
        next(st, far, 50000)
        assertEquals(0, next(st, far, 100000).level)
        assertEquals(2, next(st, far, 110000).level)
    }

    @Test
    fun `JV-PLAN-13 into the stationary row takes 60 s too and leaving it is at once REQ-12`() {
        val st = PlanState()
        val still = Far(800.0, stationary = true, speed = 0.0)
        assertEquals(1, next(st, still, 0).level)
        assertEquals(1, next(st, still, 59999).level)
        assertEquals(s, next(st, still, 60000).level)
        assertEquals(1, next(st, Far(800.0), 61000).level)
    }

    @Test
    fun `JV-PLAN-14 while waiting to slow down the request keeps the cap of the level it is at REQ-12`() {
        val st = PlanState()
        val r = next(st, Far(400.0, speed = 5.0), 0)
        assertEquals(1, r.level)
        assertEquals(15625L, r.intervalMs)
    }

    // ---- the silence rule (alerts.md 4.7 rule 6); the same cases as CU-ALERT-84 to 88 ----

    private val level1 = Plan.requestFor(1, null, null)
    private val level3 = Plan.requestFor(3, null, null)
    private val still = Plan.requestFor(s, null, null)

    @Test
    fun `JV-PLAN-15 the silence wait is the interval plus the maximum delay doubled for each burst in a row and held to 10 minutes REQ-12`() {
        assertEquals(60000L, Plan.silenceWaitMs(level1, 0))
        assertEquals(120000L, Plan.silenceWaitMs(level1, 1))
        assertEquals(480000L, Plan.silenceWaitMs(level1, 3))
        assertEquals(600000L, Plan.silenceWaitMs(level1, 4))
        assertEquals(600000L, Plan.silenceWaitMs(level1, 40))
        assertEquals(270000L, Plan.silenceWaitMs(level3, 0))
        assertEquals(360000L, Plan.silenceWaitMs(still, 0))
        assertEquals(600000L, Plan.silenceWaitMs(still, 1))
    }

    @Test
    fun `JV-PLAN-16 the first silence call starts the clock and nothing is due before it REQ-12`() {
        val st = PlanState()
        assertNull(Plan.silenceDue(st, level1))
        assertEquals(level1, Plan.silence(st, 1000, level1))
        assertEquals(61000L, Plan.silenceDue(st, level1))
    }

    @Test
    fun `JV-PLAN-17 no position for the wait asks for high accuracy for at most 120 s then the level from before comes back REQ-12`() {
        val st = PlanState()
        Plan.silence(st, 0, level1)
        assertEquals(level1, Plan.silence(st, 59999, level1))
        val high = Plan.silence(st, 60000, level1)
        assertEquals(Priority.HIGH, high.priority)
        assertEquals(0, high.level)
        assertEquals(180000L, Plan.silenceDue(st, high))
        assertEquals(high, Plan.silence(st, 179999, high))
        assertEquals(level1, Plan.silence(st, 180000, high))
        assertEquals(1, st.level)
        assertEquals(300000L, Plan.silenceDue(st, level1))
    }

    @Test
    fun `JV-PLAN-18 level 0 held by a position stays while positions come and with none for 120 s gives way to level 1 as a burst that found nothing REQ-12`() {
        val st = PlanState()
        val r = next(st, Far(200.0), 0)
        assertEquals(0, r.level)
        assertEquals(120000L, Plan.silenceDue(st, r))
        assertEquals(r, Plan.silence(st, 119999, r))
        next(st, Far(200.0), 100000)
        assertEquals(220000L, Plan.silenceDue(st, r))
        val down = Plan.silence(st, 220000, r)
        assertEquals(level1, down)
        assertEquals(1, st.level)
        assertEquals(1, st.bursts)
        assertEquals(220000L + 120000L, Plan.silenceDue(st, down))
    }

    @Test
    fun `JV-PLAN-20 a silence call later than the time named acts then and the next wait counts from it REQ-12`() {
        val st = PlanState()
        Plan.silence(st, 0, level1)
        val high = Plan.silence(st, 95000, level1)
        assertEquals(0, high.level)
        assertEquals(95000L + 120000L, Plan.silenceDue(st, high))
        assertEquals(level1, Plan.silence(st, 300000, high))
        assertEquals(300000L + 120000L, Plan.silenceDue(st, level1))
    }

    private fun near(elapsedMs: Long, nearestM: Double = 0.0) = PlanInput(nearestM, null, false, false, elapsedMs)

    private val here = CoarseSpot(54.0, -2.0, 900.0)

    @Test
    fun `JV-PLAN-21 a coarse call for level 0 is a burst of at most 120 s that gives way to the stationary level and the next try is at the doubled wait REQ-12`() {
        val st = PlanState()
        Plan.silence(st, 0, level1)
        val high = Plan.coarse(st, near(20000), here, level1)
        assertEquals(Priority.HIGH, high.priority)
        assertEquals(0, high.level)
        assertEquals(140000L, Plan.silenceDue(st, high))
        val rest = Plan.silence(st, 140000, high)
        assertEquals(still, rest)
        assertEquals(140000L + 600000L, Plan.silenceDue(st, rest))
    }

    @Test
    fun `JV-PLAN-22 more coarse calls from where the phone lay change nothing REQ-12`() {
        val st = PlanState()
        Plan.silence(st, 0, level1)
        val high = Plan.coarse(st, near(20000), here, level1)
        assertEquals(high, Plan.coarse(st, near(25000), CoarseSpot(54.0045, -2.0, 900.0), high))
        assertEquals(140000L, Plan.silenceDue(st, high))
        val rest = Plan.silence(st, 140000, high)
        assertEquals(rest, Plan.coarse(st, near(200000), here, rest))
        assertEquals(740000L, Plan.silenceDue(st, rest))
    }

    @Test
    fun `JV-PLAN-23 a coarse call from farther than the two accuracies together is a movement and the doubling starts again REQ-12`() {
        val st = PlanState()
        Plan.silence(st, 0, level1)
        var r = Plan.coarse(st, near(20000), CoarseSpot(54.0, -2.0, 80.0), level1)
        r = Plan.silence(st, 140000, r)
        r = Plan.silence(st, 740000, r)
        r = Plan.silence(st, 860000, r)
        assertEquals(2, st.bursts)
        val moved = Plan.coarse(st, near(900000), CoarseSpot(54.0018, -2.0, 80.0), r)
        assertEquals(0, moved.level)
        assertEquals(1, st.bursts)
        assertEquals(1020000L, Plan.silenceDue(st, moved))
    }

    @Test
    fun `JV-PLAN-25 a coarse call that is not a movement does at its time what the silence rule had due REQ-12`() {
        val st = PlanState()
        Plan.silence(st, 0, level1)
        val high = Plan.coarse(st, near(20000), here, level1)
        assertEquals(high, Plan.coarse(st, near(139999), here, high))
        val rest = Plan.coarse(st, near(150000), here, high)
        assertEquals(still, rest)
        assertEquals(150000L + 600000L, Plan.silenceDue(st, rest))
        val again = Plan.coarse(st, near(760000), here, rest)
        assertEquals(0, again.level)
        assertEquals(880000L, Plan.silenceDue(st, again))
    }

    @Test
    fun `JV-PLAN-24 a coarse position that does not ask for level 0 is an ordinary position REQ-12`() {
        val st = PlanState()
        Plan.silence(st, 0, level1)
        val high = Plan.coarse(st, near(20000), here, level1)
        val r = Plan.coarse(st, near(30000, 500.0), here, high)
        assertNull(st.burstAtMs)
        assertEquals(30000L, st.slowerSinceMs)
        assertEquals(0, r.level)
        assertEquals(90000L, Plan.silenceDue(st, r))
    }

    @Test
    fun `JV-PLAN-19 a position ends the burst and a slower level wanted for 60 s is taken with no further position REQ-12`() {
        val st = PlanState()
        Plan.silence(st, 0, level1)
        val high = Plan.silence(st, 60000, level1)
        val r = Plan.next(st, PlanInput(null, null, false, false, 70000))
        assertEquals(0, r.level)
        assertNull(st.burstAtMs)
        assertEquals(130000L, Plan.silenceDue(st, r))
        assertEquals(high, Plan.silence(st, 129999, high))
        val down = Plan.silence(st, 130000, high)
        assertEquals(level3, down)
        assertEquals(70000L + 2 * 270000L, Plan.silenceDue(st, down))
    }
}
