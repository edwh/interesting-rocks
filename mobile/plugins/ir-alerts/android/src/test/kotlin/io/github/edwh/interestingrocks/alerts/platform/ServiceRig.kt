package io.github.edwh.interestingrocks.alerts.platform

import android.Manifest
import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.location.LocationManager
import androidx.core.app.ServiceCompat
import androidx.test.core.app.ApplicationProvider
import io.github.edwh.interestingrocks.alerts.engine.AlertModel
import io.github.edwh.interestingrocks.alerts.engine.AlertSettings
import io.github.edwh.interestingrocks.alerts.engine.Fix
import io.github.edwh.interestingrocks.alerts.engine.TestPlace
import io.github.edwh.interestingrocks.alerts.engine.TestWorld
import io.github.edwh.interestingrocks.alerts.engine.TestWorlds
import java.io.File
import java.util.Random
import java.util.concurrent.Executor
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf

/** What the runtime told the page, kept for a test to read. */
class RecordingEvents : EventSink {
    val statuses = ArrayList<ExploreStatus>()
    val outbox = ArrayList<Int>()
    val taps = ArrayList<TapInfo>()
    val shown = ArrayList<Pair<String, AlertModel>>()

    override fun statusChanged(s: ExploreStatus) {
        statuses.add(s)
    }

    override fun outboxChanged(pending: Int) {
        outbox.add(pending)
    }

    override fun notificationTapped(t: TapInfo) {
        taps.add(t)
    }

    /** Whether the page has its `alertShown` listener attached (it attaches it only after its data hand-over). */
    var listening = true

    override fun alertShown(alertId: String, model: AlertModel): Boolean {
        if (listening) shown.add(alertId to model)
        return listening
    }
}

/**
 * A runtime over the real store, notifier, engine and flow, with the doors replaced: a fake clock, a manual scheduler, a
 * fake location source, an inline engine thread and a world of one place (The Well, on layer "wells"). Robolectric
 * supplies the notification manager, the location manager and the service.
 */
