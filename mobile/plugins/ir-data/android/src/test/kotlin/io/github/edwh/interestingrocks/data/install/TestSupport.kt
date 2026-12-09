package io.github.edwh.interestingrocks.data.install

import java.io.BufferedInputStream
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.Collections
import java.util.zip.GZIPOutputStream

/** The shared fixtures of core/fixtures/places, found by walking up from the module folder. */
object Fixtures {
    val root: File by lazy {
        var d: File? = File(System.getProperty("user.dir")).absoluteFile
        while (d != null && !File(d, "core/fixtures/places").isDirectory) d = d.parentFile
        File(d ?: error("core/fixtures/places not found above ${System.getProperty("user.dir")}"), "core/fixtures/places")
    }

    fun hexFile(rel: String): ByteArray {
        val text = File(root, rel).readText()
        val clean = text.split(Regex("\\s+")).filter { it.isNotEmpty() }
        return ByteArray(clean.size) { clean[it].toInt(16).toByte() }
    }

    fun json(rel: String): Map<String, Any?> = MiniJson.parseObject(File(root, rel).readText())

    /** v1: the points file bytes and the expected manifest numbers the data build wrote. */
    val v1Points: ByteArray by lazy { hexFile("v1/points.hex") }
    val v1Expected: Map<String, Any?> by lazy { json("v1/expected.json") }
}

fun sha256Hex(b: ByteArray): String = toHex(java.security.MessageDigest.getInstance("SHA-256").digest(b))

fun gzip(b: ByteArray): ByteArray {
    val out = ByteArrayOutputStream()
    GZIPOutputStream(out).use { it.write(b) }
    return out.toByteArray()
}

/** A data release built in the test from the fixture points file and a stand-in database. */
class Release(
    val dataVersion: String = "2026-11-30.0.6c13c002",
    val db: ByteArray = standInDb(400_000, 1),
    val points: ByteArray = Fixtures.v1Points,
    val contentHash: String = Fixtures.v1Expected["contentHash"] as String,
    val records: Long = (Fixtures.v1Expected["counts"] as Map<*, *>)["places"] as Long,
) {
    val dbGz = gzip(db)
    val pointsGz = gzip(points)
    val dbFile = "places-$dataVersion.db.gz"
    val pointsFile = "places-$dataVersion.pts.gz"

    fun manifestJson(
        dbOverride: Map<String, Any?> = emptyMap(),
        pointsOverride: Map<String, Any?> = emptyMap(),
    ): String = MiniJson.write(
        linkedMapOf(
            "format" to 1, "schemaVersion" to 1, "pointsFormat" to 1, "foldVersion" to 1, "minAppVersion" to "1.0.0",
            "dataVersion" to dataVersion, "dataDate" to dataVersion.substring(0, 10), "revision" to 0,
            "contentHash" to contentHash,
            "db" to linkedMapOf<String, Any?>(
                "file" to dbFile, "bytes" to db.size, "sha256" to sha256Hex(db),
                "gzipBytes" to dbGz.size, "gzipSha256" to sha256Hex(dbGz), "pageSize" to 4096,
            ).apply { putAll(dbOverride) },
            "points" to linkedMapOf<String, Any?>(
                "file" to pointsFile, "bytes" to points.size, "sha256" to sha256Hex(points),
                "gzipBytes" to pointsGz.size, "gzipSha256" to sha256Hex(pointsGz), "records" to records,
            ).apply { putAll(pointsOverride) },
            "counts" to linkedMapOf("places" to records, "layers" to 18),
        ),
    )

    fun manifest(
        dbOverride: Map<String, Any?> = emptyMap(),
        pointsOverride: Map<String, Any?> = emptyMap(),
    ): ManifestInfo = ManifestInfo.parse(manifestJson(dbOverride, pointsOverride))

    fun files(): Map<String, ByteArray> = mapOf(dbFile to dbGz, pointsFile to pointsGz)

    companion object {
        /** Deterministic bytes that compress a little, standing in for a database the fake checker accepts. */
        fun standInDb(size: Int, seed: Int): ByteArray {
            var x = seed * 2654435761L + 1
            return ByteArray(size) { i ->
                x = (x * 6364136223846793005L + 1442695040888963407L)
                if (i % 3 == 0) (x ushr 56).toByte() else (i % 251).toByte()
            }
        }
    }
}

/** A file layer whose free space, writes and renames a test can make fail. */
class FaultyFs : RealFs() {
    var free: Long? = null
    /** Throw ENOSPC once this many bytes have been written in total (across every file). */
    var diskFullAfter: Long? = null
    var written = 0L
    var failRename: (File, File) -> Boolean = { _, _ -> false }

