package io.github.edwh.interestingrocks.alerts.engine

import org.junit.Assert.assertEquals
import org.junit.Test

/** The constants of alerts.md 4.8, read back from core/fixtures/alerts/policy.json, the file the TypeScript policy is tested against too. */
class PolicyConstantsTest {
    /** Every constant of [Policy], written out by name as the JSON writes it. A name missing from here fails the first test. */
    private fun policyAsJson(): Map<String, Any?> = linkedMapOf(
        "policyVersion" to Policy.policyVersion,
        "requiredDisclosureVersion" to Policy.requiredDisclosureVersion,
        "fixMaxAccuracyM" to Policy.fixMaxAccuracyM,
        "fixTrustedAccuracyM" to Policy.fixTrustedAccuracyM,
        "confirmFixes" to Policy.confirmFixes,
        "confirmGapMs" to Policy.confirmGapMs,
        "radiusTable" to Nearness.values().associate { it.wire to Policy.radiusTable.getValue(it).let { r -> mapOf("ordinary" to r.ordinary, "large" to r.large) } },
        "approxExtraM" to Policy.approxExtraM,
        "largeLayerKeys" to Policy.largeLayerKeys,
        "decisionBoxM" to Policy.decisionBoxM,
        "leaveFactor" to Policy.leaveFactor,
        "coolDownMs" to Policy.coolDownMs,
        "snoozeMs" to Policy.snoozeMs,
        "minGapMs" to Policy.minGapMs,
        "maxAlertsPerHour" to Policy.maxAlertsPerHour,
        "hourMs" to Policy.hourMs,
        "speedGateMps" to Policy.speedGateMps,
        "speedSmoothAlpha" to Policy.speedSmoothAlpha,
        "speedResetGapMs" to Policy.speedResetGapMs,
        "drivingLatchMps" to Policy.drivingLatchMps,
        "drivingWindowMs" to Policy.drivingWindowMs,
        "drivingWalkMps" to Policy.drivingWalkMps,
        "drivingRideMps" to Policy.drivingRideMps,
        "drivingStepMinMs" to Policy.drivingStepMinMs,
        "drivingWalkM" to Policy.drivingWalkM,
        "drivingHoldMs" to Policy.drivingHoldMs,
        "drivingMaxHoldMs" to Policy.drivingMaxHoldMs,
        "jumpSpeedMps" to Policy.jumpSpeedMps,
        "jumpWindowMs" to Policy.jumpWindowMs,
        "jumpAgreeM" to Policy.jumpAgreeM,
        "jumpAgreeWindowMs" to Policy.jumpAgreeWindowMs,
        "quietDefault" to mapOf("startMin" to Policy.quietDefaultStartMin, "endMin" to Policy.quietDefaultEndMin),
        "stationaryMoveM" to Policy.stationaryMoveM,
        "stationaryAfterMs" to Policy.stationaryAfterMs,
        "planLevels" to Policy.planLevels.map {
            mapOf("level" to it.level, "belowM" to it.belowM, "priority" to it.priority.wire, "intervalMs" to it.intervalMs, "minDistM" to it.minDistM, "maxDelayMs" to it.maxDelayMs)
        },
        "planWideBoxM" to Policy.planWideBoxM,
        "planCacheMoveM" to Policy.planCacheMoveM,
        "planCacheAgeMs" to Policy.planCacheAgeMs,
        "planSlowerHoldMs" to Policy.planSlowerHoldMs,
        "planWorstWalkMps" to Policy.planWorstWalkMps,
        "planWorstFastMps" to Policy.planWorstFastMps,
        "planFastAboveMps" to Policy.planFastAboveMps,
        "planGapTriggerM" to Policy.planGapTriggerM,
        "planMinIntervalMs" to Policy.planMinIntervalMs,
        "planSilenceBurstMs" to Policy.planSilenceBurstMs,
        "planSilenceMaxWaitMs" to Policy.planSilenceMaxWaitMs,
        "maxPlacesInModel" to Policy.maxPlacesInModel,
        "maxLines" to Policy.maxLines,
        "maxFiredEntries" to Policy.maxFiredEntries,
        "pruneEveryMs" to Policy.pruneEveryMs,
        "watchRadiusMiM" to Policy.watchRadiusMiM,
        "watchRadiusKmM" to Policy.watchRadiusKmM,
        "statusUpdateMinMs" to Policy.statusUpdateMinMs,
        "locationOffGraceMs" to Policy.locationOffGraceMs,
        "picture" to mapOf(
            "connectMs" to Policy.Picture.connectMs,
            "readMs" to Policy.Picture.readMs,
            "totalMs" to Policy.Picture.totalMs,
            "capBytes" to Policy.Picture.capBytes,
            "outputWidth" to Policy.Picture.outputWidth,
            "outputHeight" to Policy.Picture.outputHeight,
            "stripPx" to Policy.Picture.stripPx,
            "creditMaxChars" to Policy.Picture.creditMaxChars,
            "maxRedirects" to Policy.Picture.maxRedirects,
        ),
        "notificationTimeoutMs" to Policy.notificationTimeoutMs,
        "confirmationTimeoutMs" to Policy.confirmationTimeoutMs,
        "buzzPattern" to Policy.buzzPattern.toList(),
    )

