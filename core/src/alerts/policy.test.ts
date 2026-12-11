/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { POLICY } from './policy'

const policyJson = JSON.parse(readFileSync(new URL('../../fixtures/alerts/policy.json', import.meta.url), 'utf8')) as unknown

describe('alert policy constants', () => {
  it('CU-ALERT-01 policy.ts equals core/fixtures/alerts/policy.json, the file the Kotlin side reads [REQ-12]', () => {
    expect(JSON.parse(JSON.stringify(POLICY))).toEqual(policyJson)
  })

  it('CU-ALERT-02 the numbers of the table in section 4.8 are the ones written there [REQ-12]', () => {
    expect(POLICY.policyVersion).toBe(2)
    expect(POLICY.requiredDisclosureVersion).toBe(1)
    expect(POLICY.fixMaxAccuracyM).toBe(60)
    expect(POLICY.fixTrustedAccuracyM).toBe(25)
    expect(POLICY.confirmFixes).toBe(2)
    expect(POLICY.confirmGapMs).toBe(120000)
    expect(POLICY.approxExtraM).toBe(100)
    expect(POLICY.largeLayerKeys).toEqual(['prehistoric', 'follies', 'trees', 'caves'])
    expect(POLICY.decisionBoxM).toBe(350)
    expect(POLICY.leaveFactor).toBe(2.0)
    expect(POLICY.coolDownMs).toBe(14 * 24 * 3600 * 1000)
    expect(POLICY.snoozeMs).toBe(24 * 3600 * 1000)
    expect(POLICY.minGapMs).toBe(60000)
    expect(POLICY.maxAlertsPerHour).toBe(6)
    expect(POLICY.hourMs).toBe(3600000)
    expect(POLICY.speedGateMps).toBe(6.0)
    expect(POLICY.speedSmoothAlpha).toBe(0.5)
    expect(POLICY.speedResetGapMs).toBe(120000)
    // the driving latch as corrected after review 5 (trips.md 6.2, fourth version, decision I-63); the first build's two are gone
    expect([POLICY.drivingLatchMps, POLICY.drivingWindowMs, POLICY.drivingWalkMps, POLICY.drivingRideMps, POLICY.drivingStepMinMs, POLICY.drivingWalkM, POLICY.drivingHoldMs, POLICY.drivingMaxHoldMs]).toEqual([11.0, 20000, 2.0, 3.0, 10000, 80, 300000, 900000])
    expect('drivingExitMps' in POLICY || 'drivingExitHoldMs' in POLICY).toBe(false)
    expect([POLICY.jumpSpeedMps, POLICY.jumpWindowMs, POLICY.jumpAgreeM, POLICY.jumpAgreeWindowMs]).toEqual([55, 20000, 100, 60000])
    expect(POLICY.quietDefault).toEqual({ startMin: 1320, endMin: 420 })
    expect([POLICY.stationaryMoveM, POLICY.stationaryAfterMs]).toEqual([50, 180000])
    expect(POLICY.maxPlacesInModel).toBe(12)
    expect(POLICY.maxLines).toBe(5)
    expect(POLICY.maxFiredEntries).toBe(5000)
    expect(POLICY.pruneEveryMs).toBe(600000)
    expect([POLICY.watchRadiusMiM, POLICY.watchRadiusKmM]).toEqual([1609, 2000])
    expect(POLICY.statusUpdateMinMs).toBe(30000)
    expect(POLICY.locationOffGraceMs).toBe(3600000)
    expect(POLICY.notificationTimeoutMs).toBe(2700000)
    expect(POLICY.confirmationTimeoutMs).toBe(5000)
    expect(POLICY.buzzPattern).toEqual([0, 250, 120, 250, 120, 450])
  })

  it('CU-ALERT-03 the radius table of section 4.6 and the largest radius that sets the 350 m decision box [REQ-12]', () => {
    expect(POLICY.radiusTable).toEqual({
      close: { ordinary: 75, large: 110 },
      normal: { ordinary: 100, large: 150 },
      wide: { ordinary: 150, large: 225 },
    })
    const largest = POLICY.radiusTable.wide.large + POLICY.approxExtraM
    expect(largest).toBe(325)
    expect(POLICY.decisionBoxM).toBeGreaterThanOrEqual(largest)
  })

  it('CU-ALERT-04 the request plan table of section 4.7 [REQ-12]', () => {
    expect(POLICY.planLevels).toEqual([
      { level: 0, belowM: 300, priority: 'high', intervalMs: 5000, minDistM: 5, maxDelayMs: 0 },
      { level: 1, belowM: 1000, priority: 'balanced', intervalMs: 20000, minDistM: 30, maxDelayMs: 40000 },
      { level: 2, belowM: 3000, priority: 'balanced', intervalMs: 45000, minDistM: 75, maxDelayMs: 90000 },
      { level: 3, belowM: null, priority: 'balanced', intervalMs: 90000, minDistM: 150, maxDelayMs: 180000 },
      { level: 4, belowM: null, priority: 'balanced', intervalMs: 120000, minDistM: 50, maxDelayMs: 240000 },
    ])
    expect(POLICY.planWideBoxM).toBe(3000)
    expect(POLICY.planCacheMoveM).toBe(150)
    expect(POLICY.planCacheAgeMs).toBe(120000)
    expect(POLICY.planSlowerHoldMs).toBe(60000)
    expect(POLICY.planWorstWalkMps).toBe(2.0)
    expect(POLICY.planWorstFastMps).toBe(8.0)
    expect(POLICY.planFastAboveMps).toBe(3.0)
    expect(POLICY.planGapTriggerM).toBe(150)
    expect(POLICY.planMinIntervalMs).toBe(5000)
    expect(POLICY.planSilenceBurstMs).toBe(120000)
    expect(POLICY.planSilenceMaxWaitMs).toBe(600000)
  })

  it('CU-ALERT-05 the picture limits of section 6.5 [REQ-12]', () => {
    expect(POLICY.picture).toEqual({
      connectMs: 2000,
      readMs: 3000,
      totalMs: 6000,
      capBytes: 2097152,
      outputWidth: 1024,
      outputHeight: 512,
      stripPx: 36,
      creditMaxChars: 60,
      maxRedirects: 2,
    })
  })
})
