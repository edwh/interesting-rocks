#!/usr/bin/env python3
"""Makes the offline map: two PMTiles archives of Great Britain, Northern Ireland and the ground round every place.

  build-offline.py base   --tiles Z14.pmtiles --out base.pmtiles [--bbox W,S,E,N] [--jobs N]
  build-offline.py detail --osm-lines FILE --osm-near FILE|- --places PLACES.db --out detail.pmtiles [--bbox W,S,E,N]
  build-offline.py split  --base base.pmtiles --detail detail.pmtiles --out DIR --version NAME

base    zoom 0 to 12. Zooms 0 to 11 are the Protomaps tiles without what the app does not draw. The full detail of
        zoom 14 is stored once, in the zoom-12 tiles, and the app enlarges it: that is a third of the size of keeping
        the same roads again at 13 and 14.
detail  zoom 14 only: every wall, fence, hedge, cliff, gate and stile that OpenStreetMap has, and the buildings and
        landmarks within NEAR_M of a place in the app.
split   cuts both into pieces of PIECE bytes, which the app fetches whole as it needs them. Neither phone's local web
        server then has to answer byte ranges, and no piece is big.

Needs Python packages pmtiles, mapbox-vector-tile, shapely, numpy and orjson. See README.md.
"""
import argparse, collections, gzip, hashlib, json, math, os, sqlite3, sys, time
from multiprocessing import Pool

import mapbox_vector_tile
import numpy as np
import orjson
import shapely
from pmtiles.reader import MmapSource, Reader, all_tiles
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import write
from shapely.geometry import shape

GRID = 4096
WORLD = 2 ** 14 * GRID
NEAR_M = 200
PIECE = 1 << 20
EDGE = 80  # how far a tile's content runs past its edge, so that lines join up across tiles

# ---- writing a vector tile -------------------------------------------------------------------------------------------


def varint(n, out):
    while n > 127:
        out.append(n & 127 | 128)
        n >>= 7
    out.append(n)


def field(k, data, out):
    varint(k << 3 | 2, out)
    varint(len(data), out)
    out += data


def value(v):
    out = bytearray()
    if isinstance(v, bool):
        varint(7 << 3, out)
        varint(int(v), out)
    elif isinstance(v, int) and v >= 0:
        varint(5 << 3, out)
        varint(v, out)
    else:
        field(1, str(v).encode(), out)
    return out


def commands(geoms, kind):
    """The drawing commands of points (1), lines (2) or polygons (3); rings are wound as the format asks."""
    out = bytearray()
    px = py = 0

    def points(a):
        nonlocal px, py
        for x, y in a:
            dx, dy = x - px, y - py
            varint(dx << 1 if dx >= 0 else (-dx << 1) - 1, out)
            varint(dy << 1 if dy >= 0 else (-dy << 1) - 1, out)
            px, py = x, y

    if kind == 1:
        a = [tuple(int(c) for c in g.coords[0]) for g in geoms]
        varint(len(a) << 3 | 1, out)
        points(a)
        return out
    for g in geoms:
        for i, ring in enumerate([g] if kind == 2 else [g.exterior, *g.interiors]):
            a = np.asarray(ring.coords)[:, :2].astype(int)
            a = a[np.r_[True, (np.diff(a, axis=0) != 0).any(1)]]
            if kind == 3:
                if len(a) > 1 and (a[0] == a[-1]).all():
                    a = a[:-1]
                area = np.sum(a[:, 0] * np.roll(a[:, 1], -1) - np.roll(a[:, 0], -1) * a[:, 1]) if len(a) > 2 else 0
                if area == 0:
                    if i == 0:
                        break  # the outline has gone at this grid, and its holes with it
                    continue
                if (area > 0) != (i == 0):
                    a = a[::-1]
            if len(a) < 2:
                continue
            a = a.tolist()
            varint(1 << 3 | 1, out)
            points(a[:1])
            varint((len(a) - 1) << 3 | 2, out)
            points(a[1:])
            if kind == 3:
                varint(15, out)
    return out


