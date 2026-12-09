package io.github.edwh.interestingrocks.data.install

/** Lower-case hex of a byte array, as the manifest writes its SHA-256 values. */
fun toHex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }
