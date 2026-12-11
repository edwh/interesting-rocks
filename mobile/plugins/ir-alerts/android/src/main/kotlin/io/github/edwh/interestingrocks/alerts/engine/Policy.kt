package io.github.edwh.interestingrocks.alerts.engine

/** One row of the radius table of alerts.md 4.6, in metres. */
data class RadiusRow(val ordinary: Int, val large: Int)

/**
 * One row of the request table of alerts.md 4.7. `level` 4 is the stationary row, written "S" in the design. `belowM`
 * is the nearest-place distance under which rows 0 to 2 apply; null for rows 3 and 4.
 */
data class PlanLevelRow(
    val level: Int,
    val belowM: Int?,
    val priority: Priority,
    val intervalMs: Long,
    val minDistM: Int,
    val maxDelayMs: Long,
)

/**
 * Every constant of alerts.md section 4.8, in one object, with the names of core/src/alerts/policy.ts and
 * core/fixtures/alerts/policy.json. `PolicyConstantsTest` fails on any difference from the JSON. Changing a number
 * means changing policy.json and bumping `policyVersion` by hand, which fails every trace until it is reviewed.
 */
object Policy {
    const val policyVersion = 2
    const val requiredDisclosureVersion = 1
    const val fixMaxAccuracyM = 60.0
    const val fixTrustedAccuracyM = 25.0
    const val confirmFixes = 2
    const val confirmGapMs = 120000L
    val radiusTable: Map<Nearness, RadiusRow> = mapOf(
        Nearness.CLOSE to RadiusRow(75, 110),
        Nearness.NORMAL to RadiusRow(100, 150),
        Nearness.WIDE to RadiusRow(150, 225),
    )
    const val approxExtraM = 100
    val largeLayerKeys: List<String> = listOf("prehistoric", "follies", "trees", "caves")
    const val decisionBoxM = 350.0
    const val leaveFactor = 2.0
    const val coolDownMs = 1209600000L
    const val snoozeMs = 86400000L
    const val minGapMs = 60000L
    const val maxAlertsPerHour = 6
    const val hourMs = 3600000L
    const val speedGateMps = 6.0
    const val speedSmoothAlpha = 0.5
    const val speedResetGapMs = 120000L

    /** The driving latch (alerts.md 4.4 step 5b; trips.md 6.2): net travel faster than this between positions... */
    const val drivingLatchMps = 11.0

    /** ...over a window at least this old (and, without a stated speed over the latch, still so this long after) begins it. */
    const val drivingWindowMs = 20000L

    /** A fix on which the phone states this speed or under never counts towards driving. */
    const val drivingWalkMps = 2.0

    /** Over this (two steps running, or net from where a walk could begin over the window) a person is plainly not walking... */
    const val drivingRideMps = 3.0

    /** ...a step's own speed is worked out from positions only over a step at least this long... */
    const val drivingStepMinMs = 10000L

    /** ...and being this far from where the walk could begin ends driving... */
    const val drivingWalkM = 80.0

    /** ...as does this long after the last fast travel, unless fast travel has been seen and not yet confirmed... */
    const val drivingHoldMs = 300000L

    /** ...and travel over the gate starts the hold again only within this long of the last travel over the latch speed. */
    const val drivingMaxHoldMs = 900000L
    const val jumpSpeedMps = 55.0
    const val jumpWindowMs = 20000L
    const val jumpAgreeM = 100.0
    const val jumpAgreeWindowMs = 60000L
    const val quietDefaultStartMin = 1320
    const val quietDefaultEndMin = 420
    const val stationaryMoveM = 50.0
    const val stationaryAfterMs = 180000L
    val planLevels: List<PlanLevelRow> = listOf(
        PlanLevelRow(0, 300, Priority.HIGH, 5000, 5, 0),
        PlanLevelRow(1, 1000, Priority.BALANCED, 20000, 30, 40000),
        PlanLevelRow(2, 3000, Priority.BALANCED, 45000, 75, 90000),
        PlanLevelRow(3, null, Priority.BALANCED, 90000, 150, 180000),
        PlanLevelRow(4, null, Priority.BALANCED, 120000, 50, 240000),
    )
    const val planWideBoxM = 3000.0
    const val planCacheMoveM = 150.0
    const val planCacheAgeMs = 120000L
    const val planSlowerHoldMs = 60000L
    const val planWorstWalkMps = 2.0
    const val planWorstFastMps = 8.0
    const val planFastAboveMps = 3.0
    const val planGapTriggerM = 150.0
    const val planMinIntervalMs = 5000L

    /** The silence rule (alerts.md 4.7 rule 6): the longest high accuracy is asked for when no position comes. */
    const val planSilenceBurstMs = 120000L

    /** The silence rule: the longest wait between times of high accuracy that found the phone had not moved. */
    const val planSilenceMaxWaitMs = 600000L
    const val maxPlacesInModel = 12
    const val maxLines = 5
    const val maxFiredEntries = 5000
    const val pruneEveryMs = 600000L
    const val watchRadiusMiM = 1609
    const val watchRadiusKmM = 2000
    const val statusUpdateMinMs = 30000L
    const val locationOffGraceMs = 3600000L

    /** The picture of a single-place notification (alerts.md 6.5). */
    object Picture {
        const val connectMs = 2000
        const val readMs = 3000
        const val totalMs = 6000
        const val capBytes = 2097152
        const val outputWidth = 1024
        const val outputHeight = 512
        const val stripPx = 36
        const val creditMaxChars = 60
        const val maxRedirects = 2
    }

    const val notificationTimeoutMs = 2700000L
    const val confirmationTimeoutMs = 5000L
    val buzzPattern: LongArray = longArrayOf(0, 250, 120, 250, 120, 450)
}
