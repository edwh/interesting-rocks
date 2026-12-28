package io.github.edwh.interestingrocks.alerts.engine

import java.time.LocalDateTime
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The rules of alerts.md 4.4 one at a time, with one place (the well) and fixes placed in metres south of it, so that
 * every distance is known without the engine. The same cases as core/src/alerts/engine.test.ts, written again here:
 * they pin the boundaries that the shared traces step over.
 */
class AlertEngineTest {
    private val well = TestPlace(1, "wells-a", 0, 51.5, -1.0, name = "The Well")
    private val w0: Long = LocalDateTime.of(2026, 6, 14, 10, 0, 0).toInstant(ZoneOffset.UTC).toEpochMilli()

    private class Rig(val engine: AlertEngine, val world: TestWorld, val marks: Marks, val settings: AlertSettings)

    private fun marksOf(visited: List<Int> = emptyList(), wanted: List<Int> = emptyList(), hidden: List<Int> = emptyList()): Marks {
        val m = Marks()
        m.set(MarkKind.VISITED, visited)
        m.set(MarkKind.WANTED, wanted)
        m.set(MarkKind.HIDDEN, hidden)
        return m
    }

    private fun make(
        places: List<TestPlace> = listOf(well),
        settings: AlertSettings = AlertSettings(),
        marks: Marks = Marks(),
        state: PersistedEngineState? = null,
    ): Rig {
        val world = TestWorlds.build(places)
        return Rig(AlertEngine(EngineParts(world.index, world.directory, marks, settings, state)), world, marks, settings)
    }

    private fun Rig.reload(settings: AlertSettings = this.settings, state: PersistedEngineState? = null) =
        engine.reload(world.index, world.directory, marks, settings, state)

    /** A fix `south` metres south of the place `from`. */
    private fun fixAt(
        tMs: Long,
        south: Double,
        accuracyM: Double? = 30.0,
        speedMps: Double? = 1.4,
        utcOffsetMin: Int = 0,
        wallMs: Long? = null,
        from: TestPlace = well,
        lat: Double? = null,
        lon: Double? = null,
    ) = Fix(wallMs ?: (w0 + tMs), tMs, lat ?: TestWorlds.northBy(from.lat, -south), lon ?: from.lon, accuracyM, speedMps, utcOffsetMin)

    private fun reason(d: Decision): String? = d.reason?.wire

    private fun reasons(ds: List<Decision>): List<String?> = ds.map { if (it.status == Status.ALERT) "ALERT" else it.reason?.wire }

    private fun ids(d: Decision): List<String> = d.alert!!.places.map { it.placeId }

    // ---- the accuracy gate and validity (steps 1 to 3) ----

    @Test
    fun `JV-ENGINE-01 a fix with accuracy over 60 m or unknown is not used REQ-12`() {
        val e = make().engine
        assertEquals("accuracy", reason(e.onFix(fixAt(0, 50.0, accuracyM = 61.0))))
        assertEquals("accuracy", reason(e.onFix(fixAt(1000, 50.0, accuracyM = null))))
        assertEquals("pending", reason(e.onFix(fixAt(2000, 50.0, accuracyM = 60.0))))
    }

    @Test
    fun `JV-ENGINE-02 an unusable fix does not reset a streak inside then a bad fix then inside again confirms REQ-12`() {
        val e = make().engine
        assertEquals("pending", reason(e.onFix(fixAt(0, 50.0))))
        assertEquals("accuracy", reason(e.onFix(fixAt(5000, 50.0, accuracyM = 80.0))))
        assertEquals(Status.ALERT, e.onFix(fixAt(10000, 50.0)).status)
    }

    @Test
    fun `JV-ENGINE-03 positions that cannot be real are invalid not a number out of range and 0 0 REQ-12`() {
        val e = make().engine
        assertEquals("invalid", reason(e.onFix(fixAt(0, 50.0, lat = Double.NaN))))
        assertEquals("invalid", reason(e.onFix(fixAt(1000, 50.0, lon = Double.POSITIVE_INFINITY))))
        assertEquals("invalid", reason(e.onFix(fixAt(2000, 50.0, lat = 91.0))))
        assertEquals("invalid", reason(e.onFix(fixAt(3000, 50.0, lon = -181.0))))
        assertEquals("invalid", reason(e.onFix(fixAt(4000, 50.0, lat = 0.0, lon = 0.0))))
        assertEquals("invalid", reason(e.onFix(fixAt(5000, 50.0, lat = -0.0, lon = 0.0))))
    }

    @Test
    fun `JV-ENGINE-04 a fix no later than the last accepted one is stale REQ-12`() {
        val e = make().engine
        assertEquals("idle", reason(e.onFix(fixAt(10000, 300.0))))
        assertEquals("stale", reason(e.onFix(fixAt(10000, 300.0))))
        assertEquals("stale", reason(e.onFix(fixAt(9000, 300.0))))
        assertEquals("idle", reason(e.onFix(fixAt(10001, 300.0))))
    }

    // ---- confirmation by two fixes (step 13) ----

    @Test
    fun `JV-ENGINE-05 inside the radius on one fix is pending and on a second fix it alerts REQ-12`() {
        val e = make().engine
        val a = e.onFix(fixAt(0, 60.0))
        val b = e.onFix(fixAt(5000, 55.0))
        assertEquals("pending", reason(a))
        assertNull(a.alert)
        assertEquals(Status.ALERT, b.status)
        assertNull(b.reason)
        assertEquals(listOf("wells-a"), ids(b))
    }

    @Test
    fun `JV-ENGINE-06 one fix is enough at accuracy 25 m or better and not at 26 m REQ-12`() {
        assertEquals(Status.ALERT, make().engine.onFix(fixAt(0, 60.0, accuracyM = 25.0)).status)
        assertEquals("pending", reason(make().engine.onFix(fixAt(0, 60.0, accuracyM = 26.0))))
    }

    @Test
    fun `JV-ENGINE-07 two inside fixes more than 120 s apart do not confirm and exactly 120 s does REQ-12`() {
        val e = make().engine
        assertEquals("pending", reason(e.onFix(fixAt(0, 60.0))))
        assertEquals("pending", reason(e.onFix(fixAt(121000, 60.0))))
        assertEquals(Status.ALERT, e.onFix(fixAt(126000, 60.0)).status)
        val f = make().engine
        f.onFix(fixAt(0, 60.0))
        assertEquals(Status.ALERT, f.onFix(fixAt(120000, 60.0)).status)
    }

    @Test
    fun `JV-ENGINE-08 stepping out of the radius between two inside fixes starts the count again REQ-12`() {
        val e = make().engine
        val ds = listOf(fixAt(0, 60.0), fixAt(5000, 140.0), fixAt(10000, 60.0), fixAt(15000, 140.0), fixAt(20000, 60.0)).map { e.onFix(it) }
        assertEquals(listOf("pending", "idle", "pending", "idle", "pending"), reasons(ds))
    }

    // ---- radius ----

    @Test
    fun `JV-ENGINE-09 a place 90 m away is inside the 100 m radius and 110 m is not REQ-12`() {
        assertEquals("pending", reason(make().engine.onFix(fixAt(0, 90.0))))
        assertEquals("idle", reason(make().engine.onFix(fixAt(0, 110.0))))
    }

    @Test
    fun `JV-ENGINE-10 an approximate place reaches 100 m further REQ-12`() {
        val approx = well.copy(approx = true)
        assertEquals("pending", reason(make(listOf(approx)).engine.onFix(fixAt(0, 190.0))))
        assertEquals("idle", reason(make(listOf(approx)).engine.onFix(fixAt(0, 210.0))))
        assertEquals("idle", reason(make().engine.onFix(fixAt(0, 190.0))))
    }

    @Test
    fun `JV-ENGINE-11 a prehistoric site reaches 150 m and a well 100 m and close and wide change both REQ-12`() {
        val site = well.copy(id = "prehistoric-a", layer = 1)
        fun r(places: List<TestPlace>, nearness: Nearness, south: Double) = reason(make(places, AlertSettings(nearness = nearness)).engine.onFix(fixAt(0, south)))
        assertEquals("pending", r(listOf(site), Nearness.NORMAL, 140.0))
        assertEquals("idle", r(listOf(site), Nearness.NORMAL, 160.0))
        assertEquals("pending", r(listOf(site), Nearness.CLOSE, 100.0))
        assertEquals("idle", r(listOf(site), Nearness.CLOSE, 120.0))
        assertEquals("pending", r(listOf(site), Nearness.WIDE, 215.0))
        assertEquals("pending", r(listOf(well), Nearness.WIDE, 140.0))
        assertEquals("idle", r(listOf(well), Nearness.WIDE, 160.0))
        assertEquals("pending", r(listOf(well), Nearness.CLOSE, 70.0))
        assertEquals("idle", r(listOf(well), Nearness.CLOSE, 80.0))
    }

    @Test
    fun `JV-ENGINE-12 the fix and the radius meet in the 350 m box an approximate large site at 320 m is found REQ-12`() {
        val site = well.copy(id = "prehistoric-a", layer = 1, approx = true)
        assertEquals("pending", reason(make(listOf(site), AlertSettings(nearness = Nearness.WIDE)).engine.onFix(fixAt(0, 320.0))))
    }

    // ---- eligibility through the engine ----

    @Test
    fun `JV-ENGINE-13 a layer that is off and a hidden visited or gone place do not alert REQ-12`() {
        fun idle(rig: Rig) = reason(rig.engine.onFix(fixAt(0, 50.0, accuracyM = 10.0)))
        assertEquals("idle", idle(make(listOf(well.copy(layer = 3)))))
        assertEquals("idle", idle(make(listOf(well.copy(access = 3)))))
        assertEquals("idle", idle(make(marks = marksOf(hidden = listOf(1)))))
        assertEquals("idle", idle(make(marks = marksOf(visited = listOf(1)))))
    }

