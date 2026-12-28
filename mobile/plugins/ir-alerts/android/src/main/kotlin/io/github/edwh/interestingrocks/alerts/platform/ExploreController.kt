package io.github.edwh.interestingrocks.alerts.platform

import android.app.Notification
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.location.LocationManager
import androidx.core.content.ContextCompat
import io.github.edwh.interestingrocks.alerts.engine.Fix
import io.github.edwh.interestingrocks.alerts.engine.Policy
import io.github.edwh.interestingrocks.alerts.engine.RequestPlan

/** What the foreground service lets the controller do to it. The service is the only implementation. */
interface ServiceHandle {
    /** `stopForeground(STOP_FOREGROUND_REMOVE)`: the running notice goes. */
    fun leaveForeground()

    /** `stopSelf()`. */
    fun end()
}

/** The commands the service understands (alerts.md 3.5): a null intent is the system's restart after a kill. */
enum class ExploreCommand {
    START,
    RESUME,
    STOP,
    RESTART,
    ;

    companion object {
        fun of(action: String?): ExploreCommand = when (action) {
            Intents.ACTION_START -> START
            Intents.ACTION_RESUME -> RESUME
            Intents.ACTION_STOP -> STOP
            else -> RESTART
        }
    }
}

/**
 * The life of exploring (alerts.md 3.5 and 8.4): what the foreground service does at each event. It owns the location
 * source while running and feeds each position to [AlertFlow]; every row of the lifecycle and failure tables ends in one of
 * `begin`, `stop`, `pause`, `onFix`, `recheckLocation` or `tick`. Everything runs on the engine thread except
 * [foregroundNotification] (main thread, before the first line of the service's own work) and [attach].
 *
 * It never starts the service and never restarts it: after a kill, a restart of the phone or an update it posts "tap to
 * resume" and waits for the person.
 */
class ExploreController(private val rt: AlertRuntime) {
    private companion object {
        /** The silence timer never runs sooner than this after it is set, so a clock that disagrees cannot spin it. */
        const val SILENCE_MIN_DELAY_MS = 1000L
    }

    @Volatile
    var phase: RunState = RunState.OFF
        private set

    @Volatile
    private var pausedWhy: PausedWhy? = null

    @Volatile
    private var handle: ServiceHandle? = null

    @Volatile
    private var startedAtMs: Long? = null

    @Volatile
    private var lastFixMs: Long? = null

    @Volatile
    private var watching: Watching? = null

    /** The engine's `quietForSpeed` after the last fix, read on the engine thread so the status never reads the engine itself. */
    @Volatile
    private var quietForSpeed = false

    @Volatile
    private var lastExit: LastExit? = null

    /** Told each time the plan the source runs on changes (a debug build logs them). Set from any thread. */
    @Volatile
    var planObserver: ((RequestPlan) -> Unit)? = null

    /**
     * Changes the plan on its way to the location source (the engine's own plan, and what it compares, stay as they are). Only a
     * debug hook sets it: an emulator gives a balanced request no fix at all, so its scenarios ask for high accuracy at every level.
     */
    @Volatile
    var planTransform: ((RequestPlan) -> RequestPlan)? = null

    private fun asked(p: RequestPlan): RequestPlan = planTransform?.invoke(p) ?: p

    private val warnings = java.util.Collections.synchronizedSet(LinkedHashSet<Warn>())
    private var source: LocationSource? = null
    private var plan: RequestPlan? = null
    private var lastHeartbeat: Long? = null
    private var lastWatchElapsed: Long? = null
    private var offTimer: Cancellable? = null
    private var tickTimer: Cancellable? = null
    private var modeReceiver: BroadcastReceiver? = null
    private val throttle = StatusThrottle()
    private var lastEmitted: ExploreStatus? = null

    init {
        // A process that starts with the store saying "running" has lost its service: the status says so until the person resumes.
        when (rt.store.getMeta("explore_state")) {
            "running", "starting" -> {
                phase = RunState.PAUSED
                pausedWhy = PausedWhy.KILLED
            }
            "paused" -> {
                phase = RunState.PAUSED
                pausedWhy = PausedWhy.ofWire(rt.store.getMeta("explore_paused_reason")) ?: PausedWhy.KILLED
            }
        }
    }

