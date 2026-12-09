package io.github.edwh.interestingrocks.alerts.platform

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock

/**
 * The silence timer (alerts.md 4.7 rule 6, 8.3): one wait at a time, counted on the clock that runs while the phone sleeps,
 * that wakes the phone when it is due. The rule matters most when no position comes, which is when nothing else wakes the
 * app: a `Handler` delay stops counting while the phone is in deep sleep (review 3, FA-02).
 */
interface WakeTimer {
    /** Sets the one wait, replacing any earlier one. [fire] runs on the engine thread, at the earliest after [delayMs]. */
    fun set(delayMs: Long, fire: () -> Unit)

    /** Takes the wait down; a delivery that comes after this does nothing. */
    fun cancel()

    /** The alarm with this [token] came (on the engine thread): runs the wait's task if it is still the one set. */
    fun delivered(token: Long) {}
}

/** The wait on a [Scheduler] (a test's manual one). Does not count deep sleep: never the app's own. */
class SchedulerWakeTimer(private val scheduler: Scheduler, private val loop: EngineLoop) : WakeTimer {
    private var current: Cancellable? = null

    override fun set(delayMs: Long, fire: () -> Unit) {
        current?.cancel()
        current = scheduler.after(delayMs) { loop.execute { fire() } }
    }

    override fun cancel() {
        current?.cancel()
        current = null
    }
}

/**
 * The app's wait: an alarm on `ELAPSED_REALTIME_WAKEUP` set with `setAndAllowWhileIdle`, the inexact kind that may go off
 * while the phone is idle and needs no permission (decision I-35: no exact alarm, which would need its own declaration to
 * Google and, on new phones, the person's consent; and no wake lock held through the wait). Android may deliver it late
 * (alerts.md 8.3 says how late); the plan acts at the time it comes. It is delivered to [ActionReceiver], which keeps the
 * phone awake only while the engine thread handles it. Used on the engine thread only.
 */
class AlarmWakeTimer(
    private val context: Context,
    /** The clock of the alarm's time: elapsed real time, which counts deep sleep. A test gives its own. */
    private val elapsedNow: () -> Long = { SystemClock.elapsedRealtime() },
) : WakeTimer {
    private val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    private var token = 0L
    private var pending: (() -> Unit)? = null
    private var armedAtMs: Long? = null

    override fun set(delayMs: Long, fire: () -> Unit) {
        val at = elapsedNow() + delayMs
        pending = fire
        // Positions come every few seconds at high accuracy and each one sets the wait again: the same time is not asked twice.
        if (armedAtMs == at) return
        token += 1
        armedAtMs = at
        alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, operation(token))
    }

    override fun cancel() {
        pending = null
        armedAtMs = null
        // A PendingIntent is matched without its extras, so this takes down whichever wait is set.
        alarms.cancel(operation(token))
    }

    override fun delivered(token: Long) {
        if (token != this.token) return
        armedAtMs = null
        val fire = pending ?: return
        pending = null
        fire()
    }

    private fun operation(t: Long): PendingIntent {
        val intent = Intent(Intents.ACTION_SILENCE, Uri.parse(Intents.svcUri("silence")))
            .setClassName(context.packageName, Intents.RECEIVER_CLASS)
            .putExtra(Intents.EXTRA_SILENCE_TOKEN, t)
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
}