    @Test
    fun `JV-ENGINE-14 a wanted place in a layer that is off alerts REQ-12`() {
        val d = make(listOf(well.copy(layer = 3)), marks = marksOf(wanted = listOf(1))).engine.onFix(fixAt(0, 50.0, accuracyM = 10.0))
        assertEquals(Status.ALERT, d.status)
        assertTrue(d.alert!!.places[0].wanted)
    }

    @Test
    fun `JV-ENGINE-15 reload with new settings takes effect at once a layer removed stops alerting REQ-12`() {
        val rig = make()
        assertEquals(300.0, rig.engine.onFix(fixAt(0, 300.0)).nearestM!!, 0.5)
        rig.reload(AlertSettings(layerKeys = listOf("goldsworthy")))
        val d = rig.engine.onFix(fixAt(5000, 50.0, accuracyM = 10.0))
        assertEquals("idle", reason(d))
        assertNull(d.nearestM)
    }

    // ---- told once, the cool-down and leaving ----

    private fun walkIn(e: AlertEngine, t: Long): Decision {
        e.onFix(fixAt(t, 60.0))
        return e.onFix(fixAt(t + 5000, 55.0))
    }

    private val fourteenDays = 14L * 24 * 3600 * 1000

    @Test
    fun `JV-ENGINE-16 an alert records the place as told with a re-arm 14 days later and logs the time REQ-12`() {
        val d = walkIn(make().engine, 0)
        assertEquals(listOf("fire", "log", "pruneLog"), d.ops.map { it.op })
        assertEquals(StateOp.Fire("wells-a", w0 + 5000, w0 + 5000 + 1209600000, 5150000, -100000, 100), d.ops[0])
        assertEquals(StateOp.Log(w0 + 5000), d.ops[1])
        assertEquals(StateOp.PruneLog(w0 + 5000 - 3600000), d.ops[2])
    }

    @Test
    fun `JV-ENGINE-17 no second alert while the person stays inside REQ-12`() {
        val e = make().engine
        walkIn(e, 0)
        assertEquals(List(4) { "idle" }, reasons(listOf(10000L, 70000L, 130000L, 190000L).map { e.onFix(fixAt(it, 50.0)) }))
    }

    @Test
    fun `JV-ENGINE-18 leaving twice the radius is noted and the place stays told for 14 days after returning REQ-12`() {
        val e = make().engine
        walkIn(e, 0)
        assertEquals(listOf<StateOp>(StateOp.Left("wells-a")), e.onFix(fixAt(10000, 250.0)).ops)
        assertEquals(listOf("idle", "idle"), reasons(listOf(e.onFix(fixAt(15000, 60.0)), e.onFix(fixAt(20000, 55.0)))))
    }

    @Test
    fun `JV-ENGINE-19 after 14 days and leaving the place alerts again REQ-12`() {
        val e = make().engine
        walkIn(e, 0)
        e.onFix(fixAt(10000, 250.0))
        val later = fourteenDays + 100000
        val a = e.onFix(fixAt(20000, 60.0, wallMs = w0 + later))
        val b = e.onFix(fixAt(25000, 55.0, wallMs = w0 + later + 5000))
        assertEquals("pending", reason(a))
        assertEquals(Status.ALERT, b.status)
    }

    @Test
    fun `JV-ENGINE-20 after 14 days without having left the place does not alert REQ-12`() {
        val e = make().engine
        walkIn(e, 0)
        val later = fourteenDays + 100000
        val a = e.onFix(fixAt(20000, 60.0, wallMs = w0 + later))
        val b = e.onFix(fixAt(25000, 55.0, wallMs = w0 + later + 5000))
        assertEquals(listOf("idle", "idle"), reasons(listOf(a, b)))
    }

    @Test
    fun `JV-ENGINE-21 before 14 days having left it does not alert REQ-12`() {
        val e = make().engine
        walkIn(e, 0)
        e.onFix(fixAt(10000, 250.0))
        assertEquals("idle", reason(e.onFix(fixAt(20000, 60.0, wallMs = w0 + fourteenDays - 100000))))
    }

    @Test
    fun `JV-ENGINE-22 the leave test uses the radius stored when it was told not today's setting REQ-12`() {
        val rig = make()
        walkIn(rig.engine, 0)
        rig.reload(AlertSettings(nearness = Nearness.WIDE))
        assertEquals(emptyList<StateOp>(), rig.engine.onFix(fixAt(10000, 180.0)).ops)
        assertEquals(listOf<StateOp>(StateOp.Left("wells-a")), rig.engine.onFix(fixAt(15000, 220.0)).ops)
    }

    @Test
    fun `JV-ENGINE-23 state given at the start is honoured a place told a minute ago and not left stays quiet REQ-12`() {
        val state = PersistedEngineState(
            listOf(FiredEntry("wells-a", w0 - 60000, w0 - 60000 + 1209600000, false, 5150000, -100000, 100)),
            listOf(w0 - 60000),
        )
        assertEquals("idle", reason(make(state = state).engine.onFix(fixAt(0, 40.0, accuracyM = 10.0))))
    }

    @Test
    fun `JV-ENGINE-24 a place whose re-arm has passed and which was left is forgotten after the ten-minute interval REQ-12`() {
        val state = PersistedEngineState(listOf(FiredEntry("old", w0 - 2_000_000_000L, w0 - 1_000_000_000L, true, 5150000, -100000, 100)), emptyList())
        val e = make(state = state).engine
        assertEquals(listOf<StateOp>(StateOp.Forget("old")), e.onFix(fixAt(0, 400.0)).ops)
        assertEquals(emptyList<FiredEntry>(), e.persistedState().fired)
    }

    @Test
    fun `JV-ENGINE-25 forgetting happens at most once every ten minutes REQ-12`() {
        val rig = make()
        rig.engine.onFix(fixAt(0, 400.0))
        rig.engine.onFix(fixAt(1000, 400.0))
        rig.reload(state = PersistedEngineState(listOf(FiredEntry("old", 0, 1, true, 5150000, -100000, 100)), emptyList()))
        assertEquals(emptyList<StateOp>(), rig.engine.onFix(fixAt(2000, 400.0)).ops)
        assertEquals(emptyList<StateOp>(), rig.engine.onFix(fixAt(599999, 400.0)).ops)
        assertEquals(listOf<StateOp>(StateOp.Forget("old")), rig.engine.onFix(fixAt(600000, 400.0)).ops)
    }

    @Test
    fun `JV-ENGINE-26 past 5000 told places the oldest that have been left are forgotten and one not yet left never by size REQ-12`() {
        val here = Geo.toLat5(TestWorlds.northBy(51.5, -400.0))
        val fired = (0 until 5003).map { i ->
            FiredEntry("p%04d".format(i), w0 + i, w0 + 1_000_000_000_000L, i != 0, if (i == 0) here else 5000000, if (i == 0) -100000 else 0, 100)
        }
        val forgot = make(state = PersistedEngineState(fired, emptyList())).engine.onFix(fixAt(0, 400.0)).ops.filterIsInstance<StateOp.Forget>()
        assertEquals(listOf("p0001", "p0002", "p0003"), forgot.map { it.placeId })
    }

    // ---- Not now ----

    @Test
    fun `JV-ENGINE-27 not now shortens the re-arm to 24 hours from the tap and never lengthens it REQ-12`() {
        val e = make().engine
        e.onFix(fixAt(0, 60.0))
        e.onFix(fixAt(5000, 55.0))
        assertEquals(listOf<StateOp>(StateOp.Rearm("wells-a", w0 + 70000 + 86400000)), e.onAction(ActionType.NOT_NOW, listOf("wells-a", "unknown"), w0 + 70000))
        assertEquals(listOf<StateOp>(StateOp.Rearm("wells-a", w0 + 70000 + 86400000)), e.onAction(ActionType.NOT_NOW, listOf("wells-a"), w0 + 10 * 86400000))
    }

    @Test
    fun `JV-ENGINE-28 after not now 24 hours and having left it alerts again and before that it does not REQ-12`() {
        val e = make().engine
        e.onFix(fixAt(0, 60.0))
        e.onFix(fixAt(5000, 55.0))
        e.onAction(ActionType.NOT_NOW, listOf("wells-a"), w0 + 70000)
        e.onFix(fixAt(80000, 250.0))
        assertEquals("idle", reason(e.onFix(fixAt(90000, 60.0, wallMs = w0 + 86400000))))
        val lateA = e.onFix(fixAt(100000, 60.0, wallMs = w0 + 70000 + 86400000 + 1000))
        val lateB = e.onFix(fixAt(105000, 55.0, wallMs = w0 + 70000 + 86400000 + 6000))
        assertEquals("pending", reason(lateA))
        assertEquals(Status.ALERT, lateB.status)
    }

    @Test
    fun `JV-ENGINE-29 visited from an alert makes no engine operation the mark is the platform's REQ-12`() {
        assertEquals(emptyList<StateOp>(), make().engine.onAction(ActionType.VISITED, listOf("wells-a"), w0))
    }

    // ---- rate limits ----

    private val two = listOf(well, TestPlace(2, "wells-b", 0, 51.6, -1.0))

    @Test
    fun `JV-ENGINE-30 a second place due 30 s after an alert waits and alerts at 60 s if still inside REQ-12`() {
        val e = make(two).engine
        e.onFix(fixAt(0, 60.0))
        assertEquals(Status.ALERT, e.onFix(fixAt(5000, 55.0)).status)
        fun nearB(t: Long) = fixAt(t, 60.0, from = two[1])
        val first = e.onFix(nearB(30000))
        val second = e.onFix(nearB(35000))
        val third = e.onFix(nearB(64000))
        val fourth = e.onFix(nearB(65000))
        assertEquals(listOf("pending", "rate_gap", "rate_gap", "ALERT"), reasons(listOf(first, second, third, fourth)))
        assertEquals("wells-b", fourth.alert!!.places[0].placeId)
    }

