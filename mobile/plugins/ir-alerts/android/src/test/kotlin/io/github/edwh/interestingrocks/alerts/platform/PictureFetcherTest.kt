package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.AlertModel
import io.github.edwh.interestingrocks.alerts.engine.AlertPlace
import io.github.edwh.interestingrocks.alerts.engine.PhotoInfo
import io.github.edwh.interestingrocks.alerts.engine.Policy
import io.github.edwh.interestingrocks.alerts.engine.Texts
import io.github.edwh.interestingrocks.alerts.engine.Units
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** One picture fetch with its rules (alerts.md 6.5), against a fake HTTP source, a fake composer and a fake clock. Plain JVM. */
class PictureFetcherTest {
    // ---- fakes ----

    class Request(val url: String, val headers: Map<String, String>, val connectMs: Int, val readMs: Int)

    class FakeReply(
        override val status: Int,
        private val headers: Map<String, String> = emptyMap(),
        private val stream: InputStream = ByteArrayInputStream(ByteArray(0)),
    ) : HttpReply {
        var closed = false
        override fun header(name: String): String? = headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value
        override fun body(): InputStream = stream
        override fun close() {
            closed = true
        }
    }

    class FakeHttp(private val script: (Request) -> HttpReply) : HttpSource {
        val requests = ArrayList<Request>()
        val replies = ArrayList<HttpReply>()
        override fun get(url: String, headers: Map<String, String>, connectMs: Int, readMs: Int): HttpReply {
            val r = Request(url, headers, connectMs, readMs)
            requests.add(r)
            return script(r).also { replies.add(it) }
        }
    }

    /** The "picture" is the text the composer was given, so a test can see the bytes and the credit line it got. */
    private class TextComposer(val result: String? = null) : PictureComposer<String> {
        val calls = ArrayList<Pair<Int, String>>()
        override fun compose(bytes: ByteArray, creditLine: String): String? {
            calls.add(bytes.size to creditLine)
            return result ?: "picture:${bytes.size}:$creditLine"
        }
    }

    private var now = 1_000L

    private fun fetcher(
        http: HttpSource,
        composer: PictureComposer<String> = TextComposer(),
        photoBase: String? = "https://pics.example.org/rocks/",
        debugHosts: Set<String> = emptySet(),
        config: (PictureConfig) -> PictureConfig = { it },
    ) = PictureFetcher(http, composer, { now }, config(PictureConfig(photoBase, "InterestingRocks/1.0 (test)", debugHosts)))

    private fun jpeg(n: Int = 100) = ByteArray(n) { 7 }

    private fun ok(bytes: ByteArray = jpeg(), type: String = "image/jpeg", extra: Map<String, String> = emptyMap()) =
        FakeReply(200, mapOf("Content-Type" to type, "Content-Length" to bytes.size.toString()) + extra, ByteArrayInputStream(bytes))

    private fun place() = AlertPlace("w1", "Holy well", "wells", "Holy wells", null, 90, 45, 5_000_000, -100_000, false, false)

    private fun photo(src: String = "https://upload.wikimedia.org/a/a5/Well.jpg", artist: String = "Oliver Dixon", licence: String = "CC BY-SA 2.0") =
        PhotoInfo(src, "https://commons.wikimedia.org/wiki/File:Well.jpg", licence, artist)

    private fun model(p: PhotoInfo? = photo()): AlertModel = Texts.buildAlertModel(listOf(place()), Units.MI, p, true)

    private fun ready(r: PictureResult<String>): String = (r as? PictureResult.Ready<String>)?.picture ?: error("not ready: $r")

    private fun failed(r: PictureResult<String>): String = (r as? PictureResult.Failed)?.code ?: error("not failed: $r")

    private fun skipped(r: PictureResult<String>): String = (r as? PictureResult.Skipped)?.reason ?: error("not skipped: $r")

    // ---- the happy path and what is asked ----

