package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.AlertKind
import io.github.edwh.interestingrocks.alerts.engine.AlertModel
import io.github.edwh.interestingrocks.alerts.engine.Credit
import io.github.edwh.interestingrocks.alerts.engine.Policy
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URI
import java.net.URISyntaxException
import java.net.URL
import java.util.Locale

/** One answer of the network; closing it frees the connection. */
interface HttpReply : Closeable {
    val status: Int

    fun header(name: String): String?

    fun body(): InputStream
}

/** The network, behind one small door so the rules can be tested with a fake. Redirects are never followed by it. */
interface HttpSource {
    /** @throws IOException `SocketTimeoutException` for a timeout; anything else for no connection. */
    @Throws(IOException::class)
    fun get(url: String, headers: Map<String, String>, connectMs: Int, readMs: Int): HttpReply
}

/** Turns the bytes of a downloaded picture into the picture to show, with the credit line drawn on it; null or a throw is a decode failure. */
fun interface PictureComposer<T : Any> {
    fun compose(bytes: ByteArray, creditLine: String): T?
}

sealed class PictureResult<out T> {
    data class Ready<T>(val picture: T) : PictureResult<T>()

    /** Nothing was asked of the network. `reason` says why (`not_single`, `no_photo`, `no_credit`, `no_url`, `bad_url`). */
    data class Skipped(val reason: String) : PictureResult<Nothing>()

    /** The fetch failed; the text notification stands. `code` is one of `timeout`, `size`, `type`, `host`, `decode`, `offline`, `http`, `redirect`. */
    data class Failed(val code: String) : PictureResult<Nothing>() {
        /** What the diagnostics ring records: a code only, never an address or a place. */
        val diagCode: String get() = "picture_$code"
    }
}

/** What the notifier asks for a picture; the fetcher is the real one and a test gives a fake. */
interface PictureSource<T> {
    fun fetch(model: AlertModel): PictureResult<T>
}

class PictureConfig(
    /** The address a relative photo address resolves against (the data's `photo_base`), or null. */
    val photoBase: String?,
    /** Sent as the User-Agent (the one the app configured). */
    val userAgent: String,
    /** Hosts that may be asked over plain http: empty in a release build, the emulator's host in a debug build. */
    val debugHttpHosts: Set<String> = emptySet(),
    val connectMs: Int = Policy.Picture.connectMs,
    val readMs: Int = Policy.Picture.readMs,
    val totalMs: Int = Policy.Picture.totalMs,
    val capBytes: Int = Policy.Picture.capBytes,
    val maxRedirects: Int = Policy.Picture.maxRedirects,
)

/**
 * One picture fetch for a single-place alert (alerts.md 6.5). Never returns a picture without a credit, asks only the
 * allowed hosts over https, follows at most two redirects by hand (each re-checked), refuses more than 2 MiB, takes
 * only jpeg, png and webp, and gives up after 6 seconds in all. Any failure means the text notification stands.
 * Plain Kotlin; the network is an [HttpSource] and the picture is made by a [PictureComposer].
 */
