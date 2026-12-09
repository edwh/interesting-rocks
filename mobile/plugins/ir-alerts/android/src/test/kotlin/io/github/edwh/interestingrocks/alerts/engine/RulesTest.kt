package io.github.edwh.interestingrocks.alerts.engine

import java.time.LocalDateTime
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Test

/** Eligibility (alerts.md 4.5), radius (4.6), quiet hours (4.8 rule Q) and ranking (4.4 step 15). */
class RulesTest {
    private val layers = listOf(
        LayerInfo(0, "wells", "Holy wells", false),
        LayerInfo(1, "prehistoric", "Prehistoric sites", false),
        LayerInfo(2, "goldsworthy", "Andy Goldsworthy", true),
        LayerInfo(3, "plaques", "Plaques", false),
    )

    private fun marks(visited: Set<Int> = emptySet(), wanted: Set<Int> = emptySet(), hidden: Set<Int> = emptySet()): MarksView =
        object : MarksView {
            override fun has(kind: MarkKind, n: Int): Boolean = when (kind) {
                MarkKind.VISITED -> n in visited
                MarkKind.WANTED -> n in wanted
                MarkKind.HIDDEN -> n in hidden
            }
        }

    private fun rec(n: Int = 1, layer: Int = 0, tier: Int = 1, access: Int = 0) = Record(n, 5100000, -100000, layer, tier, access, false)

    private fun ctx(settings: AlertSettings = AlertSettings(), m: MarksView = marks()): EligibilityContext {
        val s = settings.copy(layerKeys = listOf("wells", "prehistoric", "goldsworthy"))
        return EligibilityContext(s, Rules.alertLayerIndexes(s, layers), m)
    }

    private fun eligible(r: Record, c: EligibilityContext) = Rules.eligible(r.n, r.layer, r.tier, r.access, c)

    @Test
    fun `JV-RULES-01 the alert layers are the chosen keys that exist as layer indexes REQ-12`() {
        val s = AlertSettings(layerKeys = listOf("wells", "nosuchlayer", "goldsworthy"))
        assertEquals(setOf(0, 2), Rules.alertLayerIndexes(s, layers))
    }

    @Test
    fun `JV-RULES-02 a place in an alert layer at tier 1 is eligible and a layer that is off is not REQ-12`() {
        assertEquals(true, eligible(rec(), ctx()))
        assertEquals(false, eligible(rec(layer = 3), ctx()))
    }

    @Test
    fun `JV-RULES-03 with highlights only tier 2 is not eligible and with it off it is REQ-12`() {
        assertEquals(false, eligible(rec(tier = 2), ctx()))
        assertEquals(true, eligible(rec(tier = 2), ctx(AlertSettings(highlightsOnly = false))))
    }

    @Test
    fun `JV-RULES-04 a place that is gone never alerts even if wanted and limited or unknown access does REQ-12`() {
        assertEquals(false, eligible(rec(access = 3), ctx()))
        assertEquals(false, eligible(rec(access = 3), ctx(m = marks(wanted = setOf(1)))))
        assertEquals(true, eligible(rec(access = 1), ctx()))
        assertEquals(true, eligible(rec(access = 2), ctx()))
    }

    @Test
    fun `JV-RULES-05 a hidden place never alerts even if wanted REQ-12`() {
        assertEquals(false, eligible(rec(), ctx(m = marks(hidden = setOf(1)))))
        assertEquals(false, eligible(rec(), ctx(m = marks(hidden = setOf(1), wanted = setOf(1)))))
    }

    @Test
    fun `JV-RULES-06 a visited place does not alert while only unvisited places are wanted and does when that is off REQ-12`() {
        assertEquals(false, eligible(rec(), ctx(m = marks(visited = setOf(1)))))
        assertEquals(true, eligible(rec(), ctx(AlertSettings(onlyUnvisited = false), marks(visited = setOf(1)))))
    }

    @Test
    fun `JV-RULES-07 a wanted place alerts whatever its layer or tier REQ-12`() {
        assertEquals(true, eligible(rec(layer = 3, tier = 2), ctx(m = marks(wanted = setOf(1)))))
    }

    @Test
    fun `JV-RULES-08 wanted and visited is excluded only while onlyUnvisited is true REQ-12`() {
        val m = marks(wanted = setOf(1), visited = setOf(1))
        assertEquals(false, eligible(rec(layer = 3), ctx(m = m)))
        assertEquals(true, eligible(rec(layer = 3), ctx(AlertSettings(onlyUnvisited = false), m)))
    }

    private fun radius(key: String, n: Nearness, approx: Boolean = false) = Rules.radiusFor(key, n, approx)

    @Test
    fun `JV-RULES-09 ordinary layers 75 100 and 150 metres REQ-12`() {
        assertEquals(listOf(75, 100, 150), listOf(radius("wells", Nearness.CLOSE), radius("wells", Nearness.NORMAL), radius("wells", Nearness.WIDE)))
    }

