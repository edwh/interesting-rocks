import { describe, expect, it } from 'vitest'
import { initialPlanState, nextPlan, requestFor, silenceDue, silencePlan, silenceWaitMs, wantedLevel } from './plan'
import { POLICY } from './policy'

const S = 4 // the stationary row

describe('the wanted level (alerts.md 4.7)', () => {
  it('CU-ALERT-70 inside a radius or a place under 300 m is level 0; the bands below follow [REQ-12]', () => {
    expect(wantedLevel(null, true, false, POLICY)).toBe(0)
    expect(wantedLevel(299, false, false, POLICY)).toBe(0)
    expect(wantedLevel(300, false, false, POLICY)).toBe(1)
    expect(wantedLevel(999, false, false, POLICY)).toBe(1)
    expect(wantedLevel(1000, false, false, POLICY)).toBe(2)
    expect(wantedLevel(2999, false, false, POLICY)).toBe(2)
    expect(wantedLevel(3000, false, false, POLICY)).toBe(3)
    expect(wantedLevel(null, false, false, POLICY)).toBe(3)
  })

  it('CU-ALERT-71 stationary and not inside is the stationary row, checked before the distance rows; inside beats stationary [REQ-12]', () => {
    expect(wantedLevel(100, false, true, POLICY)).toBe(S)
    expect(wantedLevel(null, false, true, POLICY)).toBe(S)
    expect(wantedLevel(100, true, true, POLICY)).toBe(0)
  })
})

describe('the request for a level', () => {
  it('CU-ALERT-72 each row of the table, with no cap when the nearest place is far [REQ-12]', () => {
    expect(requestFor(0, 100, 1.4, POLICY)).toEqual({ priority: 'high', intervalMs: 5000, minDistM: 5, maxDelayMs: 0, level: 0 })
    expect(requestFor(1, 800, 1.4, POLICY)).toEqual({ priority: 'balanced', intervalMs: 20000, minDistM: 30, maxDelayMs: 40000, level: 1 })
    expect(requestFor(2, 2500, 1.4, POLICY)).toEqual({ priority: 'balanced', intervalMs: 45000, minDistM: 75, maxDelayMs: 90000, level: 2 })
    expect(requestFor(3, 4000, 1.4, POLICY)).toEqual({ priority: 'balanced', intervalMs: 90000, minDistM: 150, maxDelayMs: 180000, level: 3 })
    expect(requestFor(3, null, null, POLICY)).toEqual({ priority: 'balanced', intervalMs: 90000, minDistM: 150, maxDelayMs: 180000, level: 3 })
    expect(requestFor(S, 50, 0, POLICY)).toEqual({ priority: 'balanced', intervalMs: 120000, minDistM: 50, maxDelayMs: 240000, level: 4 })
  })

  it('CU-ALERT-73 a walker at level 1 close to the band edge is capped: 300 m away is 150 m of gap, 150 / 2 x 500 = 37500, so the table wins [REQ-12]', () => {
    expect(requestFor(1, 300, 1.4, POLICY).intervalMs).toBe(20000)
  })

  it('CU-ALERT-74 a cyclist (over 3 m/s) at level 1, 400 m away: gap 250 m at 8 m/s, 250 / 8 x 500 = 15625 ms, delay twice that is 31250 [REQ-12]', () => {
    const r = requestFor(1, 400, 4.5, POLICY)
    expect(r.intervalMs).toBe(15625)
    expect(r.maxDelayMs).toBe(31250)
  })

  it('CU-ALERT-75 the interval never goes below 5000 ms: a cyclist 200 m from a place held at level 1 [REQ-12]', () => {
    // gap 50 m at 8 m/s is 3125 ms; the floor is 5000
    const r = requestFor(1, 200, 5, POLICY)
    expect(r.intervalMs).toBe(5000)
    expect(r.maxDelayMs).toBe(10000)
  })

  it('CU-ALERT-76 a place closer than the 150 m gap gives the floor, not a negative interval [REQ-12]', () => {
    expect(requestFor(2, 100, 1, POLICY).intervalMs).toBe(5000)
  })

  it('CU-ALERT-77 the speed is unknown: the walking worst case applies, and exactly 3 m/s is still walking [REQ-12]', () => {
    // 700 m: gap 550, 550 / 2 x 500 = 137500 so the table 45000 wins at level 2; use 1 to see the walking value
    expect(requestFor(1, 400, null, POLICY).intervalMs).toBe(20000)
    expect(requestFor(1, 400, 3.0, POLICY).intervalMs).toBe(20000)
    expect(requestFor(1, 400, 3.01, POLICY).intervalMs).toBe(15625)
  })
})

