package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.Fixtures
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The plugin's manifest, read as text (alerts.md 3.6): what it asks for, what it exports, and what it never asks for. */
class ManifestTest {
    private val path = "mobile/plugins/ir-alerts/android/src/main/AndroidManifest.xml"
    private val xml: String get() = Fixtures.text(path).replace(Regex("<!--[\\s\\S]*?-->"), "")

    /** Self-closing elements, and elements with content up to their own closing tag. */
    private fun elements(name: String): List<String> =
        Regex("<$name\\b[^>]*/>|<$name\\b[^>]*[^/]>[\\s\\S]*?</$name>").findAll(xml).map { it.value }.toList()

    private fun attr(element: String, name: String): String? = Regex("\\b$name=\"([^\"]*)\"").find(element.substringBefore(">"))?.groupValues?.get(1)

    private fun permissions(): List<Pair<String, String?>> =
        elements("uses-permission").map { attr(it, "android:name")!!.removePrefix("android.permission.") to attr(it, "tools:node") }

    @Test
    fun `JV-MANIFEST-01 the plugin asks for exactly the permissions the design lists REQ-12`() {
        val asked = permissions().filter { it.second == null }.map { it.first }.toSet()
        assertEquals(
            setOf(
                "ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "FOREGROUND_SERVICE", "FOREGROUND_SERVICE_LOCATION",
                "POST_NOTIFICATIONS", "RECEIVE_BOOT_COMPLETED", "VIBRATE", "INTERNET",
            ),
            asked,
        )
    }

    @Test
    fun `JV-MANIFEST-08 no exact alarm and no wake lock is asked for, the silence timer being an inexact alarm (decision I-35) REQ-12`() {
        val named = permissions().map { it.first }
        for (p in listOf("SCHEDULE_EXACT_ALARM", "USE_EXACT_ALARM", "WAKE_LOCK")) assertFalse(p, p in named)
    }

    @Test
    fun `JV-MANIFEST-02 background location is never asked for, and any mention of it is a removal REQ-12`() {
        val mentions = permissions().filter { it.first == "ACCESS_BACKGROUND_LOCATION" }
        for (m in mentions) assertEquals("a declaration of background location, not a removal of it", "remove", m.second)
        // However it is written, no element other than a removal may name it.
        val lines = xml.lines().filter { it.contains("ACCESS_BACKGROUND_LOCATION") }
        for (l in lines) assertTrue(l, l.contains("tools:node=\"remove\""))
    }

    @Test
    fun `JV-MANIFEST-03 the service is the location type, not exported and survives the task being removed REQ-12`() {
        val s = elements("service").single()
        assertEquals(".platform.ExploreService", attr(s, "android:name"))
        assertEquals("false", attr(s, "android:exported"))
        assertEquals("location", attr(s, "android:foregroundServiceType"))
        assertEquals("false", attr(s, "android:stopWithTask"))
    }

    @Test
    fun `JV-MANIFEST-04 the receivers are not exported and the boot receiver listens for the two restarts only REQ-12`() {
        val receivers = elements("receiver")
        assertEquals(setOf(".platform.ActionReceiver", ".platform.BootReceiver"), receivers.map { attr(it, "android:name") }.toSet())
        for (r in receivers) assertEquals(attr(r, "android:name"), "false", attr(r, "android:exported"))
        val boot = receivers.single { attr(it, "android:name") == ".platform.BootReceiver" }
        val actions = Regex("<action android:name=\"([^\"]+)\"").findAll(boot).map { it.groupValues[1] }.toSet()
        assertEquals(setOf("android.intent.action.BOOT_COMPLETED", "android.intent.action.MY_PACKAGE_REPLACED"), actions)
    }

    @Test
    fun `JV-MANIFEST-05 no component of the main manifest is exported and none is the debug receiver REQ-12`() {
        assertFalse(xml.contains("android:exported=\"true\""))
        assertFalse(xml.contains("DebugReceiver"))
        assertFalse(xml.contains("DebugHooks"))
    }

    @Test
    fun `JV-MANIFEST-06 the geo query is declared so the Directions button can tell whether a map app exists REQ-12`() {
        assertTrue(xml.contains("<queries>"))
        assertTrue(xml.contains("android:scheme=\"geo\""))
    }

    @Test
    fun `JV-MANIFEST-07 the service type is the only foreground service type named, and the intent actions match the code REQ-12`() {
        assertFalse(xml.contains("FOREGROUND_SERVICE_DATA_SYNC"))
        assertEquals(1, Regex("foregroundServiceType=").findAll(xml).count())
        assertEquals("io.github.edwh.interestingrocks.alerts.platform.ExploreService", Intents.SERVICE_CLASS)
        assertEquals("io.github.edwh.interestingrocks.alerts.platform.ActionReceiver", Intents.RECEIVER_CLASS)
    }
}
