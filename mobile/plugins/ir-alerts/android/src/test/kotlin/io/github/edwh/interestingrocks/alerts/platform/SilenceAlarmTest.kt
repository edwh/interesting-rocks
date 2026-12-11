package io.github.edwh.interestingrocks.alerts.platform

import android.app.AlarmManager
import android.content.Context
import android.content.Intent
import android.os.Looper
import io.github.edwh.interestingrocks.alerts.engine.Priority
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowAlarmManager

/**
 * The silence timer is an alarm (alerts.md 8.3, decision I-35; review 3, FA-02): on the clock that counts deep sleep, set so
 * that it wakes the phone and may go off while the phone is idle, inexact, and handled through the plugin's own receiver.
 * A `Handler` delay, which the timer was, does not count the time the phone sleeps, so with the screen off and no
 * positions the rule did not run on time. Robolectric's alarm manager records what was asked of it; the fake clock moves.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SilenceAlarmTest {
    private lateinit var rig: ServiceRig
    private lateinit var alarms: ShadowAlarmManager

    @Before
    fun setUp() {
        rig = ServiceRig(alarms = true)
        alarms = shadowOf(rig.context.getSystemService(Context.ALARM_SERVICE) as AlarmManager)
    }

    @After
    fun tearDown() {
        AlertRuntime.resetForTest()
    }

    private fun silenceAlarms() = alarms.scheduledAlarms.filter { it.operation != null && shadowOf(it.operation).savedIntent.action == Intents.ACTION_SILENCE }

    /** Time passes with no position, and the one silence alarm goes off as Android delivers it, `lateMs` after its time. */
    private fun ring(lateMs: Long = 0) {
        val alarm = silenceAlarms().single()
        rig.clock.advance(alarm.triggerAtTime + lateMs - rig.clock.elapsed)
        alarms.fireAlarm(alarm)
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test
    fun `RB-ALARM-01 starting sets one inexact wake-up alarm on the elapsed clock that may go off while idle, at the engine's silence time REQ-12`() {
        rig.startService()
        val alarm = silenceAlarms().single()
        assertEquals("the clock that counts deep sleep, and the kind that wakes the phone", AlarmManager.ELAPSED_REALTIME_WAKEUP, alarm.type)
        assertTrue("allowed while the phone is idle", alarm.isAllowWhileIdle)
        assertNotEquals("never an exact alarm (no permission for one is asked)", ShadowAlarmManager.WINDOW_EXACT, alarm.windowLengthMs)
        assertEquals(rig.rt.engine!!.silenceDueMs(), alarm.triggerAtTime)
        assertEquals(rig.clock.elapsed + 60_000L, alarm.triggerAtTime)
        val intent = shadowOf(alarm.operation).savedIntent
        assertEquals(Intents.RECEIVER_CLASS, intent.component!!.className)
        assertTrue("the plugin's own receiver, not an exported one", shadowOf(alarm.operation).isBroadcast)
    }

    @Test
    fun `RB-ALARM-02 with no position the alarm asks for high accuracy, sets the burst's end, and the end gives balanced back REQ-12`() {
        rig.startService()
        val first = rig.source.plans.single()
        ring()
        assertEquals(Priority.HIGH, rig.source.plans.last().priority)
        assertEquals("the burst's end is the next alarm", rig.clock.elapsed + 120_000L, silenceAlarms().single().triggerAtTime)
        ring()
        assertEquals(first, rig.source.plans.last())
        assertEquals("the wait doubles after a burst that found nothing", rig.clock.elapsed + 120_000L, silenceAlarms().single().triggerAtTime)
    }

    @Test
    fun `RB-ALARM-03 an alarm Android delivers late acts when it comes and the next wait counts from then REQ-12`() {
        rig.startService()
        ring(lateMs = 400_000)
        assertEquals(Priority.HIGH, rig.source.plans.last().priority)
        assertEquals(rig.clock.elapsed + 120_000L, silenceAlarms().single().triggerAtTime)
    }

    @Test
    fun `RB-ALARM-04 positions move the one alarm, and an alarm that is no longer the one set does nothing REQ-12`() {
        rig.startService()
        val stale = shadowOf(silenceAlarms().single().operation).savedIntent
        rig.clock.advance(10_000)
        // 900 m from the well: level 1 is wanted, as at the start, so the wait counts from this position
        rig.source.deliver(rig.fix(0, 900.0))
        val alarm = silenceAlarms().single()
        assertEquals(rig.clock.elapsed + 60_000L, alarm.triggerAtTime)
        val plans = rig.source.plans.size
        ActionReceiver().onReceive(rig.context, Intent(stale))
        assertEquals("the earlier wait's alarm changes nothing", plans, rig.source.plans.size)
        assertEquals(alarm.triggerAtTime, silenceAlarms().single().triggerAtTime)
    }

    @Test
    fun `RB-ALARM-06 the five minutes after a drive end at a silence alarm with no position, and the page is told at once REQ-12 REQ-21`() {
        rig.startService()
        // a drive at 13 m/s (driving from the look at 20 s), then two fixes at a standstill: the latch alone holds
        for (k in 0..4) rig.source.deliver(rig.fix(5000L * k, 560.0 - 65 * k, accuracy = 10.0, speed = 13.0))
        rig.source.deliver(rig.fix(25000, 300.0, accuracy = 10.0, speed = 0.0))
        rig.source.deliver(rig.fix(30000, 300.0, accuracy = 10.0, speed = 0.0))
        assertTrue(rig.rt.controller.status().quietForSpeed)
        // then no position at all; the alarms go off until the five minutes after t = 20 s have passed
        val holdEnd = rig.clock.elapsed + 20_000L + 300_000L
        var rings = 0
        while (rig.clock.elapsed < holdEnd && rings < 20) {
            ring()
            rings++
        }
        assertFalse(rig.rt.controller.status().quietForSpeed)
        assertFalse("the page was told", rig.events.statuses.last().quietForSpeed)
    }

    @Test
    fun `RB-ALARM-05 a stop takes the alarm down, and an alarm delivered after it does nothing REQ-12`() {
        rig.startService()
        val intent = shadowOf(silenceAlarms().single().operation).savedIntent
        rig.rt.controller.stop()
        assertEquals(emptyList<Any>(), silenceAlarms())
        val plans = rig.source.plans.size
        rig.clock.advance(60_000)
        ActionReceiver().onReceive(rig.context, Intent(intent))
        assertEquals(plans, rig.source.plans.size)
        assertEquals(emptyList<Any>(), silenceAlarms())
    }
}
