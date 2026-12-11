package io.github.edwh.interestingrocks.alerts.platform

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.graphics.Bitmap
import androidx.test.core.app.ApplicationProvider
import io.github.edwh.interestingrocks.alerts.engine.AlertModel
import io.github.edwh.interestingrocks.alerts.engine.AlertPlace
import io.github.edwh.interestingrocks.alerts.engine.BuzzStyle
import io.github.edwh.interestingrocks.alerts.engine.PhotoInfo
import io.github.edwh.interestingrocks.alerts.engine.StatusSituation
import io.github.edwh.interestingrocks.alerts.engine.Texts
import io.github.edwh.interestingrocks.alerts.engine.Units
import java.util.concurrent.Executor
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

/** Posting, updating and cancelling the notifications, with a fake picture source and a picture pool that runs when told to. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NotifierTest {
    private lateinit var context: Context
    private lateinit var nm: NotificationManager
    private val diags = ArrayList<String>()
    private val queued = ArrayList<Runnable>()
    private val pool = Executor { queued.add(it) }
    private var source: PictureSource<Bitmap>? = null
    private val fetchedWhile = ArrayList<Int>()

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    }

    private fun notifier(src: PictureSource<Bitmap>? = source): Notifier =
        Notifier(context, NotificationFactory(context, canResolve = { true }), Channels(context), src, pool) { diags.add(it) }

    private fun runPool() {
        val todo = ArrayList(queued)
        queued.clear()
        todo.forEach { it.run() }
    }

    private fun place(id: String, name: String = "Well $id") = AlertPlace(id, name, "wells", "Holy wells", null, 80, 90, 5_000_000, -100_000, false, false)

    private val photo = PhotoInfo("https://upload.wikimedia.org/a.jpg", "https://commons.wikimedia.org/wiki/File:A.jpg", "CC BY 2.0", "Ann Artist")

    private fun single(id: String = "w1", withPhoto: Boolean = true): AlertModel =
        Texts.buildAlertModel(listOf(place(id)), Units.MI, if (withPhoto) photo else null, true)

    private fun post(alertId: String, model: AlertModel = single(), buzz: BuzzStyle = BuzzStyle.VIBRATE) = AlertPost(alertId, model, 9_000, buzz, true)

    private fun active(tag: String?, id: Int): Notification? = nm.activeNotifications.firstOrNull { it.tag == tag && it.id == id }?.notification

    private fun title(n: Notification) = n.extras.getCharSequence(Notification.EXTRA_TITLE).toString()

    private fun isPicture(n: Notification) = n.extras.getString(Notification.EXTRA_TEMPLATE)!!.endsWith("BigPictureStyle")

    private fun fake(result: (AlertModel) -> PictureResult<Bitmap>) = object : PictureSource<Bitmap> {
        override fun fetch(model: AlertModel): PictureResult<Bitmap> {
            fetchedWhile.add(nm.activeNotifications.size)
            return result(model)
        }
    }

    private fun bitmap(): Bitmap = Bitmap.createBitmap(32, 16, Bitmap.Config.ARGB_8888)

    // ---- an alert ----

    @Test
    fun `RB-NOTIFIER-01 an alert is posted under its tag with the id 100, and the channels are created if they were not REQ-12`() {
        val outcome = notifier().showAlert(post("aaaaaaaa"))
        assertEquals(PostOutcome.POSTED, outcome)
        val n = active("alert-aaaaaaaa", 100)!!
        assertEquals("Well w1", title(n))
        assertEquals("nearby_buzz_v1", n.channelId)
        assertEquals(5, nm.notificationChannels.size)
    }

    @Test
    fun `RB-NOTIFIER-02 with the app's notifications off nothing is posted and the reason is recorded REQ-12`() {
        shadowOf(nm).setNotificationsEnabled(false)
        assertEquals(PostOutcome.BLOCKED, notifier().showAlert(post("aaaaaaaa")))
        assertEquals(0, nm.activeNotifications.size)
        assertEquals(listOf("notifications_blocked"), diags)
    }

    @Test
    fun `RB-NOTIFIER-03 with the channel switched off nothing is posted and the reason is recorded REQ-12`() {
        nm.createNotificationChannel(NotificationChannel("nearby_buzz_v1", "x", NotificationManager.IMPORTANCE_NONE))
        assertEquals(PostOutcome.BLOCKED, notifier().showAlert(post("aaaaaaaa")))
        assertEquals(0, nm.activeNotifications.size)
        assertEquals(listOf("channel_blocked"), diags)
    }

    @Test
    fun `RB-NOTIFIER-04 with the channel silenced the alert is still posted and the reason is recorded REQ-12`() {
        nm.createNotificationChannel(NotificationChannel("nearby_buzz_v1", "x", NotificationManager.IMPORTANCE_LOW).apply { enableVibration(true) })
        assertEquals(PostOutcome.POSTED_SILENCED, notifier().showAlert(post("aaaaaaaa")))
        assertNotNull(active("alert-aaaaaaaa", 100))
        assertEquals(listOf("channel_silenced"), diags)
    }

    // ---- the picture ----

    @Test
    fun `RB-NOTIFIER-05 the text notification is posted first and the picture replaces it on the same tag and id without alerting again REQ-12`() {
        source = fake { PictureResult.Ready(bitmap()) }
        val nf = notifier()
        nf.showAlert(post("aaaaaaaa"))
        assertEquals("the fetch is queued, not run on the posting thread", 1, queued.size)
        assertFalse(isPicture(active("alert-aaaaaaaa", 100)!!))
        runPool()
        val n = active("alert-aaaaaaaa", 100)!!
        assertTrue(isPicture(n))
        assertTrue(n.flags and Notification.FLAG_ONLY_ALERT_ONCE != 0)
        assertEquals(listOf(1), fetchedWhile)
        assertEquals(1, nm.activeNotifications.size)
    }

    @Test
    fun `RB-NOTIFIER-06 when the fetch fails the text notification stands and a picture code is recorded REQ-12`() {
        source = fake { PictureResult.Failed("timeout") }
        notifier().showAlert(post("aaaaaaaa"))
        runPool()
        assertFalse(isPicture(active("alert-aaaaaaaa", 100)!!))
        assertEquals(listOf("picture_timeout"), diags)
    }

    @Test
    fun `RB-NOTIFIER-07 a fetch that throws leaves the text notification standing REQ-12`() {
        source = object : PictureSource<Bitmap> {
            override fun fetch(model: AlertModel): PictureResult<Bitmap> = throw IllegalStateException("boom")
        }
        notifier().showAlert(post("aaaaaaaa"))
        runPool()
        assertNotNull(active("alert-aaaaaaaa", 100))
        assertEquals(listOf("picture_error"), diags)
    }

    @Test
    fun `RB-NOTIFIER-08 several places, no photo and no picture source queue no fetch REQ-12`() {
        source = fake { error("must not be called") }
        val nf = notifier()
        nf.showAlert(post("aaaaaaaa", Texts.buildAlertModel(listOf(place("w1"), place("w2")), Units.MI, photo, true)))
        nf.showAlert(post("bbbbbbbb", single("w3", withPhoto = false)))
        assertEquals(0, queued.size)
        notifier(src = null).showAlert(post("cccccccc"))
        assertEquals(0, queued.size)
    }

    @Test
    fun `RB-NOTIFIER-09 a picture that arrives after the alert was cancelled is dropped REQ-12`() {
        source = fake { PictureResult.Ready(bitmap()) }
        val nf = notifier()
        nf.showAlert(post("aaaaaaaa"))
        nf.cancelAlert("aaaaaaaa")
        runPool()
        assertNull(active("alert-aaaaaaaa", 100))
        assertEquals(0, nm.activeNotifications.size)
    }

    @Test
    fun `RB-NOTIFIER-10 a picture that arrives after Mark visited replaced the alert does not bring the alert back REQ-12`() {
        source = fake { PictureResult.Ready(bitmap()) }
        val nf = notifier()
        nf.showAlert(post("aaaaaaaa"))
        nf.confirmVisited("aaaaaaaa", "Well w1")
        runPool()
        assertEquals("Marked visited", title(active("alert-aaaaaaaa", 100)!!))
    }

    @Test
    fun `RB-NOTIFIER-11 a picture that arrives after the system removed the notification is dropped REQ-12`() {
        source = fake { PictureResult.Ready(bitmap()) }
        val nf = notifier()
        nf.showAlert(post("aaaaaaaa"))
        nm.cancel("alert-aaaaaaaa", 100)
        runPool()
        assertEquals(0, nm.activeNotifications.size)
    }

    // ---- the group summary ----

    @Test
    fun `RB-NOTIFIER-12 the second alert brings a summary and a lone alert has none REQ-12`() {
        val nf = notifier()
        nf.showAlert(post("aaaaaaaa", single("w1")))
        assertNull(active("nearby-summary", 101))
        nf.showAlert(post("bbbbbbbb", single("w2")))
        val s = active("nearby-summary", 101)!!
        assertEquals("2 alerts near you", title(s))
        assertEquals(listOf("Well w1", "Well w2").toSet(), s.extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)!!.map { it.toString() }.toSet())
        assertTrue(s.flags and Notification.FLAG_GROUP_SUMMARY != 0)
    }

    @Test
    fun `RB-NOTIFIER-12b the alert just posted counts for the summary although the system's list of active notifications does not show it yet (found on the emulator, where the summary was missing about half the time) REQ-12`() {
        val first = "alert-a" to "First place"
        val second = "alert-b" to "Second place"
        // the system has not listed the new post yet: it is added
        assertEquals(listOf(first, second), alertLines(listOf(first), second))
        // the system lists it already: it is not counted twice
        assertEquals(listOf(first, second), alertLines(listOf(first, second), second))
        // no post to add (a cancel or a confirmation): the list stands
        assertEquals(listOf(first), alertLines(listOf(first), null))
        // a lone alert is one line, so no summary is wanted
        assertEquals(1, alertLines(emptyList(), first).size)
    }

    @Test
    fun `RB-NOTIFIER-13cancelling an alert until one is left takes the summary away REQ-12`() {
        val nf = notifier()
        nf.showAlert(post("aaaaaaaa", single("w1")))
        nf.showAlert(post("bbbbbbbb", single("w2")))
        nf.showAlert(post("cccccccc", single("w3")))
        assertEquals("3 alerts near you", title(active("nearby-summary", 101)!!))
        nf.cancelAlert("cccccccc")
        assertEquals("2 alerts near you", title(active("nearby-summary", 101)!!))
        nf.cancelAlert("bbbbbbbb")
        assertNull(active("nearby-summary", 101))
        assertNotNull(active("alert-aaaaaaaa", 100))
    }

    // ---- confirmation ----

    @Test
    fun `RB-NOTIFIER-14 Mark visited replaces the alert with the confirmation on the same tag and id REQ-12`() {
        val nf = notifier()
        nf.showAlert(post("aaaaaaaa"))
        nf.confirmVisited("aaaaaaaa", "Well w1")
        assertEquals(1, nm.activeNotifications.size)
        val n = active("alert-aaaaaaaa", 100)!!
        assertEquals("Marked visited", title(n))
        assertEquals("nearby_quiet_v1", n.channelId)
        assertEquals(5_000L, n.timeoutAfter)
    }

    @Test
    fun `RB-NOTIFIER-15 cancelling an alert that is not showing does nothing REQ-12`() {
        notifier().cancelAlert("nope0000")
        assertEquals(0, nm.activeNotifications.size)
    }

    // ---- the running notice, the resume prompt and the problems ----

    @Test
    fun `RB-NOTIFIER-16 the running notice is built for startForeground and updated in place under id 1 REQ-12`() {
        val nf = notifier()
        val first = nf.statusNotification("Finding your position…", 1_000, false)
        assertEquals("Exploring", title(first))
        nf.updateStatus("Watching 3 places within 1 mile", 1_000, false)
        val n = active(null, 1)!!
        assertEquals("Watching 3 places within 1 mile", n.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        nf.updateStatus("Location is off. Tap to turn it on", 1_000, true)
        assertEquals(1, nm.activeNotifications.size)
    }

    @Test
    fun `RB-NOTIFIER-17 the words of the running notice come from the factory for each situation REQ-12`() {
        assertEquals("Watching 3 places within 2 km", notifier().statusText(StatusSituation.Watching(3, Units.KM)))
    }

    @Test
    fun `RB-NOTIFIER-18 the resume prompt is posted under id 2 and cancelled when exploring starts REQ-12`() {
        val nf = notifier()
        assertTrue(nf.showResume(PauseWhy.RESTARTED))
        assertEquals("Exploring paused", title(active(null, 2)!!))
        nf.cancelResume()
        assertNull(active(null, 2))
    }

    @Test
    fun `RB-NOTIFIER-19 a problem notice is posted under id 3 and one problem replaces the last REQ-12`() {
        val nf = notifier()
        assertTrue(nf.showProblem(ProblemKind.DATA_MISSING))
        assertTrue(nf.showProblem(ProblemKind.STOPPED_AUTO))
        assertEquals(1, nm.activeNotifications.count { it.id == 3 })
        assertEquals("Exploring stopped", title(active(null, 3)!!))
        nf.cancelProblem()
        assertNull(active(null, 3))
    }

    @Test
    fun `RB-NOTIFIER-20 with notifications off the resume prompt and the problem notice report that they were not shown REQ-12`() {
        shadowOf(nm).setNotificationsEnabled(false)
        val nf = notifier()
        assertFalse(nf.showResume(PauseWhy.KILLED))
        assertFalse(nf.showProblem(ProblemKind.LOCATION_OFF))
        assertEquals(0, nm.activeNotifications.size)
    }

    @Test
    fun `RB-NOTIFIER-21 channel health is reported for each of the five channels REQ-12`() {
        val nf = notifier()
        assertTrue(nf.health().values.all { it == ChannelHealth.MISSING })
        nf.ensureChannels()
        assertEquals(ChannelKey.values().toSet(), nf.health().keys)
        assertTrue(nf.health().values.all { it == ChannelHealth.OK })
    }

    /** Every piece of text a notification carries, its public version's too. */
    private fun allText(n: Notification): String {
        val out = StringBuilder()
        for (key in n.extras.keySet()) {
            when (val v = n.extras.get(key)) {
                is CharSequence -> out.append(v).append('\n')
                is Array<*> -> v.filterIsInstance<CharSequence>().forEach { out.append(it).append('\n') }
            }
        }
        n.publicVersion?.let { out.append(allText(it)) }
        return out.toString()
    }

    @Test
    fun `RB-NOTIFIER-23 with names off the lock screen no notification the notifier posts names a place, not the alerts, the summary, the picture update or the confirmation REQ-12 REQ-14`() {
        source = fake { PictureResult.Ready(bitmap()) }
        val nf = Notifier(context, NotificationFactory(context, canResolve = { true }), Channels(context), source, pool, namesOnLockScreen = { false }) { diags.add(it) }
        fun off(id: String, model: AlertModel) = AlertPost(id, model, 9_000, BuzzStyle.VIBRATE, false)
        nf.showAlert(off("aaaaaaaa", single("w1")))
        nf.showAlert(off("bbbbbbbb", single("w2")))
        assertEquals("no picture is fetched for an alert that may not name its place", 0, queued.size)
        runPool()
        fun noNames() {
            for (sbn in nm.activeNotifications) {
                val text = allText(sbn.notification)
                assertFalse("${sbn.tag}: $text", text.contains("Well w") || text.contains("Holy wells"))
            }
        }
        assertNotNull(active("nearby-summary", 101))
        assertEquals(3, nm.activeNotifications.size)
        noNames()
        nf.confirmVisited("aaaaaaaa", "Well w1")
        assertEquals("Marked visited", title(active("alert-aaaaaaaa", 100)!!))
        noNames()
    }

    @Test
    fun `RB-NOTIFIER-22 cancelAll removes every notification of the plugin REQ-12`() {
        val nf = notifier()
        nf.showAlert(post("aaaaaaaa", single("w1")))
        nf.showAlert(post("bbbbbbbb", single("w2")))
        nf.updateStatus("x", 1, false)
        nf.showResume(PauseWhy.UPDATED)
        nf.cancelAll()
        assertEquals(0, nm.activeNotifications.size)
    }
}
