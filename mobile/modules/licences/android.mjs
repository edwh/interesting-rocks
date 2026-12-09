// The native libraries in the APK (architecture.md section 12 item 3; review 2, AP-04). The JavaScript list is made
// from the client bundle (collect.mjs); what the Android build adds is not in it: the Capacitor runtime, AndroidX,
// SQLCipher, Kotlin, Google Play services and the native parts of the plugins. scripts/app/android-licences.json holds
// a rule for each group of them (by Maven group and artifact, or by Gradle project), with licence, holder, a link and
// the text, and the release build's resolved runtime dependency list as Gradle last gave it. This file reads Gradle's
// dependency report, matches dependencies to rules, and makes the rows the app's list shows. Pure apart from the
// reads, which are passed in, so the tests run it over data held in memory.
//
// The check (scripts/app/check-licences.mjs) fails for any dependency no rule covers, a dependency two rules cover,
// a rule that covers nothing, and a rule outside the allow-list that is not an accepted exception (Play services,
// decision I-13).

/**
 * @typedef {{ kind: 'maven', group: string, artifact: string, version: string } | { kind: 'project', name: string }} Dependency
 * @typedef {{ id: string, match: string[], npm?: string, name?: string, licence?: string, holder?: string,
 *   homepage?: string, text?: string, notice?: string, terms?: string, note?: string }} AndroidRule
 * @typedef {{ rules: AndroidRule[], resolved: { command: string, dependencies: string[] } }} AndroidLicences
 * @typedef {{ name: string, version: string, licence: string, homepage: string, text: string, holder?: string,
 *   parts?: string[], terms?: string }} AndroidRow
 */

/** The command whose report is the list (the release build's runtime classpath, as the APK gets it). */
export const GRADLE_ARGS = ['--no-daemon', '-q', ':app:dependencies', '--configuration', 'releaseRuntimeClasspath']
/**
 * The command whose report is the list of a build with the advertising kit (decision I-38). The debug build always
 * carries the kit, and a release given the AdMob ids carries exactly the same libraries, so its runtime classpath is
 * that list (kept as `resolvedWithAds`). A rule marked `ads: true` covers only libraries of the kit's: it must cover
 * something in that list and nothing in the release list, which is how the check knows that a release made without
 * the ids carries none of the kit.
 */
export const GRADLE_ARGS_ADS = ['--no-daemon', '-q', ':app:dependencies', '--configuration', 'debugRuntimeClasspath']

/** Every dependency of the two lists, sorted and without repeats. */
export function allDependencies(file) {
  return [...new Set([...(file.resolved?.dependencies ?? []), ...(file.resolvedWithAds?.dependencies ?? [])])].sort()
}

/** A dependency as one string: `group:artifact:version`, or `project :name`. */
export function depId(d) {
  return d.kind === 'project' ? `project :${d.name}` : `${d.group}:${d.artifact}:${d.version}`
}

/** The string form back to a dependency; null when it is neither form. */
export function parseDepId(s) {
  const p = /^project :([A-Za-z0-9_.-]+)$/.exec(s)
  if (p) return { kind: 'project', name: p[1] }
  const m = /^([A-Za-z0-9_.-]+):([A-Za-z0-9_.-]+):([A-Za-z0-9_.+-]+)$/.exec(s)
  return m ? { kind: 'maven', group: m[1], artifact: m[2], version: m[3] } : null
}

/**
 * The resolved dependencies of a `gradlew :app:dependencies --configuration X` report, sorted and without repeats.
 * A line `g:a:1.0 -> 1.2` resolved to 1.2 and `g:a -> 1.2` likewise; `(c)` lines are constraints, not dependencies;
 * `(*)` repeats and `(n)` (not resolved) are read as their coordinates. Throws when the report has no tree at all
 * (Gradle printed an error instead), so a broken run cannot pass as an empty list.
 * @param {string} text
 * @returns {string[]}
 */
export function parseGradleDependencies(text) {
  const out = new Set()
  let lines = 0
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^[|\s+\\-]*[+\\]--- (.*)$/.exec(line)
    if (!m) continue
    lines++
    let rest = m[1].trim()
    if (/ \(c\)$/.test(rest)) continue
    rest = rest.replace(/ \((\*|n)\)$/, '')
    if (rest.startsWith('project ')) {
      const p = /^:?([A-Za-z0-9_.-]+)/.exec(rest.slice('project '.length))
      if (p) out.add(`project :${p[1]}`)
      continue
    }
    const c = /^([^:\s]+):([^:\s]+)(?::(\S+))?(?: -> (\S+))?$/.exec(rest)
    if (!c) throw new Error(`gradle report: cannot read the line "${line.trim()}"`)
    const version = c[4] ?? c[3]
    if (!version) throw new Error(`gradle report: no version in "${line.trim()}"`)
    out.add(`${c[1]}:${c[2]}:${version}`)
  }
  if (lines === 0) throw new Error('gradle report: no dependency tree in the output')
  return [...out].sort()
}

/** `*` in a pattern stands for any characters; everything else is literal. */
function patternRe(p) {
  return new RegExp(`^${p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`)
}

/**
 * True when the rule covers the dependency: a pattern `group:artifact` (Maven) or `project :name` (Gradle project),
 * and none of the rule's `except` patterns (a wide rule leaving a narrower one its part, as Play services leaves the
 * advertising kit's libraries to the rule of decision I-38).
 */
