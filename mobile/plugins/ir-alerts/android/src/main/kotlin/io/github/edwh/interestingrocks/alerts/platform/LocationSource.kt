package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.Fix
import io.github.edwh.interestingrocks.alerts.engine.Priority
import io.github.edwh.interestingrocks.alerts.engine.RequestPlan
import java.util.TimeZone

/**
 * Where positions come from while exploring (alerts.md 3.3). One interface over the fused provider, the framework
 * provider and, in tests, a fake. Every callback arrives on the engine thread (the sources are given its looper).
 */
interface LocationSource {
    /**
     * Starts asking for positions as `plan` says. `sink` is given each position as a [Fix]; `onAvailability` is told when
     * the system says positions can (true) or cannot (false) be had, for the location-off warning.
     *
     * @throws SecurityException when the location permission is not held.
     */
    fun start(plan: RequestPlan, sink: (Fix) -> Unit, onAvailability: (Boolean) -> Unit)

    /** The engine asked for a different plan. A source whose request would not change does nothing. */
    fun update(plan: RequestPlan)

    /** No more positions, and nothing left registered with the system. Safe to call twice. */
    fun stop()
}

/** What the fused provider's request is built from (alerts.md 8.3). Equal values are the same request. */
data class FusedParams(
    val highAccuracy: Boolean,
    val intervalMs: Long,
    val minUpdateIntervalMs: Long,
    val minDistM: Float,
    /** 0 means no batching; otherwise at least the interval, which the builder insists on. */
    val maxDelayMs: Long,
)

/** The request parameters of each source, from the engine's plan, with no Android in them so a test can read them. */
object LocationParams {
    const val GPS = "gps"
    const val NETWORK = "network"

    fun fused(plan: RequestPlan): FusedParams =
        FusedParams(
            highAccuracy = plan.priority == Priority.HIGH,
            intervalMs = plan.intervalMs,
            minUpdateIntervalMs = plan.intervalMs / 2,
            minDistM = plan.minDistM.toFloat(),
            maxDelayMs = if (plan.maxDelayMs <= 0) 0 else maxOf(plan.maxDelayMs, plan.intervalMs),
        )

    /**
     * The providers the framework source listens to: `high` is GPS and network, `balanced` is network when the phone has one
     * and GPS otherwise. A provider the phone does not have is left out.
     */
    fun frameworkProviders(plan: RequestPlan, hasGps: Boolean, hasNetwork: Boolean): List<String> =
        if (plan.priority == Priority.HIGH) {
            listOfNotNull(GPS.takeIf { hasGps }, NETWORK.takeIf { hasNetwork })
        } else {
            when {
                hasNetwork -> listOf(NETWORK)
                hasGps -> listOf(GPS)
                else -> emptyList()
            }
        }
}

/** A position becomes a [Fix] (alerts.md 8.3). Mock locations are accepted: the emulator's `geo fix` is an ordinary position. */
object FixMaker {
    fun make(lat: Double, lon: Double, elapsedRealtimeNanos: Long, wallMs: Long, accuracyM: Float?, speedMps: Float?, utcOffsetMin: Int): Fix =
        Fix(
            wallMs = wallMs,
            elapsedMs = elapsedRealtimeNanos / 1_000_000,
            lat = lat,
            lon = lon,
            accuracyM = accuracyM?.toDouble(),
            speedMps = speedMps?.toDouble(),
            utcOffsetMin = utcOffsetMin,
        )

    /** Minutes east of UTC that the zone had at `wallMs` (summer time included). */
    fun offsetMin(zone: TimeZone, wallMs: Long): Int = zone.getOffset(wallMs) / 60000
}

/** The clocks the platform reads, so a test (and the debug hooks) can move them. */
interface PlatformClock {
    /** Epoch milliseconds; may jump when the person changes the clock. */
    fun wallMs(): Long

    /** Monotonic milliseconds since boot. */
    fun elapsedMs(): Long

    /** Minutes east of UTC at `wallMs`. */
    fun utcOffsetMin(wallMs: Long): Int
}

/** The real clocks. */
object SystemPlatformClock : PlatformClock {
    override fun wallMs(): Long = System.currentTimeMillis()

    override fun elapsedMs(): Long = android.os.SystemClock.elapsedRealtime()

    override fun utcOffsetMin(wallMs: Long): Int = FixMaker.offsetMin(TimeZone.getDefault(), wallMs)
}

/** Adds an offset to every wall time read (the debug hook that tests 24-hour and 14-day rules without waiting). */
class OffsetClock(private val base: PlatformClock, @Volatile var offsetMs: Long) : PlatformClock {
    override fun wallMs(): Long = base.wallMs() + offsetMs

    override fun elapsedMs(): Long = base.elapsedMs()

    override fun utcOffsetMin(wallMs: Long): Int = base.utcOffsetMin(wallMs)
}
