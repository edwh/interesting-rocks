package io.github.edwh.interestingrocks.alerts.platform

import android.app.ApplicationExitInfo
import io.github.edwh.interestingrocks.alerts.engine.Nearest
import io.github.edwh.interestingrocks.alerts.engine.StatusSituation
import io.github.edwh.interestingrocks.alerts.engine.Units
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The rules of the set-up state, the start gate, the service's timings and the status, as plain Kotlin (alerts.md 3.5, 8.1, 8.4). */
class ExploreRulesTest {
    // ---- permission state (8.1) ----

    @Test
    fun `JV-PERM-01 a permission that is held is granted whatever else is known REQ-12`() {
        assertEquals(PermissionValue.GRANTED, PermissionRules.value(held = true, asked = false, rationale = false))
        assertEquals(PermissionValue.GRANTED, PermissionRules.value(held = true, asked = true, rationale = true))
    }

    @Test
    fun `JV-PERM-02 never asked and not held is prompt REQ-12`() {
        assertEquals(PermissionValue.PROMPT, PermissionRules.value(held = false, asked = false, rationale = false))
    }

    @Test
    fun `JV-PERM-03 asked, not held and the system will not ask again is denied for good REQ-12`() {
        assertEquals(PermissionValue.DENIED, PermissionRules.value(held = false, asked = true, rationale = false))
    }

    @Test
    fun `JV-PERM-04 asked, not held and the system would explain first is prompt with rationale REQ-12`() {
        assertEquals(PermissionValue.PROMPT_WITH_RATIONALE, PermissionRules.value(held = false, asked = true, rationale = true))
    }

    @Test
    fun `JV-PERM-05 precise location needs the fine permission, only the coarse one is approximate REQ-12`() {
        assertEquals(LocationValue.PRECISE, PermissionRules.location(fine = true, coarse = true, asked = true, rationale = false))
        assertEquals(LocationValue.PRECISE, PermissionRules.location(fine = true, coarse = false, asked = false, rationale = false))
        assertEquals(LocationValue.APPROXIMATE, PermissionRules.location(fine = false, coarse = true, asked = true, rationale = false))
    }

    @Test
    fun `JV-PERM-06 with neither location permission the answer is the plain one REQ-12`() {
        assertEquals(LocationValue.PROMPT, PermissionRules.location(false, false, asked = false, rationale = false))
        assertEquals(LocationValue.DENIED, PermissionRules.location(false, false, asked = true, rationale = false))
        assertEquals(LocationValue.PROMPT_WITH_RATIONALE, PermissionRules.location(false, false, asked = true, rationale = true))
    }

    @Test
    fun `JV-PERM-07 below Android 13 notifications are granted when enabled and denied when not REQ-12`() {
        assertEquals(PermissionValue.GRANTED, PermissionRules.legacyNotifications(true))
        assertEquals(PermissionValue.DENIED, PermissionRules.legacyNotifications(false))
    }

    @Test
    fun `JV-PERM-08 the wire words are those of the interface REQ-12`() {
        assertEquals(listOf("granted", "prompt", "prompt-with-rationale", "denied"), PermissionValue.values().map { it.wire })
        assertEquals(listOf("precise", "approximate", "prompt", "prompt-with-rationale", "denied"), LocationValue.values().map { it.wire })
    }

    // ---- which permissions to ask for ----

    @Test
    fun `JV-PERM-09 a refusal for good is never asked again, and an approximate answer goes to the settings REQ-12`() {
        val a = PermissionRequests.aliases(true, true, PermissionValue.DENIED, LocationValue.DENIED, 34)
        assertEquals(emptyList<String>(), a)
        assertEquals(emptyList<String>(), PermissionRequests.aliases(false, true, PermissionValue.GRANTED, LocationValue.APPROXIMATE, 34))
    }

    @Test
    fun `JV-PERM-10 location is asked for as fine and coarse together, only when asked for and not yet decided REQ-12`() {
        assertEquals(listOf("fineLocation", "coarseLocation"), PermissionRequests.aliases(false, true, PermissionValue.PROMPT, LocationValue.PROMPT, 34))
        assertEquals(listOf("fineLocation", "coarseLocation"), PermissionRequests.aliases(false, true, PermissionValue.PROMPT, LocationValue.PROMPT_WITH_RATIONALE, 34))
        assertEquals(emptyList<String>(), PermissionRequests.aliases(false, false, PermissionValue.PROMPT, LocationValue.PROMPT, 34))
        assertEquals(emptyList<String>(), PermissionRequests.aliases(false, true, PermissionValue.PROMPT, LocationValue.PRECISE, 34))
    }

