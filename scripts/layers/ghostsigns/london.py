#!/usr/bin/env python3
"""London ghost signs from Roy Reed's London Ghost Signs map, the companion map to the book
"Ghost Signs: A London Story" (https://www.reeddesign.co.uk/ghostsignsmap).

Permission: Roy Reed, by email to Edward on 25 Nov 2026: "If you want to grab a KML file from our map,
please feel free. This will give you the locations of the 1,000+ London ghost signs." His photos are not
licensed, so none are used: each sign keeps its name, position, transcribed lettering and status, credited to
Roy with a link to his map (or to the book, for signs in it).

Our photo-based ghost signs (Commons and Geograph) of the same sign are merged in: Roy's position and name win
(photo positions are often out, sometimes by hundreds of metres) and the openly licensed photos are kept. The
merged photo records' source ids go into the London record's src, so the build drops the old pins.

Usage: python3 -I scripts/layers/ghostsigns/london.py [--refresh]
Reads scripts/work/layers/ghostsigns.json; writes scripts/work/layers/ghostsigns-london.json.
"""
import datetime, html, json, math, os, re, sys, urllib.request
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
MID = '1KjHS8uGZeV08xYooNSgUUVZuiTSvXIRq'  # the map embedded at reeddesign.co.uk/ghostsignsmap
KML_URL = f'https://www.google.com/maps/d/kml?mid={MID}&forcekml=1'
RAW = os.path.join(ROOT, 'scripts/work/raw/london-ghostsigns', MID + '.kml')
PHOTOS = os.path.join(ROOT, 'scripts/work/layers/ghostsigns.json')
OUT = os.path.join(ROOT, 'scripts/work/layers/ghostsigns-london.json')
MAP_PAGE = 'https://www.reeddesign.co.uk/ghostsignsmap'
BOOK = 'https://ghostsigns.co.uk/book'
UA = 'goldsworthy-map/1.0 (https://github.com/edwh/goldsworthy-map)'
NS = {'k': 'http://www.opengis.net/kml/2.2'}
# Folder -> (in the book, still there)
FOLDERS = {'Ghost Signs in the Book': (True, True), 'Other Ghostsigns': (False, True),
           'Ghost Signs in the Book that have Disappeared': (True, False), 'Ghost Signs that have Disappeared': (False, False)}

if '--refresh' in sys.argv or not os.path.exists(RAW):
    os.makedirs(os.path.dirname(RAW), exist_ok=True)
    data = urllib.request.urlopen(urllib.request.Request(KML_URL, headers={'User-Agent': UA}), timeout=120).read()
    open(RAW, 'wb').write(data)
fetched = datetime.date.fromtimestamp(os.path.getmtime(RAW)).isoformat()
doc = ET.parse(RAW).getroot().find('k:Document', NS)

# Borough outlines from the same map, for the place line.
boroughs = []
for f in doc.findall('k:Folder', NS):
    if f.findtext('k:name', namespaces=NS) != 'London Boroughs':
        continue
    for p in f.findall('k:Placemark', NS):
        for ring in p.iter('{%s}coordinates' % NS['k']):
            pts = [tuple(map(float, c.split(',')[:2])) for c in ring.text.split()]
            boroughs.append((p.findtext('k:name', namespaces=NS).strip(), pts))


def borough(lat, lon):
    for name, pts in boroughs:
        inside, j = False, len(pts) - 1
        for i in range(len(pts)):
            (xi, yi), (xj, yj) = pts[i], pts[j]
            if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
                inside = not inside
            j = i
        if inside:
            return name
    return ''


def lettering(desc):
    """Roy's description: the sign's lettering line by line, notes, then a pointer to the book."""
    d = html.unescape(desc or '')
    d = re.sub(r'<img[^>]*>', '', d)
    lines = [re.sub(r'<[^>]+>', '', x).strip() for x in re.split(r'<br\s*/?>', d)]
    lines = [x for x in lines if x and not x.startswith('More in Ghost Signs') and not x.startswith('http')]
    notes = [x for x in lines if re.search(r'\b(covered|painted over|demolished|gone|lost|visible|removed|replaced|hidden|only)\b', x, re.I) and len(x) >= 12]
    text = [x for x in lines if x not in notes]
    return text, notes


