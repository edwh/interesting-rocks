package io.github.edwh.interestingrocks.data

import android.database.sqlite.SQLiteDatabase
import io.github.edwh.interestingrocks.data.install.DbChecker
import io.github.edwh.interestingrocks.data.install.ManifestInfo
import java.io.File

/**
 * The database check of data.md 11.5 step 5 with the platform's own SQLite, which also proves the file opens on
 * the phone's engine: application_id, user_version, quick_check, meta.content_hash and the count of places.
 */
class AndroidDbChecker : DbChecker {
    override fun check(file: File, manifest: ManifestInfo): String? {
        val db = try {
            SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READONLY or SQLiteDatabase.NO_LOCALIZED_COLLATORS)
        } catch (e: Exception) {
            return "open: ${e.message}"
        }
        try {
            val appId = scalar(db, "PRAGMA application_id", emptyArray())
            if (appId != APPLICATION_ID.toString()) return "application_id $appId"
            val userVersion = scalar(db, "PRAGMA user_version", emptyArray())
            if (userVersion != manifest.schemaVersion.toString()) return "user_version $userVersion, expected ${manifest.schemaVersion}"
            val quick = scalar(db, "PRAGMA quick_check", emptyArray())
            if (quick != "ok") return "quick_check: $quick"
            val hash = scalar(db, "SELECT value FROM meta WHERE key = ?", arrayOf("content_hash"))
            if (hash != manifest.contentHash) return "meta.content_hash differs from the manifest"
            val count = scalar(db, "SELECT count(*) FROM places", emptyArray())
            if (count != manifest.places.toString()) return "places $count, expected ${manifest.places}"
            return null
        } catch (e: Exception) {
            return "${e.javaClass.simpleName}: ${e.message}"
        } finally {
            db.close()
        }
    }

    private fun scalar(db: SQLiteDatabase, sql: String, args: Array<String>): String? =
        db.rawQuery(sql, args).use { c -> if (c.moveToFirst()) c.getString(0) else null }

    companion object {
        /** "IRKS", data.md 1.1. */
        const val APPLICATION_ID = 1230130003L
    }
}
