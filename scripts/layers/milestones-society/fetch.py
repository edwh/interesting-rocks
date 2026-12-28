#!/usr/bin/env python3
"""The Milestone Society's databases, from the spreadsheets on its website.
Usage: fetch.py WORK_LAYERS_DIR [RAW_DIR]

Writes four work files into WORK_LAYERS_DIR, one per layer that uses them:
  milestones-society.json   milestones (the regional files and Ireland), fingerposts and village signs, canal mileposts,
                            AA signs and modern waymarkers: the milestones layer
  society-boundary.json     boundary and bridge markers: the boundary stones layer
  society-crosses.json      wayside crosses: the wayside crosses layer
  society-tollhouses.json   toll houses: the toll houses layer

Permission: the Society's committee allowed this on 18 Dec 2026 (Hilary Jones, vice-chair), on four conditions:
credit the Society's copyright, link to its website, non-profit use only, and show the revision date of the data used.
The data is the Society's copyright, not an open licence: it must never be committed to a public repository.

Source: https://www.milestonesociety.co.uk/spreadsheets/ lists the .ods files. The page is read each time, so a new year's
files are found without a code change; a file whose name matches none of the patterns below stops the run, so a new
kind of record is looked at before it is shown. A file is downloaded again only when the server says it changed
(If-Modified-Since). Its Last-Modified date is the revision date we show.

Photos: the files link each record to photos, mostly on Geograph. We do not copy or embed any of them. A record's
first Geograph photo page becomes its link ("url"), which opens in the browser. The Society's notice asks reusers
to follow each photo source's own terms; a link is not a copy, and Geograph's no-scraping terms are not touched
because nothing here contacts Geograph.

Each record: id and src "mss <National ID>" for milestones (their ids since the first import) and
"mss <dataset>/<National ID>" for the rest, name, ll, kind, place, about, grade (listed grade), access ("gone" for
records the Society marks lost, removed, stolen or demolished, so they still win the match against OpenStreetMap and
Historic England in the milestones layer), url, note, tier, fetched (today) and revised (the spreadsheet's date)."""
import sys, os, re, json, time, zipfile, datetime, email.utils, urllib.request, urllib.error
import xml.etree.ElementTree as ET

PAGE = 'https://www.milestonesociety.co.uk/spreadsheets/'
UA = 'map-data-fetch/1.0'
HERE = os.path.dirname(os.path.abspath(__file__))
OUTDIR = RAW = None  # set by main() from the command line
TODAY = datetime.date.today().isoformat()

# Each file on the page: (file name pattern, dataset code for the id, work file, default kind, kinds by the Type column).
# The code is '' for the milestones, so their ids stay as they were first published.
DATASETS = [
    (r'^MSS_Kml_Milestones_\w+?_\d{4}\.ods$', '', 'milestones-society', 'Milestone',
     {'milestone': 'Milestone', 'guide stone': 'Guide stone', 'mile plate': 'Mile plate', 'roman milestone': 'Roman milestone'}),
    (r'^Milestones_Ireland_\w+\.ods$', 'ie', 'milestones-society', 'Milestone', {}),
    (r'^MSS_Kml_Fingerposts_\d{4}\.ods$', 'fp', 'milestones-society', 'Fingerpost', {'finger post': 'Fingerpost', 'village sign': 'Village sign'}),
    (r'^MSS_Kml_Canals_\d{4}\.ods$', 'cn', 'milestones-society', 'Canal milepost', {}),
    (r'^MSS_Kml_AASigns_\d{4}\.ods$', 'aa', 'milestones-society', 'AA sign', {}),
    (r'^MSS_Kml_Modern_Waymarkers_\d{4}\.ods$', 'mw', 'milestones-society', 'Modern waymarker', {}),
    (r'^MSS_Kml_Boundary_Markers_\d{4}\.ods$', 'bm', 'society-boundary', 'Boundary marker',
     {'boundary marker': 'Boundary marker', 'bridge marker': 'Bridge marker', 'other stone': 'Marker stone', 'cross': 'Boundary cross'}),
    (r'^MSS_Kml_Crosses_\d{4}\.ods$', 'cr', 'society-crosses', 'Wayside cross', {}),
    (r'^MSS_Kml_Tollhouses_\d{4}\.ods$', 'th', 'society-tollhouses', 'Toll house',
     {'ruin of former tollhouse': 'Ruined toll house', 'remnants': 'Remains of a toll house'}),
]
# The fewest records each work file may have before the run counts as failed (about 70 percent of December 2026's).
MINIMUM = {'milestones-society': 18000, 'society-boundary': 7000, 'society-crosses': 1300, 'society-tollhouses': 1400}

# Statuses (and toll-house types) that mean the thing cannot be seen where the record puts it.
GONE = {'lost', 'removed', 'probably lost', 'stolen', 'lost since last survey', 'out of place- not in public view',
        'demolished', 'part demolished'}