    @Test
    fun `JV-PIC-01 a picture is fetched with the configured user agent and an image Accept header and handed to the composer with the credit line REQ-12`() {
        val http = FakeHttp { ok(jpeg(321)) }
        val composer = TextComposer()
        val pic = ready(fetcher(http, composer).fetch(model()))
        assertEquals("picture:321:Photo: Oliver Dixon, CC BY-SA 2.0, via Wikimedia Commons", pic)
        assertEquals(1, http.requests.size)
        val r = http.requests[0]
        assertEquals("https://upload.wikimedia.org/a/a5/Well.jpg", r.url)
        assertEquals("InterestingRocks/1.0 (test)", r.headers["User-Agent"])
        assertEquals("image/jpeg,image/png,image/webp", r.headers["Accept"])
        assertTrue(http.replies.all { (it as FakeReply).closed })
    }

    @Test
    fun `JV-PIC-02 the credit drawn on the picture is the fitted one, at most 60 characters, with the licence kept whole REQ-12`() {
        val http = FakeHttp { ok() }
        val composer = TextComposer()
        fetcher(http, composer).fetch(model(photo(artist = "A very long photographer name that goes on and on and on forever")))
        val line = composer.calls.single().second
        assertTrue(line, line.length <= Policy.Picture.creditMaxChars)
        assertTrue(line, line.contains("CC BY-SA 2.0"))
        assertTrue(line, line.endsWith("via Wikimedia Commons"))
        assertTrue(line, line.contains("…"))
    }

    @Test
    fun `JV-PIC-03 the timeouts of the design are given to the connection and the read time shrinks to what is left REQ-12`() {
        val http = FakeHttp { ok() }
        fetcher(http).fetch(model())
        assertEquals(2000, http.requests[0].connectMs)
        assertEquals(3000, http.requests[0].readMs)
        assertEquals(2000, Policy.Picture.connectMs)
        assertEquals(3000, Policy.Picture.readMs)
        assertEquals(6000, Policy.Picture.totalMs)
        // 5.5 s into the 6 s the next request has 500 ms left, not 2000 and 3000
        now = 1_000
        val slowStart = FakeHttp { r ->
            if (r.url.contains("upload")) {
                now += 5_500
                redirectTo("https://thumb.wikimedia.org/b.jpg")
            } else {
                ok()
            }
        }
        ready(fetcher(slowStart).fetch(model()))
        assertEquals(500, slowStart.requests[1].connectMs)
        assertEquals(500, slowStart.requests[1].readMs)
    }

    // ---- when nothing is fetched ----

    @Test
    fun `JV-PIC-04 several places, no photo or no credit fetch nothing REQ-12`() {
        val http = FakeHttp { error("must not be called") }
        val f = fetcher(http)
        val cluster = Texts.buildAlertModel(listOf(place(), place().copy(placeId = "w2", name = "Other")), Units.MI, photo(), true)
        assertEquals("not_single", skipped(f.fetch(cluster)))
        assertEquals("no_photo", skipped(f.fetch(model(null))))
        // the engine already leaves the photo out of a model whose credit is incomplete
        assertEquals("no_photo", skipped(f.fetch(model(photo(artist = "  <b></b> ")))))
        assertEquals("no_photo", skipped(f.fetch(model(photo(licence = "")))))
        // and the fetcher does not trust a hand-made model that carries a photo without a usable credit
        val noCredit = model().copy(photo = photo(artist = ""), credit = null)
        assertEquals("no_credit", skipped(f.fetch(noCredit)))
        assertEquals("no_credit", skipped(f.fetch(model().copy(photo = photo(licence = " <i></i> ")))))
        assertEquals(0, http.requests.size)
    }

    @Test
    fun `JV-PIC-05 a pictures setting of false gives a model with no photo, so nothing is fetched REQ-12`() {
        val m = Texts.buildAlertModel(listOf(place()), Units.MI, photo(), false)
        assertEquals(null, m.photo)
        val http = FakeHttp { error("must not be called") }
        assertEquals("no_photo", skipped(fetcher(http).fetch(m)))
    }

    // ---- the address ----

