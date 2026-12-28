// The words of a shared visit (ux.md S-29; Edward, 28 December 2026: "share the visit with detailed text and social preview,
// eg on Facebook milestones group, credit the website as a recruitment method"): what was visited and when, where it is, what
// is known of it, the person's own comment on it, whose records say so, and last where it was found. The person can change
// every word before it goes. The address of the visit's page (visitLink.ts), or else of the place's, is put after them.
import { fmtDate } from '@rocks/core/format'
import { gridRef } from '@rocks/core/geo'
import { placePageUrl } from '@rocks/core/links'
import { SOCIETY } from '@rocks/core/places'
import { t } from '@rocks/core/text'
import type { CardModel, FactView } from './card-model'

/** What is known of a place can run to several thousand characters (a church): enough to interest, not all of it. */
export const SHARE_ABOUT_MAX = 500

export interface ShareVisitInput {
  model: Pick<CardModel, 'id' | 'name' | 'placeLine' | 'about' | 'facts' | 'society' | 'visited'>
  at: { lat5: number; lon5: number; approx: boolean } | null
  /** The phone's own day, YYYY-MM-DD. */
  today: string
  /** The person's own newest comment on the place, or null. */
  comment: string | null
  websiteUrl: string
}

export interface VisitShare {
  /** The subject line where one is used (an email). */
  title: string
  /** The words of the post; `withLink` puts the address after them. */
  text: string
  /** The website's page of the place, shared when the visit has no page of its own. */
  placeUrl: string
}

/** The whole post: the words, then the address, on the same line after a colon and on a line of its own otherwise. */
export function withLink(text: string, url: string): string {
  const words = text.trim()
  return words === '' ? url : `${words}${words.endsWith(':') ? ' ' : '\n\n'}${url}`
}

/** At most `max` characters, ended at a sentence where there is one in the second half, else at a word with an ellipsis. */
export function cutText(s: string, max: number): string {
  const text = s.trim()
  if (text.length <= max) return text
  const head = text.slice(0, max)
  const stop = Math.max(...['. ', '! ', '? '].map((m) => head.lastIndexOf(m)))
  if (stop >= max / 2) return head.slice(0, stop + 1)
  return `${head.slice(0, Math.max(1, head.lastIndexOf(' '))).replace(/[\s,;:.]+$/, '')}…`
}

const factText = (facts: readonly FactView[], key: FactView['key']): string => {
  const v = facts.find((f) => f.key === key)?.value
  return v?.type === 'text' ? v.text : ''
}

/** Where it is: the place and the grid reference, whichever are known. An approximate position gives no reference. */
function whereLine(i: ShareVisitInput): string {
  const grid = i.at === null || i.at.approx ? null : gridRef(i.at.lat5 / 1e5, i.at.lon5 / 1e5)
  const place = i.model.placeLine ?? ''
  if (grid === null) return place
  return place === '' ? t('share.grid', { grid }) : t('share.where', { place, grid })
}

export function visitShare(i: ShareVisitInput): VisitShare {
  const { model } = i
  const on = model.visited?.on ?? i.today
  const head = on === i.today ? t('share.today', { name: model.name }) : t('share.on', { date: fmtDate(on, 'long'), name: model.name })
  const maker = [factText(model.facts, 'artist') || factText(model.facts, 'author'), factText(model.facts, 'date')].filter((x) => x !== '').join(', ')
  const parts = [
    [head, whereLine(i), maker].filter((x) => x !== '').join('\n'),
    cutText(model.about ?? '', SHARE_ABOUT_MAX),
    (i.comment ?? '').trim(),
    model.society === null ? '' : t('share.society', { society: SOCIETY.name, id: model.society.record }),
    t('share.found'),
  ]
  return { title: head, text: parts.filter((x) => x !== '').join('\n\n'), placeUrl: placePageUrl(i.websiteUrl, model.id) }
}
