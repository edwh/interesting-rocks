package io.github.edwh.interestingrocks.alerts.platform

import android.content.ActivityNotFoundException
import android.os.Build
import io.github.edwh.interestingrocks.alerts.debug.DebugBuild
import io.github.edwh.interestingrocks.alerts.engine.Policy
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/** What a plugin call carries, behind a small door so the handlers can be tested without a Capacitor bridge. */
interface CallArgs {
    fun string(key: String): String?

    fun obj(key: String): JSONObject?

    fun array(key: String): JSONArray?

    fun int(key: String): Int?

    fun bool(key: String): Boolean?
}

/** Arguments held in a JSON object: for the debug launch extras and for tests. */
class JsonArgs(private val o: JSONObject) : CallArgs {
    override fun string(key: String): String? = o.opt(key) as? String

    override fun obj(key: String): JSONObject? = o.optJSONObject(key)

    override fun array(key: String): JSONArray? = o.optJSONArray(key)

    override fun int(key: String): Int? = (o.opt(key) as? Number)?.toInt()

    override fun bool(key: String): Boolean? = o.opt(key) as? Boolean
}

/** How a plugin call is answered. `resolve(null)` is an empty answer. */
interface CallReply {
    fun resolve(json: JSONObject? = null)

    fun reject(code: String, message: String)
}

/**
 * The body of every plugin method, as thin glue (alerts.md 3.3): arguments are checked here, the work is handed to the
 * engine thread, and the answer is given from it. No engine rule is decided here. The Capacitor class calls these with
 * adapters over its `PluginCall`; the tests call them with fakes.
 */
