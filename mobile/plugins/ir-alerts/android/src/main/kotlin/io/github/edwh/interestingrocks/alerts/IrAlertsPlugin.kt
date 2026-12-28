package io.github.edwh.interestingrocks.alerts

import android.Manifest
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.core.app.ActivityCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import io.github.edwh.interestingrocks.alerts.debug.DebugHooks
import io.github.edwh.interestingrocks.alerts.engine.AlertModel
import io.github.edwh.interestingrocks.alerts.platform.AlertRuntime
import io.github.edwh.interestingrocks.alerts.platform.CallArgs
import io.github.edwh.interestingrocks.alerts.platform.CallReply
import io.github.edwh.interestingrocks.alerts.platform.CompassSource
import io.github.edwh.interestingrocks.alerts.platform.EventSink
import io.github.edwh.interestingrocks.alerts.platform.ExploreStatus
import io.github.edwh.interestingrocks.alerts.platform.MockFlag
import io.github.edwh.interestingrocks.alerts.platform.PlayServicesCheck
import io.github.edwh.interestingrocks.alerts.platform.PluginHandlers
import io.github.edwh.interestingrocks.alerts.platform.TapInfo
import io.github.edwh.interestingrocks.alerts.platform.TapRouter
import io.github.edwh.interestingrocks.alerts.platform.WireJson
import org.json.JSONArray
import org.json.JSONObject

/**
 * The Capacitor plugin (alerts.md 3.3): every method and event of the interface as thin glue. Each `@PluginMethod` hands its
 * arguments to [PluginHandlers], which checks them and does the work on the engine thread; this class touches no store and no
 * engine. `addListener` and `removeAllListeners` are the base class's.
 */
@CapacitorPlugin(
    name = "IrAlerts",
    permissions = [
        Permission(strings = [Manifest.permission.ACCESS_FINE_LOCATION], alias = "fineLocation"),
        Permission(strings = [Manifest.permission.ACCESS_COARSE_LOCATION], alias = "coarseLocation"),
        Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications"),
    ],
)
class IrAlertsPlugin : Plugin(), EventSink {
    private lateinit var rt: AlertRuntime
    private lateinit var handlers: PluginHandlers
    private lateinit var compass: CompassSource

    override fun load() {
        rt = AlertRuntime.get(context)
        handlers = PluginHandlers(
            rt,
            Build.VERSION.SDK_INT,
            rationale = { p -> activity?.let { ActivityCompat.shouldShowRequestPermissionRationale(it, p) } ?: false },
            vibrate = { pattern -> vibrate(pattern) },
            canVibrate = { vibrator()?.hasVibrator() == true },
        )
        rt.setEvents(this)
        compass = CompassSource(context, displayRotation = { displayRotation() }) { deg, accuracy ->
            notifyListeners("compass", JSObject().put("deg", deg).put("accuracy", accuracy))
        }
        val launch = activity?.intent
        rt.engineLoop.execute {
            rt.channels.ensure()
            TapRouter(rt).accept(launch, warm = false)
        }
    }

    override fun handleOnResume() {
        rt.appVisible = true
        compass.setVisible(true)
        DebugHooks.onResume(activity, rt, handlers)
    }

    override fun handleOnPause() {
        rt.appVisible = false
        compass.setVisible(false)
    }

    override fun handleOnNewIntent(intent: Intent) {
        rt.engineLoop.execute { TapRouter(rt).accept(intent, warm = true) }
    }

    override fun handleOnDestroy() {
        compass.stop()
        if (rt.events() === this) rt.setEvents(null)
    }

    // ---- the page's methods ----

    @PluginMethod
    fun getCapabilities(call: PluginCall) = handlers.getCapabilities(Reply(call))

    @PluginMethod
    override fun checkPermissions(call: PluginCall) = handlers.checkPermissions(Reply(call))

    @PluginMethod
    override fun requestPermissions(call: PluginCall) {
        val aliases = handlers.aliasesToRequest(call.getBoolean("notifications", false) == true, call.getBoolean("location", false) == true)
        if (aliases.isEmpty()) return handlers.checkPermissions(Reply(call))
        requestPermissionForAliases(aliases.toTypedArray(), call, "permissionsAnswered")
    }

    @PermissionCallback
    private fun permissionsAnswered(call: PluginCall) = handlers.checkPermissions(Reply(call))

    @PluginMethod
    fun openSettings(call: PluginCall) = handlers.openSettings(Args(call), Reply(call))

    @PluginMethod
    fun configure(call: PluginCall) = handlers.configure(Args(call), Reply(call))

