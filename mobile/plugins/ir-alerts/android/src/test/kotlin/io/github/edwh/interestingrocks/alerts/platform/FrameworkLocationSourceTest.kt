package io.github.edwh.interestingrocks.alerts.platform

import android.content.Context
import android.location.Location
import android.location.LocationManager
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import io.github.edwh.interestingrocks.alerts.engine.Fix
import io.github.edwh.interestingrocks.alerts.engine.Priority
import io.github.edwh.interestingrocks.alerts.engine.RequestPlan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** The framework source, used when Google Play services are absent (alerts.md 8.3): providers by plan, and what a position becomes. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FrameworkLocationSourceTest {
    private lateinit var context: Context
    private lateinit var lm: LocationManager
    private val fixes = ArrayList<Fix>()
    private val availability = ArrayList<Boolean>()
    private val clock = object : PlatformClock {
        override fun wallMs() = 1_800_000_000_000L
        override fun elapsedMs() = 0L
        override fun utcOffsetMin(wallMs: Long) = 60
    }
    private val high = RequestPlan(Priority.HIGH, 10000, 15, 20000, 1)
    private val balanced = RequestPlan(Priority.BALANCED, 60000, 50, 120000, 3)

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        fixes.clear()
        availability.clear()
    }

    private fun source() = FrameworkLocationSource(context, Looper.getMainLooper(), clock)

    private fun withProviders(gps: Boolean, network: Boolean) {
        if (gps) shadowOf(lm).setProviderEnabled(LocationManager.GPS_PROVIDER, true) else shadowOf(lm).removeProvider(LocationManager.GPS_PROVIDER)
        if (network) shadowOf(lm).setProviderEnabled(LocationManager.NETWORK_PROVIDER, true) else shadowOf(lm).removeProvider(LocationManager.NETWORK_PROVIDER)
    }

    /** Callbacks reach the listeners through the looper they were registered with. */
    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    private fun listeners(provider: String) = shadowOf(lm).getLocationUpdateListeners(provider).size

    @Test
    fun `RB-FWK-01 a high plan listens to GPS and network REQ-12`() {
        withProviders(gps = true, network = true)
        source().start(high, { fixes.add(it) }, { availability.add(it) })
        assertEquals(1, listeners("gps"))
        assertEquals(1, listeners("network"))
    }

    @Test
    fun `RB-FWK-02 a balanced plan listens to the network only, and to GPS when there is no network REQ-12`() {
        withProviders(gps = true, network = true)
        source().start(balanced, { fixes.add(it) }, { availability.add(it) })
        assertEquals(0, listeners("gps"))
        assertEquals(1, listeners("network"))
    }

    @Test
    fun `RB-FWK-03 with no network provider a balanced plan falls back to GPS REQ-12`() {
        withProviders(gps = true, network = false)
        source().start(balanced, { fixes.add(it) }, { availability.add(it) })
        assertEquals(1, listeners("gps"))
    }

    @Test
    fun `RB-FWK-04 the request carries the plan's interval and distance REQ-12`() {
        withProviders(gps = true, network = false)
        source().start(high, { fixes.add(it) }, { availability.add(it) })
        val r = shadowOf(lm).getLocationRequests("gps").single()
        assertEquals(10000L, r.intervalMillis)
        assertEquals(15f, r.minUpdateDistanceMeters, 0f)
    }

    @Test
    fun `RB-FWK-05 a plan change that names other providers removes and re-adds the listeners REQ-12`() {
        withProviders(gps = true, network = true)
        val s = source()
        s.start(high, { fixes.add(it) }, { availability.add(it) })
        s.update(balanced)
        assertEquals(0, listeners("gps"))
        assertEquals(1, listeners("network"))
        assertEquals(60000L, shadowOf(lm).getLocationRequests("network").single().intervalMillis)
    }

    @Test
    fun `RB-FWK-06 a plan that asks the same of the system leaves the listeners alone REQ-12`() {
        withProviders(gps = true, network = true)
        val s = source()
        s.start(high, { fixes.add(it) }, { availability.add(it) })
        val before = shadowOf(lm).getLocationUpdateListeners("gps").single()
        s.update(high.copy(level = 2))
        assertTrue(before === shadowOf(lm).getLocationUpdateListeners("gps").single())
    }

    @Test
    fun `RB-FWK-07 a position becomes a fix with its accuracy, speed and the platform clocks REQ-12`() {
        withProviders(gps = true, network = false)
        source().start(high, { fixes.add(it) }, { availability.add(it) })
        val l = Location("gps").apply {
            latitude = 51.5
            longitude = -1.25
            accuracy = 12f
            speed = 1.5f
            elapsedRealtimeNanos = 9_000_000_000L
            time = 5
        }
        shadowOf(lm).simulateLocation(l)
        idle()
        val f = fixes.single()
        assertEquals(51.5, f.lat, 0.0)
        assertEquals(-1.25, f.lon, 0.0)
        assertEquals(12.0, f.accuracyM!!, 0.0)
        assertEquals(1.5, f.speedMps!!, 0.0)
        assertEquals(9000L, f.elapsedMs)
        assertEquals(1_800_000_000_000L, f.wallMs)
        assertEquals(60, f.utcOffsetMin)
    }

    @Test
    fun `RB-FWK-08 a position with no accuracy or speed gives unknown ones REQ-12`() {
        withProviders(gps = true, network = false)
        source().start(high, { fixes.add(it) }, { availability.add(it) })
        shadowOf(lm).simulateLocation(Location("gps").apply { latitude = 51.5; longitude = -1.0; elapsedRealtimeNanos = 1_000_000L })
        idle()
        assertNull(fixes.single().accuracyM)
        assertNull(fixes.single().speedMps)
    }

    @Test
    fun `RB-FWK-09 stop removes every listener and later positions are not delivered REQ-12`() {
        withProviders(gps = true, network = true)
        val s = source()
        s.start(high, { fixes.add(it) }, { availability.add(it) })
        s.stop()
        s.stop()
        assertEquals(0, listeners("gps"))
        assertEquals(0, listeners("network"))
        shadowOf(lm).simulateLocation(Location("gps").apply { latitude = 51.5; longitude = -1.0; elapsedRealtimeNanos = 1L })
        idle()
        assertTrue(fixes.isEmpty())
    }

    @Test
    fun `RB-FWK-10 a phone with no provider at all is reported as not available REQ-12`() {
        withProviders(gps = false, network = false)
        source().start(high, { fixes.add(it) }, { availability.add(it) })
        assertEquals(listOf(false), availability)
    }

    @Test
    fun `RB-FWK-11 a provider switched on is reported as available REQ-12`() {
        withProviders(gps = true, network = false)
        shadowOf(lm).setProviderEnabled("gps", false)
        source().start(high, { fixes.add(it) }, { availability.add(it) })
        shadowOf(lm).setProviderEnabled("gps", true)
        idle()
        assertTrue(availability.last())
    }
}
