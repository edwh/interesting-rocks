// The copy of the repository a check runs in. The fetch scripts choose their folders partly from the working
// directory and partly from their own location, so running them in a copy of scripts/ and data/ keeps every file
// they write (work files, raw caches, the query files some of them rewrite beside themselves, SOURCES.md, data/)
// inside the copy. The copy is taken from the last commit (git archive, which only reads), so it is the code and
// data that are published; a folder that is not a git repository (the tests' fixtures) is copied as it is.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

export function makeTree({ repo, tree, paths = ['scripts', 'data'] }) {
  fs.mkdirSync(tree, { recursive: true })
  const git = spawnSync('git', ['-C', repo, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' })
  let head = null
  if (git.status === 0 && git.stdout.trim() === 'true' && fs.existsSync(path.join(repo, '.git'))) {
    head = spawnSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim()
    const r = spawnSync('bash', ['-c', 'git -C "$1" archive --format=tar HEAD -- "${@:3}" | tar -x -C "$2"', '_', repo, tree, ...paths], { encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`could not copy the repository: ${r.stderr}`)
  } else {
    for (const p of paths) {
      if (!fs.existsSync(path.join(repo, p))) continue
      fs.cpSync(path.join(repo, p), path.join(tree, p), { recursive: true, filter: (src) => !/[\\/]scripts[\\/]work([\\/]|$)/.test(path.relative(repo, src).replace(/^/, '/')) })
    }
  }
  // Start with empty work folders: every source is either fetched now or copied in from the accepted copy.
  for (const d of ['scripts/work/layers', 'scripts/work/raw']) {
    fs.rmSync(path.join(tree, d), { recursive: true, force: true })
    fs.mkdirSync(path.join(tree, d), { recursive: true })
  }
  return { head }
}
