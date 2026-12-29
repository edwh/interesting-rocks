package io.github.edwh.interestingrocks.alerts.platform

import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.test.core.app.ApplicationProvider
import io.github.edwh.interestingrocks.alerts.R
import io.github.edwh.interestingrocks.alerts.engine.AlertModel
import io.github.edwh.interestingrocks.alerts.engine.AlertPlace
import io.github.edwh.interestingrocks.alerts.engine.BuzzStyle
import io.github.edwh.interestingrocks.alerts.engine.Nearest
import io.github.edwh.interestingrocks.alerts.engine.PhotoInfo
import io.github.edwh.interestingrocks.alerts.engine.Policy
import io.github.edwh.interestingrocks.alerts.engine.StatusSituation
import io.github.edwh.interestingrocks.alerts.engine.Texts
import io.github.edwh.interestingrocks.alerts.engine.Units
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

/** The pure builder from the engine's alert model to notifications (alerts.md 6.3, 6.4, 7.2). Every field is read back. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NotificationFactoryTest {
    private lateinit var context: Context
    private lateinit var factory: NotificationFactory

    private val flagsWanted = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        factory = NotificationFactory(context, canResolve = { true })
    }

    // ---- fixtures ----

    private fun place(
        id: String = "well-a",
        name: String = "Holy well at Rydal",
        layerName: String = "Holy wells",
        kind: String? = null,
        distanceM: Int = 82,
        bearing: Int = 45,
        wanted: Boolean = false,
        approx: Boolean = false,
    ) = AlertPlace(id, name, "wells", layerName, kind, distanceM, bearing, 5_490_600, -297_600, wanted, approx)

    private val photo = PhotoInfo("https://upload.wikimedia.org/a.jpg", "https://commons.wikimedia.org/wiki/File:A.jpg", "CC BY-SA 2.0", "Oliver Dixon")

    private fun single(p: AlertPlace = place(), withPhoto: Boolean = true): AlertModel =
        Texts.buildAlertModel(listOf(p), Units.MI, if (withPhoto) photo else null, true)

    private fun cluster(n: Int): AlertModel =
        Texts.buildAlertModel((1..n).map { place("w$it", "Well $it", distanceM = 50 + it * 10) }, Units.MI, null, true)

    private fun post(
        model: AlertModel,
        alertId: String = "1a2b3c4d",
        buzz: BuzzStyle = BuzzStyle.VIBRATE,
        names: Boolean = true,
        picture: Bitmap? = null,
        update: Boolean = false,
        // Signed in, as the tests of the actions assume; the signed-out case has its own tests (I-25).
        canMark: Boolean = true,
    ) = AlertPost(alertId, model, 1_700_000_123_000L, buzz, names, picture, update, canMark)

    private fun bitmap(): Bitmap = Bitmap.createBitmap(64, 32, Bitmap.Config.ARGB_8888)

    private fun build(p: AlertPost): Notification = factory.alert(p).build()

    private fun Notification.title(): String = extras.getCharSequence(Notification.EXTRA_TITLE).toString()

    private fun Notification.text(): String = extras.getCharSequence(Notification.EXTRA_TEXT).toString()

    private fun intentOf(pi: PendingIntent?): Intent = shadowOf(pi).savedIntent

    private fun hasPicture(n: Notification): Boolean =
        n.extras.get(Notification.EXTRA_PICTURE) != null || n.extras.get(Notification.EXTRA_PICTURE_ICON) != null

    // ---- one place ----

    @Test
    fun `RB-NOTIF-01 a single place shows its name as the title and layer and distance as the text REQ-12`() {
        val n = build(post(single()))
        assertEquals("Holy well at Rydal", n.title())
        assertEquals("Holy wells, about 90 yards north-east", n.text())
    }

    @Test
    fun `RB-NOTIF-02 a single place with no picture expands to big text with the lines of the model REQ-12`() {
        val model = single(place(kind = "Spring", approx = true, wanted = true), withPhoto = false)
        val n = build(post(model))
        assertEquals("Notification\$BigTextStyle", n.extras.getString(Notification.EXTRA_TEMPLATE)!!.substringAfter("android.app."))
        assertEquals(
            "Holy wells, about 90 yards north-east\nSpring\nThe position is approximate, so look around.\nOn your list.",
            n.extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString(),
        )
    }

    @Test
    fun `RB-NOTIF-03 a single place with a picture uses the big picture and gives its credit in the summary REQ-12`() {
        val bmp = bitmap()
        val n = build(post(single(), picture = bmp))
        assertTrue(n.extras.getString(Notification.EXTRA_TEMPLATE)!!.endsWith("BigPictureStyle"))
        assertEquals(
            "Holy wells, about 90 yards north-east. Photo: Oliver Dixon, CC BY-SA 2.0, via Wikimedia Commons",
            n.extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT).toString(),
        )
        assertTrue(hasPicture(n))
    }

    @Test
    fun `RB-NOTIF-04 a picture is never shown without a credit even when a bitmap is given REQ-12`() {
        val noCredit = single(withPhoto = false)
        assertNull(noCredit.credit)
        val n = build(post(noCredit, picture = bitmap()))
        assertTrue(n.extras.getString(Notification.EXTRA_TEMPLATE)!!.endsWith("BigTextStyle"))
        assertFalse(hasPicture(n))
    }

    @Test
    fun `RB-NOTIF-05 there is never a large icon, with or without a picture and for every kind REQ-12`() {
        val all = listOf(
            build(post(single())),
            build(post(single(), picture = bitmap())),
            build(post(cluster(3))),
            factory.summary(listOf("a", "b"), 2, ChannelKey.BUZZ, showNames = true).build(),
            factory.visitedConfirmation("1a2b3c4d", "Holy well at Rydal", showName = true).build(),
            build(post(single(), names = false, picture = bitmap())),
            factory.summary(listOf("a", "b"), 2, ChannelKey.BUZZ, showNames = false).build(),
            factory.visitedConfirmation("1a2b3c4d", "Holy well at Rydal", showName = false).build(),
            factory.status("x", 1L, false).build(),
        )
        for (n in all) {
            assertNull(n.getLargeIcon())
            assertNull(n.extras.get(Notification.EXTRA_LARGE_ICON))
            assertNull(n.extras.get(Notification.EXTRA_LARGE_ICON_BIG))
        }
    }

    @Test
    fun `RB-NOTIF-06 every alert has the recommendation category, the group, the time out, the accent and the monochrome icon REQ-12`() {
        for (model in listOf(single(), cluster(2))) {
            val n = build(post(model))
            assertEquals(Notification.CATEGORY_RECOMMENDATION, n.category)
            assertTrue(n.flags and Notification.FLAG_AUTO_CANCEL != 0)
            assertTrue(n.flags and Notification.FLAG_LOCAL_ONLY != 0)
            assertEquals("io.github.edwh.interestingrocks.NEARBY", n.group)
            assertEquals(2_700_000L, n.timeoutAfter)
            assertEquals(Policy.notificationTimeoutMs, n.timeoutAfter)
            assertEquals(0xFFA5442B.toInt(), n.color)
            assertEquals(R.drawable.ic_stat_nearby, n.smallIcon.resId)
            assertEquals(1_700_000_123_000L, n.`when`)
            assertTrue(n.extras.getBoolean(Notification.EXTRA_SHOW_WHEN))
            assertFalse(n.allowSystemGeneratedContextualActions)
        }
    }

    @Test
    fun `RB-NOTIF-07 the first post may alert and every update after it alerts only once REQ-12`() {
        assertEquals(0, build(post(single(), update = false)).flags and Notification.FLAG_ONLY_ALERT_ONCE)
        assertTrue(build(post(single(), update = true)).flags and Notification.FLAG_ONLY_ALERT_ONCE != 0)
    }

    @Test
    fun `RB-NOTIF-08 the buzz setting chooses the channel REQ-12`() {
        assertEquals("nearby_buzz_v1", build(post(single(), buzz = BuzzStyle.VIBRATE)).channelId)
        assertEquals("nearby_sound_v1", build(post(single(), buzz = BuzzStyle.SOUND)).channelId)
        assertEquals("nearby_quiet_v1", build(post(single(), buzz = BuzzStyle.QUIET)).channelId)
    }

    @Test
    fun `RB-NOTIF-09 an alert that names a place is private and its public version names none, so the phone's own hide sensitive content holds REQ-12 REQ-14`() {
        for (n in listOf(build(post(single(), names = true)), build(post(cluster(7), names = true)))) {
            assertEquals(Notification.VISIBILITY_PRIVATE, n.visibility)
            assertEquals("A place is near you", n.publicVersion.title())
            for (name in listOf("Holy well", "Well 1", "Spring")) assertFalse(allText(n.publicVersion).contains(name))
        }
    }

    /** Every piece of text a notification carries (title, text, big text, summary, lines, ticker), its public version's too. */
    private fun allText(n: Notification): String {
        val out = StringBuilder()
        n.tickerText?.let { out.append(it).append('\n') }
        for (key in n.extras.keySet()) {
            when (val v = n.extras.get(key)) {
                is CharSequence -> out.append(v).append('\n')
                is Array<*> -> v.filterIsInstance<CharSequence>().forEach { out.append(it).append('\n') }
            }
        }
        n.publicVersion?.let { out.append(allText(it)) }
        return out.toString()
    }

    /**
     * AN-01 (review 2): a private notification with a public version shows the public one only when the person has also chosen
     * Android's own "hide sensitive content"; with the phone's default the lock screen showed the place name. So with names
     * off the notification itself carries no name, whatever the phone's setting, and it is public: there is nothing to hide.
     */
    @Test
    fun `RB-NOTIF-10 names off the lock screen put no place name anywhere in the alert, for one place with or without a picture and for several REQ-12 REQ-14`() {
        val withPicture = build(post(single(), names = false, picture = bitmap()))
        val plain = build(post(single(withPhoto = false), names = false))
        val several = build(post(cluster(7), names = false))
        for (n in listOf(withPicture, plain, several)) {
            assertEquals("A place is near you", n.title())
            assertEquals("Unlock your phone to see which.", n.text())
            assertEquals(Notification.VISIBILITY_PUBLIC, n.visibility)
            val text = allText(n)
            for (name in listOf("Holy well", "Holy wells", "Well 1", "Well 3", "Spring")) assertFalse("$name in: $text", text.contains(name))
            assertFalse(hasPicture(n))
            assertEquals(R.drawable.ic_stat_nearby, n.smallIcon.resId)
        }
        // The actions stay: Mark visited still needs the phone unlocked, and a tap opens the app on the place, where the name is.
        assertEquals(listOf("Mark visited", "Directions", "Not now"), plain.actions.map { it.title.toString() })
        assertTrue(NotificationCompat.getAction(plain, 0)!!.isAuthenticationRequired)
        assertEquals("ir-alert://tap/1a2b3c4d", intentOf(plain.contentIntent).dataString)
        assertEquals(listOf("Not now"), several.actions.map { it.title.toString() })
    }

    @Test
    fun `RB-NOTIF-10b names on still show the name and the words of the model REQ-12`() {
        val n = build(post(single(), names = true))
        assertTrue(allText(n).contains("Holy well at Rydal"))
    }

    @Test
    fun `RB-NOTIF-10c names off the lock screen leave the names out of the group summary and the Marked visited confirmation REQ-12 REQ-14`() {
        val summary = factory.summary(listOf("Holy well at Rydal", "Well 2"), 2, ChannelKey.BUZZ, showNames = false).build()
        assertEquals("2 alerts near you", summary.title())
        assertEquals(Notification.VISIBILITY_PUBLIC, summary.visibility)
        assertFalse(allText(summary), allText(summary).contains("Holy well") || allText(summary).contains("Well 2"))
        val done = factory.visitedConfirmation("1a2b3c4d", "Holy well at Rydal", showName = false).build()
        assertEquals("Marked visited", done.title())
        assertEquals(Notification.VISIBILITY_PUBLIC, done.visibility)
        assertFalse(allText(done), allText(done).contains("Holy well"))
        // names on: both are private and name the places, as the alerts do, and their public versions do not
        val named = factory.visitedConfirmation("1a2b3c4d", "Holy well at Rydal", showName = true).build()
        assertEquals("Holy well at Rydal", named.text())
        assertEquals(Notification.VISIBILITY_PRIVATE, named.visibility)
        assertFalse(allText(named.publicVersion).contains("Holy well"))
        val both = factory.summary(listOf("Holy well at Rydal", "Well 2"), 2, ChannelKey.BUZZ, showNames = true).build()
        assertEquals(Notification.VISIBILITY_PRIVATE, both.visibility)
        assertEquals("2 alerts near you", both.publicVersion.title())
        assertFalse(allText(both.publicVersion).contains("Holy well"))
        val running = factory.status("Holy well at Rydal, 300 m north\nThe nearest of 12 places within 1 mile", 1L, false).build()
        assertEquals(Notification.VISIBILITY_PRIVATE, running.visibility)
        assertEquals("The nearest of 12 places within 1 mile", running.publicVersion.text())
        assertFalse(allText(running.publicVersion).contains("Holy well"))
    }

    // ---- actions and pending intents ----

    @Test
    fun `RB-NOTIF-11 a single place has the three actions in the order Mark visited, Directions and Not now REQ-12`() {
        val n = build(post(single()))
        assertEquals(listOf("Mark visited", "Directions", "Not now"), n.actions.map { it.title.toString() })
    }

    @Test
    fun `RB-NOTIF-11b with marking not allowed (signed out, I-25) a single place has Directions and Not now and no Mark visited REQ-12 REQ-09`() {
        val n = build(post(single(), canMark = false))
        assertEquals(listOf("Directions", "Not now"), n.actions.map { it.title.toString() })
        assertTrue(n.actions.none { intentOf(it.actionIntent).action == Intents.ACTION_VISITED })
        // With a picture and with names off the lock screen, the same.
        assertEquals(listOf("Directions", "Not now"), build(post(single(), canMark = false, names = false)).actions.map { it.title.toString() })
    }

    @Test
    fun `RB-NOTIF-11c a post that does not say is not allowed to mark REQ-12 REQ-09`() {
        val p = AlertPost("1a2b3c4d", single(), 1_700_000_123_000L, BuzzStyle.VIBRATE, true)
        assertFalse(p.canMarkVisited)
        assertEquals(listOf("Directions", "Not now"), build(p).actions.map { it.title.toString() })
    }

    @Test
    fun `RB-NOTIF-12 several places have one action, Not now REQ-12`() {
        val n = build(post(cluster(3)))
        assertEquals(listOf("Not now"), n.actions.map { it.title.toString() })
    }

    @Test
    fun `RB-NOTIF-13 the tap opens the app's activity directly with the alert's one-shot data and id REQ-12`() {
        val n = build(post(single()))
        val pi = n.contentIntent
        assertTrue(shadowOf(pi).isActivityIntent)
        assertEquals(flagsWanted, shadowOf(pi).flags and flagsWanted)
        assertEquals(0, shadowOf(pi).requestCode)
        val i = intentOf(pi)
        assertEquals(Intent.ACTION_VIEW, i.action)
        assertEquals("ir-alert://tap/1a2b3c4d", i.dataString)
        assertEquals(Intents.ACTIVITY_CLASS, i.component!!.className)
        assertEquals(context.packageName, i.component!!.packageName)
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP, i.flags and (Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        assertEquals("1a2b3c4d", i.getStringExtra("ir.tapId"))
        assertFalse(i.getBooleanExtra("ir.navigate", false))
    }

    @Test
    fun `RB-NOTIF-14 Mark visited is a broadcast to the action receiver that needs the phone unlocked and shows no screen REQ-12`() {
        val n = build(post(single()))
        val a = n.actions[0]
        assertTrue(shadowOf(a.actionIntent).isBroadcastIntent)
        assertEquals(flagsWanted, shadowOf(a.actionIntent).flags and flagsWanted)
        assertEquals(0, shadowOf(a.actionIntent).requestCode)
        val i = intentOf(a.actionIntent)
        assertEquals(Intents.ACTION_VISITED, i.action)
        assertEquals("ir-alert://act/1a2b3c4d/visited", i.dataString)
        assertEquals(Intents.RECEIVER_CLASS, i.component!!.className)
        assertTrue(NotificationCompat.getAction(n, 0)!!.isAuthenticationRequired)
        assertFalse(NotificationCompat.getAction(n, 0)!!.showsUserInterface)
    }

    @Test
    fun `RB-NOTIF-15 Not now is a broadcast that does not need the phone unlocked REQ-12`() {
        val n = build(post(single()))
        val a = n.actions[2]
        assertTrue(shadowOf(a.actionIntent).isBroadcastIntent)
        val i = intentOf(a.actionIntent)
        assertEquals(Intents.ACTION_NOT_NOW, i.action)
        assertEquals("ir-alert://act/1a2b3c4d/snooze", i.dataString)
        assertEquals(Intents.RECEIVER_CLASS, i.component!!.className)
        assertFalse(NotificationCompat.getAction(n, 2)!!.isAuthenticationRequired)
        assertFalse(NotificationCompat.getAction(n, 1)!!.isAuthenticationRequired)
        assertEquals(flagsWanted, shadowOf(a.actionIntent).flags and flagsWanted)
    }

    @Test
    fun `RB-NOTIF-16 Directions starts a geo view of the place in a map app, as an activity and not a receiver REQ-12`() {
        val a = build(post(single())).actions[1]
        assertTrue(shadowOf(a.actionIntent).isActivityIntent)
        assertEquals(flagsWanted, shadowOf(a.actionIntent).flags and flagsWanted)
        val i = intentOf(a.actionIntent)
        assertEquals(Intent.ACTION_VIEW, i.action)
        assertEquals("geo:54.90600,-2.97600?q=54.90600,-2.97600(Holy%20well%20at%20Rydal)", i.dataString)
        assertNull(i.component)
        assertTrue(i.flags and Intent.FLAG_ACTIVITY_NEW_TASK != 0)
    }

    @Test
    fun `RB-NOTIF-17 with no map app to handle geo the Directions action opens the app on the place with the navigate extra REQ-12`() {
        val none = NotificationFactory(context, canResolve = { false })
        val a = none.alert(post(single())).build().actions[1]
        assertTrue(shadowOf(a.actionIntent).isActivityIntent)
        val i = intentOf(a.actionIntent)
        assertEquals(Intents.ACTIVITY_CLASS, i.component!!.className)
        assertTrue(i.getBooleanExtra("ir.navigate", false))
        assertEquals("1a2b3c4d", i.getStringExtra("ir.tapId"))
        assertEquals("ir-alert://tap/1a2b3c4d/navigate", i.dataString)
    }

    @Test
    fun `RB-NOTIF-18 no two pending intents of one alert share an action and data, so none replaces another REQ-12`() {
        for (resolvable in listOf(true, false)) {
            val n = NotificationFactory(context, canResolve = { resolvable }).alert(post(single())).build()
            val intents = listOf(n.contentIntent) + n.actions.map { it.actionIntent }
            val keys = intents.map { intentOf(it).let { i -> "${i.action}|${i.dataString}|${i.component}" } }
            assertEquals(keys.toString(), keys.size, keys.toSet().size)
            for (pi in intents) assertEquals(flagsWanted, shadowOf(pi).flags and flagsWanted)
        }
    }

    @Test
    fun `RB-NOTIF-19 two alerts never share data, so one cannot change the other's actions REQ-12`() {
        val a = build(post(single(), alertId = "aaaaaaaa"))
        val b = build(post(single(), alertId = "bbbbbbbb"))
        val da = a.actions.map { intentOf(it.actionIntent).dataString }.toSet() + intentOf(a.contentIntent).dataString
        val db = b.actions.map { intentOf(it.actionIntent).dataString }.toSet() + intentOf(b.contentIntent).dataString
        assertTrue(da.intersect(db).isEmpty() || da.intersect(db).all { it!!.startsWith("geo:") })
    }

    // ---- several places ----

    @Test
    fun `RB-NOTIF-20 several places show the count, the lead names and up to five lines with the rest counted REQ-12`() {
        val model = cluster(7)
        val n = build(post(model))
        assertEquals("7 places near you", n.title())
        assertEquals("Well 1 and 6 more", n.text())
        assertTrue(n.extras.getString(Notification.EXTRA_TEMPLATE)!!.endsWith("InboxStyle"))
        val lines = n.extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)!!.map { it.toString() }
        assertEquals(5, lines.size)
        assertEquals(model.lines, lines)
        assertEquals("+2 more", n.extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT).toString())
    }

    @Test
    fun `RB-NOTIF-21 two places read as the first and the second, and with five or fewer there is no more line REQ-12`() {
        val two = build(post(cluster(2)))
        assertEquals("2 places near you", two.title())
        assertEquals("Well 1 and Well 2", two.text())
        val five = build(post(cluster(5)))
        assertNull(five.extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT))
        assertEquals(5, five.extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)!!.size)
    }

    @Test
    fun `RB-NOTIF-22 several places never carry a picture even when a bitmap is given REQ-12`() {
        val n = build(post(cluster(3), picture = bitmap()))
        assertFalse(hasPicture(n))
    }

    // ---- API 24 and 25, which have no channels ----

    @Test
    @Config(sdk = [24])
    fun `RB-NOTIF-23 below Android 8 the priority, vibration and sound are set on the notification itself REQ-12`() {
        val f = NotificationFactory(context, sdkInt = 24, canResolve = { true })
        val buzz = f.alert(post(single(), buzz = BuzzStyle.VIBRATE)).build()
        assertEquals(Notification.PRIORITY_HIGH, buzz.priority)
        assertArrayEquals(Policy.buzzPattern, buzz.vibrate)
        assertNull(buzz.sound)
        val sound = f.alert(post(single(), buzz = BuzzStyle.SOUND)).build()
        assertEquals(Notification.PRIORITY_HIGH, sound.priority)
        assertArrayEquals(Policy.buzzPattern, sound.vibrate)
        assertNotNull(sound.sound)
        val quiet = f.alert(post(single(), buzz = BuzzStyle.QUIET)).build()
        assertEquals(Notification.PRIORITY_DEFAULT, quiet.priority)
        assertNull(quiet.vibrate)
        assertNull(quiet.sound)
    }

    // ---- group summary and confirmation ----

    @Test
    fun `RB-NOTIF-24 the group summary has one line for each title up to five, is silent and has no actions REQ-12`() {
        val titles = (1..7).map { "Place $it" }
        val n = factory.summary(titles, 7, ChannelKey.BUZZ, showNames = true).build()
        assertEquals("7 alerts near you", n.title())
        assertTrue(n.flags and Notification.FLAG_GROUP_SUMMARY != 0)
        assertEquals(Notification.GROUP_ALERT_CHILDREN, n.groupAlertBehavior)
        assertEquals("io.github.edwh.interestingrocks.NEARBY", n.group)
        assertEquals("nearby_buzz_v1", n.channelId)
        assertEquals(R.drawable.ic_stat_nearby, n.smallIcon.resId)
        assertNull(n.actions)
        assertEquals(titles.take(5), n.extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)!!.map { it.toString() })
        assertTrue(n.extras.getString(Notification.EXTRA_TEMPLATE)!!.endsWith("InboxStyle"))
    }

    @Test
    fun `RB-NOTIF-25 the confirmation says Marked visited with the place name, quietly, for five seconds and with no actions REQ-12`() {
        val n = factory.visitedConfirmation("1a2b3c4d", "Holy well at Rydal", showName = true).build()
        assertEquals("Marked visited", n.title())
        assertEquals("Holy well at Rydal", n.text())
        assertEquals("nearby_quiet_v1", n.channelId)
        assertEquals(5_000L, n.timeoutAfter)
        assertNull(n.actions)
        assertTrue(n.flags and Notification.FLAG_AUTO_CANCEL != 0)
        assertEquals("ir-alert://tap/1a2b3c4d", intentOf(n.contentIntent).dataString)
        assertEquals(R.drawable.ic_stat_nearby, n.smallIcon.resId)
        assertEquals(null, n.sound)
        assertNull(n.vibrate)
    }

    // ---- the running notice ----

    @Test
    fun `RB-NOTIF-26 the running notice is ongoing, quiet, public, with one Stop action and a dismissal broadcast REQ-12`() {
        val builder = factory.status("Watching 12 places within 1 mile", 1_700_000_000_000L, false)
        assertEquals(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE, builder.foregroundServiceBehavior)
        val n = builder.build()
        assertEquals("Exploring", n.title())
        assertEquals("Watching 12 places within 1 mile", n.text())
        assertEquals("explore_status_v1", n.channelId)
        assertTrue(n.flags and Notification.FLAG_ONGOING_EVENT != 0)
        assertTrue(n.flags and Notification.FLAG_ONLY_ALERT_ONCE != 0)
        assertEquals(Notification.CATEGORY_SERVICE, n.category)
        assertEquals(Notification.VISIBILITY_PUBLIC, n.visibility)
        assertEquals(1_700_000_000_000L, n.`when`)
        assertTrue(n.extras.getBoolean(Notification.EXTRA_SHOW_WHEN))
        assertEquals(R.drawable.ic_stat_explore, n.smallIcon.resId)
        assertEquals(listOf("Stop"), n.actions.map { it.title.toString() })
        val stop = intentOf(n.actions[0].actionIntent)
        assertTrue(shadowOf(n.actions[0].actionIntent).isBroadcastIntent)
        assertEquals(Intents.ACTION_STOP, stop.action)
        assertEquals("ir-alert://svc/stop", stop.dataString)
        assertEquals(Intents.RECEIVER_CLASS, stop.component!!.className)
        assertFalse(NotificationCompat.getAction(n, 0)!!.isAuthenticationRequired)
        val gone = intentOf(n.deleteIntent)
        assertTrue(shadowOf(n.deleteIntent).isBroadcastIntent)
        assertEquals(Intents.ACTION_STATUS_DISMISSED, gone.action)
        assertEquals("ir-alert://svc/dismissed", gone.dataString)
        for (pi in listOf(n.contentIntent, n.actions[0].actionIntent, n.deleteIntent)) assertEquals(flagsWanted, shadowOf(pi).flags and flagsWanted)
    }

    @Test
    fun `RB-NOTIF-27 tapping the running notice opens the app as a status tap, or the location settings when location is off REQ-12`() {
        val ok = factory.status("x", 1L, false).build()
        assertTrue(shadowOf(ok.contentIntent).isActivityIntent)
        assertEquals("ir-alert://tap/status", intentOf(ok.contentIntent).dataString)
        assertEquals("status", intentOf(ok.contentIntent).getStringExtra("ir.tapId"))
        val off = factory.status("x", 1L, true).build()
        assertTrue(shadowOf(off.contentIntent).isActivityIntent)
        assertEquals(Settings.ACTION_LOCATION_SOURCE_SETTINGS, intentOf(off.contentIntent).action)
    }

    @Test
    fun `RB-NOTIF-28 the status text for every situation is the catalogue's words, equal to the engine's own texts REQ-12`() {
        val situations = listOf(
            StatusSituation.Waiting,
            StatusSituation.LocationOff,
            StatusSituation.BatterySaver,
            StatusSituation.Watching(0, Units.MI),
            StatusSituation.Watching(1, Units.MI),
            StatusSituation.Watching(37, Units.MI),
            StatusSituation.Watching(0, Units.KM),
            StatusSituation.Watching(1, Units.KM),
            StatusSituation.Watching(212, Units.KM),
            StatusSituation.Watching(1, Units.MI, Nearest("a", "Milestone, A56", 630, 315)),
            StatusSituation.Watching(12, Units.MI, Nearest("a", "The \"Old\" Well & Spring", 1500, 90)),
            StatusSituation.Watching(12, Units.KM, Nearest("a", "x".repeat(80), 5, 0)),
        )
        for (s in situations) assertEquals(s.toString(), Texts.statusText(s), factory.statusText(s))
        assertEquals("Watching 37 places within 1 mile", factory.statusText(StatusSituation.Watching(37, Units.MI)))
        assertEquals("No places to watch within 2 km", factory.statusText(StatusSituation.Watching(0, Units.KM)))
    }

    @Test
    fun `RB-NOTIF-38 the running notice shows the nearest place when closed, and how many are watched as well when opened REQ-12`() {
        val text = factory.statusText(StatusSituation.Watching(12, Units.MI, Nearest("a", "Milestone, A56", 630, 315)))
        val n = factory.status(text, 1L, false).build()
        assertEquals("Milestone, A56, 690 yards north-west", n.text())
        assertEquals("Milestone, A56, 690 yards north-west\nThe nearest of 12 places within 1 mile", n.extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString())
        // one line needs no opening
        assertNull(factory.status("Finding your position…", 1L, false).build().extras.getCharSequence(Notification.EXTRA_BIG_TEXT))
    }

    // ---- the resume prompt and the problem notices ----

    @Test
    fun `RB-NOTIF-29 the resume prompt gives the reason, taps through to the foreground service and has no other action REQ-12`() {
        val expected = mapOf(
            PauseWhy.RESTARTED to "Your phone restarted. Tap to resume.",
            PauseWhy.UPDATED to "Interesting Rocks was updated. Tap to resume.",
            PauseWhy.KILLED to "Your phone stopped exploring. Tap to resume.",
        )
        for ((why, text) in expected) {
            val n = factory.resume(why).build()
            assertEquals("Exploring paused", n.title())
            assertEquals(text, n.text())
            assertEquals("explore_attention_v1", n.channelId)
            assertTrue(n.flags and Notification.FLAG_AUTO_CANCEL != 0)
            assertNull(n.actions)
            assertTrue(shadowOf(n.contentIntent).isForegroundServiceIntent)
            val i = intentOf(n.contentIntent)
            assertEquals(Intents.ACTION_RESUME, i.action)
            assertEquals("ir-alert://svc/resume", i.dataString)
            assertEquals(Intents.SERVICE_CLASS, i.component!!.className)
            assertEquals(flagsWanted, shadowOf(n.contentIntent).flags and flagsWanted)
        }
    }

    @Test
    @Config(sdk = [24])
    fun `RB-NOTIF-30 below Android 8 the resume prompt starts a plain service because there is no foreground start REQ-12`() {
        val n = NotificationFactory(context, sdkInt = 24, canResolve = { true }).resume(PauseWhy.RESTARTED).build()
        assertTrue(shadowOf(n.contentIntent).isServiceIntent)
    }

    @Test
    fun `RB-NOTIF-31 each problem notice has the words of the design and the quiet attention channel REQ-12`() {
        val expected = mapOf(
            ProblemKind.LOCATION_OFF to ("Location is off" to "Turn it on to get alerts. Tap to open settings."),
            ProblemKind.PERMISSION_LOCATION to ("Location permission removed" to "Alerts need precise location. Tap to fix it."),
            ProblemKind.DATA_MISSING to ("The places need downloading" to "Open Interesting Rocks to download them, then start exploring again."),
            ProblemKind.STOPPED_AUTO to ("Exploring stopped" to "The time limit you chose has passed."),
            ProblemKind.NOTIFICATIONS_BLOCKED to ("Alerts are switched off" to "Notifications for Interesting Rocks are turned off. Tap to fix it."),
        )
        for ((kind, words) in expected) {
            val n = factory.problem(kind).build()
            assertEquals(kind.name, words.first, n.title())
            assertEquals(kind.name, words.second, n.text())
            assertEquals("explore_attention_v1", n.channelId)
            assertTrue(n.flags and Notification.FLAG_AUTO_CANCEL != 0)
            assertNull(n.actions)
        }
    }

    @Test
    fun `RB-NOTIF-32 a problem tap opens the location settings for location off, and otherwise the app with the problem code REQ-12`() {
        val off = factory.problem(ProblemKind.LOCATION_OFF).build()
        assertTrue(shadowOf(off.contentIntent).isActivityIntent)
        assertEquals(Settings.ACTION_LOCATION_SOURCE_SETTINGS, intentOf(off.contentIntent).action)
        val data = factory.problem(ProblemKind.DATA_MISSING).build()
        val i = intentOf(data.contentIntent)
        assertTrue(shadowOf(data.contentIntent).isActivityIntent)
        assertEquals(Intents.ACTIVITY_CLASS, i.component!!.className)
        assertEquals("ir-alert://tap/problem-data_missing", i.dataString)
        assertEquals("problem-data_missing", i.getStringExtra("ir.tapId"))
        for (k in ProblemKind.values()) assertEquals(flagsWanted, shadowOf(factory.problem(k).build().contentIntent).flags and flagsWanted)
    }

    @Test
    fun `RB-NOTIF-33 problem codes of the wire map to a kind, with channel blocked sharing the notifications text REQ-12`() {
        assertEquals(ProblemKind.NOTIFICATIONS_BLOCKED, ProblemKind.ofWire("notifications_blocked"))
        assertEquals(ProblemKind.NOTIFICATIONS_BLOCKED, ProblemKind.ofWire("channel_blocked"))
        assertEquals(ProblemKind.LOCATION_OFF, ProblemKind.ofWire("location_off"))
        assertNull(ProblemKind.ofWire("killed"))
        assertNull(ProblemKind.ofWire("nonsense"))
    }

    // ---- ids, tags and intent helpers ----

    @Test
    fun `RB-NOTIF-34 ids and tags are those of the design REQ-12`() {
        assertEquals(1, NotificationIds.STATUS)
        assertEquals(2, NotificationIds.RESUME)
        assertEquals(3, NotificationIds.PROBLEM)
        assertEquals(100, NotificationIds.ALERT)
        assertEquals(101, NotificationIds.SUMMARY)
        assertEquals("alert-1a2b3c4d", NotificationIds.alertTag("1a2b3c4d"))
        assertEquals("nearby-summary", NotificationIds.SUMMARY_TAG)
    }

    @Test
    fun `RB-NOTIF-35 the tap id and the alert id are read back from an intent REQ-12`() {
        val tap = intentOf(build(post(single())).contentIntent)
        assertEquals("1a2b3c4d", Intents.tapIdOf(tap))
        val act = intentOf(build(post(single())).actions[0].actionIntent)
        assertEquals("1a2b3c4d", Intents.alertIdOf(act))
        assertEquals("visited", Intents.whatOf(act))
        val snooze = intentOf(build(post(single())).actions[2].actionIntent)
        assertEquals("snooze", Intents.whatOf(snooze))
        assertNull(Intents.tapIdOf(Intent(Intent.ACTION_VIEW)))
        assertNull(Intents.alertIdOf(Intent(Intents.ACTION_STOP)))
        val bare = Intent(Intent.ACTION_VIEW, android.net.Uri.parse("ir-alert://tap/ffffffff"))
        assertEquals("ffffffff", Intents.tapIdOf(bare))
    }

    @Test
    fun `RB-NOTIF-37 a place name with brackets, an ampersand or an apostrophe is encoded so it cannot end the geo label early REQ-12`() {
        val model = single(place(name = "Fold (16) & Toby's"))
        val geo = intentOf(build(post(model)).actions[1].actionIntent).dataString!!
        assertEquals("geo:54.90600,-2.97600?q=54.90600,-2.97600(Fold%20%2816%29%20%26%20Toby's)", geo)
        assertEquals("-0.00005", NotificationFactory.degrees(-5))
        assertEquals("49.80000", NotificationFactory.degrees(4_980_000))
        assertEquals("0.00000", NotificationFactory.degrees(0))
    }

    @Test
    fun `RB-NOTIF-36 the notification text comes from strings xml and not from the code REQ-12`() {
        assertEquals(context.getString(R.string.notify_act_visited), build(post(single())).actions[0].title.toString())
        assertEquals(context.getString(R.string.notify_visited_done_title), factory.visitedConfirmation("1a2b3c4d", "x", showName = true).build().title())
    }
}