    override fun freeBytes(dir: File): Long = free ?: super.freeBytes(dir)

    override fun openWrite(f: File, append: Boolean): OutputStream {
        val inner = super.openWrite(f, append)
        return object : OutputStream() {
            override fun write(b: Int) = write(byteArrayOf(b.toByte()), 0, 1)
            override fun write(b: ByteArray, off: Int, len: Int) {
                val limit = diskFullAfter
                if (limit != null && written + len > limit) {
                    val fit = (limit - written).coerceAtLeast(0).toInt()
                    if (fit > 0) inner.write(b, off, fit)
                    written += fit
                    throw IOException("write failed: ENOSPC (No space left on device)")
                }
                inner.write(b, off, len)
                written += len
            }
            override fun close() = inner.close()
        }
    }

    override fun rename(from: File, to: File) {
        if (failRename(from, to)) throw IOException("rename failed (test)")
        super.rename(from, to)
    }
}

/** Thrown by a checkpoint to stand for the app being killed at that step. */
class Killed(step: String) : RuntimeException("killed at $step")

class FakeClock(var now: Long = 1_796_713_200_000L) {
    val fn: () -> Long = { now }
}

/** An Http that answers from a function, for the failures a socket cannot easily give. */
class FakeHttp(private val answer: (String, Map<String, String>) -> HttpResponse) : Http {
    val calls = Collections.synchronizedList(ArrayList<Pair<String, Map<String, String>>>())
    override fun get(url: String, headers: Map<String, String>, connectTimeoutMs: Int, readTimeoutMs: Int): HttpResponse {
        calls.add(url to headers)
        return answer(url, headers)
    }
}

fun okResponse(body: ByteArray, headers: Map<String, String> = emptyMap()): HttpResponse =
    HttpResponse(200, headers + ("content-length" to body.size.toString()), ByteArrayInputStream(body))

/**
 * A small HTTP/1.1 file server on 127.0.0.1 in the project's port range, with the behaviour data.md 16 asks of
 * the real one (Range, If-Range, ETag, 206 with Content-Range, 416) and switches to break it.
 */
class TestServer : AutoCloseable {
    class Request(val path: String, val headers: Map<String, String>)

    val files = Collections.synchronizedMap(LinkedHashMap<String, ByteArray>())
    val etags = Collections.synchronizedMap(HashMap<String, String>())
    /** A forced status for a path (404, 500, 416, ...). */
    val status = Collections.synchronizedMap(HashMap<String, Int>())
    /** How many more times the forced 416 is sent before the path behaves again. */
    @Volatile var statusTimes = Int.MAX_VALUE
    @Volatile var ranges = true
    /** Close the connection after this many body bytes, while still declaring the full length. */
    @Volatile var cutAfter: Int? = null
    val requests = Collections.synchronizedList(ArrayList<Request>())

    private val socket: ServerSocket = bindInRange()
    val port: Int get() = socket.localPort
    val base: String get() = "http://127.0.0.1:$port/data/"
    private val thread = Thread { serve() }.apply { isDaemon = true; start() }

    private fun bindInRange(): ServerSocket {
        for (p in 7460..7499) {
            try {
                return ServerSocket(p, 50, InetAddress.getByName("127.0.0.1"))
            } catch (_: IOException) {
            }
        }
        error("no free port in 7460..7499")
    }

    private fun serve() {
        while (!socket.isClosed) {
            val s = try { socket.accept() } catch (_: IOException) { return }
            try { handle(s) } catch (_: IOException) { } finally { try { s.close() } catch (_: IOException) {} }
        }
    }

    private fun handle(s: Socket) {
        val input = BufferedInputStream(s.getInputStream())
        val requestLine = readLine(input) ?: return
        val headers = HashMap<String, String>()
        while (true) {
            val line = readLine(input) ?: return
            if (line.isEmpty()) break
            val i = line.indexOf(':')
            if (i > 0) headers[line.substring(0, i).trim().lowercase()] = line.substring(i + 1).trim()
        }
        val path = requestLine.split(' ')[1].removePrefix("/data/")
        requests.add(Request(path, headers))
        val out = s.getOutputStream()
        val forced = status[path]
        if (forced != null && statusTimes > 0) {
            statusTimes--
            respond(out, forced, emptyMap(), "forced".toByteArray())
            return
        }
        val body = files[path] ?: return respond(out, 404, emptyMap(), "missing".toByteArray())
        val etag = etags[path] ?: "\"${sha256Hex(body).take(16)}\""
        val range = headers["range"]
        val ifRange = headers["if-range"]
        val common = mapOf("ETag" to etag, "Accept-Ranges" to if (ranges) "bytes" else "none", "Content-Type" to "application/gzip")
        if (ranges && range != null && (ifRange == null || ifRange == etag)) {
            val start = Regex("bytes=(\\d+)-").find(range)!!.groupValues[1].toInt()
            if (start >= body.size) {
                respond(out, 416, common + ("Content-Range" to "bytes */${body.size}"), ByteArray(0))
                return
            }
            val slice = body.copyOfRange(start, body.size)
            respond(out, 206, common + ("Content-Range" to "bytes $start-${body.size - 1}/${body.size}"), slice)
            return
        }
        respond(out, 200, common, body)
    }

