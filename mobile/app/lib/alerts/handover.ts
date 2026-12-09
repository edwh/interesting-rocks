// What the page tells the plugin, and takes from it, at start-up and after changes (alerts.md 2.2 "Order at app start",
// 7.4; architecture.md 6.1 step 8). The order matters and is this file's one job:
//   1. configure      the settings and the accepted disclosure, so a notification built now follows them
//   2. setDataFiles   the places the plugin may read (it verifies the hash)
//   3. drainOutbox    the visits the person marked on notifications while the page was away, applied to the visited
//      marks and only then acknowledged, so a crash between the two replays and does nothing (every apply is by place
//      id and leaves an existing mark alone), and a crash before the apply replays and applies
//   4. setMarks       the ids the plugin must treat as visited, wanted and hidden. After step 3, so a visit that was
//      just applied is in the set the plugin is given
//   5. takeTaps       the notification taps nobody has handled (the caller opens the place and acknowledges)
//   6. getStatus
// Every step is guarded: one failing never stops the next (a plugin that cannot reach its data still lets the page
// show its status), and nothing is thrown. With a port that is not the phone's nothing is called at all.
import type {
  AlertDataFiles,
  AlertOutboxRow,
  AlertsPort,
  AlertStatus,
  AppLog,
  MarksSets,
  MarksUpdate,
  NotificationTap,
} from '@rocks/core/ports'
import { REQUIRED_DISCLOSURE_VERSION } from './setup'
import { forPlugin } from './settings'
import type { AlertsPrefs } from './settings'

export interface MarkIds {
  visited: ReadonlySet<string>
  wanted: ReadonlySet<string>
  hidden: ReadonlySet<string>
}

export interface HandoverDeps {
  alerts: AlertsPort
  log: Pick<AppLog, 'info' | 'warn'>
  /** The app's one identifying token, used by the plugin for picture requests (alerts.md 2.2 `configure`). */
  userAgent: string
  prefs(): AlertsPrefs
  units(): 'mi' | 'km'
  /** Whether "Mark visited" is allowed on an alert (decision I-25: signed in); told to the plugin with the settings. */
  canMark(): boolean
  /** The sync id of the account signed in while marking is allowed, or null; the plugin records it with each visit (I-36). */
  markAccount?(): string | null
  /** The paths of the active places, or null when none are installed (then the plugin says "data missing" itself). */
  dataFiles(): Promise<AlertDataFiles | null>
  marks(): MarkIds
  /**
   * Writes visited marks for the rows (a visit from a notification, I-09). Idempotent by place id. Returns the ids of the
   * rows that are safely written and may be acknowledged; a row left out is delivered again next time.
   */
  applyVisited(rows: readonly AlertOutboxRow[]): Promise<string[]>
}

export interface HandoverResult {
  /** False when the port is not the phone's: nothing was called. */
  ran: boolean
  configured: boolean
  dataReady: boolean
  /** Rows written to the visited marks and acknowledged. */
  applied: number
  taps: NotificationTap[]
  status: AlertStatus | null
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))
/** At most this many rows in one `drainOutbox` call, and at most this many calls in one hand-over. */
const DRAIN_LIMIT = 100
const DRAIN_ROUNDS = 50

const idsOf = (s: ReadonlySet<string>): string[] => [...s].sort()

/** Keeps what the plugin was last told about marks, so a change is sent as the difference, and a first or failed send as the whole set. */
export class MarksSync {
  private sent: { visited: Set<string>; wanted: Set<string>; hidden: Set<string> } | null = null
  constructor(
    private readonly alerts: Pick<AlertsPort, 'setMarks'>,
    private readonly log: Pick<AppLog, 'warn'>,
  ) {}

  /** Forgets what was sent: the next call sends everything (after the plugin was configured again, or a failure). */
  reset(): void {
    this.sent = null
  }

