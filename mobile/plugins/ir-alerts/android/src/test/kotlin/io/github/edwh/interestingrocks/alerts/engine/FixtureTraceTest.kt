package io.github.edwh.interestingrocks.alerts.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized

/**
 * One case for every trace listed in core/fixtures/alerts/index.json: the Kotlin engine must give the decisions and
 * the state operations the trace expects, exactly as the TypeScript engine does for the same file.
 */
@RunWith(Parameterized::class)
class FixtureTraceTest(private val name: String) {
    companion object {
        @JvmStatic
        @Parameterized.Parameters(name = "JV-FIX-10 trace {0} is well formed and gives the expected decisions REQ-12")
        fun names(): List<String> = TraceRunner.listed()
    }

    @Test
    fun trace() {
        val trace = TraceRunner.load(name)
        assertEquals(emptyList<String>(), TraceRunner.validate(trace))
        assertEquals(name, trace["name"])
        assertEquals(emptyList<String>(), TraceRunner.run(trace))
    }
}

/** The files around the traces: the index, the required list, and the loader's own rules. */
class FixtureIndexTest {
    private val required = listOf(
        "walk-past-well", "boundary-wobble", "one-fix-trusted", "accuracy-gate", "two-fix-gap", "approx-radius", "large-site-radius",
        "layer-tier-filter", "wanted-overrides", "visited-hidden-gone", "cluster-two", "cluster-sweep-in", "cluster-many", "rank-order",
        "cooldown-14d", "not-now-24h", "rate-min-gap", "rate-hourly", "quiet-hours-midnight", "speed-gate-bus", "speed-from-fixes",
        "gps-jump", "stale-and-invalid", "clock-backwards", "plan-levels", "data-reload-ids", "texts-units-compass", "settings-change",
        // the driving latch (trips.md 6.3), policy version 2, in its fourth version after the three rounds of review 5
        "driving-lights", "driving-park-walk", "driving-walk-wobble", "driving-park-stand", "driving-gap", "driving-gap-fast", "driving-pull-away",
        "driving-queue", "driving-slow-town", "driving-outlier", "cycle-no-latch", "cycle-descent", "vehicles-allowed",
    )

    @Test
    fun `JV-FIX-01 index json lists exactly the files in traces and in name order REQ-15`() {
        val listed = TraceRunner.listed()
        assertEquals(TraceRunner.onDisk(), listed.sorted())
        assertEquals(listed.sorted(), listed)
    }

    @Test
    fun `JV-FIX-02 every trace the design requires is listed the twelve driving traces among them REQ-15 REQ-12 REQ-21`() {
        val listed = TraceRunner.listed()
        for (name in required) assertTrue("$name is not listed", name in listed)
    }

    @Test
    fun `JV-FIX-03 index json and every trace carry the policy version of Policy which is 2 since the driving latch REQ-15 REQ-12 REQ-21`() {
        assertEquals(2, Policy.policyVersion)
        assertEquals(Policy.policyVersion,Json.int(Json.obj(Fixtures.json("core/fixtures/alerts/index.json"))["policyVersion"]))
        for (name in TraceRunner.listed()) assertEquals(name, Policy.policyVersion, Json.int(TraceRunner.load(name)["policyVersion"]))
    }

    @Test
    fun `JV-FIX-04 the loader refuses an unknown key anywhere in a trace REQ-15`() {
        val base = TraceRunner.load("walk-past-well")
        assertEquals(emptyList<String>(), TraceRunner.validate(base))
        assertEquals(listOf("trace: unknown key \"extra\""), TraceRunner.validate(base + ("extra" to 1.0)))
        val steps = Json.list(base["steps"]).toMutableList()
        steps[0] = Json.obj(steps[0]) + ("expectation" to emptyMap<String, Any?>())
        assertEquals(listOf("steps[0]: unknown key \"expectation\""), TraceRunner.validate(base + ("steps" to steps)))
        val fixes = Json.list(base["steps"]).toMutableList()
        fixes[0] = Json.obj(fixes[0]) + ("fix" to (Json.obj(Json.obj(fixes[0])["fix"]) + ("alt" to 3.0)))
        assertEquals(listOf("steps[0].fix: unknown key \"alt\""), TraceRunner.validate(base + ("steps" to fixes)))
        val withBadExpect = Json.list(base["steps"]).toMutableList()
        withBadExpect[1] = Json.obj(withBadExpect[1]) + ("expect" to mapOf("alert" to mapOf("colour" to "red")))
        assertEquals(listOf("steps[1].expect.alert: unknown key \"colour\""), TraceRunner.validate(base + ("steps" to withBadExpect)))
    }

    @Test
    fun `JV-FIX-05 a step must have exactly one of the six actions REQ-15`() {
        val base = TraceRunner.load("walk-past-well")
        val two = Json.list(base["steps"]).toMutableList()
        two[0] = Json.obj(two[0]) + ("skewMs" to 5.0)
        assertEquals(1, TraceRunner.validate(base + ("steps" to two)).size)
    }

    @Test
    fun `JV-FIX-06 a trace whose policy version differs fails with a message to regenerate it REQ-15`() {
        val base = TraceRunner.load("walk-past-well") + ("policyVersion" to (Policy.policyVersion + 1).toDouble())
        val failures = TraceRunner.run(base)
        assertEquals(1, failures.size)
        assertTrue(failures[0], failures[0].contains("regenerate"))
    }

    @Test
    fun `JV-FIX-07 the runner does fail when an expectation is wrong REQ-15`() {
        val base = TraceRunner.load("walk-past-well")
        val steps = Json.list(base["steps"]).toMutableList()
        val i = steps.indexOfFirst { (Json.obj(it)["expect"] as? Map<*, *>)?.get("alert") is Map<*, *> }
        val expect = Json.obj(Json.obj(steps[i])["expect"])
        val alert = Json.obj(expect["alert"]) + ("title" to "Another Well")
        steps[i] = Json.obj(steps[i]) + ("expect" to (expect + ("alert" to alert)))
        val failures = TraceRunner.run(base + ("steps" to steps))
        assertEquals(1, failures.size)
        assertTrue(failures[0], failures[0].contains("alert.title"))
    }
}