# Records the Society itself leaves out.
SKIP = {'excluded'}
# The column names differ between the files.
COLUMNS = {
    'id': ['National ID', 'National ID No', 'National_ID', 'County ID Number'],
    'status': ['Status', 'located or lost', 'Feature Status'],
    'grade': ['Listed Grade'],
    'last': ['Last Record', 'LastRecord', 'Last record'],
    'road': ['Road Number', 'Road_No'],
    'lat': ['Latitude', 'Lat'], 'lon': ['Longitude', 'Long'],
    'county': ['Old County', 'OldCounty', 'Old_County', 'Current Local Authority'],
    'parish': ['Parish', 'Civil Parish'],
    'location': ['General Location'], 'position': ['Position'],
    'type': ['Type'],
    'canal': ['Name of Canal/Navigation'],
    'photo1': ['Geograph Photograph Link', 'Geograph Photograph', 'Geograph Image Link', 'Geograph URL', 'Geograph Link'],
    'photo2': ['1st Additional Photograph', 'First External Photograph', 'Context Geograph'],
    'photo3': ['2nd Additional Photograph', 'Second External Photograph', 'Previous Geograph'],
}
NEEDED = ('id', 'lat', 'lon')


def get(url, headers=None):
    req = urllib.request.Request(url, headers={'User-Agent': UA, **(headers or {})})
    for attempt in range(4):
        try:
            return urllib.request.urlopen(req, timeout=120)
        except urllib.error.HTTPError as e:
            if e.code == 304: return None
            if e.code < 500: raise SystemExit(f'fetch failed {url}: HTTP {e.code} (the site may be challenging programs; see the README)')
            err = e
        except Exception as e:  # network trouble: wait and try again
            err = e
        print('retry', url, str(err)[:80], file=sys.stderr); time.sleep(10 * (attempt + 1))
    raise SystemExit(f'fetch failed {url}: {err}')


def download(url):
    """The file in RAW, fetched again only when the server has a newer one. Returns (path, revision date)."""
    path = os.path.join(RAW, os.path.basename(url))
    meta_path = path + '.json'
    meta = json.load(open(meta_path)) if os.path.exists(path) and os.path.exists(meta_path) else {}
    r = get(url, {'If-Modified-Since': meta['last_modified']} if meta.get('last_modified') else {})
    if r is not None:
        body = r.read()
        # The site's bot check answers with a web page instead of the file.
        if not body.startswith(b'PK'): raise SystemExit(f'fetch failed {url}: not a spreadsheet (a bot check?)')
        with open(path + '.tmp', 'wb') as f: f.write(body)
        os.replace(path + '.tmp', path)
        meta = {'url': url, 'last_modified': r.headers.get('Last-Modified') or '', 'downloaded': TODAY}
        json.dump(meta, open(meta_path, 'w'), indent=1)
        time.sleep(2)
    lm = meta.get('last_modified')
    revised = email.utils.parsedate_to_datetime(lm).date().isoformat() if lm else meta.get('downloaded', TODAY)
    return path, revised


NS = {'table': 'urn:oasis:names:tc:opendocument:xmlns:table:1.0', 'text': 'urn:oasis:names:tc:opendocument:xmlns:text:1.0'}
T = '{%s}' % NS['table']
P = '{%s}p' % NS['text']


def sheet_rows(path):
    """The rows of the first sheet of an .ods file, as lists of strings (the format is zipped XML)."""
    root = ET.fromstring(zipfile.ZipFile(path).read('content.xml'))
    table = next(root.iter(T + 'table'))
    for tr in table.iter(T + 'table-row'):
        cells = []
        for tc in tr:
            if tc.tag not in (T + 'table-cell', T + 'covered-table-cell'): continue
            n = min(int(tc.get(T + 'number-columns-repeated', '1')), 64)
            cells += ['\n'.join(''.join(p.itertext()) for p in tc.iter(P)).strip()] * n
        while cells and not cells[-1]: cells.pop()
        if cells: yield cells


def geograph_page(*links):
    for u in links:
        m = re.match(r'^https?://(?:www\.)?geograph\.org\.uk/photo/(\d+)\b', u or '')
        if m: return f'https://www.geograph.org.uk/photo/{m.group(1)}'
    return None


def tidy(s):
    s = re.sub(r'\s+', ' ', s or '').strip(' ,;')
    return '' if s in ('0', 'nk', 'n/a') else s


def proper(s):
    """A name written in capitals ("BOLTON BY BOWLAND") in ordinary case ("Bolton by Bowland")."""
    if not s or s != s.upper() or len(s) <= 4: return s
    small = {'by', 'on', 'in', 'upon', 'the', 'and', 'of', 'with', 'le', 'under', 'next', 'cum', 'en', 'de'}
    words = re.split(r'(\s+|-)', s.lower())
    return ''.join(w if (i and w in small) else w[:1].upper() + w[1:] for i, w in enumerate(words))


def cap(s):
    return s[0].upper() + s[1:] if s else s


def listed_grade(*texts):
    for t in texts:
        t = tidy(t)
        m = re.search(r'\bGrade (I{1,3}\*?)(?![\w*])', t) or re.match(r'^(I{1,3}\*?)$', t)
        if m and m.group(1) in ('I', 'II', 'II*'): return m.group(1)
    return None


