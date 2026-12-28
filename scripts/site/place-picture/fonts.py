#!/usr/bin/env python3
"""Makes the TrueType fonts the server draws place pictures with, from the app's own WOFF2 files.

    python3 scripts/site/place-picture/fonts.py

Newsreader is a variable font: one instance is taken, weight 600 at its largest optical size (the look of a heading).
IBM Plex Sans is only unpacked. Hinting is dropped: the picture is drawn without it.
"""
from pathlib import Path
from shutil import copyfile

from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / 'mobile/app/assets/fonts'
OUT = ROOT / 'server/internal/placepages/assets'


def write(font: TTFont, name: str) -> None:
    font.flavor = None
    for table in ('fpgm', 'prep', 'cvt ', 'gasp', 'GSUB', 'GDEF', 'STAT', 'DSIG', 'meta'):
        if table in font:
            del font[table]
    font.save(OUT / name)
    print(f'{name}: {(OUT / name).stat().st_size} bytes, {len(font.getBestCmap())} characters')


for part in ('latin', 'latin-ext'):
    f = TTFont(SRC / f'newsreader-{part}-opsz-normal.woff2')
    opsz = next(a for a in f['fvar'].axes if a.axisTag == 'opsz')
    write(instancer.instantiateVariableFont(f, {'wght': 600, 'opsz': opsz.maxValue}), f'newsreader-600-{part}.ttf')
    for weight in (400, 500):
        write(TTFont(SRC / f'ibm-plex-sans-{part}-{weight}-normal.woff2'), f'plex-{weight}-{part}.ttf')
for licence in ('Newsreader-OFL.txt', 'IBM-Plex-Sans-OFL.txt'):
    copyfile(SRC / 'LICENSES' / licence, OUT / licence)