    private val store get() = rt.store
    private val clock get() = rt.clock

    /**
     * What the location source stamps a position with. It reads the runtime's clock at each position and not once at the start,
     * because a debug build replaces that clock (SET_CLOCK) while the service runs and real positions must follow it.
     */
    private val liveClock = object : PlatformClock {
        override fun wallMs(): Long = rt.clock.wallMs()

        override fun elapsedMs(): Long = rt.clock.elapsedMs()

        override fun utcOffsetMin(wallMs: Long): Int = rt.clock.utcOffsetMin(wallMs)
    }

    /** The service gives itself here when it starts, and takes itself away when it is destroyed. */
    fun attach(h: ServiceHandle?) {
        handle = h
    }

    fun isAttached(): Boolean = handle != null

    // ---- step 1: the running notice (main thread) ----

    /** The notice for `startForeground`: with the same time as the status will report as the start. */
    fun foregroundNotification(): Notification {
        rt.channels.ensure()
        val running = phase == RunState.RUNNING
        val started = if (running) startedAtMs ?: clock.wallMs() else clock.wallMs().also { startedAtMs = it }
        val text = rt.notifier.statusText(ExploreRules.statusSituation(Warn.LOCATION_OFF in warnings && running, false, if (running) watching else null, rt.settings().units, rt.settings().showNamesOnLockScreen))
        return rt.notifier.statusNotification(text, started, running && Warn.LOCATION_OFF in warnings)
    }

    /** Android refused `startForeground`, or it threw: the person has to tap (alerts.md 3.5 step 1). */
    fun foregroundRefused(permissionLost: Boolean) {
        rt.diag("fgs_refused")
        rt.engineLoop.execute {
            if (permissionLost) pause(PausedWhy.PERMISSION_LOCATION, endService = false) else pause(PausedWhy.KILLED, endService = false)
        }
    }

    // ---- the commands (engine thread) ----

    fun begin(cmd: ExploreCommand) {
        try {
            when (cmd) {
                ExploreCommand.STOP -> stop()
                ExploreCommand.RESTART -> restarted()
                ExploreCommand.START, ExploreCommand.RESUME -> startExploring()
            }
        } catch (e: Throwable) {
            rt.diag("begin_error", e.javaClass.simpleName)
            pause(PausedWhy.KILLED)
        }
    }

    /** The system restarted the service after a kill: never silently. */
    private fun restarted() {
        if (store.getMeta("explore_enabled") != "1") {
            handle?.leaveForeground()
            handle?.end()
            return
        }
        // A location permission taken away ends the process; the restart that follows says why, not just "killed".
        pause(if (rt.permissions.fineLocation()) PausedWhy.KILLED else PausedWhy.PERMISSION_LOCATION)
    }

