// The copy of the repository a check runs in. The fetch scripts choose their folders partly from the working
// directory and partly from their own location, so running them in a copy of scripts/ and data/ keeps every file
// they write (work files, raw caches, the query files some of them rewrite beside themselves, SOURCES.md, data/)
// inside the copy. The copy is taken from the last commit (git archive, which only reads), so it is the code and
// data that are published; a folder that is not a git repository (the tests' fixtures) is copied as it is.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

export function makeTree({ repo, tree, paths = ['scripts', 'data'], dataAsIs = false }) {
  fs.mkdirSync(tree, { recursive: true })
  const git = spawnSync('git', ['-C', repo, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' })
  let head = null
  if (git.status === 0 && git.stdout.trim() === 'true' && fs.existsSync(path.join(repo, '.git'))) {
    head = spawnSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim()
    const r = spawnSync('bash', ['-c', 'git -C "$1" archive --format=tar HEAD -- "${@:3}" | tar -x -C "$2"', '_', repo, tree, ...paths], { encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`could not copy the repository: ${r.stderr}`)
  } else {
    // A plain copy, leaving out scripts/work (the checker's own folder is inside it).
    const copy = (rel) => {
      const from = path.join(repo, rel)
      if (rel === path.join('scripts', 'work')) return
      const st = fs.lstatSync(from)
      if (st.isDirectory()) {
        fs.mkdirSync(path.join(tree, rel), { recursive: true })
        for (const e of fs.readdirSync(from)) copy(path.join(rel, e))
      } else if (st.isFile()) fs.copyFileSync(from, path.join(tree, rel))
    }
    for (const p of paths) if (fs.existsSync(path.join(repo, p))) copy(p)
  }
  // The Milestone Society's records are published but never committed: a checkout that keeps them (--data-as-is) gives its
  // own data/ and the aliases built with it, or every one of those records would look new, or lost, each week.
  if (dataAsIs) {
    for (const rel of ['data/layers.json', 'data/layers', 'scripts/layers/id-aliases.built.json', 'scripts/layers/app-places.live.json']) {
      const from = path.join(repo, rel)
      if (!fs.existsSync(from)) continue
      fs.rmSync(path.join(tree, rel), { recursive: true, force: true })
      fs.cpSync(from, path.join(tree, rel), { recursive: true })
    }
  }
  // Start with empty work folders: every source is either fetched now or copied in from the accepted copy.
  for (const d of ['scripts/work/layers', 'scripts/work/raw']) {
    fs.rmSync(path.join(tree, d), { recursive: true, force: true })
    fs.mkdirSync(path.join(tree, d), { recursive: true })
  }
  // Some fetch scripts write into their raw cache folder without making it, as a checkout that has run them
  // always has it. The raw folder's subfolders are made again here, empty (nothing in them is copied).
  const raw = path.join(repo, 'scripts', 'work', 'raw')
  if (fs.existsSync(raw)) {
    for (const e of fs.readdirSync(raw, { withFileTypes: true })) if (e.isDirectory()) fs.mkdirSync(path.join(tree, 'scripts', 'work', 'raw', e.name))
  }
  return { head }
}
