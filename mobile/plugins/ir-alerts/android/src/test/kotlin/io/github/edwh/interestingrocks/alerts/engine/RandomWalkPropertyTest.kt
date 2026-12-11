package io.github.edwh.interestingrocks.alerts.engine

import java.security.MessageDigest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A property test with a seeded generator (alerts.md 12.1 and 12.2): over 20,000 random fixes in dense and sparse place
 * sets, no told place is told again before its re-arm, never more than 6 alerts in any hour, never within 60 s of the
 * last, never in quiet hours, never for a hidden, visited or gone place. The generator and the walk are the ones of
 * core/src/alerts/randomWalk.test.ts, ported line by line.
 *
 * It is also a differential test: every decision of every walk goes into a SHA-256, and the digest must equal the one
 * the TypeScript engine gives for the same walk (made by src/test/ts-digest/walkDigest.ts). So the two engines agree
 * on 60,000 fixes that nobody wrote by hand.
 */
class RandomWalkPropertyTest {
    /** mulberry32, as in the TypeScript test. */
    private class Rng(seed: Int) {
        private var a = seed

        fun next(): Double {
            a += 0x6d2b79f5
            var t = a
            t = (t xor (t ushr 15)) * (t or 1)
            t = t xor (t + (t xor (t ushr 7)) * (t or 61))
            return ((t xor (t ushr 14)).toLong() and 0xffffffffL).toDouble() / 4294967296.0
        }
    }

    private class Scenario(val name: String, val places: Int, val spanLat: Double, val spanLon: Double, val seed: Int, val digest: String, val alerts: Int)

    private class Result(val violations: List<String>, val alerts: Int, val reasons: Set<NoneReason>, val digest: String)

    private fun opText(o: StateOp): String = when (o) {
        is StateOp.Fire -> "fire,${o.placeId},${o.firedMs},${o.rearmMs},${o.lat5},${o.lon5},${o.radiusM}"
        is StateOp.Left -> "left,${o.placeId}"
        is StateOp.Forget -> "forget,${o.placeId}"
        is StateOp.Rearm -> "rearm,${o.placeId},${o.rearmMs}"
        is StateOp.Log -> "log,${o.atMs}"
        is StateOp.PruneLog -> "pruneLog,${o.beforeMs}"
    }

    private fun line(d: Decision): String = listOf(
        d.status.wire,
        d.reason?.wire ?: "",
        d.alert?.kind?.wire ?: "",
        d.alert?.title ?: "",
        d.alert?.text ?: "",
        (d.alert?.places ?: emptyList()).joinToString(";") { "${it.placeId}/${it.distanceM}/${it.bearingDeg}" },
        d.ops.joinToString(";") { opText(it) },
        "${d.request.level},${d.request.intervalMs},${d.request.minDistM},${d.request.maxDelayMs}",
        d.nearestM?.let { Math.floor(it * 1000 + 0.5).toLong().toString() } ?: "null",
    ).joinToString("|")