    private fun startExploring() {
        if (phase == RunState.RUNNING && source != null) {
            rt.startWaiter.running()
            return
        }
        phase = RunState.STARTING
        pausedWhy = null
        lastExit = null
        val now = clock.wallMs()
        val started = startedAtMs ?: now
        startedAtMs = started
        // Step 2: permissions.
        if (!rt.permissions.fineLocation()) return pause(PausedWhy.PERMISSION_LOCATION)
        if (!rt.permissions.notificationsEnabled()) return pause(PausedWhy.NOTIFICATIONS_BLOCKED)
        val key = Channels.keyFor(rt.settings().buzz)
        if (rt.notifier.health()[key] == ChannelHealth.BLOCKED) return pause(PausedWhy.CHANNEL_BLOCKED)
        // Step 3: data.
        try {
            rt.ensureLoaded(force = true)
        } catch (e: DataException) {
            rt.diag(e.diagCode)
            return pause(PausedWhy.DATA_MISSING)
        }
        rt.store.pruneAlerts(now)
        val engine = rt.engine ?: return pause(PausedWhy.DATA_MISSING)
        // Step 4: the source.
        val playServices = rt.seams.playServices.available()
        warnings.clear()
        if (!playServices) warnings.add(Warn.NO_PLAY_SERVICES)
        warnings.add(Warn.NO_FIX_YET)
        val src = rt.seams.sources.create(playServices, rt.engineLoop.looper, liveClock)
        // Step 5: ask for positions with the engine's first plan (level 1), which starts its silence clock (alerts.md 4.7 rule 6).
        // Nothing was seen since exploring last ran: the driving state starts empty (trips.md 6.2; review 5, L5).
        engine.clearDriving()
        val first = engine.startPlan(clock.elapsedMs())
        try {
            src.start(asked(first), ::onFix, { recheckLocation() })
        } catch (e: SecurityException) {
            warnings.remove(Warn.NO_FIX_YET)
            return pause(PausedWhy.PERMISSION_LOCATION)
        }
        source = src
        plan = first
        watching = null
        quietForSpeed = engine.quietForSpeed // worked out again now, and told with the status below
        lastWatchElapsed = null
        lastHeartbeat = null
        lastFixMs = null
        phase = RunState.RUNNING
        store.putMetaAll(
            mapOf("explore_state" to "running", "explore_started_ms" to started.toString(), "explore_enabled" to "1"),
        )
        store.deleteMeta("explore_paused_reason")
        rt.notifier.cancelResume()
        rt.notifier.cancelProblem()
        throttle.reset()
        throttle.force(rt.notifier.statusText(ExploreRules.statusSituation(false, false, null, rt.settings().units, rt.settings().showNamesOnLockScreen)), clock.elapsedMs())
        registerModeWatcher()
        refreshSaver()
        scheduleTick()
        scheduleSilence()
        recheckLocation()
        emit()
        rt.startWaiter.running()
    }

    /** The person (or the page) stopped exploring: `explore_enabled` goes to 0 and everything the service held is released. */
    fun stop() {
        release()
        phase = RunState.OFF
        pausedWhy = null
        startedAtMs = null
        lastExit = null
        warnings.clear()
        watching = null
        store.putMetaAll(mapOf("explore_state" to "off", "explore_enabled" to "0"))
        store.deleteMeta("explore_paused_reason")
        rt.notifier.cancelResume()
        rt.notifier.cancelProblem()
        throttle.reset()
        handle?.leaveForeground()
        handle?.end()
        emit()
    }

    /**
     * Exploring cannot go on. The location request is removed, the running notice goes, the notice that fits the reason is
     * posted where posting is possible, and the reason is stored. `explore_enabled` stays 1 (the person did not choose this)
     * except for the auto-stop, which was chosen.
     */
    fun pause(why: PausedWhy, endService: Boolean = true) {
        release()
        phase = RunState.PAUSED
        pausedWhy = why
        watching = null
        throttle.reset()
        store.putMetaAll(
            mapOf(
                "explore_state" to "paused",
                "explore_paused_reason" to why.wire,
                "explore_enabled" to if (why == PausedWhy.STOPPED_AUTO) "0" else "1",
            ),
        )
        if (endService) {
            handle?.leaveForeground()
        }
        when (why) {
            PausedWhy.RESTARTED -> rt.notifier.showResume(PauseWhy.RESTARTED)
            PausedWhy.UPDATED -> rt.notifier.showResume(PauseWhy.UPDATED)
            PausedWhy.KILLED -> rt.notifier.showResume(PauseWhy.KILLED)
            PausedWhy.LOCATION_OFF_TIMEOUT -> rt.notifier.showProblem(ProblemKind.LOCATION_OFF)
            PausedWhy.PERMISSION_LOCATION -> rt.notifier.showProblem(ProblemKind.PERMISSION_LOCATION)
            PausedWhy.PERMISSION_NOTIFICATIONS, PausedWhy.NOTIFICATIONS_BLOCKED, PausedWhy.CHANNEL_BLOCKED -> rt.notifier.showProblem(ProblemKind.NOTIFICATIONS_BLOCKED)
            PausedWhy.DATA_MISSING -> rt.notifier.showProblem(ProblemKind.DATA_MISSING)
            PausedWhy.STOPPED_AUTO -> rt.notifier.showProblem(ProblemKind.STOPPED_AUTO)
        }
        handle?.end()
        rt.startWaiter.failed(why)
        emit()
    }

