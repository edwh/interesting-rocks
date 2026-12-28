package io.github.edwh.interestingrocks.alerts.platform

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The compass sums of Which way? (D-ARCH-07): the way the person faces from SensorManager's rotation matrix. */
class CompassMathTest {
    private data class V(val x: Double, val y: Double, val z: Double) {
        operator fun times(k: Double) = V(x * k, y * k, z * k)
        operator fun plus(o: V) = V(x + o.x, y + o.y, z + o.z)
        operator fun unaryMinus() = V(-x, -y, -z)
        fun cross(o: V) = V(y * o.z - z * o.y, z * o.x - x * o.z, x * o.y - y * o.x)
    }

    /** A level direction at [deg] clockwise from north, in world axes (east, north, up). */
    private fun level(deg: Double) = Math.toRadians(deg).let { V(sin(it), cos(it), 0.0) }
    private val up = V(0.0, 0.0, 1.0)

    /** The rotation matrix, row by row, for where the phone's x, y and z axes point (its columns). */
    private fun matrix(x: V, y: V, z: V) = floatArrayOf(
        x.x.toFloat(), y.x.toFloat(), z.x.toFloat(),
        x.y.toFloat(), y.y.toFloat(), z.y.toFloat(),
        x.z.toFloat(), y.z.toFloat(), z.z.toFloat(),
    )

    /** Lying flat, screen up, its top edge towards [deg]. */
    private fun flat(deg: Double): FloatArray {
        val y = level(deg)
        return matrix(y.cross(up), y, up)
    }

    /** Held upright in front of the face, the back towards [deg], tipped back by [tiltDeg] from vertical. */
    private fun upright(deg: Double, tiltDeg: Double = 0.0): FloatArray {
        val t = Math.toRadians(tiltDeg)
        val back = level(deg) * cos(t) + -up * sin(t)
        val z = -back
        val y = up * cos(t) + level(deg) * sin(t)
        return matrix(y.cross(z), y, z)
    }

    private fun near(want: Double, got: Double?) {
        assertTrue("no heading, wanted $want", got != null)
        val d = abs((((got!! - want) % 360) + 540) % 360 - 180)
        assertTrue("wanted $want, got $got", d < 0.01)
    }

    private val points = listOf(0.0, 45.0, 90.0, 135.0, 180.0, 225.0, 270.0, 315.0)

    @Test
    fun `JV-COMPASS-01 lying flat the heading is where the top edge points, at each point of the compass REQ-06`() {
        for (d in points) near(d, CompassMath.heading(flat(d), 0))
    }

    @Test
    fun `JV-COMPASS-02 held upright the heading is where the back points, upright or tipped back, at each point REQ-06`() {
        for (d in points) {
            near(d, CompassMath.heading(upright(d), 0))
            near(d, CompassMath.heading(upright(d, 45.0), 0))
            near(d, CompassMath.heading(upright(d, 80.0), 0))
        }
    }

    @Test
    fun `JV-COMPASS-03 on its side the heading is where the top of the screen points, for each quarter turn REQ-06`() {
        for (d in points) {
            // A quarter turn anticlockwise (rotation 1): the phone's top edge points a quarter to the left of the screen's up.
            near(d, CompassMath.heading(flat(d - 90.0), 1))
            near(d, CompassMath.heading(flat(d + 180.0), 2))
            near(d, CompassMath.heading(flat(d + 90.0), 3))
            // Held upright on its side (right edge up, rotation 1) the back still points the way the person faces.
            val z = -level(d)
            near(d, CompassMath.heading(matrix(up, z.cross(up), z), 1))
        }
    }

    @Test
    fun `JV-COMPASS-04 tipped forward until the top edge and the back cancel out there is no heading, rather than a wrong one REQ-06`() {
        // Tipped 45 degrees forward, screen facing the ground: the top edge leans one way and the back the other.
        assertNull(CompassMath.heading(upright(90.0, -45.0), 0))
        near(90.0, CompassMath.heading(upright(90.0, -30.0), 0))
    }

    @Test
    fun `JV-COMPASS-05 the phone's own estimate decides how good a heading is, else the sensor's status, and the worst is low so that the arrow still turns REQ-06`() {
        assertEquals("high", CompassMath.accuracy(3))
        assertEquals("medium", CompassMath.accuracy(2))
        for (status in listOf(1, 0, -1)) assertEquals("low", CompassMath.accuracy(status))
        // a phone whose rotation vector always says "unreliable" and yet gives an estimate of 5 degrees
        assertEquals("high", CompassMath.accuracy(0, 0.0873f))
        assertEquals("medium", CompassMath.accuracy(3, 0.6f))
        assertEquals("low", CompassMath.accuracy(3, 3.1f))
        assertEquals("medium", CompassMath.accuracy(2, -1f))
    }
}
