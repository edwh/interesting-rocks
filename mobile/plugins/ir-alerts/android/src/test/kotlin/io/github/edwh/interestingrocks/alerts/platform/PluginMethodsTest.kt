package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.Fixtures
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The three descriptions of the plugin's surface agree (alerts.md 2.1): the `@PluginMethod` names in Kotlin, the keys of the
 * TypeScript interface and the browser implementation's methods; and the events, and the rejection codes.
 */
class PluginMethodsTest {
    private val base = "mobile/plugins/ir-alerts"
    private val definitions: String get() = Fixtures.text("$base/src/definitions.ts")
    private val web: String get() = Fixtures.text("$base/src/web.ts")
    private val plugin: String get() = Fixtures.text("$base/android/src/main/kotlin/io/github/edwh/interestingrocks/alerts/IrAlertsPlugin.kt")

    /** Methods the Capacitor base class provides for every plugin. */
    private val inherited = setOf("addListener", "removeAllListeners")

    private fun interfaceBody(): String {
        val start = definitions.indexOf("export interface IrAlertsPlugin")
        return definitions.substring(start, definitions.indexOf("\n}\n", start))
    }

    private fun tsMethods(): Set<String> = Regex("^  (\\w+)\\(", RegexOption.MULTILINE).findAll(interfaceBody()).map { it.groupValues[1] }.toSet() - inherited

    @Test
    fun `JV-PLUGIN-01 the Kotlin plugin methods are exactly the TypeScript interface's methods REQ-12`() {
        val kotlin = Regex("@PluginMethod\\s+(?:override\\s+)?fun\\s+(\\w+)").findAll(plugin).map { it.groupValues[1] }.toSet()
        assertEquals(tsMethods(), kotlin)
    }

    @Test
    fun `JV-PLUGIN-02 the browser implementation has every method of the interface REQ-12`() {
        val body = web.substring(web.indexOf("export class IrAlertsWeb"))
        val webMethods = Regex("^  async (\\w+)\\(", RegexOption.MULTILINE).findAll(body).map { it.groupValues[1] }.toSet()
        assertTrue("missing from web.ts: ${tsMethods() - webMethods}", webMethods.containsAll(tsMethods()))
        assertEquals("web.ts has a method the interface does not: ${webMethods - tsMethods()}", emptySet<String>(), webMethods - tsMethods() - setOf("heldForTests"))
    }

    @Test
    fun `JV-PLUGIN-03 the events the plugin sends are exactly the events the interface lists REQ-12`() {
        val ts = Regex("addListener\\(event: '(\\w+)'").findAll(interfaceBody()).map { it.groupValues[1] }.toSet()
        val kotlin = Regex("notifyListeners\\(\"(\\w+)\"").findAll(plugin).map { it.groupValues[1] }.toSet()
        assertEquals(setOf("statusChanged", "outboxChanged", "notificationTapped", "alertShown", "compass"), ts)
        assertEquals(ts, kotlin)
    }

    @Test
    fun `JV-PLUGIN-04 the rejection codes of the interface are those the Kotlin code can send REQ-12`() {
        val block = definitions.substringAfter("export const REJECTION_CODES = [").substringBefore("] as const")
        val ts = Regex("'([A-Z_]+)'").findAll(block).map { it.groupValues[1] }.toSet()
        val kotlin = StartRejection.values().map { it.code }.toSet() + setOf("UNAVAILABLE", "BAD_ARGUMENT")
        assertEquals(kotlin, ts)
        assertEquals(13, ts.size)
    }

    @Test
    fun `JV-PLUGIN-05 the plugin class carries the name and the permission aliases the page expects, and each handler is used REQ-12`() {
        assertTrue(plugin.contains("@CapacitorPlugin("))
        assertTrue(plugin.contains("name = \"IrAlerts\""))
        for (alias in listOf("fineLocation", "coarseLocation", "notifications")) assertTrue(alias, plugin.contains("alias = \"$alias\""))
        val reg = Fixtures.text("mobile/android/app/src/main/assets/capacitor.plugins.json")
        assertTrue("the registered class is the one in the library", reg.contains("io.github.edwh.interestingrocks.alerts.IrAlertsPlugin"))
        assertFalse("the interface no longer has ping", definitions.contains("ping("))
    }
}
