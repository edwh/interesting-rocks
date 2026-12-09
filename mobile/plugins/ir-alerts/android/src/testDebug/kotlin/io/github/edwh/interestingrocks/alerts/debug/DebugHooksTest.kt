package io.github.edwh.interestingrocks.alerts.debug

import android.app.Activity
import android.content.Intent
import io.github.edwh.interestingrocks.alerts.engine.Policy
import io.github.edwh.interestingrocks.alerts.engine.TestWorlds
import io.github.edwh.interestingrocks.alerts.engine.Fixtures
import io.github.edwh.interestingrocks.alerts.platform.AlertRuntime
import io.github.edwh.interestingrocks.alerts.platform.CapturedReply
import io.github.edwh.interestingrocks.alerts.platform.Intents
import io.github.edwh.interestingrocks.alerts.platform.PluginHandlers
import io.github.edwh.interestingrocks.alerts.platform.RunState
import io.github.edwh.interestingrocks.alerts.platform.ServiceRig
import java.io.File
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The debug-only hooks (alerts.md 11), driven through the debug receiver as `adb shell am broadcast` would. These tests exist only in the debug variant. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class DebugHooksTest {
    private lateinit var rig: ServiceRig

    @Before
    fun setUp() {
        rig = ServiceRig()
    }

    @After
    fun tearDown() {
        AlertRuntime.resetForTest()
    }

    private fun send(action: String, extras: Intent.() -> Unit = {}) = DebugReceiver().onReceive(rig.context, Intent(action).apply(extras))

    private fun inject(southM: Double, atMs: Long, extras: Intent.() -> Unit = {}) =
        send(DebugHooks.INJECT_FIX) {
            putExtra("lat", TestWorlds.northBy(rig.well.lat, -southM))
            putExtra("lon", rig.well.lon)
            putExtra("wall", rig.clock.wall + atMs)
            putExtra("elapsed", rig.clock.elapsed + atMs)
            extras()
        }

    // ---- INJECT_FIX ----

    @Test
    fun `RB-DBG-01 injected fixes go through the engine as a location callback would, with the service not running REQ-12`() {
        assertEquals(RunState.OFF, rig.rt.controller.phase)
        inject(60.0, 0)
        inject(55.0, 5000)
        assertEquals(1, rig.alertNotifications().size)
        assertEquals("The Well", rig.title(rig.alertNotifications().single().notification))
    }

    @Test
    fun `RB-DBG-02 injected fixes while the service runs take the service's own path REQ-12`() {
        rig.startService()
        inject(400.0, 0)
        assertEquals(rig.clock.wall.toString(), rig.meta("last_fix_ms"))
        assertEquals(RunState.RUNNING, rig.rt.controller.phase)
    }

    @Test
    fun `RB-DBG-03 the default accuracy is 10 metres and the speed is unknown unless given REQ-12`() {
        inject(60.0, 0)
        inject(55.0, 5000) { putExtra("speed", 1.5f) }
        assertEquals(1, rig.alertNotifications().size)
    }

    @Test
    fun `RB-DBG-04 a fix without a position is ignored REQ-12`() {
        send(DebugHooks.INJECT_FIX)
        send(DebugHooks.INJECT_FIX) { putExtra("lat", 51.5) }
        assertTrue(rig.alertNotifications().isEmpty())
        assertNull(rig.meta("last_fix_ms"))
    }

    // ---- DUMP_STATE ----

    @Test
    fun `RB-DBG-05 DUMP_STATE writes the state where run-as can read it REQ-12`() {
        inject(60.0, 0)
        inject(55.0, 5000)
        send(DebugHooks.DUMP_STATE)
        val f = File(rig.context.filesDir, DebugHooks.STATE_FILE)
        assertTrue(f.isFile)
        val j = JSONObject(f.readText())
        for (k in listOf("meta", "engineState", "marks", "outbox", "alerts", "plan", "status", "diag")) assertTrue(k, j.has(k))
        assertEquals(1, j.getJSONObject("engineState").getJSONArray("fired").length())
        assertEquals(1, j.getJSONArray("alerts").length())
        assertEquals("off", j.getJSONObject("status").getString("state"))
        assertEquals(Policy.policyVersion, j.getJSONObject("status").getInt("engineVersion"))
    }

    @Test
    fun `RB-DBG-16 DUMP_STATE names what the engine decided on the last fix, alert or the reason for none REQ-12`() {
        fun lastDecision(): String {
            send(DebugHooks.DUMP_STATE)
            return JSONObject(File(rig.context.filesDir, DebugHooks.STATE_FILE).readText()).getString("lastDecision")
        }
        inject(60.0, 0)
        assertEquals("alert", lastDecision())
        inject(55.0, 5000)
        // the place is told and the person has not left: nothing more, and the reason is a word of the engine's own list
        val second = lastDecision()
        assertTrue(second, second != "alert" && io.github.edwh.interestingrocks.alerts.engine.NoneReason.values().any { it.wire == second })
    }

    // ---- SET_CLOCK ----

    @Test
    fun `RB-DBG-06 SET_CLOCK adds the offset to every wall time the platform reads and not to the monotonic clock REQ-12`() {
        val before = rig.rt.clock.wallMs()
        send(DebugHooks.SET_CLOCK) { putExtra("offset_ms", 25L * 3600_000) }
        assertEquals(before + 25L * 3600_000, rig.rt.clock.wallMs())
        assertEquals(rig.clock.elapsed, rig.rt.clock.elapsedMs())
        send(DebugHooks.SET_CLOCK) { putExtra("offset_ms", 0L) }
        assertEquals(before, rig.rt.clock.wallMs())
    }

    @Test
    fun `RB-DBG-07 with the clock moved a day on, a snoozed place's 24 hours have passed in the next alert REQ-12`() {
        rig.startService()
        rig.walkIn()
        val id = rig.alertNotifications().single().tag!!.removePrefix("alert-")
        send(DebugHooks.SET_CLOCK) { putExtra("offset_ms", 25L * 3600_000) }
        io.github.edwh.interestingrocks.alerts.platform.ActionHandler.handle(
            rig.rt,
            Intent(Intents.ACTION_NOT_NOW, android.net.Uri.parse(Intents.actUri(id, Intents.WHAT_SNOOZE))),
        )
        // Not now shortens the silence to 24 hours from the moment the platform reads, which is a day and an hour later than the fake clock.
        assertEquals(rig.clock.wall + 49L * 3600_000, rig.rt.store.loadEngineState().fired.single().rearmMs)
    }

    // ---- RESET ----

    @Test
    fun `RB-DBG-08 RESET empties history, marks, outbox and the explore keys and stops the service's work REQ-12`() {
        rig.startService()
        rig.walkIn()
        val id = rig.alertNotifications().single().tag!!.removePrefix("alert-")
        rig.allowMarking() // signed in in the app (I-25), so Mark visited writes its outbox row
        io.github.edwh.interestingrocks.alerts.platform.ActionHandler.handle(
            rig.rt,
            Intent(Intents.ACTION_VISITED, android.net.Uri.parse(Intents.actUri(id, Intents.WHAT_VISITED))),
        )
        assertEquals(1, rig.rt.store.pendingCount())
        send(DebugHooks.RESET)
        assertEquals(0, rig.rt.store.pendingCount())
        assertEquals(0, rig.rt.store.markCounts().visited)
        assertEquals(0, rig.rt.store.loadEngineState().fired.size)
        assertEquals(0, rig.rt.store.readDiag().size)
        assertNull(rig.meta("explore_state"))
        assertNull(rig.meta("explore_enabled"))
        assertEquals(RunState.OFF, rig.rt.controller.phase)
    }

    // ---- PLAN_LOG ----

    @Test
    fun `RB-DBG-09 PLAN_LOG on watches the plan and off stops REQ-12`() {
        send(DebugHooks.PLAN_LOG) { putExtra("on", true) }
        assertNotNull(rig.rt.controller.planObserver)
        send(DebugHooks.PLAN_LOG) { putExtra("on", false) }
        assertNull(rig.rt.controller.planObserver)
    }

    // ---- PRIORITY ----

    @Test
    fun `RB-DBG-15 PRIORITY high asks the location source for high accuracy at every level, for a phone whose emulator gives no fix to balanced requests REQ-12`() {
        send(DebugHooks.PRIORITY) { putExtra("high", true) }
        rig.startService()
        assertEquals(io.github.edwh.interestingrocks.alerts.engine.Priority.HIGH, rig.source.plans.single().priority)
        send(DebugHooks.PRIORITY) { putExtra("high", false) }
        assertNull(rig.rt.controller.planTransform)
    }

    // ---- the manifest ----

    @Test
    fun `RB-DBG-10 the debug manifest has the receiver, exported, behind DUMP, with exactly the six actions REQ-12`() {
        val xml = Fixtures.text("mobile/plugins/ir-alerts/android/src/debug/AndroidManifest.xml").replace(Regex("<!--[\\s\\S]*?-->"), "")
        val receiver = Regex("<receiver[\\s\\S]*?</receiver>").findAll(xml).single().value
        assertTrue(receiver.contains("android:name=\".debug.DebugReceiver\""))
        assertTrue(receiver.contains("android:exported=\"true\""))
        assertTrue(receiver.contains("android:permission=\"android.permission.DUMP\""))
        val actions = Regex("<action android:name=\"([^\"]+)\"").findAll(receiver).map { it.groupValues[1] }.toSet()
        assertEquals(
            setOf(DebugHooks.INJECT_FIX, DebugHooks.DUMP_STATE, DebugHooks.SET_CLOCK, DebugHooks.RESET, DebugHooks.PLAN_LOG, DebugHooks.PRIORITY),
            actions,
        )
        assertTrue(actions.all { it.startsWith("io.github.edwh.interestingrocks.alerts.debug.") })
        assertEquals(1, Regex("<receiver\\b").findAll(xml).count())
    }

    // ---- launch extras ----

    private fun activityWith(configure: Intent.() -> Unit): Activity =
        Robolectric.buildActivity(Activity::class.java, Intent().apply(configure)).create().get()

    private fun handlers() = PluginHandlers(rig.rt, 34, canVibrate = { false })

    @Test
    fun `RB-DBG-11 the launch extra for settings is applied like configure, once REQ-12`() {
        val a = activityWith { putExtra(DebugHooks.EXTRA_SETTINGS, """{"units":"km","autoStopHours":3}""") }
        DebugHooks.onResume(a, rig.rt, handlers())
        assertEquals(3, rig.rt.settings().autoStopHours)
        assertTrue("the disclosure counts as accepted, so start can be tried", rig.rt.config.disclosureAccepted())
        assertFalse(a.intent.hasExtra(DebugHooks.EXTRA_SETTINGS))
    }

    @Test
    fun `RB-DBG-12 the launch extra to start calls the same start the page would, while the app is visible REQ-12`() {
        rig.rt.appVisible = true
        DebugHooks.onResume(activityWith { putExtra(DebugHooks.EXTRA_SETTINGS, "{}") }, rig.rt, handlers())
        val a = activityWith { putExtra(DebugHooks.EXTRA_AUTOSTART, true) }
        DebugHooks.onResume(a, rig.rt, handlers())
        assertEquals(Intents.ACTION_START, rig.startRequests.single().action)
        assertFalse(a.intent.hasExtra(DebugHooks.EXTRA_AUTOSTART))
        DebugHooks.onResume(a, rig.rt, handlers())
        assertEquals("not again on the next resume", 1, rig.startRequests.size)
    }

    @Test
    fun `RB-DBG-13 an activity with no extras, or none at all, does nothing REQ-12`() {
        DebugHooks.onResume(null, rig.rt, handlers())
        DebugHooks.onResume(activityWith { }, rig.rt, handlers())
        assertTrue(rig.startRequests.isEmpty())
        assertNull(rig.meta("settings_json"))
    }

    @Test
    fun `RB-DBG-14 the debug build says so REQ-12`() {
        assertTrue(DebugBuild.ENABLED)
        val reply = CapturedReply()
        handlers().getCapabilities(reply)
        assertTrue(reply.resolved!!.getBoolean("debug"))
    }
}
