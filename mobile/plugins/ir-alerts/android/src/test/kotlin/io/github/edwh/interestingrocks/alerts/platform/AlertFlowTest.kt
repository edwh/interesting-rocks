package io.github.edwh.interestingrocks.alerts.platform

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import io.github.edwh.interestingrocks.alerts.engine.ActionType
import io.github.edwh.interestingrocks.alerts.engine.AlertEngine
import io.github.edwh.interestingrocks.alerts.engine.AlertKind
import io.github.edwh.interestingrocks.alerts.engine.AlertModel
import io.github.edwh.interestingrocks.alerts.engine.AlertSettings
import io.github.edwh.interestingrocks.alerts.engine.BuzzStyle
import io.github.edwh.interestingrocks.alerts.engine.EngineParts
import io.github.edwh.interestingrocks.alerts.engine.Fix
import io.github.edwh.interestingrocks.alerts.engine.MarkKind
import io.github.edwh.interestingrocks.alerts.engine.Marks
import io.github.edwh.interestingrocks.alerts.engine.PlaceDirectory
import io.github.edwh.interestingrocks.alerts.engine.Policy
import io.github.edwh.interestingrocks.alerts.engine.Status
import io.github.edwh.interestingrocks.alerts.engine.StateOp
import io.github.edwh.interestingrocks.alerts.engine.TestPlace
import io.github.edwh.interestingrocks.alerts.engine.TestWorld
import io.github.edwh.interestingrocks.alerts.engine.TestWorlds
import java.time.LocalDateTime
import java.time.ZoneOffset
import java.util.Random
import java.util.concurrent.Executor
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
 * The calls the service makes: decide on a fix (and record, notify) and apply an action from a notification. The engine,
 * the store, the notifier and the factory are the real ones over a test world of one place.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AlertFlowTest {
    private lateinit var context: Context
    private lateinit var nm: NotificationManager
    private lateinit var store: AlertStore
    private lateinit var notifier: Notifier
    private lateinit var world: TestWorld
    private lateinit var marks: Marks
    private lateinit var engine: AlertEngine
    private var settings = AlertSettings()
    private var visible = false
    private val shown = ArrayList<Pair<String, AlertModel>>()
    private val diags = ArrayList<String>()

    private val well = TestPlace(1, "wells-a", 0, 51.5, -1.0, name = "The Well", kind = "Spring")
    private val w0: Long = LocalDateTime.of(2026, 6, 14, 10, 0, 0).toInstant(ZoneOffset.UTC).toEpochMilli()

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        context.deleteDatabase(AlertStore.DB_NAME)
        nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        store = AlertStore(context)
        world = TestWorlds.build(listOf(well))
        marks = Marks()
        engine = AlertEngine(EngineParts(world.index, world.directory, marks, settings))
        notifier = Notifier(context, NotificationFactory(context, canResolve = { true }), Channels(context), null, Executor { it.run() }) { diags.add(it) }
    }

    @After
    fun tearDown() {
        store.close()
    }

    /** Whether the page has a listener for `alertShown`; false for the seconds between the activity's resume and the page's stage B. */
    private var listening = true

    /** Whether the app said marking is allowed (I-25: signed in); the tests of Mark visited assume it is. */
    private var canMark = true

    private fun flow(): AlertFlow =
        AlertFlow(engine, store, notifier, IdSource(Random(11)), { settings }, { visible }, { canMark }) { id, model ->
            if (listening) shown.add(id to model)
            listening
        }

    private fun actions(directory: PlaceDirectory? = world.directory, engineOps: Boolean = true): AlertActions =
        AlertActions(
            store,
            notifier,
            IdSource(Random(5)),
            { directory },
            { marks },
            if (engineOps) engine::onAction else { _, _, _ -> emptyList() },
            canMarkVisited = { canMark },
            markAccount = { account },
        )

    /** The account the app said visits are marked for (I-36); null as from an app that did not say. */
    private var account: String? = null

    @Test
    fun `RB-ACT-01c Mark visited records with the row the account the app last named, the one signed in when it was tapped (I-36) REQ-12 REQ-09`() {
        account = "sync-a"
        val id = posted()
        actions().visited(id, w0 + 9_000)
        assertEquals("sync-a", store.drain(10).rows.single().account)
    }

    private fun fixAt(tMs: Long, south: Double) = Fix(w0 + tMs, tMs, TestWorlds.northBy(well.lat, -south), well.lon, 30.0, 1.4, 0)

    /** Two fixes inside the radius, which alerts on the second. */
    private fun alertOn(f: AlertFlow, from: Long = 0): FlowResult {
        assertEquals(RouteTaken.NONE, f.onFix(fixAt(from, 60.0)).route)
        return f.onFix(fixAt(from + 5000, 55.0))
    }

    private fun active(tag: String?, id: Int): Notification? = nm.activeNotifications.firstOrNull { it.tag == tag && it.id == id }?.notification

    private fun title(n: Notification) = n.extras.getCharSequence(Notification.EXTRA_TITLE).toString()

    // ---- deciding on a fix ----

    @Test
    fun `RB-FLOW-01 a first fix inside the radius records nothing and posts nothing REQ-12`() {
        val r = flow().onFix(fixAt(0, 60.0))
        assertEquals(Status.NONE, r.decision.status)
        assertEquals(RouteTaken.NONE, r.route)
        assertNull(r.alertId)
        assertEquals(0, nm.activeNotifications.size)
        assertEquals(0, store.loadEngineState().fired.size)
    }

    @Test
    fun `RB-FLOW-02 the fix that confirms the place records the alert, tells the place and posts the notification REQ-12`() {
        val r = alertOn(flow())
        assertEquals(Status.ALERT, r.decision.status)
        assertEquals(RouteTaken.NOTIFICATION, r.route)
        val id = r.alertId!!
        assertTrue(Regex("^[0-9a-f]{8}$").matches(id))
        val n = active("alert-$id", 100)!!
        assertEquals("The Well", title(n))
        val row = store.getAlert(id)!!
        assertEquals(AlertKind.SINGLE, row.kind)
        assertEquals(listOf("wells-a"), row.placeIds)
        assertEquals(w0 + 5000, row.createdMs)
        assertEquals(listOf("wells-a"), store.loadEngineState().fired.map { it.placeId })
        assertEquals(listOf(w0 + 5000), store.loadEngineState().alertLog)
        assertEquals((w0 + 5000).toString(), store.getMeta("last_alert_ms"))
        assertEquals(w0 + 5000, n.`when`)
    }

    @Test
    fun `RB-FLOW-03 the buzz setting and the lock screen setting reach the notification REQ-12`() {
        settings = AlertSettings(buzz = BuzzStyle.QUIET, showNamesOnLockScreen = false)
        val r = alertOn(flow())
        val n = active("alert-${r.alertId}", 100)!!
        assertEquals("nearby_quiet_v1", n.channelId)
        // Names off: the notification itself has the generic words (AN-01, review 2), so it is public.
        assertEquals("A place is near you", n.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
        assertEquals(Notification.VISIBILITY_PUBLIC, n.visibility)
    }

    @Test
    fun `RB-FLOW-04 while the app is open the alert goes to the page, is recorded and told, and nothing is posted REQ-12`() {
        visible = true
        val r = alertOn(flow())
        assertEquals(RouteTaken.IN_APP, r.route)
        assertEquals(0, nm.activeNotifications.size)
        assertEquals(listOf(r.alertId!! to r.decision.alert!!), shown)
        assertNotNull(store.getAlert(r.alertId!!))
        assertEquals(1, store.loadEngineState().fired.size)
    }

    /**
     * AN-04 (review 2): the activity resumes seconds before the page attaches its listener (after the data hand-over). An
     * alert decided in between was recorded and told, sent to nobody and never posted, so the place stayed silent for 14 days.
     */
    @Test
    fun `RB-FLOW-04b while the app is on screen but the page is not listening yet the alert is posted as a notification REQ-12`() {
        visible = true
        listening = false
        val r = alertOn(flow())
        assertEquals(RouteTaken.NOTIFICATION, r.route)
        assertEquals(emptyList<Pair<String, AlertModel>>(), shown)
        val n = active("alert-${r.alertId}", 100)
        assertNotNull(n)
        assertEquals("The Well", title(n!!))
        assertEquals(1, store.loadEngineState().fired.size)
    }

    @Test
    fun `RB-FLOW-05 with notifications off the place is still recorded and told, and the route says blocked REQ-12`() {
        shadowOf(nm).setNotificationsEnabled(false)
        val r = alertOn(flow())
        assertEquals(RouteTaken.BLOCKED, r.route)
        assertEquals(0, nm.activeNotifications.size)
        assertNotNull(store.getAlert(r.alertId!!))
        assertEquals(1, store.loadEngineState().fired.size)
        assertEquals(listOf("notifications_blocked"), diags)
    }

    @Test
    fun `RB-FLOW-06 an engine started again from the stored state does not alert for the same place REQ-12`() {
        alertOn(flow())
        val again = AlertEngine(EngineParts(world.index, world.directory, Marks(), settings, store.loadEngineState()))
        val f = AlertFlow(again, store, notifier, IdSource(Random(12)), { settings }, { visible }) { _, _ -> true }
        val r1 = f.onFix(fixAt(70_000, 55.0))
        val r2 = f.onFix(fixAt(75_000, 55.0))
        assertEquals(Status.NONE, r1.decision.status)
        assertEquals(Status.NONE, r2.decision.status)
        assertEquals(1, nm.activeNotifications.size)
    }

    @Test
    fun `RB-FLOW-07 operations of a fix that raised no alert are stored too, so leaving the place is remembered REQ-12`() {
        val f = flow()
        alertOn(f)
        val away = f.onFix(fixAt(30_000, 400.0))
        assertEquals(Status.NONE, away.decision.status)
        assertTrue(away.decision.ops.any { it is StateOp.Left })
        assertTrue(store.loadEngineState().fired.single().left)
    }

    @Test
    fun `RB-FLOW-08 the plan the engine wants comes back with every decision REQ-12`() {
        val r = flow().onFix(fixAt(0, 60.0))
        assertEquals(r.decision.request, engine.currentRequest())
        assertTrue(r.decision.request.intervalMs > 0)
    }

    // ---- Mark visited ----

    private fun posted(): String = alertOn(flow()).alertId!!

    @Test
    fun `RB-ACT-01 Mark visited writes the outbox row with the place snapshot and the visited mark, and replaces the notification REQ-12`() {
        val id = posted()
        val out = actions().visited(id, w0 + 9_000)
        assertEquals(ActionOutcome.Visited(1), out)
        val row = store.drain(10).rows.single()
        assertEquals("wells-a", row.placeId)
        assertEquals(id, row.alertId)
        assertEquals(w0 + 9_000, row.atMs)
        assertEquals(VisitSnapshot("The Well", "wells", 5_150_000, -100_000), row.snapshot)
        assertTrue(Regex("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$").matches(row.id))
        assertEquals(listOf("wells-a"), store.markIds().visited)
        assertTrue(marks.has(MarkKind.VISITED, 1))
        assertEquals("Marked visited", title(active("alert-$id", 100)!!))
        assertEquals("The Well", active("alert-$id", 100)!!.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
    }

    @Test
    fun `RB-FLOW-03b with marking allowed (signed in, I-25) the notification has Mark visited REQ-12 REQ-09`() {
        val r = alertOn(flow())
        assertEquals(listOf("Mark visited", "Directions", "Not now"), active("alert-${r.alertId}", 100)!!.actions.map { it.title.toString() })
    }

    @Test
    fun `RB-FLOW-03c with marking not allowed (signed out, I-25) the notification has no Mark visited REQ-12 REQ-09`() {
        canMark = false
        val r = alertOn(flow())
        assertEquals(listOf("Directions", "Not now"), active("alert-${r.alertId}", 100)!!.actions.map { it.title.toString() })
    }

    @Test
    fun `RB-ACT-01b with marking not allowed (signed out, I-25) a Mark visited from an older notification writes nothing and leaves the notification REQ-12 REQ-09`() {
        val id = posted()
        canMark = false
        assertEquals(ActionOutcome.NotAllowed, actions().visited(id, w0 + 9_000))
        assertEquals(0, store.drain(10).rows.size)
        assertEquals(emptyList<String>(), store.markIds().visited)
        assertFalse(marks.has(MarkKind.VISITED, 1))
        assertEquals("The Well", title(active("alert-$id", 100)!!))
        // A runtime that was never told says not allowed.
        val untold = AlertActions(store, notifier, IdSource(Random(6)), { world.directory }, { marks }, engine::onAction)
        assertEquals(ActionOutcome.NotAllowed, untold.visited(id, w0 + 9_500))
        assertEquals(0, store.drain(10).rows.size)
    }

    @Test
    fun `RB-ACT-02 a second tap on Mark visited writes nothing more and says it was already done REQ-12`() {
        val id = posted()
        val a = actions()
        a.visited(id, w0 + 9_000)
        assertEquals(ActionOutcome.AlreadyVisited(1), a.visited(id, w0 + 9_500))
        assertEquals(1, store.drain(10).rows.size)
    }

    @Test
    fun `RB-ACT-03 an alert the store does not know is cancelled and nothing is written REQ-12`() {
        val out = actions().visited("deadbeef", w0)
        assertEquals(ActionOutcome.Missing, out)
        assertEquals(0, store.drain(10).rows.size)
        assertEquals(0, nm.activeNotifications.size)
    }

    @Test
    fun `RB-ACT-04 an alert older than 7 days is missing even when its row is still there REQ-12`() {
        val id = posted()
        val out = actions().visited(id, w0 + 5_000 + AlertStore.ALERT_EXPIRY_MS + 1)
        assertEquals(ActionOutcome.Missing, out)
        assertEquals(0, store.drain(10).rows.size)
        assertNull(active("alert-$id", 100))
    }

    @Test
    fun `RB-ACT-05 a several places alert has no Mark visited, so a stray one writes nothing REQ-12`() {
        val two = TestWorlds.build(listOf(well, TestPlace(2, "wells-b", 0, 51.5001, -1.0, name = "Other Well")))
        val e = AlertEngine(EngineParts(two.index, two.directory, marks, settings))
        val f = AlertFlow(e, store, notifier, IdSource(Random(3)), { settings }, { visible }) { _, _ -> true }
        f.onFix(fixAt(0, 40.0))
        val r = f.onFix(fixAt(5000, 38.0))
        assertEquals(AlertKind.CLUSTER, r.decision.alert!!.kind)
        assertEquals(ActionOutcome.NotAllowed, actions(two.directory).visited(r.alertId!!, w0 + 9000))
        assertEquals(0, store.drain(10).rows.size)
        assertEquals(0, store.markCounts().visited)
    }

    @Test
    fun `RB-ACT-06 with no place directory the snapshot is empty and the confirmation still names the place REQ-12`() {
        val id = posted()
        assertEquals(ActionOutcome.Visited(1), actions(directory = null).visited(id, w0 + 9_000))
        assertNull(store.drain(10).rows.single().snapshot)
        assertEquals("The Well", active("alert-$id", 100)!!.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        assertEquals(0, marks.size(MarkKind.VISITED))
    }

    // ---- Not now ----

    @Test
    fun `RB-ACT-07 Not now cuts the silence of the place to 24 hours, stores it and dismisses the notification REQ-12`() {
        val id = posted()
        val now = w0 + 20_000
        assertEquals(ActionOutcome.NotNowDone, actions().notNow(id, now))
        assertEquals(now + Policy.snoozeMs, store.loadEngineState().fired.single().rearmMs)
        assertNull(active("alert-$id", 100))
        assertEquals(0, store.drain(10).rows.size)
    }

    @Test
    fun `RB-ACT-08 Not now for an alert that is not there says missing and still clears the notification REQ-12`() {
        assertEquals(ActionOutcome.Missing, actions().notNow("deadbeef", w0))
    }

    @Test
    fun `RB-ACT-09 Not now never lengthens a silence that is already shorter REQ-12`() {
        val id = posted()
        store.applyOps(listOf(StateOp.Rearm("wells-a", w0 + 1_000)))
        val engineAgain = AlertEngine(EngineParts(world.index, world.directory, marks, settings, store.loadEngineState()))
        val a = AlertActions(store, notifier, IdSource(Random(5)), { world.directory }, { marks }, engineAgain::onAction)
        a.notNow(id, w0 + 20_000)
        assertEquals(w0 + 1_000, store.loadEngineState().fired.single().rearmMs)
    }
}