    /**
     * The phone restarted or the app was updated while exploring was on: "tap to resume" is posted and the state says paused.
     * The service is never started from here.
     */
    fun interrupted(why: PauseWhy) {
        pause(if (why == PauseWhy.UPDATED) PausedWhy.UPDATED else PausedWhy.RESTARTED)
    }

    /** Takes the location request, the timers and the watcher down. */
    private fun release() {
        try {
            source?.stop()
        } catch (e: RuntimeException) {
            rt.diag("source_stop_error")
        }
        source = null
        plan = null
        offTimer?.cancel()
        offTimer = null
        tickTimer?.cancel()
        tickTimer = null
        rt.wakeTimer.cancel()
        unregisterModeWatcher()
    }

    fun releaseForTest() {
        release()
    }

    /** The service was destroyed by the system while running: nothing is held, and the store keeps saying "running". */
    fun onServiceDestroyed() {
        handle = null
        if (phase == RunState.RUNNING) {
            rt.engineLoop.execute {
                release()
                phase = RunState.PAUSED
                pausedWhy = PausedWhy.KILLED
            }
        }
    }

    // ---- positions (engine thread) ----

    fun onFix(fix: Fix) {
        if (phase != RunState.RUNNING) return
        try {
            handleFix(fix)
        } catch (e: android.database.sqlite.SQLiteException) {
            // The alert row could not be written: nothing was posted and the store did not mark the place told (alerts.md 8.4).
            rt.diag("store_write")
        } catch (e: Throwable) {
            rt.diag("fix_error", e.javaClass.simpleName)
        }
    }

    private fun handleFix(fix: Fix) {
        val flow = rt.flow ?: return
        val result = flow.onFix(fix)
        var changed = false
        lastFixMs = fix.wallMs
        if (warnings.remove(Warn.NO_FIX_YET)) changed = true
        // The driving line of S-16 (trips.md 6.2): told to the page at once when it changes, not kept to the 30 s of the count.
        val quiet = rt.engine?.quietForSpeed ?: false
        if (quiet != quietForSpeed) {
            quietForSpeed = quiet
            changed = true
        }
        if (ExploreRules.heartbeatDue(lastHeartbeat, fix.wallMs)) {
            store.putMeta("last_fix_ms", fix.wallMs.toString())
            lastHeartbeat = fix.wallMs
        }
        if (Warn.LOCATION_OFF in warnings) recheckLocation()
        if (applyPlan(result.decision.request)) changed = true
        scheduleSilence()
        if (result.route == RouteTaken.BLOCKED) {
            return pause(if (rt.permissions.notificationsEnabled()) PausedWhy.CHANNEL_BLOCKED else PausedWhy.NOTIFICATIONS_BLOCKED)
        }
        val settings = rt.settings()
        val last = lastWatchElapsed
        var first = false
        if (last == null || fix.elapsedMs - last >= Policy.statusUpdateMinMs || fix.elapsedMs < last) {
            first = watching == null
            lastWatchElapsed = fix.elapsedMs
            val radius = ExploreRules.watchRadiusM(settings.units)
            val seen = rt.engine?.watching(fix.lat, fix.lon, radius.toDouble())
            watching = Watching(seen?.places ?: 0, radius, seen?.nearest)
            changed = true
        }
        // The first count replaces "Waiting for a GPS fix" at once; later changes keep to one in 30 seconds.
        updateStatusText(force = first)
        val started = startedAtMs ?: fix.wallMs
        if (ExploreRules.autoStopDue(started, fix.wallMs, settings.autoStopHours)) return pause(PausedWhy.STOPPED_AUTO)
        if (result.route != RouteTaken.NONE) changed = true
        if (changed) emit()
    }