    @Test
    fun `JV-ENGINE-31 the seventh alert within an hour waits until the first is an hour old REQ-12`() {
        val many = (0 until 8).map { TestPlace(it + 1, "wells-$it", 0, 51.5 + it * 0.01, -1.0) }
        val e = make(many).engine
        fun at(i: Int, t: Long) = fixAt(t, 60.0, accuracyM = 10.0, from = many[i])
        val results = (0 until 6).map { reasons(listOf(e.onFix(at(it, it * 120000L))))[0] }
        assertEquals(List(6) { "ALERT" }, results)
        val seventh = e.onFix(at(6, 6 * 120000L))
        assertEquals("rate_hour", reason(seventh))
        assertNull(seventh.alert)
        val later = e.onFix(at(6, 3600001))
        assertEquals(Status.ALERT, later.status)
        assertEquals(StateOp.PruneLog(w0 + 3600001 - 3600000), later.ops.first { it is StateOp.PruneLog })
    }

    @Test
    fun `JV-ENGINE-32 a wall clock that goes back does not lock alerts out entries from the future are ignored by both limits REQ-12`() {
        val day5 = w0 + 5 * 86400000L
        val state = PersistedEngineState(emptyList(), (0L..5L).map { day5 + it })
        assertEquals(Status.ALERT, make(state = state).engine.onFix(fixAt(0, 60.0, accuracyM = 10.0)).status)
    }

    @Test
    fun `JV-ENGINE-33 a place told with a wall time later than now stays told until the re-arm REQ-12`() {
        val state = PersistedEngineState(
            listOf(FiredEntry("wells-a", w0 + 86400000, w0 + 86400000 + 1209600000, true, 5150000, -100000, 100)),
            emptyList(),
        )
        assertEquals("idle", reason(make(state = state).engine.onFix(fixAt(0, 60.0, accuracyM = 10.0))))
    }

    // ---- quiet hours ----

    private fun quietAt(h: Int, m: Int): Long = LocalDateTime.of(2026, 6, 14, h, m).toInstant(ZoneOffset.UTC).toEpochMilli()

    @Test
    fun `JV-ENGINE-34 at 22-00 local nothing is said the place is not marked told and it alerts when quiet ends REQ-12`() {
        val e = make().engine
        val quiet = e.onFix(fixAt(0, 60.0, accuracyM = 10.0, wallMs = quietAt(22, 0)))
        assertEquals("quiet", reason(quiet))
        assertEquals(emptyList<StateOp>(), quiet.ops)
        assertEquals(emptyList<FiredEntry>(), e.persistedState().fired)
        assertEquals(Status.ALERT, e.onFix(fixAt(5000, 60.0, accuracyM = 10.0, wallMs = quietAt(7, 0))).status)
    }

    @Test
    fun `JV-ENGINE-35 21-59 alerts and the zone offset moves the hours REQ-12`() {
        assertEquals(Status.ALERT, make().engine.onFix(fixAt(0, 60.0, accuracyM = 10.0, wallMs = quietAt(21, 59))).status)
        assertEquals("quiet", reason(make().engine.onFix(fixAt(0, 60.0, accuracyM = 10.0, utcOffsetMin = 60, wallMs = quietAt(21, 0)))))
    }

    @Test
    fun `JV-ENGINE-36 with quiet hours switched off it alerts at night REQ-12`() {
        val e = make(settings = AlertSettings(quietHours = QuietHours(false, 1320, 420))).engine
        assertEquals(Status.ALERT, e.onFix(fixAt(0, 60.0, accuracyM = 10.0, wallMs = quietAt(23, 30))).status)
    }

    // ---- the speed gate ----

    @Test
    fun `JV-ENGINE-37 above 6 m per s smoothed nothing alerts and with vehicles on it alerts REQ-12`() {
        assertEquals("speed", reason(make().engine.onFix(fixAt(0, 60.0, accuracyM = 10.0, speedMps = 12.0))))
        assertEquals(Status.ALERT, make(settings = AlertSettings(includeVehicles = true)).engine.onFix(fixAt(0, 60.0, accuracyM = 10.0, speedMps = 12.0)).status)
    }

    @Test
    fun `JV-ENGINE-38 exactly 6 m per s is not over the gate REQ-12`() {
        assertEquals(Status.ALERT, make().engine.onFix(fixAt(0, 60.0, accuracyM = 10.0, speedMps = 6.0)).status)
    }

    @Test
    fun `JV-ENGINE-39 the speed is smoothed half the new reading and half the old REQ-12`() {
        val e = make().engine
        e.onFix(fixAt(0, 400.0, speedMps = 2.0))
        assertEquals(Status.ALERT, e.onFix(fixAt(60000, 60.0, accuracyM = 10.0, speedMps = 10.0)).status)
        val o = make().engine
        o.onFix(fixAt(0, 400.0, speedMps = 2.0))
        assertEquals("speed", reason(o.onFix(fixAt(60000, 60.0, accuracyM = 10.0, speedMps = 10.2))))
    }

    @Test
    fun `JV-ENGINE-40 a null speed is worked out from the distance over the time between fixes REQ-12`() {
        val e = make().engine
        e.onFix(fixAt(0, 600.0, speedMps = null, accuracyM = 10.0))
        assertEquals("speed", reason(e.onFix(fixAt(40000, 60.0, speedMps = null, accuracyM = 10.0))))
    }

    @Test
    fun `JV-ENGINE-41 a derived speed is not made from a gap over 120 s REQ-12`() {
        val e = make().engine
        e.onFix(fixAt(0, 600.0, speedMps = null, accuracyM = 10.0))
        assertEquals(Status.ALERT, e.onFix(fixAt(130000, 60.0, speedMps = null, accuracyM = 10.0)).status)
    }

    @Test
    fun `JV-ENGINE-42 a derived speed is made from a gap of 1 s or more and not from one under 1 s REQ-12`() {
        // 20 m in 1 s is 20 m/s: derived, the speed gate stops the alert; in 999 ms it is not derived, so nothing stops it
        val slow = make().engine
        slow.onFix(fixAt(0, 60.0, speedMps = null, accuracyM = 40.0))
        assertEquals("speed", reason(slow.onFix(fixAt(1000, 40.0, speedMps = null, accuracyM = 40.0))))
        val quick = make().engine
        quick.onFix(fixAt(0, 60.0, speedMps = null, accuracyM = 40.0))
        assertEquals(Status.ALERT, quick.onFix(fixAt(999, 40.0, speedMps = null, accuracyM = 40.0)).status)
    }

    @Test
    fun `JV-ENGINE-43 a gap over 120 s resets the smoothed speed to the new reading REQ-12`() {
        val e = make().engine
        e.onFix(fixAt(0, 400.0, speedMps = 20.0))
        assertEquals(Status.ALERT, e.onFix(fixAt(150000, 60.0, speedMps = 1.0, accuracyM = 10.0)).status)
    }

    // ---- the driving latch (step 5b, step 10; trips.md 6.2, decision I-63): the cases of CU-ALERT-256 to 270, written again.
    // Kotlin's Policy cannot be swapped, so the two edges the TypeScript tests pin with a policy of their own (a net speed and a
    // walk of exactly the constant) are pinned here a hair either side; and review 5's comparisons with the speed gate alone are
    // pinned by the numbers the TypeScript engine gives (where it is equal with and without the latch). ----

    /** A fix [south] metres south of the well and [east] metres east, with the speed the phone states. */
    private fun at(tMs: Long, speedMps: Double?, south: Double = 60.0, east: Double = 0.0, accuracyM: Double = 10.0): Fix {
        val lat = TestWorlds.northBy(well.lat, -south)
        return Fix(w0 + tMs, tMs, lat, well.lon + east / (TestWorlds.METRES_PER_DEG * Math.cos(lat * Math.PI / 180)), accuracyM, speedMps, 0)
    }

    /** A field of the engine, read for the latch's edges (the engine keeps it to itself; the screen reads quietForSpeed). */
    private fun field(e: AlertEngine, name: String): Any? = AlertEngine::class.java.getDeclaredField(name).let {
        it.isAccessible = true
        it.get(e)
    }

    private fun drivingOf(e: AlertEngine): Boolean = field(e, "driving") as Boolean

    /** 13 m/s (stated) from 3000 m south, a fix every 5 s: latched on the look at t = 20 s, 2740 m south. */
    private fun latched(settings: AlertSettings = AlertSettings()): Rig {
        val r = make(settings = settings)
        for (t in 0L..20000L step 5000L) r.engine.onFix(at(t, 13.0, 3000.0 - 13.0 * t / 1000))
        assertTrue(drivingOf(r.engine))
        return r
    }

    @Test
    fun `JV-ENGINE-65 a stated speed over 11 m per s latches at the first look 20 s after the window began and not at 19-999 s, and a stated 11 does not confirm REQ-12 REQ-21`() {
        val e = make().engine
        e.onFix(at(0, 12.0, 3000.0))
        e.onFix(at(10000, 12.0, 2880.0))
        e.onFix(at(19999, 12.0, 3000.0 - 12 * 19.999))
        assertFalse(drivingOf(e)) // the window is 19.999 s old: no look yet
        e.onFix(at(20000, 12.0, 2760.0))
        assertTrue(drivingOf(e))
        val eleven = make().engine
        for ((t, south) in listOf(0L to 3000.0, 10000L to 2880.0, 20000L to 2760.0)) eleven.onFix(at(t, 11.0, south))
        assertFalse(drivingOf(eleven))
    }

