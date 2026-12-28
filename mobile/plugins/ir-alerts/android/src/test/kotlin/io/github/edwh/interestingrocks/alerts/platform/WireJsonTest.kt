package io.github.edwh.interestingrocks.alerts.platform

import io.github.edwh.interestingrocks.alerts.engine.AlertKind
import io.github.edwh.interestingrocks.alerts.engine.AlertModel
import io.github.edwh.interestingrocks.alerts.engine.AlertPlace
import io.github.edwh.interestingrocks.alerts.engine.Nearest
import io.github.edwh.interestingrocks.alerts.engine.PhotoInfo
import io.github.edwh.interestingrocks.alerts.engine.StateOp
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The wire format of the plugin: what the page receives, and the strict reading of what it sends (alerts.md 2.2). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class WireJsonTest {
    private fun ops(json: String) = WireJson.parseOps(JSONArray(json))

    private fun badOps(json: String) {
        try {
            ops(json)
            fail("expected BadArgument for $json")
        } catch (e: BadArgument) {
            // expected
        }
    }

    @Test
    fun `RB-WIRE-01 a status has every key, with JSON null and not a missing key for what is unknown REQ-12`() {
        val s = ExploreStatus(RunState.PAUSED, PausedWhy.KILLED, 100L, null, null, null, listOf(Warn.NO_FIX_YET, Warn.BATTERY_SAVER), LastExit(5, ExitReason.SYSTEM), null)
        val j = WireJson.status(s)
        assertEquals(setOf("state", "pausedReason", "startedAtMs", "lastFixAtMs", "lastAlertAtMs", "watching", "warnings", "lastExit", "dataVersion", "engineVersion", "quietForSpeed"), j.keys().asSequence().toSet())
        assertFalse(j.getBoolean("quietForSpeed"))
        assertTrue(WireJson.status(s.copy(state = RunState.RUNNING, quietForSpeed = true)).getBoolean("quietForSpeed"))
        assertEquals("paused", j.getString("state"))
        assertEquals("killed", j.getString("pausedReason"))
        assertEquals(100L, j.getLong("startedAtMs"))
        assertTrue(j.isNull("lastFixAtMs") && j.has("lastFixAtMs"))
        assertTrue(j.isNull("watching") && j.has("watching"))
        assertEquals(listOf("no_fix_yet", "battery_saver"), (0 until 2).map { j.getJSONArray("warnings").getString(it) })
        assertEquals("system", j.getJSONObject("lastExit").getString("reason"))
        assertTrue(j.isNull("dataVersion"))
    }

    @Test
    fun `RB-WIRE-02 a running status carries the watching count REQ-12`() {
        val j = WireJson.status(ExploreStatus(RunState.RUNNING, null, 1, 2, 3, Watching(4, 1609), emptyList(), null, "v1"))
        assertTrue(j.getJSONObject("watching").isNull("nearest") && j.getJSONObject("watching").has("nearest"))
        assertEquals(4, j.getJSONObject("watching").getInt("places"))
        assertEquals(1609, j.getJSONObject("watching").getInt("withinM"))
        assertEquals("v1", j.getString("dataVersion"))
        assertTrue(j.isNull("pausedReason"))
    }

    @Test
    fun `RB-WIRE-11 the nearest place watched goes to the page with its name, distance and bearing REQ-12`() {
        val s = ExploreStatus(RunState.RUNNING, null, 1, 2, 3, Watching(4, 1609, Nearest("wells-a", "The Well", 400, 45)), emptyList(), null, "v1")
        val n = WireJson.status(s).getJSONObject("watching").getJSONObject("nearest")
        assertEquals(listOf("wells-a", "The Well", 400, 45), listOf(n.getString("id"), n.getString("name"), n.getInt("distanceM"), n.getInt("bearingDeg")))
    }

    @Test
    fun `RB-WIRE-03 a tap has the kind, the place ids, the navigate flag and the problem code REQ-12`() {
        val j = WireJson.tap(TapInfo("abc", TapKind.PLACES, listOf("a", "b"), true, null))
        assertEquals("places", j.getString("kind"))
        assertEquals(2, j.getJSONArray("placeIds").length())
        assertTrue(j.getBoolean("navigate"))
        assertTrue(j.isNull("problem"))
        assertEquals("location_off", WireJson.tap(TapInfo("problem-location_off", TapKind.PROBLEM, emptyList(), false, "location_off")).getString("problem"))
    }

    @Test
    fun `RB-WIRE-04 an outbox row has its action, ids and snapshot, or null for none REQ-12`() {
        val with = WireJson.outboxRow(OutboxEntry("u", 3, "al", "pl", 99, VisitSnapshot("The Well", "wells", 5150000, -100000)))
        assertEquals("visited", with.getString("action"))
        assertEquals(3L, with.getLong("seq"))
        assertEquals(-100000, with.getJSONObject("snapshot").getInt("lon5"))
        assertTrue(WireJson.outboxRow(OutboxEntry("u", 3, "al", "pl", 99, null)).isNull("snapshot"))
    }

    @Test
    fun `RB-WIRE-04b an outbox row carries the account it was marked for, or null for none (I-36) REQ-12 REQ-09`() {
        assertEquals("sync-a", WireJson.outboxRow(OutboxEntry("u", 3, "al", "pl", 99, null, account = "sync-a")).getString("account"))
        assertTrue(WireJson.outboxRow(OutboxEntry("u", 3, "al", "pl", 99, null)).isNull("account"))
    }

    @Test
    fun `RB-WIRE-05 an alert model carries every field the page's card reads REQ-12`() {
        val place = AlertPlace("p", "The Well", "wells", "Holy wells", null, 40, 90, 5150000, -100000, wanted = true, approx = false)
        val m = AlertModel(AlertKind.SINGLE, listOf(place), 1, "The Well", "text", null, emptyList(), null, PhotoInfo("a.jpg", "page", "CC BY", "A. Person"), "Photo: x")
        val j = WireJson.model(m)
        assertEquals("single", j.getString("kind"))
        assertTrue(j.isNull("bigText"))
        assertTrue(j.isNull("more"))
        assertEquals("A. Person", j.getJSONObject("photo").getString("artist"))
        assertTrue(j.getJSONArray("places").getJSONObject(0).isNull("kind"))
        assertTrue(j.getJSONArray("places").getJSONObject(0).getBoolean("wanted"))
        assertEquals("p", WireJson.alertShown("id", m).getJSONObject("model").getJSONArray("places").getJSONObject(0).getString("placeId"))
    }

    @Test
    fun `RB-WIRE-06 every state operation is read with its own fields REQ-12`() {
        val read = ops(
            """[{"op":"fire","placeId":"p","firedMs":1,"rearmMs":2,"lat5":3,"lon5":-4,"radiusM":60},{"op":"left","placeId":"p"},
               {"op":"rearm","placeId":"p","rearmMs":9},{"op":"forget","placeId":"p"},{"op":"log","atMs":7},{"op":"pruneLog","beforeMs":8}]""",
        )
        assertEquals(StateOp.Fire("p", 1, 2, 3, -4, 60), read[0])
        assertEquals(StateOp.Left("p"), read[1])
        assertEquals(StateOp.Rearm("p", 9), read[2])
        assertEquals(StateOp.Forget("p"), read[3])
        assertEquals(StateOp.Log(7), read[4])
        assertEquals(StateOp.PruneLog(8), read[5])
    }

    @Test
    fun `RB-WIRE-07 an operation with a missing, wrongly typed or fractional field is refused REQ-12`() {
        badOps("""[{"op":"left"}]""")
        badOps("""[{"op":"left","placeId":""}]""")
        badOps("""[{"op":"log","atMs":"7"}]""")
        badOps("""[{"op":"log","atMs":7.5}]""")
        badOps("""[{"op":"fire","placeId":"p","firedMs":1,"rearmMs":2,"lat5":3,"lon5":4}]""")
        badOps("""[{"op":"fire","placeId":"p","firedMs":1,"rearmMs":2,"lat5":99999999999,"lon5":4,"radiusM":5}]""")
        badOps("""[5]""")
        badOps("""[{"op":"drop"}]""")
        badOps("""[{"placeId":"p"}]""")
    }

    @Test
    fun `RB-WIRE-08 an absent list and a list that is too long are refused REQ-12`() {
        try {
            WireJson.parseOps(null)
            fail()
        } catch (e: BadArgument) {
            // expected
        }
        badOps("[" + (1..1001).joinToString(",") { """{"op":"log","atMs":$it}""" } + "]")
        assertEquals(1000, ops("[" + (1..1000).joinToString(",") { """{"op":"log","atMs":$it}""" } + "]").size)
    }

    @Test
    fun `RB-WIRE-09 marks are read as replace, add and remove with the three kinds each REQ-12`() {
        val c = WireJson.marksChange(JSONObject("""{"replace":{"visited":["a"],"hidden":[]},"add":{"wanted":["b"]}}"""))
        assertEquals(listOf("a"), c.replace!!.visited!!.toList())
        assertEquals(emptyList<String>(), c.replace!!.hidden!!.toList())
        assertNull(c.replace!!.wanted)
        assertEquals(listOf("b"), c.add!!.wanted!!.toList())
        assertNull(c.remove)
    }

    @Test
    fun `RB-WIRE-10 marks that are not lists of strings are refused REQ-12`() {
        for (bad in listOf("""{"replace":5}""", """{"replace":{"visited":5}}""", """{"add":{"visited":[1]}}""", """{"remove":{"hidden":{}}}""")) {
            try {
                WireJson.marksChange(JSONObject(bad))
                fail(bad)
            } catch (e: BadArgument) {
                // expected
            }
        }
    }
}