    @Test
    fun `JV-PERM-11 notifications have a runtime permission only from Android 13 REQ-12`() {
        assertEquals(listOf("notifications"), PermissionRequests.aliases(true, false, PermissionValue.PROMPT, LocationValue.PRECISE, 33))
        assertEquals(emptyList<String>(), PermissionRequests.aliases(true, false, PermissionValue.PROMPT, LocationValue.PRECISE, 32))
        assertEquals(emptyList<String>(), PermissionRequests.aliases(true, false, PermissionValue.GRANTED, LocationValue.PRECISE, 34))
    }

    // ---- the start gate (2.2, 8.2) ----

    private fun ok() = StartInputs(visible = true, disclosureOk = true, notificationsEnabled = true, location = LocationValue.PRECISE, locationServicesOn = true, dataProblem = null)

    @Test
    fun `JV-GATE-01 everything in order lets the start through REQ-12`() {
        assertNull(StartGate.check(ok()))
    }

    @Test
    fun `JV-GATE-02 each missing thing rejects with its own code REQ-12`() {
        assertEquals(StartRejection.NOT_VISIBLE, StartGate.check(ok().copy(visible = false)))
        assertEquals(StartRejection.DISCLOSURE_REQUIRED, StartGate.check(ok().copy(disclosureOk = false)))
        assertEquals(StartRejection.NOTIFICATIONS_NOT_ALLOWED, StartGate.check(ok().copy(notificationsEnabled = false)))
        assertEquals(StartRejection.LOCATION_NOT_ALLOWED, StartGate.check(ok().copy(location = LocationValue.DENIED)))
        assertEquals(StartRejection.LOCATION_NOT_ALLOWED, StartGate.check(ok().copy(location = LocationValue.PROMPT)))
        assertEquals(StartRejection.LOCATION_NOT_PRECISE, StartGate.check(ok().copy(location = LocationValue.APPROXIMATE)))
        assertEquals(StartRejection.LOCATION_SERVICES_OFF, StartGate.check(ok().copy(locationServicesOn = false)))
        assertEquals(StartRejection.DATA_NOT_READY, StartGate.check(ok().copy(dataProblem = DataProblem.NOT_READY)))
        assertEquals(StartRejection.DATA_NOT_READY, StartGate.check(ok().copy(dataProblem = DataProblem.MISSING)))
        assertEquals(StartRejection.DATA_MISMATCH, StartGate.check(ok().copy(dataProblem = DataProblem.MISMATCH)))
        assertEquals(StartRejection.DATA_UNSUPPORTED, StartGate.check(ok().copy(dataProblem = DataProblem.UNSUPPORTED)))
    }

    @Test
    fun `JV-GATE-03 when several things are missing the first of the set-up order wins REQ-12`() {
        val all = StartInputs(false, false, false, LocationValue.DENIED, false, DataProblem.MISSING)
        assertEquals(StartRejection.NOT_VISIBLE, StartGate.check(all))
        assertEquals(StartRejection.DISCLOSURE_REQUIRED, StartGate.check(all.copy(visible = true)))
        assertEquals(StartRejection.NOTIFICATIONS_NOT_ALLOWED, StartGate.check(all.copy(visible = true, disclosureOk = true)))
        assertEquals(StartRejection.LOCATION_NOT_ALLOWED, StartGate.check(all.copy(visible = true, disclosureOk = true, notificationsEnabled = true)))
        assertEquals(StartRejection.LOCATION_SERVICES_OFF, StartGate.check(all.copy(visible = true, disclosureOk = true, notificationsEnabled = true, location = LocationValue.PRECISE)))
        assertEquals(StartRejection.DATA_NOT_READY, StartGate.check(all.copy(visible = true, disclosureOk = true, notificationsEnabled = true, location = LocationValue.PRECISE, locationServicesOn = true)))
    }

