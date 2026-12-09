package io.github.edwh.interestingrocks.data.install

/** The install error codes of data.md 11.1, with the words the TypeScript side receives. */
enum class InstallCode(val wire: String) {
    OFFLINE("offline"),
    TIMEOUT("timeout"),
    HTTP("http"),
    SIZE("size"),
    HASH_GZIP("hash-gzip"),
    HASH_RAW("hash-raw"),
    NO_SPACE("no-space"),
    DB_INVALID("db-invalid"),
    POINTS_INVALID("points-invalid"),
    CANCELLED("cancelled"),
    IO("io"),
}

/** A failed install step. `detail` is for the log; `httpStatus` is set for code HTTP. */
class InstallException(
    val code: InstallCode,
    val detail: String,
    val httpStatus: Int = 0,
    cause: Throwable? = null,
) : Exception("${code.wire}: $detail", cause)