    private fun run(sc: Scenario): Result {
        val rand = Rng(sc.seed)
        val lat0 = 51.5
        val lon0 = -1.0
        val places = (0 until sc.places).map { i ->
            val layer = Math.floor(rand.next() * 4).toInt()
            val tier = if (rand.next() < 0.7) 1 else 2
            val access = if (rand.next() < 0.05) 3 else Math.floor(rand.next() * 3).toInt()
            val approx = rand.next() < 0.2
            val lat = Math.floor((lat0 + (rand.next() - 0.5) * sc.spanLat) * 1e5 + 0.5) / 1e5
            val lon = Math.floor((lon0 + (rand.next() - 0.5) * sc.spanLon) * 1e5 + 0.5) / 1e5
            TestPlace(i + 1, "p${i + 1}", layer, lat, lon, tier = tier, access = access, approx = approx)
        }
        val byId = places.associateBy { it.id }
        fun pick(share: Double): List<Int> = places.filter { rand.next() < share }.map { it.n }
        val visited = pick(0.1)
        val hidden = pick(0.05)
        val wanted = pick(0.05)
        val marks = Marks()
        marks.set(MarkKind.VISITED, visited)
        marks.set(MarkKind.HIDDEN, hidden)
        marks.set(MarkKind.WANTED, wanted)
        val world = TestWorlds.build(places)
        val settings = AlertSettings(highlightsOnly = rand.next() < 0.5, onlyUnvisited = true)
        val engine = AlertEngine(EngineParts(world.index, world.directory, marks, settings))

        var lat = lat0
        var heading = 0.0
        var lon = lon0
        var elapsed = 0L
        var skew = 0L
        val wall0 = java.time.LocalDateTime.of(2026, 6, 14, 6, 0, 0).toInstant(java.time.ZoneOffset.UTC).toEpochMilli()
        val violations = ArrayList<String>()
        val alerts = ArrayList<Long>()
        val lastFired = HashMap<String, Long>()
        val reasons = HashSet<NoneReason>()
        val sha = MessageDigest.getInstance("SHA-256")

        for (i in 0 until 20000) {
            val r = rand.next()
            val stepM = if (r < 0.85) rand.next() * 25 else if (r < 0.97) 50 + rand.next() * 300 else 1000 + rand.next() * 4000
            if (rand.next() < 0.4) heading = rand.next() * Math.PI * 2 // often on in the same direction (review 5, L7)
            val ang = heading
            lat += (stepM * StrictMath.cos(ang)) / 111194.9266
            lon += (stepM * StrictMath.sin(ang)) / (111194.9266 * StrictMath.cos((lat * Math.PI) / 180))
            if (Math.abs(lat - lat0) > sc.spanLat) lat = lat0 + (rand.next() - 0.5) * sc.spanLat
            if (Math.abs(lon - lon0) > sc.spanLon) lon = lon0 + (rand.next() - 0.5) * sc.spanLon
            elapsed += if (rand.next() < 0.03) 0 else 1000 + Math.floor(rand.next() * 119000).toLong()
            if (rand.next() < 0.02) elapsed += 120000 + Math.floor(rand.next() * 600000).toLong() // a gap of 2 to 12 minutes (review 5, L7)
            if (rand.next() < 0.002) skew += 20L * 3600 * 1000 + Math.floor(rand.next() * 5 * 24 * 3600 * 1000).toLong()
            val acc = rand.next()
            val accuracy: Double? = if (acc < 0.05) null else if (acc < 0.15) 70.0 else if (acc < 0.5) 20.0 else 40.0
            val speed: Double? = if (rand.next() < 0.3) null else if (rand.next() < 0.1) 7 + rand.next() * 10 else rand.next() * 3
            val f = Fix(wall0 + elapsed + skew, elapsed, lat, lon, accuracy, speed, 60)
            val d = engine.onFix(f)
            sha.update((line(d) + "\n").toByteArray(Charsets.UTF_8))
            d.reason?.let { reasons.add(it) }
            if (d.status != Status.ALERT) continue
            val told = d.ops.filterIsInstance<StateOp.Fire>().map { it.placeId }
            alerts.add(f.wallMs)
            val local = (((Math.floorDiv(f.wallMs, 60000L) + f.utcOffsetMin) % 1440) + 1440) % 1440
            if (local >= 1320 || local < 420) violations.add("alert in quiet hours at local minute $local")
            for (id in told) {
                val p = byId.getValue(id)
                if (p.access == 3) violations.add("$id is gone")
                if (marks.has(MarkKind.HIDDEN, p.n)) violations.add("$id is hidden")
                if (marks.has(MarkKind.VISITED, p.n)) violations.add("$id is visited")
                val before = lastFired[id]
                if (before != null && f.wallMs - before < Policy.coolDownMs) violations.add("$id told again after ${f.wallMs - before} ms")
                lastFired[id] = f.wallMs
            }
        }
        for (i in 1 until alerts.size) {
            if (alerts[i] - alerts[i - 1] < Policy.minGapMs) violations.add("alerts ${alerts[i] - alerts[i - 1]} ms apart")
            if (i >= Policy.maxAlertsPerHour) {
                val first = alerts[i - Policy.maxAlertsPerHour]
                if (alerts[i] - first < Policy.hourMs) violations.add("${Policy.maxAlertsPerHour + 1} alerts in ${alerts[i] - first} ms")
            }
        }
        val digest = sha.digest().joinToString("") { "%02x".format(it) }
        return Result(violations.take(5), alerts.size, reasons, digest)
    }