class ServiceRig(
    val well: TestPlace = TestPlace(1, "wells-a", 0, 51.5, -1.0, name = "The Well", kind = "Spring"),
    /** What the store holds before the process "starts": a service the system killed, for example. */
    seedMeta: Map<String, String> = emptyMap(),
    /** Real data files (the fixture dataset) instead of the one-place world; then the loader reads the pointer. */
    files: DataFixtures.Installed? = null,
    private val filesRoot: File? = null,
    /** The app's own silence timer, an alarm (Robolectric's alarm manager, on the fake clock), instead of one on [scheduler]. */
    alarms: Boolean = false,
) {
    val context: Application = ApplicationProvider.getApplicationContext()
    val nm: NotificationManager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val lm: LocationManager = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    val clock = FakeClock()
    val source = FakeLocationSource()
    val scheduler = ManualScheduler()
    val events = RecordingEvents()
    val world: TestWorld = TestWorlds.build(listOf(well))

    var playServices = true
    var saver = false
    var exit: LastExit? = null
    var foregroundFail: RuntimeException? = null
    var loaderFail: DataException? = null
    var startRefused: RuntimeException? = null
    val startRequests = ArrayList<Intent>()
    val foregroundCalls = ArrayList<Pair<Int, Int>>()
    val sourceChoices = ArrayList<Boolean>()

    /** The clock the location source was given when the service started. */
    var sourceClock: PlatformClock? = null
    var loads = 0

    val rt: AlertRuntime

    init {
        AlertRuntime.resetForTest()
        context.deleteDatabase(AlertStore.DB_NAME)
        if (seedMeta.isNotEmpty()) AlertStore(context).also { it.putMetaAll(seedMeta); it.close() }
        shadowOf(context).grantPermissions(
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION,
            Manifest.permission.POST_NOTIFICATIONS,
        )
        val tmp = File(context.cacheDir, "rig-data").also { it.mkdirs() }
        val seams = RuntimeSeams(
            clock = clock,
            engine = InlineEngineLoop(),
            scheduler = scheduler,
            playServices = PlayServicesCheck { playServices },
            sources = SourceFactory { ps, _, c ->
                sourceChoices.add(ps)
                sourceClock = c
                source
            },
            http = null,
            picturePool = Executor { it.run() },
            ids = IdSource(Random(11)),
            power = PowerState { saver },
            exits = ExitInfoReader { exit },
            foreground = ForegroundStarter { service, id, n, type ->
                foregroundCalls.add(id to type)
                foregroundFail?.let { throw it }
                ServiceCompat.startForeground(service, id, n, type)
            },
            loader = if (files != null) null else WorldLoader {
                loads++
                loaderFail?.let { throw it }
                LoadedWorld(world.index, world.directory, "test-data", null, 1)
            },
            dirs = if (files != null) DataDirs(files.dataDir, files.dbDir, listOf(filesRoot ?: files.dataDir.parentFile!!)) else DataDirs(File(tmp, "data"), File(tmp, "db"), listOf(tmp)),
            canResolve = { true },
            serviceStarter = { c, i ->
                startRequests.add(i)
                startRefused?.let { throw it }
                androidx.core.content.ContextCompat.startForegroundService(c, i)
            },
            wakeTimer = if (alarms) AlarmWakeTimer(context) { clock.elapsed } else null,
        )
        rt = AlertRuntime.installForTest(context, seams)
        rt.setEvents(events)
        // The app is in the background: an alert is a notification, not a card in the page.
        rt.appVisible = false
    }

    fun settings(s: AlertSettings) {
        rt.config.saveSettings(s, 1, "TestAgent/1")
        rt.settingsChanged()
    }

    /** What the app's `configure` says about "Mark visited" (decision I-25: allowed only while signed in). */
    fun allowMarking(on: Boolean = true) {
        val c = rt.config
        c.saveSettings(c.settings(), c.disclosureVersion(), c.userAgent(), canMarkVisited = on)
    }

    /** Starts the service as the plugin's `start` does, and returns the service with what `onStartCommand` answered. */
    fun startService(action: String? = Intents.ACTION_START): Pair<ExploreService, Int> {
        val intent = if (action == null) null else Intent(action).setClassName(context.packageName, Intents.SERVICE_CLASS)
        val controller = Robolectric.buildService(ExploreService::class.java, intent).create()
        val service = controller.get()
        val answer = service.onStartCommand(intent, 0, 1)
        return service to answer
    }

    fun fix(tMs: Long, southM: Double, accuracy: Double? = 30.0, speed: Double? = 1.4) =
        Fix(clock.wall + tMs, clock.elapsed + tMs, TestWorlds.northBy(well.lat, -southM), well.lon, accuracy, speed, 0)

    /** Two fixes inside the radius, which alerts on the second. Returns the alert id's notification tag, or null. */
    fun walkIn(fromMs: Long = 0) {
        source.deliver(fix(fromMs, 60.0))
        source.deliver(fix(fromMs + 5000, 55.0))
    }

    fun active() = nm.activeNotifications.toList()

    fun activeById(id: Int) = nm.activeNotifications.filter { it.id == id && it.tag == null }

    fun title(n: Notification): String = n.extras.getCharSequence(Notification.EXTRA_TITLE).toString()

    fun text(n: Notification): String = n.extras.getCharSequence(Notification.EXTRA_TEXT).toString()

    fun alertNotifications() = nm.activeNotifications.filter { it.id == NotificationIds.ALERT && (it.tag ?: "").startsWith("alert-") }

    fun meta(key: String): String? = rt.store.getMeta(key)

    fun locationSwitch(on: Boolean) {
        shadowOf(lm).setLocationEnabled(on)
        context.sendBroadcast(Intent(LocationManager.MODE_CHANGED_ACTION))
        shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    fun denyLocation() {
        shadowOf(context).denyPermissions(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
    }

    fun foregroundNotification(service: Service) = shadowOf(service).lastForegroundNotification
}
