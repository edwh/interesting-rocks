#!/usr/bin/env python3
"""Make every icon and store picture of Interesting Rocks from the owner's logo.

Run from anywhere:   python3 -I scripts/app/brand/make-icons.py

Reads scripts/app/brand/logo-simple-source.jpg (the logo as supplied: a cream rounded square on white, and in it a
stack of angular rocks in dark green with thin gold lines, and a magnifying glass over the stack with a gold double
ring and a handle outlined in green with gold stripes) and writes everything listed in README.md. Needs Python 3 with
Pillow, numpy and scipy, and node (for the feature graphic and the social card, rendered by render-feature.mjs with
headless Chromium from mobile/node_modules). Nothing is downloaded.

How the logo is taken apart (in the source's own pixels, 2048 by 2048):
  * The JPEG's cream is very slightly uneven. Everything near the measured cream (one number, CREAM) is "no ink":
    alpha is a soft function of the colour distance from it, and the colour of the ink is unmixed from the cream, so
    the logo becomes one flat cream plus a transparent ink layer (the emblem). Putting the ink over exactly CREAM again
    gives a clean picture with no seam or halo. Only the emblem's own box is kept, so the white corners of the
    supplied picture can never come back.
  * The source shows the emblem with a fifth of the picture empty on every side; here it is drawn larger: about four
    fifths of the width where the whole square is shown, and as large as the launcher's masks allow on Android.
  * The magnifying glass is found by its two gold rings (the largest gold pieces), the handle as everything inked
    beyond the outer ring in the direction of the handle. The themed (monochrome) layer is a silhouette made from
    them: the rocks solid (the gold lines filled, the cream gaps between the rocks kept), the double ring as one ring,
    the handle solid, a clear gap round the ring and the handle, and the glass empty.
"""
import base64
import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage as ndi
from scipy.spatial import ConvexHull

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
SRC = HERE / "logo-simple-source.jpg"
RES = ROOT / "mobile/android/app/src/main/res"
BUILD = ROOT / "build/brand"

DENSITIES = {  # name: (legacy icon px, adaptive layer px)
    "mdpi": (48, 108),
    "hdpi": (72, 162),
    "xhdpi": (96, 216),
    "xxhdpi": (144, 324),
    "xxxhdpi": (192, 432),
}

# The adaptive icon: 108 units square, the middle 72 visible (a round mask is a circle of radius 36), the middle 66
# always shown. The rocks and the glass are kept inside ROCK_RADIUS of the middle, the end of the handle inside
# HANDLE_RADIUS: close to the edge of a round mask but not cut.
ROCK_RADIUS = 34.0
HANDLE_RADIUS = 35.4
# Where the whole square is shown, the emblem spans this share of the width.
SQUARE_SPAN = 0.80
# The small tiles on light pages (favicons, the site's header mark, the app's own pages): a rounded square of this
# corner radius, edged with a hairline of the dark green at this opacity so that the cream holds together on a light page.
TILE_RADIUS = 0.22
TILE_EDGE_ALPHA = 0.30
# The cream and the ink in the source
KEY_LO, KEY_HI = 6.0, 40.0  # colour distance from the cream: below LO no ink, above HI all ink (the cream's noise is under 6)
GAP = 34  # source pixels of clear space round the ring and the handle in the themed layer
MONO_THIN = 9  # source pixels the rocks are thinned by in the themed layer (the gaps between them widen by twice this)
HANDLE_AXIS = (35.0, 58.0)  # degrees (clockwise from the right) within which the handle leaves the outer ring


def enclosing_circle(pts):
    """A circle round a set of points, (centre, radius), within a pixel of the smallest (Badoiu-Clarkson)."""
    h = pts[ConvexHull(pts).vertices]
    c = h.mean(axis=0)
    for i in range(1, 6001):
        far = h[np.hypot(h[:, 0] - c[0], h[:, 1] - c[1]).argmax()]
        c = c + (far - c) / (i + 1)
    return (float(c[0]), float(c[1])), float(np.hypot(h[:, 0] - c[0], h[:, 1] - c[1]).max())


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def hexrgb(c):
    return "#%02X%02X%02X" % tuple(c)


# ---------------------------------------------------------------- taking the logo apart