    @PluginMethod
    fun setDataFiles(call: PluginCall) = handlers.setDataFiles(Args(call), Reply(call))

    @PluginMethod
    fun setMarks(call: PluginCall) = handlers.setMarks(Args(call), Reply(call))

    @PluginMethod
    fun start(call: PluginCall) = handlers.start(Reply(call))

    @PluginMethod
    fun stop(call: PluginCall) = handlers.stop(Reply(call))

    @PluginMethod
    fun getStatus(call: PluginCall) = handlers.status(Reply(call))

    @PluginMethod
    fun drainOutbox(call: PluginCall) = handlers.drainOutbox(Args(call), Reply(call))

    @PluginMethod
    fun ackOutbox(call: PluginCall) = handlers.ackOutbox(Args(call), Reply(call))

    @PluginMethod
    fun takeTaps(call: PluginCall) = handlers.takeTaps(Reply(call))

    @PluginMethod
    fun ackTap(call: PluginCall) = handlers.ackTap(Args(call), Reply(call))

    @PluginMethod
    fun loadEngineState(call: PluginCall) = handlers.loadEngineState(Reply(call))

    @PluginMethod
    fun applyStateOps(call: PluginCall) = handlers.applyStateOps(Args(call), Reply(call))

    @PluginMethod
    fun clearHistory(call: PluginCall) = handlers.clearHistory(Reply(call))

    @PluginMethod
    fun getDiagnostics(call: PluginCall) = handlers.getDiagnostics(Reply(call))

    @PluginMethod
    fun buzz(call: PluginCall) = handlers.buzz(Args(call), Reply(call))

    /** Read only: Android's mock-location flag on the newest fix the phone has (api.md 8.0.2), or null. */
    @PluginMethod
    fun lastFixMock(call: PluginCall) {
        MockFlag.latest(context, PlayServicesCheck.real(context).available()) { mock ->
            call.resolve(JSObject().put("mock", mock ?: JSONObject.NULL))
        }
    }

    /**
     * The phone's compass for Which way? (D-ARCH-07): `compass` events, ten a second, until stopCompass, and only while the
     * app is on screen. `available` is false when the phone has no sensor for it.
     */
    @PluginMethod
    fun startCompass(call: PluginCall) {
        activity?.runOnUiThread { call.resolve(JSObject().put("available", compass.start()).put("sensor", compass.kind() ?: JSONObject.NULL)) }
            ?: call.resolve(JSObject().put("available", compass.start()))
    }

    @PluginMethod
    fun stopCompass(call: PluginCall) {
        activity?.runOnUiThread { compass.stop(); call.resolve() } ?: run { compass.stop(); call.resolve() }
    }

    @Suppress("DEPRECATION")
    private fun displayRotation(): Int = activity?.windowManager?.defaultDisplay?.rotation ?: 0

    // ---- the page's events ----

    override fun statusChanged(s: ExploreStatus) {
        notifyListeners("statusChanged", WireJson.status(s).toJSObject())
    }

    override fun outboxChanged(pending: Int) {
        notifyListeners("outboxChanged", JSObject().put("pending", pending))
    }

    override fun notificationTapped(t: TapInfo) {
        notifyListeners("notificationTapped", WireJson.tap(t).toJSObject())
    }

    /** False, and nothing sent, while the page has no `alertShown` listener: it attaches one only after its data hand-over. */
    override fun alertShown(alertId: String, model: AlertModel): Boolean {
        if (!hasListeners("alertShown")) return false
        notifyListeners("alertShown", WireJson.alertShown(alertId, model).toJSObject())
        return true
    }

    // ---- the phone ----

    private fun vibrator(): Vibrator? = context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator

    @Suppress("DEPRECATION")
    private fun vibrate(pattern: LongArray) {
        val v = vibrator() ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) v.vibrate(VibrationEffect.createWaveform(pattern, -1)) else v.vibrate(pattern, -1)
    }

    private fun JSONObject.toJSObject(): JSObject = JSObject(this.toString())

    private class Args(private val call: PluginCall) : CallArgs {
        override fun string(key: String): String? = call.getString(key)

        override fun obj(key: String): JSONObject? = call.getObject(key)

        override fun array(key: String): JSONArray? = call.getArray(key)

        override fun int(key: String): Int? = call.getInt(key)

        override fun bool(key: String): Boolean? = call.getBoolean(key)
    }

    private class Reply(private val call: PluginCall) : CallReply {
        override fun resolve(json: JSONObject?) {
            if (json == null) call.resolve() else call.resolve(JSObject(json.toString()))
        }

        override fun reject(code: String, message: String) {
            call.reject(message, code)
        }
    }

}
