// A stand-in for scripts/app/build-app-db.mjs: it refuses, one at a time, each threshold rule named in FAKE_REFUSE
// (comma-separated) until it is passed --accept for it, as the real build does; FAKE_BROKEN makes it fail on a
// rule that cannot be accepted.
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const accepted = args.flatMap((a, i) => (args[i - 1] === '--accept' ? [a] : []))
if (process.env.FAKE_ARGS) fs.appendFileSync(process.env.FAKE_ARGS, JSON.stringify(args) + '\n')
const out = args[args.indexOf('--out') + 1]
fs.mkdirSync(out, { recursive: true })
fs.writeFileSync(path.join(out, 'places-big.db'), 'x'.repeat(1000))
if (process.env.FAKE_BROKEN) {
  console.error('FAIL F-07: wd-q1: photo 0 file data/photos/x.jpg does not exist')
  process.exit(1)
}
for (const code of (process.env.FAKE_REFUSE || '').split(',').filter(Boolean)) {
  if (!accepted.includes(code)) {
    console.error(`FAIL F-16: rule ${code} tripped (pass --accept ${code} to let it through once)`)
    process.exit(1)
  }
}
fs.writeFileSync(args[args.indexOf('--report') + 1], JSON.stringify({ accepted }))
console.log('built')