    /**
     * The settings changed (`configure`, after the engine was reloaded with them): the driving line follows the switch "Quiet
     * when I am driving" at once, not at the next fix, which a still phone may not get for minutes (trips.md 6.2; review 5,
     * L5). Engine thread.
     */
    fun settingsChanged() {
        if (phase != RunState.RUNNING) return
        // Which places are watched may have changed, and whether they may be named: counted again at the next position, and a
        // name the person no longer wants on the lock screen goes from the notice at once.
        lastWatchElapsed = null
        updateStatusText(force = true)
        val quiet = rt.engine?.quietForSpeed ?: false
        if (quiet == quietForSpeed) return
        quietForSpeed = quiet
        emit()
    }

    /** Gives the source a changed plan. True when the Battery Saver warning changed with it. */
    private fun applyPlan(next: RequestPlan): Boolean {
        if (next == plan) return false
        plan = next
        source?.update(asked(next))
        planObserver?.invoke(next)
        return refreshSaver()
    }

    // ---- no position (alerts.md 4.7 rule 6) ----

    /**
     * Sets the one timer for the moment the engine wants to hear that no position has come: a balanced request may give
     * nothing at all, and the engine then asks for high accuracy for a while. The timer is [AlertRuntime.wakeTimer], an
     * alarm that counts deep sleep and wakes the phone (alerts.md 8.3; review 3, FA-02).
     */
    private fun scheduleSilence() {
        val due = rt.engine?.silenceDueMs()
        if (due == null) {
            rt.wakeTimer.cancel()
            return
        }
        val delay = maxOf(SILENCE_MIN_DELAY_MS, due - clock.elapsedMs())
        rt.wakeTimer.set(delay) { silence() }
    }

    private fun silence() {
        if (phase != RunState.RUNNING) return
        try {
            val engine = rt.engine ?: return
            val planChanged = applyPlan(engine.onSilence(clock.elapsedMs()))
            // the five minutes after a drive can end here, with no position (trips.md 6.2): the driving line goes at once
            val quiet = engine.quietForSpeed
            val lineChanged = quiet != quietForSpeed
            quietForSpeed = quiet
            if (planChanged || lineChanged) emit()
        } catch (e: Throwable) {
            rt.diag("silence_error", e.javaClass.simpleName)
        }
        scheduleSilence()
    }

    // ---- the status notice ----

    private fun updateStatusText(force: Boolean) {
        if (phase != RunState.RUNNING) return
        val off = Warn.LOCATION_OFF in warnings
        val sit = ExploreRules.statusSituation(off, Warn.BATTERY_SAVER in warnings, watching, rt.settings().units, rt.settings().showNamesOnLockScreen)
        val text = rt.notifier.statusText(sit)
        val now = clock.elapsedMs()
        val post = if (force) throttle.force(text, now) else throttle.offer(text, now)
        if (post) {
            // Notifications switched off while exploring are noticed at the next alert or running-notice update (alerts.md 3.5).
            if (!rt.permissions.notificationsEnabled()) return pause(PausedWhy.NOTIFICATIONS_BLOCKED)
            rt.notifier.updateStatus(text, startedAtMs ?: clock.wallMs(), off)
            if (warnings.remove(Warn.NOTIFICATION_DISMISSED)) emit()
        }
    }

    /** The person swiped the running notice away (Android 14 and later): remembered, and it comes back with the next text change. */
    fun onStatusDismissed() {
        if (phase == RunState.RUNNING && warnings.add(Warn.NOTIFICATION_DISMISSED)) emit()
    }

    /** Reads Battery Saver; true when the warning changed. */
    private fun refreshSaver(): Boolean {
        val saver = rt.seams.power.batterySaver()
        val changed = if (saver) warnings.add(Warn.BATTERY_SAVER) else warnings.remove(Warn.BATTERY_SAVER)
        if (changed) updateStatusText(force = true)
        return changed
    }

    // ---- location switched off or on (alerts.md 3.5, 8.4) ----