def take_apart():
    a = np.asarray(Image.open(SRC).convert("RGB")).astype(float)
    n = a.shape[0]
    assert a.shape[:2] == (2048, 2048), f"the source is {a.shape[1]}x{a.shape[0]}, 2048 square expected"
    # the cream: the empty band between the emblem and the rounded square's edge, on all four sides
    band = [a[300:1750, 160:380], a[300:1750, n - 240:n - 160], a[160:330, 300:1750], a[n - 330:n - 160, 300:1750]]
    cream = np.median(np.concatenate([b.reshape(-1, 3) for b in band]), axis=0)
    assert cream.min() > 220 and cream[0] > cream[2] + 5, f"the background is not the cream: {cream}"
    dist = np.sqrt(((a - cream) ** 2).sum(2))
    # the emblem's box: the clearly inked pixels well inside the rounded square
    inner = np.zeros(dist.shape, bool)
    inner[160:n - 160, 160:n - 160] = True
    solid = (dist > 30) & inner
    ys, xs = np.where(solid)
    pad = 24
    box = (xs.min() - pad, ys.min() - pad, xs.max() + 1 + pad, ys.max() + 1 + pad)
    assert box[0] > 300 and box[1] > 300 and box[2] < n - 200 and box[3] < n - 300, f"the emblem reaches the edge: {box}"
    # nothing but cream round the box (so the crop cuts no ink, and the white corners are far outside it)
    ring = np.zeros(dist.shape, bool)
    ring[box[1] - 60:box[3] + 60, box[0] - 60:box[2] + 60] = True
    ring[box[1]:box[3], box[0]:box[2]] = False
    assert dist[ring].max() < 20, "there is ink outside the emblem's box"
    a = a[box[1]:box[3], box[0]:box[2]]
    dist = dist[box[1]:box[3], box[0]:box[2]]
    solid = solid[box[1]:box[3], box[0]:box[2]]
    alpha = np.clip((dist - KEY_LO) / (KEY_HI - KEY_LO), 0, 1)
    safe_a = np.maximum(alpha, 1e-3)[..., None]
    col = np.clip(cream + (a - cream) / safe_a, 0, 255)
    col = np.where(alpha[..., None] > 0.02, col, cream)
    ink = np.dstack([col, alpha])

    # the colours: the rocks' green and the lines' gold
    dark = a.sum(2) < 260
    green = np.median(a[dark], axis=0)
    warm = (a[..., 0] > 160) & (a[..., 2] < 120) & (a[..., 0] - a[..., 2] > 80)
    gold = np.median(a[warm], axis=0)
    # the glass: the two largest gold pieces are its rings, one inside the other
    dg = np.sqrt(((a - gold) ** 2).sum(2))
    dgr = np.sqrt(((a - green) ** 2).sum(2))
    goldm = (dg < dgr) & (dist > 40)
    lab, count = ndi.label(goldm, structure=np.ones((3, 3)))
    sizes = ndi.sum(goldm, lab, range(1, count + 1))
    big = np.argsort(-sizes)[:2] + 1
    boxes = [ndi.find_objects(lab)[i - 1] for i in big]
    spans = [(sl[1].stop - sl[1].start) for sl in boxes]
    outer, inner_ring = (big[0], big[1]) if spans[0] > spans[1] else (big[1], big[0])
    sl = ndi.find_objects(lab)[outer - 1]
    cx = (sl[1].start + sl[1].stop - 1) / 2
    cy = (sl[0].start + sl[0].stop - 1) / 2
    yy, xx = np.indices(dist.shape)
    r = np.hypot(xx - cx, yy - cy)
    r_out = (sl[1].stop - sl[1].start) / 2  # not the farthest pixel: the handle's neck is joined to the outer ring
    r_in = float(r[lab == inner_ring].min())
    sli = ndi.find_objects(lab)[inner_ring - 1]
    assert abs((sli[1].start + sli[1].stop - 1) / 2 - cx) < 6 and abs((sli[0].start + sli[0].stop - 1) / 2 - cy) < 6, \
        "the two gold rings do not share a centre"
    assert 200 < r_out < 400 and 0.6 * r_out < r_in < 0.85 * r_out, (r_out, r_in)
    # the handle: everything inked beyond the outer ring in the handle's direction, as one convex shape
    ang = np.degrees(np.arctan2(yy - cy, xx - cx))
    sector = solid & (r > r_out + 2) & (ang > HANDLE_AXIS[0]) & (ang < HANDLE_AXIS[1])
    hy, hx = np.where(sector)
    assert hx.size > 5000, "no handle found"
    hpts = np.column_stack([hx, hy]).astype(float)
    hull = hpts[ConvexHull(hpts).vertices]
    hm = Image.new("L", (dist.shape[1], dist.shape[0]), 0)
    ImageDraw.Draw(hm).polygon([tuple(p) for p in hull], fill=255)
    handle = np.asarray(hm) > 0
    reach = np.hypot(hx - cx, hy - cy).max()
    assert reach > r_out * 1.6, "the handle is too short: something else was found"
    # the rocks: the inked pixels that are neither the glass's rings nor the handle
    rocks = solid & ~handle & ~((r >= r_in - 2) & (r <= r_out + 2))
    # the themed silhouette
    clear = ndi.binary_dilation(handle | (r <= r_out), iterations=GAP) | (r <= r_out + GAP)
    # the rocks are thinned a little so that the cream gaps between them stay open when the layer is small
    mono = (ndi.binary_erosion(rocks, iterations=MONO_THIN) & ~clear) | ((r >= r_in) & (r <= r_out)) | handle
    mono = ndi.binary_opening(mono, iterations=1)
    core = rocks | (r <= r_out)  # the rocks and the glass (for placing: they must stay inside every mask)
    return dict(cream=tuple(int(round(v)) for v in cream), green=tuple(int(round(v)) for v in green),
                gold=tuple(int(round(v)) for v in gold), ink=ink, mono=mono, handle=handle, core=core & (solid | (r <= r_out)),
                lens=(cx, cy, r_out, r_in), box=box)