def encode(feats, extent=GRID):
    """feats: {(layer, ((key, value), ...)): [geometry on the tile's own grid, already simplified]}"""
    by = collections.defaultdict(list)
    for (layer, props), gs in feats.items():
        by[layer].append((props, gs))
    out = bytearray()
    for layer in sorted(by):
        body, keys, values, n = bytearray(), {}, {}, 0
        varint(15 << 3, body)
        varint(2, body)
        field(1, layer.encode(), body)
        for props, gs in by[layer]:
            gs = [g for g in shapely.get_parts(shapely.transform(np.array(gs, object), np.round)) if not g.is_empty]
            for kind, dim in ((1, 0), (2, 1), (3, 2)):
                mine = [g for g in gs if shapely.get_dimensions(g) == dim]
                c = commands(mine, kind) if mine else b''
                if not c:
                    continue
                f, tags = bytearray(), bytearray()
                for k, v in props:
                    varint(keys.setdefault(k, len(keys)), tags)
                    varint(values.setdefault((type(v), v), len(values)), tags)
                if tags:
                    field(2, tags, f)
                varint(3 << 3, f)
                varint(kind, f)
                field(4, c, f)
                field(2, f, body)
                n += 1
        if not n:
            continue
        for k in keys:
            field(3, k.encode(), body)
        for _, v in values:
            field(4, value(v), body)
        varint(5 << 3, body)
        varint(extent, body)
        field(3, body, out)
    return bytes(out)


# ---- base ------------------------------------------------------------------------------------------------------------

KEEP = {
    'roads': ('kind', 'kind_detail', 'name', 'ref', 'is_tunnel'),
    'water': ('kind', 'name'),
    'earth': ('kind',),
    'places': ('kind', 'kind_detail', 'name', 'min_zoom', 'population_rank'),
    'landuse': ('kind',),
    'boundaries': ('kind', 'kind_detail'),
    'landcover': ('kind',),
    'pois': ('kind', 'name', 'min_zoom'),
}
POIS = {'peak', 'station', 'parking', 'viewpoint', 'camp_site'}
WOODS = {'wood', 'forest'}
TOWNS = {'residential', 'industrial', 'commercial', 'retail'}


def wanted(layer, p):
    kind = p.get('kind')
    if layer == 'roads':
        if p.get('kind_detail') in ('sidewalk', 'crossing'):
            return False
        return not (p.get('kind_detail') == 'service' and 'name' not in p)  # drives and car-park aisles
    if layer == 'water':
        return kind not in ('swimming_pool', 'fountain')
    if layer == 'earth':
        return kind == 'earth'
    if layer == 'landuse':
        return kind in WOODS or kind in TOWNS
    if layer == 'pois':
        return kind in POIS
    return layer in KEEP


_reader = None


def start(path):
    global _reader
    _reader = Reader(MmapSource(open(path, 'rb')))


def decoded(z, x, y):
    b = _reader.get(z, x, y)
    return mapbox_vector_tile.decode(gzip.decompress(b), default_options={'y_coord_down': True}) if b else {}


WHOLE = shapely.box(0, 0, GRID, GRID)


def clip(g, *rect):
    """The part of a shape inside a rectangle. The quick way gives up on a few tangled shapes; the slow way does not."""
    try:
        return shapely.clip_by_rect(g, *rect)
    except shapely.errors.GEOSException:
        return shapely.make_valid(g).intersection(shapely.box(*rect))


def union(polys):
    try:
        return shapely.union_all(polys)
    except shapely.errors.GEOSException:
        return shapely.union_all([shapely.make_valid(g) for g in polys], grid_size=.5)


def gather(z, x, y, up):
    """What the tiles `up` zooms closer hold, once, on the grid of tile z/x/y, with a margin from the tiles round it."""
    s = 2 ** up
    groups = collections.defaultdict(list)
    margin = 1 if up else 0
    for i in range(-margin, s + margin):
        for j in range(-margin, s + margin):
            for layer, l in decoded(z + up, x * s + i, y * s + j).items():
                if layer not in KEEP:
                    continue
                k = GRID / l.get('extent', GRID) / s
                for f in l['features']:
                    p = f['properties']
                    if not wanted(layer, p):
                        continue
                    g = shape(f['geometry'])
                    if not g.is_valid:
                        g = shapely.make_valid(g)
                    if up:  # each tile's own margin repeats its neighbour's
                        g = g.intersection(WHOLE)
                    if g.is_empty:
                        continue
                    g = shapely.transform(g, lambda c: c * k + [i * GRID / s, j * GRID / s])
                    if up:
                        g = clip(g, -EDGE, -EDGE, GRID + EDGE, GRID + EDGE)
                    props = tuple((a, p[a]) for a in KEEP[layer] if a in p and p[a] not in (None, ''))
                    groups[(layer, props)] += [q for q in shapely.get_parts(g) if not q.is_empty]
    return groups


