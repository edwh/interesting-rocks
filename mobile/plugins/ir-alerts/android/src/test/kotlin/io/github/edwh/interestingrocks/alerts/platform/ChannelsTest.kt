package io.github.edwh.interestingrocks.alerts.platform

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.media.RingtoneManager
import androidx.test.core.app.ApplicationProvider
import io.github.edwh.interestingrocks.alerts.R
import io.github.edwh.interestingrocks.alerts.engine.BuzzStyle
import io.github.edwh.interestingrocks.alerts.engine.Policy
import org.junit.Assert.assertArrayEquals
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

/** The five versioned notification channels (alerts.md 6.1). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChannelsTest {
    private lateinit var context: Context
    private lateinit var nm: NotificationManager

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    }

    /** What a channel reports when no lock screen visibility was set on it (the platform's own constant is hidden). */
    private val NO_OVERRIDE = -1000

    private fun channel(key: ChannelKey): NotificationChannel = nm.getNotificationChannel(Channels.idOf(key))!!

    @Test
    fun `RB-CHANNEL-01 the five channels have the ids of the design, with a version suffix REQ-12`() {
        assertEquals("explore_status_v1", Channels.idOf(ChannelKey.STATUS))
        assertEquals("nearby_buzz_v1", Channels.idOf(ChannelKey.BUZZ))
        assertEquals("nearby_sound_v1", Channels.idOf(ChannelKey.SOUND))
        assertEquals("nearby_quiet_v1", Channels.idOf(ChannelKey.QUIET))
        assertEquals("explore_attention_v1", Channels.idOf(ChannelKey.ATTENTION))
        assertEquals(5, ChannelKey.values().size)
    }

    @Test
    fun `RB-CHANNEL-02 ensure creates the five channels with the importance of the design REQ-12`() {
        Channels(context).ensure()
        assertEquals(NotificationManager.IMPORTANCE_LOW, channel(ChannelKey.STATUS).importance)
        assertEquals(NotificationManager.IMPORTANCE_HIGH, channel(ChannelKey.BUZZ).importance)
        assertEquals(NotificationManager.IMPORTANCE_HIGH, channel(ChannelKey.SOUND).importance)
        assertEquals(NotificationManager.IMPORTANCE_DEFAULT, channel(ChannelKey.QUIET).importance)
        assertEquals(NotificationManager.IMPORTANCE_DEFAULT, channel(ChannelKey.ATTENTION).importance)
    }

    @Test
    fun `RB-CHANNEL-03 the buzz channel vibrates with the pattern of the policy and has no sound REQ-12`() {
        Channels(context).ensure()
        val c = channel(ChannelKey.BUZZ)
        assertTrue(c.shouldVibrate())
        assertArrayEquals(longArrayOf(0, 250, 120, 250, 120, 450), c.vibrationPattern)
        assertArrayEquals(Policy.buzzPattern, c.vibrationPattern)
        assertNull(c.sound)
    }

    @Test
    fun `RB-CHANNEL-04 the sound channel has the default notification sound and the same vibration REQ-12`() {
        Channels(context).ensure()
        val c = channel(ChannelKey.SOUND)
        assertEquals(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), c.sound)
        assertEquals(AudioAttributes.USAGE_NOTIFICATION, c.audioAttributes!!.usage)
        assertTrue(c.shouldVibrate())
        assertArrayEquals(Policy.buzzPattern, c.vibrationPattern)
    }

    @Test
    fun `RB-CHANNEL-05 the status, quiet and attention channels make no sound and do not vibrate REQ-12`() {
        Channels(context).ensure()
        for (key in listOf(ChannelKey.STATUS, ChannelKey.QUIET, ChannelKey.ATTENTION)) {
            val c = channel(key)
            assertNull(key.name, c.sound)
            assertFalse(key.name, c.shouldVibrate())
        }
    }

    @Test
    fun `RB-CHANNEL-06 no channel shows a badge or lights, bypasses do not disturb, or sets a lock screen visibility REQ-12`() {
        Channels(context).ensure()
        for (key in ChannelKey.values()) {
            val c = channel(key)
            assertFalse(key.name, c.canShowBadge())
            assertFalse(key.name, c.shouldShowLights())
            assertFalse(key.name, c.canBypassDnd())
            assertEquals(key.name, NO_OVERRIDE, c.lockscreenVisibility)
        }
    }

    @Test
    fun `RB-CHANNEL-07 names and descriptions are the words of the catalogue REQ-12`() {
        Channels(context).ensure()
        assertEquals("Exploring (running notice)", channel(ChannelKey.STATUS).name.toString())
        assertEquals(context.getString(R.string.notify_ch_status), channel(ChannelKey.STATUS).name.toString())
        assertEquals("Places near you", channel(ChannelKey.BUZZ).name.toString())
        assertEquals("Places near you, with sound", channel(ChannelKey.SOUND).name.toString())
        assertEquals("Places near you, quiet", channel(ChannelKey.QUIET).name.toString())
        assertEquals("Exploring stopped or needs you", channel(ChannelKey.ATTENTION).name.toString())
        assertEquals(context.getString(R.string.notify_ch_buzz_desc), channel(ChannelKey.BUZZ).description)
        assertEquals("Shows while exploring is on, with a Stop button.", channel(ChannelKey.STATUS).description)
    }

    @Test
    fun `RB-CHANNEL-08 ensure can be called again and again with no change REQ-12`() {
        val ch = Channels(context)
        ch.ensure()
        ch.ensure()
        ch.ensure()
        assertEquals(5, nm.notificationChannels.size)
    }

    @Test
    fun `RB-CHANNEL-09 ensure removes channels of an obsolete version and leaves other channels alone REQ-12`() {
        nm.createNotificationChannel(NotificationChannel("nearby_buzz_v0", "old", NotificationManager.IMPORTANCE_HIGH))
        nm.createNotificationChannel(NotificationChannel("someone_elses", "other", NotificationManager.IMPORTANCE_LOW))
        Channels(context, obsoleteIds = listOf("nearby_buzz_v0")).ensure()
        assertNull(nm.getNotificationChannel("nearby_buzz_v0"))
        assertNotNull(nm.getNotificationChannel("someone_elses"))
        assertEquals(6, nm.notificationChannels.size)
    }

    @Test
    fun `RB-CHANNEL-10 the buzz setting picks the channel for an alert REQ-12`() {
        assertEquals(ChannelKey.BUZZ, Channels.keyFor(BuzzStyle.VIBRATE))
        assertEquals(ChannelKey.SOUND, Channels.keyFor(BuzzStyle.SOUND))
        assertEquals(ChannelKey.QUIET, Channels.keyFor(BuzzStyle.QUIET))
    }

    @Test
    fun `RB-CHANNEL-11 health is ok for a channel as created and missing before it is created REQ-12`() {
        val ch = Channels(context)
        assertEquals(ChannelHealth.MISSING, ch.health(ChannelKey.BUZZ))
        ch.ensure()
        for (key in ChannelKey.values()) assertEquals(key.name, ChannelHealth.OK, ch.health(key))
    }

    @Test
    fun `RB-CHANNEL-12 health is silenced when the person lowered the importance or turned vibration off REQ-12`() {
        val ch = Channels(context)
        nm.createNotificationChannel(NotificationChannel(Channels.idOf(ChannelKey.BUZZ), "x", NotificationManager.IMPORTANCE_LOW).apply {
            enableVibration(true)
        })
        assertEquals(ChannelHealth.SILENCED, ch.health(ChannelKey.BUZZ))
        nm.createNotificationChannel(NotificationChannel(Channels.idOf(ChannelKey.SOUND), "x", NotificationManager.IMPORTANCE_HIGH).apply {
            enableVibration(false)
        })
        assertEquals(ChannelHealth.SILENCED, ch.health(ChannelKey.SOUND))
    }

    @Test
    fun `RB-CHANNEL-13 health is blocked when the channel is switched off or the app's notifications are off REQ-12`() {
        val ch = Channels(context)
        nm.createNotificationChannel(NotificationChannel(Channels.idOf(ChannelKey.QUIET), "x", NotificationManager.IMPORTANCE_NONE))
        assertEquals(ChannelHealth.BLOCKED, ch.health(ChannelKey.QUIET))
        ch.ensure()
        shadowOf(nm).setNotificationsEnabled(false)
        for (key in ChannelKey.values()) assertEquals(key.name, ChannelHealth.BLOCKED, ch.health(key))
    }

    @Test
    @Config(sdk = [24])
    fun `RB-CHANNEL-14 below Android 8 there are no channels so ensure does nothing and health is ok REQ-12`() {
        val ch = Channels(context)
        ch.ensure()
        for (key in ChannelKey.values()) assertEquals(key.name, ChannelHealth.OK, ch.health(key))
        assertFalse(Channels.hasChannels(24))
        assertTrue(Channels.hasChannels(26))
    }
}
