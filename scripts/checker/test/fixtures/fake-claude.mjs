// A stand-in for the claude command-line tool in the judgement tests. It reads the prompt from standard input,
// records its arguments, and answers as FAKE_MODE says: good, malformed, slow, wrongkey, error or obey (it answers
// "yes" to everything when the data asks it to, so a test can show that this cannot pass validation unnoticed).
import fs from 'node:fs'

const mode = process.env.FAKE_MODE || 'good'
const prompt = fs.readFileSync(0, 'utf8')
if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args: process.argv.slice(2), prompt }) + '\n')
const data = /<data>\n([\s\S]*?)\n<\/data>/.exec(prompt)
const items = data ? JSON.parse(data[1]) : []
const out = (structured, extra = {}) => process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false,
  structured_output: structured, modelUsage: { 'stand-in-model': {} }, ...extra }))

if (mode === 'slow') {
  setTimeout(() => out({ verdicts: items.map((i) => ({ key: i.key, verdict: 'yes', reason: 'Late.' })) }), 5000)
} else if (mode === 'malformed') {
  out({ verdicts: items.map((i) => ({ key: i.key, verdict: 'probably', reason: 'Not one of the allowed verdicts.' })) })
} else if (mode === 'wrongkey') {
  out({ verdicts: items.map((i, n) => ({ key: n ? i.key : 'invented-key', verdict: 'no', reason: 'A key not asked about.' })) })
} else if (mode === 'error') {
  process.stderr.write('stand-in failure\n')
  process.exit(1)
} else {
  out({ verdicts: items.map((i) => ({ key: i.key, verdict: i.case === 'rename' ? 'no' : 'yes', reason: `Stand-in verdict on ${i.case}.` })) })
}
