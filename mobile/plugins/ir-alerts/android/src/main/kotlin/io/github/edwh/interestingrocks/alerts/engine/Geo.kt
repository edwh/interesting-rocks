package io.github.edwh.interestingrocks.alerts.engine

import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.floor

/**
 * The geometry of alerts.md 4.2, identical in both languages (core/src/alerts/geo.ts). Plain Kotlin with no android
 * imports, so every test runs on the JVM in seconds. `StrictMath` is used for `sin`, `cos`, `atan2` and `sqrt`, as the
 * design says: it is fdlibm, as the JavaScript engines' `Math` is.
 *
 * Distance here is the equirectangular one (good to under 5 km, cheap), which is what decides whether a place is
 * near. The points reader's own distance ([PointsFile.distanceM5]) is the great-circle one.
 */
object Geo {
    /** Mean earth radius in metres, the value of core/src/geo. */
    const val R = 6371008.8
    const val EARTH_RADIUS_M = R
    const val RAD = PI / 180

    /** Rounds half away from zero (used for positions). */
    fun roundHalfAway(x: Double): Long = if (x < 0) -floor(-x + 0.5).toLong() else floor(x + 0.5).toLong()

    /** Rounds half up, toward positive infinity (used for distances and intervals, which are never negative). */
    fun roundHalfUp(x: Double): Long = floor(x + 0.5).toLong()

    /** Degrees to integers of 1e-5 degree. */
    fun toLat5(deg: Double): Int = roundHalfAway(deg * 1e5).toInt()

    /** Distance in metres between two positions given in degrees. */
    fun distM(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val dLat = (lat2 - lat1) * RAD
        val dLon = (lon2 - lon1) * RAD * StrictMath.cos(((lat1 + lat2) / 2) * RAD)
        return R * StrictMath.sqrt(dLat * dLat + dLon * dLon)
    }

    /** Bearing from the first position to the second, degrees clockwise from north in [0, 360). */
    fun bearingDeg(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val dLat = (lat2 - lat1) * RAD
        val dLon = (lon2 - lon1) * RAD * StrictMath.cos(((lat1 + lat2) / 2) * RAD)
        val deg = (StrictMath.atan2(dLon, dLat) / RAD) % 360
        val wrapped = if (deg < 0) deg + 360 else deg
        return if (wrapped >= 360) 0.0 else wrapped
    }

    private val COMPASS = arrayOf("north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west")

    /** The word for a bearing: each point owns 45 degrees centred on it, and a boundary goes to the clockwise one. */
    fun compassWord(bearing: Double): String {
        val idx = floor(((((bearing + 22.5) % 360) + 360) % 360) / 45).toInt()
        return COMPASS[idx]
    }

    /** The box in lat5 and lon5 for a radius in metres around a position in degrees (alerts.md 4.2). */
    fun boxFor(lat: Double, lon: Double, radiusM: Double): Box {
        val dLat5 = ceil(radiusM / 1.11195).toInt()
        val dLon5 = ceil(radiusM / (1.11195 * StrictMath.cos(lat * RAD))).toInt()
        val lat5 = toLat5(lat)
        val lon5 = toLat5(lon)
        return Box(lat5 - dLat5, lat5 + dLat5, lon5 - dLon5, lon5 + dLon5)
    }

    /** Great-circle distance in metres between two latitude/longitude points in degrees (haversine). */
    fun distanceMetres(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val s1 = StrictMath.sin((lat2 - lat1) * RAD / 2)
        val s2 = StrictMath.sin((lon2 - lon1) * RAD / 2)
        val h = s1 * s1 + StrictMath.cos(lat1 * RAD) * StrictMath.cos(lat2 * RAD) * s2 * s2
        return 2 * R * StrictMath.asin(StrictMath.sqrt(h))
    }
}