    @Test
    fun `JV-ENGINE-66 a net speed a hair over 11 m per s latches and a hair under does not REQ-12 REQ-21`() {
        fun latchesAfter(metres: Double): Boolean {
            val e = make().engine
            e.onFix(at(0, 20.0, 3000.0))
            e.onFix(at(20000, 20.0, 3000.0 - metres))
            return drivingOf(e)
        }
        assertFalse(latchesAfter(219.0)) // 10.95 m/s over 20 s
        assertTrue(latchesAfter(221.0)) // 11.05 m/s
    }

    @Test
    fun `JV-ENGINE-67 without a stated speed only a second look 20 s after the first and from the same place latches, and a look that finds the net speed down forgets the first REQ-12 REQ-21`() {
        val e = make().engine
        for (t in 0L..35000L step 5000L) e.onFix(at(t, null, 3000.0 - 12.0 * t / 1000))
        e.onFix(at(39999, null, 3000.0 - 12 * 39.999))
        assertFalse(drivingOf(e))
        e.onFix(at(40000, null, 2520.0))
        assertTrue(drivingOf(e))
        // seen at t = 20 s; the car then stands: the look at t = 25 s finds 9.6 m/s over 25 s and forgets it
        val stops = make().engine
        for (t in 0L..20000L step 5000L) stops.onFix(at(t, null, 3000.0 - 12.0 * t / 1000))
        for (t in 25000L..40000L step 5000L) stops.onFix(at(t, null, 2760.0))
        assertFalse(drivingOf(stops))
        // on again at 12 m/s from t = 40 s: the window from t = 45 s sees it at t = 65 s and confirms it at t = 85 s
        for (t in 45000L..80000L step 5000L) stops.onFix(at(t, null, 2760.0 - 12.0 * (t - 40000) / 1000))
        assertFalse(drivingOf(stops))
        stops.onFix(at(85000, null, 2760.0 - 12 * 45))
        assertTrue(drivingOf(stops))
    }

    private fun walkFromAt(e: AlertEngine): Long? {
        val p = field(e, "walkFrom") ?: return null
        return p.javaClass.getDeclaredField("elapsedMs").let {
            it.isAccessible = true
            it.getLong(p)
        }
    }

    @Test
    fun `JV-ENGINE-68 a walk ends it, 80 m from where it could begin at least 20 s on, and a wobble between its ends does not matter REQ-12 REQ-21`() {
        fun walk(eastWobble: Double): Pair<List<Boolean>, Any?> {
            val e = latched().engine
            val out = (1..13).map { k ->
                e.onFix(at(20000L + 5000L * k, 1.5, 2740.0 - 7.5 * k, if (k % 2 == 0) eastWobble else 0.0))
                drivingOf(e)
            }
            return out to field(e, "walkFrom")
        }
        val straight = walk(0.0)
        assertEquals(List(11) { true } + listOf(false, false), straight.first)
        assertEquals(straight.first, walk(3.0).first)
        assertNull(straight.second)
    }

    @Test
    fun `JV-ENGINE-69 80 m is enough and a hair under is not, and two steps running that state over 3, a smoothed speed over the gate or net travel over 3 m per s across 20 s move where the walk can begin, one such step does not REQ-12 REQ-21`() {
        // a hair either side of 80 m from the first slow fix (t = 25 s, 2732.5 m south), reached at k = 12
        fun endsAt12(lastSouth: Double): Boolean {
            val e = latched().engine
            for (k in 1..11) e.onFix(at(20000L + 5000L * k, 1.5, 2740.0 - 7.5 * k))
            e.onFix(at(80000, 1.5, lastSouth))
            return !drivingOf(e)
        }
        assertFalse(endsAt12(2732.5 - 79.95))
        assertTrue(endsAt12(2732.5 - 80.05))
        val smooth = latched().engine
        smooth.onFix(at(25000, 1.5, 2732.5))
        assertEquals(25000L, walkFromAt(smooth))
        smooth.onFix(at(30000, 1.5, 2725.0))
        assertEquals(25000L, walkFromAt(smooth))
        fun stated(speed: Double, fastKs: List<Int>): Int? {
            val e = latched().engine
            for (k in 1..20) {
                e.onFix(at(20000L + 5000L * k, if (k in fastKs) speed else 1.5, 2740.0 - 7.5 * k))
                if (!drivingOf(e)) return k
            }
            return null
        }
        assertEquals(19, stated(3.01, listOf(7, 8)))
        assertEquals(12, stated(3.01, listOf(7)))
        assertEquals(12, stated(3.01, listOf(7, 9)))
        assertEquals(12, stated(3.0, listOf(7, 8)))
        val jog = latched().engine
        fun posOf(k: Int) = if (k <= 1) 2740.0 - 7.5 * k else if (k <= 9) 2732.5 - 17.5 * (k - 1) else 2592.5 - 7.5 * (k - 9)
        for (k in 1..20) {
            jog.onFix(at(20000L + 5000L * k, 1.5, posOf(k)))
            assertEquals("k=$k", k < 20, drivingOf(jog))
        }
    }

    @Test
    fun `JV-ENGINE-70 the five minutes after the car last passed the gate end it exactly at a fix and at onSilence, travel over the gate starts them again, under it or a stated walking pace does not, and a sighting holds them back REQ-12 REQ-21`() {
        val stand = latched().engine
        for (t in 25000L..315000L step 5000L) stand.onFix(at(t, 0.0, 2740.0))
        stand.onFix(at(319999, 0.0, 2740.0))
        assertTrue(drivingOf(stand))
        stand.onFix(at(320000, 0.0, 2740.0))
        assertFalse(drivingOf(stand))
        val silent = latched().engine
        silent.onSilence(319999)
        assertTrue(drivingOf(silent))
        silent.onSilence(320000)
        assertFalse(drivingOf(silent))
        val town = latched().engine
        for (t in 25000L..300000L step 5000L) town.onFix(at(t, 8.0, 2740.0 - 8.0 * (t - 20000) / 1000))
        for (t in 305000L..595000L step 5000L) town.onFix(at(t, 0.0, 500.0))
        town.onFix(at(599999, 0.0, 500.0))
        assertTrue(drivingOf(town))
        town.onFix(at(600000, 0.0, 500.0))
        assertFalse(drivingOf(town))
        for ((v, stated) in listOf(5.0 to 5.0, 8.0 to 1.5)) {
            val slow = latched().engine
            for (t in 25000L..315000L step 5000L) slow.onFix(at(t, stated, 2740.0 - v * (t - 20000) / 1000))
            assertTrue("$v m/s, stated $stated", drivingOf(slow))
            slow.onFix(at(320000, stated, 2740.0 - v * 300))
            assertFalse("$v m/s, stated $stated", drivingOf(slow))
        }
        val seen = latched().engine
        for (t in 25000L..280000L step 5000L) seen.onFix(at(t, 0.0, 2740.0))
        seen.onFix(at(300000, null, 2340.0))
        seen.onSilence(600000)
        assertTrue(drivingOf(seen))
        seen.onFix(at(610000, 0.0, 2340.0))
        assertFalse(drivingOf(seen))
    }

    /** The scenario of CU-ALERT-262: the value of quietForSpeed before any fix and after each one. */
    private fun quietWhileDriving(includeVehicles: Boolean): List<Boolean> {
        val e = make(settings = AlertSettings(includeVehicles = includeVehicles)).engine
        val seen = arrayListOf(e.quietForSpeed) // no speed yet
        for (t in 0L..20000L step 5000L) e.onFix(at(t, 13.0, 560.0 - 13.0 * t / 1000)) // latched 300 m south at t = 20 s
        seen.add(e.quietForSpeed)
        assertEquals("accuracy", reason(e.onFix(at(25000, 13.0, 235.0, accuracyM = 500.0)))) // the last decision is not speed ...
        seen.add(e.quietForSpeed) // ... but the engine is as quiet as before
        // parked, then walking at 1.5 m/s: 7.5 m a step; the walk can begin at k = 2 (smoothed 7.25), 82.5 m from there at k = 13
        for (k in 2..13) {
            val d = e.onFix(at(20000L + 5000L * k, 1.5, 300.0 - 7.5 * k))
            assertEquals("k=$k", reason(d) == "speed", e.quietForSpeed) // on a trusted fix it is exactly the decision
            seen.add(e.quietForSpeed)
        }
        return seen
    }

    @Test
    fun `JV-ENGINE-71 quietForSpeed is step 10 for the present state, true across a coarse fix in a drive, false once 80 m are walked, never with fast travel allowed REQ-12 REQ-21`() {
        val quiet = quietWhileDriving(false)
        assertEquals(listOf(false, true, true), quiet.take(3))
        assertTrue(quiet.subList(3, quiet.size - 1).all { it }) // t = 30 s to 80 s
        assertFalse(quiet.last()) // t = 85 s: 82.5 m walked
        assertTrue(quietWhileDriving(true).none { it })
    }

