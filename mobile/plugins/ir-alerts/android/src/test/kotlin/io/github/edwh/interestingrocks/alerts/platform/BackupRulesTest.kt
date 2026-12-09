package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.Fixtures
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The native store is kept out of backups (alerts.md section 10). The app's rules say so by naming only the user database. */
class BackupRulesTest {
    private val rules = listOf(
        "mobile/android/app/src/main/res/xml/backup_rules.xml",
        "mobile/android/app/src/main/res/xml/data_extraction_rules.xml",
    )

    private fun includes(text: String): List<String> =
        Regex("<include\\s+[^>]*path=\"([^\"]+)\"").findAll(text.replace(Regex("<!--[\\s\\S]*?-->"), "")).map { it.groupValues[1] }.toList()

    @Test
    fun `JV-BACKUP-01 the app's backup rules name only the user database, so ir-alerts db is never backed up REQ-12`() {
        for (r in rules) {
            val inc = includes(Fixtures.text(r))
            assertTrue("$r has an include list, so everything not named is left out", inc.isNotEmpty())
            assertFalse("$r: $inc", inc.any { it.contains(AlertStore.DB_NAME) })
            assertEquals(r, setOf("meSQLite.db"), inc.toSet())
        }
    }

    @Test
    fun `JV-BACKUP-02 no rule excludes by naming a database the backup would otherwise skip REQ-12`() {
        for (r in rules) assertFalse(r, Fixtures.text(r).replace(Regex("<!--[\\s\\S]*?-->"), "").contains("<exclude"))
    }
}
