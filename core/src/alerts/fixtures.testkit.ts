/// <reference types="node" />
// The reader and runner of the trace fixtures in core/fixtures/alerts (alerts.md 4.9). The Kotlin FixtureTraceTest
// has the same rules, written independently. An unknown key anywhere in a trace is a failure, not ignored.
import { readFileSync, readdirSync } from 'node:fs'
import { resolveSettings } from './defaults'
import { AlertEngine, type Explain } from './engine'
import { roundHalfUp } from './geo'
import { POLICY, type Policy } from './policy'
import type { AlertModel, AlertSettings, Decision, LayerInfo, PersistedEngineState } from './types'
import { buildWorld, SetMarks, type World, type WorldPlace } from './world.testkit'

export const FIXTURES = new URL('../../fixtures/alerts/', import.meta.url)

// ---- the format (every key that may appear) ----
const TOP_KEYS = ['format', 'name', 'about', 'policyVersion', 'startWall', 'utcOffsetMin', 'settings', 'policy', 'layers', 'places', 'marks', 'state', 'steps']
const LAYER_KEYS = ['idx', 'key', 'name', 'curated']
const PLACE_KEYS = ['n', 'id', 'name', 'kind', 'layer', 'tier', 'access', 'approx', 'lat', 'lon', 'photo']
const PHOTO_KEYS = ['src', 'page', 'licence', 'artist']
const MARKS_KEYS = ['visited', 'wanted', 'hidden']
const STATE_KEYS = ['fired', 'alertLog']
const FIRED_KEYS = ['placeId', 'firedMs', 'rearmMs', 'left', 'lat5', 'lon5', 'radiusM']
const STEP_KEYS = ['t', 'note', 'wall', 'fix', 'action', 'marks', 'settings', 'skewMs', 'reload', 'silence', 'expect']
const ONE_OF = ['fix', 'action', 'marks', 'settings', 'skewMs', 'reload', 'silence']
const FIX_KEYS = ['lat', 'lon', 'acc', 'speed', 'utcOffsetMin']
const ACTION_KEYS = ['type', 'alert']
const MARK_CHANGE_KEYS = ['add', 'remove', 'replace']
const RELOAD_KEYS = ['places']
const EXPECT_KEYS = ['alert', 'reason', 'request', 'nearestM', 'ops', 'silenceDue']
/** What a silence step may expect: the request in force after it, and when the next silence step is due. */
const EXPECT_SILENCE_KEYS = ['request', 'silenceDue']
const EXPECT_ALERT_KEYS = ['kind', 'placeIds', 'total', 'title', 'text', 'bigText', 'lines', 'more', 'credit', 'photoSrc']
const REQUEST_KEYS = ['priority', 'intervalMs', 'minDistM', 'maxDelayMs']
const OP_KEYS = ['op', 'placeId']

type J = Record<string, unknown>

export interface TraceStep extends J {
  t: number
}
export interface Trace extends J {
  format: number
  name: string
  about: string
  policyVersion: number
  startWall: string
  utcOffsetMin: number
  settings?: Partial<AlertSettings>
  policy?: Partial<Policy>
  layers: LayerInfo[]
  places: WorldPlace[]
  marks?: { visited?: string[]; wanted?: string[]; hidden?: string[] }
  state?: PersistedEngineState
  steps: TraceStep[]
}

function checkKeys(o: unknown, allowed: string[], path: string, problems: string[]): void {
  if (typeof o !== 'object' || o === null || Array.isArray(o)) {
    problems.push(`${path}: not an object`)
    return
  }
  for (const k of Object.keys(o)) if (!allowed.includes(k)) problems.push(`${path}: unknown key "${k}"`)
}