def draw(groups, line=.7, area=1.5, least=300):
    """Joins what was cut at tile edges and drops points that move a line by less than `line` (1 is 1.4 m at zoom 12)."""
    out = {}
    for (layer, props), parts in groups.items():
        dims = shapely.get_dimensions(np.array(parts, object))
        keep = []
        keep += [g for g, d in zip(parts, dims) if d == 0]
        lines = [g for g, d in zip(parts, dims) if d == 1]
        polys = [g for g, d in zip(parts, dims) if d == 2]
        if lines:
            keep.append(shapely.line_merge(shapely.MultiLineString(lines)).simplify(line))
        if polys and layer != 'roads':
            g = union(polys)
            if layer == 'landuse':
                g = shapely.union_all([h for h in shapely.get_parts(g) if h.area >= least])
            g = g.simplify(area if layer == 'landuse' else line)
            if not g.is_empty:
                keep.append(g)
        if keep:
            out[(layer, props)] = keep
    return encode(out)


def base_tile(job):
    z, x, y = job
    if z == 12:
        b = draw(gather(12, x, y, 2))
    else:
        # Seen at most at twice this size, where a pixel is 4 to 8 steps: half a pixel is the finest worth keeping.
        b = draw(gather(z, x, y, 0), line=3, area=5, least=3000)
    return job, gzip.compress(b, 9) if b else None


def tile_box(z, x, y):
    n = 2 ** z
    lat = lambda v: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * v / n))))
    return x / n * 360 - 180, lat(y + 1), (x + 1) / n * 360 - 180, lat(y)


def meets(t, bbox):
    w, s, e, n = tile_box(*t)
    return bbox is None or (w < bbox[2] and e > bbox[0] and s < bbox[3] and n > bbox[1])


def save(path, tiles, lo, hi, bbox, layers, note):
    with write(path) as w:
        for t in sorted(tiles, key=lambda t: zxy_to_tileid(*t)):
            w.write_tile(zxy_to_tileid(*t), tiles[t])
        e7 = [int(v * 1e7) for v in bbox]
        w.finalize(
            dict(tile_type=TileType.MVT, tile_compression=Compression.GZIP, min_zoom=lo, max_zoom=hi, min_lon_e7=e7[0],
                 min_lat_e7=e7[1], max_lon_e7=e7[2], max_lat_e7=e7[3], center_zoom=lo,
                 center_lon_e7=(e7[0] + e7[2]) // 2, center_lat_e7=(e7[1] + e7[3]) // 2),
            dict(attribution='© OpenStreetMap contributors', description=note, vector_layers=[dict(id=l, fields={}) for l in layers]))


def base(a):
    t0 = time.time()
    src = MmapSource(open(a.tiles, 'rb'))
    have = [t for t, _ in all_tiles(src) if t[0] <= 14]
    jobs = {t for t in have if t[0] < 12} | {(12, x >> 2, y >> 2) for z, x, y in have if z == 14}
    jobs = sorted(t for t in jobs if meets(t, a.bbox))
    tiles, done = {}, 0
    with Pool(a.jobs, start, (a.tiles,)) as pool:
        for t, b in pool.imap_unordered(base_tile, jobs, chunksize=4):
            done += 1
            if b:
                tiles[t] = b
            if done % 1000 == 0:
                print(f'{done} of {len(jobs)} tiles, {time.time() - t0:.0f} s', flush=True)
    boxes = [tile_box(*t) for t in tiles if t[0] == 12]
    bbox = [min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)]
    save(a.out, tiles, 0, 12, bbox, sorted(KEEP), 'Interesting Rocks offline map, base')
    size = collections.Counter()
    for t, b in tiles.items():
        size[t[0]] += len(b)
    print('MB by zoom', {z: round(size[z] / 1e6, 1) for z in sorted(size)}, 'file', round(os.path.getsize(a.out) / 1e6, 1), f'{time.time() - t0:.0f} s')


# ---- detail ----------------------------------------------------------------------------------------------------------

WALL = {'wall': 'wall', 'retaining_wall': 'wall', 'city_wall': 'wall', 'fence': 'fence', 'hedge': 'hedge'}
GATE = {'gate': 'gate', 'kissing_gate': 'gate', 'cattle_grid': 'gate', 'swing_gate': 'gate', 'lift_gate': 'gate',
        'entrance': 'gate', 'stile': 'stile'}
NATURAL = {'stone', 'rock', 'peak', 'cave_entrance', 'spring'}
NEAR_ONLY = {'bld', 'poi'}
# Street furniture that says nothing about where you are, or is too common to help.
DULL = {'waste_basket', 'waste_disposal', 'recycling', 'grit_bin', 'vending_machine', 'atm', 'parking_space', 'parking_entrance',
        'bicycle_parking', 'motorcycle_parking', 'bicycle_repair_station', 'charging_station', 'street_cabinet', 'surveillance',
        'manhole', 'utility_pole', 'mast', 'hunting_stand', 'loading_dock', 'yes', 'no'}


