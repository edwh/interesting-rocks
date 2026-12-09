// Notification taps (alerts.md D-ALERT-16). A tap is durable on the native side: the page pulls the ones nobody has
// consumed at start-up (`takeTaps`, a cold start) and hears `notificationTapped` while it is alive (a warm start); both
// can name the same tap, so each tap id is acted on once. After the action the tap is acknowledged by its id, so a launch
// from Recents never replays it.
import type { AppLog, NotificationTap } from '@rocks/core/ports'

export interface TapDeps {
  alerts: { ackTap(o: { tapId: string }): Promise<void> }
  log: Pick<AppLog, 'info' | 'warn'>
  /** One place's card on the map (the app's own link path, so an unknown place says so and nothing else happens). */
  openPlace(id: string): Promise<void>
  /** Which of several places: the chooser sheet. */
  openPlaces(ids: string[]): Promise<void> | void
  /** The "Which way?" view of one place (Directions when no maps app answered). */
  openWay(id: string): Promise<void> | void
  /** The Nearby alerts screen: a problem notice or the running notice was tapped. */
  openAlerts(): Promise<void> | void
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export class TapHandler {
  private readonly consumed = new Set<string>()
  /** Taps are handled one after another: two cards must not open over each other. */
  private tail: Promise<void> = Promise.resolve()

  constructor(private readonly d: TapDeps) {}

  /** The taps taken at start-up, in the order the plugin gave them. */
  handleAll(taps: readonly NotificationTap[]): Promise<void> {
    for (const t of taps) void this.handle(t)
    return this.tail
  }

  /** One tap, from either route. Resolves when it has been acted on and acknowledged; a tap seen before does nothing. */
  handle(tap: NotificationTap): Promise<void> {
    if (this.consumed.has(tap.tapId)) return this.tail
    this.consumed.add(tap.tapId)
    this.tail = this.tail.then(() => this.act(tap))
    return this.tail
  }

  private async act(tap: NotificationTap): Promise<void> {
    try {
      const ids = tap.placeIds
      if (tap.kind === 'place' || tap.kind === 'places') {
        if (ids.length === 0) this.d.log.info('alerts', 'a notification tap named no place')
        else if (tap.navigate && ids[0] !== undefined) await this.d.openWay(ids[0])
        else if (ids.length === 1 && ids[0] !== undefined) await this.d.openPlace(ids[0])
        else await this.d.openPlaces([...ids])
      } else {
        await this.d.openAlerts()
      }
    } catch (e) {
      this.d.log.warn('alerts', 'a notification tap could not be acted on', { kind: tap.kind, error: errText(e) })
    }
    // Acknowledged even when the action failed: a place that is gone will not be there next time either.
    try {
      await this.d.alerts.ackTap({ tapId: tap.tapId })
    } catch (e) {
      this.d.log.warn('alerts', 'a notification tap could not be acknowledged', { error: errText(e) })
    }
  }
}
