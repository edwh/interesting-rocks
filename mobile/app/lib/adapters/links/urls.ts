// What the links adapters open (architecture.md 2.2, D-ARCH-08). Pure functions, so every rule is tested without a phone.

/** Only these may be opened: anything else is refused and logged. */
export function isOpenable(url: string): boolean {
  return /^(https:|mailto:|geo:)/i.test(url.trim()) && !/[\u0000-\u001f\u007f]/.test(url)
}

/** The name in a geo: link: no parentheses or control characters, at most 60 characters. */
export function cleanName(name: string): string {
  return name
    .replace(/[()\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
}

const fix = (n: number): string => String(Math.round(n * 1e6) / 1e6)

/** `geo:0,0?q=<lat>,<lon>(<name>)` for the phone: the system offers the map apps. */
export function geoDirectionsUrl(p: { lat: number; lon: number; name: string }): string {
  return `geo:0,0?q=${fix(p.lat)},${fix(p.lon)}(${encodeURIComponent(cleanName(p.name))})`
}

/** The browser build opens OpenStreetMap at the place. */
export function osmDirectionsUrl(p: { lat: number; lon: number }): string {
  return `https://www.openstreetmap.org/?mlat=${fix(p.lat)}&mlon=${fix(p.lon)}#map=17/${fix(p.lat)}/${fix(p.lon)}`
}
