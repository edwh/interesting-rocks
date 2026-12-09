package io.github.edwh.interestingrocks.alerts.platform

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * The buttons of the notifications (alerts.md 7.2): Mark visited, Not now, Stop and the running notice swiped away; and the
 * silence timer's alarm (8.3), handled while the broadcast keeps the phone awake. One receiver, not exported. `onReceive` only calls `goAsync()` and hands the work to the engine thread, which does one
 * transaction (far inside the ten seconds a receiver has) and finishes the broadcast in a `finally`.
 */
class ActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        val rt = AlertRuntime.get(context)
        rt.engineLoop.execute {
            try {
                ActionHandler.handle(rt, intent)
            } catch (e: Throwable) {
                rt.diag("action_error", e.javaClass.simpleName)
            } finally {
                pending?.finish()
            }
        }
    }
}

/** What each action does, on the engine thread. Each alert is looked up by the id in the intent's address, never by a place id. */
object ActionHandler {
    fun handle(rt: AlertRuntime, intent: Intent) {
        val now = rt.clock.wallMs()
        when (intent.action) {
            Intents.ACTION_VISITED -> {
                val alertId = Intents.alertIdOf(intent) ?: return
                if (Intents.whatOf(intent) != Intents.WHAT_VISITED) return
                loadQuietly(rt)
                when (val r = rt.actions.visited(alertId, now)) {
                    is ActionOutcome.Visited -> rt.events()?.outboxChanged(r.pending)
                    is ActionOutcome.AlreadyVisited, ActionOutcome.NotNowDone, ActionOutcome.Missing, ActionOutcome.NotAllowed -> Unit
                }
            }
            Intents.ACTION_NOT_NOW -> {
                val alertId = Intents.alertIdOf(intent) ?: return
                if (Intents.whatOf(intent) != Intents.WHAT_SNOOZE) return
                loadQuietly(rt)
                rt.actions.notNow(alertId, now)
            }
            Intents.ACTION_STOP -> rt.controller.stop()
            Intents.ACTION_STATUS_DISMISSED -> rt.controller.onStatusDismissed()
            Intents.ACTION_SILENCE -> rt.wakeTimer.delivered(intent.getLongExtra(Intents.EXTRA_SILENCE_TOKEN, -1L))
            else -> Unit
        }
    }

    /** The engine and the place directory are needed for the snapshot and for the 24-hour rule; a process the system just started has neither yet. */
    private fun loadQuietly(rt: AlertRuntime) {
        try {
            rt.ensureLoaded()
        } catch (e: DataException) {
            rt.diag(e.diagCode)
        }
    }
}

/**
 * `BOOT_COMPLETED` and `MY_PACKAGE_REPLACED` (alerts.md 3.5): when exploring was on, the person is asked to tap to resume.
 * Android does not let a receiver start a location service from the background, and the person did not ask for it again,
 * so this never touches the service.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        val rt = AlertRuntime.get(context)
        rt.engineLoop.execute {
            try {
                val why = BootPolicy.decide(
                    intent.action,
                    rt.store.getMeta("explore_enabled") == "1",
                    rt.store.getMeta("explore_state"),
                    rt.store.getMeta("explore_paused_reason"),
                )
                if (why != null) rt.controller.interrupted(why)
            } catch (e: Throwable) {
                rt.diag("boot_error", e.javaClass.simpleName)
            } finally {
                pending?.finish()
            }
        }
    }
}

/**
 * `TapRouter.accept(intent)` (alerts.md 7.5): runs for the launch intent (cold start) and for each new intent (warm). It
 * records the tap in the store through the [TapBook] (which ignores a replay from the history, an intent with no tap id
 * and an alert that is consumed or older than 7 days) and, when the page is alive, tells it.
 */
class TapRouter(private val rt: AlertRuntime) {
    fun accept(intent: Intent?, warm: Boolean) {
        val tap = rt.tapBook.accept(intent, rt.clock.wallMs()) ?: return
        if (warm) rt.events()?.notificationTapped(tap)
    }
}