    @Test
    fun `JV-GATE-04 the codes are the design's words REQ-12`() {
        val expected = setOf(
            "NOT_VISIBLE", "DISCLOSURE_REQUIRED", "NOTIFICATIONS_NOT_ALLOWED", "LOCATION_NOT_ALLOWED", "LOCATION_NOT_PRECISE",
            "LOCATION_SERVICES_OFF", "DATA_NOT_READY", "DATA_MISMATCH", "DATA_UNSUPPORTED", "START_REFUSED", "START_TIMEOUT",
        )
        assertEquals(expected, StartRejection.values().map { it.code }.toSet())
    }

    @Test
    fun `JV-GATE-05 a pause while starting becomes the rejection that names it REQ-12`() {
        assertEquals(StartRejection.LOCATION_NOT_ALLOWED, StartGate.ofPause(PausedWhy.PERMISSION_LOCATION))
        assertEquals(StartRejection.NOTIFICATIONS_NOT_ALLOWED, StartGate.ofPause(PausedWhy.NOTIFICATIONS_BLOCKED))
        assertEquals(StartRejection.NOTIFICATIONS_NOT_ALLOWED, StartGate.ofPause(PausedWhy.CHANNEL_BLOCKED))
        assertEquals(StartRejection.NOTIFICATIONS_NOT_ALLOWED, StartGate.ofPause(PausedWhy.PERMISSION_NOTIFICATIONS))
        assertEquals(StartRejection.DATA_NOT_READY, StartGate.ofPause(PausedWhy.DATA_MISSING))
        assertEquals(StartRejection.START_REFUSED, StartGate.ofPause(PausedWhy.KILLED))
        assertEquals(StartRejection.START_REFUSED, StartGate.ofPause(PausedWhy.LOCATION_OFF_TIMEOUT))
    }

    // ---- the timings (3.5) ----

    @Test
    fun `JV-AUTOSTOP-01 never stops when the limit is zero REQ-12`() {
        assertFalse(ExploreRules.autoStopDue(0, 1000L * 3600 * 1000, 0))
    }

    @Test
    fun `JV-AUTOSTOP-02 stops at the limit exactly and not before REQ-12`() {
        val h = 3600_000L
        assertFalse(ExploreRules.autoStopDue(1000, 1000 + 3 * h - 1, 3))
        assertTrue(ExploreRules.autoStopDue(1000, 1000 + 3 * h, 3))
        assertTrue(ExploreRules.autoStopDue(1000, 1000 + 25 * h, 24))
        assertFalse(ExploreRules.autoStopDue(1000, 1000 + 23 * h, 24))
    }

    @Test
    fun `JV-AUTOSTOP-03 a wall clock that went back does not stop exploring REQ-12`() {
        assertFalse(ExploreRules.autoStopDue(10_000_000, 5_000_000, 3))
    }

    @Test
    fun `JV-HEART-01 the heartbeat is written at most once a minute REQ-12`() {
        assertTrue(ExploreRules.heartbeatDue(null, 5))
        assertFalse(ExploreRules.heartbeatDue(1000, 1000 + 59_999))
        assertTrue(ExploreRules.heartbeatDue(1000, 1000 + 60_000))
    }

    @Test
    fun `JV-HEART-02 a wall clock that went back writes the heartbeat again REQ-12`() {
        assertTrue(ExploreRules.heartbeatDue(10_000_000, 5_000_000))
    }

    @Test
    fun `JV-HEART-03 a heartbeat is stale when more than five minutes old while running REQ-12`() {
        assertFalse(ExploreRules.heartbeatStale(running = true, lastFixMs = 1000, startedMs = 0, nowMs = 1000 + 300_000))
        assertTrue(ExploreRules.heartbeatStale(running = true, lastFixMs = 1000, startedMs = 0, nowMs = 1000 + 300_001))
        assertFalse(ExploreRules.heartbeatStale(running = false, lastFixMs = 1000, startedMs = 0, nowMs = 9_000_000))
    }

    @Test
    fun `JV-HEART-04 with no fix yet the start time stands in for the last fix REQ-12`() {
        assertFalse(ExploreRules.heartbeatStale(running = true, lastFixMs = null, startedMs = 1000, nowMs = 1000 + 300_000))
        assertTrue(ExploreRules.heartbeatStale(running = true, lastFixMs = null, startedMs = 1000, nowMs = 1000 + 300_001))
    }