    private fun respond(out: OutputStream, code: Int, headers: Map<String, String>, body: ByteArray) {
        val sb = StringBuilder("HTTP/1.1 $code X\r\n")
        for ((k, v) in headers) sb.append("$k: $v\r\n")
        sb.append("Content-Length: ${body.size}\r\nConnection: close\r\n\r\n")
        out.write(sb.toString().toByteArray(Charsets.ISO_8859_1))
        val cut = cutAfter
        if (cut != null && code / 100 == 2 && cut < body.size) {
            out.write(body, 0, cut)
            out.flush()
            return
        }
        out.write(body)
        out.flush()
    }

    private fun readLine(input: InputStream): String? {
        val sb = StringBuilder()
        while (true) {
            val c = input.read()
            if (c < 0) return if (sb.isEmpty()) null else sb.toString()
            if (c == '\n'.code) return sb.toString().trimEnd('\r')
            sb.append(c.toChar())
        }
    }

    override fun close() {
        socket.close()
        thread.join(2000)
    }
}

/** An installer over temporary folders, with the parts a test wants to swap. */
class Rig(
    root: File,
    val fs: FaultyFs = FaultyFs(),
    var http: Http = UrlConnectionHttp(),
    val assetFiles: MutableMap<String, ByteArray> = HashMap(),
    var dbVerdict: (File) -> String? = { null },
    val clock: FakeClock = FakeClock(),
    var killAt: String? = null,
) {
    val dataDir = File(root, "files/data")
    val dbDir = File(root, "databases")
    val steps = ArrayList<String>()
    val progress = ArrayList<Progress>()
    val assetOpens = ArrayList<String>()

    fun installer(): Installer = Installer(
        dataDir, dbDir, fs,
        object : Http {
            override fun get(url: String, headers: Map<String, String>, connectTimeoutMs: Int, readTimeoutMs: Int) =
                http.get(url, headers, 2000, 2000)
        },
        AssetSource { dir, name ->
            assetOpens.add("$dir/$name")
            ByteArrayInputStream(assetFiles[name] ?: throw java.io.FileNotFoundException(name))
        },
        DbChecker { f, _ -> dbVerdict(f) },
        clock.fn,
        { step -> steps.add(step); if (step == killAt) throw Killed(step) },
        2000, 2000,
    )

    fun stage(i: Installer, m: ManifestInfo, source: StageSource, id: String = "r1") =
        i.stage(id, m, source) { progress.add(it) }

    fun stagingNames(): List<String> = (File(dataDir, "staging").list() ?: emptyArray()).sorted()

    /** active.json content for a manifest, as the app composes it. */
    fun activeJson(m: ManifestInfo, previous: ManifestInfo? = null): String {
        fun v(x: ManifestInfo) = linkedMapOf(
            "dataVersion" to x.dataVersion, "dataDate" to x.dataVersion.substring(0, 10), "revision" to 0,
            "contentHash" to x.contentHash, "schemaVersion" to 1, "pointsFormat" to 1, "foldVersion" to 1,
            "dbName" to x.dbName, "pointsFile" to x.pointsFile, "photoBase" to "https://example.invalid/",
            "places" to x.places, "installedAt" to clock.now, "source" to "network",
        )
        return MiniJson.write(linkedMapOf("format" to 1, "current" to v(m), "previous" to previous?.let { v(it) }, "healthyStarts" to 0))
    }
}

fun expectInstall(code: InstallCode, block: () -> Unit): InstallException {
    try {
        block()
    } catch (e: InstallException) {
        if (e.code != code) throw AssertionError("expected ${code.wire} but got ${e.code.wire}: ${e.detail}", e)
        return e
    }
    throw AssertionError("expected ${code.wire} but nothing was thrown")
}
