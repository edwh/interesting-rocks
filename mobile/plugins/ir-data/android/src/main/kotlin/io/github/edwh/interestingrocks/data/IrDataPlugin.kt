package io.github.edwh.interestingrocks.data

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/** Thin Capacitor glue. The install steps live in the install package as plain Kotlin. */
@CapacitorPlugin(name = "IrData")
class IrDataPlugin : Plugin() {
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