describe('moving between levels (alerts.md 4.7 rule 2)', () => {
  it('CU-ALERT-78 the first plan is level 1 [REQ-12]', () => {
    expect(initialPlanState().level).toBe(1)
  })

  it('CU-ALERT-79 going faster happens at once [REQ-12]', () => {
    const st = initialPlanState()
    const r = nextPlan(st, { nearestM: 100, speedSmooth: 1.4, stationary: false, inside: false, elapsedMs: 1000 }, POLICY)
    expect(r.level).toBe(0)
    expect(st.level).toBe(0)
  })

  it('CU-ALERT-80 going slower waits until the slower level has been wanted for 60 s of elapsed time [REQ-12]', () => {
    const st = initialPlanState()
    st.level = 0
    const far = { nearestM: 2000, speedSmooth: 1.4, stationary: false, inside: false }
    expect(nextPlan(st, { ...far, elapsedMs: 10000 }, POLICY).level).toBe(0)
    expect(nextPlan(st, { ...far, elapsedMs: 69999 }, POLICY).level).toBe(0)
    expect(nextPlan(st, { ...far, elapsedMs: 70000 }, POLICY).level).toBe(2)
    expect(st.slowerSinceMs).toBeNull()
  })

  it('CU-ALERT-81 a slower level wanted only for a moment resets the wait [REQ-12]', () => {
    const st = initialPlanState()
    st.level = 0
    const far = { nearestM: 2000, speedSmooth: 1.4, stationary: false, inside: false }
    const near = { nearestM: 100, speedSmooth: 1.4, stationary: false, inside: false }
    nextPlan(st, { ...far, elapsedMs: 10000 }, POLICY)
    nextPlan(st, { ...near, elapsedMs: 40000 }, POLICY)
    expect(st.slowerSinceMs).toBeNull()
    nextPlan(st, { ...far, elapsedMs: 50000 }, POLICY)
    expect(nextPlan(st, { ...far, elapsedMs: 100000 }, POLICY).level).toBe(0)
    expect(nextPlan(st, { ...far, elapsedMs: 110000 }, POLICY).level).toBe(2)
  })

  it('CU-ALERT-82 into the stationary row takes 60 s too, and leaving it is at once [REQ-12]', () => {
    const st = initialPlanState()
    const still = { nearestM: 800, speedSmooth: 0, stationary: true, inside: false }
    expect(nextPlan(st, { ...still, elapsedMs: 0 }, POLICY).level).toBe(1)
    expect(nextPlan(st, { ...still, elapsedMs: 59999 }, POLICY).level).toBe(1)
    expect(nextPlan(st, { ...still, elapsedMs: 60000 }, POLICY).level).toBe(S)
    expect(nextPlan(st, { nearestM: 800, speedSmooth: 1.4, stationary: false, inside: false, elapsedMs: 61000 }, POLICY).level).toBe(1)
  })

  it('CU-ALERT-83 while waiting to slow down the request keeps the cap of the level it is at [REQ-12]', () => {
    const st = initialPlanState()
    const r = nextPlan(st, { nearestM: 400, speedSmooth: 5, stationary: false, inside: false, elapsedMs: 0 }, POLICY)
    expect(r.level).toBe(1)
    expect(r.intervalMs).toBe(15625)
  })
})

describe('the silence rule (alerts.md 4.7 rule 6)', () => {
  const level1 = requestFor(1, null, null, POLICY)
  const level3 = requestFor(3, null, null, POLICY)
  const still = requestFor(S, null, null, POLICY)

  it('CU-ALERT-84 the wait is the request interval plus its maximum delay, doubled for each burst in a row, held to 10 minutes [REQ-12]', () => {
    expect(silenceWaitMs(level1, 0, POLICY)).toBe(60000)
    expect(silenceWaitMs(level1, 1, POLICY)).toBe(120000)
    expect(silenceWaitMs(level1, 3, POLICY)).toBe(480000)
    expect(silenceWaitMs(level1, 4, POLICY)).toBe(600000)
    expect(silenceWaitMs(level1, 40, POLICY)).toBe(600000)
    expect(silenceWaitMs(level3, 0, POLICY)).toBe(270000)
    expect(silenceWaitMs(still, 0, POLICY)).toBe(360000)
    expect(silenceWaitMs(still, 1, POLICY)).toBe(600000)
  })

  it('CU-ALERT-85 the first call starts the clock and nothing is due before it [REQ-12]', () => {
    const st = initialPlanState()
    expect(silenceDue(st, level1, POLICY)).toBeNull()
    expect(silencePlan(st, 1000, level1, POLICY)).toBe(level1)
    expect(silenceDue(st, level1, POLICY)).toBe(61000)
  })

  it('CU-ALERT-86 no position for the wait asks for high accuracy, level 0, for at most 120 s, then the level from before comes back [REQ-12]', () => {
    const st = initialPlanState()
    silencePlan(st, 0, level1, POLICY)
    expect(silencePlan(st, 59999, level1, POLICY)).toBe(level1)
    const high = silencePlan(st, 60000, level1, POLICY)
    expect([high.priority, high.level]).toEqual(['high', 0])
    expect(silenceDue(st, high, POLICY)).toBe(180000)
    expect(silencePlan(st, 179999, high, POLICY)).toBe(high)
    expect(silencePlan(st, 180000, high, POLICY)).toBe(level1)
    expect(st.level).toBe(1)
    expect(silenceDue(st, level1, POLICY)).toBe(300000)
  })

  it('CU-ALERT-87 at level 0 nothing is asked: the request is already high accuracy [REQ-12]', () => {
    const st = initialPlanState()
    const r = nextPlan(st, { nearestM: 200, speedSmooth: 1.4, stationary: false, inside: false, elapsedMs: 0 }, POLICY)
    expect(r.level).toBe(0)
    expect(silenceDue(st, r, POLICY)).toBeNull()
    expect(silencePlan(st, 3_600_000, r, POLICY)).toBe(r)
  })

  it('CU-ALERT-88 a position ends the burst and the ordinary rules step down; a slower level wanted for 60 s is taken with no further position [REQ-12]', () => {
    const st = initialPlanState()
    silencePlan(st, 0, level1, POLICY)
    const high = silencePlan(st, 60000, level1, POLICY)
    const r = nextPlan(st, { nearestM: null, speedSmooth: null, stationary: false, inside: false, elapsedMs: 70000 }, POLICY)
    expect(r.level).toBe(0)
    expect(st.burstAtMs).toBeNull()
    expect(silenceDue(st, r, POLICY)).toBe(130000)
    expect(silencePlan(st, 129999, high, POLICY)).toBe(high)
    const down = silencePlan(st, 130000, high, POLICY)
    expect(down).toEqual(level3)
    expect(silenceDue(st, down, POLICY)).toBe(70000 + 2 * 270000)
  })
})
