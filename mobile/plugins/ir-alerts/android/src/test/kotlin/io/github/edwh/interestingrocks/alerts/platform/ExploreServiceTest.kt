package io.github.edwh.interestingrocks.alerts.platform

import android.app.Service
import android.content.pm.ServiceInfo
import io.github.edwh.interestingrocks.alerts.engine.AlertSettings
import io.github.edwh.interestingrocks.alerts.engine.Nearest
import io.github.edwh.interestingrocks.alerts.engine.Plan
import io.github.edwh.interestingrocks.alerts.engine.Policy
import io.github.edwh.interestingrocks.alerts.engine.Priority
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * The foreground service, driven through `onStartCommand` with a fake location source and a fake clock, reading the
 * notifications and the store back (alerts.md 3.5 lifecycle and 8.4 failure tables). Test ids follow the design's E-nn
 * where one exists.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ExploreServiceTest {
    private companion object {
        val KILLED_WHILE_RUNNING = mapOf("explore_enabled" to "1", "explore_state" to "running", "explore_started_ms" to "123")
    }

    private lateinit var rig: ServiceRig

    @Before
    fun setUp() {
        rig = ServiceRig()
    }

    @After
    fun tearDown() {
        AlertRuntime.resetForTest()
    }

    // ---- E-01: the start, in order ----

    @Test
    fun `RB-SVC-01 start calls startForeground first with the location type and the running notice REQ-12`() {
        val (service, answer) = rig.startService()
        assertEquals(listOf(NotificationIds.STATUS to ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION), rig.foregroundCalls)
        assertEquals(Service.START_STICKY, answer)
        val n = rig.foregroundNotification(service)!!
        assertEquals("Exploring", rig.title(n))
        assertEquals("Finding your position…", rig.text(n))
        assertTrue(n.flags and android.app.Notification.FLAG_ONGOING_EVENT != 0)
        assertEquals(1, n.actions.size)
        assertEquals("Stop", n.actions[0].title.toString())
    }

    @Test
    fun `RB-SVC-02 after the notice the service asks for positions with the engine's first plan and records that it runs REQ-12`() {
        rig.startService()
        assertEquals(1, rig.source.started)
        val p = rig.source.plans.single()
        assertEquals(Plan.requestFor(1, null, null), p)
        assertEquals(Priority.BALANCED, p.priority)
        assertEquals("running", rig.meta("explore_state"))
        assertEquals("1", rig.meta("explore_enabled"))
        assertNotNull(rig.meta("explore_started_ms"))
        assertEquals(RunState.RUNNING, rig.rt.controller.phase)
        assertEquals(RunState.RUNNING, rig.events.statuses.last().state)
    }

    @Test
    fun `RB-SVC-03 the start answers a waiting page only when the service is running REQ-12`() {
        val results = ArrayList<StartRejection?>()
        rig.rt.startWaiter.await { results.add(it) }
        assertTrue(results.isEmpty())
        rig.startService()
        assertEquals(listOf<StartRejection?>(null), results)
    }

    @Test
    fun `RB-SVC-04 starting again while running does not start a second request REQ-12`() {
        rig.startService()
        rig.startService()
        assertEquals(1, rig.source.started)
        assertEquals(RunState.RUNNING, rig.rt.controller.phase)
    }

    @Test
    fun `RB-SVC-05 the data is read afresh at each start REQ-12`() {
        rig.startService()
        assertEquals(1, rig.loads)
        rig.rt.controller.stop()
        rig.startService()
        assertEquals(2, rig.loads)
    }

    // ---- the work: a fix, an alert, the plan ----

    @Test
    fun `RB-SVC-06 a position that confirms a place posts the alert and the store tells it REQ-12`() {
        rig.startService()
        rig.walkIn()
        val alerts = rig.alertNotifications()
        assertEquals(1, alerts.size)
        assertEquals("The Well", rig.title(alerts[0].notification))
        assertEquals(listOf("wells-a"), rig.rt.store.loadEngineState().fired.map { it.placeId })
        assertNotNull(rig.meta("last_alert_ms"))
        assertEquals(rig.clock.wall + 5000, rig.rt.controller.status().lastAlertAtMs)
    }

    @Test
    fun `RB-SVC-06b an alert while the app is on screen is the page's card when it listens, and a notification when it does not yet or there is no page REQ-12`() {
        rig.rt.appVisible = true
        rig.startService()
        rig.walkIn()
        assertEquals("the page heard it, so no notification", 0, rig.alertNotifications().size)
        assertEquals(1, rig.events.shown.size)

        // AN-04 (review 2): the activity has resumed but the page has not attached its listener yet.
        rig.events.listening = false
        rig.rt.clearEngineState()
        rig.walkIn(60_000)
        assertEquals(1, rig.alertNotifications().size)
        assertEquals(1, rig.events.shown.size)

        // No page at all (the plugin's events were let go).
        rig.rt.setEvents(null)
        rig.rt.clearEngineState()
        rig.walkIn(120_000)
        assertEquals(2, rig.alertNotifications().size)
    }

    @Test
    fun `RB-SVC-07 the engine's next plan is passed to the source when it changes and not when it does not REQ-12`() {
        rig.startService()
        rig.source.deliver(rig.fix(0, 60.0))
        val afterFirst = rig.source.plans.size
        rig.source.deliver(rig.fix(5000, 60.0))
        rig.source.deliver(rig.fix(10000, 60.0))
        // Inside the radius the plan is level 0; the same plan again asks nothing more of the source.
        val levels = rig.source.plans.map { it.level }
        assertEquals(0, levels.last())
        assertTrue(rig.source.plans.size <= afterFirst + 1)
    }

    @Test
    fun `RB-SVC-07b a plan transform set on the controller changes the first request and every later one, and removing it restores the engine's own REQ-12`() {
        rig.rt.controller.planTransform = { it.copy(priority = Priority.HIGH) }
        rig.startService()
        assertEquals(Priority.HIGH, rig.source.plans.single().priority)
        rig.source.deliver(rig.fix(0, 60.0))
        assertTrue("every plan the source was given is high", rig.source.plans.all { it.priority == Priority.HIGH })
        assertEquals("the engine itself still plans on its own terms", 0, rig.source.plans.last().level)
        rig.rt.controller.planTransform = null
        rig.rt.controller.stop()
        rig.startService()
        assertEquals(rig.rt.engine!!.currentRequest(), rig.source.plans.last())
    }

    /** Moves the test's clock and its timers on together. */
    private fun pass(ms: Long) {
        rig.clock.advance(ms)
        rig.scheduler.advance(ms)
    }

    @Test
    fun `RB-SVC-48 no position for 60 s at level 1 asks the source for high accuracy, and 120 s more of nothing goes back to balanced REQ-12`() {
        rig.startService()
        val first = rig.source.plans.single()
        assertEquals(Priority.BALANCED, first.priority)
        pass(59_000)
        assertEquals("nothing changes before the wait is over", 1, rig.source.plans.size)
        pass(1_000)
        assertEquals(Priority.HIGH, rig.source.plans.last().priority)
        assertEquals(0, rig.source.plans.last().level)
        pass(119_000)
        assertEquals(Priority.HIGH, rig.source.plans.last().priority)
        pass(1_000)
        assertEquals("high accuracy that found nothing gives way to the plan from before", first, rig.source.plans.last())
        rig.rt.controller.stop()
        assertEquals("a stop leaves no timer behind", 0, rig.scheduler.pending)
    }

    @Test
    fun `RB-SVC-49 a walker whose phone gives positions only to high accuracy requests is told on reaching the place, with nobody touching the app REQ-12`() {
        rig.startService()
        var southM = 900.0
        var toldAt: Double? = null
        var t = 0L
        while (t < 15 * 60_000L && toldAt == null) {
            pass(5_000)
            t += 5_000
            southM -= 1.4 * 5
            // the phone in open country: a balanced request gives nothing, a high accuracy one gives a position
            if (rig.source.plans.last().priority == Priority.HIGH) rig.source.deliver(rig.fix(0, southM))
            if (rig.alertNotifications().isNotEmpty()) toldAt = southM
        }
        assertTrue("told inside the well's 100 m and before reaching it, at $toldAt m", toldAt != null && toldAt > 80.0 && toldAt <= 100.0)
        assertTrue("balanced was asked for again while the place was far", rig.source.plans.count { it.priority == Priority.BALANCED } > 2)
    }

    @Test
    fun `RB-SVC-07c the clock the location source stamps its fixes with follows the runtime's clock when that is replaced after the start, as the debug clock offset does REQ-12`() {
        rig.startService()
        val given = rig.sourceClock!!
        val before = given.wallMs()
        rig.rt.clock = OffsetClock(rig.rt.clock, 25 * 3_600_000L)
        assertEquals("a fix stamped after SET_CLOCK carries the moved wall time", before + 25 * 3_600_000L, given.wallMs())
        assertEquals(rig.rt.clock.elapsedMs(), given.elapsedMs())
        assertEquals(rig.rt.clock.utcOffsetMin(before), given.utcOffsetMin(before))
    }

    @Test
    fun `RB-SVC-08 the heartbeat is written at most once a minute REQ-12`() {
        rig.startService()
        rig.source.deliver(rig.fix(0, 60.0))
        assertEquals((rig.clock.wall).toString(), rig.meta("last_fix_ms"))
        rig.source.deliver(rig.fix(30_000, 60.0))
        assertEquals((rig.clock.wall).toString(), rig.meta("last_fix_ms"))
        rig.source.deliver(rig.fix(60_000, 60.0))
        assertEquals((rig.clock.wall + 60_000).toString(), rig.meta("last_fix_ms"))
    }

    @Test
    fun `RB-SVC-09 the running notice says what it watches, at most every 30 seconds REQ-12`() {
        rig.startService()
        rig.source.deliver(rig.fix(0, 400.0))
        val n = rig.activeById(NotificationIds.STATUS).single().notification
        assertEquals("The Well, 440 yards north", rig.text(n))
        assertEquals("The Well, 440 yards north\nThe only place within 1 mile", n.extras.getCharSequence(android.app.Notification.EXTRA_BIG_TEXT).toString())
        // nearer ten seconds on: the notice waits; at thirty it follows
        rig.source.deliver(rig.fix(10_000, 300.0))
        assertEquals("The Well, 440 yards north", rig.text(rig.activeById(NotificationIds.STATUS).single().notification))
        rig.source.deliver(rig.fix(30_000, 200.0))
        rig.clock.elapsed += 30_000
        rig.source.deliver(rig.fix(30_000, 150.0))
        assertEquals("The Well, 160 yards north", rig.text(rig.activeById(NotificationIds.STATUS).single().notification))
    }

    @Test
    fun `RB-SVC-51 with names kept off the lock screen the running notice counts and names nothing, at once when that is switched REQ-12 REQ-14`() {
        rig.startService()
        rig.source.deliver(rig.fix(0, 400.0))
        fun notice() = rig.activeById(NotificationIds.STATUS).single().notification
        // as the page's `configure` does it (PluginHandlers)
        fun configure(s: AlertSettings) {
            rig.settings(s)
            rig.rt.controller.settingsChanged()
        }
        assertEquals("The Well, 440 yards north", rig.text(notice()))
        configure(AlertSettings(showNamesOnLockScreen = false))
        assertEquals("Watching 1 place within 1 mile", rig.text(notice()))
        assertNull(notice().extras.getCharSequence(android.app.Notification.EXTRA_BIG_TEXT))
        configure(AlertSettings(showNamesOnLockScreen = true))
        assertEquals("The Well, 440 yards north", rig.text(notice()))
    }

    @Test
    fun `RB-SVC-10 a failure while deciding on a position is recorded and exploring goes on REQ-12`() {
        rig.startService()
        rig.rt.store.close()
        rig.source.deliver(rig.fix(0, 60.0))
        assertEquals(RunState.RUNNING, rig.rt.controller.phase)
    }

    // ---- E-02: stop ----

    @Test
    fun `RB-SVC-11 stop takes the request down, removes the running notice, clears the flag and keeps the alerts REQ-12`() {
        val (service, _) = rig.startService()
        rig.walkIn()
        rig.rt.controller.stop()
        assertEquals(1, rig.source.stopped)
        assertFalse(rig.source.active)
        assertEquals("off", rig.meta("explore_state"))
        assertEquals("0", rig.meta("explore_enabled"))
        assertTrue(shadowOf(service).isStoppedBySelf)
        assertTrue(shadowOf(service).isForegroundStopped)
        assertTrue(rig.activeById(NotificationIds.STATUS).isEmpty())
        assertEquals(1, rig.alertNotifications().size)
        assertEquals(RunState.OFF, rig.events.statuses.last().state)
    }

    @Test
    fun `RB-SVC-12 stop removes the resume and problem notices too REQ-12`() {
        rig.rt.notifier.showResume(PauseWhy.KILLED)
        rig.rt.notifier.showProblem(ProblemKind.DATA_MISSING)
        rig.rt.controller.stop()
        assertTrue(rig.activeById(NotificationIds.RESUME).isEmpty())
        assertTrue(rig.activeById(NotificationIds.PROBLEM).isEmpty())
    }

    @Test
    fun `RB-SVC-13 the stop command of the intent stops a running service REQ-12`() {
        rig.startService()
        val (_, answer) = rig.startService(Intents.ACTION_STOP)
        assertEquals(Service.START_NOT_STICKY, answer)
        assertEquals(RunState.OFF, rig.rt.controller.phase)
        assertEquals(1, rig.source.stopped)
    }

    @Test
    fun `RB-SVC-14 a successful start removes an old resume notice REQ-12`() {
        rig.rt.notifier.showResume(PauseWhy.RESTARTED)
        rig.startService(Intents.ACTION_RESUME)
        assertTrue(rig.activeById(NotificationIds.RESUME).isEmpty())
        assertEquals(RunState.RUNNING, rig.rt.controller.phase)
    }

    // ---- E-14: swipe from Recents ----

    @Test
    fun `RB-SVC-15 a swipe from Recents writes a diagnostic and the service carries on REQ-12`() {
        val (service, _) = rig.startService()
        service.onTaskRemoved(null)
        assertTrue(rig.rt.store.readDiag().any { it.code == "task_removed" })
        assertEquals(RunState.RUNNING, rig.rt.controller.phase)
        assertFalse(shadowOf(service).isStoppedBySelf)
    }

    // ---- E-09, E-10: kills and refused starts ----

    @Test
    fun `RB-SVC-16 when Android refuses startForeground the resume notice is posted, the state is paused and the service ends REQ-12`() {
        rig.foregroundFail = IllegalStateException("not allowed")
        val (service, answer) = rig.startService(Intents.ACTION_RESUME)
        assertEquals(Service.START_NOT_STICKY, answer)
        assertEquals("paused", rig.meta("explore_state"))
        assertEquals("killed", rig.meta("explore_paused_reason"))
        assertEquals("1", rig.meta("explore_enabled"))
        assertEquals(0, rig.source.started)
        assertTrue(shadowOf(service).isStoppedBySelf)
        assertEquals("Exploring paused", rig.title(rig.activeById(NotificationIds.RESUME).single().notification))
        assertTrue(rig.rt.store.readDiag().any { it.code == "fgs_refused" })
    }

    @Test
    fun `RB-SVC-17 a refused start with the location permission gone is a permission pause with the problem notice REQ-12`() {
        rig.denyLocation()
        rig.foregroundFail = SecurityException("no location")
        rig.startService()
        assertEquals("permission_location", rig.meta("explore_paused_reason"))
        assertEquals("Location permission removed", rig.title(rig.activeById(NotificationIds.PROBLEM).single().notification))
    }

    @Test
    fun `RB-SVC-18 the system's restart with no intent never explores silently, it posts tap to resume REQ-12`() {
        rig = ServiceRig(seedMeta = KILLED_WHILE_RUNNING)
        val (service, answer) = rig.startService(null)
        assertEquals(Service.START_NOT_STICKY, answer)
        assertEquals(0, rig.source.started)
        assertEquals("paused", rig.meta("explore_state"))
        assertEquals("killed", rig.meta("explore_paused_reason"))
        assertEquals("1", rig.meta("explore_enabled"))
        assertTrue(shadowOf(service).isStoppedBySelf)
        assertEquals(1, rig.activeById(NotificationIds.RESUME).size)
    }

    @Test
    fun `RB-SVC-18b the system's restart after the location permission was taken away is a permission pause with its notice REQ-12`() {
        rig = ServiceRig(seedMeta = KILLED_WHILE_RUNNING)
        rig.denyLocation()
        rig.startService(null)
        assertEquals("permission_location", rig.meta("explore_paused_reason"))
        assertEquals("Location permission removed", rig.title(rig.activeById(NotificationIds.PROBLEM).single().notification))
        assertEquals(0, rig.source.started)
    }

    @Test
    fun `RB-SVC-18c the running notice's channel is made before it is shown REQ-12`() {
        rig.startService()
        assertNotNull(rig.nm.getNotificationChannel(Channels.idOf(ChannelKey.STATUS)))
    }

    @Test
    fun `RB-SVC-19a restart with no intent after the person had stopped exploring ends quietly REQ-12`() {
        rig = ServiceRig(seedMeta = mapOf("explore_enabled" to "0", "explore_state" to "off"))
        val (service, _) = rig.startService(null)
        assertTrue(shadowOf(service).isStoppedBySelf)
        assertTrue(rig.activeById(NotificationIds.RESUME).isEmpty())
        assertEquals(0, rig.source.started)
    }

    // ---- E-11, E-12, data: pauses at the start ----

    @Test
    fun `RB-SVC-20 with the location permission missing the start pauses with permission_location and the notice REQ-12`() {
        rig.denyLocation()
        val results = ArrayList<StartRejection?>()
        rig.rt.startWaiter.await { results.add(it) }
        val (service, _) = rig.startService()
        assertEquals(0, rig.source.started)
        assertEquals("paused", rig.meta("explore_state"))
        assertEquals("permission_location", rig.meta("explore_paused_reason"))
        assertEquals("Location permission removed", rig.title(rig.activeById(NotificationIds.PROBLEM).single().notification))
        assertTrue(shadowOf(service).isStoppedBySelf)
        assertEquals(listOf<StartRejection?>(StartRejection.LOCATION_NOT_ALLOWED), results)
    }

    @Test
    fun `RB-SVC-21 with notifications blocked the start pauses with notifications_blocked and posts nothing REQ-12`() {
        shadowOf(rig.nm).setNotificationsEnabled(false)
        rig.startService()
        assertEquals("notifications_blocked", rig.meta("explore_paused_reason"))
        assertEquals(0, rig.source.started)
        assertTrue(rig.active().isEmpty())
    }

    @Test
    fun `RB-SVC-22 missing data pauses with data_missing and the notice REQ-12`() {
        rig.loaderFail = DataException(DataProblem.MISSING, "missing")
        rig.startService()
        assertEquals("data_missing", rig.meta("explore_paused_reason"))
        assertEquals("The places need downloading", rig.title(rig.activeById(NotificationIds.PROBLEM).single().notification))
        assertEquals(0, rig.source.started)
        assertTrue(rig.rt.store.readDiag().any { it.code == "data_missing" })
    }

    @Test
    fun `RB-SVC-23 a location request the system refuses is a permission pause REQ-12`() {
        rig.source.failWith = SecurityException("no")
        rig.startService()
        assertEquals("permission_location", rig.meta("explore_paused_reason"))
        assertEquals(RunState.PAUSED, rig.rt.controller.phase)
    }

    @Test
    fun `RB-SVC-24 a blocked alert channel pauses with channel_blocked at the start REQ-12`() {
        rig.rt.notifier.ensureChannels()
        rig.nm.deleteNotificationChannel(Channels.idOf(ChannelKey.BUZZ))
        val blocked = android.app.NotificationChannel(Channels.idOf(ChannelKey.BUZZ), "x", android.app.NotificationManager.IMPORTANCE_NONE)
        rig.nm.createNotificationChannel(blocked)
        rig.startService()
        assertEquals("channel_blocked", rig.meta("explore_paused_reason"))
    }

    // ---- E-12: blocked while running ----

    @Test
    fun `RB-SVC-25 when notifications are switched off while running, the next alert pauses with notifications_blocked REQ-12`() {
        rig.startService()
        rig.source.deliver(rig.fix(0, 90.0))
        shadowOf(rig.nm).setNotificationsEnabled(false)
        rig.walkIn(5000)
        assertEquals(RunState.PAUSED, rig.rt.controller.phase)
        assertEquals("notifications_blocked", rig.meta("explore_paused_reason"))
        assertEquals(1, rig.source.stopped)
        // The alert was due, so it was told and will not repeat.
        assertEquals(listOf("wells-a"), rig.rt.store.loadEngineState().fired.map { it.placeId })
    }

    @Test
    fun `RB-SVC-46 when notifications are switched off while running, the next change of the running notice pauses with notifications_blocked REQ-12`() {
        rig.startService()
        shadowOf(rig.nm).setNotificationsEnabled(false)
        rig.source.deliver(rig.fix(0, 400.0))
        assertEquals(RunState.PAUSED, rig.rt.controller.phase)
        assertEquals("notifications_blocked", rig.meta("explore_paused_reason"))
    }

    @Test
    fun `RB-SVC-47 an alert row that cannot be written posts nothing, tells nothing and is recorded as store_write REQ-12`() {
        rig.startService()
        rig.rt.store.writableDatabase.execSQL("DROP TABLE alerts")
        rig.walkIn()
        assertTrue(rig.alertNotifications().isEmpty())
        assertTrue(rig.rt.store.readDiag().any { it.code == "store_write" })
        assertTrue(rig.rt.store.loadEngineState().fired.isEmpty())
        assertEquals(RunState.RUNNING, rig.rt.controller.phase)
    }

    // ---- E-16: Play services ----

    @Test
    fun `RB-SVC-26 with Play services the fused source is chosen and there is no warning REQ-12`() {
        rig.startService()
        assertEquals(listOf(true), rig.sourceChoices)
        assertFalse(rig.rt.controller.status().warnings.contains(Warn.NO_PLAY_SERVICES))
    }

    @Test
    fun `RB-SVC-27 without Play services the framework source is chosen and the status warns REQ-12`() {
        rig.playServices = false
        rig.startService()
        assertEquals(listOf(false), rig.sourceChoices)
        assertTrue(rig.rt.controller.status().warnings.contains(Warn.NO_PLAY_SERVICES))
    }

    // ---- E-13: location off ----

    @Test
    fun `RB-SVC-28 switching location off sets the warning, changes the notice's text and posts the problem notice REQ-12`() {
        rig.startService()
        rig.locationSwitch(false)
        assertTrue(rig.rt.controller.status().warnings.contains(Warn.LOCATION_OFF))
        val n = rig.activeById(NotificationIds.STATUS).single().notification
        assertEquals("Location is off. Tap to turn it on", rig.text(n))
        assertEquals("Location is off", rig.title(rig.activeById(NotificationIds.PROBLEM).single().notification))
        assertEquals(RunState.RUNNING, rig.rt.controller.phase)
    }

    @Test
    fun `RB-SVC-29 switching location back on clears the warning and the problem notice and the 60 minute timer REQ-12`() {
        rig.startService()
        rig.locationSwitch(false)
        rig.scheduler.advance(30 * 60_000L)
        rig.locationSwitch(true)
        assertFalse(rig.rt.controller.status().warnings.contains(Warn.LOCATION_OFF))
        assertTrue(rig.activeById(NotificationIds.PROBLEM).isEmpty())
        rig.scheduler.advance(2 * 3600_000L)
        assertEquals(RunState.RUNNING, rig.rt.controller.phase)
    }

    @Test
    fun `RB-SVC-30 sixty minutes with location off pauses with location_off_timeout REQ-12`() {
        rig.startService()
        rig.locationSwitch(false)
        rig.scheduler.advance(Policy.locationOffGraceMs - 1)
        assertEquals(RunState.RUNNING, rig.rt.controller.phase)
        rig.scheduler.advance(1)
        assertEquals(RunState.PAUSED, rig.rt.controller.phase)
        assertEquals("location_off_timeout", rig.meta("explore_paused_reason"))
        assertEquals(1, rig.source.stopped)
        assertEquals("Location is off", rig.title(rig.activeById(NotificationIds.PROBLEM).single().notification))
    }

    @Test
    fun `RB-SVC-31 the source's own availability call prompts a look at the switch, and a missing fix indoors is not location off REQ-12`() {
        rig.startService()
        rig.source.availability(false)
        assertFalse(rig.rt.controller.status().warnings.contains(Warn.LOCATION_OFF))
        shadowOf(rig.lm).setLocationEnabled(false)
        rig.source.availability(false)
        assertTrue(rig.rt.controller.status().warnings.contains(Warn.LOCATION_OFF))
    }

    @Test
    fun `RB-SVC-32 location already off at the start is warned at once REQ-12`() {
        shadowOf(rig.lm).setLocationEnabled(false)
        rig.startService()
        assertTrue(rig.rt.controller.status().warnings.contains(Warn.LOCATION_OFF))
    }

    // ---- auto-stop ----

    @Test
    fun `RB-SVC-33 a position after the auto-stop limit stops with the stopped_auto notice and clears the flag REQ-12`() {
        rig.settings(AlertSettings(autoStopHours = 3))
        rig.startService()
        rig.source.deliver(rig.fix(3 * 3600_000L - 1, 400.0))
        assertEquals(RunState.RUNNING, rig.rt.controller.phase)
        rig.source.deliver(rig.fix(3 * 3600_000L, 400.0))
        assertEquals(RunState.PAUSED, rig.rt.controller.phase)
        assertEquals("stopped_auto", rig.meta("explore_paused_reason"))
        assertEquals("0", rig.meta("explore_enabled"))
        assertEquals("Exploring stopped", rig.title(rig.activeById(NotificationIds.PROBLEM).single().notification))
    }

    @Test
    fun `RB-SVC-34 the quarter-hour tick stops at the limit with no position at all REQ-12`() {
        rig.settings(AlertSettings(autoStopHours = 3))
        rig.startService()
        rig.clock.advance(3 * 3600_000L)
        rig.scheduler.advance(3 * 3600_000L)
        assertEquals(RunState.PAUSED, rig.rt.controller.phase)
        assertEquals("stopped_auto", rig.meta("explore_paused_reason"))
    }

    @Test
    fun `RB-SVC-35 with no limit the tick keeps exploring REQ-12`() {
        rig.startService()
        rig.clock.advance(30 * 3600_000L)
        rig.scheduler.advance(30 * 3600_000L)
        assertEquals(RunState.RUNNING, rig.rt.controller.phase)
    }

    // ---- Battery Saver, dismissed notice ----

    @Test
    fun `RB-SVC-36 Battery Saver on is a warning and the notice says so REQ-12`() {
        rig.saver = true
        rig.startService()
        assertTrue(rig.rt.controller.status().warnings.contains(Warn.BATTERY_SAVER))
        assertEquals("Battery Saver is limiting location while the screen is off", rig.text(rig.activeById(NotificationIds.STATUS).single().notification))
    }

    @Test
    fun `RB-SVC-37 Battery Saver is read again at the tick REQ-12`() {
        rig.startService()
        assertFalse(rig.rt.controller.status().warnings.contains(Warn.BATTERY_SAVER))
        rig.saver = true
        rig.scheduler.advance(ExploreRules.TICK_MS)
        assertTrue(rig.rt.controller.status().warnings.contains(Warn.BATTERY_SAVER))
    }

    @Test
    fun `RB-SVC-38 a dismissed running notice is a warning, and the next text change posts it again REQ-12`() {
        rig.startService()
        rig.nm.cancel(NotificationIds.STATUS)
        rig.rt.controller.onStatusDismissed()
        assertTrue(rig.rt.controller.status().warnings.contains(Warn.NOTIFICATION_DISMISSED))
        assertTrue(rig.activeById(NotificationIds.STATUS).isEmpty())
        rig.source.deliver(rig.fix(0, 400.0))
        assertEquals(1, rig.activeById(NotificationIds.STATUS).size)
        assertFalse(rig.rt.controller.status().warnings.contains(Warn.NOTIFICATION_DISMISSED))
    }

    @Test
    fun `RB-SVC-39 no fix yet is a warning until the first position REQ-12`() {
        rig.startService()
        assertTrue(rig.rt.controller.status().warnings.contains(Warn.NO_FIX_YET))
        rig.source.deliver(rig.fix(0, 400.0))
        assertFalse(rig.rt.controller.status().warnings.contains(Warn.NO_FIX_YET))
    }

    // ---- the status the page reads ----

    @Test
    fun `RB-SVC-40 the status of a running service has its times, its watching count and the data version REQ-12`() {
        rig.startService()
        rig.source.deliver(rig.fix(0, 400.0))
        val s = rig.rt.controller.status()
        assertEquals(RunState.RUNNING, s.state)
        assertNull(s.pausedReason)
        assertEquals(rig.clock.wall, s.startedAtMs)
        assertEquals(rig.clock.wall, s.lastFixAtMs)
        assertEquals(Watching(1, 1609, Nearest("wells-a", "The Well", 400, 0)), s.watching)
        assertEquals("test-data", s.dataVersion)
        assertEquals(Policy.policyVersion, s.engineVersion)
    }

    @Test
    fun `RB-SVC-41 a new process that finds the store saying running reports paused for killed REQ-12`() {
        val fresh = ServiceRig(seedMeta = KILLED_WHILE_RUNNING)
        val s = fresh.rt.controller.status()
        assertEquals(RunState.PAUSED, s.state)
        assertEquals(PausedWhy.KILLED, s.pausedReason)
        assertEquals(123L, s.startedAtMs)
    }

    @Test
    fun `RB-SVC-42 a force-stop or a swipe that ended the process while exploring is a kill, not a stop (I-34), and a start from the app runs again REQ-12`() {
        val fresh = ServiceRig(seedMeta = KILLED_WHILE_RUNNING)
        fresh.exit = LastExit(5_000, ExitReason.USER_REQUESTED)
        val s = fresh.rt.controller.status()
        assertEquals(RunState.PAUSED, s.state)
        assertEquals(PausedWhy.KILLED, s.pausedReason)
        assertEquals(ExitReason.USER_REQUESTED, s.lastExit!!.reason)
        assertEquals("1", fresh.meta("explore_enabled"))
        fresh.startService()
        assertEquals(RunState.RUNNING, fresh.rt.controller.status().state)
    }

    @Test
    fun `RB-SVC-50 Stop pressed, then the app killed, and the next process reports off whatever the exit (I-34) REQ-12`() {
        rig.startService()
        rig.rt.controller.stop()
        val fresh = ServiceRig(seedMeta = mapOf("explore_enabled" to rig.meta("explore_enabled")!!, "explore_state" to rig.meta("explore_state")!!))
        fresh.exit = LastExit(5_000, ExitReason.USER_REQUESTED)
        val s = fresh.rt.controller.status()
        assertEquals(RunState.OFF, s.state)
        assertNull(s.pausedReason)
        assertEquals("0", fresh.meta("explore_enabled"))
    }

    @Test
    fun `RB-SVC-43 a kill with another exit reason keeps paused and reports the exit REQ-12`() {
        val fresh = ServiceRig(seedMeta = KILLED_WHILE_RUNNING)
        fresh.exit = LastExit(5_000, ExitReason.SYSTEM)
        val s = fresh.rt.controller.status()
        assertEquals(RunState.PAUSED, s.state)
        assertEquals(PausedWhy.KILLED, s.pausedReason)
        assertEquals(ExitReason.SYSTEM, s.lastExit!!.reason)
        assertEquals("1", fresh.meta("explore_enabled"))
    }

    @Test
    fun `RB-SVC-44 status changes are told to the page once each REQ-12`() {
        rig.startService()
        val n = rig.events.statuses.size
        rig.source.deliver(rig.fix(0, 400.0))
        rig.source.deliver(rig.fix(1000, 400.0))
        // The first position clears no_fix_yet and sets the count; the second changes nothing worth telling.
        assertEquals(n + 1, rig.events.statuses.size)
    }

    @Test
    fun `RB-SVC-45 a service destroyed by the system while running takes the request down and keeps the flag REQ-12`() {
        val (service, _) = rig.startService()
        service.onDestroy()
        assertEquals(1, rig.source.stopped)
        assertEquals("1", rig.meta("explore_enabled"))
        assertEquals("running", rig.meta("explore_state"))
    }
}
