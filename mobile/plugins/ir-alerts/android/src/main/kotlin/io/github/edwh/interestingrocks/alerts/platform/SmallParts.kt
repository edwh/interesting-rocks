package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.Policy
import java.security.SecureRandom
import java.util.Random

/**
 * Where the ids of alerts and outbox rows come from. The default is a secure random source (alerts.md 6.2); a test gives
 * a seeded one.
 */
class IdSource(private val random: Random = SecureRandom()) {
    val isSecure: Boolean get() = random is SecureRandom

    /** Eight lowercase hex characters: the tag of a notification, the key of an `alerts` row, the address of its actions. */
    fun alertId(): String {
        val sb = StringBuilder(8)
        val v = random.nextInt()
        for (shift in 28 downTo 0 step 4) sb.append(HEX[(v ushr shift) and 15])
        return sb.toString()
    }

    /** A random (version 4) uuid in lowercase: the id of an outbox row, which the page remembers having applied. */
    fun uuid(): String {
        val b = ByteArray(16)
        random.nextBytes(b)
        b[6] = ((b[6].toInt() and 0x0f) or 0x40).toByte()
        b[8] = ((b[8].toInt() and 0x3f) or 0x80).toByte()
        val sb = StringBuilder(36)
        for (i in 0 until 16) {
            if (i == 4 || i == 6 || i == 8 || i == 10) sb.append('-')
            sb.append(HEX[(b[i].toInt() ushr 4) and 15]).append(HEX[b[i].toInt() and 15])
        }
        return sb.toString()
    }

    private companion object {
        val HEX = "0123456789abcdef".toCharArray()
    }
}

/**
 * Holds the running notice to "only when its text changes and at most every 30 s" (alerts.md 6.3). The caller offers the
 * current text at each fix and posts when told to; a change that is held back is posted by a later offer of the same text.
 * `force` is for a change that must not wait, such as location going off.
 */
class StatusThrottle(private val minGapMs: Long = Policy.statusUpdateMinMs) {
    private var shown: String? = null
    private var shownAtMs = 0L

    /** True when `text` should be posted now (and is recorded as posted). */
    fun offer(text: String, nowMs: Long): Boolean {
        if (text == shown) return false
        if (shown != null && nowMs - shownAtMs < minGapMs) return false
        return record(text, nowMs)
    }

    /** True when `text` differs from what is showing; posted whatever the time. */
    fun force(text: String, nowMs: Long): Boolean = if (text == shown) false else record(text, nowMs)

    /** Forgets what was posted, as after the notice was removed. */
    fun reset() {
        shown = null
        shownAtMs = 0
    }

    private fun record(text: String, nowMs: Long): Boolean {
        shown = text
        shownAtMs = nowMs
        return true
    }
}
