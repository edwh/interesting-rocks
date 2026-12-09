// The report of a check: report.json (machine-readable; the "findings" part has the same bytes for the same inputs,
// with no times in it; times and request counts are in the "run" part) and report.md, one short page for a person.
import { canonicalJson } from './util.mjs'

const RANK = { alarm: 0, judgement: 1, routine: 2 }
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const WORKING = new Set(['rec', 'recBefore'])
const strip = (f) => Object.fromEntries(Object.entries(f).filter(([k, v]) => !WORKING.has(k) && v !== undefined))
const order = (list = []) => list.map(strip).sort((a, b) => cmp(a.key, b.key) || cmp(a.kind, b.kind) || cmp(a.class, b.class))

export function buildReport(input) {
  const sources = (input.sources || []).map((s) => ({ name: s.name, job: s.job, layers: s.layers, status: s.status, reason: s.reason,
    counts: s.counts, quiet: s.quiet, validator: s.validator, changes: order(s.findings) })).sort((a, b) => cmp(a.name, b.name))
  const layers = (input.layers || []).map((l) => ({ key: l.key, name: l.name, status: l.status, reason: l.reason, counts: l.counts,
    quiet: l.quiet, changes: order(l.findings) })).sort((a, b) => cmp(a.key, b.key))
  const alarms = [...(input.sources || []), ...(input.layers || [])].flatMap((x) => x.alarms || []).concat(input.alarms || [])
  const seen = new Set()
  const uniqueAlarms = alarms.filter((a) => (seen.has(a.code) ? false : seen.add(a.code))).sort((a, b) => cmp(a.code, b.code))
  const aliasCandidates = [...(input.aliasCandidates || []), ...(input.layers || []).flatMap((l) => l.aliasCandidates || [])]
    .sort((a, b) => cmp(a.layer, b.layer) || cmp(a.from, b.from) || cmp(a.to, b.to))
  const findings = {
    alarms: uniqueAlarms,
    layers,
    sources,
    judgement: (input.judgement || []).map(strip).sort((a, b) => cmp(a.key, b.key)),
    aliasCandidates,
    candidates: (input.candidates || []).map(strip).sort((a, b) => cmp(a.layer, b.layer) || cmp(a.id, b.id)),
    notChecked: (input.notChecked || []).slice().sort((a, b) => cmp(a.layer, b.layer)),
    appBuild: input.appBuild,
    // The date of the OpenStreetMap data, not a time: it belongs to the inputs, so it may sit in the compared part.
    osm: input.osm && { ...input.osm, dataAsOf: input.osm.dataAsOf?.slice(0, 10) },
  }
  const r = input.run || {}
  const durationS = r.started && r.finished ? Math.round((new Date(r.finished) - new Date(r.started)) / 1000) : undefined
  const run = { name: input.name, started: r.started, finished: r.finished, durationS, jobs: (r.jobs || []).slice().sort((a, b) => cmp(a.name, b.name)),
    requests: r.requests || {}, notes: r.notes || [], judge: r.judge }
  return { schema: 1, findings, run }
}

export const reportJson = (report) => canonicalJson(report)

const dur = (s) => {
  if (s === undefined) return 'unknown'
  const m = Math.round(s / 60)
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`
}
/**
 * Text from the sources, the fetch scripts' logs or the AI step, made inert in Markdown: no link, image, HTML, code,
 * emphasis or table cell can come from it (a place named "![x](https://example.org/t.png)" would otherwise make a
 * previewer fetch a remote image, and a "|" would break a table). One line.
 */
export const esc = (x) => (x === undefined || x === null ? '' : String(x)).replace(/[\r\n]+/g, ' ').replace(/[\\`*_[\]<>|~!]/g, '\\$&')
const n = (x) => (x === undefined ? '' : esc(x))
const place = (c) => {
  const p = c.after || c.before || {}
  return `${esc(p.name || '?')} (${esc(p.id || c.key)})`
}
const describe = (c) => {
  if (c.kind === 'changed') return `${esc(c.aspects.join(', '))}${c.distanceM ? ` (${c.distanceM} m)` : ''}`
  if (c.kind === 'reidentified') return `re-identified as ${esc(c.after?.id || c.keyAfter)}${c.distanceM !== undefined ? ` (${c.distanceM} m)` : ''}`
  if (c.kind === 'merged') return `merged into ${esc(c.into)}`
  if (c.kind === 'split') return `split from ${esc(c.from)}`
  if (c.kind === 'moved-layer') return `moved to the layer ${esc(c.to)}`
  return esc(c.kind)
}
const markText = (m) => (!m ? '' : m.verdict === 'kept' ? `marks kept${m.to ? ` (in ${esc(m.to)})` : ''}` : m.verdict === 'orphaned' ? `marks orphaned (${esc(m.reason)})`
  : `marks carried to ${esc(m.to)} (${m.how === 'alias' ? 'by alias' : m.how === 'confirm' ? 'the person is asked to confirm' : 'automatically'})`)