# ---------------------------------------------------------------- composing

def to_image(arr_rgba):
    return Image.fromarray(np.clip(arr_rgba + 0.5, 0, 255).astype(np.uint8), "RGBA")


def resized(img, size):
    """Resize with the colour weighted by alpha (no dark fringe on soft edges)."""
    if img.mode == "RGBA":
        return img.convert("RGBa").resize(size, Image.LANCZOS).convert("RGBA")
    return img.resize(size, Image.LANCZOS)


def hull_points(mask):
    ys, xs = np.where(mask)
    pts = np.column_stack([xs, ys]).astype(float)
    return pts[ConvexHull(pts).vertices]


class Parts:
    def __init__(self):
        p = take_apart()
        self.cream, self.green, self.gold = p["cream"], p["green"], p["gold"]
        self.parts = p
        self.emblem = to_image(np.dstack([p["ink"][..., :3], p["ink"][..., 3] * 255]))
        self.w, self.h = self.emblem.size
        m = ndi.gaussian_filter(p["mono"].astype(float), 1.0).clip(0, 1)
        self.mono = to_image(np.dstack([np.full(m.shape + (3,), 255.0), m * 255]))
        a = np.asarray(self.emblem)[..., 3].astype(float)
        ys, xs = np.where(a > 40)
        self.ink_box = (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)
        # the optical centre: a third of the way from the centre of the ink's box towards the centre of its mass. The
        # thin handle sticks out to the lower right and the rocks are heaviest at their foot, so the box's centre leaves
        # the rocks and the glass to the left and low; the mass itself is so far left (the rocks are solid, the handle
        # a few lines) that centring it would push the handle off the square. A third looked balanced (build/brand).
        yy, xx = np.indices(a.shape)
        mx, my = (a * xx).sum() / a.sum(), (a * yy).sum() / a.sum()
        bx, by = (self.ink_box[0] + self.ink_box[2]) / 2, (self.ink_box[1] + self.ink_box[3]) / 2
        self.optical = (bx + (mx - bx) / 3, by + (my - by) / 3)
        self.mass, self.box_centre = (mx, my), (bx, by)
        # the adaptive icon: units of the 108 grid per source pixel, the largest for which the rocks and the glass stay
        # within ROCK_RADIUS of the middle and the handle within HANDLE_RADIUS
        core = hull_points(p["core"])
        hand = hull_points(p["handle"])
        (ex, ey), _ = enclosing_circle(np.vstack([core, hand]))
        best = None
        for s in np.arange(0.070, 0.040, -0.0002):
            for dx in np.arange(-8, 8.01, 0.5):
                for dy in np.arange(-8, 8.01, 0.5):
                    o = np.array([54 + dx - ex * s, 54 + dy - ey * s])
                    rc = np.hypot(*(core * s + o - 54).T).max()
                    rh = np.hypot(*(hand * s + o - 54).T).max()
                    if rc <= ROCK_RADIUS and rh <= HANDLE_RADIUS:
                        if best is None or rc + rh < best[0]:
                            best = (rc + rh, o, rc, rh)
            if best:
                self.scale = float(s)
                self.origin = (float(best[1][0]), float(best[1][1]))
                self.rock_radius, self.handle_radius = best[2], best[3]
                break
        assert best, "the logo cannot be placed in the adaptive icon"

    # ---- the adaptive layers: a 108-unit canvas of px by px pixels carrying the ink (or the silhouette)
    def layer(self, px, source):
        unit = px / 108.0
        s = self.scale * unit
        ox, oy = self.origin[0] * unit, self.origin[1] * unit
        # place on a supersampled canvas so the position is exact to a quarter pixel
        ss = 4
        big = resized(source, (round(self.w * s * ss), round(self.h * s * ss)))
        canvas = Image.new("RGBA", (px * ss, px * ss), (0, 0, 0, 0))
        canvas.alpha_composite(big, (round(ox * ss), round(oy * ss)))
        return resized(canvas, (px, px))

    def foreground(self, px):
        return self.layer(px, self.emblem)

    def monochrome(self, px):
        return self.layer(px, self.mono)

    def background(self, px):
        return Image.new("RGBA", (px, px), self.cream + (255,))

    def composed(self, px):
        img = self.background(px)
        img.alpha_composite(self.foreground(px))
        return img

    def emblem_share(self):
        """The emblem's width in the adaptive icon, as a share of the visible 72 units."""
        return (self.ink_box[2] - self.ink_box[0]) * self.scale / 72

    # ---- the whole square: the cream with the emblem at SQUARE_SPAN of the width, optically centred
    def square(self, px, span=SQUARE_SPAN):
        ss = 4
        side = px * ss
        s = span * side / (self.ink_box[2] - self.ink_box[0])
        big = resized(self.emblem, (round(self.w * s), round(self.h * s)))
        canvas = Image.new("RGBA", (side, side), self.cream + (255,))
        at = (round(side / 2 - self.optical[0] * s), round(side / 2 - self.optical[1] * s))
        # the ink stays inside the square with a margin
        x0, y0 = at[0] + self.ink_box[0] * s, at[1] + self.ink_box[1] * s
        x1, y1 = at[0] + self.ink_box[2] * s, at[1] + self.ink_box[3] * s
        assert min(x0, y0) > side * 0.05 and max(x1, y1) < side * 0.95, "the emblem is too near the edge of the square"
        canvas.alpha_composite(big, at)
        return canvas.resize((px, px), Image.LANCZOS)

    def square_extent(self, span=SQUARE_SPAN):
        """The emblem's box in the square, as shares of the side: (left, top, right, bottom)."""
        s = span / (self.ink_box[2] - self.ink_box[0])
        ax, ay = 0.5 - self.optical[0] * s, 0.5 - self.optical[1] * s
        return tuple(round(v, 3) for v in (ax + self.ink_box[0] * s, ay + self.ink_box[1] * s,
                                           ax + self.ink_box[2] * s, ay + self.ink_box[3] * s))

    # ---- the small tile for light pages: the square, rounded, with a hairline edge of the dark green
    def tile(self, px, shown=None):
        """px: the picture's size; shown: the size it is mostly shown at (the edge is about one pixel there)."""
        shown = shown or px
        ss = 4
        big = self.square(px * ss)
        side = px * ss
        m = Image.new("L", (side, side), 0)
        ImageDraw.Draw(m).rounded_rectangle((0, 0, side - 1, side - 1), radius=round(side * TILE_RADIUS), fill=255)
        edge_w = px / shown * ss  # one pixel where it is shown
        inner = Image.new("L", (side, side), 0)
        e = round(edge_w)
        ImageDraw.Draw(inner).rounded_rectangle((e, e, side - 1 - e, side - 1 - e), radius=round(side * TILE_RADIUS - e), fill=255)
        edge = np.asarray(m).astype(float) - np.asarray(inner).astype(float)
        rgb = np.asarray(big.convert("RGB")).astype(float)
        k = (edge / 255 * TILE_EDGE_ALPHA)[..., None]
        rgb = rgb * (1 - k) + np.array(self.green, float) * k
        out = np.dstack([rgb, np.asarray(m).astype(float)])
        return to_image(out).resize((px, px), Image.LANCZOS)


