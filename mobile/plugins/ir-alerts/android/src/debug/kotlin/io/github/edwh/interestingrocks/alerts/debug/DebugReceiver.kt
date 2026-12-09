package io.github.edwh.interestingrocks.alerts.debug

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import io.github.edwh.interestingrocks.alerts.platform.AlertRuntime

/**
 * The receiver only `adb` can reach (alerts.md 11): exported, but protected by `android.permission.DUMP`, which the shell and the
 * system hold and other apps do not. It is in the debug manifest only, so the release app has no such component.
 */
class DebugReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        val rt = AlertRuntime.get(context)
        rt.engineLoop.execute {
            try {
                DebugHooks.handle(rt, intent)
            } catch (e: Throwable) {
                Log.w(DebugHooks.LOG_TAG, "debug hook failed: ${e.javaClass.simpleName}")
            } finally {
                pending?.finish()
            }
        }
    }
}