    // The digests and alert counts are those of the TypeScript engine on the same walks (src/test/ts-digest/walkDigest.ts).
    // Regenerated for review 2's AN-02 (a coarse fix moves the request plan) and again for review 3's FA-01 (a coarse call
    // for high accuracy is a bounded burst; level 0 with no position ends after 120 s) and FA-02 (such a call that is not a
    // movement does what the silence rule had due): the requests changed, the alerts did not. Regenerated again for the
    // driving latch (policy version 2, trips.md 6.2): one fix in ten of these walks states 7 to 17 m/s, so the latch
    // holds some alerts back (588, 54 and 552 alerts before it). Regenerated for the latch as corrected after review 5
    // (decision I-63, trips.md 6.2 as corrected the same night), with gaps of 2 to 12 minutes added to the walk and a
    // heading that often carries on (L7; about 30% of its fixes state no speed): the walk is no longer the same walk, so
    // the counts are not comparable with the ones before. CU-ALERT-250 checks that the latch begins, and ends both by a
    // walk and by the five minutes, in each of the three. Made again for the third version of the rule (the walk judged
    // whole, the hold started again over the gate): the alert counts are the same, the decisions on the way are not. Made
    // again for the fourth version (a step of unknown speed never ends driving; two steps running over 3 m/s move the walk's
    // start; the hold starts again for a quarter of an hour at most): the same alert counts; the first two digests changed,
    // the third did not. Each walk reaches a step of unknown speed while driving (2 to 6 times) and two fast steps running
    // (3 to 6 times); none drives a quarter of an hour, which the traces and JV-ENGINE-98 cover.
    private val scenarios = listOf(
        Scenario("dense", 400, 0.014, 0.022, 20260614, "eb8139d76d8999c197c165632dbf026729b8a00f26fb8144f95efa7cdc91c71d", 674),
        Scenario("sparse", 150, 0.06, 0.09, 7, "13d84ec85676fe62adce8475b0aa54353aae3f081e3e5b654d2f34042a737256", 63),
        Scenario("dense, other seed", 400, 0.014, 0.022, 99, "431c61ae29020c639fba0ad4bc696eaafbd9b077d56f2f2db8b86400d6f7fdc8", 634),
    )

    @Test
    fun `JV-WALK-01 20000 random fixes in each of three place sets break none of the rules and the walks do alert REQ-12`() {
        for (sc in scenarios) {
            val r = run(sc)
            assertEquals(sc.name, emptyList<String>(), r.violations)
            assertTrue("${sc.name}: the walk must alert", r.alerts > 5)
            if (sc.places >= 400) {
                assertTrue("${sc.name}: quiet hours held something back", NoneReason.QUIET in r.reasons)
                assertTrue("${sc.name}: the minimum gap held something back", NoneReason.RATE_GAP in r.reasons)
            }
        }
    }

    @Test
    fun `JV-WALK-02 the Kotlin engine makes the same decision as the TypeScript engine on every fix of the three walks REQ-12`() {
        for (sc in scenarios) {
            val r = run(sc)
            assertEquals("${sc.name}: alerts", sc.alerts, r.alerts)
            assertEquals(
                "${sc.name}: the digest of every decision differs from the TypeScript engine's; if the TypeScript engine was changed on purpose, " +
                    "run src/test/ts-digest/walkDigest.ts, make the Kotlin engine do the same, then update the digests",
                sc.digest,
                r.digest,
            )
        }
    }

    @Test
    fun `JV-WALK-03 the generator gives the values of the TypeScript one REQ-12`() {
        // mulberry32 of seed 20260614: the first three values, printed by the TypeScript generator (node)
        val r = Rng(20260614)
        assertEquals(0.5947930107358843, r.next(), 0.0)
        assertEquals(0.9652073117904365, r.next(), 0.0)
        assertEquals(0.8128513272386044, r.next(), 0.0)
    }
}