  async sync(m: MarkIds): Promise<boolean> {
    const next = { visited: new Set(m.visited), wanted: new Set(m.wanted), hidden: new Set(m.hidden) }
    let update: MarksUpdate
    if (this.sent === null) {
      update = { replace: { visited: idsOf(m.visited), wanted: idsOf(m.wanted), hidden: idsOf(m.hidden) } }
    } else {
      const add: MarksSets = {}
      const remove: MarksSets = {}
      for (const k of ['visited', 'wanted', 'hidden'] as const) {
        const a = [...next[k]].filter((id) => !this.sent![k].has(id)).sort()
        const r = [...this.sent[k]].filter((id) => !next[k].has(id)).sort()
        if (a.length > 0) add[k] = a
        if (r.length > 0) remove[k] = r
      }
      if (Object.keys(add).length === 0 && Object.keys(remove).length === 0) return true
      update = { ...(Object.keys(add).length > 0 ? { add } : {}), ...(Object.keys(remove).length > 0 ? { remove } : {}) }
    }
    try {
      await this.alerts.setMarks(update)
      this.sent = next
      return true
    } catch (e) {
      this.sent = null
      this.log.warn('alerts', 'marks could not be handed to the plugin', { error: errText(e) })
      return false
    }
  }
}

/** Only the settings (every change in the settings screen goes to the plugin at once, ux.md S-16 "Writing settings"). */
export async function configurePlugin(d: Pick<HandoverDeps, 'alerts' | 'log' | 'userAgent' | 'prefs' | 'units' | 'canMark' | 'markAccount'>): Promise<boolean> {
  if (!d.alerts.available) return false
  const p = d.prefs()
  const canMark = d.canMark()
  try {
    await d.alerts.configure({
      settings: forPlugin(p.settings, d.units()),
      disclosureVersion: Math.min(p.disclosureVersion, REQUIRED_DISCLOSURE_VERSION),
      userAgent: d.userAgent,
      canMarkVisited: canMark,
      markAccount: canMark ? (d.markAccount?.() ?? null) : null,
    })
    return true
  } catch (e) {
    d.log.warn('alerts', 'the plugin could not be configured', { error: errText(e) })
    return false
  }
}

/** Steps 1 to 6 above, in that order. */
export async function handOver(d: HandoverDeps, marks: MarksSync): Promise<HandoverResult> {
  const out: HandoverResult = { ran: false, configured: false, dataReady: false, applied: 0, taps: [], status: null }
  if (!d.alerts.available) return out
  out.ran = true

  out.configured = await configurePlugin(d)

  try {
    const files = await d.dataFiles()
    if (files !== null) {
      await d.alerts.setDataFiles(files)
      out.dataReady = true
    }
  } catch (e) {
    d.log.warn('alerts', 'the plugin could not be given the places', { error: errText(e) })
  }

  out.applied = await drainOutbox(d)

  // The plugin may have been restarted or reinstalled since: it is given everything again.
  marks.reset()
  await marks.sync(d.marks())

  try {
    out.taps = (await d.alerts.takeTaps()).taps
  } catch (e) {
    d.log.warn('alerts', 'notification taps could not be read', { error: errText(e) })
  }
  try {
    out.status = await d.alerts.getStatus()
  } catch (e) {
    d.log.warn('alerts', 'the alert status could not be read', { error: errText(e) })
  }
  return out
}

/** Drains the outbox until it is empty, applying each batch before acknowledging it. Returns the rows acknowledged. */
export async function drainOutbox(d: Pick<HandoverDeps, 'alerts' | 'log' | 'applyVisited'>): Promise<number> {
  let applied = 0
  try {
    for (let round = 0; round < DRAIN_ROUNDS; round++) {
      const { rows, remaining } = await d.alerts.drainOutbox({ limit: DRAIN_LIMIT })
      if (rows.length === 0) break
      const safe = await d.applyVisited(rows)
      if (safe.length > 0) {
        await d.alerts.ackOutbox({ ids: safe })
        applied += safe.length
      }
      // Rows that could not be applied come back next time; going round again would only meet them again.
      if (safe.length < rows.length || remaining === 0) break
    }
  } catch (e) {
    d.log.warn('alerts', 'the notification outbox could not be drained', { error: errText(e) })
  }
  return applied
}