    @Test
    fun `JV-PIC-06 an https address is used as it is and a relative one is joined to the photo base REQ-12`() {
        val http = FakeHttp { ok() }
        val f = fetcher(http)
        f.fetch(model(photo("https://upload.wikimedia.org/x.jpg")))
        f.fetch(model(photo("data/photos/geograph/1995331.jpg")))
        f.fetch(model(photo("/data/photos/geograph/2.jpg")))
        assertEquals(
            listOf(
                "https://upload.wikimedia.org/x.jpg",
                "https://pics.example.org/rocks/data/photos/geograph/1995331.jpg",
                "https://pics.example.org/rocks/data/photos/geograph/2.jpg",
            ),
            http.requests.map { it.url },
        )
    }

    @Test
    fun `JV-PIC-07 a relative address with no photo base gives no picture and no request REQ-12`() {
        val http = FakeHttp { error("must not be called") }
        assertEquals("no_url", skipped(fetcher(http, photoBase = null).fetch(model(photo("data/a.jpg")))))
    }

    @Test
    fun `JV-PIC-08 only the wikimedia hosts and the photo base host are allowed REQ-12`() {
        val allowed = listOf(
            "https://upload.wikimedia.org/a.jpg",
            "https://thumb.wikimedia.org/a.jpg",
            "https://pics.example.org/a.jpg",
            "https://UPLOAD.Wikimedia.org/a.jpg",
        )
        for (u in allowed) {
            val http = FakeHttp { ok() }
            ready(fetcher(http).fetch(model(photo(u))))
        }
        for (u in listOf("https://evil.example.com/a.jpg", "https://upload.wikimedia.org.evil.com/a.jpg", "https://commons.wikimedia.org/a.jpg", "https://pics.example.org.evil.com/a.jpg")) {
            val http = FakeHttp { error("must not be called") }
            assertEquals(u, "host", failed(fetcher(http).fetch(model(photo(u)))))
            assertEquals(0, http.requests.size)
        }
    }

    @Test
    fun `JV-PIC-09 http is refused for every host in a release build and only the emulator host is allowed in a debug build REQ-12`() {
        val http = FakeHttp { error("must not be called") }
        assertEquals("host", failed(fetcher(http).fetch(model(photo("http://upload.wikimedia.org/a.jpg")))))
        assertEquals("host", failed(fetcher(http).fetch(model(photo("http://10.0.2.2:8099/a.jpg")))))
        val debugHttp = FakeHttp { ok() }
        ready(fetcher(debugHttp, debugHosts = setOf("10.0.2.2")).fetch(model(photo("http://10.0.2.2:8099/a.jpg"))))
        assertEquals("http://10.0.2.2:8099/a.jpg", debugHttp.requests.single().url)
        assertEquals("host", failed(fetcher(FakeHttp { error("no") }, debugHosts = setOf("10.0.2.2")).fetch(model(photo("http://upload.wikimedia.org/a.jpg")))))
    }

    @Test
    fun `JV-PIC-10 an address that is not an address gives no request REQ-12`() {
        val http = FakeHttp { error("must not be called") }
        assertEquals("bad_url", skipped(fetcher(http).fetch(model(photo("https://upload.wikimedia.org/a b.jpg")))))
    }

    // ---- redirects ----

    private fun redirectTo(location: String) = FakeReply(302, mapOf("Location" to location))

    @Test
    fun `JV-PIC-11 up to two redirects are followed and each is checked against the allowed hosts REQ-12`() {
        val http = FakeHttp { r ->
            when (r.url) {
                "https://upload.wikimedia.org/a.jpg" -> redirectTo("https://thumb.wikimedia.org/b.jpg")
                "https://thumb.wikimedia.org/b.jpg" -> redirectTo("/c.jpg")
                else -> ok()
            }
        }
        ready(fetcher(http).fetch(model(photo("https://upload.wikimedia.org/a.jpg"))))
        assertEquals(listOf("https://upload.wikimedia.org/a.jpg", "https://thumb.wikimedia.org/b.jpg", "https://thumb.wikimedia.org/c.jpg"), http.requests.map { it.url })
        assertTrue(http.replies.all { (it as FakeReply).closed })
    }

