package io.github.edwh.interestingrocks.alerts.platform

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import io.github.edwh.interestingrocks.alerts.R
import io.github.edwh.interestingrocks.alerts.engine.BuzzStyle
import io.github.edwh.interestingrocks.alerts.engine.Policy

/** The five channels (alerts.md 6.1), by their short key. */
enum class ChannelKey { STATUS, BUZZ, SOUND, QUIET, ATTENTION }

/** What the system's settings have done to a channel since it was created. */
enum class ChannelHealth { OK, SILENCED, BLOCKED, MISSING }

/** What a channel is created as: its importance and whether it vibrates and makes the default sound. */
private class ChannelSpec(
    val id: String,
    val importance: Int,
    val vibrate: Boolean,
    val sound: Boolean,
    val name: Int,
    val description: Int,
)

/**
 * The notification channels. Their settings are fixed once created, so the ids carry a version: a new vibration pattern
 * means new `_v2` ids, and the ids they replace go in `obsoleteIds`, which `ensure` deletes.
 */
class Channels(
    private val context: Context,
    private val obsoleteIds: List<String> = emptyList(),
    private val sdkInt: Int = Build.VERSION.SDK_INT,
) {
    private val manager: NotificationManager get() = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    /** Creates the five channels, and removes obsolete ones. Safe to call as often as wanted. */
    fun ensure() {
        if (!hasChannels(sdkInt)) return
        val nm = manager
        for (old in obsoleteIds) nm.deleteNotificationChannel(old)
        for (key in ChannelKey.values()) nm.createNotificationChannel(create(key))
    }

    private fun create(key: ChannelKey): NotificationChannel {
        val s = SPECS.getValue(key)
        val c = NotificationChannel(s.id, context.getString(s.name), s.importance)
        c.description = context.getString(s.description)
        c.setShowBadge(false)
        c.enableLights(false)
        if (s.vibrate) {
            c.enableVibration(true)
            c.vibrationPattern = Policy.buzzPattern
        } else {
            c.enableVibration(false)
        }
        if (s.sound) {
            val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
            c.setSound(defaultSound(), attrs)
        } else {
            c.setSound(null, null)
        }
        return c
    }

    /** How the channel stands now: blocked, silenced below what it was created as, missing, or fine. */
    fun health(key: ChannelKey): ChannelHealth {
        val nm = manager
        if (!nm.areNotificationsEnabled()) return ChannelHealth.BLOCKED
        if (!hasChannels(sdkInt)) return ChannelHealth.OK
        val c = nm.getNotificationChannel(idOf(key)) ?: return ChannelHealth.MISSING
        if (c.importance == NotificationManager.IMPORTANCE_NONE) return ChannelHealth.BLOCKED
        val s = SPECS.getValue(key)
        if (c.importance < s.importance) return ChannelHealth.SILENCED
        if (s.vibrate && !c.shouldVibrate()) return ChannelHealth.SILENCED
        if (s.sound && c.sound == null) return ChannelHealth.SILENCED
        return ChannelHealth.OK
    }

    companion object {
        private val SPECS: Map<ChannelKey, ChannelSpec> = mapOf(
            ChannelKey.STATUS to ChannelSpec("explore_status_v1", NotificationManager.IMPORTANCE_LOW, false, false, R.string.notify_ch_status, R.string.notify_ch_status_desc),
            ChannelKey.BUZZ to ChannelSpec("nearby_buzz_v1", NotificationManager.IMPORTANCE_HIGH, true, false, R.string.notify_ch_buzz, R.string.notify_ch_buzz_desc),
            ChannelKey.SOUND to ChannelSpec("nearby_sound_v1", NotificationManager.IMPORTANCE_HIGH, true, true, R.string.notify_ch_sound, R.string.notify_ch_sound_desc),
            ChannelKey.QUIET to ChannelSpec("nearby_quiet_v1", NotificationManager.IMPORTANCE_DEFAULT, false, false, R.string.notify_ch_quiet, R.string.notify_ch_quiet_desc),
            ChannelKey.ATTENTION to ChannelSpec("explore_attention_v1", NotificationManager.IMPORTANCE_DEFAULT, false, false, R.string.notify_ch_attention, R.string.notify_ch_attention_desc),
        )

        fun idOf(key: ChannelKey): String = SPECS.getValue(key).id

        /** The channel an alert goes to for the person's buzz setting. */
        fun keyFor(buzz: BuzzStyle): ChannelKey = when (buzz) {
            BuzzStyle.VIBRATE -> ChannelKey.BUZZ
            BuzzStyle.SOUND -> ChannelKey.SOUND
            BuzzStyle.QUIET -> ChannelKey.QUIET
        }

        /** Channels exist from Android 8 (API 26). */
        fun hasChannels(sdkInt: Int): Boolean = sdkInt >= Build.VERSION_CODES.O

        fun defaultSound(): Uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)

        /** The importance a channel is created with, for the notification itself below Android 8. */
        internal fun legacyPriority(key: ChannelKey): Int = when (SPECS.getValue(key).importance) {
            NotificationManager.IMPORTANCE_HIGH -> 1
            NotificationManager.IMPORTANCE_LOW -> -1
            else -> 0
        }

        internal fun legacyVibrates(key: ChannelKey): Boolean = SPECS.getValue(key).vibrate

        internal fun legacySound(key: ChannelKey): Boolean = SPECS.getValue(key).sound
    }
}