    @Test
    fun `JV-ENGINE-72 with fast travel allowed the latch changes nothing though it still runs, and the switch changed while latched counts at once REQ-12 REQ-21`() {
        fun run(includeVehicles: Boolean): Rig {
            val r = make(settings = AlertSettings(includeVehicles = includeVehicles))
            for (t in 0L..20000L step 5000L) r.engine.onFix(at(t, 13.0, 385.0 - 13.0 * t / 1000)) // to 125 m south
            assertTrue(drivingOf(r.engine)) // it runs either way
            return r
        }
        // then parked 60 m south of the well: two slow steps, 65 m from where they began, are not yet a walk
        assertEquals(Status.ALERT, run(true).engine.onFix(at(30000, 1.0, 60.0)).status)
        val off = run(false)
        assertEquals("speed", reason(off.engine.onFix(at(30000, 1.0, 60.0)))) // smoothed 7: the gate
        assertEquals("speed", reason(off.engine.onFix(at(35000, 1.0, 60.0)))) // smoothed 4: latched
        off.reload(settings = AlertSettings(includeVehicles = true))
        assertEquals(Status.ALERT, off.engine.onFix(at(40000, 1.0, 60.0)).status)
        val on = run(true)
        on.reload(settings = AlertSettings(includeVehicles = false))
        assertEquals("speed", reason(on.engine.onFix(at(30000, 1.0, 60.0))))
        assertEquals("speed", reason(on.engine.onFix(at(35000, 1.0, 60.0))))
    }

    @Test
    fun `JV-ENGINE-73 an accepted jump keeps the latch as it was and empties the measures, so the walk can begin again only after it REQ-12 REQ-21`() {
        val e = latched().engine
        for (k in 1..7) e.onFix(at(20000L + 5000L * k, 1.5, 2740.0 - 7.5 * k))
        assertEquals("jump", reason(e.onFix(at(56000, 1.5, 2000.0))))
        assertEquals("speed", reason(e.onFix(at(57000, 1.5, 2001.0))))
        assertNull(field(e, "walkFrom"))
        for (k in 1..11) {
            e.onFix(at(57000L + 5000L * k, 1.5, 2001.0 - 7.5 * k))
            assertTrue("k=$k", drivingOf(e))
        }
        e.onFix(at(117000, 1.5, 2001.0 - 90))
        assertFalse(drivingOf(e))
    }

    @Test
    fun `JV-ENGINE-74 a start of watching empties the driving state, and a person who starts watching after a drive is told at once REQ-12 REQ-21`() {
        val e = latched().engine
        e.onFix(at(25000, 1.0, 2735.0))
        e.onFix(at(30000, 4.0, 2730.0)) // the walk has begun; one step states 4 m/s
        assertEquals(1, field(e, "fastSteps"))
        e.clearDriving()
        assertEquals(
            listOf(false, null, null, null, null, null, 0),
            listOf("driving", "travelFrom", "fastSeen", "lastFastMs", "lastLatchMs", "walkFrom", "fastSteps").map { field(e, it) },
        )
        assertEquals(Status.ALERT, e.onFix(at(200000, 1.0, 60.0)).status)
        val kept = latched().engine
        assertEquals("speed", reason(kept.onFix(at(200000, 1.0, 60.0))))
        // after emptying, the window begins at the first new fix, not at the last fix before
        val again = latched().engine
        again.clearDriving()
        for (t in 25000L..40000L step 5000L) again.onFix(at(t, 13.0, 3000.0 - 13.0 * t / 1000))
        assertFalse(drivingOf(again))
        again.onFix(at(45000, 13.0, 2415.0))
        assertTrue(drivingOf(again))
        // so a drive made while the app was hidden, over by the time it is shown, does not latch it 20 s later; no stated
        // speed (review 5, M6), so only the window beginning anew keeps it unlatched
        val hidden = latched().engine
        hidden.clearDriving()
        for ((t, south) in listOf(1520000L to -20000.0, 1530000L to -20010.0, 1540000L to -20020.0, 1550000L to -20030.0)) hidden.onFix(at(t, null, south))
        assertFalse(drivingOf(hidden))
    }

    @Test
    fun `JV-ENGINE-80 a fix on which the phone states a walking pace never counts towards driving, as the first sighting or as the second look, and drops a sighting REQ-12 REQ-21`() {
        val walker = make().engine
        for (t in 0L..60000L step 5000L) walker.onFix(at(t, 1.5, 3000.0 - 12.0 * t / 1000))
        assertFalse(drivingOf(walker))
        val e = make().engine
        for (t in 0L..35000L step 5000L) e.onFix(at(t, null, 3000.0 - 12.0 * t / 1000))
        e.onFix(at(40000, 2.0, 2520.0))
        assertFalse(drivingOf(e))
        assertNull(field(e, "fastSeen"))
        for (t in 45000L..75000L step 5000L) e.onFix(at(t, null, 2520.0 - 12.0 * (t - 40000) / 1000))
        assertFalse(drivingOf(e))
        e.onFix(at(80000, null, 2520.0 - 12 * 40))
        assertTrue(drivingOf(e))
    }

    // ---- the cases the lead session asked for with the corrections of 6.2 (a699646, 5820e50): (a) to (i), CU-ALERT-273 to 281 ----

    /** 13 m/s (stated), a fix every 5 s from t = 0 to [endT], ending [endSouth] m south of the well: latched at t = 20 s. */
    private fun driveTo(e: AlertEngine, endSouth: Double, endT: Long = 20000L) {
        for (t in 0L..endT step 5000L) e.onFix(at(t, 13.0, endSouth + 13.0 * (endT - t) / 1000))
        assertTrue(drivingOf(e))
    }

    @Test
    fun `JV-ENGINE-81 (a) 25 km driven in 30 minutes while not watching, watching starts at the place, told at once and not quiet 20 s and 40 s later REQ-12 REQ-21`() {
        val e = make().engine
        driveTo(e, 25060.0)
        e.clearDriving()
        assertEquals(Status.ALERT, e.onFix(at(1820000, null, 60.0)).status)
        for ((t, south) in listOf(1840000L to 32.0, 1860000L to 4.0)) {
            e.onFix(at(t, null, south))
            assertEquals("t=$t", listOf(false, false), listOf(drivingOf(e), e.quietForSpeed))
        }
    }

    @Test
    fun `JV-ENGINE-82 (b) the same drive with watching never stopped and no accepted fix in it, then fixes stating a walking pace, never driving after the drive and told at once REQ-12 REQ-21`() {
        val e = make().engine
        driveTo(e, 25060.0)
        assertEquals(Status.ALERT, e.onFix(at(1820000, 1.4, 60.0)).status)
        for ((t, south) in listOf(1840000L to 32.0, 1860000L to 4.0)) {
            e.onFix(at(t, 1.4, south))
            assertEquals("t=$t", listOf(false, false), listOf(drivingOf(e), e.quietForSpeed))
        }
    }

    @Test
    fun `JV-ENGINE-83 (c) while driving a gap of a minute and then walking, the first fix after it smoothed over the gate, the walk can begin only at that fix and the 80 m count from it REQ-12 REQ-21`() {
        val e = make().engine
        driveTo(e, 2740.0)
        e.onFix(at(80000, 1.4, 2040.0))
        assertEquals(80000L, walkFromAt(e))
        for (k in 1..11) {
            e.onFix(at(80000L + 5000L * k, 1.4, 2040.0 - 7 * k))
            assertTrue("k=$k", drivingOf(e))
        }
        e.onFix(at(140000, 1.4, 2040.0 - 84))
        assertFalse(drivingOf(e))
    }

    @Test
    fun `JV-ENGINE-84 (d) a position that strays 500 m and stays there for two fixes then comes back is never driving REQ-12 REQ-21`() {
        val e = make().engine
        var t = 0L
        while (t <= 600000L) {
            val south = 700 - 1.4 * (t / 1000.0)
            e.onFix(at(t, null, south, if (t == 380000L || t == 400000L) 500.0 else 0.0, 20.0))
            assertFalse("t=$t", drivingOf(e))
            t += 20000
        }
    }

    @Test
    fun `JV-ENGINE-85 (e) a real drive with no stated speeds, a fix every 20 s at 13 m per s, begins driving at the second look REQ-12 REQ-21`() {
        val e = make().engine
        e.onFix(at(0, null, 3000.0))
        e.onFix(at(20000, null, 2740.0))
        assertFalse(drivingOf(e))
        e.onFix(at(40000, null, 2480.0))
        assertTrue(drivingOf(e))
    }

    @Test
    fun `JV-ENGINE-86 (f) fast between scenes twice running with a walking pace stated on every fix is never driving REQ-12 REQ-21`() {
        val e = make().engine
        for ((t, south) in listOf(0L to 40000.0, 300000L to 28881.0, 305000L to 28881.0, 600000L to 17761.0, 900000L to 6642.0, 905000L to 6642.0)) {
            e.onFix(at(t, 1.4, south))
            assertFalse("t=$t", drivingOf(e))
        }
    }

    /** At home, one speedless fix 8 km on in the middle of a 16 km drive, then on foot from 16 km on: one fix every 10 s. */
    private fun midDrive(footSpeed: Double?): List<Boolean> {
        val e = make().engine
        e.onFix(at(0, 1.4, 20000.0))
        e.onFix(at(600000, null, 12000.0))
        return (0..8).map { k ->
            e.onFix(at(1200000L + 10000L * k, footSpeed, 4000.0 - 14 * k))
            drivingOf(e)
        }
    }

    @Test
    fun `JV-ENGINE-87 (g) one speedless fix in the middle of a drive then fixes on foot that state a walking pace is never driving REQ-12 REQ-21`() {
        assertTrue(midDrive(1.4).none { it })
    }

    @Test
    fun `JV-ENGINE-88 (h) what the rule cannot know, the same with speedless fixes on foot begins driving at the second look and ends after 80 m of walking steps REQ-12 REQ-21`() {
        assertEquals(listOf(true, true, true, true, true, true, false, false, false), midDrive(null))
    }