    @Test
    fun `JV-STATUS-01 the running notice says location off before battery saver before waiting before the count REQ-12`() {
        assertEquals(StatusSituation.LocationOff, ExploreRules.statusSituation(true, true, three, Units.MI, true))
        assertEquals(StatusSituation.BatterySaver, ExploreRules.statusSituation(false, true, three, Units.MI, true))
        assertEquals(StatusSituation.Waiting, ExploreRules.statusSituation(false, false, null, Units.MI, true))
        assertEquals(StatusSituation.Watching(3, Units.KM, well), ExploreRules.statusSituation(false, false, three, Units.KM, true))
    }

    @Test
    fun `JV-STATUS-08 the running notice shows on the lock screen, so it names no place when the person keeps names off it REQ-12 REQ-14`() {
        assertEquals(StatusSituation.Watching(3, Units.KM, null), ExploreRules.statusSituation(false, false, three, Units.KM, false))
    }

    private val well = Nearest("wells-a", "The Well", 400, 0)
    private val three = Watching(3, 2000, well)

    @Test
    fun `JV-STATUS-02 the radius of the watching count follows the units REQ-12`() {
        assertEquals(1609, ExploreRules.watchRadiusM(Units.MI))
        assertEquals(2000, ExploreRules.watchRadiusM(Units.KM))
    }

    // ---- how the last exit is read (3.5, 8.4) ----

    @Test
    fun `JV-EXIT-01 the system's exit reasons become the five the page knows REQ-12`() {
        assertEquals(ExitReason.USER_REQUESTED, ExitReasons.of(ApplicationExitInfo.REASON_USER_REQUESTED))
        assertEquals(ExitReason.USER_REQUESTED, ExitReasons.of(ApplicationExitInfo.REASON_USER_STOPPED))
        assertEquals(ExitReason.PERMISSION_CHANGE, ExitReasons.of(ApplicationExitInfo.REASON_PERMISSION_CHANGE))
        assertEquals(ExitReason.CRASH, ExitReasons.of(ApplicationExitInfo.REASON_CRASH))
        assertEquals(ExitReason.CRASH, ExitReasons.of(ApplicationExitInfo.REASON_CRASH_NATIVE))
        assertEquals(ExitReason.CRASH, ExitReasons.of(ApplicationExitInfo.REASON_ANR))
        assertEquals(ExitReason.SYSTEM, ExitReasons.of(ApplicationExitInfo.REASON_LOW_MEMORY))
        assertEquals(ExitReason.SYSTEM, ExitReasons.of(ApplicationExitInfo.REASON_SIGNALED))
        assertEquals(ExitReason.OTHER, ExitReasons.of(ApplicationExitInfo.REASON_EXIT_SELF))
        assertEquals(ExitReason.OTHER, ExitReasons.of(ApplicationExitInfo.REASON_UNKNOWN))
    }

    @Test
    fun `JV-EXIT-02 the last exit is the app's own process, never the WebView's sandbox process that Android ends a moment later REQ-12`() {
        val app = "io.example.app"
        val forceStop = ExitEntry(app, 1000, ApplicationExitInfo.REASON_USER_REQUESTED)
        val sandbox = ExitEntry("com.google.android.webview:sandboxed_process0:x", 1001, ApplicationExitInfo.REASON_OTHER)
        assertEquals(LastExit(1000, ExitReason.USER_REQUESTED), ExitReasons.newest(listOf(sandbox, forceStop), app, 0))
        assertEquals("only exits after the start count", null, ExitReasons.newest(listOf(sandbox, forceStop), app, 1000))
        assertEquals(null, ExitReasons.newest(listOf(sandbox), app, 0))
    }

    // ---- the boot receiver (3.5) ----

    @Test
    fun `JV-BOOT-01 a restart while exploring was on asks for a tap to resume REQ-12`() {
        assertEquals(PauseWhy.RESTARTED, BootPolicy.decide("android.intent.action.BOOT_COMPLETED", true, "running", null))
        assertEquals(PauseWhy.RESTARTED, BootPolicy.decide("android.intent.action.BOOT_COMPLETED", true, "starting", null))
    }