/** The page for a person. judgements: { key: { verdict, reason, model, date } }. */
export function renderMarkdown(report, judgements = {}) {
  const f = report.findings
  const r = report.run
  const out = [`# Source check ${r.name}`, '']
  out.push(`Started ${r.started || '?'}, finished ${r.finished || '?'}, took ${dur(r.durationS)}.`, '')
  const accept = `node scripts/checker/check.mjs accept ${r.name}`
  out.push(`## Alarms (${f.alarms.length})`, '')
  if (!f.alarms.length) out.push('None.', '')
  for (const a of f.alarms) out.push(`- **${esc(a.code)}**: ${esc(a.message)}`)
  if (f.alarms.length) out.push('')
  out.push('## Layers', '', '| Layer | Status | Added | Removed | Changed | Re-identified, merged or split | Alarms |', '|---|---|---|---|---|---|---|')
  for (const l of f.layers) {
    const c = l.counts || {}
    const alarms = f.alarms.filter((a) => (a.layers || []).includes(l.key)).map((a) => esc(a.code)).join(', ')
    out.push(`| ${esc(l.name || l.key)} | ${esc(l.status)}${l.reason ? ` (${esc(l.reason)})` : ''} | ${n(c.added)} | ${n(c.removed)} | ${n(c.changed)} | ${n(c.pairs)} | ${alarms} |`)
  }
  out.push('', '## Sources', '', '| Source | Status | Records before, after | Added | Removed | Changed | Quiet | Note |', '|---|---|---|---|---|---|---|---|')
  for (const s of f.sources) {
    const c = s.counts || {}
    out.push(`| ${esc(s.name)} | ${esc(s.status)} | ${n(c.before)}${c.after !== undefined ? `, ${c.after}` : ''} | ${n(c.added)} | ${n(c.removed)} | ${n(c.changed !== undefined ? c.changed + (c.pairs || 0) : undefined)} | ${n(c.quiet)} | ${esc(s.reason)} |`)
  }
  const judgementChanges = f.layers.flatMap((l) => l.changes.filter((c) => c.class !== 'routine').map((c) => ({ ...c, layer: l.key })))
    .concat(f.sources.flatMap((s) => s.changes.filter((c) => c.class !== 'routine' && c.override).map((c) => ({ ...c, source: s.name }))))
  out.push('', `## Needs judgement (${judgementChanges.length})`, '')
  if (!judgementChanges.length) out.push('None.')
  for (const c of judgementChanges.slice(0, 40)) {
    out.push(`- ${esc(c.layer || c.source)}: ${place(c)}: ${describe(c)}. Rule: ${esc(c.reasons.join('; '))}.${c.mark ? ' ' + markText(c.mark) + '.' : ''}`)
  }
  if (judgementChanges.length > 40) out.push(`- and ${judgementChanges.length - 40} more in report.json`)
  if (f.judgement.length) {
    out.push('', `### Advice from the AI step (${f.judgement.length} items; advice only, it changes nothing)`, '')
    for (const j of f.judgement.slice(0, 60)) {
      const v = judgements[j.key]
      const what = j.data ? `${j.data.after?.name || j.data.before?.name || j.name || ''}` : j.name || ''
      out.push(`- ${esc(j.layer || j.source || '')}: ${what ? esc(what) + ': ' : ''}${esc(j.question)} Rule: ${esc(j.rule)}. ` +
        (v ? `AI: ${esc(v.reason)} (${esc(v.verdict)}; ${esc(v.model)}, ${esc(v.date)})` : 'AI: not judged yet (queued)'))
    }
    if (f.judgement.length > 60) out.push(`- and ${f.judgement.length - 60} more in report.json`)
  }
  out.push('', '## Not checked', '')
  const nc = [...f.notChecked.map((x) => `- ${esc(x.layer)}: ${esc(x.reason)}`),
    ...f.sources.filter((s) => s.status !== 'checked').map((s) => `- source ${esc(s.name)}: ${esc(s.status)}${s.reason ? `, ${esc(s.reason)}` : ''}`)]
  out.push(...(nc.length ? nc : ['Everything due was checked.']))
  if (f.candidates.length) {
    out.push('', `## Candidates for hand-curated layers (${f.candidates.length})`, '')
    for (const c of f.candidates.slice(0, 30)) out.push(`- ${esc(c.layer)}: ${esc(c.name)} (${esc(c.id)}, in ${esc(c.from)}${c.artist ? `, by ${esc(c.artist)}` : ''}${c.parts > 1 ? `, mapped as ${c.parts} parts` : ''})${c.isNew ? ', new' : ''}`)
  }
  if (f.aliasCandidates.length) {
    out.push('', `## Alias candidates for scripts/layers/id-aliases.json (${f.aliasCandidates.length})`, '')
    for (const a of f.aliasCandidates.slice(0, 30)) out.push(`- ${esc(a.layer)}: "${esc(a.from)}": "${esc(a.to)}"`)
  }
  out.push('', "## The app's data build", '')
  const ab = f.appBuild
  if (!ab) out.push('Not run.')
  else if (ab.ok && !(ab.accepted || []).length) out.push('It would build the dry-run data without complaint.')
  else {
    if ((ab.rules || []).length) out.push(`It would refuse the dry-run data on these threshold rules: ${esc(ab.rules.join(', '))} (each is an alarm above).`)
    if (ab.failure) out.push(`It failed: ${esc(ab.failure)}`)
    if (ab.message) out.push(`First message: ${esc(ab.message)}`)
  }
  if (f.osm) out.push('', `OpenStreetMap extract: ${esc(f.osm.status)}${f.osm.dataAsOf ? `, data as of ${esc(f.osm.dataAsOf)}` : ''}${f.osm.note ? `; ${esc(f.osm.note)}` : ''}.`)
  out.push('', '## Time and requests', '', `Took ${dur(r.durationS)}.`, '', '| Service | Requests |', '|---|---|')
  for (const [host, count] of Object.entries(r.requests || {}).sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]))) out.push(`| ${esc(host)} | ${count} |`)
  if (r.jobs?.length) {
    out.push('', '| Job | Result | Minutes |', '|---|---|---|')
    for (const j of r.jobs) out.push(`| ${esc(j.name)} | ${esc(j.status)} | ${j.seconds !== undefined ? Math.round(j.seconds / 6) / 10 : ''} |`)
  }
  for (const note of r.notes || []) out.push(`- ${esc(note)}`)
  if (r.judge) out.push(`- AI step: ${r.judge.calls} calls${r.judge.notes?.length ? `; ${esc(r.judge.notes.join('; '))}` : ''}`)
  out.push('', '## What to do next', '')
  // No ready-made command naming every alarm: naming one is the statement that it was examined, so each is typed.
  if (f.alarms.length) {
    out.push(`1. Examine each alarm above (${f.alarms.length}). Accepting this run is refused until each alarm that applies is named, once you have looked at it, with \`--alarm CODE\` after \`${accept}\`; or accept only some layers with \`--layers a,b\` (it also refuses while an alarm on any layer the accept changes through claims or de-duplication is unnamed).`)
  } else out.push(`1. To take these results: \`${accept}\` (or only some layers with \`--layers a,b\`).`)
  if (f.judgement.some((j) => !judgements[j.key])) out.push('2. For advice on the judgement items: `node scripts/checker/check.mjs judge` (advice only).')
  out.push('3. Accepting rebuilds `data/` and stops. Then look at `git diff --stat data/`, run `make verify-data`, host any new Geograph photos with `node scripts/photos/geograph.mjs` if the build asks, and commit by hand.')
  out.push(`4. To go back: \`node scripts/checker/check.mjs undo\`. Failed sources are tried again at the next check, or now with \`node scripts/checker/check.mjs run --force NAME\`.`)
  out.push('', 'Every change, with old and new values, is in report.json beside this page.', '')
  return out.join('\n')
}
