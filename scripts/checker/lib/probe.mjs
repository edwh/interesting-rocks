// Asking a source cheaply whether anything changed before fetching it. Only where the service publishes a date:
// an ArcGIS hosted feature layer gives the time of its last edit in its description (?f=json). A probe that cannot
// answer says "unknown", and the source is fetched as usual.
export async function probe(spec, fetchJson) {
  if (!spec) return { validator: null, note: 'no probe' }
  try {
    if (spec.type === 'arcgis-layer') {
      const j = await fetchJson(`${spec.url}?f=json`)
      const t = j?.editingInfo?.dataLastEditDate ?? j?.editingInfo?.lastEditDate
      if (typeof t !== 'number') return { validator: null, note: 'the service gave no edit date' }
      return { validator: `lastEdit ${new Date(t).toISOString()}` }
    }
    return { validator: null, note: `unknown probe type ${spec.type}` }
  } catch (e) {
    return { validator: null, note: `probe failed (${String(e.message || e).slice(0, 80)})` }
  }
}
