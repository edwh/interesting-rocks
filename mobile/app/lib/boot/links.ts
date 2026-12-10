// What happens when the system opens the app with a link, or a person taps one (architecture.md 7.4). The reading is
// core's parseLink; this decides the action and hides every failure from the person except the one they should see.
import { parseLink } from '@rocks/core/links'
import type { RuntimeConfig } from '@rocks/core/config'
import type { AppLog } from '@rocks/core/ports'
import { t } from '@rocks/core/text'

export interface LinkDeps {
  config: Pick<RuntimeConfig, 'serverUrl' | 'build' | 'websiteUrl' | 'scheme'>
  log: Pick<AppLog, 'info' | 'warn'>
  toast(text: string): void
  /** The place's position, or null when this version of the map does not have it. */
  findPlace(id: string): Promise<{ lat: number; lon: number } | null>
  /** Makes sure the route is the map, opens the card, flies to zoom 14 or more. Filters are not touched (WEB-110). */
  showPlace(id: string, at: { lat: number; lon: number }): Promise<void>
  /**
   * Milestone 3: a sign-in link (decision I-39). `show` brings the sign-in screen up. `approve` signs this phone in with
   * the link's token, and resolves true when the server answered the link (signed in, or the link was no good) and
   * false when it could not be asked (no connection), in which case the same link may be tried again. `answered` is
   * the record of links that have had their answer (lib/account/answeredLinks.ts). Left out in milestone 1.
   */
  signIn?: {
    show(): Promise<void>
    approve(token: string): Promise<boolean>
    answered?: { has(token: string): Promise<boolean>; add(token: string): Promise<void> }
  }
  /** Debug and e2e builds only (lib/debug/DebugCommands.ts). */
  debug?(command: string, params: Record<string, string>): Promise<void>
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/**
 * Whether a link that arrived is one a person opened (a place, a sign-in, anything unknown), as against a debug command
 * of a test build: only the first holds back the first-start offer of nearby alerts (I-27), or the emulator scripts,
 * which talk to the app through debug links, would never see the offer.
 */
export function isPersonLink(url: string, config: LinkDeps['config']): boolean {
  return parseLink(url, { serverUrl: config.serverUrl, build: config.build, websiteUrl: config.websiteUrl, scheme: config.scheme }).kind !== 'debug'
}

/** `openLink(url)`: never rejects. */
export function createLinkOpener(d: LinkDeps): (url: string) => Promise<void> {
  /** Sign-in links being shown or approved now: the same link arriving again meanwhile is the same tap. */
  const inHand = new Set<string>()
  return async (url: string): Promise<void> => {
    const link = parseLink(url, { serverUrl: d.config.serverUrl, build: d.config.build, websiteUrl: d.config.websiteUrl, scheme: d.config.scheme })
    try {
      switch (link.kind) {
        case 'place': {
          let at: { lat: number; lon: number } | null = null
          try {
            at = await d.findPlace(link.id)
          } catch (e) {
            d.log.warn('links', 'could not look up the place of a link', { error: errText(e) })
          }
          if (at === null) d.toast(t('link.unknown'))
          else await d.showPlace(link.id, at)
          return
        }
        case 'signin': {
          // The token is a credential: it is never logged.
          const signIn = d.signIn
          if (!signIn) {
            d.log.info('links', 'a sign-in link arrived and was ignored, accounts are not in this build')
            return
          }
          const token = link.token
          // A sign-in link is acted on once, however often the system hands it over (lib/account/answeredLinks.ts).
          if (inHand.has(token)) {
            d.log.info('links', 'a sign-in link handed over twice was acted on once')
            return
          }
          inHand.add(token)
          let shown = false
          try {
            if (signIn.answered && (await signIn.answered.has(token))) {
              d.log.info('links', 'a sign-in link already answered on this phone was ignored')
              return
            }
            await signIn.show()
            shown = true
          } finally {
            if (!shown) inHand.delete(token)
          }
          // Started, never waited for. The approval needs the account side, and when the link is what started the app,
          // start-up builds that side only after this link has been opened (stage B follows stage A, whose last step is
          // the launch link). Waiting here stopped such a start for good, on "Signing you in…" (found on the emulator
          // with the first build that claimed the link, 10 December 2026).
          void signIn
            .approve(token)
            .then(async (answered) => {
              if (answered) await signIn.answered?.add(token)
            })
            .catch((e: unknown) => d.log.warn('links', 'a sign-in link could not be approved', { error: errText(e) }))
            .finally(() => inHand.delete(token))
          return
        }
        case 'debug':
          await d.debug?.(link.command, link.params)
          return
        default:
          d.log.info('links', 'an unrecognised link was ignored')
      }
    } catch (e) {
      d.log.warn('links', 'a link could not be opened', { kind: link.kind, error: errText(e) })
    }
  }
}
