package io.github.edwh.interestingrocks.alerts.platform

import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Looper
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.location.LocationAvailability
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority as GmsPriority
import io.github.edwh.interestingrocks.alerts.engine.Fix
import io.github.edwh.interestingrocks.alerts.engine.RequestPlan

/** A `Location` as a [Fix] with the platform's clocks. */
internal fun Location.toFix(clock: PlatformClock): Fix {
    val wall = clock.wallMs()
    return FixMaker.make(
        latitude,
        longitude,
        elapsedRealtimeNanos,
        wall,
        if (hasAccuracy()) accuracy else null,
        if (hasSpeed()) speed else null,
        clock.utcOffsetMin(wall),
    )
}

/** Whether Google Play services can be used (alerts.md 3.5 step 4). */
fun interface PlayServicesCheck {
    fun available(): Boolean

    companion object {
        fun real(context: Context) = PlayServicesCheck {
            try {
                GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS
            } catch (e: RuntimeException) {
                false
            }
        }
    }
}

/**
 * The fused provider (alerts.md 8.3): `LocationRequest.Builder(priority, intervalMs)` with half the interval as the fastest,
 * the plan's distance and batching delay, delivered on the engine thread's looper. Not exercised by the JVM tests, which
 * have no Play services; its request comes from [LocationParams.fused], which they do read.
 */
class FusedLocationSource(
    private val context: Context,
    private val looper: Looper,
    private val clock: PlatformClock,
) : LocationSource {
    private var callback: LocationCallback? = null
    private var current: FusedParams? = null

    @SuppressLint("MissingPermission")
    override fun start(plan: RequestPlan, sink: (Fix) -> Unit, onAvailability: (Boolean) -> Unit) {
        stop()
        val cb = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) {
                for (l in result.locations) sink(l.toFix(clock))
            }

            override fun onLocationAvailability(availability: LocationAvailability) {
                onAvailability(availability.isLocationAvailable)
            }
        }
        callback = cb
        request(LocationParams.fused(plan), cb)
    }

    override fun update(plan: RequestPlan) {
        val cb = callback ?: return
        val params = LocationParams.fused(plan)
        if (params == current) return
        request(params, cb)
    }

    @SuppressLint("MissingPermission")
    private fun request(p: FusedParams, cb: LocationCallback) {
        val b = LocationRequest.Builder(if (p.highAccuracy) GmsPriority.PRIORITY_HIGH_ACCURACY else GmsPriority.PRIORITY_BALANCED_POWER_ACCURACY, p.intervalMs)
            .setMinUpdateIntervalMillis(p.minUpdateIntervalMs)
            .setMinUpdateDistanceMeters(p.minDistM)
            .setWaitForAccurateLocation(false)
        if (p.maxDelayMs > 0) b.setMaxUpdateDelayMillis(p.maxDelayMs)
        // Asking again with the same callback replaces the earlier request.
        LocationServices.getFusedLocationProviderClient(context).requestLocationUpdates(b.build(), cb, looper)
        current = p
    }

    override fun stop() {
        val cb = callback ?: return
        callback = null
        current = null
        LocationServices.getFusedLocationProviderClient(context).removeLocationUpdates(cb)
    }
}

/**
 * The framework provider, for a phone with no Play services (alerts.md 8.3): `requestLocationUpdates` on the providers
 * [LocationParams.frameworkProviders] names. A plan that names other providers removes and re-adds the listeners.
 */
class FrameworkLocationSource(
    private val context: Context,
    private val looper: Looper,
    private val clock: PlatformClock,
) : LocationSource {
    private val manager: LocationManager get() = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    private var listener: LocationListener? = null
    private var registered: Pair<List<String>, Pair<Long, Int>>? = null
    private var sink: ((Fix) -> Unit)? = null
    private var availability: ((Boolean) -> Unit)? = null

    override fun start(plan: RequestPlan, sink: (Fix) -> Unit, onAvailability: (Boolean) -> Unit) {
        stop()
        this.sink = sink
        this.availability = onAvailability
        val l = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                sink(location.toFix(clock))
            }

            override fun onProviderEnabled(provider: String) {
                availability?.invoke(true)
            }

            override fun onProviderDisabled(provider: String) {
                availability?.invoke(isLocationOn())
            }

            @Deprecated("Called only below Android 10, where the interface insists on it.")
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
        }
        listener = l
        register(plan, l)
    }

    override fun update(plan: RequestPlan) {
        val l = listener ?: return
        val want = key(plan)
        if (registered == want) return
        manager.removeUpdates(l)
        register(plan, l)
    }

    private fun key(plan: RequestPlan): Pair<List<String>, Pair<Long, Int>> {
        val all = manager.allProviders
        return LocationParams.frameworkProviders(plan, LocationParams.GPS in all, LocationParams.NETWORK in all) to (plan.intervalMs to plan.minDistM)
    }

    @SuppressLint("MissingPermission")
    private fun register(plan: RequestPlan, l: LocationListener) {
        val k = key(plan)
        val m = manager
        for (provider in k.first) m.requestLocationUpdates(provider, plan.intervalMs, plan.minDistM.toFloat(), l, looper)
        registered = k
        if (k.first.isEmpty()) availability?.invoke(false)
    }

    private fun isLocationOn(): Boolean = androidx.core.location.LocationManagerCompat.isLocationEnabled(manager)

    override fun stop() {
        val l = listener ?: return
        listener = null
        registered = null
        manager.removeUpdates(l)
    }
}
