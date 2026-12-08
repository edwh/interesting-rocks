package io.github.edwh.interestingrocks.alerts.engine

import org.junit.Assert.assertEquals
import org.junit.Test

/** Same sample values as core/test/geo.test.ts. */
class GeoTest {
    @Test
    fun zeroDistance() = assertEquals(0.0, Geo.distanceMetres(51.0, -1.0, 51.0, -1.0), 0.001)

    @Test
    fun londonToParisIsAbout343Point5Km() {
        val d = Geo.distanceMetres(51.5074, -0.1278, 48.8566, 2.3522)
        assertEquals(343_500.0, d, 2_000.0)
    }

    @Test
    fun isSymmetric() {
        val a = Geo.distanceMetres(51.5074, -0.1278, 48.8566, 2.3522)
        val b = Geo.distanceMetres(48.8566, 2.3522, 51.5074, -0.1278)
        assertEquals(a, b, 1e-6)
    }
}
