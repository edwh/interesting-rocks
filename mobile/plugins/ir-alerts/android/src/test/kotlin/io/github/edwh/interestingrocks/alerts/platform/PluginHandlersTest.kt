package io.github.edwh.interestingrocks.alerts.platform

import android.Manifest
import android.content.ComponentName
import android.content.Intent
import android.provider.Settings
import io.github.edwh.interestingrocks.alerts.engine.AlertSettings
import io.github.edwh.interestingrocks.alerts.engine.Units
import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** What a call was answered with. */
class CapturedReply : CallReply {
    var resolved: JSONObject? = null
    var done = false
    var code: String? = null
    var message: String? = null

    override fun resolve(json: JSONObject?) {
        done = true
        resolved = json
    }

    override fun reject(code: String, message: String) {
        done = true
        this.code = code
        this.message = message
    }
}

/** Each method of the plugin, through its handler with plain JSON arguments (alerts.md 2.2 and 8). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PluginHandlersTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private lateinit var rig: ServiceRig
    private lateinit var h: PluginHandlers
    private val vibrated = ArrayList<List<Long>>()
    private var canVibrate = true
    private val rationale = HashSet<String>()

    @Before
    fun setUp() {
        rig = ServiceRig()
        h = handlers()
    }

    @After
    fun tearDown() {
        AlertRuntime.resetForTest()
    }

    private fun handlers(r: ServiceRig = rig) =
        PluginHandlers(r.rt, 34, rationale = { it in rationale }, vibrate = { vibrated.add(it.toList()) }, canVibrate = { canVibrate })

    private fun args(json: String = "{}") = JsonArgs(JSONObject(json))

    private fun <T> run(f: (CapturedReply) -> T): CapturedReply = CapturedReply().also { f(it) }

    private fun CapturedReply.ok(): JSONObject {
        assertNull("rejected with $code: $message", code)
        assertTrue(done)
        return resolved ?: JSONObject()
    }

    private fun CapturedReply.rejected(expected: String) {
        assertEquals("$message", expected, code)
    }

    private val goodSettings = """{"layerKeys":["wells"],"highlightsOnly":false,"onlyUnvisited":true,"nearness":"wide","buzz":"sound",
        "quietHours":{"enabled":false,"startMin":1320,"endMin":420},"includeVehicles":false,"units":"km","showNamesOnLockScreen":false,
        "pictures":false,"autoStopHours":8}"""

    /** `canMark` null leaves the field out, as an app from before decision I-25 does; signed in (true) by default. */
    private fun configureArgs(settings: String = goodSettings, disclosure: Int = 1, agent: String = "InterestingRocks/1.0", canMark: Boolean? = true, account: String? = null): JsonArgs {
        val mark = if (canMark == null) "" else ",\"canMarkVisited\":$canMark"
        val acct = if (account == null) "" else ",\"markAccount\":\"$account\""
        return args("""{"settings":$settings,"disclosureVersion":$disclosure,"userAgent":"$agent"$mark$acct}""")
    }

    // ---- getCapabilities ----

    @Test
    fun `RB-PLG-01 capabilities describe this phone and this build REQ-12`() {
        val c = run { h.getCapabilities(it) }.ok()
        assertEquals("android", c.getString("platform"))
        assertTrue(c.getBoolean("backgroundService"))
        assertTrue(c.getBoolean("nativeNotifications"))
        assertTrue(c.getBoolean("canBuzz"))
        assertTrue(c.getBoolean("playServices"))
        assertEquals("only a debug build says so", io.github.edwh.interestingrocks.alerts.debug.DebugBuild.ENABLED, c.getBoolean("debug"))
        assertEquals(1, c.getInt("pluginVersion"))
        assertEquals("the policy version, 2 since the driving latch", 2, c.getInt("engineVersion"))
        assertEquals(34, c.getInt("sdkInt"))
    }

    @Test
    fun `RB-PLG-02 capabilities say no Play services and no vibrator when there are none REQ-12`() {
        rig.playServices = false
        canVibrate = false
        val c = run { h.getCapabilities(it) }.ok()
        assertFalse(c.getBoolean("playServices"))
        assertFalse(c.getBoolean("canBuzz"))
    }

    // ---- permissions ----

    @Test
    fun `RB-PLG-03 permissions with everything granted are granted, precise and on, with a health for each channel REQ-12`() {
        val p = run { h.checkPermissions(it) }.ok()
        assertEquals("granted", p.getString("notifications"))
        assertEquals("precise", p.getString("location"))
        assertTrue(p.getBoolean("locationServices"))
        val ch = p.getJSONObject("channels")
        assertEquals(setOf("status", "buzz", "sound", "quiet", "attention"), ch.keys().asSequence().toSet())
        assertEquals("missing", ch.getString("buzz"))
        rig.rt.notifier.ensureChannels()
        assertEquals("ok", run { h.checkPermissions(it) }.ok().getJSONObject("channels").getString("buzz"))
    }

    @Test
    fun `RB-PLG-04 location never asked is prompt, asked and refused for good is denied, asked and explainable is prompt-with-rationale REQ-12`() {
        rig.denyLocation()
        assertEquals("prompt", run { h.checkPermissions(it) }.ok().getString("location"))
        rig.rt.permissions.markAsked(PermissionProbe.LOCATION)
        assertEquals("denied", run { h.checkPermissions(it) }.ok().getString("location"))
        rationale.add(Manifest.permission.ACCESS_FINE_LOCATION)
        assertEquals("prompt-with-rationale", run { h.checkPermissions(it) }.ok().getString("location"))
    }

    @Test
    fun `RB-PLG-05 only the coarse permission is approximate REQ-12`() {
        shadowOf(rig.context).denyPermissions(Manifest.permission.ACCESS_FINE_LOCATION)
        assertEquals("approximate", run { h.checkPermissions(it) }.ok().getString("location"))
    }

    @Test
    fun `RB-PLG-06 seeing a permission held records that it was asked, so a later loss is denied and not prompt REQ-12`() {
        run { h.checkPermissions(it) }.ok()
        assertEquals("1", rig.meta("asked_location"))
        rig.denyLocation()
        assertEquals("denied", run { h.checkPermissions(it) }.ok().getString("location"))
    }

    @Test
    fun `RB-PLG-07 notifications switched off are denied, and location services off are reported REQ-12`() {
        shadowOf(rig.nm).setNotificationsEnabled(false)
        shadowOf(rig.lm).setLocationEnabled(false)
        val p = run { h.checkPermissions(it) }.ok()
        assertEquals("denied", p.getString("notifications"))
        assertFalse(p.getBoolean("locationServices"))
        assertEquals("blocked", p.getJSONObject("channels").getString("buzz"))
    }

    @Test
    fun `RB-PLG-08 the aliases to ask for are marked asked first, and a refusal for good is never asked again REQ-12`() {
        rig.denyLocation()
        assertEquals(listOf("fineLocation", "coarseLocation"), h.aliasesToRequest(wantNotifications = false, wantLocation = true))
        assertEquals("1", rig.meta("asked_location"))
        assertEquals(emptyList<String>(), h.aliasesToRequest(wantNotifications = false, wantLocation = true))
    }

    // ---- openSettings ----

    @Test
    fun `RB-PLG-09 each settings target opens the screen that names it REQ-12`() {
        fun open(json: String): Intent {
            run { h.openSettings(args(json), it) }.ok()
            return shadowOf(rig.context).nextStartedActivity
        }
        assertEquals(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, open("""{"target":"app"}""").action)
        assertEquals(Settings.ACTION_APP_NOTIFICATION_SETTINGS, open("""{"target":"notifications"}""").action)
        assertEquals(Settings.ACTION_LOCATION_SOURCE_SETTINGS, open("""{"target":"location"}""").action)
        assertEquals(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS, open("""{"target":"battery"}""").action)
        val ch = open("""{"target":"channel","channel":"buzz"}""")
        assertEquals(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS, ch.action)
        assertEquals(Channels.idOf(ChannelKey.BUZZ), ch.getStringExtra(Settings.EXTRA_CHANNEL_ID))
        assertEquals(rig.context.packageName, ch.getStringExtra(Settings.EXTRA_APP_PACKAGE))
    }

    @Test
    fun `RB-PLG-10 an unknown settings target is a bad argument and opens nothing REQ-12`() {
        run { h.openSettings(args("""{"target":"wifi"}"""), it) }.rejected("BAD_ARGUMENT")
        run { h.openSettings(args("{}"), it) }.rejected("BAD_ARGUMENT")
        assertNull(shadowOf(rig.context).nextStartedActivity)
    }

    // ---- configure ----

    @Test
    fun `RB-PLG-11 configure stores the settings, the disclosure version and the user agent, and they take effect REQ-12`() {
        run { h.configure(configureArgs(), it) }.ok().let { assertTrue(it.getBoolean("stored")) }
        val s = rig.rt.settings()
        assertEquals(Units.KM, s.units)
        assertEquals(8, s.autoStopHours)
        assertEquals(listOf("wells"), s.layerKeys)
        assertEquals(1, rig.rt.config.disclosureVersion())
        assertEquals("InterestingRocks/1.0", rig.rt.config.userAgent())
    }

    @Test
    fun `RB-PLG-11b configure stores whether Mark visited is allowed (I-25), and an app that does not say is not allowed REQ-12 REQ-09`() {
        assertFalse(rig.rt.config.canMarkVisited())
        run { h.configure(configureArgs(canMark = true), it) }.ok()
        assertTrue(rig.rt.config.canMarkVisited())
        run { h.configure(configureArgs(canMark = false), it) }.ok()
        assertFalse(rig.rt.config.canMarkVisited())
        run { h.configure(configureArgs(canMark = true), it) }.ok()
        run { h.configure(configureArgs(canMark = null), it) }.ok()
        assertFalse(rig.rt.config.canMarkVisited())
    }

    @Test
    fun `RB-PLG-11c configure keeps the account the visits are marked for only while marking is allowed, and refuses one that is not a short text REQ-12 REQ-09`() {
        assertNull(rig.rt.config.markAccount())
        run { h.configure(configureArgs(canMark = true, account = "sync-a"), it) }.ok()
        assertEquals("sync-a", rig.rt.config.markAccount())
        run { h.configure(configureArgs(canMark = true, account = "sync-b"), it) }.ok()
        assertEquals("sync-b", rig.rt.config.markAccount())
        run { h.configure(configureArgs(canMark = false, account = "sync-b"), it) }.ok()
        assertNull(rig.rt.config.markAccount())
        run { h.configure(configureArgs(canMark = true, account = "sync-a"), it) }.ok()
        run { h.configure(configureArgs(canMark = true), it) }.ok()
        assertNull(rig.rt.config.markAccount())
        run { h.configure(configureArgs(canMark = true, account = "x".repeat(201)), it) }.rejected("BAD_ARGUMENT")
    }

    @Test
    fun `RB-PLG-11d switching names off the lock screen takes down the alerts already showing, and nothing else does REQ-12 REQ-14`() {
        val nm = rig.context.getSystemService(android.app.NotificationManager::class.java)
        rig.rt.notifier.ensureChannels()
        fun post(tag: String?, id: Int) = nm.notify(tag, id, android.app.Notification.Builder(rig.context, Channels.idOf(ChannelKey.BUZZ)).setSmallIcon(android.R.drawable.ic_dialog_info).build())
        run { h.configure(configureArgs("""{"showNamesOnLockScreen":true}"""), it) }.ok()
        post(NotificationIds.alertTag("1a2b3c4d"), NotificationIds.ALERT)
        post(NotificationIds.SUMMARY_TAG, NotificationIds.SUMMARY)
        post(null, NotificationIds.STATUS)
        run { h.configure(configureArgs("""{"showNamesOnLockScreen":true}"""), it) }.ok()
        assertEquals(3, nm.activeNotifications.size)
        run { h.configure(configureArgs("""{"showNamesOnLockScreen":false}"""), it) }.ok()
        assertEquals(listOf(NotificationIds.STATUS), nm.activeNotifications.map { it.id })
    }

    @Test
    fun `RB-PLG-12 configure can be repeated REQ-12`() {
        repeat(2) { run { h.configure(configureArgs(), it) }.ok() }
        assertEquals(8, rig.rt.settings().autoStopHours)
    }

    @Test
    fun `RB-PLG-13 more than 64 layer keys is a bad argument and stores nothing REQ-12`() {
        val keys = (1..65).joinToString(",") { "\"k$it\"" }
        run { h.configure(configureArgs("""{"layerKeys":[$keys]}"""), it) }.rejected("BAD_ARGUMENT")
        assertNull(rig.meta("settings_json"))
    }

    @Test
    fun `RB-PLG-14 quiet hours outside 0 to 1439 are a bad argument REQ-12`() {
        run { h.configure(configureArgs("""{"quietHours":{"enabled":true,"startMin":1440,"endMin":420}}"""), it) }.rejected("BAD_ARGUMENT")
        run { h.configure(configureArgs("""{"quietHours":{"enabled":true,"startMin":-1,"endMin":420}}"""), it) }.rejected("BAD_ARGUMENT")
        run { h.configure(configureArgs("""{"quietHours":{"enabled":true,"startMin":0,"endMin":1439}}"""), it) }.ok()
    }

    @Test
    fun `RB-PLG-15 configure needs the settings, a disclosure version and an agent REQ-12`() {
        run { h.configure(args("""{"disclosureVersion":1,"userAgent":"x"}"""), it) }.rejected("BAD_ARGUMENT")
        run { h.configure(args("""{"settings":{},"userAgent":"x"}"""), it) }.rejected("BAD_ARGUMENT")
        run { h.configure(args("""{"settings":{},"disclosureVersion":1}"""), it) }.rejected("BAD_ARGUMENT")
        run { h.configure(args("""{"settings":{},"disclosureVersion":-1,"userAgent":"x"}"""), it) }.rejected("BAD_ARGUMENT")
    }

    // ---- setMarks ----

    @Test
    fun `RB-PLG-16 setMarks replaces, adds and removes in that order and answers the counts REQ-12`() {
        val r = run { h.setMarks(args("""{"replace":{"visited":["a","b"],"wanted":["c"]},"add":{"hidden":["d"],"visited":["e"]},"remove":{"visited":["a"]}}"""), it) }.ok()
        assertEquals(2, r.getInt("visited"))
        assertEquals(1, r.getInt("wanted"))
        assertEquals(1, r.getInt("hidden"))
    }

    @Test
    fun `RB-PLG-17 setMarks with a replace can be repeated, and bad ids are refused REQ-12`() {
        repeat(2) { run { h.setMarks(args("""{"replace":{"visited":["a"]}}"""), it) }.ok().let { r -> assertEquals(1, r.getInt("visited")) } }
        run { h.setMarks(args("""{"replace":{"visited":[1,2]}}"""), it) }.rejected("BAD_ARGUMENT")
        run { h.setMarks(args("""{"replace":{"visited":"a"}}"""), it) }.rejected("BAD_ARGUMENT")
    }

    @Test
    fun `RB-PLG-18 marks set while the data is loaded reach the engine's own marks REQ-12`() {
        rig.rt.ensureLoaded()
        run { h.setMarks(args("""{"replace":{"visited":["wells-a"]}}"""), it) }.ok()
        assertTrue(rig.rt.marks.has(io.github.edwh.interestingrocks.alerts.engine.MarkKind.VISITED, 1))
    }

    // ---- start and stop ----

    private fun configured() {
        run { h.configure(configureArgs(), it) }.ok()
    }

    @Test
    fun `RB-PLG-19 start refuses while the app is not visible REQ-12`() {
        configured()
        rig.rt.appVisible = false
        run { h.start(it) }.rejected("NOT_VISIBLE")
        assertTrue(rig.startRequests.isEmpty())
    }

    @Test
    fun `RB-PLG-20 start refuses until the disclosure was accepted REQ-12`() {
        rig.rt.appVisible = true
        run { h.start(it) }.rejected("DISCLOSURE_REQUIRED")
        run { h.configure(configureArgs(disclosure = 0), it) }.ok()
        run { h.start(it) }.rejected("DISCLOSURE_REQUIRED")
    }

    @Test
    fun `RB-PLG-21 start refuses each missing thing with its code and never asks Android for the service REQ-12`() {
        configured()
        rig.rt.appVisible = true
        shadowOf(rig.nm).setNotificationsEnabled(false)
        run { h.start(it) }.rejected("NOTIFICATIONS_NOT_ALLOWED")
        shadowOf(rig.nm).setNotificationsEnabled(true)
        shadowOf(rig.context).denyPermissions(Manifest.permission.ACCESS_FINE_LOCATION)
        run { h.start(it) }.rejected("LOCATION_NOT_PRECISE")
        rig.denyLocation()
        run { h.start(it) }.rejected("LOCATION_NOT_ALLOWED")
        shadowOf(rig.context).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        shadowOf(rig.lm).setLocationEnabled(false)
        run { h.start(it) }.rejected("LOCATION_SERVICES_OFF")
        shadowOf(rig.lm).setLocationEnabled(true)
        rig.rt.forgetWorld()
        rig.loaderFail = DataException(DataProblem.MISSING, "missing")
        run { h.start(it) }.rejected("DATA_NOT_READY")
        rig.loaderFail = DataException(DataProblem.MISMATCH, "content_hash")
        run { h.start(it) }.rejected("DATA_MISMATCH")
        rig.loaderFail = DataException(DataProblem.UNSUPPORTED, "magic")
        run { h.start(it) }.rejected("DATA_UNSUPPORTED")
        assertTrue(rig.startRequests.isEmpty())
    }

    @Test
    fun `RB-PLG-22 start asks for the service and answers with the running status once it runs REQ-12`() {
        configured()
        rig.rt.appVisible = true
        val reply = CapturedReply()
        h.start(reply)
        assertFalse("not answered until the service runs", reply.done)
        assertEquals(Intents.ACTION_START, rig.startRequests.single().action)
        assertEquals(ComponentName(rig.context.packageName, Intents.SERVICE_CLASS), rig.startRequests.single().component)
        rig.startService()
        val s = reply.ok()
        assertEquals("running", s.getString("state"))
        assertTrue(s.isNull("pausedReason"))
        assertEquals(2, s.getInt("engineVersion"))
    }

    @Test
    fun `RB-PLG-23 start that is not answered in five seconds is START_TIMEOUT REQ-12`() {
        configured()
        rig.rt.appVisible = true
        val reply = CapturedReply()
        h.start(reply)
        rig.scheduler.advance(4_999)
        assertFalse(reply.done)
        rig.scheduler.advance(1)
        reply.rejected("START_TIMEOUT")
    }

    @Test
    fun `RB-PLG-24 start that Android refuses is START_REFUSED and leaves nothing waiting REQ-12`() {
        configured()
        rig.rt.appVisible = true
        rig.startRefused = IllegalStateException("background start not allowed")
        run { h.start(it) }.rejected("START_REFUSED")
        rig.scheduler.advance(10_000)
    }

    @Test
    fun `RB-PLG-25 start while already running answers the status at once and starts nothing REQ-12`() {
        configured()
        rig.rt.appVisible = true
        h.start(CapturedReply())
        rig.startService()
        val before = rig.startRequests.size
        assertEquals("running", run { h.start(it) }.ok().getString("state"))
        assertEquals(before, rig.startRequests.size)
    }

    @Test
    fun `RB-PLG-26 start that pauses on the way is answered with the code that names the pause REQ-12`() {
        configured()
        rig.rt.appVisible = true
        val reply = CapturedReply()
        h.start(reply)
        rig.source.failWith = SecurityException("revoked")
        rig.startService()
        reply.rejected("LOCATION_NOT_ALLOWED")
    }

    @Test
    fun `RB-PLG-27 stop resolves with the off status, and can be repeated REQ-12`() {
        configured()
        rig.startService()
        assertEquals("off", run { h.stop(it) }.ok().getString("state"))
        assertEquals("off", run { h.stop(it) }.ok().getString("state"))
        assertEquals(1, rig.source.stopped)
    }

    @Test
    fun `RB-PLG-28 getStatus gives every field of the status, with null for what is unknown REQ-12`() {
        val s = run { h.status(it) }.ok()
        assertEquals("off", s.getString("state"))
        for (k in listOf("pausedReason", "startedAtMs", "lastFixAtMs", "lastAlertAtMs", "watching", "lastExit")) {
            assertTrue("$k is present and null", s.has(k) && s.isNull(k))
        }
        assertEquals(0, s.getJSONArray("warnings").length())
        assertEquals(2, s.getInt("engineVersion"))
        assertFalse(s.getBoolean("quietForSpeed"))
    }

    @Test
    fun `RB-PLG-46 the status carries quietForSpeed while the engine is quiet for speed, across a coarse fix, until 80 m are walked REQ-12 REQ-21`() {
        configured() // fast travel not allowed
        rig.startService()
        fun quiet() = run { h.status(it) }.ok().getBoolean("quietForSpeed")
        assertFalse("no position yet", quiet())
        driveIn(560.0) // to 300 m south of the well: the latch is on
        assertTrue("driving", quiet())
        assertTrue("the page was told", rig.events.statuses.last().quietForSpeed)
        rig.source.deliver(rig.fix(25000, 235.0, accuracy = 500.0, speed = 13.0))
        assertTrue("a coarse fix leaves it", quiet())
        // parked, then walking towards the well at 1.5 m/s: the walk can begin at k = 2 (its smoothed speed still over the
        // gate); 75 m from there at k = 12, 82.5 m at k = 13
        for (k in 2..12) {
            rig.source.deliver(rig.fix(20000L + 5000L * k, 300.0 - 7.5 * k, accuracy = 10.0, speed = 1.5))
            assertTrue("k=$k", quiet())
        }
        rig.source.deliver(rig.fix(85000, 300.0 - 7.5 * 13, accuracy = 10.0, speed = 1.5))
        assertFalse("80 m walked", quiet())
        assertFalse("the page was told", rig.events.statuses.last().quietForSpeed)
        // walking on into the well's radius, it is told
        var k = 14
        while (rig.alertNotifications().isEmpty() && k < 40) {
            rig.source.deliver(rig.fix(20000L + 5000L * k, 300.0 - 7.5 * k, accuracy = 10.0, speed = 1.5))
            k++
        }
        assertEquals(1, rig.alertNotifications().size)
        // stopped: never quiet
        run { h.stop(it) }.ok()
        assertFalse(quiet())
    }

    /** 13 m/s towards the well for 20 s, a fix every 5 s, ending 260 m on from [from]: latched on the look at t = 20 s (trips.md 6.2). */
    private fun driveIn(from: Double) {
        for (k in 0..4) rig.source.deliver(rig.fix(5000L * k, from - 65 * k, accuracy = 10.0, speed = 13.0))
    }

    /** Latched 125 m south of the well, then two slow fixes: the smoothed speed is 4 m/s, under the gate; the latch alone holds. */
    private fun latchedSlow() {
        driveIn(385.0)
        rig.source.deliver(rig.fix(25000, 120.0, accuracy = 10.0, speed = 1.0))
        rig.source.deliver(rig.fix(30000, 115.0, accuracy = 10.0, speed = 1.0))
    }

    @Test
    fun `RB-PLG-47 the switch changed while the driving line shows is told to the page at once with no fix, both ways (review 5 L5) REQ-12 REQ-21`() {
        configured()
        rig.startService()
        fun quiet() = run { h.status(it) }.ok().getBoolean("quietForSpeed")
        latchedSlow()
        assertTrue(quiet())
        val before = rig.events.statuses.size
        // "Quiet when I am driving" turned off
        run { h.configure(configureArgs(settings = goodSettings.replace("\"includeVehicles\":false", "\"includeVehicles\":true")), it) }.ok()
        assertFalse(quiet())
        assertTrue("the page was told", rig.events.statuses.size > before)
        assertFalse(rig.events.statuses.last().quietForSpeed)
        // and on again: the drive is still known
        configured()
        assertTrue(quiet())
        assertTrue(rig.events.statuses.last().quietForSpeed)
    }

    @Test
    fun `RB-PLG-48 Stop and Start while latched empty the driving state, so the line is off at the start and the next place is told (review 5 L5) REQ-12 REQ-21`() {
        configured()
        rig.startService()
        fun quiet() = run { h.status(it) }.ok().getBoolean("quietForSpeed")
        latchedSlow()
        assertTrue(quiet())
        run { h.stop(it) }.ok()
        rig.startService()
        assertFalse("worked out again at the start", quiet())
        assertFalse("the page was told", rig.events.statuses.last().quietForSpeed)
        rig.source.deliver(rig.fix(150000, 60.0, accuracy = 10.0, speed = 1.0))
        assertEquals(1, rig.alertNotifications().size)
    }

    // ---- outbox, taps ----

    private fun anAlert(): String {
        rig.startService()
        rig.walkIn()
        return rig.alertNotifications().single().tag!!.removePrefix("alert-")
    }

    private fun visitedOnce(): String {
        val id = anAlert()
        rig.allowMarking() // signed in in the app (I-25)
        ActionHandler.handle(rig.rt, Intent(Intents.ACTION_VISITED, android.net.Uri.parse(Intents.actUri(id, Intents.WHAT_VISITED))))
        return id
    }

    @Test
    fun `RB-PLG-29 drainOutbox gives the rows in order with their snapshot, and the count that remains REQ-12`() {
        val id = visitedOnce()
        val r = run { h.drainOutbox(args(), it) }.ok()
        val rows = r.getJSONArray("rows")
        assertEquals(1, rows.length())
        assertEquals(0, r.getInt("remaining"))
        val row = rows.getJSONObject(0)
        assertEquals("visited", row.getString("action"))
        assertEquals("wells-a", row.getString("placeId"))
        assertEquals(id, row.getString("alertId"))
        assertTrue(row.getString("id").matches(Regex("[0-9a-f-]{36}")))
        assertEquals("The Well", row.getJSONObject("snapshot").getString("name"))
        assertEquals(5150000, row.getJSONObject("snapshot").getInt("lat5"))
    }

    @Test
    fun `RB-PLG-30 drainOutbox keeps to its limit and refuses a limit outside 1 to 500 REQ-12`() {
        visitedOnce()
        run { h.drainOutbox(args("""{"limit":0}"""), it) }.rejected("BAD_ARGUMENT")
        run { h.drainOutbox(args("""{"limit":501}"""), it) }.rejected("BAD_ARGUMENT")
        run { h.drainOutbox(args("""{"limit":1}"""), it) }.ok().let { assertEquals(1, it.getJSONArray("rows").length()) }
    }

    @Test
    fun `RB-PLG-31 ackOutbox removes the rows it names and can be repeated REQ-12`() {
        visitedOnce()
        val id = run { h.drainOutbox(args(), it) }.ok().getJSONArray("rows").getJSONObject(0).getString("id")
        assertEquals(1, run { h.ackOutbox(args("""{"ids":["$id"]}"""), it) }.ok().getInt("acked"))
        assertEquals(0, run { h.ackOutbox(args("""{"ids":["$id"]}"""), it) }.ok().getInt("acked"))
        assertEquals(0, run { h.drainOutbox(args(), it) }.ok().getJSONArray("rows").length())
    }

    @Test
    fun `RB-PLG-32 ackOutbox needs a list of ids REQ-12`() {
        run { h.ackOutbox(args("{}"), it) }.rejected("BAD_ARGUMENT")
        run { h.ackOutbox(args("""{"ids":[1]}"""), it) }.rejected("BAD_ARGUMENT")
    }

    @Test
    fun `RB-PLG-33 takeTaps gives a tapped alert once and ackTap consumes it REQ-12`() {
        val id = anAlert()
        TapRouter(rig.rt).accept(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(Intents.tapUri(id))).putExtra(Intents.EXTRA_TAP_ID, id), warm = false)
        val taps = run { h.takeTaps(it) }.ok().getJSONArray("taps")
        assertEquals(1, taps.length())
        assertEquals("place", taps.getJSONObject(0).getString("kind"))
        assertEquals("wells-a", taps.getJSONObject(0).getJSONArray("placeIds").getString(0))
        assertFalse(taps.getJSONObject(0).getBoolean("navigate"))
        assertTrue(taps.getJSONObject(0).isNull("problem"))
        run { h.ackTap(args("""{"tapId":"$id"}"""), it) }.ok()
        assertEquals(0, run { h.takeTaps(it) }.ok().getJSONArray("taps").length())
        run { h.ackTap(args("""{"tapId":"$id"}"""), it) }.ok()
        run { h.ackTap(args("{}"), it) }.rejected("BAD_ARGUMENT")
    }

    // ---- state, history, diagnostics, buzz ----

    @Test
    fun `RB-PLG-34 applyStateOps stores the operations and loadEngineState reads them back, once however often REQ-12`() {
        val ops = """{"ops":[{"op":"fire","placeId":"p1","firedMs":1000,"rearmMs":5000,"lat5":5150000,"lon5":-100000,"radiusM":60},{"op":"log","atMs":1000}]}"""
        repeat(2) { run { h.applyStateOps(args(ops), it) }.ok() }
        val s = run { h.loadEngineState(it) }.ok()
        assertEquals(1, s.getJSONArray("fired").length())
        assertEquals("p1", s.getJSONArray("fired").getJSONObject(0).getString("placeId"))
        assertEquals(false, s.getJSONArray("fired").getJSONObject(0).getBoolean("left"))
        assertEquals(1, s.getJSONArray("alertLog").length())
    }

    @Test
    fun `RB-PLG-35 one bad operation refuses the whole list REQ-12`() {
        val ops = """{"ops":[{"op":"log","atMs":1000},{"op":"explode","placeId":"p"}]}"""
        run { h.applyStateOps(args(ops), it) }.rejected("BAD_ARGUMENT")
        assertEquals(0, run { h.loadEngineState(it) }.ok().getJSONArray("alertLog").length())
        run { h.applyStateOps(args("{}"), it) }.rejected("BAD_ARGUMENT")
    }

    @Test
    fun `RB-PLG-36 clearHistory empties the told places, the log, the alerts and the diagnostics but not the outbox or the marks REQ-12`() {
        visitedOnce()
        rig.rt.diag("something")
        run { h.clearHistory(it) }.ok()
        assertEquals(0, run { h.loadEngineState(it) }.ok().getJSONArray("fired").length())
        assertEquals(0, run { h.loadEngineState(it) }.ok().getJSONArray("alertLog").length())
        assertEquals(0, run { h.getDiagnostics(it) }.ok().getJSONArray("entries").length())
        assertEquals(1, rig.rt.store.pendingCount())
        assertEquals(1, rig.rt.store.markCounts().visited)
    }

    @Test
    fun `RB-PLG-36b after clearHistory the engine's own copy is empty too, so the place can be told again REQ-12`() {
        anAlert()
        run { h.clearHistory(it) }.ok()
        rig.nm.cancelAll()
        rig.walkIn(10_000_000)
        assertEquals(1, rig.alertNotifications().size)
    }

    @Test
    fun `RB-PLG-37 diagnostics are code and detail only REQ-12`() {
        rig.rt.diag("fgs_refused")
        val e = run { h.getDiagnostics(it) }.ok().getJSONArray("entries")
        assertEquals(1, e.length())
        assertEquals(setOf("atMs", "code", "detail"), e.getJSONObject(0).keys().asSequence().toSet())
        assertEquals("fgs_refused", e.getJSONObject(0).getString("code"))
    }

    @Test
    fun `RB-PLG-38 buzz vibrates with the pattern when the phone can, and does nothing when it cannot REQ-12`() {
        run { h.buzz(args("""{"pattern":[0,250,120,250]}"""), it) }.ok()
        assertEquals(listOf(listOf(0L, 250L, 120L, 250L)), vibrated)
        canVibrate = false
        run { h.buzz(args("""{"pattern":[0,250]}"""), it) }.ok()
        assertEquals(1, vibrated.size)
    }

    @Test
    fun `RB-PLG-39 a buzz pattern that is empty, too long, negative or too slow is a bad argument REQ-12`() {
        run { h.buzz(args("""{"pattern":[]}"""), it) }.rejected("BAD_ARGUMENT")
        run { h.buzz(args("{}"), it) }.rejected("BAD_ARGUMENT")
        run { h.buzz(args("""{"pattern":[0,-5]}"""), it) }.rejected("BAD_ARGUMENT")
        run { h.buzz(args("""{"pattern":[0,60000]}"""), it) }.rejected("BAD_ARGUMENT")
        run { h.buzz(args("""{"pattern":[${(1..21).joinToString(",") { "10" }}]}"""), it) }.rejected("BAD_ARGUMENT")
        assertTrue(vibrated.isEmpty())
    }

    // ---- setDataFiles and the data checks (5.3), over the fixture dataset ----

    private fun withFiles(): Pair<ServiceRig, DataFixtures.Installed> {
        AlertRuntime.resetForTest()
        val root = tmp.newFolder("device")
        val inst = DataFixtures.install(root, writeActive = false)
        val r = ServiceRig(files = inst, filesRoot = root)
        h = handlers(r)
        rig = r
        return r to inst
    }

    private fun filesArgs(inst: DataFixtures.Installed, hash: String = DataFixtures.CONTENT_HASH, version: String = DataFixtures.DATA_VERSION, points: String = inst.pointsFile.path) =
        args("""{"pointsPath":"$points","placesDbPath":"${inst.dbFile.path}","dataVersion":"$version","contentHash":"$hash"}""")

    @Test
    fun `RB-PLG-40 setDataFiles opens both files, checks them together and answers the counts REQ-12`() {
        val (_, inst) = withFiles()
        val r = run { h.setDataFiles(filesArgs(inst), it) }.ok()
        assertTrue(r.getBoolean("ok"))
        assertEquals(DataFixtures.PLACE_COUNT, r.getInt("records"))
        assertEquals(DataFixtures.LAYER_COUNT, r.getInt("layers"))
        assertEquals(DataFixtures.DATA_VERSION, rig.meta("data_version"))
        assertNotNull(rig.rt.loadedWorld)
        run { h.setDataFiles(filesArgs(inst), it) }.ok()
    }

    @Test
    fun `RB-PLG-41 a path outside the app's folders is a bad argument and nothing is stored REQ-12`() {
        val (_, inst) = withFiles()
        run { h.setDataFiles(filesArgs(inst, points = "/etc/passwd"), it) }.rejected("BAD_ARGUMENT")
        run { h.setDataFiles(filesArgs(inst, points = inst.pointsFile.path + "/" + "../".repeat(12) + "etc/passwd"), it) }.rejected("BAD_ARGUMENT")
        run { h.setDataFiles(filesArgs(inst, points = "points/relative.pts"), it) }.rejected("BAD_ARGUMENT")
        assertNull(rig.meta("points_path"))
    }

    @Test
    fun `RB-PLG-42 a content hash that is not the files' is DATA_MISMATCH and nothing is stored REQ-12`() {
        val (_, inst) = withFiles()
        run { h.setDataFiles(filesArgs(inst, hash = "0".repeat(64)), it) }.rejected("DATA_MISMATCH")
        assertNull(rig.meta("data_version"))
    }

    @Test
    fun `RB-PLG-43 a file that is not there is DATA_NOT_READY and a damaged points file is DATA_UNSUPPORTED REQ-12`() {
        val (_, inst) = withFiles()
        val gone = File(inst.dataDir, "points/not-there.pts")
        run { h.setDataFiles(filesArgs(inst, points = gone.path), it) }.rejected("DATA_NOT_READY")
        val bad = File(inst.dataDir, "points/bad.pts")
        bad.writeBytes(ByteArray(200) { 7 })
        run { h.setDataFiles(filesArgs(inst, points = bad.path), it) }.rejected("DATA_UNSUPPORTED")
    }

    @Test
    fun `RB-PLG-44 the service wakes on the pointer when there is one, else on the stored paths REQ-12`() {
        val (_, inst) = withFiles()
        run { h.setDataFiles(filesArgs(inst), it) }.ok()
        rig.rt.forgetWorld()
        assertEquals(DataFixtures.DATA_VERSION, rig.rt.ensureLoaded().dataVersion)
        inst.activeFile.writeText(DataFixtures.activeJson())
        rig.rt.forgetWorld()
        assertEquals(DataFixtures.DATA_VERSION, rig.rt.ensureLoaded(force = true).dataVersion)
    }

    @Test
    fun `RB-PLG-45 with no data told and no pointer the data is missing, and start says DATA_NOT_READY REQ-12`() {
        withFiles()
        run { h.configure(configureArgs(), it) }.ok()
        rig.rt.appVisible = true
        run { h.start(it) }.rejected("DATA_NOT_READY")
    }
}