def mask_shape(size, shape, ss=4):
    big = size * ss
    m = Image.new("L", (big, big), 0)
    d = ImageDraw.Draw(m)
    if shape == "circle":
        d.ellipse((0, 0, big - 1, big - 1), fill=255)
    elif shape == "rounded":
        d.rounded_rectangle((0, 0, big - 1, big - 1), radius=round(big * 0.2), fill=255)
    elif shape == "squircle":
        yy, xx = np.mgrid[0:big, 0:big]
        u = np.abs((xx + 0.5) / big * 2 - 1)
        v = np.abs((yy + 0.5) / big * 2 - 1)
        m = Image.fromarray(((u ** 4 + v ** 4) <= 1).astype(np.uint8) * 255, "L")
    else:
        raise ValueError(shape)
    return m.resize((size, size), Image.LANCZOS)


def legacy(parts, px, shape):
    """A legacy launcher icon (before Android 8): the middle 72 of the 108 canvas, masked."""
    big = parts.composed(px * 4 * 108 // 72)
    off = (big.width - px * 4) // 2
    mid = big.crop((off, off, off + px * 4, off + px * 4)).resize((px, px), Image.LANCZOS)
    out = Image.new("RGBA", (px, px), (0, 0, 0, 0))
    out.paste(mid, (0, 0), mask_shape(px, shape))
    return out


def save_png(img, path, **kw):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, optimize=True, **kw)


def write_text(path, text):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


# ---------------------------------------------------------------- outputs

STALE = [  # the build tool's default art, removed so that none of it can come back unnoticed
    "mobile/android/app/src/main/res/drawable/ic_launcher_background.xml",
    "mobile/android/app/src/main/res/drawable-v24/ic_launcher_foreground.xml",
    "mobile/android/app/src/main/res/drawable/splash.png",
    *[f"mobile/android/app/src/main/res/drawable-{o}-{d}/splash.png" for o in ("land", "port")
      for d in ("mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi")],
]

ADAPTIVE_XML = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>
</adaptive-icon>
"""
BACKGROUND_XML = """<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#{hex}</color>
</resources>
"""
SPLASH_XML = """<?xml version="1.0" encoding="utf-8"?>
<!-- What the app shows while it starts: the flat cream with the icon. Used as the window background before Android 12
     (styles.xml); on Android 12 and later the system draws the splash from windowSplashScreenBackground and
     windowSplashScreenAnimatedIcon, which are the same two things. -->
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@color/ic_launcher_background"/>
    <item
        android:width="288dp"
        android:height="288dp"
        android:gravity="center"
        android:drawable="@drawable/splash_icon"/>
