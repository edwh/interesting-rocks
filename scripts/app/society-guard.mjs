#!/usr/bin/env node
// Keeps the Milestone Society's data out of git. The Society lets us show its records but they stay its copyright,
// and this repository is public, so its records are built locally (scripts/layers/milestones-society/fetch.py) and
// must never be committed (README.md, "Usage rights").
//
//   node scripts/app/society-guard.mjs --staged   what is about to be committed (the pre-commit hook runs this)
//   node scripts/app/society-guard.mjs --push     every commit about to be pushed, from the lines git gives the
//                                                 pre-push hook on stdin (so a commit made without the hook is caught)
//   node scripts/app/society-guard.mjs [REF]      what is committed at REF (default HEAD)
//
// Run it from inside the repository (any worktree): it asks git in the current folder.
// Exit 0 when clean; 1 with one line per problem otherwise.
//
// What counts as the Society's data:
//   - a record whose id starts "mss-" in any JSON file (the ids the fetch gives its records), but for the made-up ones of
//     the tests: ids starting "mss-zz_test" (no county of the Society's has the code ZZ) under core/fixtures/;
//   - a layer file of the three layers that hold only the Society's records;
//   - the Society's copyright line in data/layers.json, which the build writes only when its records are in;
//   - its spreadsheets (any .xlsx, .xls or .ods file).
// Code that handles "mss-" ids (the site, the build) and photo credits naming the Society as a Commons artist are fine.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const SOCIETY_ONLY_LAYERS = ['boundarystones', 'tollhouses', 'waysidecrosses']
const RECORD_ID = /"id"\s*:\s*"mss-/
const RECORD_ID_NOT_MADE_UP = /"id"\s*:\s*"mss-(?!zz_test)/
const recordId = (path) => (path.startsWith('core/fixtures/') ? RECORD_ID_NOT_MADE_UP : RECORD_ID)
const COPYRIGHT = /©\s*The Milestone Society/
const LAYER_FILE = new RegExp(`(^|/)(${SOCIETY_ONLY_LAYERS.join('|')})-\\d+\\.json$`)
const SPREADSHEET = /\.(xlsx|xls|ods)$/i

/** Problems in a set of files, each { path, text } (text may be null for files not worth reading). */
export function findSocietyData (files) {
  const problems = []
  for (const { path, text } of files) {
    if (LAYER_FILE.test(path)) problems.push(`${path}: a layer that holds only the Milestone Society's records`)
    else if (SPREADSHEET.test(path)) problems.push(`${path}: a spreadsheet (the Society's sources must not be committed)`)
    else if (text != null && path.endsWith('.json') && recordId(path).test(text)) problems.push(`${path}: has Milestone Society records ("mss-" ids)`)
    if (text != null && path === 'data/layers.json' && COPYRIGHT.test(text)) problems.push(`${path}: has the Society's copyright line, so it was built with the Society's records`)
  }
  return problems
}

const git = (args) => {
  const r = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 30 })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.trim()}`)
  return r.stdout
}

/** The files to check: staged ones (added, copied, modified or renamed) or every file at a commit. */
export function filesAt (where) {
  const staged = where === '--staged'
  const paths = staged
    ? git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).split('\0').filter(Boolean)
    : git(['ls-tree', '-r', '--name-only', '-z', where]).split('\0').filter(Boolean)
  return paths.map((path) => ({
    path,
    text: path.endsWith('.json') ? git(['show', `${staged ? '' : where}:${path}`]) : null,
  }))
}

const ZERO = /^0+$/

/** The commits a push would send, from the pre-push hook's stdin: "<local ref> <local sha> <remote ref> <remote sha>". */
export function commitsToPush (stdin) {
  const out = new Set()
  for (const line of stdin.split('\n')) {
    const [, local, , remote] = line.trim().split(/\s+/)
    if (!local || ZERO.test(local)) continue // a branch being deleted sends nothing
    const range = remote && !ZERO.test(remote) ? [`${remote}..${local}`] : [local, '--not', '--remotes']
    for (const c of git(['rev-list', ...range]).split('\n').filter(Boolean)) out.add(c)
  }
  return [...out]
}

/** The files a commit adds or changes, with their text at that commit. */
export function filesOfCommit (sha) {
  return git(['diff-tree', '--root', '--no-commit-id', '-r', '--name-only', '--diff-filter=ACMR', '-z', sha])
    .split('\0').filter(Boolean)
    .map((path) => ({ path, text: path.endsWith('.json') ? git(['show', `${sha}:${path}`]) : null }))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const where = process.argv[2] ?? 'HEAD'
  let problems
  if (where === '--push') {
    const { readFileSync } = await import('node:fs')
    problems = commitsToPush(readFileSync(0, 'utf8')).flatMap((c) => findSocietyData(filesOfCommit(c)).map((p) => `${c.slice(0, 10)} ${p}`))
  } else {
    problems = findSocietyData(filesAt(where))
  }
  if (problems.length) {
    console.error(`The Milestone Society's data must not be committed (this repository is public):\n  ${problems.join('\n  ')}`)
    console.error(where === '--push'
      ? 'Nothing was pushed. Rewrite those commits without the files (for example git rebase -i, dropping them), then push.'
      : 'Unstage these (git restore --staged <file>) and commit the rest.')
    process.exit(1)
  }
}
