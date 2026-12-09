package io.github.edwh.interestingrocks.alerts.platform

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import io.github.edwh.interestingrocks.alerts.engine.AlertSettings
import io.github.edwh.interestingrocks.alerts.engine.BuzzStyle
import io.github.edwh.interestingrocks.alerts.engine.Nearness
import io.github.edwh.interestingrocks.alerts.engine.QuietHours
import io.github.edwh.interestingrocks.alerts.engine.Units
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The pointer file, the settings and the stored configuration, as the service reads them when it wakes. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ConfigReadersTest {
    private lateinit var context: Context
    private var store: AlertStore? = null

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        context.deleteDatabase(AlertStore.DB_NAME)
    }

    @After
    fun tearDown() {
        store?.close()
    }

    private fun openStore(): AlertStore = AlertStore(context).also { store = it }

    // ---- active.json ----

    @Test
    fun `RB-CONFIG-01 the pointer's current version is read, with the photo base REQ-12`() {
        val v = ActiveJson.parse(DataFixtures.activeJson())!!
        assertEquals(DataFixtures.DATA_VERSION, v.dataVersion)
        assertEquals(DataFixtures.CONTENT_HASH, v.contentHash)
        assertEquals(1, v.schemaVersion)
        assertEquals(1, v.pointsFormat)
        assertEquals(DataFixtures.DB_NAME, v.dbName)
        assertEquals(DataFixtures.POINTS_FILE, v.pointsFile)
        assertEquals(DataFixtures.PHOTO_BASE, v.photoBase)
    }

    @Test
    fun `RB-CONFIG-02 a null photo base is null, and the previous version is ignored REQ-12`() {
        assertNull(ActiveJson.parse(DataFixtures.activeJson(photoBase = null))!!.photoBase)
        val text = DataFixtures.activeJson().replace("\"previous\": null", "\"previous\": { \"dbName\": \"places_old\" }")
        assertEquals(DataFixtures.DB_NAME, ActiveJson.parse(text)!!.dbName)
    }

    @Test
    fun `RB-CONFIG-03 a pointer that is not JSON, has no current version or lacks a required field is null REQ-12`() {
        assertNull(ActiveJson.parse("not json"))
        assertNull(ActiveJson.parse(""))
        assertNull(ActiveJson.parse("{\"format\":1,\"current\":null}"))
        assertNull(ActiveJson.parse("{\"format\":1}"))
        assertNull(ActiveJson.parse(DataFixtures.activeJson().replace("\"dbName\"", "\"dbNameX\"")))
        assertNull(ActiveJson.parse(DataFixtures.activeJson().replace("\"pointsFile\"", "\"pointsFileX\"")))
        assertNull(ActiveJson.parse(DataFixtures.activeJson().replace("\"format\": 1,", "\"format\": 2,")))
    }

    // ---- settings ----

    private val custom = AlertSettings(
        layerKeys = listOf("wells", "caves"),
        highlightsOnly = false,
        onlyUnvisited = false,
        nearness = Nearness.WIDE,
        buzz = BuzzStyle.SOUND,
        quietHours = QuietHours(false, 60, 120),
        includeVehicles = true,
        units = Units.KM,
        showNamesOnLockScreen = false,
        pictures = false,
        autoStopHours = 8,
    )

    @Test
    fun `RB-CONFIG-04 settings written as JSON read back equal, and the wire spelling is the page's REQ-12`() {
        val text = SettingsJson.toJson(custom)
        assertEquals(custom, SettingsJson.parse(text))
        val o = org.json.JSONObject(text)
        assertEquals("wide", o.getString("nearness"))
        assertEquals("km", o.getString("units"))
        assertEquals(60, o.getJSONObject("quietHours").getInt("startMin"))
        assertEquals(8, o.getInt("autoStopHours"))
    }

    @Test
    fun `RB-CONFIG-05 a missing key takes the default and an invalid value takes the default REQ-12`() {
        val d = AlertSettings()
        assertEquals(d, SettingsJson.parse("{}"))
        assertEquals(d, SettingsJson.parse("not json"))
        assertEquals(d, SettingsJson.parse(""))
        val s = SettingsJson.parse("""{"nearness":"huge","buzz":"loud","units":"furlongs","autoStopHours":5,"highlightsOnly":"yes","pictures":3}""")
        assertEquals(d, s)
    }

    @Test
    fun `RB-CONFIG-06 the quiet hours are clamped to a day and layer keys keep only strings, an empty list staying empty REQ-12`() {
        val s = SettingsJson.parse("""{"quietHours":{"enabled":true,"startMin":2000,"endMin":-5},"layerKeys":["wells",7,null,"caves"]}""")
        assertEquals(QuietHours(true, 1439, 0), s.quietHours)
        assertEquals(listOf("wells", "caves"), s.layerKeys)
        assertEquals(emptyList<String>(), SettingsJson.parse("""{"layerKeys":[]}""").layerKeys)
    }

    @Test
    fun `RB-CONFIG-07 the four auto stop values are accepted and nothing else REQ-12`() {
        for (h in listOf(0, 3, 8, 24)) assertEquals(h, SettingsJson.parse("""{"autoStopHours":$h}""").autoStopHours)
        for (h in listOf(1, 2, 12, 48, -3)) assertEquals(0, SettingsJson.parse("""{"autoStopHours":$h}""").autoStopHours)
    }

    // ---- the stored configuration ----

    @Test
    fun `RB-CONFIG-08 configure stores the settings, the disclosure version and the user agent in meta in one step REQ-12`() {
        val s = openStore()
        val config = AlertConfig(s)
        assertEquals(AlertSettings(), config.settings())
        assertEquals(0, config.disclosureVersion())
        assertEquals(AlertConfig.DEFAULT_USER_AGENT, config.userAgent())
        config.saveSettings(custom, 1, "InterestingRocks/9.9 (test)")
        val again = AlertConfig(AlertStore(context).also { store?.close(); store = it })
        assertEquals(custom, again.settings())
        assertEquals(1, again.disclosureVersion())
        assertEquals("InterestingRocks/9.9 (test)", again.userAgent())
        assertEquals(custom, SettingsJson.parse(s.getMeta("settings_json")!!))
    }

    @Test
    fun `RB-CONFIG-09 a damaged settings value gives the defaults and a non-numeric disclosure version gives zero REQ-12`() {
        val s = openStore()
        s.putMeta("settings_json", "{{{")
        s.putMeta("disclosure_version", "abc")
        val config = AlertConfig(s)
        assertEquals(AlertSettings(), config.settings())
        assertEquals(0, config.disclosureVersion())
    }

    @Test
    fun `RB-CONFIG-10 the data file paths are stored together and read back, or are null when any is missing REQ-12`() {
        val s = openStore()
        val config = AlertConfig(s)
        assertNull(config.storedDataFiles())
        val files = StoredDataFiles("/data/a.pts", "/data/b.db", "v1", "hash1")
        config.saveDataFiles(files)
        assertEquals(files, config.storedDataFiles())
        assertEquals("/data/a.pts", s.getMeta("points_path"))
        assertEquals("/data/b.db", s.getMeta("places_path"))
        assertEquals("v1", s.getMeta("data_version"))
        assertEquals("hash1", s.getMeta("content_hash"))
        s.deleteMeta("content_hash")
        assertNull(config.storedDataFiles())
    }
}