    @Test
    fun `JV-ENGINE-89 (i) a car seen fast and stopped at lights with fixes stating 0 stays driving, and the stated 0 neither ends it nor refreshes the five minutes REQ-12 REQ-21`() {
        val e = make().engine
        driveTo(e, 2545.0, 35000L)
        val lastFast = field(e, "lastFastMs") as Long
        e.onFix(at(40000, 0.0, 2500.0))
        var t = 45000L
        while (t < lastFast + 300000) {
            e.onFix(at(t, 0.0, 2500.0))
            assertTrue("t=$t", drivingOf(e))
            t += 5000
        }
        assertEquals(lastFast, field(e, "lastFastMs"))
        e.onFix(at(lastFast + 300000, 0.0, 2500.0))
        assertFalse(drivingOf(e))
    }

    // ---- the second round of review 5 (M1, M2): CU-ALERT-282 to 285, written again ----

    @Test
    fun `JV-ENGINE-90 80 m reached in under 20 s is not a walk, and the look 20 s on moves where the walk can begin REQ-12 REQ-21`() {
        val e = latched().engine
        e.onFix(at(25000, 1.5, 2732.5))
        e.onFix(at(40000, 1.0, 2732.5 - 85))
        assertTrue(drivingOf(e))
        e.onFix(at(45000, 1.0, 2732.5 - 85))
        assertTrue(drivingOf(e))
        assertEquals(45000L, walkFromAt(e))
    }

    /** Seconds of walking, and metres (to 0.1) from the first walking fix, at the fix where driving ends; null if never. */
    private fun released(e: AlertEngine, fixes: List<Triple<Long, Double?, Double>>): Pair<Long, Double>? {
        val first = fixes.first()
        for ((t, speed, north) in fixes) {
            e.onFix(at(t, speed, -north))
            if (!drivingOf(e)) return (t - first.first) / 1000 to Math.round((north - first.third) * 10) / 10.0
        }
        return null
    }

    @Test
    fun `JV-ENGINE-91 review 5 M1 a walk whose positions wobble as a phone's do ends driving at about 80 m, a fix a second or a fix every 5 s REQ-12 REQ-21`() {
        fun phone(wobble: Double): Pair<Long, Double>? {
            val e = make().engine
            for (t in 0L..60000L step 1000L) e.onFix(at(t, 15.0, 4000 - 15.0 * (t / 1000)))
            val n0 = -4000 + 15.0 * 61
            return released(e, (0 until 400).map { k -> Triple(61000L + 1000L * k, 1.4 as Double?, n0 + 1.4 * k + if (k % 10 == 9) wobble else 0.0) })
        }
        assertEquals(58L to 81.2, phone(0.0))
        assertEquals(58L to 81.2, phone(0.7))
        fun android(wobble: Double): Pair<Long, Double>? {
            val e = make().engine
            for (t in 0L..240000L step 5000L) e.onFix(at(t, 15.0, 3700 - 15.0 * (t / 1000)))
            val n0 = -3700 + 15.0 * 245
            return released(e, (0 until 80).map { k -> Triple(245000L + 5000L * k, 1.4 as Double?, n0 + 7.0 * k + if (k % 12 == 11) wobble else 0.0) })
        }
        assertEquals(60L to 84.0, android(0.0))
        assertEquals(55L to 80.5, android(3.5))
    }

    @Test
    fun `JV-ENGINE-92 review 5 M1 a brisk walker at 1-8 m per s whose stated speed wanders up to 2-6 ends driving at about 80 m REQ-12 REQ-21`() {
        val wander = listOf(1.8, 2.2, 2.6, 1.4, 1.0, 2.0, 1.6)
        fun walk(everyS: Long): Pair<Long, Double>? {
            val e = make().engine
            for (t in 0L..60000L step 5000L) e.onFix(at(t, 15.0, 2000 - 15.0 * (t / 1000)))
            val n0 = -2000 + 15.0 * 65
            return released(e, (0 until 200).map { k -> Triple(65000L + everyS * 1000 * k, wander[k % wander.size] as Double?, n0 + 1.8 * everyS * k) })
        }
        assertEquals(45L to 81.0, walk(5))
        assertEquals(45L to 81.0, walk(1))
    }

    @Test
    fun `JV-ENGINE-93 review 5 M2 an A-road and then eight minutes of 8 m per s streets with a stop of a minute every two minutes stays driving at every stop REQ-12 REQ-21`() {
        val e = make().engine
        var t = 0L
        var south = 5000.0
        fun fix(speed: Double) {
            e.onFix(at(t, speed, south))
            t += 5000
            south -= speed * 5
        }
        while (t < 120000) fix(25.0)
        repeat(4) {
            repeat(12) { fix(8.0) }
            repeat(12) {
                fix(0.0)
                assertEquals("t=$t", listOf(true, true), listOf(drivingOf(e), e.quietForSpeed))
            }
        }
    }

    // ---- the third round of review 5 (N1 to N4, and what was left of M1): CU-ALERT-286 to 292, written again. Where the
    // TypeScript tests set drivingMaxHoldMs aside to show the third version, these pin the fourth version's numbers alone. ----

    @Test
    fun `JV-ENGINE-94 a fix that itself states over 3 m per s does not end the quiet even 80 m from where the walk began, and the next walking fix does REQ-12 REQ-21`() {
        val e = latched().engine
        for (k in 1..13) {
            e.onFix(at(20000L + 5000L * k, if (k == 12) 3.5 else 1.5, 2740.0 - 7.5 * k))
            assertEquals("k=$k", k < 13, drivingOf(e))
        }
        assertNull(walkFromAt(e))
    }

    @Test
    fun `JV-ENGINE-95 with no stated speed a step's own speed is worked out over a step of 10 s or more and not under, so 3-3 m per s over 10 s at the 80 m holds the end back one fix and over 9-999 s does not REQ-12 REQ-21`() {
        fun walk(lastStepMs: Long): List<Boolean> {
            val e = latched().engine
            val out = mutableListOf<Boolean>()
            for (k in 1..6) {
                e.onFix(at(20000L + 10000L * k, null, 2740.0 - 15 * k))
                out.add(drivingOf(e))
            }
            e.onFix(at(80000L + lastStepMs, null, 2650.0 - 33))
            out.add(drivingOf(e))
            e.onFix(at(90000L + lastStepMs, null, 2650.0 - 48))
            out.add(drivingOf(e))
            return out
        }
        assertEquals(listOf(true, true, true, true, true, true, true, false), walk(10000))
        assertEquals(listOf(true, true, true, true, true, true, false, false), walk(9999))
    }

    @Test
    fun `JV-ENGINE-96 review 5 N1 a stop of over two minutes at lights then a first fix with no stated speed 90 m on inside a radius is still driving and quiet, the walk's start left where it was, and at exactly two minutes it is a step like any other REQ-12 REQ-21`() {
        fun toLights(): AlertEngine {
            val e = make().engine
            for (t in 0L..60000L step 5000L) e.onFix(at(t, 13.0, 208 + 13.0 * (60000 - t) / 1000))
            e.onFix(at(65000, 8.0, 168.0))
            e.onFix(at(70000, 3.5, 153.0))
            e.onFix(at(75000, 0.0, 150.0))
            return e
        }
        val lights = toLights()
        assertEquals(70000L, walkFromAt(lights))
        val pull = lights.onFix(at(205000, null, 60.0, accuracyM = 20.0))
        assertEquals(listOf<Any?>("speed", true, 70000L), listOf(reason(pull), drivingOf(lights), walkFromAt(lights)))
        assertEquals("speed", reason(lights.onFix(at(225000, null, -200.0, accuracyM = 20.0))))
        val twoMinutes = toLights()
        twoMinutes.onFix(at(195000, null, 60.0, accuracyM = 20.0))
        assertFalse(drivingOf(twoMinutes))
    }

    @Test
    fun `JV-ENGINE-97 review 5 the sitter, after three minutes sat with no fix then a first fix with no stated speed then walking, the 80 m count from where the car slowed and not from that fix REQ-12 REQ-21`() {
        val e = make().engine
        var t = 0L
        var south = 1500.0
        while (south > 400) {
            e.onFix(at(t, 13.0, south))
            t += 5000
            south -= 65
        }
        e.onFix(at(t, 6.0, 395.0))
        e.onFix(at(t + 5000, 2.0, 386.0))
        e.onFix(at(t + 10000, 0.0, 380.0))
        val from = walkFromAt(e)
        t += 10000 + 185000
        e.onFix(at(t, null, 373.0))
        assertEquals(listOf<Any?>(true, from), listOf(drivingOf(e), walkFromAt(e)))
        val startedAt = t
        south = 373.0
        while (drivingOf(e)) {
            t += 5000
            south -= 7
            e.onFix(at(t, 1.4, south))
        }
        assertEquals(45L to 85.0, (t - startedAt) / 1000 to 395 - south)
    }

    @Test
    fun `JV-ENGINE-98 review 5 N2 travel over the gate starts the hold again only within 15 minutes of the last travel over 11 m per s and not after REQ-12 REQ-21`() {
        val e = latched().engine
        assertEquals(20000L, field(e, "lastLatchMs"))
        var endedAt: Long? = null
        for (t in 25000L..1300000L step 5000L) {
            e.onFix(at(t, 8.0, 2740 - 8.0 * (t - 20000) / 1000))
            if (endedAt == null && !drivingOf(e)) endedAt = t
        }
        assertEquals(1200000L to 900000L, endedAt to field(e, "lastFastMs"))
    }

    @Test
    fun `JV-ENGINE-99 review 5 N2 a rider who once descends above 25 mph and rides on at 7 m per s for 19 minutes is told on the climb at 3-5 m per s 21 minutes after the descent REQ-12 REQ-21`() {
        fun distAt(s: Double) = 12 * minOf(s, 60.0) + 7 * minOf(maxOf(s - 60, 0.0), 1140.0) + 3.5 * maxOf(s - 1200, 0.0)
        val e = make().engine
        val out = mutableListOf<Decision>()
        for (t in 0L..1340000L step 5000L) {
            val s = t / 1000.0
            val d = e.onFix(at(t, if (s < 60) 12.0 else if (s < 1200) 7.0 else 3.5, 60 + distAt(1320.0) - distAt(s)))
            if (t >= 1250000) out.add(d)
        }
        assertTrue(reasons(out).contains("ALERT"))
    }