/** Every unknown key in a trace, as a list of problems; empty when the trace is well formed. */
export function validateTrace(raw: unknown): string[] {
  const problems: string[] = []
  const t = raw as J
  checkKeys(t, TOP_KEYS, 'trace', problems)
  if (problems.length > 0) return problems
  if (t.format !== 1) problems.push(`format ${String(t.format)} is not 1`)
  for (const [i, l] of ((t.layers as unknown[]) ?? []).entries()) checkKeys(l, LAYER_KEYS, `layers[${i}]`, problems)
  for (const [i, p] of ((t.places as unknown[]) ?? []).entries()) {
    checkKeys(p, PLACE_KEYS, `places[${i}]`, problems)
    const photo = (p as J).photo
    if (photo !== undefined && photo !== null) checkKeys(photo, PHOTO_KEYS, `places[${i}].photo`, problems)
  }
  if (t.marks !== undefined) checkKeys(t.marks, MARKS_KEYS, 'marks', problems)
  if (t.state !== undefined) {
    checkKeys(t.state, STATE_KEYS, 'state', problems)
    for (const [i, e] of (((t.state as J).fired as unknown[]) ?? []).entries()) checkKeys(e, FIRED_KEYS, `state.fired[${i}]`, problems)
  }
  for (const [i, s] of ((t.steps as unknown[]) ?? []).entries()) {
    const path = `steps[${i}]`
    checkKeys(s, STEP_KEYS, path, problems)
    const step = s as J
    const present = ONE_OF.filter((k) => step[k] !== undefined)
    if (present.length !== 1) problems.push(`${path}: needs exactly one of ${ONE_OF.join(', ')} (has ${present.join(', ') || 'none'})`)
    if (typeof step.t !== 'number') problems.push(`${path}: t is missing`)
    if (step.fix !== undefined) checkKeys(step.fix, FIX_KEYS, `${path}.fix`, problems)
    if (step.action !== undefined) checkKeys(step.action, ACTION_KEYS, `${path}.action`, problems)
    if (step.marks !== undefined) {
      checkKeys(step.marks, MARK_CHANGE_KEYS, `${path}.marks`, problems)
      for (const k of MARK_CHANGE_KEYS) if ((step.marks as J)[k] !== undefined) checkKeys((step.marks as J)[k], MARKS_KEYS, `${path}.marks.${k}`, problems)
    }
    if (step.reload !== undefined) {
      checkKeys(step.reload, RELOAD_KEYS, `${path}.reload`, problems)
      for (const [j, p] of ((((step.reload as J).places as unknown[]) ?? []) as unknown[]).entries()) checkKeys(p, PLACE_KEYS, `${path}.reload.places[${j}]`, problems)
    }
    if (step.silence !== undefined && step.silence !== true) problems.push(`${path}: silence must be true`)
    if (step.expect !== undefined) {
      const e = step.expect as J
      checkKeys(e, step.silence !== undefined ? EXPECT_SILENCE_KEYS : EXPECT_KEYS, `${path}.expect`, problems)
      if (e.alert !== undefined && e.alert !== null) checkKeys(e.alert, EXPECT_ALERT_KEYS, `${path}.expect.alert`, problems)
      if (e.request !== undefined) checkKeys(e.request, REQUEST_KEYS, `${path}.expect.request`, problems)
      for (const [j, o] of (((e.ops as unknown[]) ?? []) as unknown[]).entries()) checkKeys(o, OP_KEYS, `${path}.expect.ops[${j}]`, problems)
    }
  }
  return problems
}

/** The names of the traces listed in index.json, with the check that the file lists exactly the files in traces/. */
export function traceNames(): { listed: string[]; onDisk: string[] } {
  const index = JSON.parse(readFileSync(new URL('index.json', FIXTURES), 'utf8')) as { traces: string[] }
  const onDisk = readdirSync(new URL('traces/', FIXTURES))
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -'.json'.length))
    .sort()
  return { listed: index.traces, onDisk }
}

export function loadTrace(name: string): Trace {
  return JSON.parse(readFileSync(new URL(`traces/${name}.json`, FIXTURES), 'utf8')) as Trace
}

export interface Margins {
  radiusM: number
  leaveM: number
  textM: number
  planM: number
  compassDeg: number
}

export interface RunResult {
  failures: string[]
  margins: Margins
  decisions: Decision[]
}

function ids(sets: { visited?: string[]; wanted?: string[]; hidden?: string[] } | undefined) {
  return { visited: new Set(sets?.visited ?? []), wanted: new Set(sets?.wanted ?? []), hidden: new Set(sets?.hidden ?? []) }
}