    @Test
    fun `JV-PIC-12 a third redirect and a redirect loop are refused REQ-12`() {
        val three = FakeHttp { r -> redirectTo(r.url.replace(".jpg", "x.jpg")) }
        assertEquals("redirect", failed(fetcher(three).fetch(model())))
        assertEquals(3, three.requests.size)
        val loop = FakeHttp { redirectTo("https://upload.wikimedia.org/a/a5/Well.jpg") }
        assertEquals("redirect", failed(fetcher(loop).fetch(model())))
    }

    @Test
    fun `JV-PIC-13 a redirect to a host that is not allowed is refused before any request is made to it REQ-12`() {
        val http = FakeHttp { redirectTo("https://evil.example.com/a.jpg") }
        assertEquals("host", failed(fetcher(http).fetch(model())))
        assertEquals(1, http.requests.size)
        val toHttp = FakeHttp { redirectTo("http://upload.wikimedia.org/a.jpg") }
        assertEquals("host", failed(fetcher(toHttp).fetch(model())))
        assertEquals(1, toHttp.requests.size)
    }

    @Test
    fun `JV-PIC-14 a redirect with no Location header, or one that is not an address, is refused REQ-12`() {
        assertEquals("redirect", failed(fetcher(FakeHttp { FakeReply(301) }).fetch(model())))
        assertEquals("redirect", failed(fetcher(FakeHttp { redirectTo("https://thumb.wikimedia.org/a b") }).fetch(model())))
    }

    // ---- size, type and status ----

    @Test
    fun `JV-PIC-15 a Content-Length over 2 MiB is refused without reading the body REQ-12`() {
        var read = 0
        val body = object : InputStream() {
            override fun read(): Int {
                read++
                return 1
            }
        }
        val http = FakeHttp { FakeReply(200, mapOf("Content-Type" to "image/jpeg", "Content-Length" to (Policy.Picture.capBytes + 1).toString()), body) }
        assertEquals("size", failed(fetcher(http).fetch(model())))
        assertEquals(0, read)
    }

    @Test
    fun `JV-PIC-16 a body that passes 2 MiB with no Content-Length is cut off and refused REQ-12`() {
        var read = 0L
        val endless = object : InputStream() {
            override fun read(): Int {
                read++
                return 1
            }

            override fun read(b: ByteArray, off: Int, len: Int): Int {
                read += len
                java.util.Arrays.fill(b, off, off + len, 1)
                return len
            }
        }
        val http = FakeHttp { FakeReply(200, mapOf("Content-Type" to "image/png"), endless) }
        assertEquals("size", failed(fetcher(http).fetch(model())))
        assertTrue("read $read", read <= Policy.Picture.capBytes + 65536)
        assertTrue((http.replies.single() as FakeReply).closed)
    }

    @Test
    fun `JV-PIC-17 a body of exactly 2 MiB is accepted REQ-12`() {
        val bytes = ByteArray(Policy.Picture.capBytes)
        val http = FakeHttp { ok(bytes) }
        assertTrue(ready(fetcher(http).fetch(model())).startsWith("picture:${Policy.Picture.capBytes}:"))
    }

    @Test
    fun `JV-PIC-18 only jpeg, png and webp are accepted, whatever the case or parameters REQ-12`() {
        for (t in listOf("image/jpeg", "image/png", "image/webp", "IMAGE/JPEG", "image/jpeg; charset=binary", " image/png ")) {
            ready(fetcher(FakeHttp { ok(type = t) }).fetch(model()))
        }
        for (t in listOf("image/gif", "image/svg+xml", "text/html", "application/octet-stream", "image/jpegx", "")) {
            assertEquals(t, "type", failed(fetcher(FakeHttp { ok(type = t) }).fetch(model())))
        }
        assertEquals("type", failed(fetcher(FakeHttp { FakeReply(200, emptyMap(), ByteArrayInputStream(jpeg())) }).fetch(model())))
    }