class PluginHandlers(
    private val rt: AlertRuntime,
    private val sdkInt: Int = Build.VERSION.SDK_INT,
    /** Whether the system would explain a permission before asking again (needs the activity). */
    private val rationale: (String) -> Boolean = { false },
    /** Vibrates the phone with a pattern of milliseconds, off and on; false when the phone cannot. */
    private val vibrate: (LongArray) -> Unit = {},
    private val canVibrate: () -> Boolean = { false },
) {
    private val engine get() = rt.engineLoop

    private fun onEngine(reply: CallReply, body: () -> Unit) {
        engine.execute {
            try {
                body()
            } catch (e: BadArgument) {
                reply.reject("BAD_ARGUMENT", e.message ?: "bad argument")
            } catch (e: DataException) {
                reply.reject(StartGate.ofData(e.problem).code, e.diagCode)
            } catch (e: Throwable) {
                rt.diag("plugin_error", e.javaClass.simpleName)
                reply.reject("UNAVAILABLE", "the alerts service failed")
            }
        }
    }

    // ---- what the phone can do ----

    fun getCapabilities(reply: CallReply) {
        reply.resolve(
            JSONObject()
                .put("platform", "android")
                .put("backgroundService", true)
                .put("nativeNotifications", true)
                .put("canBuzz", canVibrate())
                .put("playServices", rt.seams.playServices.available())
                .put("debug", DebugBuild.ENABLED)
                .put("pluginVersion", PLUGIN_VERSION)
                .put("engineVersion", Policy.policyVersion)
                .put("sdkInt", sdkInt),
        )
    }

    // ---- permissions ----

    fun permissionState(): PermissionState = rt.permissions.state(rt.notifier.health(), rationale)

    fun checkPermissions(reply: CallReply) {
        onEngine(reply) { reply.resolve(WireJson.permissions(permissionState())) }
    }

    /** Which aliases `requestPermissions` should ask the system for now; the plugin class asks, and marks them asked first. */
    fun aliasesToRequest(wantNotifications: Boolean, wantLocation: Boolean): List<String> {
        val st = permissionState()
        val aliases = PermissionRequests.aliases(wantNotifications, wantLocation, st.notifications, st.location, sdkInt)
        if (PermissionRequests.ALIAS_NOTIFICATIONS in aliases) rt.permissions.markAsked(PermissionProbe.NOTIFICATIONS)
        if (PermissionRequests.ALIAS_FINE in aliases) rt.permissions.markAsked(PermissionProbe.LOCATION)
        return aliases
    }

    fun openSettings(args: CallArgs, reply: CallReply) {
        val target = args.string("target")
        val channel = args.string("channel")?.let { c -> ChannelKey.values().firstOrNull { it.name.equals(c, ignoreCase = true) } }
        val intent = if (target == null) null else SettingsIntents.build(target, channel, rt.context.packageName, sdkInt)
        if (intent == null) return reply.reject("BAD_ARGUMENT", "target must be app, notifications, channel, location or battery")
        try {
            rt.context.startActivity(intent)
        } catch (e: ActivityNotFoundException) {
            // A phone with no such screen (some have no battery list): the app's own page is always there.
            try {
                rt.context.startActivity(SettingsIntents.appDetails(rt.context.packageName))
            } catch (e2: ActivityNotFoundException) {
                return reply.reject("UNAVAILABLE", "the settings cannot be opened")
            }
        }
        reply.resolve()
    }

    // ---- configuration ----

    fun configure(args: CallArgs, reply: CallReply) {
        val settings = args.obj("settings") ?: return reply.reject("BAD_ARGUMENT", "settings is required")
        val disclosure = args.int("disclosureVersion")
        val agent = args.string("userAgent")
        if (disclosure == null || disclosure < 0) return reply.reject("BAD_ARGUMENT", "disclosureVersion must be a whole number")
        if (agent.isNullOrBlank() || agent.length > MAX_USER_AGENT) return reply.reject("BAD_ARGUMENT", "userAgent must be a short, non-empty text")
        try {
            WireJson.checkSettings(settings)
        } catch (e: BadArgument) {
            return reply.reject("BAD_ARGUMENT", e.message ?: "bad settings")
        }
        val parsed = SettingsJson.parse(settings.toString())
        // I-25: "Mark visited" only while the person is signed in; an app that does not say is read as not allowed.
        val canMark = args.bool("canMarkVisited") ?: false
        // I-36: the account the visits are marked for; an opaque sync id, a short text, or none.
        val account = args.string("markAccount")?.takeIf { it.isNotEmpty() }
        if (account != null && (account.length > MAX_MARK_ACCOUNT || account.any { it.isWhitespace() || it.isISOControl() })) {
            return reply.reject("BAD_ARGUMENT", "markAccount must be a short text without spaces")
        }
        onEngine(reply) {
            val named = rt.config.settings().showNamesOnLockScreen
            rt.config.saveSettings(parsed, disclosure, agent, canMark, account)
            if (named && !parsed.showNamesOnLockScreen) rt.notifier.cancelAlerts()
            rt.settingsChanged()
            rt.reloadEngine()
            rt.controller.settingsChanged() // the driving line, worked out again for the new settings (review 5, L5)
            reply.resolve(JSONObject().put("stored", true))
        }
    }

    fun setDataFiles(args: CallArgs, reply: CallReply) {
        val points = args.string("pointsPath")
        val places = args.string("placesDbPath")
        val version = args.string("dataVersion")
        val hash = args.string("contentHash")
        if (points.isNullOrEmpty() || places.isNullOrEmpty() || version.isNullOrEmpty() || hash.isNullOrEmpty()) {
            return reply.reject("BAD_ARGUMENT", "pointsPath, placesDbPath, dataVersion and contentHash are required")
        }
        if (!rt.allowedRoots.allows(points) || !rt.allowedRoots.allows(places)) return reply.reject("BAD_ARGUMENT", "the files must be inside the app's own folders")
        onEngine(reply) {
            val stored = StoredDataFiles(canonical(points), canonical(places), version, hash)
            val world = rt.openStored(stored)
            rt.config.saveDataFiles(stored)
            rt.install(world)
            reply.resolve(JSONObject().put("ok", true).put("records", world.records).put("layers", world.index.layerCount))
        }
    }

    private fun canonical(p: String): String = File(p).canonicalPath

    fun setMarks(args: CallArgs, reply: CallReply) {
        val change = try {
            WireJson.marksChange(JSONObject().also { o ->
                for (k in listOf("replace", "add", "remove")) args.obj(k)?.let { o.put(k, it) }
            })
        } catch (e: BadArgument) {
            return reply.reject("BAD_ARGUMENT", e.message ?: "bad marks")
        }
        onEngine(reply) {
            val counts = rt.store.setMarks(change)
            rt.reloadEngine()
            reply.resolve(JSONObject().put("visited", counts.visited).put("wanted", counts.wanted).put("hidden", counts.hidden))
        }
    }

    // ---- exploring ----

    fun status(reply: CallReply) {
        onEngine(reply) { reply.resolve(WireJson.status(rt.controller.status())) }
    }

    /**
     * Checks everything the service needs, in the order of the set-up screens, then asks Android for the service and waits for
     * `running` (alerts.md 2.2 `start`). Never starts a service the person has not asked for: the page calls it from a tap handler.
     */
    fun start(reply: CallReply) {
        onEngine(reply) {
            val problem = try {
                rt.ensureLoaded()
                null
            } catch (e: DataException) {
                rt.diag(e.diagCode)
                e.problem
            }
            val rejection = StartGate.check(
                StartInputs(
                    visible = rt.appVisible,
                    disclosureOk = rt.config.disclosureAccepted(),
                    notificationsEnabled = rt.permissions.notificationsEnabled(),
                    location = permissionState().location,
                    locationServicesOn = rt.permissions.locationServicesOn(),
                    dataProblem = problem,
                ),
            )
            if (rejection != null) return@onEngine reply.reject(rejection.code, rejection.name)
            if (rt.controller.phase == RunState.RUNNING) return@onEngine reply.resolve(WireJson.status(rt.controller.status()))
            rt.startWaiter.await { r ->
                engine.execute {
                    if (r == null) reply.resolve(WireJson.status(rt.controller.status())) else reply.reject(r.code, r.name)
                }
            }
            try {
                rt.startService(Intents.ACTION_START)
            } catch (e: RuntimeException) {
                rt.diag("fgs_refused")
                rt.startWaiter.reject(StartRejection.START_REFUSED)
            }
        }
    }

    fun stop(reply: CallReply) {
        onEngine(reply) {
            rt.controller.stop()
            reply.resolve(WireJson.status(rt.controller.status()))
        }
    }

    // ---- the outbox and the taps ----

    fun drainOutbox(args: CallArgs, reply: CallReply) {
        val limit = args.int("limit") ?: DEFAULT_DRAIN
        if (limit < 1 || limit > MAX_DRAIN) return reply.reject("BAD_ARGUMENT", "limit must be 1 to $MAX_DRAIN")
        onEngine(reply) {
            val d = rt.store.drain(limit)
            reply.resolve(JSONObject().put("rows", JSONArray().also { a -> d.rows.forEach { a.put(WireJson.outboxRow(it)) } }).put("remaining", d.remaining))
        }
    }

    fun ackOutbox(args: CallArgs, reply: CallReply) {
        val a = args.array("ids") ?: return reply.reject("BAD_ARGUMENT", "ids must be an array")
        val ids = (0 until a.length()).map { a.opt(it) as? String ?: return reply.reject("BAD_ARGUMENT", "ids must hold only strings") }
        onEngine(reply) { reply.resolve(JSONObject().put("acked", rt.store.ack(ids))) }
    }

    fun takeTaps(reply: CallReply) {
        onEngine(reply) { reply.resolve(JSONObject().put("taps", JSONArray().also { a -> rt.tapBook.pending().forEach { a.put(WireJson.tap(it)) } })) }
    }

    fun ackTap(args: CallArgs, reply: CallReply) {
        val id = args.string("tapId")
        if (id.isNullOrEmpty()) return reply.reject("BAD_ARGUMENT", "tapId is required")
        onEngine(reply) {
            rt.tapBook.ack(id)
            reply.resolve()
        }
    }

    // ---- the state of the while-open engine, history, diagnostics ----

    fun loadEngineState(reply: CallReply) {
        onEngine(reply) { reply.resolve(WireJson.engineState(rt.store.loadEngineState())) }
    }

    fun applyStateOps(args: CallArgs, reply: CallReply) {
        val ops = try {
            WireJson.parseOps(args.array("ops"))
        } catch (e: BadArgument) {
            return reply.reject("BAD_ARGUMENT", e.message ?: "bad ops")
        }
        onEngine(reply) {
            rt.store.applyOps(ops)
            reply.resolve()
        }
    }

    fun clearHistory(reply: CallReply) {
        onEngine(reply) {
            rt.store.clearHistory()
            rt.clearEngineState()
            reply.resolve()
        }
    }

    fun getDiagnostics(reply: CallReply) {
        onEngine(reply) { reply.resolve(WireJson.diag(rt.store.readDiag())) }
    }

    fun buzz(args: CallArgs, reply: CallReply) {
        val a = args.array("pattern") ?: return reply.reject("BAD_ARGUMENT", "pattern must be an array of milliseconds")
        if (a.length() == 0 || a.length() > MAX_PATTERN) return reply.reject("BAD_ARGUMENT", "pattern must have 1 to $MAX_PATTERN entries")
        val pattern = LongArray(a.length())
        for (i in 0 until a.length()) {
            val n = a.opt(i) as? Number ?: return reply.reject("BAD_ARGUMENT", "pattern must hold only numbers")
            val ms = n.toLong()
            if (ms < 0 || ms > MAX_BUZZ_MS) return reply.reject("BAD_ARGUMENT", "each pattern entry must be 0 to $MAX_BUZZ_MS ms")
            pattern[i] = ms
        }
        if (canVibrate()) vibrate(pattern)
        reply.resolve()
    }

    companion object {
        const val PLUGIN_VERSION = 1
        const val DEFAULT_DRAIN = 100
        const val MAX_DRAIN = 500
        const val MAX_USER_AGENT = 200
        const val MAX_MARK_ACCOUNT = 200
        const val MAX_PATTERN = 20
        const val MAX_BUZZ_MS = 5000L
    }
}