    @Test
    fun `JV-ENGINE-100 review 5 E3 a brisk walker whose phone states 3-1 m per s on every fourth fix is released at about 80 m, and a jogger stating 3-2 only by the five minutes REQ-12 REQ-21`() {
        fun walk(pace: Double, speedOf: (Int) -> Double): Pair<Long, Double>? {
            val e = make().engine
            for (t in 0L..240000L step 5000L) e.onFix(at(t, 15.0, 3600 - 15.0 * (t / 1000)))
            return released(e, (0 until 80).map { k -> Triple(245000L + 5000L * k, speedOf(k) as Double?, pace * 5 * (k + 1)) })
        }
        assertEquals(45L to 85.5, walk(1.9) { k -> if (k % 4 == 3) 3.1 else 1.9 })
        assertEquals(295L to 944.0, walk(3.2) { 3.2 })
    }

    // ---- review 5's scenarios (reviews/review-5-quiet-when-driving.md), each of which failed on the rule first built ----

    @Test
    fun `JV-ENGINE-75 review 5 L3 one position far off and back never latches a walker who has not driven, told as the gate alone would tell REQ-12 REQ-21`() {
        // walking north at 1.4 m/s from 700 m south with no stated speed; one fix lands offM east, dtOutMs after the one before
        fun walk(everyMs: Long, offM: Double, dtOutMs: Long, acc: Double): List<String?> {
            val e = make().engine
            val out = ArrayList<Decision>()
            var t = 0L
            while (t <= 600000L) {
                val south = 700 - 1.4 * (t / 1000.0)
                out.add(if (t == 380000L) e.onFix(at(t - everyMs + dtOutMs, null, south, offM, 30.0)) else e.onFix(at(t, null, south, 0.0, acc)))
                assertFalse("t=$t", drivingOf(e))
                t += everyMs
            }
            return reasons(out)
        }
        // what the TypeScript engine gives with the latch and with the speed gate alone (CU-ALERT-266): the first alert's index,
        // and how many fixes the gate held back
        for ((args, want) in listOf(
            Triple(20000L, 500.0, 20000L) to (22 to 3),
            Triple(20000L, 400.0, 30000L) to (23 to 4),
            Triple(1000L, 40.0, 1000L) to (429 to 4),
        )) {
            val rs = walk(args.first, args.second, args.third, if (args.first == 1000L) 10.0 else 20.0)
            assertEquals("${args.second} m", want, rs.indexOf("ALERT") to rs.count { it == "speed" })
            assertEquals(1, rs.count { it == "ALERT" })
        }
    }

    @Test
    fun `JV-ENGINE-76 review 5 L3 a few seconds over 11 m per s on a bicycle does not latch and the well is told as the gate alone would REQ-12 REQ-21`() {
        fun ride(n: Int, v: Double): List<String?> {
            val e = make().engine
            var t = 0L
            var south = 3000.0
            val out = ArrayList<Decision>()
            fun step(speed: Double) {
                out.add(e.onFix(at(t, speed, south)))
                assertFalse(drivingOf(e))
                t += 1000
                south -= speed
            }
            repeat(60) { step(5.0) }
            repeat(n) { step(v) }
            while (south > -300) step(5.0)
            return reasons(out)
        }
        for ((args, want) in listOf((3 to 12.0) to (576 to 5), (4 to 12.0) to (575 to 6), (1 to 18.0) to (578 to 3))) {
            val rs = ride(args.first, args.second)
            assertEquals("${args.first} at ${args.second}", want, rs.indexOf("ALERT") to rs.count { it == "speed" })
        }
    }

    @Test
    fun `JV-ENGINE-77 review 5 L1 a car stopped beside a place for up to three minutes with fixes while it stands or none is quiet standing and pulling away REQ-12 REQ-21`() {
        fun drive(): Pair<AlertEngine, Decision> {
            val e = make().engine
            for (i in 0 until 10) e.onFix(at(5000L * i, 13.0, 710.0 - 65 * i))
            return e to e.onFix(at(50000, 0.0, 60.0))
        }
        for (standMs in listOf(90000L, 125000L, 180000L)) {
            val (e, stop) = drive()
            val seen = arrayListOf(stop)
            var t = 50000L
            while (t < 50000L + standMs) {
                t += 5000
                seen.add(e.onFix(at(t, 0.0, 60.0 + (t / 5000) % 2)))
            }
            listOf(2.0, 4.0, 7.0, 10.0).forEachIndexed { i, v -> seen.add(e.onFix(at(t + 5000L * (i + 1), v, 55.0 - 10 * i))) }
            assertTrue("stood ${standMs / 1000} s: ${reasons(seen)}", reasons(seen).all { it == "speed" })
        }
        for (standMs in listOf(125000L, 180000L)) {
            for ((speed, acc) in listOf(2.0 to 10.0, null to 10.0, null to 25.0)) {
                val (e, _) = drive()
                val pull = e.onFix(at(50000 + standMs, speed, 55.0, 0.0, acc))
                val next = e.onFix(at(55000 + standMs, 5.0, 40.0))
                assertEquals("stood ${standMs / 1000} s, $speed m/s, $acc m", listOf("speed", "speed"), reasons(listOf(pull, next)))
            }
        }
    }

    @Test
    fun `JV-ENGINE-78 review 5 L2 a car at 25 m per s with no accepted fix for six minutes or 130 s then a fix with no stated speed inside a radius is quiet and so is the next REQ-12 REQ-21`() {
        for (gapS in listOf(360L, 130L)) {
            val e = make().engine
            val start = 60.0 + 25 * gapS + 1500
            for (t in 0L..60000L step 5000L) e.onFix(at(t, 25.0, start - 25.0 * t / 1000))
            assertEquals("accuracy", reason(e.onFix(at(60000 + gapS * 1000 / 2, 25.0, 1000.0, 0.0, 200.0))))
            val after = e.onFix(at(60000 + gapS * 1000, null, 60.0))
            val next = e.onFix(at(65000 + gapS * 1000, null, -65.0))
            assertEquals("$gapS s", listOf("speed", "speed"), reasons(listOf(after, next)))
        }
    }

    @Test
    fun `JV-ENGINE-79 review 5 L4 a person who parks, sits and walks is quiet until 80 m from where the car slowed to walking pace, about a minute, however long they sat REQ-12 REQ-21`() {
        fun walked(sitMs: Long): Pair<Double, Long> {
            val e = make().engine
            var t = 0L
            var south = 1500.0
            while (south > 400) {
                e.onFix(at(t, 13.0, south))
                t += 5000
                south -= 65
            }
            e.onFix(at(t, 6.0, 395.0))
            t += 5000
            e.onFix(at(t, 2.0, 386.0)) // 1.8 m/s over the ground
            t += 5000
            e.onFix(at(t, 0.0, 380.0))
            t += 5000 + sitMs
            south = 380.0
            val startedAt = t
            while (true) {
                e.onFix(at(t, 1.4, south))
                if (!e.quietForSpeed) return (395 - south) to (t - startedAt) / 1000
                t += 5000
                south -= 7
            }
        }
        for (sitMs in listOf(0L, 110000L)) assertEquals("sat ${sitMs / 1000} s", 85.0 to 50L, walked(sitMs))
    }

    // ---- the jump gate ----

    @Test
    fun `JV-ENGINE-44 a 400 m jump in 2 s is rejected REQ-12`() {
        val e = make().engine
        assertEquals("idle", reason(e.onFix(fixAt(0, 500.0, accuracyM = 10.0))))
        val jump = e.onFix(fixAt(2000, 60.0, accuracyM = 10.0))
        assertEquals("jump", reason(jump))
        assertNull(jump.alert)
    }

    @Test
    fun `JV-ENGINE-45 a second fix that agrees with the jump makes it the new baseline with the count started again REQ-12`() {
        val e = make().engine
        e.onFix(fixAt(0, 500.0, accuracyM = 10.0))
        assertEquals("jump", reason(e.onFix(fixAt(2000, 60.0, accuracyM = 10.0))))
        assertEquals("pending", reason(e.onFix(fixAt(4000, 62.0, accuracyM = 30.0))))
        assertEquals(Status.ALERT, e.onFix(fixAt(9000, 62.0, accuracyM = 30.0)).status)
    }

    @Test
    fun `JV-ENGINE-46 a jump followed by a fix back near the old place is dropped as a spike REQ-12`() {
        val e = make().engine
        e.onFix(fixAt(0, 500.0, accuracyM = 10.0))
        assertEquals("jump", reason(e.onFix(fixAt(2000, 60.0, accuracyM = 10.0))))
        assertEquals("idle", reason(e.onFix(fixAt(4000, 498.0, accuracyM = 10.0))))
    }

    @Test
    fun `JV-ENGINE-47 a fix more than 20 s after the last accepted one is not a jump however far it is REQ-12`() {
        val e = make().engine
        e.onFix(fixAt(0, 500.0, accuracyM = 10.0))
        assertEquals("jump", reason(e.onFix(fixAt(2000, 60.0, accuracyM = 10.0))))
        assertEquals("pending", reason(e.onFix(fixAt(21000, 62.0, accuracyM = 30.0))))
    }

    // ---- clusters ----

    private fun near(i: Int, m: Double) = TestPlace(i + 1, "wells-$i", 0, TestWorlds.northBy(51.5, m), -1.0)

