export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface LogEntry {
  /** Epoch ms. */
  t: number
  level: LogLevel
  tag: string
  msg: string
  data?: Record<string, string | number | boolean>
}

/** The in-app log (architecture.md section 10). Writing never throws. */
export interface AppLog {
  debug(tag: string, msg: string, data?: LogEntry['data']): void
  info(tag: string, msg: string, data?: LogEntry['data']): void
  warn(tag: string, msg: string, data?: LogEntry['data']): void
  error(tag: string, msg: string, data?: LogEntry['data']): void
  /** Newest last. */
  entries(): readonly LogEntry[]
  /** Writes pending entries to disk now (on background). */
  flush(): Promise<void>
}
