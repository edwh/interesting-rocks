package io.github.edwh.interestingrocks.alerts.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The geometry of alerts.md 4.2. The expected numbers are those worked out apart from the code for the TypeScript
 * tests (R = 6371008.8, equirectangular with the mean latitude), so both languages are held to the same values.
 */
class GeoTest {
    private class Golden(val name: String, val a: DoubleArray, val b: DoubleArray, val d: Double, val bearing: Double)

    private val goldens = listOf(
        Golden("one milli-degree north", doubleArrayOf(51.0, -1.0), doubleArrayOf(51.001, -1.0), 111.1951, 0.0),
        Golden("one milli-degree east at 51 N", doubleArrayOf(51.0, -1.0), doubleArrayOf(51.0, -0.999), 69.9773, 90.0),
        Golden("Cornwall edge (49.8 N)", doubleArrayOf(49.8, -5.0), doubleArrayOf(49.8009, -4.9988), 132.0329, 40.7154),
        Golden("Shetland edge (61 N)", doubleArrayOf(61.0, -5.0), doubleArrayOf(61.0006, -4.9985), 104.8323, 50.4748),
        Golden("across the Greenwich meridian (-5e-05)", doubleArrayOf(51.5, -0.00005), doubleArrayOf(51.5003, 0.00012), 35.3732, 19.4307),
        Golden("south-south-west", doubleArrayOf(51.5, 0.0), doubleArrayOf(51.4991, -0.0004), 103.8353, 195.4655),
        Golden("south-west at 55 N", doubleArrayOf(55.0, -3.0), doubleArrayOf(54.9985, -3.002), 209.9794, 217.4081),
    )

    @Test
    fun `JV-GEO-01 distance and bearing agree with the worked numbers at seven places REQ-12`() {
        for (g in goldens) {
            assertEquals(g.name, g.d, Geo.distM(g.a[0], g.a[1], g.b[0], g.b[1]), 0.0005)
            assertEquals(g.name, g.bearing, Geo.bearingDeg(g.a[0], g.a[1], g.b[0], g.b[1]), 0.0005)
        }
    }

    @Test
    fun `JV-GEO-02 distance is the same both ways round and zero for the same point REQ-12`() {
        assertEquals(Geo.distM(51.0, -1.0, 51.002, -1.003), Geo.distM(51.002, -1.003, 51.0, -1.0), 1e-9)
        assertEquals(0.0, Geo.distM(51.0, -1.0, 51.0, -1.0), 0.0)
    }

    @Test
    fun `JV-GEO-03 bearing is always in 0 to under 360 REQ-12`() {
        for (c in listOf(doubleArrayOf(51.0, -1.0, 51.0, -1.001), doubleArrayOf(51.0, -1.0, 50.999, -1.0), doubleArrayOf(51.0, -1.0, 51.001, -1.0000001))) {
            val x = Geo.bearingDeg(c[0], c[1], c[2], c[3])
            assertTrue("bearing $x", x >= 0.0 && x < 360.0)
        }
        assertEquals(270.0, Geo.bearingDeg(51.0, -1.0, 51.0, -1.001), 1e-6)
    }

    @Test
    fun `JV-GEO-04 the eight compass words and their boundaries a boundary belongs to the clockwise neighbour REQ-12`() {
        val words = listOf(
            0.0 to "north", 22.4 to "north", 22.5 to "north-east", 45.0 to "north-east", 67.5 to "east", 90.0 to "east",
            112.5 to "south-east", 157.4 to "south-east", 157.5 to "south", 180.0 to "south", 202.5 to "south-west",
            247.5 to "west", 270.0 to "west", 292.5 to "north-west", 315.0 to "north-west", 337.4 to "north-west",
            337.5 to "north", 359.9 to "north",
        )
        for ((deg, word) in words) assertEquals(deg.toString(), word, Geo.compassWord(deg))
    }

    @Test
    fun `JV-GEO-05 rounding is half away from zero for positions and half up for distances REQ-12`() {
        assertEquals(3L, Geo.roundHalfAway(2.5))
        assertEquals(-3L, Geo.roundHalfAway(-2.5))
        assertEquals(1L, Geo.roundHalfAway(0.5))
        assertEquals(-1L, Geo.roundHalfAway(-0.5))
        assertEquals(0L, Geo.roundHalfAway(-0.4))
        assertEquals(2L, Geo.roundHalfAway(2.4))
        assertEquals(3L, Geo.roundHalfUp(2.5))
        assertEquals(-2L, Geo.roundHalfUp(-2.5))
        assertEquals(0L, Geo.roundHalfUp(0.49))
    }

    @Test
    fun `JV-GEO-06 a position becomes lat5 and lon5 by rounding degrees times 1e5 REQ-12`() {
        assertEquals(5120000, Geo.toLat5(51.2))
        assertEquals(-180000, Geo.toLat5(-1.8))
        assertEquals(5112346, Geo.toLat5(51.123456))
        assertEquals(-5, Geo.toLat5(-0.00005))
        assertEquals(0, Geo.toLat5(0.0))
    }

    @Test
    fun `JV-GEO-07 the box for a radius at the edges of the data range REQ-12`() {
        assertEquals(Box(5100000 - 315, 5100000 + 315, -100000 - 501, -100000 + 501), Geo.boxFor(51.0, -1.0, 350.0))
        assertEquals(Box(4980000 - 315, 4980000 + 315, -500000 - 488, -500000 + 488), Geo.boxFor(49.8, -5.0, 350.0))
        assertEquals(Box(6100000 - 315, 6100000 + 315, -500000 - 650, -500000 + 650), Geo.boxFor(61.0, -5.0, 350.0))
        assertEquals(Box(5100000 - 2698, 5100000 + 2698, -100000 - 4288, -100000 + 4288), Geo.boxFor(51.0, -1.0, 3000.0))
    }

    @Test
    fun `JV-GEO-08 the great circle distance of the points reader is kept for the callers that want it REQ-12`() {
        assertEquals(0.0, Geo.distanceMetres(51.0, -1.0, 51.0, -1.0), 0.001)
        assertEquals(343_500.0, Geo.distanceMetres(51.5074, -0.1278, 48.8566, 2.3522), 2_000.0)
        assertEquals(Geo.distanceMetres(51.5074, -0.1278, 48.8566, 2.3522), Geo.distanceMetres(48.8566, 2.3522, 51.5074, -0.1278), 1e-6)
    }
}
