#!/usr/bin/env node
// Keeps the iPhone project's version in step with the repository's VERSION file, the way Android's Gradle reads it
// (architecture.md 11.3, mobile/build-info.mjs): MARKETING_VERSION is VERSION and CURRENT_PROJECT_VERSION is the
// Android versionCode (MAJOR*1000000 + MINOR*10000 + PATCH*100). The CircleCI TestFlight job passes the same two
// values on the command line, with the pipeline's build number after the code (docs/app/ios-release.md), so a second
// upload of one version never repeats a build number; this file is what a local Xcode build uses.
//
//   node scripts/app/ios-version.mjs          write both values into mobile/ios/App/App.xcodeproj/project.pbxproj
//   node scripts/app/ios-version.mjs --check  exit 1 when they differ from VERSION
//   node scripts/app/ios-version.mjs --env    print IR_VERSION and IR_VERSION_CODE (for CircleCI)
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { versionCode } from '../../mobile/build-info.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const PBXPROJ = join(ROOT, 'mobile', 'ios', 'App', 'App.xcodeproj', 'project.pbxproj')

export function wanted(version) {
  return { MARKETING_VERSION: version, CURRENT_PROJECT_VERSION: String(versionCode(version)) }
}

/** The values of `name` in every build configuration that sets it, in file order. */
export function settingValues(pbx, name) {
  return [...pbx.matchAll(new RegExp(`^\\s*${name} = "?([^";]*)"?;$`, 'gm'))].map((m) => m[1])
}

/** The project text with both settings at the wanted values. Throws when a setting is missing. */
export function withVersion(pbx, version) {
  let out = pbx
  for (const [name, value] of Object.entries(wanted(version))) {
    if (settingValues(out, name).length === 0) throw new Error(`${name} is not in the iPhone project`)
    out = out.replace(new RegExp(`^(\\s*${name} = )"?[^";]*"?;$`, 'gm'), `$1${value};`)
  }
  return out
}

/** What differs, in words; empty when the project matches VERSION. */
export function versionProblems(pbx, version) {
  const problems = []
  for (const [name, value] of Object.entries(wanted(version))) {
    const found = settingValues(pbx, name)
    if (found.length === 0) problems.push(`${name} is not in the iPhone project`)
    for (const v of found) if (v !== value) problems.push(`${name} is ${v}, VERSION ${version} wants ${value}`)
  }
  return problems
}

function main(argv) {
  const version = readFileSync(join(ROOT, 'VERSION'), 'utf8').trim()
  if (argv.includes('--env')) {
    console.log(`IR_VERSION=${version}\nIR_VERSION_CODE=${versionCode(version)}`)
    return 0
  }
  const pbx = readFileSync(PBXPROJ, 'utf8')
  if (argv.includes('--check')) {
    const problems = versionProblems(pbx, version)
    for (const p of problems) console.error(`ios-version: ${p}: run node scripts/app/ios-version.mjs`)
    return problems.length ? 1 : 0
  }
  const next = withVersion(pbx, version)
  if (next !== pbx) writeFileSync(PBXPROJ, next)
  console.log(`ios-version: the iPhone project is ${version} (${versionCode(version)})`)
  return 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2))