</layer-list>
"""
SPLASH_ICON_XML = """<?xml version="1.0" encoding="utf-8"?>
<!-- The icon of the splash screen: the adaptive icon's foreground at the splash screen's 288dp. -->
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item
        android:width="288dp"
        android:height="288dp"
        android:gravity="fill">
        <bitmap
            android:src="@drawable/splash_emblem"
            android:gravity="fill"/>
    </item>
</layer-list>
"""


def make_android(parts, outputs):
    for name, (leg, lay) in DENSITIES.items():
        d = RES / f"mipmap-{name}"
        for fn, img in (
            ("ic_launcher_foreground.png", parts.foreground(lay)),
            ("ic_launcher_monochrome.png", parts.monochrome(lay)),
            ("ic_launcher.png", legacy(parts, leg, "rounded")),
            ("ic_launcher_round.png", legacy(parts, leg, "circle")),
        ):
            save_png(img, d / fn)
            outputs.append(d / fn)
    for fn in ("ic_launcher.xml", "ic_launcher_round.xml"):
        write_text(RES / "mipmap-anydpi-v26" / fn, ADAPTIVE_XML)
        outputs.append(RES / "mipmap-anydpi-v26" / fn)
    write_text(RES / "values/ic_launcher_background.xml", BACKGROUND_XML.format(hex=hexrgb(parts.cream)[1:]))
    outputs.append(RES / "values/ic_launcher_background.xml")
    save_png(parts.foreground(1024), RES / "drawable-nodpi/splash_emblem.png")
    write_text(RES / "drawable/splash_icon.xml", SPLASH_ICON_XML)
    write_text(RES / "drawable/splash.xml", SPLASH_XML)
    outputs += [RES / "drawable-nodpi/splash_emblem.png", RES / "drawable/splash_icon.xml", RES / "drawable/splash.xml"]
    for s in STALE:
        p = ROOT / s
        if p.exists():
            p.unlink()
    for d in RES.glob("drawable-*"):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()


def make_store(parts, outputs):
    save_png(parts.square(512).convert("RGB"), ROOT / "store/play/icon-512.png")
    save_png(parts.square(1024).convert("RGB"), ROOT / "store/ios/icon-1024.png")
    outputs += [ROOT / "store/play/icon-512.png", ROOT / "store/ios/icon-1024.png"]


IOS = ROOT / "mobile/ios/App/App/Assets.xcassets"
# The launch picture is a square that the launch screen scales to cover the screen (Capacitor's layout: the shorter side
# of the screen sees the middle of it). On a phone held upright the square is as tall as the screen, so the emblem's
# share of the square is its share of the screen's height: 0.34 of a 844-point screen is Android's 288dp splash icon.
IOS_SPLASH_PX = 2732
IOS_SPLASH_EMBLEM = 0.34
IOS_STALE = [  # Capacitor's default launch pictures
    "mobile/ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732-1.png",
    "mobile/ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732-2.png",
]
IOS_SPLASH_CONTENTS = """{
  "images" : [
    {
      "filename" : "splash-2732x2732.png",
      "idiom" : "universal"
    }
  ],
  "info" : {
    "author" : "xcode",
    "version" : 1
  }
}
"""


def make_ios(parts, outputs):
    """The iPhone app's icon (the App Store icon itself, one 1024 picture) and its launch picture (the flat cream with
    the emblem, as Android's splash). Only when the iOS project exists (npx cap add ios)."""
    if not IOS.is_dir():
        print("no iOS project: its icon and launch picture are not made")
        return
    icon = IOS / "AppIcon.appiconset/AppIcon-512@2x.png"
    shutil.copyfile(ROOT / "store/ios/icon-1024.png", icon)
    side = round(IOS_SPLASH_PX * IOS_SPLASH_EMBLEM)
    sheet = Image.new("RGBA", (IOS_SPLASH_PX, IOS_SPLASH_PX), parts.cream + (255,))
    at = (IOS_SPLASH_PX - side) // 2
    sheet.alpha_composite(parts.foreground(side), (at, at))
    splash = IOS / "Splash.imageset/splash-2732x2732.png"
    save_png(sheet.convert("RGB"), splash)
    write_text(IOS / "Splash.imageset/Contents.json", IOS_SPLASH_CONTENTS)
    outputs += [icon, splash, IOS / "Splash.imageset/Contents.json"]
    for s in IOS_STALE:
        p = ROOT / s
        if p.exists():
            p.unlink()


def emblem_crop(parts):
    """The emblem cropped to its ink, with a little room, on transparent (for the HTML templates)."""
    e = parts.ink_box
    pad = 12
    return parts.emblem.crop((e[0] - pad, e[1] - pad, e[2] + pad, e[3] + pad))


