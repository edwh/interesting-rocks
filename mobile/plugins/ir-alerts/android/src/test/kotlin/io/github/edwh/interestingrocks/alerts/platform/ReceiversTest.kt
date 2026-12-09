package io.github.edwh.interestingrocks.alerts.platform

import android.content.Intent
import android.net.Uri
import android.os.Looper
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
 * The receivers: the buttons of a notification (Mark visited, Not now, Stop, the running notice swiped away) and the
 * restart and update of the phone (alerts.md 3.5, 7.2, 7.5).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ReceiversTest {
    private lateinit var rig: ServiceRig

    @Before
    fun setUp() {
        rig = ServiceRig()
        // The app said marking is allowed (signed in, I-25), as the tests of Mark visited assume; RB-ACT-01c is the other case.
        rig.allowMarking(true)
    }

    @After
    fun tearDown() {
        AlertRuntime.resetForTest()
    }

    private fun action(name: String, alertId: String? = null, what: String? = null): Intent =
        if (alertId != null) Intent(name, Uri.parse(Intents.actUri(alertId, what ?: "x"))) else Intent(name)

    private fun send(i: Intent) = ActionReceiver().onReceive(rig.context, i)

    /** A running service and one alert on The Well; its id. */
    private fun anAlert(): String {
        rig.startService()
        rig.walkIn()
        return rig.alertNotifications().single().tag!!.removePrefix("alert-")
    }

    // ---- Mark visited (7.2) ----

    @Test
    fun `RB-ACT-01 Mark visited writes the outbox row and the visited mark, tells the page and confirms REQ-12`() {
        val id = anAlert()
        rig.clock.advance(3000)
        send(action(Intents.ACTION_VISITED, id, Intents.WHAT_VISITED))
        val rows = rig.rt.store.drain(10).rows
        assertEquals(1, rows.size)
        assertEquals("wells-a", rows[0].placeId)
        assertEquals(id, rows[0].alertId)
        assertEquals(rig.clock.wall, rows[0].atMs)
        assertEquals("The Well", rows[0].snapshot!!.name)
        assertEquals("wells", rows[0].snapshot!!.layerKey)
        assertEquals(1, rig.rt.store.markCounts().visited)
        assertEquals(listOf(1), rig.events.outbox)
        val n = rig.alertNotifications().single().notification
        assertEquals("Marked visited", rig.title(n))
        assertEquals("The Well", rig.text(n))
        assertTrue(rig.rt.marks.has(io.github.edwh.interestingrocks.alerts.engine.MarkKind.VISITED, 1))
    }

    @Test
    fun `RB-ACT-01c signed out (the app said marking is not allowed, I-25) a Mark visited from an older notification writes nothing and tells nobody REQ-12 REQ-09`() {
        val id = anAlert()
        rig.allowMarking(false)
        rig.clock.advance(3000)
        send(action(Intents.ACTION_VISITED, id, Intents.WHAT_VISITED))
        assertEquals(0, rig.rt.store.drain(10).rows.size)
        assertEquals(0, rig.rt.store.markCounts().visited)
        assertEquals(emptyList<Int>(), rig.events.outbox)
        // The alert stays as it was: a tap on it still opens the place.
        assertEquals("The Well", rig.title(rig.alertNotifications().single().notification))
    }

    @Test
    fun `RB-ACT-02 a second tap on the same alert writes nothing more REQ-12`() {
        val id = anAlert()
        send(action(Intents.ACTION_VISITED, id, Intents.WHAT_VISITED))
        send(action(Intents.ACTION_VISITED, id, Intents.WHAT_VISITED))
        assertEquals(1, rig.rt.store.drain(10).rows.size)
    }

    @Test
    fun `RB-ACT-03 an alert that is not in the store has its notification removed and writes nothing REQ-12`() {
        send(action(Intents.ACTION_VISITED, "deadbeef", Intents.WHAT_VISITED))
        assertEquals(0, rig.rt.store.pendingCount())
        assertTrue(rig.events.outbox.isEmpty())
    }

    @Test
    fun `RB-ACT-04 with the data unreadable Mark visited still records the visit and confirms with the alert's own title REQ-12`() {
        val id = anAlert()
        rig.rt.forgetWorld()
        rig.loaderFail = DataException(DataProblem.MISSING, "missing")
        send(action(Intents.ACTION_VISITED, id, Intents.WHAT_VISITED))
        val rows = rig.rt.store.drain(10).rows
        assertEquals(1, rows.size)
        assertNull(rows[0].snapshot)
        assertEquals("The Well", rig.text(rig.alertNotifications().single().notification))
    }

    // ---- Not now (I-10) ----

    @Test
    fun `RB-ACT-05 Not now shortens the silence to 24 hours and removes the notification REQ-12`() {
        val id = anAlert()
        val before = rig.rt.store.loadEngineState().fired.single()
        rig.clock.advance(60_000)
        send(action(Intents.ACTION_NOT_NOW, id, Intents.WHAT_SNOOZE))
        val after = rig.rt.store.loadEngineState().fired.single()
        assertEquals(rig.clock.wall + 24 * 3600_000L, after.rearmMs)
        assertTrue(after.rearmMs < before.rearmMs)
        assertTrue(rig.alertNotifications().isEmpty())
        assertEquals(0, rig.rt.store.pendingCount())
    }

    // ---- Stop, dismissed ----

    @Test
    fun `RB-ACT-06 the Stop button stops exploring REQ-12`() {
        rig.startService()
        send(action(Intents.ACTION_STOP))
        assertEquals(RunState.OFF, rig.rt.controller.phase)
        assertEquals("0", rig.meta("explore_enabled"))
        assertEquals(1, rig.source.stopped)
    }

    @Test
    fun `RB-ACT-07 the running notice swiped away is remembered as a warning REQ-12`() {
        rig.startService()
        send(action(Intents.ACTION_STATUS_DISMISSED))
        assertTrue(rig.rt.controller.status().warnings.contains(Warn.NOTIFICATION_DISMISSED))
    }

    @Test
    fun `RB-ACT-08 an unknown action and a missing alert id do nothing REQ-12`() {
        rig.startService()
        send(Intent("something.else"))
        send(Intent(Intents.ACTION_VISITED))
        send(Intent(Intents.ACTION_NOT_NOW))
        assertEquals(RunState.RUNNING, rig.rt.controller.phase)
        assertEquals(0, rig.rt.store.pendingCount())
    }

    // ---- BootReceiver (3.5) ----

    private fun boot(action: String) = BootReceiver().onReceive(rig.context, Intent(action))

    private fun exploringWasOn(): ServiceRig {
        rig = ServiceRig(seedMeta = mapOf("explore_enabled" to "1", "explore_state" to "running", "explore_started_ms" to "5"))
        return rig
    }

    @Test
    fun `RB-BOOT-01 after a restart with exploring on the resume notice is posted and the service is not started REQ-12`() {
        exploringWasOn()
        boot(BootPolicy.BOOT)
        val n = rig.activeById(NotificationIds.RESUME).single().notification
        assertEquals("Exploring paused", rig.title(n))
        assertTrue(rig.text(n).contains("Your phone restarted"))
        assertEquals("paused", rig.meta("explore_state"))
        assertEquals("restarted", rig.meta("explore_paused_reason"))
        assertEquals("1", rig.meta("explore_enabled"))
        assertNull(shadowOf(rig.context).nextStartedService)
    }

    @Test
    fun `RB-BOOT-02 after an update the resume notice says so REQ-12`() {
        exploringWasOn()
        boot(BootPolicy.REPLACED)
        assertTrue(rig.text(rig.activeById(NotificationIds.RESUME).single().notification).contains("was updated"))
        assertEquals("updated", rig.meta("explore_paused_reason"))
        assertNull(shadowOf(rig.context).nextStartedService)
    }

    @Test
    fun `RB-BOOT-03 with exploring off nothing is posted REQ-12`() {
        boot(BootPolicy.BOOT)
        assertTrue(rig.active().isEmpty())
        assertNull(rig.meta("explore_state"))
    }

    @Test
    fun `RB-BOOT-04 a stop the person asked for, or the time limit, is not offered again REQ-12`() {
        rig = ServiceRig(seedMeta = mapOf("explore_enabled" to "0", "explore_state" to "paused", "explore_paused_reason" to "stopped_auto"))
        boot(BootPolicy.BOOT)
        assertTrue(rig.active().isEmpty())
    }

    @Test
    fun `RB-BOOT-05 with notifications blocked the state is still saved and nothing is posted REQ-12`() {
        exploringWasOn()
        shadowOf(rig.nm).setNotificationsEnabled(false)
        boot(BootPolicy.BOOT)
        assertEquals("restarted", rig.meta("explore_paused_reason"))
        assertTrue(rig.active().isEmpty())
    }

    // ---- TapRouter (7.5) ----

    private fun tapIntent(id: String, flags: Int = 0): Intent =
        Intent(Intent.ACTION_VIEW, Uri.parse(Intents.tapUri(id))).putExtra(Intents.EXTRA_TAP_ID, id).addFlags(flags)

    @Test
    fun `RB-TAP-01 a cold tap is kept for the page's takeTaps and tells nobody REQ-12`() {
        val id = anAlert()
        TapRouter(rig.rt).accept(tapIntent(id), warm = false)
        assertTrue(rig.events.taps.isEmpty())
        val taps = rig.rt.tapBook.pending()
        assertEquals(1, taps.size)
        assertEquals(TapKind.PLACE, taps[0].kind)
        assertEquals(listOf("wells-a"), taps[0].placeIds)
    }

    @Test
    fun `RB-TAP-02 a warm tap is told to the open page as well REQ-12`() {
        val id = anAlert()
        TapRouter(rig.rt).accept(tapIntent(id), warm = true)
        assertEquals(listOf(id), rig.events.taps.map { it.tapId })
        assertEquals(1, rig.rt.tapBook.pending().size)
    }

    @Test
    fun `RB-TAP-03 an intent replayed from the history is ignored REQ-12`() {
        val id = anAlert()
        TapRouter(rig.rt).accept(tapIntent(id, Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY), warm = true)
        assertTrue(rig.events.taps.isEmpty())
        assertTrue(rig.rt.tapBook.pending().isEmpty())
    }

    @Test
    fun `RB-TAP-04 once the page has acted on a tap a second delivery does nothing REQ-12`() {
        val id = anAlert()
        val router = TapRouter(rig.rt)
        router.accept(tapIntent(id), warm = true)
        assertTrue(rig.rt.tapBook.ack(id))
        router.accept(tapIntent(id), warm = true)
        assertEquals(1, rig.events.taps.size)
        assertTrue(rig.rt.tapBook.pending().isEmpty())
    }

    @Test
    fun `RB-TAP-05 a tap on the running notice reaches a waiting page and a status tap needs no row REQ-12`() {
        rig.startService()
        TapRouter(rig.rt).accept(tapIntent("status"), warm = true)
        assertEquals(listOf(TapKind.STATUS), rig.events.taps.map { it.kind })
    }

    @Test
    fun `RB-TAP-06 an intent that is not a tap, or that has no intent at all, is ignored REQ-12`() {
        TapRouter(rig.rt).accept(Intent(Intent.ACTION_VIEW), warm = true)
        TapRouter(rig.rt).accept(null, warm = true)
        assertTrue(rig.events.taps.isEmpty())
    }
}
