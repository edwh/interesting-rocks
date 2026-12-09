import type { AppLog, LogEntry, LogLevel } from '@rocks/core/ports'

/** Keeps every entry in memory, with a time of 0 unless told; nothing is written anywhere. */
export class FakeLog implements AppLog {
  private list: LogEntry[] = []
  nowMs = 0
  flushes = 0

  private add(level: LogLevel, tag: string, msg: string, data?: LogEntry['data']): void {
    const e: LogEntry = { t: this.nowMs, level, tag, msg }
    if (data !== undefined) e.data = data
    this.list.push(e)
  }
  debug(tag: string, msg: string, data?: LogEntry['data']): void {
    this.add('debug', tag, msg, data)
  }
  info(tag: string, msg: string, data?: LogEntry['data']): void {
    this.add('info', tag, msg, data)
  }
  warn(tag: string, msg: string, data?: LogEntry['data']): void {
    this.add('warn', tag, msg, data)
  }
  error(tag: string, msg: string, data?: LogEntry['data']): void {
    this.add('error', tag, msg, data)
  }
  entries(): readonly LogEntry[] {
    return this.list
  }
  async flush(): Promise<void> {
    this.flushes++
  }

  /** Test helper: the entries whose message contains the text. */
  find(text: string): LogEntry[] {
    return this.list.filter((e) => e.msg.includes(text))
  }
}
