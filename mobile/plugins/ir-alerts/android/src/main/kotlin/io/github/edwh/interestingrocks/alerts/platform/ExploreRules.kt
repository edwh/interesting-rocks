package io.github.edwh.interestingrocks.alerts.platform

import android.app.ApplicationExitInfo
import io.github.edwh.interestingrocks.alerts.engine.Nearest
import io.github.edwh.interestingrocks.alerts.engine.Policy
import io.github.edwh.interestingrocks.alerts.engine.StatusSituation
import io.github.edwh.interestingrocks.alerts.engine.Units

// The rules of the foreground service and of the plugin's set-up state, as plain Kotlin with no Android objects in them
// (the one android import above is a set of integer constants, which the compiler copies in). Each is read by the
// service, the receivers or the plugin glue, and tested with JUnit alone.

/** What the phone says of a notification permission (alerts.md 8.1). */
enum class PermissionValue(val wire: String) {
    GRANTED("granted"),
    PROMPT("prompt"),
    PROMPT_WITH_RATIONALE("prompt-with-rationale"),
    DENIED("denied"),
}

/** What the phone says of the location permission (alerts.md 8.1). */
enum class LocationValue(val wire: String) {
    PRECISE("precise"),
    APPROXIMATE("approximate"),
    PROMPT("prompt"),
    PROMPT_WITH_RATIONALE("prompt-with-rationale"),
    DENIED("denied"),
}

/** The table of alerts.md 8.1: the first rule that matches. */
object PermissionRules {
    fun value(held: Boolean, asked: Boolean, rationale: Boolean): PermissionValue = when {
        held -> PermissionValue.GRANTED
        !asked -> PermissionValue.PROMPT
        rationale -> PermissionValue.PROMPT_WITH_RATIONALE
        else -> PermissionValue.DENIED
    }

    /** Location: the fine permission is precise, only the coarse one is approximate (which never passes the accuracy gate). */
    fun location(fine: Boolean, coarse: Boolean, asked: Boolean, rationale: Boolean): LocationValue = when {
        fine -> LocationValue.PRECISE
        coarse -> LocationValue.APPROXIMATE
        !asked -> LocationValue.PROMPT
        rationale -> LocationValue.PROMPT_WITH_RATIONALE
        else -> LocationValue.DENIED
    }

    /** Below Android 13 there is no runtime permission for notifications: enabled or, with only the settings to go to, denied. */
    fun legacyNotifications(enabled: Boolean): PermissionValue = if (enabled) PermissionValue.GRANTED else PermissionValue.DENIED
}

/** Which of the plugin's permission aliases to put to the person (alerts.md 8.2: a refusal for good is never asked again). */
object PermissionRequests {
    const val ALIAS_NOTIFICATIONS = "notifications"
    const val ALIAS_FINE = "fineLocation"
    const val ALIAS_COARSE = "coarseLocation"

    /** Notifications are a runtime permission from Android 13 (API 33). */
    const val NOTIFICATION_PERMISSION_SDK = 33

    fun aliases(
        wantNotifications: Boolean,
        wantLocation: Boolean,
        notifications: PermissionValue,
        location: LocationValue,
        sdkInt: Int,
    ): List<String> {
        val out = ArrayList<String>()
        val askNotifications = notifications == PermissionValue.PROMPT || notifications == PermissionValue.PROMPT_WITH_RATIONALE
        if (wantNotifications && sdkInt >= NOTIFICATION_PERMISSION_SDK && askNotifications) out.add(ALIAS_NOTIFICATIONS)
        val askLocation = location == LocationValue.PROMPT || location == LocationValue.PROMPT_WITH_RATIONALE
        if (wantLocation && askLocation) {
            out.add(ALIAS_FINE)
            out.add(ALIAS_COARSE)
        }
        return out
    }
}

