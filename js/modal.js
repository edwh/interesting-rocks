// The place card: photos with credits, facts, and actions (visited, directions, more info).
import { visited, wanted, edits } from './store.js';

const $ = id => document.getElementById(id);
const modal = $('modal');
let current = null;
let photoIndex = 0;
let ctx = null;

// Whether the public can visit, not opening hours (which would go out of date). Private places are not shown.
export const ACCESS = { open: 'Free public access', limited: 'Paid entry or booking', gone: 'Lost or unconfirmed' };

// "Last seen": the latest evidence the place still exists, newest first: your own visit, a dated photo,
// or an OpenStreetMap survey date. Old evidence is flagged, and no evidence is said plainly.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function fmtPartial(d) {
  const [y, m, day] = d.split('-');
  return [day ? +day : '', m ? MONTHS[+m - 1] : '', y].filter(Boolean).join(' ');
}
function lastSeen(s, meta) {
  const dt = document.createElement('dt'); dt.textContent = 'Last seen';
  const dd = document.createElement('dd');
  const mine = visited.date(s.id);
  const link = (text, href) => {
    if (!/^https:\/\//i.test(href || '')) return document.createTextNode(text); // a javascript: page from the data must not be a link
    const a = document.createElement('a'); a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = text; return a;
  };
  let when = s.seen;
  if (mine && (!when || mine.slice(0, 10) >= when)) {
    when = mine.slice(0, 10);
    dd.append(`${fmtPartial(when)}, by you`);
  } else if (when && s.seenBy === 'photo') {
    const p = (s.photos || []).find(x => x.date === when);
    const who = (p?.artist || 'unknown').replace(/^(photo(graph)?\s+by|photo:)\s*/i, '');
    dd.append(`${fmtPartial(when)}, in a photo by ${who} `);
    if (p) dd.append('(', link('see photo', p.page), ')');
  } else if (when && /^osm /.test(s.seenBy || '')) {
    const [, type, id] = s.seenBy.split(' ');
    dd.append(`${fmtPartial(when)}, `, link('checked on the ground by an OpenStreetMap mapper', `https://www.openstreetmap.org/${type}/${id}`));
  } else {
    dd.className = 'muted';
    dd.textContent = 'No dated evidence yet';
  }
  if (when && +when.slice(0, 4) < new Date().getFullYear() - 10) {
    const w = document.createElement('span'); w.className = 'stale'; w.textContent = ' · may have changed since';
    dd.append(w);
  }
  meta.append(dt, dd);
}

export function fmtDate(iso) {
  const d = new Date(iso + 'T12:00:00');
  return isNaN(d) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// Compact layers leave out links that follow from the record id, e.g. a listed building's entry number.
function urlFor(layer, s) {
  for (const [prefix, base] of Object.entries(layer.urls || {})) if (s.id.startsWith(prefix)) return base + s.id.slice(prefix.length);
  return '';
}

// Link a photo's licence name to the licence itself.
function licenceUrl(l) {
  const cc = /^CC BY(-SA)? (\d\.\d)(?: ([a-z]{2}))?$/i.exec(l || '');
  if (cc) return `https://creativecommons.org/licenses/by${cc[1] ? '-sa' : ''}/${cc[2]}/${cc[3] ? cc[3].toLowerCase() + '/' : ''}`;
  if (/^CC0/i.test(l)) return 'https://creativecommons.org/publicdomain/zero/1.0/';
  if (/^(Public domain|PD)/i.test(l)) return 'https://creativecommons.org/publicdomain/mark/1.0/';
  return '';
}

// Where a place's facts came from, as links to the source records.
const SOURCES = [
  [/wikidata (Q\d+)/g, m => [`Wikidata ${m[1]}`, `https://www.wikidata.org/wiki/${m[1]}`]],
  [/osm (node|way|relation) (\d+)/g, m => ['OpenStreetMap', `https://www.openstreetmap.org/${m[1]}/${m[2]}`]],
  [/commons (File:[^+;]+?\.(?:jpe?g|png|tiff?|gif))/gi, m => ['Wikimedia Commons', `https://commons.wikimedia.org/wiki/${encodeURIComponent(m[1].trim().replace(/ /g, '_'))}`]],
  [/geograph (\d+)/g, m => ['Geograph', `https://www.geograph.org.uk/photo/${m[1]}`]],
  [/openplaques (\d+)/g, m => ['Open Plaques', `https://openplaques.org/plaques/${m[1]}`]],
  [/nhle (\d+)/g, m => [`Historic England list entry ${m[1]}`, `https://historicengland.org.uk/listing/the-list/list-entry/${m[1]}`]],
  [/hes (LB\d+)/g, m => [`Historic Environment Scotland ${m[1]}`, `https://portal.historicenvironment.scot/designation/${m[1]}`]],
  [/cadw (\d+)/g, m => [`Cadw record ${m[1]}`, `https://cadwpublic-api.azurewebsites.net/reports/listedbuilding/FullReport?lang=en&id=${m[1]}`]],
  [/gcr ([\d/]+|scotland|wales)/g, m => [/\d/.test(m[1]) ? `Geological Conservation Review site ${m[1].replace(/\//g, ', ')}` : 'Geological Conservation Review', '']],
  [/lpo ([^;]+)/g, m => [`Limestone Pavement Order ${m[1].trim()}`, '']],
];
function sourceRefs(s) {
  // Compact layers drop src because the id carries it.
  let src = s.src || '';
  if (!src) {
    let m;
    if ((m = /^nhle-(\d+)$/.exec(s.id))) src = `nhle ${m[1]}`;
    else if ((m = /^hes-lb(\d+)$/.exec(s.id))) src = `hes LB${m[1]}`;
    else if ((m = /^cadw-(\d+)$/.exec(s.id))) src = `cadw ${m[1]}`;
    else if ((m = /^op-(\d+)$/.exec(s.id))) src = `openplaques ${m[1]}`;
    else if ((m = /^osm-([nwr])(\d+)$/.exec(s.id))) src = `osm ${{ n: 'node', w: 'way', r: 'relation' }[m[1]]} ${m[2]}`;
    else if ((m = /^wd-(q\d+)$/.exec(s.id))) src = `wikidata ${m[1].toUpperCase()}`;
  }
  if (s.wikidata && !src.includes(s.wikidata)) src += `; wikidata ${s.wikidata}`;
  const refs = new Map();
  for (const [re, make] of SOURCES) {
    for (const m of src.matchAll(re)) {
      const [label, href] = make(m);
      const r = refs.get(label);
      if (r) r.n++; else refs.set(label, { label, href, n: 1 });
    }
  }
  if (!refs.size && src) refs.set(src, { label: /^hand$/.test(src) ? 'Placed by hand' : src.replace(/ \(official list\)$/, ''), href: '', n: 1 });
  return [...refs.values()];
}

function showPhoto() {
  const p = current.photos[photoIndex];
  const has = !!p;
  $('m-photo').hidden = !has;
  $('m-credit').hidden = !has;
  modal.classList.toggle('nophoto', !has);
  if (!has) return;
  const img = $('m-img');
  img.src = p.src;
  img.alt = `${current.name}: photo by ${p.artist}`;
  const many = current.photos.length > 1;
  $('m-prev').hidden = $('m-next').hidden = $('m-count').hidden = !many;
  $('m-count').textContent = `${photoIndex + 1} / ${current.photos.length}`;
  const c = $('m-credit');
  const link = (text, href) => {
    if (!/^https:\/\//i.test(href || '')) return document.createTextNode(text); // a javascript: page from the data must not be a link
    const a = document.createElement('a');
    a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = text;
    return a;
  };
  let geo = false;
  try { geo = new URL(p.page).hostname.endsWith('geograph.org.uk'); } catch { /* not a URL */ }
  c.replaceChildren('Photo: ', link(p.artist, p.page), ', ', link(p.license, licenceUrl(p.license)),
    ', via ', link(geo ? 'Geograph' : 'Wikimedia Commons', p.page));
}

function renderVisitButton() {
  const b = $('m-visit');
  const d = visited.date(current.id);
  b.classList.toggle('done', !!d);
  b.textContent = d ? `✓ Visited ${fmtDate(d)} · Undo` : 'Mark as visited';
  const w = $('m-want');
  w.setAttribute('aria-pressed', String(wanted.has(current.id)));
  w.textContent = wanted.has(current.id) ? '★ On your list' : '☆ Want to visit';
}

export function openPlace(s) {
  current = s;
  photoIndex = 0;
  s.photos = s.photos || [];
  const layer = ctx.layer(s);
  const sameAsLayer = g => [layer.name, layer.name.replace(/s$/, '')].some(n => n.toLowerCase() === g.toLowerCase());
  const eyebrow = [layer.name, s.group && !sameAsLayer(s.group) && s.group !== s.artist ? s.group : ''].filter(Boolean).join(' · ');
  $('m-group').textContent = eyebrow;
  $('m-group').style.setProperty('--c', layer.color);
  $('m-name').textContent = s.name;
  $('m-place').textContent = s.place || '';
  $('m-about').textContent = s.about || '';
  $('m-about').hidden = !s.about;
  $('m-note').textContent = s.note || '';
  $('m-note').hidden = !s.note;
  const meta = $('m-meta');
  meta.textContent = '';
  const row = (k, v, mono) => {
    if (!v) return;
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v; if (mono) dd.className = 'mono';
    meta.append(dt, dd);
  };
  row('Artist', s.artist);
  row('Writer', s.author);
  row('Type', (s.kind || layer.kinds?.[s.grade] || '') + (s.count > 1 ? ` (${s.count})` : ''));
  row('Date', s.year);
  row('Access', ACCESS[s.access]);
  lastSeen(s, meta);
  row('Grid ref', s.grid, true);
  row('Lat, long', s.ll.join(', ') + (s.approx ? ' (approx.)' : ''), true);
  const refs = sourceRefs(s);
  if (refs.length) {
    const dt = document.createElement('dt'); dt.textContent = 'Source';
    const dd = document.createElement('dd');
    refs.forEach((r, i) => {
      if (i) dd.append(', ');
      const text = r.n > 1 ? `${r.label} (${r.n})` : r.label;
      if (r.href) {
        const a = document.createElement('a');
        a.href = r.href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = text;
        dd.append(a);
      } else dd.append(text);
    });
    meta.append(dt, dd);
  }
  $('m-data').textContent = layer.attribution ? `Data: ${layer.attribution}` : '';
  $('m-data').hidden = !layer.attribution;
  const [lat, lon] = s.ll;
  $('m-dir').href = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
  const url = s.url || urlFor(layer, s);
  $('m-more').hidden = !url;
  if (url) $('m-more').href = url;
  renderVisitButton();
  renderMine();
  showPhoto();
  if (!modal.open) { modal.showModal(); modal.focus(); }
  modal.scrollTop = 0;
  if (location.hash !== '#' + s.id) history.replaceState(null, '', '#' + s.id);
}

// The viewer's own corrections to this place: moved pin, gone, notes. They show at once on this device.
const metresBetween = (a, b) => Math.round(L.latLng(a).distanceTo(L.latLng(b)));
function renderMine() {
  const s = current, e = edits.get(s.id);
  const gone = !!e?.gone;
  $('m-gone').textContent = gone ? 'Not gone after all' : 'Mark as gone';
  $('m-gone').setAttribute('aria-pressed', String(gone));
  const bits = [];
  const ch = $('m-changes');
  ch.replaceChildren();
  const undo = (text, fn) => { const b = document.createElement('button'); b.className = 'linkbtn'; b.textContent = text; b.onclick = fn; return b; };
  if (e?.ll) bits.push([`You moved this pin ${metresBetween(e.from, e.ll)} m on ${fmtDate(e.moved)}. `, undo('Put it back', () => change({ ll: null }))]);
  if (gone) bits.push([`You marked this as gone on ${fmtDate(e.gone)}. `]);
  for (const b of bits) { const span = document.createElement('span'); span.append(...b); ch.append(span); }
  ch.hidden = !bits.length;
  const list = $('m-notelist');
  list.replaceChildren(...(e?.notes || []).map((n, i) => {
    const li = document.createElement('li');
    const d = document.createElement('span'); d.className = 'nd'; d.textContent = fmtDate(n.d);
    const t = document.createElement('span'); t.textContent = n.text;
    li.append(d, t, undo('Delete', () => change({ dropNote: i })));
    return li;
  }));
}
function change(c) {
  edits.update(current, c);
  ctx.onEditChange(current);
  // Redraw the card (access, position) where the viewer is looking.
  const y = modal.scrollTop, photo = photoIndex;
  openPlace(current);
  photoIndex = photo;
  showPhoto();
  modal.scrollTop = y;
}

export function initModal(context) {
  ctx = context;
  $('m-visit').onclick = () => { visited.toggle(current.id); renderVisitButton(); ctx.onVisitedChange(); };
  $('m-want').onclick = () => { wanted.toggle(current); renderVisitButton(); ctx.onVisitedChange(); };
  $('m-zoom').onclick = () => { modal.close(); ctx.zoomTo(current); };
  $('m-move').onclick = () => { modal.close(); ctx.startMove(current); };
  $('m-gone').onclick = () => change({ gone: !edits.get(current.id)?.gone });
  $('m-noteform').addEventListener('submit', ev => {
    ev.preventDefault();
    const text = $('m-newnote').value.trim();
    if (!text) return;
    $('m-newnote').value = '';
    change({ note: text });
  });
  $('m-close').onclick = () => modal.close();
  $('m-prev').onclick = () => { photoIndex = (photoIndex - 1 + current.photos.length) % current.photos.length; showPhoto(); };
  $('m-next').onclick = () => { photoIndex = (photoIndex + 1) % current.photos.length; showPhoto(); };
  modal.addEventListener('click', e => { if (e.target === modal) modal.close(); });
  modal.addEventListener('close', () => history.replaceState(null, '', location.pathname + location.search));
  modal.addEventListener('keydown', e => {
    if (!current || current.photos.length < 2) return;
    if (e.key === 'ArrowLeft') $('m-prev').click();
    if (e.key === 'ArrowRight') $('m-next').click();
  });
}