    @Test
    fun `JV-BOOT-02 an update while exploring was on asks for a tap to resume with the update as the reason REQ-12`() {
        assertEquals(PauseWhy.UPDATED, BootPolicy.decide("android.intent.action.MY_PACKAGE_REPLACED", true, "running", null))
    }

    @Test
    fun `JV-BOOT-03 nothing is posted when exploring was off or stopped on purpose REQ-12`() {
        assertNull(BootPolicy.decide("android.intent.action.BOOT_COMPLETED", false, "running", null))
        assertNull(BootPolicy.decide("android.intent.action.BOOT_COMPLETED", true, "off", null))
        assertNull(BootPolicy.decide("android.intent.action.BOOT_COMPLETED", true, null, null))
        assertNull(BootPolicy.decide("android.intent.action.BOOT_COMPLETED", true, "paused", "stopped_auto"))
        assertNull(BootPolicy.decide("android.intent.action.BOOT_COMPLETED", true, "paused", "permission_location"))
    }

    @Test
    fun `JV-BOOT-04 a pause the system caused is offered again after a restart REQ-12`() {
        assertEquals(PauseWhy.RESTARTED, BootPolicy.decide("android.intent.action.BOOT_COMPLETED", true, "paused", "killed"))
    }

    @Test
    fun `JV-BOOT-05 any other broadcast does nothing REQ-12`() {
        assertNull(BootPolicy.decide("android.intent.action.TIME_SET", true, "running", null))
    }

    // ---- waiting for the service to run (2.2: start) ----

    @Test
    fun `JV-WAIT-01 the start resolves as soon as the service is running and its timer is dropped REQ-12`() {
        val s = ManualScheduler()
        val w = StartWaiter(s)
        val results = ArrayList<StartRejection?>()
        w.await { results.add(it) }
        assertEquals(1, s.pending)
        w.running()
        assertEquals(listOf<StartRejection?>(null), results)
        assertEquals(0, s.pending)
        s.advance(10_000)
        assertEquals(1, results.size)
    }

    @Test
    fun `JV-WAIT-02 no running state within five seconds rejects START_TIMEOUT once REQ-12`() {
        val s = ManualScheduler()
        val w = StartWaiter(s)
        val results = ArrayList<StartRejection?>()
        w.await { results.add(it) }
        s.advance(4_999)
        assertTrue(results.isEmpty())
        s.advance(1)
        assertEquals(listOf<StartRejection?>(StartRejection.START_TIMEOUT), results)
        w.running()
        assertEquals(1, results.size)
    }

    @Test
    fun `JV-WAIT-03 a pause while waiting rejects with the code that names it REQ-12`() {
        val s = ManualScheduler()
        val w = StartWaiter(s)
        val results = ArrayList<StartRejection?>()
        w.await { results.add(it) }
        w.failed(PausedWhy.PERMISSION_LOCATION)
        assertEquals(listOf<StartRejection?>(StartRejection.LOCATION_NOT_ALLOWED), results)
        assertEquals(0, s.pending)
    }

    @Test
    fun `JV-WAIT-05 a start Android refuses answers every waiter START_REFUSED and drops their timers REQ-12`() {
        val s = ManualScheduler()
        val w = StartWaiter(s)
        val a = ArrayList<StartRejection?>()
        w.await { a.add(it) }
        w.await { a.add(it) }
        w.reject(StartRejection.START_REFUSED)
        assertEquals(listOf<StartRejection?>(StartRejection.START_REFUSED, StartRejection.START_REFUSED), a)
        assertEquals(0, s.pending)
    }

    @Test
    fun `JV-WAIT-04every waiter is answered, each with its own timer REQ-12`() {
        val s = ManualScheduler()
        val w = StartWaiter(s)
        val a = ArrayList<StartRejection?>()
        val b = ArrayList<StartRejection?>()
        w.await { a.add(it) }
        s.advance(3_000)
        w.await { b.add(it) }
        s.advance(2_000)
        assertEquals(listOf<StartRejection?>(StartRejection.START_TIMEOUT), a)
        assertTrue(b.isEmpty())
        w.running()
        assertEquals(listOf<StartRejection?>(null), b)
    }
}
