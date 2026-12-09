package io.github.edwh.interestingrocks.alerts.platform

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.google.android.gms.location.LocationServices

/**
 * Whether the phone's latest position came from a mock-location app (api.md 8.0.2 step 2 and 8.0.4: such a position never
 * makes a report's presence or its fix). Android flags it itself on each `Location`; this only reads the newest one the
 * system already has and never asks for a position. The page asks through `lastFixMock` when it builds a report.
 */
object MockFlag {
    /** Android's own flag on a fix: `isMock` from API 31, `isFromMockProvider` before; null with no fix. */
    @SuppressLint("NewApi")
    @Suppress("DEPRECATION")
    fun of(loc: Location?, sdk: Int): Boolean? = when {
        loc == null -> null
        sdk >= Build.VERSION_CODES.S -> loc.isMock
        else -> loc.isFromMockProvider
    }

    /** The newer of two fixes by the clock that counts sleep; either may be missing. */
    fun newer(a: Location?, b: Location?): Location? = when {
        a == null -> b
        b == null -> a
        else -> if (b.elapsedRealtimeNanos > a.elapsedRealtimeNanos) b else a
    }

    /**
     * The flag of the newest fix the phone has (Play services' fused provider, else the framework's providers), given to
     * `answer` once; null without a location permission or a fix.
     */
    @SuppressLint("MissingPermission")
    fun latest(context: Context, playServices: Boolean, answer: (Boolean?) -> Unit) {
        val granted = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            .any { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED }
        if (!granted) return answer(null)
        val framework = { framework(context) }
        if (!playServices) return answer(of(framework(), Build.VERSION.SDK_INT))
        try {
            LocationServices.getFusedLocationProviderClient(context).lastLocation
                .addOnSuccessListener { loc -> answer(of(loc ?: framework(), Build.VERSION.SDK_INT)) }
                .addOnFailureListener { answer(of(framework(), Build.VERSION.SDK_INT)) }
        } catch (e: RuntimeException) {
            answer(of(framework(), Build.VERSION.SDK_INT))
        }
    }

    @SuppressLint("MissingPermission")
    private fun framework(context: Context): Location? {
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
        var best: Location? = null
        for (p in lm.getProviders(true)) {
            val loc = try {
                lm.getLastKnownLocation(p)
            } catch (e: RuntimeException) {
                null
            }
            best = newer(best, loc)
        }
        return best
    }
}