    @Test
    fun `JV-PIC-19 any status but 200 is a failure, and the connection is closed REQ-12`() {
        for (s in listOf(204, 304, 400, 403, 404, 429, 500, 503)) {
            val http = FakeHttp { FakeReply(s) }
            assertEquals(s.toString(), "http", failed(fetcher(http).fetch(model())))
            assertTrue((http.replies.single() as FakeReply).closed)
        }
    }

    // ---- network failures ----

    @Test
    fun `JV-PIC-20 a timeout is timeout and other network failures are offline REQ-12`() {
        assertEquals("timeout", failed(fetcher(FakeHttp { throw SocketTimeoutException("slow") }).fetch(model())))
        assertEquals("offline", failed(fetcher(FakeHttp { throw UnknownHostException("no dns") }).fetch(model())))
        assertEquals("offline", failed(fetcher(FakeHttp { throw ConnectException("refused") }).fetch(model())))
        assertEquals("offline", failed(fetcher(FakeHttp { throw IOException("broken") }).fetch(model())))
    }

    @Test
    fun `JV-PIC-21 a failure while reading the body is classified the same way and closes the connection REQ-12`() {
        val slow = object : InputStream() {
            override fun read(): Int = throw SocketTimeoutException("read timed out")
        }
        val http = FakeHttp { FakeReply(200, mapOf("Content-Type" to "image/jpeg"), slow) }
        assertEquals("timeout", failed(fetcher(http).fetch(model())))
        assertTrue((http.replies.single() as FakeReply).closed)
        val cut = object : InputStream() {
            override fun read(): Int = throw IOException("connection reset")
        }
        assertEquals("offline", failed(fetcher(FakeHttp { FakeReply(200, mapOf("Content-Type" to "image/jpeg"), cut) }).fetch(model())))
    }

    @Test
    fun `JV-PIC-22 the whole fetch is abandoned at 6 seconds even when every read is quick REQ-12`() {
        now = 0
        val drip = object : InputStream() {
            override fun read(): Int {
                now += 2_000
                return 1
            }

            override fun read(b: ByteArray, off: Int, len: Int): Int {
                now += 2_000
                b[off] = 1
                return 1
            }
        }
        val http = FakeHttp { FakeReply(200, mapOf("Content-Type" to "image/jpeg"), drip) }
        assertEquals("timeout", failed(fetcher(http).fetch(model())))
        assertTrue((http.replies.single() as FakeReply).closed)
    }

    @Test
    fun `JV-PIC-23 a redirect chain that has used up the time makes no further request REQ-12`() {
        now = 0
        val http = FakeHttp { r ->
            now += 6_500
            redirectTo("https://thumb.wikimedia.org/next.jpg")
        }
        assertEquals("timeout", failed(fetcher(http).fetch(model())))
        assertEquals(1, http.requests.size)
    }

    // ---- decoding ----

    @Test
    fun `JV-PIC-24 a composer that returns nothing or throws is a decode failure REQ-12`() {
        class Nothing : PictureComposer<String> {
            override fun compose(bytes: ByteArray, creditLine: String): String? = null
        }
        class Boom : PictureComposer<String> {
            override fun compose(bytes: ByteArray, creditLine: String): String? = throw IllegalStateException("bad image")
        }
        assertEquals("decode", failed(fetcher(FakeHttp { ok() }, Nothing()).fetch(model())))
        assertEquals("decode", failed(fetcher(FakeHttp { ok() }, Boom()).fetch(model())))
        assertEquals("decode", failed(fetcher(FakeHttp { ok(ByteArray(0)) }).fetch(model())))
    }

    @Test
    fun `JV-PIC-25 every failure has a diagnostics code that names no address and no place REQ-12`() {
        val codes = listOf("timeout", "size", "type", "host", "decode", "offline", "http", "redirect")
        for (c in codes) assertEquals("picture_$c", PictureResult.Failed(c).diagCode)
    }
}
