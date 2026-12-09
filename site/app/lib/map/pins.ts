// What a pin and a cluster look like on the map (the look of style.css .pin and .cluster).
import { glyphSvg } from '~/lib/glyphs'
import type { Layer } from '~/lib/layers'
import type { Place } from './types'

export function pinHtml(p: Place, layer: Layer): string {
  const cls = ['pin', p.access, (p.count ?? 1) > 1 ? 'multi' : ''].filter(Boolean).join(' ')
  return `<span class="${cls}" style="--c:${layer.color};--k:${layer.ink}">${glyphSvg(layer.icon, 11)}</span>`
}
export const pinSize = (p: Place) => ((p.count ?? 1) > 1 ? 24 : 20)

export function clusterSize(n: number): number {
  return n < 10 ? 30 : n < 100 ? 36 : n < 1000 ? 42 : 48
}
export function clusterHtml(n: number): string {
  const size = clusterSize(n)
  return `<span class="cluster" style="width:${size}px;height:${size}px">${n.toLocaleString('en-GB')}</span>`
}
