// Every constant of alerts.md section 4.8, in one object. The Kotlin engine's Policy.kt has the same values and
// both are tested against core/fixtures/alerts/policy.json. Changing a constant means changing policy.json and
// bumping policyVersion by hand, which makes every trace fail until it is reviewed.

export interface PlanLevelRow {
  /** 0 to 3 as the table of section 4.7; 4 is the stationary row, written "S" in the design. */
  level: 0 | 1 | 2 | 3 | 4
  /** The nearest-place distance below which this row applies (rows 0 to 2); null for rows 3 and 4. */
  belowM: number | null
  priority: 'high' | 'balanced'
  intervalMs: number
  minDistM: number
  maxDelayMs: number
}

export interface RadiusRow {
  ordinary: number
  large: number
}

export interface Policy {
  policyVersion: number
  requiredDisclosureVersion: number
  fixMaxAccuracyM: number
  fixTrustedAccuracyM: number
  confirmFixes: number
  confirmGapMs: number
  radiusTable: { close: RadiusRow; normal: RadiusRow; wide: RadiusRow }
  approxExtraM: number
  largeLayerKeys: readonly string[]
  decisionBoxM: number
  leaveFactor: number
  coolDownMs: number
  snoozeMs: number
  minGapMs: number
  maxAlertsPerHour: number
  hourMs: number
  speedGateMps: number
  speedSmoothAlpha: number
  speedResetGapMs: number
  /** The driving latch (alerts.md 4.4 step 5b; trips.md 6.2): net travel faster than this between positions... */
  drivingLatchMps: number
  /** ...over a window at least this old (and, without a stated speed over the latch, still so this long after) begins it. */
  drivingWindowMs: number
  /** A fix on which the phone states this speed or under never counts towards driving. */
  drivingWalkMps: number
  /** Over this (two steps running, or net from where a walk could begin over the window) a person is plainly not walking... */
  drivingRideMps: number
  /** ...a step's own speed is worked out from positions only over a step at least this long... */
  drivingStepMinMs: number
  /** ...and being this far from where the walk could begin ends driving... */
  drivingWalkM: number
  /** ...as does this long after the last fast travel, unless fast travel has been seen and not yet confirmed... */
  drivingHoldMs: number
  /** ...and travel over the gate starts the hold again only within this long of the last travel over the latch speed. */
  drivingMaxHoldMs: number
  jumpSpeedMps: number
  jumpWindowMs: number
  jumpAgreeM: number
  jumpAgreeWindowMs: number
  quietDefault: { startMin: number; endMin: number }
  stationaryMoveM: number
  stationaryAfterMs: number
  planLevels: readonly PlanLevelRow[]
  planWideBoxM: number
  planCacheMoveM: number
  planCacheAgeMs: number
  planSlowerHoldMs: number
  planWorstWalkMps: number
  planWorstFastMps: number
  planFastAboveMps: number
  planGapTriggerM: number
  planMinIntervalMs: number
  /** The silence rule (alerts.md 4.7 rule 6): the longest high accuracy is asked for when no position comes. */
  planSilenceBurstMs: number
  /** The silence rule: the longest wait between times of high accuracy that found the phone had not moved. */
  planSilenceMaxWaitMs: number
  maxPlacesInModel: number
  maxLines: number
  maxFiredEntries: number
  pruneEveryMs: number
  watchRadiusMiM: number
  watchRadiusKmM: number
  statusUpdateMinMs: number
  locationOffGraceMs: number
  picture: {
    connectMs: number
    readMs: number
    totalMs: number
    capBytes: number
    outputWidth: number
    outputHeight: number
    stripPx: number
    creditMaxChars: number
    maxRedirects: number
  }
  notificationTimeoutMs: number
  confirmationTimeoutMs: number
  buzzPattern: readonly number[]
}

export const POLICY: Policy = {
  policyVersion: 2,
  requiredDisclosureVersion: 1,
  fixMaxAccuracyM: 60,
  fixTrustedAccuracyM: 25,
  confirmFixes: 2,
  confirmGapMs: 120000,
  radiusTable: {
    close: { ordinary: 75, large: 110 },
    normal: { ordinary: 100, large: 150 },
    wide: { ordinary: 150, large: 225 },
  },
  approxExtraM: 100,
  largeLayerKeys: ['prehistoric', 'follies', 'trees', 'caves'],
  decisionBoxM: 350,
  leaveFactor: 2.0,
  coolDownMs: 1209600000,
  snoozeMs: 86400000,
  minGapMs: 60000,
  maxAlertsPerHour: 6,
  hourMs: 3600000,
  speedGateMps: 6.0,
  speedSmoothAlpha: 0.5,
  speedResetGapMs: 120000,
  drivingLatchMps: 11.0,
  drivingWindowMs: 20000,
  drivingWalkMps: 2.0,
  drivingRideMps: 3.0,
  drivingStepMinMs: 10000,
  drivingWalkM: 80,
  drivingHoldMs: 300000,
  drivingMaxHoldMs: 900000,
  jumpSpeedMps: 55,
  jumpWindowMs: 20000,
  jumpAgreeM: 100,
  jumpAgreeWindowMs: 60000,
  quietDefault: { startMin: 1320, endMin: 420 },
  stationaryMoveM: 50,
  stationaryAfterMs: 180000,
  planLevels: [
    { level: 0, belowM: 300, priority: 'high', intervalMs: 5000, minDistM: 5, maxDelayMs: 0 },
    { level: 1, belowM: 1000, priority: 'balanced', intervalMs: 20000, minDistM: 30, maxDelayMs: 40000 },
    { level: 2, belowM: 3000, priority: 'balanced', intervalMs: 45000, minDistM: 75, maxDelayMs: 90000 },
    { level: 3, belowM: null, priority: 'balanced', intervalMs: 90000, minDistM: 150, maxDelayMs: 180000 },
    { level: 4, belowM: null, priority: 'balanced', intervalMs: 120000, minDistM: 50, maxDelayMs: 240000 },
  ],
  planWideBoxM: 3000,
  planCacheMoveM: 150,
  planCacheAgeMs: 120000,
  planSlowerHoldMs: 60000,
  planWorstWalkMps: 2.0,
  planWorstFastMps: 8.0,
  planFastAboveMps: 3.0,
  planGapTriggerM: 150,
  planMinIntervalMs: 5000,
  planSilenceBurstMs: 120000,
  planSilenceMaxWaitMs: 600000,
  maxPlacesInModel: 12,
  maxLines: 5,
  maxFiredEntries: 5000,
  pruneEveryMs: 600000,
  watchRadiusMiM: 1609,
  watchRadiusKmM: 2000,
  statusUpdateMinMs: 30000,
  locationOffGraceMs: 3600000,
  picture: {
    connectMs: 2000,
    readMs: 3000,
    totalMs: 6000,
    capBytes: 2097152,
    outputWidth: 1024,
    outputHeight: 512,
    stripPx: 36,
    creditMaxChars: 60,
    maxRedirects: 2,
  },
  notificationTimeoutMs: 2700000,
  confirmationTimeoutMs: 5000,
  buzzPattern: [0, 250, 120, 250, 120, 450],
}
