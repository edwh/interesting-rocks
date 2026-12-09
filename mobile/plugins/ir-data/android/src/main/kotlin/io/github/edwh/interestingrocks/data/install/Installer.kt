package io.github.edwh.interestingrocks.data.install

import java.io.EOFException
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest
import java.util.zip.GZIPInputStream
import java.util.zip.ZipException

/**
 * The native install steps of data.md 11.5, in plain Kotlin: stage (download or asset, SHA-256 while streaming,
 * resume by Range with If-Range, gunzip, check), promote by rename, the active.json pointer written by temporary
 * file and rename, cleanup and cancel. The update state machine is in TypeScript; this class only does files.
 *
 * Folders (data.md 11.2): `dataDir` is `<nb>/data` (active.json, points/, staging/); `dbDir` is the databases
 * folder. Every call but cancel, freeSpace, fetchManifest and readActiveText holds one lock, so a promote or a
 * cleanup never runs during a stage.
 */
class Installer(
    val dataDir: File,
    val dbDir: File,
    private val fs: Fs,
    private val http: Http,
    private val assets: AssetSource,
    private val dbChecker: DbChecker,
    private val clock: () -> Long = System::currentTimeMillis,
    /** Called at each named step; a test throws here to simulate the app being killed. */
    private val checkpoint: (String) -> Unit = {},
    private val connectMs: Int = CONNECT_MS,
    private val readMs: Int = READ_MS,
) {
    val stagingDir = File(dataDir, "staging")
    val pointsDir = File(dataDir, "points")
    val activeFile = File(dataDir, "active.json")
    private val activeTmp = File(dataDir, "active.json.tmp")

    private val lock = Any()
    @Volatile private var cancelled: String? = null

    // ---------------------------------------------------------------- small questions

    fun freeSpace(): Long = fs.freeBytes(dataDir)

    /** GET of the manifest. Never throws for an HTTP status; network failures are offline, timeout or io. */
    fun fetchManifest(url: String): Pair<Int, String> {
        try {
            http.get(url, mapOf("Accept" to "application/json", "Cache-Control" to "no-cache"), connectMs, readMs).use { r ->
                val bytes = readLimited(r.body, MANIFEST_LIMIT)
                return r.status to String(bytes, Charsets.UTF_8)
            }
        } catch (e: InstallException) {
            throw e
        } catch (e: IOException) {
            throw networkFailure(e, "manifest")
        }
    }

    fun readActiveText(): String? = if (activeFile.isFile) activeFile.readText(Charsets.UTF_8) else null

    /** The absolute live points file for a pointsFile of active.json. */
    fun pointsPath(pointsFile: String): File {
        if (!POINTS_FILE.matches(pointsFile) || pointsFile.contains("..")) {
            throw InstallException(InstallCode.IO, "not a points file name: $pointsFile")
        }
        val f = File(dataDir, pointsFile)
        if (!f.isFile) throw InstallException(InstallCode.IO, "missing: $pointsFile")
        return f
    }

    fun cancel(requestId: String) {
        cancelled = requestId
    }

    // ---------------------------------------------------------------- stage

    fun stage(requestId: String, m: ManifestInfo, source: StageSource, onProgress: (Progress) -> Unit) = synchronized(lock) {
        try {
            val gate = ProgressGate(clock, onProgress)
            val need = when (source) {
                is StageSource.Network -> m.db.bytes + m.db.gzipBytes + m.points.bytes + m.points.gzipBytes
                is StageSource.Asset -> m.db.bytes + m.points.bytes
            } + SPACE_MARGIN
            val free = fs.freeBytes(dataDir)
            if (free < need) throw InstallException(InstallCode.NO_SPACE, "need $need bytes, have $free")
            try {
                fs.mkdirs(stagingDir)
            } catch (e: IOException) {
                throw writeFailure(e, "staging folder")
            }

            val db = stageFile(requestId, "db", m.db, source, gate)
            gate.emit(Progress(requestId, "check", "db", 0, 1))
            dbChecker.check(db, m)?.let { detail ->
                fs.delete(db)
                throw InstallException(InstallCode.DB_INVALID, detail)
            }
            checkpoint("db.checked")

            val pts = stageFile(requestId, "points", m.points, source, gate)
            gate.emit(Progress(requestId, "check", "points", 0, 1))
            val bytes = try {
                fs.openRead(pts).use { it.readBytes() }
            } catch (e: IOException) {
                throw InstallException(InstallCode.IO, "points: ${e.message}", cause = e)
            }
            PointsCheck.check(bytes, m.pointsRecords, m.contentHash, m.pointsFormat)?.let { detail ->
                fs.delete(pts)
                throw InstallException(InstallCode.POINTS_INVALID, detail)
            }
            checkpoint("points.checked")
        } finally {
            if (cancelled == requestId) cancelled = null
        }
    }

    /** Leaves `staging/<raw>` verified (size and SHA-256 of the unzipped bytes) and returns it. */
    private fun stageFile(requestId: String, kind: String, f: ManifestFile, source: StageSource, gate: ProgressGate): File {
        val raw = File(stagingDir, f.rawName)
        val tmp = File(stagingDir, f.rawName + ".tmp")
        val part = File(stagingDir, f.file + ".part")
        val partMeta = File(stagingDir, f.file + ".part.json")

        // A verified raw file from an earlier stage that was cut off before promote.
        if (raw.isFile) {
            if (raw.length() == f.bytes && hashFile(requestId, raw, kind, gate) == f.sha256) {
                fs.delete(part); fs.delete(partMeta)
                return raw
            }
            fs.delete(raw)
        }
        fs.delete(tmp)

        when (source) {
            is StageSource.Asset -> {
                // The Android Gradle plugin unzips every asset whose name ends in .gz and drops the suffix, so
                // the APK usually holds the raw file under its raw name: then it is copied and checked by its
                // raw hash (the gzip hash and size cannot exist for it). The gz name is tried first.
                val gz: InputStream? = try {
                    assets.open(source.dir, f.file)
                } catch (e: IOException) {
                    null
                }
                if (gz != null) {
                    gz.use { unpack(requestId, kind, it, f, tmp, gate, verifyGzip = true) }
                } else {
                    val raw = try {
                        assets.open(source.dir, f.rawName)
                    } catch (e: IOException) {
                        throw InstallException(InstallCode.IO, "asset ${f.file}: ${e.message}", cause = e)
                    }
                    raw.use { unpack(requestId, kind, it, f, tmp, gate, verifyGzip = false, gzipped = false) }
                }
            }
            is StageSource.Network -> {
                download(requestId, kind, source.baseUrl + f.file, f, part, partMeta, gate)
                checkpoint("$kind.downloaded")
                val input = try {
                    fs.openRead(part)
                } catch (e: IOException) {
                    throw InstallException(InstallCode.IO, "$kind: ${e.message}", cause = e)
                }
                input.use { unpack(requestId, kind, it, f, tmp, gate, verifyGzip = false) }
            }
        }
        try {
            fs.rename(tmp, raw)
        } catch (e: IOException) {
            fs.delete(tmp)
            throw writeFailure(e, "$kind rename")
        }
        checkpoint("$kind.unpacked")
        fs.delete(part); fs.delete(partMeta)
        return raw
    }

    /** gunzip `input` into `tmp` while hashing; the unzipped length and SHA-256 must match (else hash-raw). */
    private fun unpack(requestId: String, kind: String, input: InputStream, f: ManifestFile, tmp: File, gate: ProgressGate, verifyGzip: Boolean, gzipped: Boolean = true) {
        val gzHash = sha256()
        val counted = CountingHashingInput(input, gzHash)
        val rawHash = sha256()
        var rawCount = 0L
        val out = try {
            fs.openWrite(tmp, append = false)
        } catch (e: IOException) {
            throw writeFailure(e, "$kind unpack")
        }
        var ok = false
        try {
            out.use { o ->
                val gz: InputStream = if (!gzipped) counted else try {
                    GZIPInputStream(counted, BUFFER)
                } catch (e: IOException) {
                    throw unpackReadFailure(e, kind, counted)
                }
                val buf = ByteArray(BUFFER)
                while (true) {
                    checkCancel(requestId)
                    val n = try {
                        gz.read(buf)
                    } catch (e: IOException) {
                        throw unpackReadFailure(e, kind, counted)
                    }
                    if (n < 0) break
                    rawCount += n
                    if (rawCount > f.bytes) throw InstallException(InstallCode.HASH_RAW, "$kind: unzipped longer than ${f.bytes} bytes")
                    rawHash.update(buf, 0, n)
                    writeOrFail(o, buf, n, "$kind unpack")
                    gate.emit(Progress(requestId, "unpack", kind, counted.count, if (gzipped) f.gzipBytes else f.bytes))
                }
                // Read what follows the gzip member, so the whole download is hashed.
                try {
                    while (counted.read(buf) >= 0) {}
                } catch (e: IOException) {
                    throw InstallException(InstallCode.IO, "$kind: ${e.message}", cause = e)
                }
            }
            if (rawCount != f.bytes) throw InstallException(InstallCode.HASH_RAW, "$kind: unzipped $rawCount bytes, expected ${f.bytes}")
            if (rawHash.hex() != f.sha256) throw InstallException(InstallCode.HASH_RAW, "$kind: unzipped SHA-256 differs")
            if (verifyGzip) {
                if (counted.count != f.gzipBytes) throw InstallException(InstallCode.SIZE, "$kind: ${counted.count} gzip bytes, expected ${f.gzipBytes}")
                if (gzHash.hex() != f.gzipSha256) throw InstallException(InstallCode.HASH_GZIP, "$kind: gzip SHA-256 differs")
            }
            ok = true
        } catch (e: IOException) {
            // out.close (sync) failed
            throw writeFailure(e, "$kind unpack")
        } finally {
            if (!ok) fs.delete(tmp)
        }
    }

    private fun unpackReadFailure(e: IOException, kind: String, counted: CountingHashingInput): InstallException =
        if (e is ZipException || e is EOFException || counted.sourceFailure == null) {
            InstallException(InstallCode.HASH_RAW, "$kind: corrupt gzip (${e.message ?: e.javaClass.simpleName})", cause = e)
        } else {
            InstallException(InstallCode.IO, "$kind: ${e.message}", cause = e)
        }

    /** Downloads into `part`, resuming when it can; at the end the size and SHA-256 of the gzip bytes match. */
    private fun download(requestId: String, kind: String, url: String, f: ManifestFile, part: File, partMeta: File, gate: ProgressGate) {
        var restartedAfter416 = false
        while (true) {
            checkCancel(requestId)
            var have = 0L
            var validator: String? = null
            if (part.isFile && partMeta.isFile) {
                val meta = try { MiniJson.parseObject(partMeta.readText(Charsets.UTF_8)) } catch (e: Exception) { null }
                if (meta != null && meta["url"] == url) {
                    have = part.length()
                    validator = meta["validator"] as? String
                }
            }
            if (have == 0L || have > f.gzipBytes || (have < f.gzipBytes && validator.isNullOrEmpty())) {
                fs.delete(part); fs.delete(partMeta)
                have = 0
            }
            val hash = sha256()
            if (have > 0) hashInto(requestId, part, hash, kind, gate)
            if (have == f.gzipBytes) {
                if (hash.hex() == f.gzipSha256) return
                fs.delete(part); fs.delete(partMeta)
                continue
            }

            val headers = LinkedHashMap<String, String>()
            if (have > 0) {
                headers["Range"] = "bytes=$have-"
                headers["If-Range"] = validator!!
            }
            val response = try {
                http.get(url, headers, connectMs, readMs)
            } catch (e: IOException) {
                throw networkFailure(e, kind)
            }
            response.use { r ->
                var append = false
                when (r.status) {
                    206 -> {
                        val start = r.header("content-range")?.let { CONTENT_RANGE.find(it)?.groupValues?.get(1)?.toLongOrNull() }
                        if (start != have) {
                            fs.delete(part); fs.delete(partMeta)
                            throw InstallException(InstallCode.HTTP, "$kind: 206 for the wrong range", 206)
                        }
                        append = true
                    }
                    200 -> {
                        if (have > 0) {
                            // The file changed or the server ignores ranges: start again from zero.
                            have = 0
                            hash.reset()
                        }
                    }
                    416 -> {
                        fs.delete(part); fs.delete(partMeta)
                        if (!restartedAfter416) {
                            restartedAfter416 = true
                            return@use
                        }
                        throw InstallException(InstallCode.HTTP, "$kind: HTTP 416", 416)
                    }
                    404 -> {
                        fs.delete(part); fs.delete(partMeta)
                        throw InstallException(InstallCode.HTTP, "$kind: HTTP 404", 404)
                    }
                    else -> throw InstallException(InstallCode.HTTP, "$kind: HTTP ${r.status}", r.status)
                }
                val newValidator = r.header("etag") ?: r.header("last-modified")
                writeMeta(partMeta, url, newValidator, have)
                val expected = r.header("content-length")?.toLongOrNull()
                val out = try {
                    fs.openWrite(part, append)
                } catch (e: IOException) {
                    throw writeFailure(e, "$kind download")
                }
                var received = 0L
                try {
                    out.use { o ->
                        val buf = ByteArray(BUFFER)
                        while (true) {
                            checkCancel(requestId)
                            val n = try {
                                r.body.read(buf)
                            } catch (e: IOException) {
                                throw networkFailure(e, kind)
                            }
                            if (n < 0) break
                            received += n
                            if (have + received > f.gzipBytes) {
                                throw InstallException(InstallCode.SIZE, "$kind: more than ${f.gzipBytes} bytes")
                            }
                            hash.update(buf, 0, n)
                            writeOrFail(o, buf, n, "$kind download")
                            gate.emit(Progress(requestId, "download", kind, have + received, f.gzipBytes))
                        }
                    }
                } catch (e: InstallException) {
                    if (e.code == InstallCode.SIZE) { fs.delete(part); fs.delete(partMeta) }
                    throw e
                } catch (e: IOException) {
                    throw writeFailure(e, "$kind download")
                }
                if (expected != null && received < expected) {
                    // Cut off mid-body: keep the part, the next stage resumes it.
                    throw InstallException(InstallCode.IO, "$kind: connection closed after $received of $expected bytes")
                }
                val total = have + received
                if (total != f.gzipBytes) {
                    fs.delete(part); fs.delete(partMeta)
                    throw InstallException(InstallCode.SIZE, "$kind: $total bytes, expected ${f.gzipBytes}")
                }
                if (hash.hex() != f.gzipSha256) {
                    fs.delete(part); fs.delete(partMeta)
                    throw InstallException(InstallCode.HASH_GZIP, "$kind: gzip SHA-256 differs")
                }
                return
            }
        }
    }

    private fun writeMeta(partMeta: File, url: String, validator: String?, bytes: Long) {
        val text = MiniJson.write(linkedMapOf("url" to url, "validator" to validator, "bytes" to bytes))
        try {
            fs.openWrite(partMeta, append = false).use { it.write(text.toByteArray(Charsets.UTF_8)) }
        } catch (e: IOException) {
            throw writeFailure(e, "part record")
        }
    }

    private fun hashFile(requestId: String, f: File, kind: String, gate: ProgressGate): String {
        val h = sha256()
        hashInto(requestId, f, h, kind, gate)
        return h.hex()
    }

    private fun hashInto(requestId: String, f: File, h: MessageDigest, kind: String, gate: ProgressGate) {
        val total = f.length()
        var done = 0L
        try {
            fs.openRead(f).use { input ->
                val buf = ByteArray(BUFFER)
                while (true) {
                    checkCancel(requestId)
                    val n = input.read(buf)
                    if (n < 0) break
                    h.update(buf, 0, n)
                    done += n
                    gate.emit(Progress(requestId, "verify", kind, done, total))
                }
            }
        } catch (e: IOException) {
            throw InstallException(InstallCode.IO, "$kind verify: ${e.message}", cause = e)
        }
    }

    private fun writeOrFail(o: OutputStream, buf: ByteArray, n: Int, what: String) {
        try {
            o.write(buf, 0, n)
        } catch (e: IOException) {
            throw writeFailure(e, what)
        }
    }

    private fun checkCancel(requestId: String) {
        if (cancelled == requestId) throw InstallException(InstallCode.CANCELLED, "cancelled")
    }

    // ---------------------------------------------------------------- promote

    /**
     * Renames the staged database and points file to their live names (not yet active). Refuses the active
     * database name unless `force`. If the second rename fails the first is undone. Repeating a promote that
     * already happened is a no-op.
     */
    fun promote(m: ManifestInfo, force: Boolean) = synchronized(lock) {
        val active = activeNames()
        if (!force && active?.first == m.dbName) {
            throw InstallException(InstallCode.IO, "refused: ${m.dbName} is the active database")
        }
        val stagedDb = File(stagingDir, m.db.rawName)
        val stagedPts = File(stagingDir, m.points.rawName)
        val liveDb = File(dbDir, m.dbFileName)
        val livePts = File(dataDir, m.pointsFile)
        if (!stagedDb.isFile && !(liveDb.isFile && liveDb.length() == m.db.bytes)) {
            throw InstallException(InstallCode.IO, "nothing staged: ${m.db.rawName}")
        }
        if (!stagedPts.isFile && !(livePts.isFile && livePts.length() == m.points.bytes)) {
            throw InstallException(InstallCode.IO, "nothing staged: ${m.points.rawName}")
        }
        try {
            fs.mkdirs(dbDir)
            fs.mkdirs(pointsDir)
        } catch (e: IOException) {
            throw writeFailure(e, "promote")
        }
        var movedDb = false
        if (stagedDb.isFile) {
            for (suffix in listOf("-journal", "-wal", "-shm")) fs.delete(File(dbDir, m.dbFileName + suffix))
            try {
                fs.rename(stagedDb, liveDb)
            } catch (e: IOException) {
                throw InstallException(InstallCode.IO, "promote database: ${e.message}", cause = e)
            }
            movedDb = true
            checkpoint("promote.db")
        }
        if (stagedPts.isFile) {
            try {
                fs.rename(stagedPts, livePts)
            } catch (e: IOException) {
                if (movedDb) {
                    try { fs.rename(liveDb, stagedDb) } catch (_: IOException) {}
                }
                throw InstallException(InstallCode.IO, "promote points: ${e.message}", cause = e)
            }
            checkpoint("promote.points")
        }
    }

    // ---------------------------------------------------------------- active.json

    /**
     * Writes active.json by a temporary file (synced) and an atomic rename, so a crash leaves the old pointer
     * or the new one, never a mix. The content is composed by the app; it is checked for shape and every
     * named file must be live.
     */
    fun writeActive(json: String) = synchronized(lock) {
        val obj = try {
            MiniJson.parseObject(json)
        } catch (e: MiniJson.ParseException) {
            throw InstallException(InstallCode.IO, "active: ${e.message}")
        }
        val names = try {
            if (obj["format"] != 1L) throw MiniJson.ParseException("format must be 1")
            val cur = versionNames(obj.obj("current"))
            val prev = obj["previous"]?.let {
                @Suppress("UNCHECKED_CAST")
                versionNames(it as? Map<String, Any?> ?: throw MiniJson.ParseException("previous: expected an object"))
            }
            listOfNotNull(cur, prev)
        } catch (e: MiniJson.ParseException) {
            throw InstallException(InstallCode.IO, "active: ${e.message}")
        }
        for ((db, pts) in names) {
            if (!File(dbDir, "${db}SQLite.db").isFile) throw InstallException(InstallCode.IO, "active: $db is not live")
            if (!File(dataDir, pts).isFile) throw InstallException(InstallCode.IO, "active: $pts is not live")
        }
        try {
            fs.mkdirs(dataDir)
            fs.openWrite(activeTmp, append = false).use { it.write(json.toByteArray(Charsets.UTF_8)) }
        } catch (e: IOException) {
            fs.delete(activeTmp)
            throw writeFailure(e, "active.json")
        }
        checkpoint("active.tmp")
        try {
            fs.rename(activeTmp, activeFile)
        } catch (e: IOException) {
            fs.delete(activeTmp)
            throw InstallException(InstallCode.IO, "active.json rename: ${e.message}", cause = e)
        }
    }

    private fun versionNames(v: Map<String, Any?>): Pair<String, String> {
        val db = v.str("dbName")
        val pts = v.str("pointsFile")
        if (!DB_NAME.matches(db)) throw MiniJson.ParseException("dbName: not a places name")
        if (!POINTS_FILE.matches(pts) || pts.contains("..")) throw MiniJson.ParseException("pointsFile: not a points name")
        return db to pts
    }

    /** current dbName and the names of every version active.json lists (to keep them safe in cleanup). */
    private fun activeNames(): Pair<String, List<Pair<String, String>>>? {
        val text = try { readActiveText() } catch (_: IOException) { null } ?: return null
        return try {
            val obj = MiniJson.parseObject(text)
            val cur = versionNames(obj.obj("current"))
            @Suppress("UNCHECKED_CAST")
            val prev = (obj["previous"] as? Map<String, Any?>)?.let { versionNames(it) }
            cur.first to listOfNotNull(cur, prev)
        } catch (_: Exception) {
            null
        }
    }

    // ---------------------------------------------------------------- cleanup

    /**
     * Deletes, inside the databases folder, only `places_*SQLite.db` files (and their journals) not kept; every
     * file in points/ and staging/ not kept; a stray active.json.tmp. Never meSQLite.db or anything else. The
     * versions active.json names are always kept as well, whatever the caller passes.
     */
    fun cleanup(keepDbNames: Collection<String>, keepPointsFiles: Collection<String>): List<String> = synchronized(lock) {
        val keepDb = HashSet(keepDbNames)
        val keepPts = HashSet(keepPointsFiles)
        activeNames()?.second?.forEach { (db, pts) -> keepDb.add(db); keepPts.add(pts) }
        val removed = ArrayList<String>()
        dbDir.listFiles()?.sortedBy { it.name }?.forEach { f ->
            val match = DB_FILE.matchEntire(f.name) ?: return@forEach
            if (f.isFile && match.groupValues[1] !in keepDb && fs.delete(f)) removed.add("databases/${f.name}")
        }
        pointsDir.listFiles()?.sortedBy { it.name }?.forEach { f ->
            if (f.isFile && "points/${f.name}" !in keepPts && fs.delete(f)) removed.add("points/${f.name}")
        }
        stagingDir.listFiles()?.sortedBy { it.name }?.forEach { f ->
            if (f.isFile && fs.delete(f)) removed.add("staging/${f.name}")
        }
        if (activeTmp.isFile && fs.delete(activeTmp)) removed.add(activeTmp.name)
        removed
    }

    companion object {
        const val CONNECT_MS = 15_000
        const val READ_MS = 30_000
        const val SPACE_MARGIN = 16L * 1024 * 1024
        const val MANIFEST_LIMIT = 4 * 1024 * 1024
        private const val BUFFER = 64 * 1024
        private val DB_NAME = Regex("^places_[0-9a-z_]+$")
        private val DB_FILE = Regex("^(places_[0-9a-z_]+)SQLite\\.db(-journal|-wal|-shm)?$")
        private val POINTS_FILE = Regex("^points/[0-9A-Za-z][0-9A-Za-z._-]*\\.pts$")
        private val CONTENT_RANGE = Regex("^bytes (\\d+)-")

        private fun readLimited(input: InputStream, limit: Int): ByteArray {
            val out = java.io.ByteArrayOutputStream()
            val buf = ByteArray(BUFFER)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                out.write(buf, 0, n)
                if (out.size() > limit) throw IOException("manifest larger than $limit bytes")
            }
            return out.toByteArray()
        }
    }
}

/** Counts and hashes the bytes read through it, and remembers a failure of the source itself. */
internal class CountingHashingInput(private val input: InputStream, private val hash: MessageDigest) : InputStream() {
    var count = 0L
        private set
    var sourceFailure: IOException? = null
        private set

    override fun read(): Int {
        val b = ByteArray(1)
        val n = read(b, 0, 1)
        return if (n < 0) -1 else b[0].toInt() and 0xff
    }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
        val n = try {
            input.read(b, off, len)
        } catch (e: IOException) {
            sourceFailure = e
            throw e
        }
        if (n > 0) {
            hash.update(b, off, n)
            count += n
        }
        return n
    }

    override fun close() = input.close()
}
