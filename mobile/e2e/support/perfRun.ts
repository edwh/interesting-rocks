// Whether this run is the perf project (testing.md section 8): it builds and serves the site that bundles the full data,
// so it only runs when asked for, with `--project=perf` or IR_PERF=1. The global set-up and the perf test read it here.
export function isPerfRun(argv: readonly string[] = process.argv, env: NodeJS.ProcessEnv = process.env): boolean {
  return env.IR_PERF === '1' || argv.some((a) => /^(--project=)?perf$/.test(a))
}
