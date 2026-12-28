package io.github.edwh.interestingrocks.alerts.platform

import kotlin.math.atan2
import kotlin.math.hypot

/**
 * The compass sums for Which way? (architecture.md D-ARCH-07), with no Android class in them so they run on the JVM.
 *
 * [rotation] is SensorManager's 3 x 3 rotation matrix, row by row: it turns the phone's axes (x to the right edge, y to
 * the top edge, z out of the screen) into the world's (x east, y north, z up), so column j is where the phone's axis j
 * points. The way the person faces is the sum of the level parts of the screen's top edge and of the phone's back:
 * lying flat only the top edge is level, held upright only the back is, and in between both point the same way.
 */
object CompassMath {
    /** Below this length of the level sum (out of 2) the phone is pointing straight up or down: no heading. */
    private const val MIN_LEVEL = 0.05

    /**
     * Degrees clockwise from magnetic north, 0 up to 360, for the screen's up as it is drawn: [displayRotation] is
     * Display.getRotation() (0 to 3, a quarter turn each). Null when the phone points straight up or down.
     */
    fun heading(rotation: FloatArray, displayRotation: Int): Double? {
        require(rotation.size >= 9)
        // The screen's up, in the phone's own axes. A phone turned a quarter anticlockwise (rotation 1) has its right edge up.
        val (ux, uy) = when (((displayRotation % 4) + 4) % 4) {
            1 -> 1.0 to 0.0
            2 -> 0.0 to -1.0
            3 -> -1.0 to 0.0
            else -> 0.0 to 1.0
        }
        val r = rotation
        val upEast = r[0] * ux + r[1] * uy
        val upNorth = r[3] * ux + r[4] * uy
        // The back is minus z.
        val east = upEast - r[2]
        val north = upNorth - r[5]
        if (hypot(east, north) < MIN_LEVEL) return null
        val deg = Math.toDegrees(atan2(east, north))
        return ((deg % 360.0) + 360.0) % 360.0
    }

    /** SensorManager's accuracy (SENSOR_STATUS_*: -1 no contact, 0 unreliable, 1 low, 2 medium, 3 high) as the page's words. */
    fun accuracy(status: Int): String = when (status) {
        3 -> "high"
        2 -> "medium"
        1 -> "low"
        else -> "unreliable"
    }
}