def record(d, code, default_kind, kinds, revised):
    nid = tidy(d['id'])
    try: lat, lon = float(d['lat']), float(d['lon'])
    except ValueError: return None
    # The Channel Islands' records are outside the map's area.
    if not nid or not (49.8 <= lat <= 61 and -10.7 <= lon <= 2): return None
    status = tidy(d['status']).lower()
    if status in SKIP: return None
    typ = tidy(d['type']).lower()
    kind = kinds.get(typ, default_kind)
    road = tidy(d['road'])
    road = road if re.match(r'^[ABM]\d+(\(M\))?$', road) else ''
    canal = tidy(d['canal'])
    street = tidy(re.split(r',', d['location'] or '')[0])
    # A street or place name names the record; a position relative to something ("10m NE of porch", "0.7 N of Sawley",
    # "opposite the church") does not.
    if (re.match(r'^(was|now|formerly|nr|near|on|in|at|by|opp|opposite|outside|behind|beside|junction|jct|corner)\b', street, re.I)
            or re.match(r'^[\d.½¼¾]', street) or re.search(r'\b([NSEW]{1,3}|north|south|east|west)\s+(of|side)\b', street, re.I)
            or len(street) > 40): street = ''
    # Nor does the record's own type ("Toll House" for a toll house).
    if street and (street.lower() in kind.lower() or kind.lower() in street.lower()): street = ''
    parish = proper(tidy(d['parish']))
    # The parish goes in the place line, not the name, unless there is nothing else to name the record by.
    label = canal or road or street
    name = ', '.join(x for x in [kind, label or parish] if x)
    # The District column is unreliable in places (Codford, Wiltshire, is given as Wolverhampton), so use the county.
    county = proper(tidy(d['county']))
    if re.match(r'^[A-Z]{1,4}$', county): county = ''  # some files give a county code ("YW") in place of a name
    place = ', '.join(x for x in dict.fromkeys([parish if label else '', county]) if x)
    about = '. '.join(cap(x) for x in [tidy(d['location']), tidy(d['position'])] if x)
    grade = listed_grade(d['grade'], d['status'])
    url = geograph_page(d['photo1'], d['photo2'], d['photo3'])
    ref = f'{code}/{nid}' if code else nid
    r = {'id': 'mss ' + ref, 'src': 'mss ' + ref, 'name': name, 'll': [round(lat, 6), round(lon, 6)], 'kind': kind,
         'place': place, 'about': (about + '.') if about and not about.endswith('.') else about,
         'tier': 1 if (url or grade) else 2, 'fetched': TODAY, 'revised': revised, 'photos': []}
    if grade: r['grade'] = grade
    if url: r['url'] = url
    if status in GONE or typ in GONE: r['access'] = 'gone'
    last = re.match(r'^(1[89]\d\d|20\d\d)$', tidy(d['last']))
    if last: r['note'] = f'Last recorded by the Milestone Society in {last.group(1)}.'
    return r


def main():
    global OUTDIR, RAW
    if len(sys.argv) < 2: raise SystemExit(__doc__.split('\n\n')[0])
    OUTDIR = sys.argv[1]
    RAW = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, '..', '..', 'work', 'raw', 'milestones-society')
    os.makedirs(RAW, exist_ok=True)
    page = get(PAGE).read().decode('utf-8', 'replace')
    urls = sorted(set(re.findall(r'https://www\.milestonesociety\.co\.uk/wp-content/uploads/[\w/]+/[\w.-]+\.ods', page)))
    out = {f: [] for f in MINIMUM}
    seen = set()
    for url in urls:
        fname = os.path.basename(url)
        ds = next((x for x in DATASETS if re.match(x[0], fname)), None)
        if not ds: raise SystemExit(f'fetch failed: {fname} is a spreadsheet of a kind this script does not know; look at it first')
        _, code, work, default_kind, kinds = ds
        path, revised = download(url)
        rows = list(sheet_rows(path))
        head = [h.strip() for h in rows[0]]
        col = {}
        for key, names in COLUMNS.items():
            col[key] = next((head.index(n) for n in names if n in head), None)
            if col[key] is None and key in NEEDED: raise SystemExit(f'fetch failed {url}: no column {names[0]}')
        n = 0
        for row in rows[1:]:
            d = {k: (row[i] if i is not None and i < len(row) else '') for k, i in col.items()}
            r = record(d, code, default_kind, kinds, revised)
            # the same record twice, the second time with its id in another case (WL_EDWSb15 and WL_EDWSB15)
            if not r or r['id'].lower() in seen: continue
            seen.add(r['id'].lower()); out[work].append(r); n += 1
        print(f'{fname}: {n} records, revised {revised}', file=sys.stderr)
    for work, recs in out.items():
        if len(recs) < MINIMUM[work]: raise SystemExit(f'fetch failed: only {len(recs)} records for {work}')
    for work, recs in out.items():
        json.dump(recs, open(os.path.join(OUTDIR, work + '.json'), 'w'))
        print(f'{work}: {len(recs)} records ({sum(1 for r in recs if r.get("access") == "gone")} gone, '
              f'{sum(1 for r in recs if r.get("url"))} with a Geograph photo link)', file=sys.stderr)


if __name__ == '__main__':
    main()