def landmark(p):
    what = next((p[k] for k in ('historic', 'tourism', 'amenity', 'man_made') if p.get(k, 'yes') not in DULL), None)
    if what is None and p.get('natural') in NATURAL:
        what = p['natural']
    return (('kind', what),) + ((('name', p['name']),) if 'name' in p else ()) if what else None


def classify(p, kind):
    """The layer and attributes of an OpenStreetMap feature, or None."""
    barrier = p.get('barrier')
    if kind == 'Point':
        if barrier in GATE:
            return 'gate', (('kind', GATE[barrier]),)
        if p.get('highway') == 'stile':
            return 'gate', (('kind', 'stile'),)
        what = landmark(p)
        return ('poi', what) if what else None
    if 'Line' in kind:
        if barrier in WALL:
            return 'wall', (('kind', WALL[barrier]),)
        return ('wall', (('kind', 'cliff'),)) if p.get('natural') == 'cliff' else None
    return ('bld', ()) if p.get('building', 'no') != 'no' else None


def mercator(c):
    lat = np.radians(c[:, 1])
    return np.column_stack([(c[:, 0] + 180) / 360 * WORLD, (1 - np.arcsinh(np.tan(lat)) / np.pi) / 2 * WORLD])


def metre(y):
    """Grid steps in a metre at this height on the map."""
    return WORLD / (40075016.7 * np.cos(np.arctan(np.sinh(np.pi * (1 - 2 * y / WORLD)))))


def first_point(c):
    while isinstance(c[0], list):
        c = c[0]
    return c