    /** Reads the system's location switch (the sources' own availability calls only prompt this look). */
    fun recheckLocation() {
        if (phase != RunState.RUNNING) return
        if (rt.permissions.locationServicesOn()) locationBack() else locationOff()
    }

    private fun locationOff() {
        if (!warnings.add(Warn.LOCATION_OFF)) return
        updateStatusText(force = true)
        rt.notifier.showProblem(ProblemKind.LOCATION_OFF)
        offTimer?.cancel()
        offTimer = rt.scheduler.after(Policy.locationOffGraceMs) { rt.engineLoop.execute { if (phase == RunState.RUNNING && Warn.LOCATION_OFF in warnings) pause(PausedWhy.LOCATION_OFF_TIMEOUT) } }
        emit()
    }

    private fun locationBack() {
        if (!warnings.remove(Warn.LOCATION_OFF)) return
        offTimer?.cancel()
        offTimer = null
        rt.notifier.cancelProblem()
        updateStatusText(force = true)
        emit()
    }

    private fun registerModeWatcher() {
        unregisterModeWatcher()
        val r = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                rt.engineLoop.execute { recheckLocation() }
            }
        }
        ContextCompat.registerReceiver(rt.context, r, IntentFilter(LocationManager.MODE_CHANGED_ACTION), ContextCompat.RECEIVER_NOT_EXPORTED)
        modeReceiver = r
    }

    private fun unregisterModeWatcher() {
        val r = modeReceiver ?: return
        modeReceiver = null
        try {
            rt.context.unregisterReceiver(r)
        } catch (e: IllegalArgumentException) {
            // Already gone.
        }
    }

    // ---- the quarter-hour tick ----

    private fun scheduleTick() {
        tickTimer?.cancel()
        tickTimer = rt.scheduler.after(ExploreRules.TICK_MS) { rt.engineLoop.execute { tick() } }
    }

    private fun tick() {
        if (phase != RunState.RUNNING) return
        refreshSaver()
        val started = startedAtMs ?: clock.wallMs()
        if (ExploreRules.autoStopDue(started, clock.wallMs(), rt.settings().autoStopHours)) return pause(PausedWhy.STOPPED_AUTO)
        scheduleTick()
    }

    // ---- the status the page reads ----

    /**
     * `AlertStatus`. A process with no service that the store says was running reports `paused` for `killed`, with the
     * last exit Android gives. A force-stop or a swipe that ended the process is a kill like any other, not a stop
     * (decision I-34): only Stop, in the app or on the notice, turns exploring off, so the page resumes it on opening.
     */
    fun status(): ExploreStatus {
        val now = clock.wallMs()
        val started = startedAtMs ?: store.getMeta("explore_started_ms")?.toLongOrNull()
        val lastFix = lastFixMs ?: store.getMeta("last_fix_ms")?.toLongOrNull()
        val state = phase
        val why = pausedWhy
        var exit = lastExit
        val stale = ExploreRules.heartbeatStale(state == RunState.RUNNING, lastFix, started, now)
        if ((state == RunState.PAUSED && why == PausedWhy.KILLED) || stale) {
            if (exit == null) exit = rt.seams.exits.latest(started ?: 0L)?.also { lastExit = it }
        }
        return ExploreStatus(
            state = state,
            pausedReason = if (state == RunState.PAUSED) why else null,
            startedAtMs = if (state == RunState.OFF) null else started,
            lastFixAtMs = lastFix,
            lastAlertAtMs = store.getMeta("last_alert_ms")?.toLongOrNull(),
            watching = if (state == RunState.RUNNING) watching else null,
            warnings = warnings.sortedBy { it.ordinal },
            lastExit = exit,
            dataVersion = rt.loadedWorld?.dataVersion ?: store.getMeta("data_version"),
            quietForSpeed = state == RunState.RUNNING && quietForSpeed,
        )
    }

    private fun emit() {
        val s = status()
        if (s == lastEmitted) return
        lastEmitted = s
        rt.events()?.statusChanged(s)
    }
}
