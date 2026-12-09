package io.github.edwh.interestingrocks.data.install

import java.io.File
import java.io.InputStream
import java.io.IOException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.security.MessageDigest

/** Checks a staged places database with the platform SQLite (data.md 11.5 step 5). Null is good, else the detail. */
fun interface DbChecker {
    fun check(file: File, manifest: ManifestInfo): String?
}

/** The bundled snapshot inside the APK (or anything shaped like it in a test). */
fun interface AssetSource {
    fun open(dir: String, name: String): InputStream
}

/** Where a stage reads the gzip files from. */
sealed class StageSource {
    data class Network(val baseUrl: String) : StageSource()
    data class Asset(val dir: String) : StageSource()
}

/** Progress of a stage, as data.md 11.1 StageProgress. */
data class Progress(val requestId: String, val phase: String, val file: String, val done: Long, val total: Long)

/**
 * Lets events through at most once per `minIntervalMs` (data.md 11.1: at most 5 a second). The first event of
 * a stage always passes. The clock is injected.
 */
class ProgressGate(
    private val clock: () -> Long,
    private val sink: (Progress) -> Unit,
    private val minIntervalMs: Long = 200,
) {
    private var last = Long.MIN_VALUE

    fun emit(p: Progress) {
        val now = clock()
        if (last != Long.MIN_VALUE && now - last < minIntervalMs) return
        last = now
        sink(p)
    }
}

internal fun sha256() = MessageDigest.getInstance("SHA-256")

internal fun MessageDigest.hex(): String = toHex(digest())

/** Network failures as install codes (data.md 11.5 failure table). */
internal fun networkFailure(e: IOException, what: String): InstallException = when (e) {
    is UnknownHostException, is ConnectException, is NoRouteToHostException ->
        InstallException(InstallCode.OFFLINE, "$what: ${e.javaClass.simpleName}", cause = e)
    is SocketTimeoutException -> InstallException(InstallCode.TIMEOUT, "$what: timed out", cause = e)
    else -> InstallException(InstallCode.IO, "$what: ${e.javaClass.simpleName} ${e.message ?: ""}".trim(), cause = e)
}

/** A failed write: a full disk is `no-space`, anything else `io`. */
internal fun writeFailure(e: IOException, what: String): InstallException {
    val m = (e.message ?: "")
    val full = m.contains("ENOSPC") || m.contains("No space left", ignoreCase = true)
    return InstallException(if (full) InstallCode.NO_SPACE else InstallCode.IO, "$what: ${m.ifEmpty { e.javaClass.simpleName }}", cause = e)
}