function eq(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Runs a trace through the engine and compares every expectation that is written. */
export function runTrace(trace: Trace, overridePolicy?: Partial<Policy>): RunResult {
  const failures: string[] = []
  const margins: Margins = { radiusM: Infinity, leaveM: Infinity, textM: Infinity, planM: Infinity, compassDeg: Infinity }
  const decisions: Decision[] = []
  const policy: Policy = { ...POLICY, ...(trace.policy ?? {}), ...(overridePolicy ?? {}) } as Policy
  if (trace.policyVersion !== policy.policyVersion) {
    failures.push(`policyVersion ${trace.policyVersion} differs from ${policy.policyVersion}: review and regenerate this trace`)
    return { failures, margins, decisions }
  }

  let settings = resolveSettings(trace.settings ?? {})
  let places = trace.places
  let world: World = buildWorld(places, trace.layers)
  const markIds = ids(trace.marks)
  const marks = new SetMarks()
  const syncMarks = () => {
    const toN = (list: Set<string>) => [...world.directory.nOfIds([...list]).values()]
    marks.sets.visited = new Set(toN(markIds.visited))
    marks.sets.wanted = new Set(toN(markIds.wanted))
    marks.sets.hidden = new Set(toN(markIds.hidden))
  }
  syncMarks()
  const engine = new AlertEngine({ index: world.index, directory: world.directory, marks, settings, policy, state: trace.state })
  engine.explain = (e: Explain) => {
    if (e.kind === 'radius') margins.radiusM = Math.min(margins.radiusM, e.marginM)
    else if (e.kind === 'leave') margins.leaveM = Math.min(margins.leaveM, e.marginM)
    else if (e.kind === 'text') margins.textM = Math.min(margins.textM, e.marginM)
    else if (e.kind === 'plan') margins.planM = Math.min(margins.planM, e.marginM)
    else margins.compassDeg = Math.min(margins.compassDeg, e.marginDeg)
  }

  const startWall = Date.parse(trace.startWall)
  let skew = 0
  const alertIds: string[][] = [] // for each alert shown, every place told (not only the twelve in the model)

  const reload = () => engine.reload({ index: world.index, directory: world.directory, marks, settings, policy })

  for (const [i, step] of trace.steps.entries()) {
    const where = `${trace.name} step ${i} (t=${step.t})`
    if (step.skewMs !== undefined) {
      skew += step.skewMs as number
    } else if (step.settings !== undefined) {
      settings = resolveSettings({ ...settings, ...(step.settings as Partial<AlertSettings>) })
      reload()
    } else if (step.marks !== undefined) {
      const m = step.marks as Record<string, { visited?: string[]; wanted?: string[]; hidden?: string[] }>
      for (const kind of ['visited', 'wanted', 'hidden'] as const) {
        if (m.replace?.[kind] !== undefined) markIds[kind] = new Set(m.replace[kind])
        for (const id of m.add?.[kind] ?? []) markIds[kind].add(id)
        for (const id of m.remove?.[kind] ?? []) markIds[kind].delete(id)
      }
      syncMarks()
      reload()
    } else if (step.reload !== undefined) {
      places = (step.reload as { places: WorldPlace[] }).places
      world = buildWorld(places, trace.layers)
      syncMarks()
      reload()
    } else if (step.action !== undefined) {
      const a = step.action as { type: 'notNow' | 'visited'; alert: number }
      const told = alertIds[a.alert]
      if (!told) {
        failures.push(`${where}: action refers to alert ${a.alert}, which has not been shown`)
        continue
      }
      const wall = typeof step.wall === 'string' ? Date.parse(step.wall) : startWall + step.t + skew
      const ops = engine.onAction(a.type, told, wall)
      const expect = step.expect as { ops?: Array<{ op: string; placeId?: string }> } | undefined
      if (expect?.ops !== undefined) {
        const got = ops.map((o) => ('placeId' in o ? { op: o.op, placeId: o.placeId } : { op: o.op }))
        if (!eq(got, expect.ops)) failures.push(`${where}: ops ${JSON.stringify(got)} expected ${JSON.stringify(expect.ops)}`)
      }
    } else if (step.fix !== undefined) {
      // JSON has no NaN: a null latitude or longitude stands for NaN
      const fx = step.fix as { lat: number | null; lon: number | null; acc: number | null; speed?: number | null; utcOffsetMin?: number }
      const wallMs = typeof step.wall === 'string' ? Date.parse(step.wall) : startWall + step.t + skew
      const d = engine.onFix({
        wallMs,
        elapsedMs: step.t,
        lat: fx.lat ?? NaN,
        lon: fx.lon ?? NaN,
        accuracyM: fx.acc,
        speedMps: fx.speed ?? null,
        utcOffsetMin: fx.utcOffsetMin ?? trace.utcOffsetMin,
      })
      decisions.push(d)
      if (d.status === 'alert') alertIds.push(d.ops.filter((o) => o.op === 'fire').map((o) => (o as { placeId: string }).placeId))
      failures.push(...compare(where, d, step.expect as J | undefined))
      failures.push(...compareDue(where, engine, step.expect as J | undefined))
    } else if (step.silence !== undefined) {
      // No position has come since the last one and the platform's timer has run out (alerts.md 4.7 rule 6)
      const request = engine.onSilence(step.t)
      const want = (step.expect as J | undefined)?.request as J | undefined
      if (want !== undefined) {
        const have: J = { priority: request.priority, intervalMs: request.intervalMs, minDistM: request.minDistM, maxDelayMs: request.maxDelayMs }
        for (const k of Object.keys(want)) if (!eq(have[k], want[k])) failures.push(`${where}: request.${k} is ${JSON.stringify(have[k])}, expected ${JSON.stringify(want[k])}`)
      }
      failures.push(...compareDue(where, engine, step.expect as J | undefined))
    }
  }
  return { failures, margins, decisions }
}

function describeAlert(a: AlertModel | null): string {
  return a === null ? 'no alert' : `${a.kind} [${a.places.map((p) => p.placeId).join(', ')}] "${a.title}" / "${a.text}"`
}

/** `expect.silenceDue`: the elapsed time at which the engine wants its next silence step, or null for none. */
function compareDue(where: string, engine: AlertEngine, expect: J | undefined): string[] {
  if (expect === undefined || expect.silenceDue === undefined) return []
  const have = engine.silenceDueMs()
  return have === expect.silenceDue ? [] : [`${where}: silenceDue is ${JSON.stringify(have)}, expected ${JSON.stringify(expect.silenceDue)}`]
}

function compare(where: string, d: Decision, expect: J | undefined): string[] {
  const out: string[] = []
  if (expect === undefined) {
    if (d.alert !== null) out.push(`${where}: no expectation written, so no alert was expected, but got ${describeAlert(d.alert)}`)
    return out
  }
  if (expect.alert !== undefined) {
    const want = expect.alert as J | null
    if (want === null) {
      if (d.alert !== null) out.push(`${where}: expected no alert, got ${describeAlert(d.alert)}`)
    } else if (d.alert === null) {
      out.push(`${where}: expected an alert, got none (reason ${String(d.reason)})`)
    } else {
      const a = d.alert
      const have: J = {
        kind: a.kind,
        placeIds: a.places.map((p) => p.placeId),
        total: a.total,
        title: a.title,
        text: a.text,
        bigText: a.bigText,
        lines: a.lines,
        more: a.more,
        credit: a.credit,
        photoSrc: a.photo === null ? null : a.photo.src,
      }
      for (const k of Object.keys(want)) if (!eq(have[k], want[k])) out.push(`${where}: alert.${k} is ${JSON.stringify(have[k])}, expected ${JSON.stringify(want[k])}`)
    }
  }
  if (expect.reason !== undefined && d.reason !== expect.reason) out.push(`${where}: reason is ${JSON.stringify(d.reason)}, expected ${JSON.stringify(expect.reason)}`)
  if (expect.request !== undefined) {
    const want = expect.request as J
    const have: J = { priority: d.request.priority, intervalMs: d.request.intervalMs, minDistM: d.request.minDistM, maxDelayMs: d.request.maxDelayMs }
    for (const k of Object.keys(want)) if (!eq(have[k], want[k])) out.push(`${where}: request.${k} is ${JSON.stringify(have[k])}, expected ${JSON.stringify(want[k])}`)
  }
  if (expect.nearestM !== undefined) {
    const have = d.nearestM === null ? null : roundHalfUp(d.nearestM)
    if (have !== expect.nearestM) out.push(`${where}: nearestM is ${JSON.stringify(have)}, expected ${JSON.stringify(expect.nearestM)}`)
  }
  if (expect.ops !== undefined) {
    const have = d.ops.map((o) => ('placeId' in o ? { op: o.op, placeId: o.placeId } : { op: o.op }))
    if (!eq(have, expect.ops)) out.push(`${where}: ops are ${JSON.stringify(have)}, expected ${JSON.stringify(expect.ops)}`)
  }
  return out
}