/** The plugin's rejection codes that belong to starting (alerts.md 2.2). */
enum class StartRejection(val code: String) {
    NOT_VISIBLE("NOT_VISIBLE"),
    DISCLOSURE_REQUIRED("DISCLOSURE_REQUIRED"),
    NOTIFICATIONS_NOT_ALLOWED("NOTIFICATIONS_NOT_ALLOWED"),
    LOCATION_NOT_ALLOWED("LOCATION_NOT_ALLOWED"),
    LOCATION_NOT_PRECISE("LOCATION_NOT_PRECISE"),
    LOCATION_SERVICES_OFF("LOCATION_SERVICES_OFF"),
    DATA_NOT_READY("DATA_NOT_READY"),
    DATA_MISMATCH("DATA_MISMATCH"),
    DATA_UNSUPPORTED("DATA_UNSUPPORTED"),
    START_REFUSED("START_REFUSED"),
    START_TIMEOUT("START_TIMEOUT"),
}

/** What `start` checks before it asks Android for the service. */
data class StartInputs(
    val visible: Boolean,
    val disclosureOk: Boolean,
    val notificationsEnabled: Boolean,
    val location: LocationValue,
    val locationServicesOn: Boolean,
    /** What went wrong loading the data files, or null when they load. */
    val dataProblem: DataProblem?,
)

object StartGate {
    /** The first rule of the set-up order (alerts.md 8.2) that does not hold, or null when the service may be asked for. */
    fun check(i: StartInputs): StartRejection? = when {
        !i.visible -> StartRejection.NOT_VISIBLE
        !i.disclosureOk -> StartRejection.DISCLOSURE_REQUIRED
        !i.notificationsEnabled -> StartRejection.NOTIFICATIONS_NOT_ALLOWED
        i.location == LocationValue.APPROXIMATE -> StartRejection.LOCATION_NOT_PRECISE
        i.location != LocationValue.PRECISE -> StartRejection.LOCATION_NOT_ALLOWED
        !i.locationServicesOn -> StartRejection.LOCATION_SERVICES_OFF
        i.dataProblem != null -> ofData(i.dataProblem)
        else -> null
    }

    fun ofData(p: DataProblem): StartRejection = when (p) {
        DataProblem.MISSING, DataProblem.NOT_READY -> StartRejection.DATA_NOT_READY
        DataProblem.MISMATCH -> StartRejection.DATA_MISMATCH
        DataProblem.UNSUPPORTED -> StartRejection.DATA_UNSUPPORTED
    }

    /** The service paused while the page waited for `running`: the rejection that names why. */
    fun ofPause(why: PausedWhy): StartRejection = when (why) {
        PausedWhy.PERMISSION_LOCATION -> StartRejection.LOCATION_NOT_ALLOWED
        PausedWhy.PERMISSION_NOTIFICATIONS, PausedWhy.NOTIFICATIONS_BLOCKED, PausedWhy.CHANNEL_BLOCKED -> StartRejection.NOTIFICATIONS_NOT_ALLOWED
        PausedWhy.DATA_MISSING -> StartRejection.DATA_NOT_READY
        PausedWhy.RESTARTED, PausedWhy.UPDATED, PausedWhy.KILLED, PausedWhy.LOCATION_OFF_TIMEOUT, PausedWhy.STOPPED_AUTO -> StartRejection.START_REFUSED
    }
}

// ---- the status (alerts.md 2.2) ----

enum class RunState(val wire: String) { OFF("off"), STARTING("starting"), RUNNING("running"), PAUSED("paused") }

enum class PausedWhy(val wire: String) {
    RESTARTED("restarted"),
    UPDATED("updated"),
    KILLED("killed"),
    LOCATION_OFF_TIMEOUT("location_off_timeout"),
    PERMISSION_LOCATION("permission_location"),
    PERMISSION_NOTIFICATIONS("permission_notifications"),
    NOTIFICATIONS_BLOCKED("notifications_blocked"),
    CHANNEL_BLOCKED("channel_blocked"),
    DATA_MISSING("data_missing"),
    STOPPED_AUTO("stopped_auto"),
    ;

    companion object {
        fun ofWire(s: String?): PausedWhy? = values().firstOrNull { it.wire == s }
    }
}

/** Declared in the order the page lists them. */
enum class Warn(val wire: String) {
    LOCATION_OFF("location_off"),
    BATTERY_SAVER("battery_saver"),
    NO_PLAY_SERVICES("no_play_services"),
    NO_FIX_YET("no_fix_yet"),
    NOTIFICATION_DISMISSED("notification_dismissed"),
}

enum class ExitReason(val wire: String) {
    USER_REQUESTED("user_requested"),
    SYSTEM("system"),
    CRASH("crash"),
    PERMISSION_CHANGE("permission_change"),
    OTHER("other"),
}

data class LastExit(val atMs: Long, val reason: ExitReason)

data class Watching(val places: Int, val withinM: Int, val nearest: Nearest? = null)

/** The plugin's `AlertStatus`. */
data class ExploreStatus(
    val state: RunState,
    val pausedReason: PausedWhy?,
    val startedAtMs: Long?,
    val lastFixAtMs: Long?,
    val lastAlertAtMs: Long?,
    val watching: Watching?,
    val warnings: List<Warn>,
    val lastExit: LastExit?,
    val dataVersion: String?,
    val engineVersion: Int = Policy.policyVersion,
    /** The engine would answer `speed` now (`AlertEngine.quietForSpeed`, trips.md 6.2); false unless exploring runs. */
    val quietForSpeed: Boolean = false,
)

/** The service's timings and the status text (alerts.md 3.5, 6.3). */
object ExploreRules {
    const val HEARTBEAT_EVERY_MS = 60_000L
    const val HEARTBEAT_STALE_MS = 300_000L

    /** The handler tick that checks the auto-stop limit and Battery Saver. */
    const val TICK_MS = 15L * 60_000L

    /** Exploring has run for as many hours as the person allowed. A wall clock that went back never stops it. */
    fun autoStopDue(startedMs: Long, nowMs: Long, hours: Int): Boolean = hours > 0 && nowMs - startedMs >= hours * 3_600_000L

    /** `last_fix_ms` is written at most once a minute; a clock that went back writes it again. */
    fun heartbeatDue(lastWrittenMs: Long?, nowMs: Long): Boolean = lastWrittenMs == null || nowMs < lastWrittenMs || nowMs - lastWrittenMs >= HEARTBEAT_EVERY_MS

    /** Running, and no position for more than five minutes (the start stands in for the last position before the first one). */
    fun heartbeatStale(running: Boolean, lastFixMs: Long?, startedMs: Long?, nowMs: Long): Boolean {
        if (!running) return false
        val ref = lastFixMs ?: startedMs ?: return false
        return nowMs - ref > HEARTBEAT_STALE_MS
    }

    /** `showNames`: the person's "Show place names on the lock screen", for this notice shows there too. */
    fun statusSituation(locationOff: Boolean, batterySaver: Boolean, watching: Watching?, units: Units, showNames: Boolean): StatusSituation = when {
        locationOff -> StatusSituation.LocationOff
        batterySaver -> StatusSituation.BatterySaver
        watching == null -> StatusSituation.Waiting
        else -> StatusSituation.Watching(watching.places, units, if (showNames) watching.nearest else null)
    }

    fun watchRadiusM(units: Units): Int = if (units == Units.MI) Policy.watchRadiusMiM else Policy.watchRadiusKmM
}

/** `ApplicationExitInfo` reasons as the five the page knows (alerts.md 2.2 `lastExit`). */
object ExitReasons {
    fun of(androidReason: Int): ExitReason = when (androidReason) {
        ApplicationExitInfo.REASON_USER_REQUESTED, ApplicationExitInfo.REASON_USER_STOPPED -> ExitReason.USER_REQUESTED
        ApplicationExitInfo.REASON_PERMISSION_CHANGE -> ExitReason.PERMISSION_CHANGE
        ApplicationExitInfo.REASON_CRASH, ApplicationExitInfo.REASON_CRASH_NATIVE, ApplicationExitInfo.REASON_ANR,
        ApplicationExitInfo.REASON_INITIALIZATION_FAILURE,
        -> ExitReason.CRASH
        ApplicationExitInfo.REASON_LOW_MEMORY, ApplicationExitInfo.REASON_SIGNALED, ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE,
        ApplicationExitInfo.REASON_DEPENDENCY_DIED, ApplicationExitInfo.REASON_FREEZER,
        -> ExitReason.SYSTEM
        else -> ExitReason.OTHER
    }

