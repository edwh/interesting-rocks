package io.github.edwh.interestingrocks.alerts.platform

import android.Manifest
import android.app.Application
import android.content.Context
import android.location.Location
import android.location.LocationManager
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** The plugin's `lastFixMock` (api.md 8.0.2 step 2): Android's own mock flag on the newest fix the phone has, never a request. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MockFlagTest {
    private fun fix(provider: String, nanos: Long, mock: Boolean): Location = Location(provider).apply {
        latitude = 54.9141
        longitude = -1.5895
        accuracy = 8f
        elapsedRealtimeNanos = nanos
        isMock = mock
    }

    @Test
    fun `JV-MOCK-01 a fix Android flags as mock reads mock, a real one does not, and no fix is unknown REQ-08 REQ-14`() {
        assertEquals(true, MockFlag.of(fix("gps", 1, true), 34))
        assertEquals(false, MockFlag.of(fix("gps", 1, false), 34))
        assertNull(MockFlag.of(null, 34))
    }

    @Test
    fun `JV-MOCK-02 the newest fix of the phone decides, by the clock that counts sleep REQ-08`() {
        val old = fix("network", 1_000, false)
        val new = fix("gps", 2_000, true)
        assertEquals(new, MockFlag.newer(old, new))
        assertEquals(new, MockFlag.newer(new, old))
        assertEquals(old, MockFlag.newer(old, null))
        assertNull(MockFlag.newer(null, null))
    }

    @Test
    fun `JV-MOCK-03 without Play services the newest fix of the framework is read, and without a location permission the answer is unknown REQ-08 REQ-14`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        shadowOf(lm).setLastKnownLocation(LocationManager.GPS_PROVIDER, fix("gps", 5_000, true))
        shadowOf(lm).setLastKnownLocation(LocationManager.NETWORK_PROVIDER, fix("network", 1_000, false))
        var answer: Boolean? = false
        MockFlag.latest(context, playServices = false) { answer = it }
        assertNull("no permission: unknown", answer)
        shadowOf(context as Application).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION)
        MockFlag.latest(context, playServices = false) { answer = it }
        assertEquals(true, answer)
    }
}