def slug(s):
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


signs = []
for f in doc.findall('k:Folder', NS):
    fname = f.findtext('k:name', namespaces=NS)
    if fname not in FOLDERS:
        continue
    in_book, there = FOLDERS[fname]
    for p in f.findall('k:Placemark', NS):
        pt = p.find('.//k:Point/k:coordinates', NS)
        if pt is None:
            continue
        lon, lat = map(float, pt.text.strip().split(',')[:2])
        raw_name = re.sub(r'\s+', ' ', p.findtext('k:name', namespaces=NS) or '').strip()
        m = re.match(r'^(.*?)\s*\[(\d+)\]$', raw_name)
        name, number = (m.group(1), int(m.group(2))) if m else (raw_name, None)
        text, notes = lettering(p.findtext('k:description', namespaces=NS))
        about = []
        if text:
            about.append('Lettering: ' + ' / '.join(text) + '.')
        about += notes
        if in_book:
            about.append(f'In "Ghost Signs: A London Story"{f" (no. {number})" if number else ""}.')
        if not there:
            about.append('Recorded as disappeared on the London Ghost Signs map.')
        signs.append(dict(name=name, number=number, ll=[round(lat, 6), round(lon, 6)], in_book=in_book, there=there,
                          about=' '.join(about), key=slug(f'{name}-{number}' if number else name)))

# Merge in our photo-based signs of the same sign.
GENERIC = {'ghost', 'sign', 'signs', 'street', 'road', 'lane', 'london', 'house', 'with', 'from', 'painted', 'wall', 'faded',
           'advert', 'advertisement', 'building', 'side', 'high', 'and', 'the', 'old', 'shop', 'ltd', 'limited', 'company', 'sons'}
words = lambda s: {w for w in re.findall(r'[a-z]{4,}', (s or '').lower()) if w not in GENERIC}


def metres(a, b):
    return math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * math.cos(math.radians(a[0])))


photos = json.load(open(PHOTOS)) if os.path.exists(PHOTOS) else []
used = set()
merged = 0
for s in signs:
    sw = words(s['name'])
    s['photo_recs'] = []
    for i, r in enumerate(photos):
        if i in used:
            continue
        d = metres(s['ll'], r['ll'])
        if d > 900:
            continue
        rtext = ' '.join([r.get('name', ''), r.get('about', '')] + [p.get('title', '') for p in r.get('photos', [])])
        rw = words(rtext)
        named = sw and (sw <= rw if len(sw) <= 2 else len(sw & rw) >= 2)
        generic = not words(r.get('name', '').split(',')[0]) and d <= 40   # "Ghost sign, Borough High Street" right beside it
        if named or generic:
            used.add(i)
            s['photo_recs'].append(r)
    merged += bool(s['photo_recs'])

out = []
for s in signs:
    pics, refs = [], []
    for r in s['photo_recs']:
        pics += r.get('photos', [])
        refs += [x.strip() for x in str(r.get('src', '')).split(';') if x.strip()]
    tier = 1 if s['in_book'] and s['there'] else (1 if pics and s['there'] else 2)
    out.append(dict(name=s['name'], ll=s['ll'], group='Ghost sign',
                    kind='Ghost sign in "Ghost Signs: A London Story"' if s['in_book'] else 'Ghost sign',
                    place=borough(*s['ll']) or 'London', about=s['about'],
                    url=BOOK if s['in_book'] else MAP_PAGE, access='open' if s['there'] else 'gone',
                    photos=pics[:4], tier=tier,
                    src='; '.join([f'london-ghostsigns {s["key"]}'] + refs), fetched=fetched))
json.dump(out, open(OUT, 'w'), ensure_ascii=False)
print(f'{len(out)} London ghost signs ({sum(s["in_book"] for s in signs)} in the book, {sum(not s["there"] for s in signs)} disappeared); '
      f'{merged} merged with {len(used)} photo-based pins; written to {OUT}')