    /** Numbers as doubles, so that 60 and 60.0 are the same; lists and maps copied level by level. */
    private fun normal(v: Any?): Any? = when (v) {
        null -> null
        is Number -> v.toDouble()
        is Map<*, *> -> v.entries.associate { (it.key as String) to normal(it.value) }
        is Iterable<*> -> v.map { normal(it) }
        else -> v
    }

    @Test
    fun `JV-POLICY-01 Policy equals core fixtures alerts policy json in every name and value REQ-12`() {
        val json = Json.obj(Fixtures.json("core/fixtures/alerts/policy.json"))
        val mine = policyAsJson()
        assertEquals("the names differ", json.keys.toSortedSet(), mine.keys.toSortedSet())
        for (k in json.keys) assertEquals("constant $k", normal(json[k]), normal(mine[k]))
    }

    @Test
    fun `JV-POLICY-02 the numbers of the table in section 4-8 are the ones written there REQ-12`() {
        assertEquals(2, Policy.policyVersion)
        assertEquals(60.0, Policy.fixMaxAccuracyM, 0.0)
        assertEquals(25.0, Policy.fixTrustedAccuracyM, 0.0)
        assertEquals(2, Policy.confirmFixes)
        assertEquals(14L * 24 * 3600 * 1000, Policy.coolDownMs)
        assertEquals(24L * 3600 * 1000, Policy.snoozeMs)
        assertEquals(350.0, Policy.decisionBoxM, 0.0)
        assertEquals(listOf("prehistoric", "follies", "trees", "caves"), Policy.largeLayerKeys)
        assertEquals(1320, Policy.quietDefaultStartMin)
        assertEquals(420, Policy.quietDefaultEndMin)
        assertEquals(listOf(0L, 250L, 120L, 250L, 120L, 450L), Policy.buzzPattern.toList())
    }

    @Test
    fun `JV-POLICY-03 the largest radius is 325 metres, inside the 350 metre decision box REQ-12`() {
        val largest = Nearness.values().maxOf { Policy.radiusTable.getValue(it).let { r -> maxOf(r.ordinary, r.large) } } + Policy.approxExtraM
        assertEquals(325, largest)
        assertEquals(true, largest <= Policy.decisionBoxM)
    }

    @Test
    fun `JV-POLICY-04 the plan table has the five rows of section 4-7 in level order REQ-12`() {
        assertEquals(listOf(0, 1, 2, 3, 4), Policy.planLevels.map { it.level })
        assertEquals(listOf(300, 1000, 3000), Policy.planLevels.take(3).map { it.belowM })
        assertEquals(listOf(5000L, 20000L, 45000L, 90000L, 120000L), Policy.planLevels.map { it.intervalMs })
        assertEquals(listOf(5, 30, 75, 150, 50), Policy.planLevels.map { it.minDistM })
        assertEquals(listOf(0L, 40000L, 90000L, 180000L, 240000L), Policy.planLevels.map { it.maxDelayMs })
    }

    @Test
    fun `JV-POLICY-05 the driving latch's eight constants are those of trips md 6-2 in Policy and in policy json REQ-12 REQ-21`() {
        assertEquals(11.0, Policy.drivingLatchMps, 0.0)
        assertEquals(20000L, Policy.drivingWindowMs)
        assertEquals(2.0, Policy.drivingWalkMps, 0.0)
        assertEquals(3.0, Policy.drivingRideMps, 0.0)
        assertEquals(10000L, Policy.drivingStepMinMs)
        assertEquals(80.0, Policy.drivingWalkM, 0.0)
        assertEquals(300000L, Policy.drivingHoldMs)
        assertEquals(900000L, Policy.drivingMaxHoldMs)
        val json = Json.obj(Fixtures.json("core/fixtures/alerts/policy.json"))
        assertEquals(Policy.drivingLatchMps, Json.num(json["drivingLatchMps"]), 0.0)
        assertEquals(Policy.drivingWindowMs, Json.num(json["drivingWindowMs"]).toLong())
        assertEquals(Policy.drivingWalkMps, Json.num(json["drivingWalkMps"]), 0.0)
        assertEquals(Policy.drivingRideMps, Json.num(json["drivingRideMps"]), 0.0)
        assertEquals(Policy.drivingStepMinMs, Json.num(json["drivingStepMinMs"]).toLong())
        assertEquals(Policy.drivingWalkM, Json.num(json["drivingWalkM"]), 0.0)
        assertEquals(Policy.drivingHoldMs, Json.num(json["drivingHoldMs"]).toLong())
        assertEquals(Policy.drivingMaxHoldMs, Json.num(json["drivingMaxHoldMs"]).toLong())
        // the first build's two are gone
        assertEquals(false, json.containsKey("drivingExitMps") || json.containsKey("drivingExitHoldMs"))
        assertEquals(2, Json.int(json["policyVersion"]))
        // the latch is above the gate, and walking pace is under it
        assertEquals(true, Policy.drivingWalkMps < Policy.speedGateMps && Policy.speedGateMps < Policy.drivingLatchMps)
    }
}
