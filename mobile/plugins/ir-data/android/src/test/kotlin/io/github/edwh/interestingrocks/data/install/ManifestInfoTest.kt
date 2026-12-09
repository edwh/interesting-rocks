package io.github.edwh.interestingrocks.data.install

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.fail
import org.junit.Test

class ManifestInfoTest {
    @Test
    fun `JV-DATA-05 names follow data md 11-2 REQ-05`() {
        val m = Release(dataVersion = "2026-11-30.0.286e0343").manifest()
        assertEquals("places_2026_11_30_0_286e0343", m.dbName)
        assertEquals("places_2026_11_30_0_286e0343SQLite.db", m.dbFileName)
        assertEquals("points/places-2026-11-30.0.286e0343.pts", m.pointsFile)
        assertEquals("places-2026-11-30.0.286e0343.db", m.db.rawName)
        assertEquals(267L, m.places)
    }

    @Test
    fun `JV-DATA-06 unsafe or incomplete manifests are refused REQ-05`() {
        val r = Release()
        for (bad in listOf(
            r.manifestJson(dbOverride = mapOf("file" to "../../databases/meSQLite.db.gz")),
            r.manifestJson(dbOverride = mapOf("file" to "places.db")),
            r.manifestJson(pointsOverride = mapOf("sha256" to "XYZ")),
            r.manifestJson(dbOverride = mapOf("gzipBytes" to 0)),
            r.manifestJson().replace("\"dataVersion\":\"2026-11-30.0.6c13c002\"", "\"dataVersion\":\"a/b\""),
            "{}",
            "not json",
        )) {
            try {
                ManifestInfo.parse(bad)
                fail("accepted: $bad")
            } catch (_: MiniJson.ParseException) {
            }
        }
    }

    @Test
    fun `JV-DATA-07 the small JSON reader reads what it writes and the fixture manifest REQ-05`() {
        val v = linkedMapOf("a" to "x\"y\\z\n\u0001", "n" to 12L, "d" to 1.5, "t" to true, "z" to null, "l" to listOf(1L, "b"))
        assertEquals(v, MiniJson.parse(MiniJson.write(v)))
        assertEquals("\u00e9", MiniJson.parse("\"\\u00e9\""))
        assertNull(MiniJson.parse(" null "))
        val expected = Fixtures.v1Expected
        assertEquals("2026-11-30.0.6c13c002", expected["dataVersion"])
    }
}
