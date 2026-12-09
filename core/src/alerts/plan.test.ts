import { describe, expect, it } from 'vitest'
import { coarsePlan, initialPlanState, nextPlan, requestFor, silenceDue, silencePlan, silenceWaitMs, wantedLevel } from './plan'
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

  it('CU-ALERT-87 level 0 held by a position stays while positions come; with none for 120 s it gives way to level 1, counted as a burst that found nothing (review 3 FA-01) [REQ-12]', () => {
    const st = initialPlanState()
    const r = nextPlan(st, { nearestM: 200, speedSmooth: 1.4, stationary: false, inside: false, elapsedMs: 0 }, POLICY)
    expect(r.level).toBe(0)
    expect(silenceDue(st, r, POLICY)).toBe(120000)
    expect(silencePlan(st, 119999, r, POLICY)).toBe(r)
    // a position at 100 s: level 0 stays and the 120 s start again from it
    nextPlan(st, { nearestM: 200, speedSmooth: 1.4, stationary: false, inside: false, elapsedMs: 100000 }, POLICY)
    expect(silenceDue(st, r, POLICY)).toBe(220000)
    const down = silencePlan(st, 220000, r, POLICY)
    expect(down).toEqual(level1)
    expect(st.level).toBe(1)
    expect(st.bursts).toBe(1)
    expect(silenceDue(st, down, POLICY)).toBe(220000 + 120000)
  })

  it('CU-ALERT-89 a call later than the time named (an alarm delivered late) acts then, and the next wait counts from it, not from the time named [REQ-12]', () => {
    const st = initialPlanState()
    silencePlan(st, 0, level1, POLICY)
    const high = silencePlan(st, 95000, level1, POLICY) // named 60000, delivered 35 s late
    expect([high.priority, high.level]).toEqual(['high', 0])
    expect(silenceDue(st, high, POLICY)).toBe(95000 + 120000)
    expect(silencePlan(st, 300000, high, POLICY)).toBe(level1) // the burst's end delivered 85 s late
    expect(silenceDue(st, level1, POLICY)).toBe(300000 + 120000)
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

describe('positions too coarse to decide on (alerts.md 4.7 rule 7, review 3 FA-01)', () => {
  const level1 = requestFor(1, null, null, POLICY)
  const still = requestFor(S, null, null, POLICY)
  const near = (elapsedMs: number) => ({ nearestM: 0, speedSmooth: null, stationary: false, inside: false, elapsedMs })
  const here = { lat: 54, lon: -2, accM: 900 }

  it('CU-ALERT-251 a coarse call for level 0 is a burst of at most 120 s that gives way to the stationary level, and the next try is at the doubled wait [REQ-12]', () => {
    const st = initialPlanState()
    silencePlan(st, 0, level1, POLICY)
    const high = coarsePlan(st, near(20000), here, level1, POLICY)
    expect([high.priority, high.level]).toEqual(['high', 0])
    expect(silenceDue(st, high, POLICY)).toBe(140000)
    const rest = silencePlan(st, 140000, high, POLICY)
    expect(rest).toEqual(still)
    expect(silenceDue(st, rest, POLICY)).toBe(140000 + 600000)
  })

  it('CU-ALERT-252 more coarse calls from where the phone lay change nothing: they neither end the burst nor start the clock again [REQ-12]', () => {
    const st = initialPlanState()
    silencePlan(st, 0, level1, POLICY)
    const high = coarsePlan(st, near(20000), here, level1, POLICY)
    expect(coarsePlan(st, near(25000), { lat: 54.0045, lon: -2, accM: 900 }, high, POLICY)).toBe(high)
    expect(silenceDue(st, high, POLICY)).toBe(140000)
    const rest = silencePlan(st, 140000, high, POLICY)
    expect(coarsePlan(st, near(200000), here, rest, POLICY)).toBe(rest)
    expect(silenceDue(st, rest, POLICY)).toBe(740000)
  })

  it('CU-ALERT-253 a coarse call from farther than the two accuracies together is a movement: high accuracy at once and the doubling starts again [REQ-12]', () => {
    const st = initialPlanState()
    silencePlan(st, 0, level1, POLICY)
    let r = coarsePlan(st, near(20000), { lat: 54, lon: -2, accM: 80 }, level1, POLICY)
    r = silencePlan(st, 140000, r, POLICY)
    r = silencePlan(st, 740000, r, POLICY)
    r = silencePlan(st, 860000, r, POLICY)
    expect(st.bursts).toBe(2)
    // 200 m on is more than 80 m + 80 m
    const moved = coarsePlan(st, near(900000), { lat: 54.0018, lon: -2, accM: 80 }, r, POLICY)
    expect([moved.priority, moved.level]).toEqual(['high', 0])
    expect(st.bursts).toBe(1)
    expect(silenceDue(st, moved, POLICY)).toBe(1020000)
  })

  it('CU-ALERT-255 a coarse call that is not a movement does at its time what the silence rule had due, so a late alarm is not needed while they come (review 3 FA-02) [REQ-12]', () => {
    const st = initialPlanState()
    silencePlan(st, 0, level1, POLICY)
    const high = coarsePlan(st, near(20000), here, level1, POLICY)
    expect(coarsePlan(st, near(139999), here, high, POLICY)).toBe(high)
    const rest = coarsePlan(st, near(150000), here, high, POLICY) // the burst's end was due at 140000
    expect(rest).toEqual(still)
    expect(silenceDue(st, rest, POLICY)).toBe(150000 + 600000)
    const again = coarsePlan(st, near(760000), here, rest, POLICY) // the next try was due at 750000
    expect([again.priority, again.level]).toEqual(['high', 0])
    expect(silenceDue(st, again, POLICY)).toBe(880000)
  })

  it('CU-ALERT-254 a coarse position that does not ask for level 0 is an ordinary position: it ends a burst and the plan moves by its rows [REQ-12]', () => {
    const st = initialPlanState()
    silencePlan(st, 0, level1, POLICY)
    const high = coarsePlan(st, near(20000), here, level1, POLICY)
    const r = coarsePlan(st, { ...near(30000), nearestM: 500 }, here, high, POLICY)
    expect(st.burstAtMs).toBeNull()
    expect(st.slowerSinceMs).toBe(30000)
    expect(r.level).toBe(0)
    expect(silenceDue(st, r, POLICY)).toBe(90000)
  })
})
