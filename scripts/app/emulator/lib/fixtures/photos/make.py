#!/usr/bin/env python3
# Makes the pictures the photo scenarios push to the emulator (EM-PHOTO-02 and 03): one picture whose way up can be told
# by a machine (the top 40 per cent sky blue, the rest grass green, a red square in the top left corner, a yellow disc in
# the top right), larger than the app's 2048 px so that making it small is proved too.
#   gps-upright.jpg  3000 x 2250 JPEG whose EXIF holds a GPS position (a synthetic one at a fixture place, never a
#                    person's) and the camera tags a phone writes
#   upright.png      the same picture with no metadata, which heic.mjs turns into upright.heic with ffmpeg's HEVC encoder
# Run from anywhere: python3 scripts/app/emulator/lib/fixtures/photos/make.py ; then node scripts/app/emulator/lib/heic.mjs
from pathlib import Path

from PIL import Image, ImageDraw, TiffImagePlugin

HERE = Path(__file__).resolve().parent
W, H = 3000, 2250
SKY = (58, 123, 213)
GRASS = (46, 139, 58)
RED = (220, 30, 30)
YELLOW = (250, 210, 40)


def picture() -> Image.Image:
    im = Image.new('RGB', (W, H), GRASS)
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, W, int(H * 0.4)], fill=SKY)
    d.rectangle([100, 100, 500, 500], fill=RED)
    d.ellipse([W - 600, 100, W - 100, 600], fill=YELLOW)
    return im


def rational(x: float):
    from fractions import Fraction
    f = Fraction(x).limit_denominator(10000)
    return (f.numerator, f.denominator)


def dms(deg: float):
    deg = abs(deg)
    d = int(deg)
    m = int((deg - d) * 60)
    s = round(((deg - d) * 60 - m) * 60, 2)
    return (float(d), float(m), s)


def main() -> None:
    im = picture()
    exif = Image.Exif()
    exif[0x010F] = 'Emulator test'  # Make
    exif[0x0110] = 'Fixture'  # Model
    exif[0x0112] = 1  # Orientation: upright
    # The GPS block: Axbridge's green man, a fixture place (lib/alerts.mjs PLACES.axbridge), with an accuracy of 5 m.
    lat, lon = 51.28768, -2.81674
    gps = {
        1: 'N' if lat >= 0 else 'S',
        2: dms(lat),
        3: 'E' if lon >= 0 else 'W',
        4: dms(lon),
        0x1F: TiffImagePlugin.IFDRational(5, 1),
    }
    exif[0x8825] = gps
    im.save(HERE / 'gps-upright.jpg', 'JPEG', quality=85, exif=exif)
    im.save(HERE / 'upright.png', 'PNG')
    print('wrote gps-upright.jpg and upright.png')


if __name__ == '__main__':
    main()
