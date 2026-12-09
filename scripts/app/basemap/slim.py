#!/usr/bin/env python3
"""Strips named layers from every tile of a vector PMTiles archive and writes a new archive.

usage: slim.py SOURCE.pmtiles DEST.pmtiles [LAYER,LAYER,...] [LAYER:MINZOOM ...]

The third argument names layers to drop from every tile (the overview map drops "landuse" and "pois"). Each further
argument LAYER:MINZOOM keeps that layer only from that zoom up. Needs the Python package `pmtiles` (pip install
pmtiles). Tile data is read and written gzip-compressed; the header fields that matter to a reader are copied.
Not run by the build or by CI: the result is committed (see README.md).
"""
import sys
import gzip

from pmtiles.reader import MmapSource, all_tiles, Reader
from pmtiles.writer import write
from pmtiles.tile import zxy_to_tileid, TileType, Compression

src, dst = sys.argv[1], sys.argv[2]
drop = set(sys.argv[3].split(',')) if len(sys.argv) > 3 and sys.argv[3] else set()
minz = {}
for a in sys.argv[4:]:
    k, v = a.split(':')
    minz[k] = int(v)


def strip(d, z):
    """Copies a vector tile (protobuf) without the layers that are dropped at this zoom."""
    out = bytearray()
    i = 0

    def read_varint(i):
        v = 0
        s = 0
        while True:
            b = d[i]
            i += 1
            v |= (b & 0x7F) << s
            s += 7
            if not b & 0x80:
                return v, i

    while i < len(d):
        start = i
        key = d[i]
        i += 1
        wire = key & 7
        if wire == 2:  # a length-delimited field: a layer
            length, i = read_varint(i)
            layer = d[i:i + length]
            i += length
            name_len = layer[1]
            name = layer[2:2 + name_len].decode()
            if name in drop or (name in minz and z < minz[name]):
                continue
            out += d[start:i]
        elif wire == 0:  # a varint field: the tile's version
            _, i = read_varint(i)
            out += d[start:i]
        else:
            raise Exception('unexpected wire type %d' % wire)
    return bytes(out)


f = open(src, 'rb')
source = MmapSource(f)
reader = Reader(source)
header = reader.header()
meta = reader.metadata()
with write(dst) as w:
    for (z, x, y), data in all_tiles(source):
        d = strip(gzip.decompress(data), z)
        if d:
            w.write_tile(zxy_to_tileid(z, x, y), gzip.compress(d, 9))
    meta['vector_layers'] = [l for l in meta.get('vector_layers', []) if l['id'] not in drop]
    h = {k: header[k] for k in ('tile_type', 'tile_compression', 'min_zoom', 'max_zoom', 'min_lon_e7', 'min_lat_e7', 'max_lon_e7', 'max_lat_e7',
                                 'center_zoom', 'center_lon_e7', 'center_lat_e7')}
    h['tile_type'] = TileType.MVT
    h['tile_compression'] = Compression.GZIP
    w.finalize(h, meta)
