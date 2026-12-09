package io.github.edwh.interestingrocks.data.install

import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream

/** The file operations the installer uses, small so a test can make any of them fail. */
interface Fs {
    fun freeBytes(dir: File): Long
    fun openRead(f: File): InputStream
    /** An output that syncs to disk on close. */
    fun openWrite(f: File, append: Boolean): OutputStream
    /** An atomic rename on one filesystem, replacing the target. Throws when it fails. */
    fun rename(from: File, to: File)
    fun delete(f: File): Boolean
    fun mkdirs(dir: File)
}

open class RealFs : Fs {
    override fun freeBytes(dir: File): Long {
        var d: File? = dir
        while (d != null && !d.exists()) d = d.parentFile
        return (d ?: dir).usableSpace
    }

    override fun openRead(f: File): InputStream = FileInputStream(f)

    override fun openWrite(f: File, append: Boolean): OutputStream {
        val fos = FileOutputStream(f, append)
        return object : OutputStream() {
            override fun write(b: Int) = fos.write(b)
            override fun write(b: ByteArray, off: Int, len: Int) = fos.write(b, off, len)
            override fun flush() = fos.flush()
            override fun close() {
                try {
                    fos.flush()
                    fos.fd.sync()
                } finally {
                    fos.close()
                }
            }
        }
    }

    override fun rename(from: File, to: File) {
        if (!from.renameTo(to)) throw IOException("rename failed: ${from.name} to ${to.name}")
    }

    override fun delete(f: File): Boolean = !f.exists() || f.delete()

    override fun mkdirs(dir: File) {
        if (!dir.isDirectory && !dir.mkdirs() && !dir.isDirectory) throw IOException("cannot create ${dir.name}")
    }
}
