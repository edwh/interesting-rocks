package io.github.edwh.interestingrocks.alerts.debug

import android.app.Activity
import io.github.edwh.interestingrocks.alerts.platform.AlertRuntime
import io.github.edwh.interestingrocks.alerts.platform.PluginHandlers

/** The release variant has no debug hooks: this object does nothing, and there is no receiver (alerts.md 11). */
@Suppress("UNUSED_PARAMETER")
object DebugHooks {
    fun onResume(activity: Activity?, rt: AlertRuntime, handlers: PluginHandlers) = Unit
}
