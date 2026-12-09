package io.github.edwh.interestingrocks.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import io.github.edwh.interestingrocks.data.install.AssetSource
import io.github.edwh.interestingrocks.data.install.InstallCode
import io.github.edwh.interestingrocks.data.install.InstallException
import io.github.edwh.interestingrocks.data.install.Installer
import io.github.edwh.interestingrocks.data.install.ManifestInfo
import io.github.edwh.interestingrocks.data.install.MiniJson
import io.github.edwh.interestingrocks.data.install.RealFs
import io.github.edwh.interestingrocks.data.install.StageSource
import io.github.edwh.interestingrocks.data.install.UrlConnectionHttp
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Thin Capacitor glue over [Installer] (data.md 11). Folders as 11.2: the data folder is
 * `getNoBackupFilesDir()/data`, the databases folder is the app's own. File steps run one at a time on one
 * thread; the manifest fetch has its own thread so a check never waits behind a download.
 */
@CapacitorPlugin(name = "IrData")
class IrDataPlugin : Plugin() {
    private lateinit var installer: Installer
    private val files: ExecutorService = Executors.newSingleThreadExecutor()
    private val net: ExecutorService = Executors.newSingleThreadExecutor()

    override fun load() {
        val ctx = context
        installer = Installer(
            dataDir = File(ctx.noBackupFilesDir, "data"),
            dbDir = ctx.getDatabasePath("meSQLite.db").parentFile!!,
            fs = RealFs(),
            http = UrlConnectionHttp(),
            assets = AssetSource { dir, name -> ctx.assets.open("$dir/$name") },
            dbChecker = AndroidDbChecker(),
        )
    }

    @PluginMethod
    fun ping(call: PluginCall) {
        call.resolve(JSObject().put("version", PLUGIN_VERSION))
    }

    @PluginMethod
    fun network(call: PluginCall) {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val caps = cm.activeNetwork?.let { cm.getNetworkCapabilities(it) }
        val connected = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
        call.resolve(JSObject().put("connected", connected).put("metered", cm.isActiveNetworkMetered))
    }

    @PluginMethod
    fun freeSpace(call: PluginCall) {
        call.resolve(JSObject().put("bytes", installer.freeSpace()))
    }

    @PluginMethod
    fun fetchManifest(call: PluginCall) {
        val url = call.getString("url")
        if (url.isNullOrEmpty() || !(url.startsWith("https://") || url.startsWith("http://"))) {
            return reject(call, InstallException(InstallCode.IO, "fetchManifest: an http(s) url is required"))
        }
        net.execute {
            run(call) {
                val (status, text) = installer.fetchManifest(url)
                call.resolve(JSObject().put("status", status).put("text", text))
            }
        }
    }

    @PluginMethod
    fun readActive(call: PluginCall) {
        files.execute {
            run(call) {
                val text = installer.readActiveText()
                val active: Any = try {
                    if (text == null) JSONObject.NULL else JSObject(text)
                } catch (_: Exception) {
                    JSONObject.NULL
                }
                call.resolve(JSObject().put("active", active))
            }
        }
    }

    @PluginMethod
    fun stage(call: PluginCall) {
        val requestId = call.getString("requestId") ?: return reject(call, InstallException(InstallCode.IO, "stage: requestId is required"))
        val manifest = manifestOf(call) ?: return
        val src = call.getObject("source") ?: return reject(call, InstallException(InstallCode.IO, "stage: source is required"))
        val source = when (src.getString("kind")) {
            "network" -> src.getString("baseUrl")?.takeIf { it.startsWith("https://") || it.startsWith("http://") }
                ?.let { StageSource.Network(if (it.endsWith("/")) it else "$it/") }
            "asset" -> src.getString("dir")?.takeIf { it.isNotEmpty() && !it.contains("..") && !it.startsWith("/") }
                ?.let { StageSource.Asset(it.trimEnd('/')) }
            else -> null
        } ?: return reject(call, InstallException(InstallCode.IO, "stage: source must be network with baseUrl or asset with dir"))
        files.execute {
            run(call) {
                installer.stage(requestId, manifest, source) { p ->
                    notifyListeners(
                        "stageProgress",
                        JSObject().put("requestId", p.requestId).put("phase", p.phase).put("file", p.file)
                            .put("done", p.done).put("total", p.total),
                    )
                }
                call.resolve()
            }
        }
    }

    @PluginMethod
    fun promote(call: PluginCall) {
        val manifest = manifestOf(call) ?: return
        val force = call.getBoolean("force", false) == true
        files.execute { run(call) { installer.promote(manifest, force); call.resolve() } }
    }

    @PluginMethod
    fun writeActive(call: PluginCall) {
        val next = call.getObject("next") ?: return reject(call, InstallException(InstallCode.IO, "writeActive: next is required"))
        val text = next.toString()
        files.execute { run(call) { installer.writeActive(text); call.resolve() } }
    }

    @PluginMethod
    fun cleanup(call: PluginCall) {
        val keep = call.getObject("keep") ?: JSObject()
        val dbNames = strings(keep.optJSONArray("dbNames"))
        val pointsFiles = strings(keep.optJSONArray("pointsFiles"))
        files.execute {
            run(call) {
                val removed = installer.cleanup(dbNames, pointsFiles)
                call.resolve(JSObject().put("removed", JSArray(removed)))
            }
        }
    }

    @PluginMethod
    fun cancel(call: PluginCall) {
        call.getString("requestId")?.let { installer.cancel(it) }
        call.resolve()
    }

    @PluginMethod
    fun pointsPath(call: PluginCall) {
        val pointsFile = call.getString("pointsFile") ?: return reject(call, InstallException(InstallCode.IO, "pointsPath: pointsFile is required"))
        run(call) { call.resolve(JSObject().put("path", installer.pointsPath(pointsFile).absolutePath)) }
    }

    @PluginMethod
    fun paths(call: PluginCall) {
        call.resolve(JSObject().put("dataDir", installer.dataDir.absolutePath).put("databasesDir", installer.dbDir.absolutePath))
    }

    private fun manifestOf(call: PluginCall): ManifestInfo? {
        val obj = call.getObject("manifest")
        if (obj == null) {
            reject(call, InstallException(InstallCode.IO, "manifest is required"))
            return null
        }
        return try {
            ManifestInfo.parse(obj.toString())
        } catch (e: MiniJson.ParseException) {
            reject(call, InstallException(InstallCode.IO, "manifest: ${e.message}"))
            null
        }
    }

    private fun strings(a: JSONArray?): List<String> =
        if (a == null) emptyList() else (0 until a.length()).mapNotNull { a.optString(it, null) }

    private inline fun run(call: PluginCall, block: () -> Unit) {
        try {
            block()
        } catch (e: InstallException) {
            reject(call, e)
        } catch (e: Exception) {
            reject(call, InstallException(InstallCode.IO, "${e.javaClass.simpleName}: ${e.message}", cause = e))
        }
    }

    private fun reject(call: PluginCall, e: InstallException) {
        val data = JSObject().put("code", e.code.wire).put("detail", e.detail)
        if (e.httpStatus != 0) data.put("httpStatus", e.httpStatus)
        call.reject(e.detail, e.code.wire, e, data)
    }

    override fun handleOnDestroy() {
        files.shutdown()
        net.shutdown()
        super.handleOnDestroy()
    }

    companion object {
        const val PLUGIN_VERSION = "0.2.0"
    }
}
