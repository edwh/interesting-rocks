package io.github.edwh.interestingrocks.alerts

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/** Thin Capacitor glue. Anything with logic lives in the engine package, which has no android imports. */
@CapacitorPlugin(name = "IrAlerts")
class IrAlertsPlugin : Plugin() {
    @PluginMethod
    fun ping(call: PluginCall) {
        val ret = JSObject()
        ret.put("version", PLUGIN_VERSION)
        call.resolve(ret)
    }

    companion object {
        const val PLUGIN_VERSION = "0.1.0"
    }
}
