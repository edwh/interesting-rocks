// Position only while the app is on screen (alerts.md section 4, the battery plan). The web side's watches (the map's
// own watch, Which way?, the compass, alerts while the app is open) stop when the app goes to the background and start
// again, if they were running, when it comes back. The alerts plugin's own requests are the only position use in the
// background: with exploring on, its service keeps the app's process alive, so a watch left running here kept the
// phone's GPS on all day. One-off reads, the permission and the request pass straight through.
import type { AppLifePort, Cancel, HeadingPort, PositionPort } from '@rocks/core/ports'

interface Entry {
  start: () => Cancel
  running: Cancel | null
}

class Gate {
  private onScreen = true
  private entries = new Set<Entry>()

  constructor(appLife: Pick<AppLifePort, 'onForeground' | 'onBackground'>) {
    appLife.onBackground(() => this.pause())
    appLife.onForeground(() => this.resume())
  }

  /** Runs `start` now if the app is on screen, else at the next return; the cancel is safe to call twice. */
  add(start: () => Cancel): Cancel {
    const e: Entry = { start, running: null }
    this.entries.add(e)
    if (this.onScreen) e.running = start()
    return () => {
      if (!this.entries.delete(e)) return
      const r = e.running
      e.running = null
      r?.()
    }
  }

  private pause(): void {
    this.onScreen = false
    for (const e of this.entries) {
      const r = e.running
      e.running = null
      r?.()
    }
  }

  private resume(): void {
    this.onScreen = true
    for (const e of [...this.entries]) {
      if (e.running === null && this.entries.has(e)) e.running = e.start()
    }
  }
}

/** Wraps the position and heading ports so that their watches run only while the app is on screen. */
export function onScreenOnly(
  ports: { position: PositionPort; heading: HeadingPort },
  appLife: Pick<AppLifePort, 'onForeground' | 'onBackground'>,
): { position: PositionPort; heading: HeadingPort } {
  const gate = new Gate(appLife)
  const { position, heading } = ports
  return {
    position: {
      get asksPlainly() {
        return position.asksPlainly
      },
      permission: () => position.permission(),
      request: () => position.request(),
      current: (o) => position.current(o),
      watch: (o, onFix, onError) => gate.add(() => position.watch(o, onFix, onError)),
    },
    heading: {
      available: () => heading.available(),
      watch: (on) => gate.add(() => heading.watch(on)),
    },
  }
}
