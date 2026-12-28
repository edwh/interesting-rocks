#!/usr/bin/env python3
"""Makes the outlines of Britain and Ireland from Natural Earth's land: outline.json for a place's picture, and
outline-page.json, with fewer points, for the small map on its page.

    python3 scripts/site/place-picture/outline.py ne_10m_land.zip

Natural Earth is in the public domain. README.md beside this file names the file, its version and its SHA-256. Rings are
lists of longitude and latitude in thousandths of a degree, one after the other.
"""
import json
import math
import struct
import sys
import zipfile
from pathlib import Path

OUT = Path(__file__).resolve().parents[3] / 'server/internal/placepages/assets'
BOX = (-11.0, 49.6, 2.1, 61.2)  # whole pieces of land inside it: the two big islands and those round them, not France
# file, how far a simplified line may stray, the smallest island kept
MADE = [('outline.json', 0.9, 2.0), ('outline-page.json', 3.2, 12.0)]


def rings(shp: bytes):
    at = 100
    while at < len(shp):
        length = struct.unpack('>i', shp[at + 4:at + 8])[0] * 2
        body = shp[at + 8:at + 8 + length]
        at += 8 + length
        if struct.unpack('<i', body[:4])[0] != 5:
            continue
        parts, points = struct.unpack('<2i', body[36:44])
        starts = list(struct.unpack(f'<{parts}i', body[44:44 + 4 * parts])) + [points]
        xy = struct.unpack(f'<{2 * points}d', body[44 + 4 * parts:44 + 4 * parts + 16 * points])
        for a, b in zip(starts, starts[1:]):
            yield [(xy[2 * i], xy[2 * i + 1]) for i in range(a, b)]


def km(p):
    return (p[0] + 2) * 111.32 * math.cos(math.radians(p[1])), p[1] * 111.0


def area(ring):
    q = [km(p) for p in ring]
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(q, q[1:])) / 2


def simplify(ring, tolerance):
    """Douglas-Peucker on the ring cut at its two points furthest apart from the first."""
    q = [km(p) for p in ring]

    def walk(a, b):
        (x1, y1), (x2, y2) = q[a], q[b]
        size = math.hypot(x2 - x1, y2 - y1)
        far, at = 0.0, a
        for i in range(a + 1, b):
            x, y = q[i]
            d = math.hypot(x - x1, y - y1) if size == 0 else abs((x2 - x1) * (y1 - y) - (x1 - x) * (y2 - y1)) / size
            if d > far:
                far, at = d, i
        return [a] if far <= tolerance else walk(a, at) + walk(at, b)

    half = max(range(len(q)), key=lambda i: math.dist(q[0], q[i]))
    return [ring[i] for i in walk(0, half) + walk(half, len(ring) - 1)]


sys.setrecursionlimit(20000)
with zipfile.ZipFile(sys.argv[1]) as z:
    shp = z.read(next(n for n in z.namelist() if n.endswith('.shp')))
inside = []
for ring in rings(shp):
    xs, ys = [p[0] for p in ring], [p[1] for p in ring]
    if min(xs) >= BOX[0] and max(xs) <= BOX[2] and min(ys) >= BOX[1] and max(ys) <= BOX[3]:
        inside.append((-area(ring), ring))  # land runs clockwise in a shapefile, lakes the other way
inside.sort(key=lambda r: -r[0])
for name, tolerance, smallest in MADE:
    kept = [simplify(ring, tolerance) for size, ring in inside if size >= smallest]
    kept = [[round(v * 1000) for p in s for v in p] for s in kept if len(s) >= 3]
    (OUT / name).write_text(json.dumps(kept, separators=(',', ':')) + '\n')
    print(f'{name}: {len(kept)} pieces, {sum(map(len, kept)) // 2} points')