def detail(a):
    t0 = time.time()
    db = sqlite3.connect(f'file:{a.places}?mode=ro&immutable=1', uri=True)
    pts = mercator(np.array(db.execute('select lon5, lat5 from places').fetchall(), float) / 1e5)
    near = shapely.STRtree(shapely.points(pts))
    # A quick first sieve for buildings: squares of about 450 m that hold a place, or touch one that does.
    cell = 512
    cells = {(int(x // cell) + i, int(y // cell) + j) for x, y in pts for i in (-1, 0, 1) for j in (-1, 0, 1)}
    tiles = collections.defaultdict(lambda: collections.defaultdict(list))
    count = collections.Counter()

    inside = None
    if a.region:
        with open(a.region) as f:
            inside = shapely.transform(shape(json.load(f)['geometry']), mercator)
        shapely.prepare(inside)

    def flush(batch):
        gs = shapely.transform(np.array([g for _, g in batch], object), mercator)
        check = np.array([c[0] in NEAR_ONLY for c, _ in batch])
        ok = ~check
        if check.any():
            idx = np.flatnonzero(check)
            reach = NEAR_M * metre(shapely.bounds(gs[idx])[:, 1])
            ok[idx[np.unique(near.query(gs[idx], predicate='dwithin', distance=reach)[0])]] = True
        if inside is not None:
            b = shapely.bounds(gs)
            ok &= shapely.contains_xy(inside, b[:, 0], b[:, 1])
        gs = shapely.simplify(gs, .7)
        for (c, _), g, yes in zip(batch, gs, ok):
            if not yes or g.is_empty:
                continue
            count[c] += 1 if c[0] != 'poi' else 0
            count[c[0]] += 1
            x0, y0, x1, y1 = g.bounds
            m = 64
            for x in range(int((x0 - m) // GRID), int((x1 + m) // GRID) + 1):
                for y in range(int((y0 - m) // GRID), int((y1 + m) // GRID) + 1):
                    w, n = x * GRID, y * GRID
                    h = g if x0 >= w - m and y0 >= n - m and x1 <= w + GRID + m and y1 <= n + GRID + m else \
                        clip(g, w - m, n - m, w + GRID + m, n + GRID + m)
                    if not h.is_empty:
                        tiles[(x, y)][c].append(shapely.to_wkb(shapely.transform(h, lambda q: np.round(q - [w, n]))))

    for path, only in ((a.osm_lines, False), (a.osm_near, True)):
        batch, read = [], 0
        with (sys.stdin.buffer if path == '-' else open(path, 'rb')) as f:
            for line in f:
                read += 1
                o = orjson.loads(line.strip(b'\x1e\r\n'))
                g = o['geometry']
                c = classify(o['properties'], g['type'])
                if c is None or (c[0] in NEAR_ONLY) != only:
                    continue
                lon, lat = first_point(g['coordinates'])[:2]
                if a.bbox and not (a.bbox[0] <= lon <= a.bbox[2] and a.bbox[1] <= lat <= a.bbox[3]):
                    continue
                if only:
                    x = (lon + 180) / 360 * WORLD
                    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * WORLD
                    if (int(x // cell), int(y // cell)) not in cells:
                        continue
                g = shape(g)
                batch.append((c, g))
                # A named church, pub or castle is a building and a landmark.
                if c[0] == 'bld' and 'name' in o['properties'] and landmark(o['properties']):
                    batch.append((('poi', landmark(o['properties'])), g.representative_point()))
                if len(batch) >= 20000:
                    flush(batch)
                    batch = []
        if batch:
            flush(batch)
        print(f'{path}: {read} features read, {time.time() - t0:.0f} s', flush=True)
    jobs = [(t, dict(f)) for t, f in tiles.items()]
    tiles.clear()
    with Pool(a.jobs) as pool:
        made = {(14, *t): b for t, b in pool.imap_unordered(detail_tile, jobs, chunksize=32) if b}
    boxes = [tile_box(*t) for t in made]
    bbox = [min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)]
    save(a.out, made, 14, 14, bbox, ['bld', 'gate', 'poi', 'wall'], 'Interesting Rocks offline map, close detail')
    print('kept', {k: v for k, v in count.items() if isinstance(k, str)}, {k[1][0][1]: v for k, v in count.items() if isinstance(k, tuple) and k[1]})
    print('tiles', len(made), 'file MB', round(os.path.getsize(a.out) / 1e6, 1), f'{time.time() - t0:.0f} s')


def detail_tile(job):
    t, feats = job
    b = encode({c: list(shapely.from_wkb(np.array(gs, object))) for c, gs in feats.items()})
    return t, gzip.compress(b, 9) if b else None


# ---- region ----------------------------------------------------------------------------------------------------------


def region(a):
    """The outline of Great Britain and Northern Ireland, and about 5 km round every place outside it."""
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'gbni.geojson')) as f:
        outline = shape(json.load(f)['geometry']).buffer(0)
    db = sqlite3.connect(f'file:{a.places}?mode=ro&immutable=1', uri=True)
    pts = np.array(db.execute('select lon5, lat5 from places').fetchall(), float) / 1e5
    far = pts[~shapely.contains_xy(outline, pts[:, 0], pts[:, 1])]
    all_ = shapely.union_all([outline] + [shapely.box(x - .08, y - .045, x + .08, y + .045) for x, y in far]).simplify(.002)
    with open(a.out, 'w') as f:
        json.dump(dict(type='Feature', properties={}, geometry=shapely.geometry.mapping(all_)), f)
    print(len(far), 'of', len(pts), 'places are outside the outline')


# ---- split -----------------------------------------------------------------------------------------------------------


def split(a):
    os.makedirs(a.out, exist_ok=True)
    for old in os.listdir(a.out):
        if old.endswith('.mappart') or old == 'map.json':
            os.remove(os.path.join(a.out, old))
    made = dict(version=a.version, pieceBytes=PIECE)
    for name, path in (('base', a.base), ('detail', a.detail)):
        sha, n, size = hashlib.sha256(), 0, 0
        with open(path, 'rb') as f:
            while b := f.read(PIECE):
                sha.update(b)
                size += len(b)
                with open(os.path.join(a.out, f'{name}-{n:03d}.mappart'), 'wb') as o:
                    o.write(b)
                n += 1
        made[name] = dict(bytes=size, pieces=n, sha256=sha.hexdigest())
    with open(os.path.join(a.out, 'map.json'), 'w') as f:
        json.dump(made, f, indent=1)
        f.write('\n')
    print(json.dumps(made))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    s = p.add_subparsers(dest='do', required=True)
    box = lambda v: [float(n) for n in v.split(',')]
    for name in ('region', 'base', 'detail', 'split'):
        q = s.add_parser(name)
        q.add_argument('--out', required=True)
        if name == 'base':
            q.add_argument('--tiles', required=True)
        if name == 'region':
            q.add_argument('--places', required=True)
        if name == 'detail':
            q.add_argument('--region', help='keep only what starts inside this GeoJSON outline')
            for o in ('--osm-lines', '--osm-near', '--places'):
                q.add_argument(o, required=True)
        if name == 'split':
            for o in ('--base', '--detail', '--version'):
                q.add_argument(o, required=True)
        else:
            q.add_argument('--bbox', type=box)
            q.add_argument('--jobs', type=int, default=8)
    args = p.parse_args()
    {'region': region, 'base': base, 'detail': detail, 'split': split}[args.do](args)
