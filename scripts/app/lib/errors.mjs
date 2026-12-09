/** A rule of data.md 4.5 that stopped the build. `rule` is its id, for example "F-03". */
export class BuildFailure extends Error {
  constructor(rule, message) {
    super(`${rule}: ${message}`)
    this.name = 'BuildFailure'
    this.rule = rule
  }
}

/** The command line was wrong (exit code 2). */
export class UsageError extends Error {
  constructor(message) {
    super(message)
    this.name = 'UsageError'
  }
}

export function fail(rule, message) {
  throw new BuildFailure(rule, message)
}
