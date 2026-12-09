import type { Cancel, Clock } from '../ports/clock'
import type { FilesPort } from '../ports/device'
import type { AppLog, LogEntry, LogLevel } from '../ports/log'
import { redact, redactData } from './redact'

export const LOG_FILE_CURRENT = 'logs/app.0.jsonl'
export const LOG_FILE_PREVIOUS = 'logs/app.1.jsonl'

const RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 }
const LEVELS: readonly string[] = ['debug', 'info', 'warn', 'error']

export interface RingLogOptions {
  clock: Clock
  files: FilesPort
  /** The lowest level kept: 'debug' in debug and e2e builds, 'info' in release. */
  level: LogLevel
  /** Entries kept in memory (1000). */
  maxEntries?: number
  /** Bytes a file may hold (256 KB). */
  maxFileBytes?: number
  /** Entries older than this are dropped at start (7 days). */
  maxAgeMs?: number
  /** Flush period (logFlushMs, 2000). */
  flushMs?: number
}

/** Number of bytes of the UTF-8 encoding of text. */
export function utf8Length(text: string): number {
  let n = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4
  }
  return n
}

function parseEntry(line: string): LogEntry | null {
  try {
    const e = JSON.parse(line) as Partial<LogEntry> | null
    if (!e || typeof e !== 'object') return null
    if (typeof e.t !== 'number' || typeof e.tag !== 'string' || typeof e.msg !== 'string') return null
    if (typeof e.level !== 'string' || !LEVELS.includes(e.level)) return null
    return e as LogEntry
  } catch {
    return null
  }
}

/**
 * The developer-corner log (architecture.md section 10): a ring of the last entries in memory, appended to two
 * rotating files by flush(). Every message and data value is redacted. Writing never throws; a failed write
 * drops the batch and counts it in `dropped`.
 */
export class RingLog implements AppLog {
  /** Entries lost to a failed or oversized write. */
  dropped = 0

  private readonly clock: Clock
  private readonly files: FilesPort
  private readonly level: LogLevel
  private readonly maxEntries: number
  private readonly maxFileBytes: number
  private readonly maxAgeMs: number
  private readonly flushMs: number
  private ring: LogEntry[] = []
  private pending: LogEntry[] = []
  private chain: Promise<void> = Promise.resolve()
  private currentBytes: number | null = 0
  private timer: Cancel | null = null

  constructor(o: RingLogOptions) {
    this.clock = o.clock
    this.files = o.files
    this.level = o.level
    this.maxEntries = o.maxEntries ?? 1000
    this.maxFileBytes = o.maxFileBytes ?? 256 * 1024
    this.maxAgeMs = o.maxAgeMs ?? 7 * 24 * 3600 * 1000
    this.flushMs = o.flushMs ?? 2000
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
    return this.ring
  }

  private add(level: LogLevel, tag: string, msg: string, data?: LogEntry['data']): void {
    try {
      if (RANK[level] < RANK[this.level]) return
      const entry: LogEntry = { t: this.clock.now(), level, tag: String(tag), msg: redact(String(msg)) }
      const d = redactData(data)
      if (d !== undefined) entry.data = d
      this.ring.push(entry)
      if (this.ring.length > this.maxEntries) this.ring = this.ring.slice(-this.maxEntries)
      this.pending.push(entry)
      if (this.pending.length > this.maxEntries) {
        this.dropped += this.pending.length - this.maxEntries
        this.pending = this.pending.slice(-this.maxEntries)
      }
    } catch {
      this.dropped++
    }
  }

  /** Loads what earlier runs wrote, drops entries older than the age limit, and starts the periodic flush. */
  async start(): Promise<void> {
    try {
      const cutoff = this.clock.now() - this.maxAgeMs
      const kept: LogEntry[][] = []
      for (const path of [LOG_FILE_PREVIOUS, LOG_FILE_CURRENT]) {
        const text = await this.files.readText(path)
        const raw = (text ?? '').split('\n').filter((l) => l !== '')
        const good = raw.map(parseEntry).filter((e): e is LogEntry => e !== null && e.t >= cutoff)
        kept.push(good)
        if (good.length !== raw.length) {
          if (good.length === 0) await this.files.remove(path)
          else await this.files.writeText(path, good.map((e) => `${JSON.stringify(e)}\n`).join(''))
        }
      }
      this.currentBytes = utf8Length((kept[1] ?? []).map((e) => `${JSON.stringify(e)}\n`).join(''))
      this.ring = [...kept.flat(), ...this.ring].slice(-this.maxEntries)
    } catch {
      this.currentBytes = null
    }
    this.timer?.()
    this.timer = this.clock.every(this.flushMs, () => {
      void this.flush()
    })
  }

  /** Stops the periodic flush (pending entries stay for a last flush()). */
  stop(): void {
    this.timer?.()
    this.timer = null
  }

  /** Writes pending entries to disk. Calls queue; never rejects. */
  flush(): Promise<void> {
    this.chain = this.chain.then(() => this.writePending())
    return this.chain
  }

  /** Resolves when every flush started so far has finished. */
  idle(): Promise<void> {
    return this.chain
  }

  private async writePending(): Promise<void> {
    if (this.pending.length === 0) return
    const batch = this.pending
    this.pending = []
    try {
      let lines = batch.map((e) => `${JSON.stringify(e)}\n`)
      let bytes = lines.reduce((n, l) => n + utf8Length(l), 0)
      while (lines.length > 1 && bytes > this.maxFileBytes) {
        bytes -= utf8Length(lines[0] ?? '')
        lines = lines.slice(1)
        this.dropped++
      }
      const text = lines.join('')
      if (this.currentBytes === null) {
        this.currentBytes = utf8Length((await this.files.readText(LOG_FILE_CURRENT)) ?? '')
      }
      if (this.currentBytes + bytes > this.maxFileBytes) {
        const old = await this.files.readText(LOG_FILE_CURRENT)
        await this.files.writeText(LOG_FILE_PREVIOUS, old ?? '')
        await this.files.writeText(LOG_FILE_CURRENT, text)
        this.currentBytes = bytes
      } else {
        await this.files.writeText(LOG_FILE_CURRENT, text, { append: true })
        this.currentBytes += bytes
      }
    } catch {
      this.dropped += batch.length
      this.currentBytes = null
    }
  }
}
