// What the buttons of the place card do (ux.md S-08): the marks with their snackbars and Undo, Directions through the
// links port, More info, Copy and Show on map. The card's container gives it the stores and ports as plain
// functions, so each rule is tested without a screen.
import { placeShareUrl } from '@rocks/core/links'
import { formatLatLon } from '@rocks/core/places'
import type { BuzzKind, LinksPort, PlaceSnap } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import type { Marks } from './marks'

/** The place an action is about: what to save, and where "More info" goes. */
export interface ActionPlace {
  snap: PlaceSnap
  moreUrl: string | null
}

export interface ActionDeps {
  marks: Pick<Marks, 'visited' | 'wanted' | 'markVisited' | 'clearVisited' | 'setWanted' | 'clearWanted' | 'today'>
  /** A snackbar; `action` makes it a 12-second one with a button. */
  toast: (text: string, action?: { label: string; run: () => void }) => unknown
  links: Pick<LinksPort, 'openExternal' | 'directions'>
  haptics: { buzz: (kind: BuzzKind) => void }
  /** Puts text on the clipboard; false when the phone refused. */
  copy: (text: string) => Promise<boolean>
  online: () => boolean
  /** Centres the map on the place at this zoom and draws its pin as selected. */
  showOnMap: (id: string, zoom: number) => void
  closeCard: (id: string) => void
  /**
   * SEAM: sharing a place's link. The logic is here and tested; no button draws it yet, because the text catalogue
   * has no word for it and ux.md S-08 lists no share action (see the task result).
   */
  share?: { share: (o: { title?: string; text?: string; url?: string }) => Promise<'shared' | 'cancelled' | 'unsupported'> }
  /** The public site's address, for the link that is shared. */
  siteUrl?: () => string
  /**
   * Decision I-25: the account side's rule and its way to the sign-in screen. Signed out, a mark asks for sign-in first
   * and is made when the person comes back signed in.
   */
  account: { canWrite(): boolean; requireSignIn(reason: 'marks'): Promise<boolean> }
}

/** "Show on map" centres at zoom 15 (WEB-078). */
export const SHOW_ON_MAP_ZOOM = 15

const coordsOf = (s: PlaceSnap): string => {
  const c = formatLatLon(s.lat5, s.lon5)
  return `${c.lat}, ${c.lon}`
}

export class PlaceActions {
  constructor(private readonly d: ActionDeps) {}

  /**
   * `date` empty removes the visit (with Undo, which puts back the day it had); a day marks that day, which is
   * today for the one-tap button and the picked day for "Change date". True when a day was marked. With `quiet` no snackbar
   * is shown: the visit flow that opens next says it was marked (decision I-70).
   */
  async visit(p: ActionPlace, date: string, o: { quiet?: boolean } = {}): Promise<boolean> {
    const { marks } = this.d
    if (!(await this.mayWrite())) return false
    if (date === '') {
      const before = marks.visited.get(p.snap.placeId)
      if (!(await marks.clearVisited(p.snap.placeId))) return false
      this.d.toast(t('card.visit.removed'), {
        label: t('card.visit.undo'),
        run: () => {
          if (before) void marks.markVisited(before.snap, before.on)
        },
      })
      return false
    }
    if (!(await marks.markVisited(p.snap, date))) return false
    this.d.haptics.buzz('success')
    if (o.quiet !== true) this.d.toast(t('card.visit.marked'))
    return true
  }

  /** Signed in already, or signed in now through the sign-in screen (I-25). False when the person came back without. */
  private async mayWrite(): Promise<boolean> {
    const a = this.d.account
    if (a.canWrite()) return true
    return (await a.requireSignIn('marks')) && a.canWrite()
  }

  async want(p: ActionPlace, on: boolean): Promise<void> {
    if (!(await this.mayWrite())) return
    const ok = on ? await this.d.marks.setWanted(p.snap) : await this.d.marks.clearWanted(p.snap.placeId)
    if (ok) this.d.toast(on ? t('card.want.added') : t('card.want.removed'))
  }

  /** Opens the phone's maps app; with none, copies the coordinates instead and says so. */
  async directions(p: ActionPlace): Promise<void> {
    const c = formatLatLon(p.snap.lat5, p.snap.lon5)
    try {
      await this.d.links.directions({ lat: Number(c.lat), lon: Number(c.lon), name: p.snap.name })
    } catch {
      await this.d.copy(coordsOf(p.snap))
      this.d.toast(t('card.dir_none'))
    }
  }

  /** The place's own page in the phone's browser; it needs a connection. */
  async more(p: ActionPlace): Promise<void> {
    if (!p.moreUrl) return
    if (!this.d.online()) {
      this.d.toast(t('card.more_offline'))
      return
    }
    await this.d.links.openExternal(p.moreUrl).catch(() => {})
  }

  async copyCoordinates(text: string): Promise<void> {
    if (await this.d.copy(text)) this.d.toast(t('card.copied'))
  }

  /** Shares the place's link on the public site, which opens its card for people without the app. */
  async share(p: ActionPlace): Promise<'shared' | 'cancelled' | 'unsupported'> {
    if (!this.d.share || !this.d.siteUrl) return 'unsupported'
    return this.d.share.share({ title: p.snap.name, url: placeShareUrl(this.d.siteUrl(), p.snap.placeId) })
  }

  showOnMap(p: ActionPlace): void {
    this.d.closeCard(p.snap.placeId)
    this.d.showOnMap(p.snap.placeId, SHOW_ON_MAP_ZOOM)
  }
}
