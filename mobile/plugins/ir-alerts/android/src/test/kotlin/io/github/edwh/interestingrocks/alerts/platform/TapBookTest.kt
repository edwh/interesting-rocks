package io.github.edwh.interestingrocks.alerts.platform

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import io.github.edwh.interestingrocks.alerts.engine.AlertPlace
import io.github.edwh.interestingrocks.alerts.engine.BuzzStyle
import io.github.edwh.interestingrocks.alerts.engine.Texts
import io.github.edwh.interestingrocks.alerts.engine.Units
import org.junit.After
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

/** What a tap on a notification leaves behind, for a page that may not be running (alerts.md 7.5). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TapBookTest {
    private lateinit var context: Context
    private lateinit var store: AlertStore
    private lateinit var taps: TapBook

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        context.deleteDatabase(AlertStore.DB_NAME)
        store = AlertStore(context)
        taps = TapBook(store)
    }

    @After
    fun tearDown() {
        store.close()
    }

    private fun place(id: String) = AlertPlace(id, "Well $id", "wells", "Holy wells", null, 80, 90, 5_000_000, -100_000, false, false)

    private fun record(alertId: String, vararg ids: String, createdMs: Long = 1_000) {
        val model = Texts.buildAlertModel(ids.map { place(it) }, Units.MI, null, true)
        store.recordAlert(alertId, model, createdMs)
    }

    private fun tap(id: String, navigate: Boolean = false, flags: Int = 0): Intent =
        Intent(Intent.ACTION_VIEW, Uri.parse(Intents.tapUri(id))).putExtra(Intents.EXTRA_TAP_ID, id).putExtra(Intents.EXTRA_NAVIGATE, navigate).addFlags(flags)

    @Test
    fun `RB-TAP-01 a tap on a single place alert gives a place tap and is kept until the page takes it REQ-12`() {
        record("aaaaaaaa", "w1")
        val info = taps.accept(tap("aaaaaaaa"), 2_000)!!
        assertEquals(TapInfo("aaaaaaaa", TapKind.PLACE, listOf("w1"), false, null), info)
        assertEquals(listOf("aaaaaaaa"), store.takeTaps().map { it.alertId })
    }

    @Test
    fun `RB-TAP-02 a tap on a several places alert gives a places tap with every place REQ-12`() {
        record("bbbbbbbb", "w1", "w2", "w3")
        val info = taps.accept(tap("bbbbbbbb"), 2_000)!!
        assertEquals(TapKind.PLACES, info.kind)
        assertEquals(listOf("w1", "w2", "w3"), info.placeIds)
    }

    @Test
    fun `RB-TAP-03 the navigate extra is carried to the page, also on a cold start REQ-12`() {
        record("aaaaaaaa", "w1")
        assertTrue(taps.accept(tap("aaaaaaaa", navigate = true), 2_000)!!.navigate)
        assertTrue(TapBook(store).pending().single().navigate)
    }

    @Test
    fun `RB-TAP-04 an intent replayed from the recent apps list is ignored REQ-12`() {
        record("aaaaaaaa", "w1")
        assertNull(taps.accept(tap("aaaaaaaa", flags = Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY), 2_000))
        assertEquals(0, store.takeTaps().size)
    }

    @Test
    fun `RB-TAP-05 no intent, no tap id, an unknown alert and an alert older than 7 days are ignored REQ-12`() {
        record("aaaaaaaa", "w1", createdMs = 1_000)
        assertNull(taps.accept(null, 2_000))
        assertNull(taps.accept(Intent(Intent.ACTION_VIEW), 2_000))
        assertNull(taps.accept(tap("ffffffff"), 2_000))
        assertNull(taps.accept(tap("aaaaaaaa"), 1_000 + AlertStore.ALERT_EXPIRY_MS + 1))
        assertEquals(0, store.takeTaps().size)
    }

    @Test
    fun `RB-TAP-06 once the page has taken a tap, the same intent again does nothing REQ-12`() {
        record("aaaaaaaa", "w1")
        taps.accept(tap("aaaaaaaa"), 2_000)
        assertTrue(taps.ack("aaaaaaaa"))
        assertNull(taps.accept(tap("aaaaaaaa"), 3_000))
        assertEquals(0, taps.pending().size)
        assertFalse(taps.ack("aaaaaaaa"))
    }

    @Test
    fun `RB-TAP-07 a tap on the running notice is a status tap with no row REQ-12`() {
        val info = taps.accept(tap("status"), 2_000)!!
        assertEquals(TapInfo("status", TapKind.STATUS, emptyList(), false, null), info)
        assertEquals(0, store.takeTaps().size)
    }

    @Test
    fun `RB-TAP-08 a tap on a problem notice carries its code, and a code of no problem is ignored REQ-12`() {
        val info = taps.accept(tap("problem-data_missing"), 2_000)!!
        assertEquals(TapInfo("problem-data_missing", TapKind.PROBLEM, emptyList(), false, "data_missing"), info)
        assertEquals("channel_blocked", taps.accept(tap("problem-channel_blocked"), 2_000)!!.problem)
        assertNull(taps.accept(tap("problem-bogus"), 2_000))
        assertNull(taps.accept(tap("problem-"), 2_000))
    }

    @Test
    fun `RB-TAP-09 pending lists the tapped alerts oldest first and keeps them until each is taken REQ-12`() {
        record("aaaaaaaa", "w1")
        record("bbbbbbbb", "w2", "w3")
        taps.accept(tap("bbbbbbbb"), 2_000)
        taps.accept(tap("aaaaaaaa"), 3_000)
        val cold = TapBook(store)
        assertEquals(listOf("bbbbbbbb", "aaaaaaaa"), cold.pending().map { it.tapId })
        assertEquals(listOf(TapKind.PLACES, TapKind.PLACE), cold.pending().map { it.kind })
        assertTrue(cold.ack("bbbbbbbb"))
        assertEquals(listOf("aaaaaaaa"), cold.pending().map { it.tapId })
    }

    @Test
    fun `RB-TAP-10 status and problem taps made before the page asked are handed over once REQ-12`() {
        taps.accept(tap("status"), 2_000)
        taps.accept(tap("problem-location_off"), 2_001)
        assertEquals(listOf("status", "problem-location_off"), taps.pending().map { it.tapId })
        assertEquals(0, taps.pending().size)
    }

    @Test
    fun `RB-TAP-11 the tap intent the factory builds is understood by the tap book REQ-12`() {
        record("cafe0123", "w1")
        val factory = NotificationFactory(context, canResolve = { true })
        val model = Texts.buildAlertModel(listOf(place("w1")), Units.MI, null, true)
        val n = factory.alert(AlertPost("cafe0123", model, 5_000, BuzzStyle.VIBRATE, true)).build()
        val intent = shadowOf(n.contentIntent).savedIntent
        val info = taps.accept(intent, 2_000)
        assertNotNull(info)
        assertEquals(TapKind.PLACE, info!!.kind)
        val nav = NotificationFactory(context, canResolve = { false }).alert(AlertPost("cafe0123", model, 5_000, BuzzStyle.VIBRATE, true)).build()
        val navIntent = shadowOf(nav.actions.first { it.title.toString() == "Directions" }.actionIntent).savedIntent
        assertTrue(taps.accept(navIntent, 3_000)!!.navigate)
    }
}