    /**
     * The newest exit of the app's own process after `sinceMs`. Android lists the WebView's sandbox processes under the app
     * too, and ends them a moment after the app ("isolated not needed"), so the newest entry of the list may be theirs and
     * would hide a force-stop by the person.
     */
    fun newest(exits: List<ExitEntry>, packageName: String, sinceMs: Long): LastExit? =
        exits.filter { it.processName == packageName && it.timestampMs > sinceMs }.maxByOrNull { it.timestampMs }
            ?.let { LastExit(it.timestampMs, of(it.reason)) }
}

/** One entry of Android's list of process exits, as much of it as [ExitReasons.newest] reads. */
data class ExitEntry(val processName: String, val timestampMs: Long, val reason: Int)

/** Whether, after a restart or an update, the person is asked to tap to resume (alerts.md 3.5). The boot receiver never starts the service. */
object BootPolicy {
    const val BOOT = "android.intent.action.BOOT_COMPLETED"
    const val REPLACED = "android.intent.action.MY_PACKAGE_REPLACED"

    fun decide(action: String?, exploreEnabled: Boolean, exploreState: String?, pausedReason: String?): PauseWhy? {
        val why = when (action) {
            BOOT -> PauseWhy.RESTARTED
            REPLACED -> PauseWhy.UPDATED
            else -> return null
        }
        if (!exploreEnabled) return null
        val interrupted = when (exploreState) {
            "running", "starting" -> true
            "paused" -> pausedReason == PausedWhy.KILLED.wire || pausedReason == PausedWhy.RESTARTED.wire || pausedReason == PausedWhy.UPDATED.wire
            else -> false
        }
        return if (interrupted) why else null
    }
}

// ---- time ----

fun interface Cancellable {
    fun cancel()
}

/** Runs a task later, on the thread the implementation names (the engine thread in the app). A test moves time by hand. */
fun interface Scheduler {
    fun after(delayMs: Long, task: Runnable): Cancellable
}

/** The engine thread (alerts.md 3.4): everything that touches the store or the engine runs through it. */
interface EngineLoop : java.util.concurrent.Executor {
    /** The looper the location sources deliver on. */
    val looper: android.os.Looper
}

/**
 * Answers the page's `start` when the service is running, or when it paused or did not get there in time (alerts.md 2.2:
 * `START_TIMEOUT`, "no `running` within 5 s"). Each waiter has its own timer, which is dropped when it is answered.
 */
class StartWaiter(private val scheduler: Scheduler, private val timeoutMs: Long = TIMEOUT_MS) {
    private class Waiter(val onResult: (StartRejection?) -> Unit, var timer: Cancellable? = null)

    private val waiters = ArrayList<Waiter>()

    @Synchronized
    fun await(onResult: (StartRejection?) -> Unit) {
        val w = Waiter(onResult)
        waiters.add(w)
        w.timer = scheduler.after(timeoutMs) { finish(w, StartRejection.START_TIMEOUT) }
    }

    fun running() = finishAll(null)

    fun failed(why: PausedWhy) = finishAll(StartGate.ofPause(why))

    /** Android refused the service, or another check failed after the page was already waiting. */
    fun reject(r: StartRejection) = finishAll(r)

    private fun finishAll(result: StartRejection?) {
        val all = synchronized(this) { waiters.toList() }
        for (w in all) finish(w, result)
    }

    private fun finish(w: Waiter, result: StartRejection?) {
        val mine = synchronized(this) { waiters.remove(w) }
        if (!mine) return
        w.timer?.cancel()
        w.onResult(result)
    }

    companion object {
        const val TIMEOUT_MS = 5_000L
    }
}