def fill_template(parts, name, extra=()):
    html = (HERE / name).read_text(encoding="utf-8")
    for k, v in (("CREAM", hexrgb(parts.cream)), ("GREEN", hexrgb(parts.green)), ("GOLD", hexrgb(parts.gold)), *extra):
        html = html.replace("{{%s}}" % k, v)
    assert "{{" not in html, f"{name} has a placeholder that was not filled"
    return html


def make_feature(parts, outputs):
    work = BUILD / "feature"
    work.mkdir(parents=True, exist_ok=True)
    emblem_crop(parts).save(work / "emblem.png")
    shutil.copy(ROOT / "mobile/app/assets/fonts/newsreader-latin-opsz-normal.woff2", work / "newsreader.woff2")
    write_text(work / "feature.html", fill_template(parts, "feature.template.html"))
    out = ROOT / "store/play/feature-1024x500.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["node", str(HERE / "render-feature.mjs"), str(work / "feature.html"), str(out)], check=True,
                   env=dict(os.environ, DISPLAY=""))
    img = Image.open(out)
    assert img.size == (1024, 500)
    img.convert("RGB").save(out, optimize=True)  # no transparency
    outputs.append(out)


# ---------------------------------------------------------------- the website and the app's own pages

SITE = ROOT / "site/public"


# the count of places written on the social card, for the record
CARD = {}


