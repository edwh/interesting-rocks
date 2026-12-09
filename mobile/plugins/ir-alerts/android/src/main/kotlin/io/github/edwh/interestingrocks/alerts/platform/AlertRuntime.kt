package io.github.edwh.interestingrocks.alerts.platform

import android.app.ActivityManager
import android.app.Notification
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import io.github.edwh.interestingrocks.alerts.debug.DebugBuild
import io.github.edwh.interestingrocks.alerts.engine.ActionType
import io.github.edwh.interestingrocks.alerts.engine.AlertEngine
import io.github.edwh.interestingrocks.alerts.engine.AlertModel
import io.github.edwh.interestingrocks.alerts.engine.AlertSettings
import io.github.edwh.interestingrocks.alerts.engine.EngineParts
import io.github.edwh.interestingrocks.alerts.engine.MarkKind
import io.github.edwh.interestingrocks.alerts.engine.Marks
import io.github.edwh.interestingrocks.alerts.engine.PersistedEngineState
import io.github.edwh.interestingrocks.alerts.engine.PlaceDirectory
import io.github.edwh.interestingrocks.alerts.engine.PointIndex
import io.github.edwh.interestingrocks.alerts.engine.PointsFile
import io.github.edwh.interestingrocks.alerts.engine.StateOp
import java.io.Closeable
import java.io.File
import java.lang.ref.WeakReference
import java.util.concurrent.Executor
import java.util.concurrent.Executors

// The process-wide parts of the alerts plugin (alerts.md 3.3): the one object the plugin, the service and the receivers
// reach the store, the engine and the notifier through, and the small doors (clocks, scheduler, location sources, data
// loading, Android's foreground call) a test replaces.

/** What the plugin tells the open page (alerts.md 2.2 "Events"). Events are not retained; the pull methods are the truth. */
interface EventSink {
    fun statusChanged(s: ExploreStatus)

    fun outboxChanged(pending: Int)

    fun notificationTapped(t: TapInfo)

    /** True when a listener of the page heard it; false when none is attached (then the caller posts the notification). */
    fun alertShown(alertId: String, model: AlertModel): Boolean
}

/** The engine thread: one `HandlerThread` named `ir-alerts-engine` (alerts.md 3.4). */
class EngineThread : EngineLoop {
    private val thread = HandlerThread("ir-alerts-engine").also { it.start() }
    private val handler = Handler(thread.looper)

    override val looper: Looper get() = thread.looper

    override fun execute(command: Runnable) {
        handler.post(command)
    }

    /** Runs `task` on this thread after `delayMs`; the tick, the location-off timer and the start timeout use it. */
    fun scheduler(): Scheduler = Scheduler { delayMs, task ->
        handler.postDelayed(task, delayMs)
        Cancellable { handler.removeCallbacks(task) }
    }
}

/** The two files of one data version as the runtime holds them, open. Closing it closes what it holds. */
class LoadedWorld(
    val index: PointIndex,
    val directory: PlaceDirectory,
    val dataVersion: String,
    val photoBase: String?,
    val records: Int,
    private val closer: Closeable? = null,
) : Closeable {
    override fun close() {
        closer?.close()
    }
}

/** Finds and opens the data: the pointer first, the paths `setDataFiles` stored second (alerts.md 5). Throws [DataException]. */
fun interface WorldLoader {
    fun load(stored: StoredDataFiles?): LoadedWorld
}

/** The real loader: [DataLocator] then [DataLoader]. */
class FilesWorldLoader(private val locator: DataLocator) : WorldLoader {
    override fun load(stored: StoredDataFiles?): LoadedWorld = open(DataLoader.load(locator.locate(stored)))

    companion object {
        fun open(d: LoadedData): LoadedWorld = LoadedWorld(d.index, d.directory, d.files.dataVersion, d.photoBase, d.index.recordCount, d)
    }
}