    @Test
    fun `JV-RULES-10 large-site layers 110 150 and 225 metres for each of the four layers REQ-12`() {
        for (key in listOf("prehistoric", "follies", "trees", "caves")) {
            assertEquals(key, listOf(110, 150, 225), listOf(radius(key, Nearness.CLOSE), radius(key, Nearness.NORMAL), radius(key, Nearness.WIDE)))
        }
    }

    @Test
    fun `JV-RULES-11 an approximate place adds 100 metres and the biggest radius is 325 REQ-12`() {
        assertEquals(200, radius("wells", Nearness.NORMAL, true))
        assertEquals(325, radius("prehistoric", Nearness.WIDE, true))
    }

    private fun at(h: Int, m: Int): Long = LocalDateTime.of(2026, 6, 14, h, m, 0).toInstant(ZoneOffset.UTC).toEpochMilli()

    private val qh = QuietHours(true, 1320, 420)

    @Test
    fun `JV-RULES-12 quiet hours across midnight 21-59 is not quiet 22-00 is 06-59 is and 07-00 is not REQ-12`() {
        assertEquals(false, Rules.isQuiet(at(21, 59), 0, qh))
        assertEquals(true, Rules.isQuiet(at(22, 0), 0, qh))
        assertEquals(true, Rules.isQuiet(at(23, 59), 0, qh))
        assertEquals(true, Rules.isQuiet(at(0, 0), 0, qh))
        assertEquals(true, Rules.isQuiet(at(6, 59), 0, qh))
        assertEquals(false, Rules.isQuiet(at(7, 0), 0, qh))
    }

    @Test
    fun `JV-RULES-13 the zone offset moves the hours REQ-12`() {
        assertEquals(true, Rules.isQuiet(at(21, 0), 60, qh))
        assertEquals(false, Rules.isQuiet(at(20, 59), 60, qh))
        assertEquals(false, Rules.isQuiet(at(6, 30), 60, qh))
        assertEquals(true, Rules.isQuiet(at(3, 0), -300, qh))
    }

    @Test
    fun `JV-RULES-14 a window inside one day has start before end REQ-12`() {
        val day = QuietHours(true, 780, 840)
        assertEquals(false, Rules.isQuiet(at(12, 59), 0, day))
        assertEquals(true, Rules.isQuiet(at(13, 0), 0, day))
        assertEquals(true, Rules.isQuiet(at(13, 59), 0, day))
        assertEquals(false, Rules.isQuiet(at(14, 0), 0, day))
    }

    @Test
    fun `JV-RULES-15 disabled or start equal to end is never quiet REQ-12`() {
        assertEquals(false, Rules.isQuiet(at(23, 0), 0, QuietHours(false, 1320, 420)))
        assertEquals(false, Rules.isQuiet(at(23, 0), 0, QuietHours(true, 600, 600)))
    }

    @Test
    fun `JV-RULES-16 a time before 1970 still lands in 0 to 1439 REQ-12`() {
        assertEquals(true, Rules.isQuiet(-60000L, 0, qh))
        assertEquals(false, Rules.isQuiet(-60000L * 600, 0, qh))
    }

    private class R(
        override val place: AlertPlace,
        override val n: Int,
        override val tier: Int,
        override val curated: Boolean,
    ) : Rankable

    private fun p(id: String, distanceM: Int = 50, n: Int = 1, tier: Int = 1, curated: Boolean = false, wanted: Boolean = false) =
        R(AlertPlace(id, id, "wells", "Holy wells", null, distanceM, 0, 0, 0, wanted, false), n, tier, curated)

    private fun order(xs: List<R>) = Rules.rankPlaces(xs).map { it.place.placeId }

    @Test
    fun `JV-RULES-17 wanted first then a curated layer then tier 1 then nearer then the lower row number REQ-12`() {
        val list = listOf(
            p("near-tier2", distanceM = 10, tier = 2, n = 1),
            p("far-tier1", distanceM = 90, n = 2),
            p("curated", distanceM = 80, curated = true, n = 3, tier = 2),
            p("wanted", distanceM = 99, wanted = true, n = 4, tier = 2),
            p("near-tier1", distanceM = 20, n = 5),
        )
        assertEquals(listOf("wanted", "curated", "near-tier1", "far-tier1", "near-tier2"), order(list))
    }

    @Test
    fun `JV-RULES-18 equal in everything but the row number the lower n goes first REQ-12`() {
        assertEquals(listOf("a", "b"), order(listOf(p("b", n = 9), p("a", n = 4))))
    }

    @Test
    fun `JV-RULES-19 ranking does not change the list it is given REQ-12`() {
        val list = listOf(p("b", n = 9), p("a", n = 4))
        Rules.rankPlaces(list)
        assertEquals(listOf("b", "a"), list.map { it.place.placeId })
    }
}