    @Test
    fun `JV-ENGINE-49 two places 44 m apart make one alert ranked by distance REQ-12`() {
        val d = make(listOf(near(0, 0.0), near(1, 44.0))).engine.onFix(fixAt(0, 40.0, accuracyM = 10.0))
        assertEquals(AlertKind.CLUSTER, d.alert!!.kind)
        assertEquals(listOf("wells-0", "wells-1"), ids(d))
        assertEquals(2, d.alert!!.total)
        assertEquals(listOf("fire", "fire", "log", "pruneLog"), d.ops.map { it.op })
    }

    @Test
    fun `JV-ENGINE-50 a place with a streak of one joins the alert of a place that is due REQ-12`() {
        val e = make(listOf(near(0, 0.0), near(1, 160.0))).engine
        assertEquals("pending", reason(e.onFix(fixAt(0, 60.0))))
        val d = e.onFix(fixAt(5000, -70.0))
        assertEquals(Status.ALERT, d.status)
        assertEquals(listOf("wells-0", "wells-1"), ids(d))
    }

    @Test
    fun `JV-ENGINE-51 every place told in a cluster is recorded as told so none alerts again alone REQ-12`() {
        val e = make(listOf(near(0, 0.0), near(1, 44.0))).engine
        e.onFix(fixAt(0, 40.0, accuracyM = 10.0))
        assertEquals("idle", reason(e.onFix(fixAt(5000, 42.0, accuracyM = 10.0))))
    }

    @Test
    fun `JV-ENGINE-52 twenty places the model holds twelve and the total is twenty and all twenty are marked told REQ-12`() {
        val d = make((0 until 20).map { near(it, it.toDouble()) }).engine.onFix(fixAt(0, 30.0, accuracyM = 10.0))
        assertEquals(20, d.alert!!.total)
        assertEquals(12, d.alert!!.places.size)
        assertEquals(20, d.ops.count { it is StateOp.Fire })
    }

    @Test
    fun `JV-ENGINE-53 the lead place of a single alert carries its photo when pictures are on REQ-13`() {
        val photo = PhotoInfo("https://upload.wikimedia.org/x.jpg", "https://commons.wikimedia.org/wiki/File:X.jpg", "CC BY-SA 4.0", "A. Person")
        val d = make(listOf(well.copy(photo = photo))).engine.onFix(fixAt(0, 40.0, accuracyM = 10.0))
        assertEquals(photo.src, d.alert!!.photo!!.src)
        assertEquals("Photo: A. Person, CC BY-SA 4.0, via Wikimedia Commons", d.alert!!.credit)
        val off = make(listOf(well.copy(photo = photo)), AlertSettings(pictures = false)).engine.onFix(fixAt(0, 40.0, accuracyM = 10.0))
        assertNull(off.alert!!.photo)
    }

    @Test
    fun `JV-ENGINE-54 the alert model gives the distance in whole metres the bearing in whole degrees and the place position REQ-12`() {
        val p = make().engine.onFix(fixAt(0, 60.0, accuracyM = 10.0)).alert!!.places[0]
        assertEquals(AlertPlace("wells-a", "The Well", "wells", "Holy wells", null, 60, 0, 5150000, -100000, wanted = false, approx = false), p)
    }

    // ---- the request plan and nearestM ----

    @Test
    fun `JV-ENGINE-55 the first request is level 1 and a position 220 m from a place asks for level 0 at once REQ-12`() {
        val e = make().engine
        assertEquals(1, e.currentRequest().level)
        val d = e.onFix(fixAt(0, 220.0))
        assertEquals(RequestPlan(Priority.HIGH, 5000, 5, 0, 0), d.request)
        assertEquals(220.0, d.nearestM!!, 0.5)
    }

    @Test
    fun `JV-ENGINE-56 nothing within the 3 km box nearestM is null and after a minute the request is level 3 REQ-12`() {
        val e = make().engine
        val first = e.onFix(fixAt(0, 5000.0))
        assertNull(first.nearestM)
        assertEquals(1, first.request.level)
        assertEquals(3, e.onFix(fixAt(60000, 5000.0)).request.level)
    }

    @Test
    fun `JV-ENGINE-57 between wide searches nearestM is the cached one less the distance moved REQ-12`() {
        val e = make().engine
        assertEquals(1200.0, e.onFix(fixAt(0, 1200.0)).nearestM!!, 0.5)
        assertEquals(1100.0, e.onFix(fixAt(10000, 1100.0)).nearestM!!, 0.5)
    }

    @Test
    fun `JV-ENGINE-58 after 150 m of movement the search is made again REQ-12`() {
        val e = make().engine
        e.onFix(fixAt(0, 1200.0))
        val d = e.onFix(fixAt(10000, 1200.0, lon = -1.0 + 160 / (111194.9266 * Math.cos(51.5 * Math.PI / 180))))
        assertTrue(d.nearestM!! > 1205)
    }

    private class CountingIndex(private val inner: PointIndex) : PointIndex by inner {
        var reads = 0

        override fun forEachInBox(minLat5: Int, maxLat5: Int, minLon5: Int, maxLon5: Int, visitor: RecordVisitor) {
            reads++
            inner.forEachInBox(minLat5, maxLat5, minLon5, maxLon5, visitor)
        }
    }

    @Test
    fun `JV-ENGINE-59 after 120 s the search is made again even if the person has not moved REQ-12`() {
        val rig = make()
        rig.engine.onFix(fixAt(0, 1200.0))
        val counting = CountingIndex(rig.world.index)
        rig.engine.reload(counting, rig.world.directory, rig.marks, AlertSettings())
        rig.engine.onFix(fixAt(1000, 1200.0)) // reload emptied the cache: one wide search plus one decision box
        val afterFirst = counting.reads
        rig.engine.onFix(fixAt(2000, 1200.0)) // cache fresh: only the decision box
        assertEquals(1, counting.reads - afterFirst)
        rig.engine.onFix(fixAt(130000, 1200.0)) // cache is 129 s old: a wide search and the decision box
        assertEquals(3, counting.reads - afterFirst)
    }

    @Test
    fun `JV-ENGINE-60 stationary for 3 minutes drops to the slow row after a further minute of holding REQ-12`() {
        val e = make().engine
        var last: Decision? = null
        var t = 0L
        while (t <= 240000) {
            last = e.onFix(fixAt(t, 800.0, speedMps = 0.0))
            t += 20000
        }
        assertEquals(RequestPlan(Priority.BALANCED, 120000, 50, 240000, 4), last!!.request)
    }

    @Test
    fun `JV-ENGINE-61 the plan is worked out even when the speed gate stops the alert REQ-12`() {
        val d = make().engine.onFix(fixAt(0, 220.0, speedMps = 12.0))
        assertEquals("speed", reason(d))
        assertEquals(0, d.request.level)
    }

    @Test
    fun `JV-ENGINE-62 an unusable fix leaves the request as it was REQ-12`() {
        val e = make().engine
        e.onFix(fixAt(0, 220.0))
        assertEquals(0, e.onFix(fixAt(1000, 5000.0, accuracyM = 99.0)).request.level)
    }

    @Test
    fun `JV-ENGINE-62b exploring starting again in the same engine goes back to level 1 and starts the silence clock afresh REQ-12`() {
        val e = make().engine
        assertEquals(0, e.onFix(fixAt(0, 200.0, accuracyM = 10.0)).request.level)
        val first = e.startPlan(600000)
        assertEquals(RequestPlan(Priority.BALANCED, 20000, 30, 40000, 1), first)
        assertEquals(first, e.currentRequest())
        assertEquals(660000L, e.silenceDueMs())
        assertEquals(1, e.onSilence(659999).level)
        assertEquals(0, e.onSilence(660000).level)
    }

    @Test
    fun `JV-ENGINE-63 watching counts the eligible places within a distance of a position REQ-12`() {
        val places = listOf(well, TestPlace(2, "wells-b", 0, TestWorlds.northBy(51.5, 900.0), -1.0), TestPlace(3, "plaque", 3, TestWorlds.northBy(51.5, 100.0), -1.0))
        val e = make(places).engine
        assertEquals(2, e.watching(51.5, -1.0, 1609.0).places)
        assertEquals(1, e.watching(51.5, -1.0, 500.0).places)
    }

    @Test
    fun `JV-ENGINE-101 watching names the nearest eligible place, how far and which way, and none out of range REQ-12`() {
        val places = listOf(well, TestPlace(2, "wells-b", 0, TestWorlds.northBy(51.5, 900.0), -1.0, name = "The Spring"), TestPlace(3, "plaque", 3, TestWorlds.northBy(51.5, 620.0), -1.0))
        val e = make(places).engine
        // 600 m north of The Well: The Spring is 300 m on, and the nearer plaque is on a layer without alerts
        assertEquals(Watched(2, Nearest("wells-b", "The Spring", 300, 0)), e.watching(TestWorlds.northBy(51.5, 600.0), -1.0, 1609.0))
        assertEquals(Watched(1, Nearest("wells-a", "The Well", 200, 180)), e.watching(TestWorlds.northBy(51.5, 200.0), -1.0, 500.0))
        assertEquals(Watched(0, null), e.watching(52.5, -1.0, 1609.0))
    }

    @Test
    fun `JV-ENGINE-64 the engine's own copy of the state equals what its operations say REQ-12`() {
        val e = make(two).engine
        val all = ArrayList<StateOp>()
        all += e.onFix(fixAt(0, 60.0)).ops
        all += e.onFix(fixAt(5000, 55.0)).ops
        all += e.onFix(fixAt(20000, 250.0)).ops
        all += e.onAction(ActionType.NOT_NOW, listOf("wells-a"), w0 + 30000)
        val replay = StateOps.emptyState()
        StateOps.applyOps(replay, all)
        assertEquals(StateOps.toPersisted(replay), e.persistedState())
    }
}