def make_site(parts, outputs):
    """The website's favicons, touch icon and social card, and the mark used in the site's header and the app's pages."""
    # the small icons for light pages: the rounded cream tile with its hairline edge (about a pixel where it is shown)
    save_png(parts.tile(32), SITE / "favicon-32.png")
    save_png(parts.tile(192, shown=96), SITE / "favicon-192.png")
    # the touch icon: the whole square, no transparency (the phone rounds it)
    save_png(parts.square(180).convert("RGB"), SITE / "apple-touch-icon.png")
    # favicon.svg: the same tile inside an svg (an svg cannot draw this artwork from a few shapes)
    buf = io.BytesIO()
    parts.tile(64, shown=32).save(buf, "PNG", optimize=True)
    svg = ('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 64 64" width="64" height="64">'
           '<image width="64" height="64" xlink:href="data:image/png;base64,%s"/></svg>\n' % base64.b64encode(buf.getvalue()).decode())
    write_text(SITE / "favicon.svg", svg)
    # the mark for the header of the site (shown 30 px, so 96 px for sharp screens) and for the app's start and About pages
    save_png(parts.tile(96, shown=30), SITE / "images/logo-mark.png")
    save_png(parts.tile(192, shown=96), ROOT / "mobile/app/assets/brand/icon-192.png")
    outputs += [SITE / "favicon-32.png", SITE / "favicon-192.png", SITE / "apple-touch-icon.png", SITE / "favicon.svg",
                SITE / "images/logo-mark.png", ROOT / "mobile/app/assets/brand/icon-192.png"]
    # the social card
    work = BUILD / "card"
    work.mkdir(parents=True, exist_ok=True)
    emblem_crop(parts).save(work / "emblem.png")
    shutil.copy(ROOT / "mobile/app/assets/fonts/newsreader-latin-opsz-normal.woff2", work / "newsreader.woff2")
    shutil.copy(ROOT / "mobile/app/assets/fonts/ibm-plex-sans-latin-400-normal.woff2", work / "plex-sans.woff2")
    for n in ("app-map.webp", "app-card.webp"):
        shutil.copy(SITE / "images" / n, work / n)
    # Rounded down to 1,000; scripts/app/check-counts.mjs says when it is 1% out and this is to be run again. The Milestone Society's places are not in
    # the repository: IR_CARD_LAYERS names the layers.json of the checkout that has them, the one the website is built from.
    layers = json.loads(Path(os.environ.get("IR_CARD_LAYERS", ROOT / "data/layers.json")).read_text(encoding="utf-8"))
    total = "{:,}".format(sum(layer["count"] for layer in layers) // 1000 * 1000)
    CARD["places"] = int(total.replace(",", ""))
    write_text(work / "card.html", fill_template(parts, "card.template.html", (("TOTAL", total),)))
    png = work / "card.png"
    subprocess.run(["node", str(HERE / "render-feature.mjs"), str(work / "card.html"), str(png), "1200", "630"], check=True,
                   env=dict(os.environ, DISPLAY=""))
    img = Image.open(png).convert("RGB")
    assert img.size == (1200, 630)
    img.save(SITE / "images/og.jpg", quality=88, optimize=True)
    outputs.append(SITE / "images/og.jpg")


# ---------------------------------------------------------------- the preview (build/brand/preview.png, not committed)

def masked(parts, icon_px, shape):
    """The adaptive icon masked by a shape (the middle 72 units)."""
    big = parts.composed(432)
    off = (432 - 288) // 2
    mid = big.crop((off, off, off + 288, off + 288))
    out = Image.new("RGBA", (288, 288), (0, 0, 0, 0))
    out.paste(mid, (0, 0), mask_shape(288, shape))
    return out.resize((icon_px, icon_px), Image.LANCZOS)


def themed(parts, icon_px, dark):
    bg, fg = ((34, 40, 36), (206, 226, 212)) if dark else ((205, 222, 210), (38, 58, 46))
    big = parts.monochrome(432)
    off = (432 - 288) // 2
    mid = big.crop((off, off, off + 288, off + 288))
    tinted = Image.new("RGBA", mid.size, fg + (255,))
    tinted.putalpha(mid.getchannel("A"))
    base = Image.new("RGBA", (288, 288), bg + (255,))
    base.alpha_composite(tinted)
    out = Image.new("RGBA", (288, 288), (0, 0, 0, 0))
    out.paste(base, (0, 0), mask_shape(288, "circle"))
    return out.resize((icon_px, icon_px), Image.LANCZOS)


def splash_phone(parts, w=360, h=780, ss=2):
    img = Image.new("RGBA", (w * ss, h * ss), parts.cream + (255,))
    img.alpha_composite(parts.foreground(288 * ss), ((w * ss - 288 * ss) // 2, (h * ss - 288 * ss) // 2))
    d = ImageDraw.Draw(img)  # the status bar's dark icons, as the launch theme asks
    d.text((14 * ss, 6 * ss), "12:00", fill=(30, 30, 30, 255), font=ImageFont.load_default(size=11 * ss))
    for i in range(3):
        d.rectangle(((w - 60 + i * 14) * ss, 9 * ss, (w - 50 + i * 14) * ss, 17 * ss), fill=(30, 30, 30, 255))
    d.rounded_rectangle(((w // 2 - 54) * ss, (h - 12) * ss, (w // 2 + 54) * ss, (h - 8) * ss), radius=2 * ss, fill=(30, 30, 30, 255))
    return img.convert("RGB").resize((w, h), Image.LANCZOS)


def make_preview(parts, outputs):
    W = 1760
    sheet = Image.new("RGB", (W, 1740), (214, 214, 208))
    d = ImageDraw.Draw(sheet)
    font = ImageFont.load_default(size=14)

    def label(x, yy, text):
        d.text((x, yy), text, fill=(20, 20, 20), font=font)

    def put(img, x, yy):
        img = img.convert("RGBA")
        sheet.paste(img, (x, yy), img)

    # row 1: the launcher icon under three masks, at 48, 96 and 192, on a light and on a dark wallpaper
    y = 16
    label(20, y, "launcher icon: circle, squircle, rounded square at 48, 96 and 192 px (left on light, right on dark wallpaper)")
    x = 20
    for shape in ("circle", "squircle", "rounded"):
        for px in (48, 96, 192):
            put(masked(parts, px, shape), x, y + 22)
            x += px + 12
        x += 16
    d.rectangle((x - 6, y + 18, W, y + 240), fill=(40, 52, 60))
    for shape in ("circle", "squircle"):
        for px in (48, 96):
            put(masked(parts, px, shape), x + 6, y + 22)
            x += px + 12
    # row 2: themed light and dark; the Play icon rounded; legacy icons
    y = 260
    label(20, y, "themed icon on a light and a dark tile (48, 96, 192); Play icon with rounded corners (96, 192); legacy ic_launcher and _round (48, 192)")
    x = 20
    for dark in (False, True):
        for px in (48, 96, 192):
            put(themed(parts, px, dark), x, y + 22)
            x += px + 12
    x += 16
    play = Image.open(ROOT / "store/play/icon-512.png").convert("RGBA")
    for px in (96, 192):
        out = Image.new("RGBA", (px, px), (0, 0, 0, 0))
        out.paste(play.resize((px, px), Image.LANCZOS), (0, 0), mask_shape(px, "rounded"))
        put(out, x, y + 22)
        x += px + 12
    x += 16
    for f in ("ic_launcher.png", "ic_launcher_round.png"):
        for dens in ("mdpi", "xxxhdpi"):
            put(Image.open(RES / f"mipmap-{dens}" / f), x, y + 22)
            x += (48 if dens == "mdpi" else 192) + 12
    # row 3: splash; foreground layer with the safe zone; feature graphic; themed silhouette; touch icon
    y = 500
    label(20, y, "splash (360x780 dp); foreground on the 108 grid (red: safe 66, blue: visible 72 circle); feature graphic; themed layer whole; Play icon full")
    put(splash_phone(parts), 20, y + 22)
    cell = parts.composed(432)
    dd = ImageDraw.Draw(cell)
    u = 432 / 108
    dd.rectangle((21 * u, 21 * u, 87 * u, 87 * u), outline=(255, 80, 80, 255))
    dd.ellipse((21 * u, 21 * u, 87 * u, 87 * u), outline=(255, 80, 80, 255))
    dd.ellipse((18 * u, 18 * u, 90 * u, 90 * u), outline=(80, 160, 255, 255))
    put(cell, 400, y + 22)
    put(Image.open(ROOT / "store/play/feature-1024x500.png").resize((614, 300), Image.LANCZOS), 850, y + 22)
    mono = parts.monochrome(300)
    cell2 = Image.new("RGBA", (300, 300), (34, 40, 36, 255))
    t = Image.new("RGBA", (300, 300), (206, 226, 212, 255))
    t.putalpha(mono.getchannel("A"))
    cell2.alpha_composite(t)
    put(cell2, 850, y + 340)
    put(play.resize((300, 300), Image.LANCZOS), 1170, y + 340)
    # row 4: the website at real size: the header (the mark at 30 px and 26 px beside the name), favicons in a tab strip
    y = 1180
    label(20, y, "website: header mark at 30 px (and 26 px, phone) on the page colour; favicon 16 and 32 in light and dark tab strips; touch icon 180; app start screen icon 96, About 48 (light and dark page)")
    bar = Image.new("RGB", (460, 60), (0xEC, 0xEE, 0xEA))
    bd = ImageDraw.Draw(bar)
    mark = Image.open(SITE / "images/logo-mark.png").convert("RGBA")
    m30 = mark.resize((30, 30), Image.LANCZOS)
    bar.paste(m30, (20, 15), m30)
    serif = ImageFont.load_default(size=22)
    bd.text((60, 17), "Interesting Rocks", fill=(0x1f, 0x26, 0x22), font=serif)
    m26 = mark.resize((26, 26), Image.LANCZOS)
    bar.paste(m26, (300, 17), m26)
    bd.text((334, 19), "Interesting", fill=(0x1f, 0x26, 0x22), font=ImageFont.load_default(size=18))
    bd.line((0, 59, 460, 59), fill=(200, 204, 198))
    sheet.paste(bar, (20, y + 22))
    fav = Image.open(SITE / "favicon-32.png").convert("RGBA")
    for i, (tabbg, txt) in enumerate((((222, 225, 230), (30, 30, 30)), ((53, 54, 58), (230, 230, 230)))):
        tab = Image.new("RGB", (260, 40), tabbg)
        td = ImageDraw.Draw(tab)
        f16 = fav.resize((16, 16), Image.LANCZOS)
        tab.paste(f16, (12, 12), f16)
        tab.paste(fav, (200, 4), fav)
        td.text((36, 12), "Interesting Rocks", fill=txt, font=font)
        sheet.paste(tab, (500, y + 22 + i * 46))
    put(Image.open(SITE / "apple-touch-icon.png"), 780, y + 22)
    app = Image.open(ROOT / "mobile/app/assets/brand/icon-192.png").convert("RGBA")
    for i, pagebg in enumerate(((0xEC, 0xEE, 0xEA), (0x15, 0x19, 0x17))):
        page = Image.new("RGB", (180, 180), pagebg)
        a96 = app.resize((96, 96), Image.LANCZOS)
        a48 = app.resize((48, 48), Image.LANCZOS)
        page.paste(a96, (10, 10), a96)
        page.paste(a48, (120, 120), a48)
        sheet.paste(page, (980 + i * 190, y + 22))
    # the social card
    card = Image.open(SITE / "images/og.jpg").resize((600, 315), Image.LANCZOS)
    label(20, y + 220, "social card (og.jpg, 1200x630, shown at half size)")
    sheet.paste(card, (20, y + 242))
    BUILD.mkdir(parents=True, exist_ok=True)
    sheet.save(BUILD / "preview.png")


# ---------------------------------------------------------------- the record

def write_record(outputs):
    rec = {
        "note": "Written by make-icons.py. brand.test.mjs fails when the source or the script changed and the outputs were not made again.",
        "source": {"file": "scripts/app/brand/logo-simple-source.jpg", "sha256": sha256(SRC)},
        "cardPlaces": CARD["places"],
        "scripts": {
            f"scripts/app/brand/{n}": sha256(HERE / n)
            for n in ("make-icons.py", "render-feature.mjs", "feature.template.html", "card.template.html")
        },
        "outputs": {
            str(p.relative_to(ROOT)): sha256(p) for p in sorted(set(outputs)) if p.exists()
        },
    }
    (HERE / "brand-record.json").write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")


def main():
    parts = Parts()
    ext = parts.square_extent()
    print("cream", hexrgb(parts.cream), "green", hexrgb(parts.green), "gold", hexrgb(parts.gold),
          "lens", tuple(round(v) for v in parts.parts["lens"]))
    print("adaptive: scale %.4f, rocks and glass reach %.1f, handle %.1f units from the middle; emblem %.0f%% of the visible 72"
          % (parts.scale, parts.rock_radius, parts.handle_radius, 100 * parts.emblem_share()))
    print("square: emblem box", ext, "mass", tuple(round(v) for v in parts.mass), "box centre", tuple(round(v) for v in parts.box_centre))
    outputs = []
    make_android(parts, outputs)
    make_store(parts, outputs)
    make_ios(parts, outputs)
    make_feature(parts, outputs)
    make_site(parts, outputs)
    make_preview(parts, outputs)
    write_record(outputs)
    print("done:", len(outputs), "files")


if __name__ == "__main__":
    sys.exit(main())