fun interface SourceFactory {
    /** The location source for this phone: the fused one when Play services are there, else the framework's. */
    fun create(playServices: Boolean, looper: Looper, clock: PlatformClock): LocationSource
}

fun interface PowerState {
    fun batterySaver(): Boolean
}

/** The latest exit of this app's process after a time (API 30 and later), or null (alerts.md 3.5). */
fun interface ExitInfoReader {
    fun latest(sinceMs: Long): LastExit?
}

/** `Service.startForeground` with the type of the service, the first thing the service does (alerts.md 3.5 step 1). */
fun interface ForegroundStarter {
    /** @throws RuntimeException `ForegroundServiceStartNotAllowedException`, `SecurityException` or `IllegalStateException` when Android refuses. */
    fun start(service: Service, id: Int, notification: Notification, type: Int)
}

class DataDirs(val dataDir: File, val dbDir: File, val roots: List<File>)

/** Everything a test may replace. [real] is what the app runs with. */
data class RuntimeSeams(
    val clock: PlatformClock,
    val engine: EngineLoop,
    val scheduler: Scheduler,
    val playServices: PlayServicesCheck,
    val sources: SourceFactory,
    /** The network for pictures; null means no pictures are ever fetched. */
    val http: HttpSource?,
    val picturePool: Executor,
    val ids: IdSource,
    val power: PowerState,
    val exits: ExitInfoReader,
    val foreground: ForegroundStarter,
    /** Null means the files of [dirs]. */
    val loader: WorldLoader?,
    val dirs: DataDirs,
    val canResolve: ((Intent) -> Boolean)? = null,
    /** Asks Android for the foreground service; throws when Android refuses (a test makes it throw). */
    val serviceStarter: (Context, Intent) -> Unit = { c, i -> ContextCompat.startForegroundService(c, i) },
    /** The silence timer (alerts.md 8.3); null means one on [scheduler], which only a test uses. */
    val wakeTimer: WakeTimer? = null,
) {
    companion object {
        fun real(context: Context): RuntimeSeams {
            val thread = EngineThread()
            val db = context.getDatabasePath("meSQLite.db").parentFile!!
            return RuntimeSeams(
                clock = SystemPlatformClock,
                engine = thread,
                scheduler = thread.scheduler(),
                playServices = PlayServicesCheck.real(context),
                sources = SourceFactory { playServices, looper, clock ->
                    if (playServices) FusedLocationSource(context, looper, clock) else FrameworkLocationSource(context, looper, clock)
                },
                http = UrlConnectionHttpSource(),
                picturePool = Executors.newFixedThreadPool(2) { r -> Thread(r, "ir-alerts-picture").also { it.isDaemon = true } },
                ids = IdSource(),
                power = PowerState { (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isPowerSaveMode },
                exits = ExitInfoReader { since -> latestExit(context, since) },
                foreground = ForegroundStarter { service, id, n, type -> ServiceCompat.startForeground(service, id, n, type) },
                loader = null,
                dirs = DataDirs(File(context.noBackupFilesDir, "data"), db, listOf(context.noBackupFilesDir, context.filesDir, db)),
                wakeTimer = AlarmWakeTimer(context),
            )
        }

        private fun latestExit(context: Context, sinceMs: Long): LastExit? {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            val exits = am.getHistoricalProcessExitReasons(context.packageName, 0, 16).map { ExitEntry(it.processName, it.timestamp, it.reason) }
            return ExitReasons.newest(exits, context.packageName, sinceMs)
        }
    }
}

/**
 * The process-wide runtime (alerts.md 3.3): created lazily by whichever of the plugin, the service and the receivers runs
 * first. Everything that touches the store, the engine or the loaded data runs on [seams]`.engine`.
 */
class AlertRuntime private constructor(val context: Context, val seams: RuntimeSeams) {
    val store = AlertStore(context)
    val config = AlertConfig(store)

    /** The clocks; the debug hooks wrap them with an offset. */
    @Volatile
    var clock: PlatformClock = seams.clock

    val engineLoop: EngineLoop get() = seams.engine
    val scheduler: Scheduler get() = seams.scheduler

    /** The silence timer: an alarm that counts deep sleep and wakes the phone (alerts.md 8.3). */
    val wakeTimer: WakeTimer = seams.wakeTimer ?: SchedulerWakeTimer(seams.scheduler, seams.engine)
    val ids: IdSource get() = seams.ids
    val channels = Channels(context)
    val permissions = PermissionProbe(context, store)
    val tapBook = TapBook(store)
    val startWaiter = StartWaiter(seams.scheduler)
    val allowedRoots = AllowedRoots(seams.dirs.roots)

    @Volatile
    var appVisible: Boolean = false

    private var events: WeakReference<EventSink>? = null

    private val locator = DataLocator(seams.dirs.dataDir, seams.dirs.dbDir, allowedRoots, ActiveJson::parse)
    private val loader: WorldLoader = seams.loader ?: FilesWorldLoader(locator)

    // Engine-thread state.
    private var world: LoadedWorld? = null
    private var engineRef: AlertEngine? = null
    private var flowRef: AlertFlow? = null
    @Volatile
    private var settingsCache: AlertSettings? = null
    val marks = Marks()

    val notifier: Notifier = Notifier(
        context,
        NotificationFactory(context, canResolve = seams.canResolve ?: { intent -> context.packageManager.resolveActivity(intent, 0) != null }),
        channels,
        seams.http?.let { RuntimePictureSource(it, this) },
        seams.picturePool,
        namesOnLockScreen = { settings().showNamesOnLockScreen },
    ) { diag(it) }

    val actions = AlertActions(
        store,
        notifier,
        seams.ids,
        { world?.directory },
        { marks },
        { type, placeIds, wallMs -> engineRef?.onAction(type, placeIds, wallMs) ?: noEngine(type) },
        canMarkVisited = { config.canMarkVisited() },
        markAccount = { config.markAccount() },
    )

    val controller = ExploreController(this)

    private fun noEngine(type: ActionType): List<StateOp> {
        if (type == ActionType.NOT_NOW) diag("snooze_no_engine")
        return emptyList()
    }

    /** The settings `configure` stored (cached until `configure` runs again). */
    fun settings(): AlertSettings = settingsCache ?: config.settings().also { settingsCache = it }

    fun settingsChanged() {
        settingsCache = null
    }

    val engine: AlertEngine? get() = engineRef
    val flow: AlertFlow? get() = flowRef
    val loadedWorld: LoadedWorld? get() = world

    /** One short code in the diagnostics ring. Never a position, a place id or a path. */
    fun diag(code: String, detail: String = "") {
        try {
            store.diag(clock.wallMs(), code, detail)
        } catch (e: RuntimeException) {
            // The diagnostics ring must never be the thing that fails.
        }
    }

    fun setEvents(sink: EventSink?) {
        events = sink?.let { WeakReference(it) }
    }

    fun events(): EventSink? = events?.get()

    fun emitOutbox() {
        events()?.outboxChanged(store.pendingCount())
    }

    // ---- the data (alerts.md 5.3, engine thread) ----

    /**
     * The loaded data, loaded now when there is none or when `force` (the service re-reads the pointer at each wake). The told
     * places and the marks are read from the store and the engine is built (or reloaded) over them.
     *
     * @throws DataException
     */
    fun ensureLoaded(force: Boolean = false): LoadedWorld {
        world?.let { if (!force) return it }
        val fresh = loader.load(config.storedDataFiles())
        install(fresh)
        return fresh
    }

    /** Takes data the plugin has just opened (`setDataFiles`). */
    fun install(fresh: LoadedWorld) {
        val old = world
        world = fresh
        rebuildMarks(fresh.directory)
        val s = config.settings()
        settingsCache = s
        val state = store.loadEngineState()
        val e = engineRef
        if (e == null) {
            val created = AlertEngine(EngineParts(fresh.index, fresh.directory, marks, s, state))
            engineRef = created
            flowRef = AlertFlow(created, store, notifier, seams.ids, { settings() }, { appVisible }, { config.canMarkVisited() }) { id, model -> events()?.alertShown(id, model) ?: false }
        } else {
            e.reload(fresh.index, fresh.directory, marks, s, state)
        }
        if (old != null && old !== fresh) old.close()
    }

    private fun rebuildMarks(directory: PlaceDirectory) {
        val ids = store.markIds()
        marks.setFromIds(MarkKind.VISITED, ids.visited, directory)
        marks.setFromIds(MarkKind.WANTED, ids.wanted, directory)
        marks.setFromIds(MarkKind.HIDDEN, ids.hidden, directory)
    }

    /** Opens exactly the files the page named in `setDataFiles` (the pointer is not consulted). @throws DataException */
    fun openStored(s: StoredDataFiles): LoadedWorld =
        seams.loader?.load(s)
            ?: FilesWorldLoader.open(DataLoader.load(DataFiles(File(s.pointsPath), File(s.placesPath), s.dataVersion, s.contentHash, null, DataFiles.Source.STORED)))

    /** Told places and the rate log were cleared in the store: the engine starts again from nothing (marks and settings stay). */
    fun clearEngineState() {
        val w = world ?: return
        engineRef?.reload(w.index, w.directory, marks, settings(), PersistedEngineState())
    }

    /** Closes the loaded data so the next use loads it again (the files were replaced or removed). The engine keeps its told places. */
    fun forgetWorld() {
        world?.close()
        world = null
    }

    /** The settings or the marks changed: rebuild the in-memory marks and empty the engine's caches (it keeps the told places). */
    fun reloadEngine() {
        val w = world ?: return
        rebuildMarks(w.directory)
        engineRef?.reload(w.index, w.directory, marks, config.settings().also { settingsCache = it })
    }

    /** The reader and the writer of the place directory for the picture fetch of the current data. */
    fun photoBase(): String? = world?.photoBase

    // ---- the service ----

    /** Asks Android for the foreground service. @throws RuntimeException when Android refuses. */
    fun startService(action: String) {
        val intent = Intent(action).setClassName(context.packageName, Intents.SERVICE_CLASS)
        seams.serviceStarter(context, intent)
    }

    companion object {
        @Volatile
        private var instance: AlertRuntime? = null

        fun get(context: Context): AlertRuntime =
            instance ?: synchronized(this) {
                instance ?: AlertRuntime(context.applicationContext, RuntimeSeams.real(context.applicationContext)).also { instance = it }
            }

        /** A runtime over the given seams, replacing any earlier one. For tests. */
        fun installForTest(context: Context, seams: RuntimeSeams): AlertRuntime =
            synchronized(this) {
                instance?.release()
                AlertRuntime(context.applicationContext, seams).also { instance = it }
            }

        fun resetForTest() {
            synchronized(this) {
                instance?.release()
                instance = null
            }
        }
    }

    private fun release() {
        controller.releaseForTest()
        world?.close()
        world = null
        store.close()
    }
}

/**
 * The pictures of alerts: a fetcher over the current photo base and the configured User-Agent, built for each fetch (it is
 * only a few fields), which does nothing when the person turned pictures off.
 */
class RuntimePictureSource(private val http: HttpSource, private val rt: AlertRuntime) : PictureSource<Bitmap> {
    override fun fetch(model: AlertModel): PictureResult<Bitmap> {
        if (!rt.settings().pictures) return PictureResult.Skipped("pictures_off")
        val config = PictureConfig(rt.photoBase(), rt.config.userAgent(), if (DebugBuild.ENABLED) setOf("10.0.2.2") else emptySet())
        return PictureFetcher(http, BitmapPictureComposer(), { System.nanoTime() / 1_000_000 }, config).fetch(model)
    }
}