export function ruleCovers(rule, dep) {
  const subject = dep.kind === 'project' ? `project :${dep.name}` : `${dep.group}:${dep.artifact}`
  return (rule.match ?? []).some((p) => patternRe(p).test(subject)) && !(rule.except ?? []).some((p) => patternRe(p).test(subject))
}

/**
 * Which rule covers each dependency, and what is wrong with the coverage.
 * @param {AndroidLicences} file
 * @param {string[]} [deps] the resolved list (default: both lists in the file, the release's and the advertising kit's)
 * @param {string[]} [releaseDeps] which of them the release build has (default: the file's release list when `deps`
 *   is not given, else all of `deps`)
 * @returns {{ byRule: Map<string, Dependency[]>, problems: string[] }}
 */
export function coverage(file, deps, releaseDeps) {
  const release = new Set(releaseDeps ?? (deps === undefined ? (file.resolved?.dependencies ?? []) : deps))
  deps = deps ?? allDependencies(file)
  const problems = []
  const rules = file.rules ?? []
  /** @type {Map<string, Dependency[]>} */
  const byRule = new Map(rules.map((r) => [r.id, []]))
  const ids = new Set()
  for (const r of rules) {
    if (typeof r.id !== 'string' || r.id === '') problems.push(`android-licences: a rule has no id`)
    else if (ids.has(r.id)) problems.push(`android-licences: rule ${r.id} is listed twice`)
    ids.add(r.id)
    if (!Array.isArray(r.match) || r.match.length === 0) problems.push(`android-licences: rule ${r.id} matches nothing (no match patterns)`)
  }
  for (const s of deps) {
    const d = parseDepId(s)
    if (d === null) {
      problems.push(`android-licences: cannot read the dependency "${s}"`)
      continue
    }
    const hits = rules.filter((r) => ruleCovers(r, d))
    const where = release.has(s) ? 'the release build' : 'a build with the advertising kit'
    if (hits.length === 0) problems.push(`${s} is in ${where}, but no rule in scripts/app/android-licences.json covers it`)
    else if (hits.length > 1) problems.push(`${s} is covered by more than one rule (${hits.map((r) => r.id).join(', ')})`)
    else {
      byRule.get(hits[0].id)?.push(d)
      if (hits[0].ads === true && release.has(s)) problems.push(`rule ${hits[0].id} is the advertising kit's, but covers ${s} in the release build (a release without the AdMob ids must carry none of the kit)`)
    }
  }
  for (const r of rules) {
    const covered = byRule.get(r.id) ?? []
    if (r.ads === true) {
      if (covered.length === 0) problems.push(`rule ${r.id} covers nothing in a build with the advertising kit: remove it or fix its pattern`)
    } else if (!covered.some((d) => release.has(depId(d)))) problems.push(`rule ${r.id} covers nothing in the release build: remove it or fix its pattern`)
  }
  return { byRule, problems }
}

/**
 * The rows the app's list shows for the native libraries: one per rule that covers something. A rule with `npm` is
 * the native half of that npm package (Capacitor and its plugins), so its row is the package's own (name, version,
 * licence, text), which is the same row as the bundle's when the package's JavaScript ships too. Any other rule gives
 * its own row, with the Maven coordinates it covers as `parts`.
 * @param {AndroidLicences} file
 * @param {{ text: (file: string) => string | null, npm: (name: string) => { name: string, version: string, licence: string, homepage: string, text: string | null } | null }} read
 * @param {string[]} [deps]
 * @returns {{ rows: AndroidRow[], problems: string[] }}
 */
export function androidRows(file, read, deps, releaseDeps) {
  const { byRule, problems } = coverage(file, deps, releaseDeps)
  const rows = []
  for (const r of file.rules ?? []) {
    const covered = byRule.get(r.id) ?? []
    if (covered.length === 0) continue
    if (r.npm) {
      const p = read.npm(r.npm)
      if (p === null) {
        problems.push(`rule ${r.id}: the npm package ${r.npm} is not installed`)
        continue
      }
      if (p.text === null) problems.push(`rule ${r.id}: ${r.npm} has no licence text`)
      rows.push({ name: p.name, version: p.version, licence: p.licence, homepage: p.homepage, text: p.text ?? '' })
      continue
    }
    const text = r.text ? read.text(r.text) : null
    if (text === null) problems.push(`rule ${r.id}: no licence text (${r.text ?? 'none named'})`)
    for (const k of ['name', 'licence', 'holder', 'homepage']) if (typeof r[k] !== 'string' || r[k].trim() === '') problems.push(`rule ${r.id} has no ${k}`)
    if (typeof r.homepage === 'string' && !/^https:\/\//.test(r.homepage)) problems.push(`rule ${r.id}: the link must be https`)
    const parts = covered.filter((d) => d.kind === 'maven').map((d) => `${d.group}:${d.artifact} ${d.version}`).sort()
    const versions = [...new Set(covered.map((d) => (d.kind === 'maven' ? d.version : '')))]
    const body = text ?? ''
    const row = {
      name: r.name ?? r.id,
      version: versions.length === 1 ? versions[0] : '',
      licence: r.licence ?? '',
      homepage: r.homepage ?? '',
      holder: r.holder ?? '',
      parts,
      text: r.notice ? `${r.notice.trim()}\n\n${body}` : body,
    }
    if (r.terms) row.terms = r.terms
    if (r.ads === true) row.ads = true
    rows.push(row)
  }
  return { rows, problems }
}
