package io.github.edwh.interestingrocks.data.install

import java.io.ByteArrayInputStream
import java.io.Closeable
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

/** One HTTP answer. Header names are lower case. `body` is the error body for a status of 400 or more. */
class HttpResponse(
    val status: Int,
    val headers: Map<String, String>,
    val body: InputStream,
    private val onClose: () -> Unit = {},
) : Closeable {
    fun header(name: String): String? = headers[name.lowercase()]
    override fun close() {
        try { body.close() } catch (_: Exception) {}
        onClose()
    }
}

/** A GET. Throws IOException for network failures (the installer turns them into codes); never for a status. */
interface Http {
    fun get(url: String, headers: Map<String, String>, connectTimeoutMs: Int, readTimeoutMs: Int): HttpResponse
}

/** HttpURLConnection: no WebView CORS or mixed-content rules (data.md 11.1). */
class UrlConnectionHttp : Http {
    override fun get(url: String, headers: Map<String, String>, connectTimeoutMs: Int, readTimeoutMs: Int): HttpResponse {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = connectTimeoutMs
        c.readTimeout = readTimeoutMs
        c.instanceFollowRedirects = true
        c.useCaches = false
        // The .gz files are the bytes we hash: no transparent decompression.
        c.setRequestProperty("Accept-Encoding", "identity")
        for ((k, v) in headers) c.setRequestProperty(k, v)
        val status = c.responseCode
        val h = HashMap<String, String>()
        for ((k, v) in c.headerFields) if (k != null && v != null && v.isNotEmpty()) h[k.lowercase()] = v.last()
        val body = if (status >= 400) c.errorStream ?: ByteArrayInputStream(ByteArray(0)) else c.inputStream
        return HttpResponse(status, h, body) { c.disconnect() }
    }
}
