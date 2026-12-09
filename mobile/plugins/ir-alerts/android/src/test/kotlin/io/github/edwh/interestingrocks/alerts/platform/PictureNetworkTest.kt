package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.AlertPlace
import io.github.edwh.interestingrocks.alerts.engine.PhotoInfo
import io.github.edwh.interestingrocks.alerts.engine.Policy
import io.github.edwh.interestingrocks.alerts.engine.Texts
import io.github.edwh.interestingrocks.alerts.engine.Units
import java.io.IOException
import java.io.OutputStream
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The real network door, [UrlConnectionHttpSource], and the fetcher over it, against a small HTTP server made of plain
 * sockets on this machine (the unit tests' Android class path has no HTTP server of its own).
 */
class PictureNetworkTest {
    private class Seen(val path: String, val userAgent: String?)

    private lateinit var listener: ServerSocket
    private lateinit var acceptor: Thread
    private val seen = CopyOnWriteArrayList<Seen>()
    private val never = CountDownLatch(1)
    private val handlers = ConcurrentHashMap<String, (OutputStream) -> Unit>()
    private val base: String get() = "http://127.0.0.1:${listener.localPort}"

    @Before
    fun setUp() {
        listener = ServerSocket(0, 10, java.net.InetAddress.getByName("127.0.0.1"))
        acceptor = Thread {
            while (!listener.isClosed) {
                val s = try { listener.accept() } catch (e: IOException) { break }
                Thread { serve(s) }.apply { isDaemon = true }.start()
            }
        }.apply { isDaemon = true }
        acceptor.start()
    }

    @After
    fun tearDown() {
        never.countDown()
        listener.close()
    }

    private fun serve(s: Socket) {
        s.use {
            try {
                val input = s.getInputStream().bufferedReader(Charsets.ISO_8859_1)
                val request = input.readLine() ?: return
                var ua: String? = null
                while (true) {
                    val line = input.readLine() ?: break
                    if (line.isEmpty()) break
                    if (line.startsWith("User-Agent:", ignoreCase = true)) ua = line.substringAfter(':').trim()
                }
                val path = request.split(" ").getOrElse(1) { "" }
                seen.add(Seen(path, ua))
                val h = handlers[path]
                val out = s.getOutputStream()
                if (h != null) h(out) else head(out, 404, emptyMap(), 0)
                out.flush()
            } catch (e: IOException) {
                // the client hung up
            }
        }
    }

    private fun head(out: OutputStream, status: Int, headers: Map<String, String>, length: Long?) {
        val sb = StringBuilder("HTTP/1.1 $status X\r\n")
        for ((k, v) in headers) sb.append("$k: $v\r\n")
        if (length != null) sb.append("Content-Length: $length\r\n")
        sb.append("Connection: close\r\n\r\n")
        out.write(sb.toString().toByteArray(Charsets.ISO_8859_1))
    }

    private fun image(out: OutputStream, bytes: ByteArray, type: String = "image/jpeg") {
        head(out, 200, mapOf("Content-Type" to type), bytes.size.toLong())
        out.write(bytes)
    }

    private fun redirect(location: String): (OutputStream) -> Unit = { head(it, 302, mapOf("Location" to location), 0) }

    private fun place() = AlertPlace("w1", "Holy well", "wells", "Holy wells", null, 90, 45, 5_000_000, -100_000, false, false)

    private fun model(url: String) = Texts.buildAlertModel(
        listOf(place()),
        Units.MI,
        PhotoInfo(url, "https://commons.wikimedia.org/wiki/File:A.jpg", "CC BY 2.0", "Ann Artist"),
        true,
    )

    private fun fetcher(config: (PictureConfig) -> PictureConfig = { it }) =
        PictureFetcher(
            UrlConnectionHttpSource(),
            PictureComposer<String> { bytes, line -> "${bytes.size}|$line" },
            System::currentTimeMillis,
            config(PictureConfig(null, "InterestingRocks/1.0 (net test)", setOf("127.0.0.1"))),
        )

    @Test
    fun `JV-PICNET-01 a picture is fetched over a real connection with the user agent sent REQ-12`() {
        handlers["/ok.jpg"] = { image(it, ByteArray(1234) { 3 }) }
        val r = fetcher().fetch(model("$base/ok.jpg"))
        assertEquals("1234|Photo: Ann Artist, CC BY 2.0, via Wikimedia Commons", (r as PictureResult.Ready).picture)
        assertEquals("InterestingRocks/1.0 (net test)", seen.single().userAgent)
    }

    @Test
    fun `JV-PICNET-02 the real source does not follow a redirect itself REQ-12`() {
        handlers["/r"] = redirect("/elsewhere")
        UrlConnectionHttpSource().get("$base/r", mapOf("User-Agent" to "x"), 1000, 1000).use { reply ->
            assertEquals(302, reply.status)
            assertEquals("/elsewhere", reply.header("Location"))
        }
        assertEquals(listOf("/r"), seen.map { it.path })
    }

    @Test
    fun `JV-PICNET-03 a redirect to a host that is not allowed is not followed and the server is asked once REQ-12`() {
        handlers["/r"] = redirect("https://evil.example.com/a.jpg")
        assertEquals("host", (fetcher().fetch(model("$base/r")) as PictureResult.Failed).code)
        assertEquals(1, seen.size)
    }

    @Test
    fun `JV-PICNET-04 a server that answers nothing is a timeout after the read time and not a hang REQ-12`() {
        handlers["/slow"] = { never.await() }
        val r = fetcher { PictureConfig(it.photoBase, it.userAgent, it.debugHttpHosts, readMs = 300, totalMs = 2000) }.fetch(model("$base/slow"))
        assertEquals("timeout", (r as PictureResult.Failed).code)
    }

    @Test
    fun `JV-PICNET-05 the real source raises a socket timeout for a slow answer REQ-12`() {
        handlers["/slow"] = { never.await() }
        assertThrows(SocketTimeoutException::class.java) { UrlConnectionHttpSource().get("$base/slow", emptyMap(), 1000, 300) }
    }

    @Test
    fun `JV-PICNET-06 a body with no length that runs past 2 MiB is cut off and refused REQ-12`() {
        handlers["/big"] = { out ->
            head(out, 200, mapOf("Content-Type" to "image/png"), null)
            val chunk = ByteArray(65536)
            try {
                repeat(100) { out.write(chunk) }
            } catch (e: IOException) {
                // the client hung up once it had enough
            }
        }
        assertEquals("size", (fetcher().fetch(model("$base/big")) as PictureResult.Failed).code)
    }

    @Test
    fun `JV-PICNET-07 a declared length over 2 MiB and a wrong type are refused and a missing file is an http failure REQ-12`() {
        handlers["/declared"] = { head(it, 200, mapOf("Content-Type" to "image/jpeg"), (Policy.Picture.capBytes + 1).toLong()) }
        handlers["/text"] = { image(it, ByteArray(10), "text/html") }
        assertEquals("size", (fetcher().fetch(model("$base/declared")) as PictureResult.Failed).code)
        assertEquals("type", (fetcher().fetch(model("$base/text")) as PictureResult.Failed).code)
        assertEquals("http", (fetcher().fetch(model("$base/missing")) as PictureResult.Failed).code)
    }

    @Test
    fun `JV-PICNET-08 a port nobody listens on is offline REQ-12`() {
        val free = ServerSocket(0).use { it.localPort }
        assertEquals("offline", (fetcher().fetch(model("http://127.0.0.1:$free/a.jpg")) as PictureResult.Failed).code)
        assertTrue(seen.isEmpty())
    }
}