class PictureFetcher<T : Any>(
    private val http: HttpSource,
    private val composer: PictureComposer<T>,
    /** Milliseconds from any steady clock. */
    private val clock: () -> Long,
    private val config: PictureConfig,
) : PictureSource<T> {
    private val allowedHosts: Set<String> = buildSet {
        add("upload.wikimedia.org")
        add("thumb.wikimedia.org")
        hostOf(config.photoBase)?.let { add(it) }
    }

    override fun fetch(model: AlertModel): PictureResult<T> {
        if (model.kind != AlertKind.SINGLE) return PictureResult.Skipped("not_single")
        val photo = model.photo ?: return PictureResult.Skipped("no_photo")
        val credit = Credit.creditFor(photo) ?: return PictureResult.Skipped("no_credit")
        val start = resolve(photo.src) ?: return PictureResult.Skipped(if (photo.src.startsWith("https://") || config.photoBase != null) "bad_url" else "no_url")
        val deadline = clock() + config.totalMs
        var url = start
        var redirects = 0
        while (true) {
            checkHost(url)?.let { return PictureResult.Failed(it) }
            val left = deadline - clock()
            if (left <= 0) return PictureResult.Failed("timeout")
            val reply = try {
                http.get(
                    url,
                    mapOf("User-Agent" to config.userAgent, "Accept" to "image/jpeg,image/png,image/webp"),
                    minOf(config.connectMs.toLong(), left).toInt(),
                    minOf(config.readMs.toLong(), left).toInt(),
                )
            } catch (e: IOException) {
                return PictureResult.Failed(classify(e))
            }
            reply.use { r ->
                if (r.status in REDIRECTS) {
                    if (redirects >= config.maxRedirects) return PictureResult.Failed("redirect")
                    val to = r.header("Location")?.let { next(url, it) } ?: return PictureResult.Failed("redirect")
                    redirects++
                    url = to
                    return@use null
                }
                if (r.status != 200) return PictureResult.Failed("http")
                return read(r, deadline, Credit.fit(credit))
            } ?: continue
        }
    }

    /** The bytes of a 200 reply, checked, then composed. */
    private fun read(r: HttpReply, deadline: Long, creditLine: String): PictureResult<T> {
        if (!isImage(r.header("Content-Type"))) return PictureResult.Failed("type")
        val declared = r.header("Content-Length")?.trim()?.toLongOrNull()
        if (declared != null && declared > config.capBytes) return PictureResult.Failed("size")
        val out = ByteArrayOutputStream()
        val buf = ByteArray(BUFFER)
        try {
            val input = r.body()
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                out.write(buf, 0, n)
                if (out.size() > config.capBytes) return PictureResult.Failed("size")
                if (clock() > deadline) return PictureResult.Failed("timeout")
            }
        } catch (e: IOException) {
            return PictureResult.Failed(classify(e))
        }
        if (clock() > deadline) return PictureResult.Failed("timeout")
        if (out.size() == 0) return PictureResult.Failed("decode")
        val picture = try {
            composer.compose(out.toByteArray(), creditLine)
        } catch (e: Exception) {
            null
        } ?: return PictureResult.Failed("decode")
        return PictureResult.Ready(picture)
    }

    /** The address to ask first: an https one as it is, a relative one joined to the photo base; null when there is none. */
    private fun resolve(src: String): String? {
        val s = src.trim()
        val joined = when {
            s.startsWith("https://") || s.startsWith("http://") -> s
            config.photoBase != null -> config.photoBase.trimEnd('/') + "/" + s.trimStart('/')
            else -> return null
        }
        return try {
            URI(joined).also { if (it.host == null) return null }.toString()
        } catch (e: URISyntaxException) {
            null
        }
    }

    private fun next(current: String, location: String): String? =
        try {
            URI(current).resolve(location.trim()).toString()
        } catch (e: IllegalArgumentException) {
            null
        }

    /** The failure code when the address may not be asked, else null. */
    private fun checkHost(url: String): String? {
        val uri = try { URI(url) } catch (e: URISyntaxException) { return "redirect" }
        val host = uri.host?.lowercase(Locale.ROOT) ?: return "host"
        return when (uri.scheme?.lowercase(Locale.ROOT)) {
            "https" -> if (host in allowedHosts) null else "host"
            "http" -> if (host in config.debugHttpHosts) null else "host"
            else -> "host"
        }
    }

    private fun isImage(contentType: String?): Boolean {
        val base = contentType?.substringBefore(';')?.trim()?.lowercase(Locale.ROOT) ?: return false
        return base == "image/jpeg" || base == "image/png" || base == "image/webp"
    }

    private fun classify(e: IOException): String = if (e is SocketTimeoutException) "timeout" else "offline"

    private companion object {
        val REDIRECTS = setOf(301, 302, 303, 307, 308)
        const val BUFFER = 8192

        fun hostOf(address: String?): String? =
            try { address?.let { URI(it).host?.lowercase(Locale.ROOT) } } catch (e: URISyntaxException) { null }
    }
}

/** The real network: `HttpURLConnection` with redirects off, so every hop passes through the fetcher's own checks. */
class UrlConnectionHttpSource : HttpSource {
    override fun get(url: String, headers: Map<String, String>, connectMs: Int, readMs: Int): HttpReply {
        val c = URL(url).openConnection() as HttpURLConnection
        c.instanceFollowRedirects = false
        c.connectTimeout = connectMs
        c.readTimeout = readMs
        c.requestMethod = "GET"
        c.useCaches = false
        for ((k, v) in headers) c.setRequestProperty(k, v)
        try {
            val status = c.responseCode
            return object : HttpReply {
                override val status: Int = status

                override fun header(name: String): String? = c.getHeaderField(name)

                override fun body(): InputStream = c.inputStream

                override fun close() {
                    c.disconnect()
                }
            }
        } catch (e: IOException) {
            c.disconnect()
            throw e
        }
    }
}
