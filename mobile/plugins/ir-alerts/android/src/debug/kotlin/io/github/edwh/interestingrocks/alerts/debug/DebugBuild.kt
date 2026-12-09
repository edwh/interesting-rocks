package io.github.edwh.interestingrocks.alerts.debug

/** True only in the debug variant, which has the debug hooks (alerts.md 11). The release variant has the same object with `false`. */
object DebugBuild {
    const val ENABLED = true
}
