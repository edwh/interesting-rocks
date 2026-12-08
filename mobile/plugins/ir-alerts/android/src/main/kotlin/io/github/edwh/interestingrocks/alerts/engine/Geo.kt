package io.github.edwh.interestingrocks.alerts.engine

import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Plain Kotlin with no android imports, so every test runs on the JVM in seconds.
 * Mirrors core/src/geo.ts: the same radius and the same sample values in the tests.
 */
object Geo {
    const val EARTH_RADIUS_M = 6371008.8

    /** Great-circle distance in metres between two latitude/longitude points in degrees (haversine). */
    fun distanceMetres(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val rad = Math.PI / 180
        val h = sin((lat2 - lat1) * rad / 2).pow(2) +
            cos(lat1 * rad) * cos(lat2 * rad) * sin((lon2 - lon1) * rad / 2).pow(2)
        return 2 * EARTH_RADIUS_M * asin(sqrt(h))
    }
}
