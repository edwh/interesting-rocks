#!/usr/bin/env python3
"""Make every icon and store picture of Interesting Rocks from the owner's logo.

Run from anywhere:   python3 -I scripts/app/brand/make-icons.py

Reads scripts/app/brand/logo-source.jpg (the logo as supplied: a dark green badge on white with a gold frame, and in
the middle a stack of rocks with a flag, a ring, rays and a magnifying glass) and writes everything listed in
README.md. Needs Python 3 with Pillow, numpy and scipy, and node (for the feature graphic, rendered by
render-feature.mjs with headless Chromium from mobile/node_modules). Nothing is downloaded.

How the logo is taken apart (all in the badge's own pixels, 1532 by 1532 after the crop):
  * The badge is cropped out of the white. The white outside its rounded corners is found by flood fill and replaced.
  * The JPEG's green is slightly uneven. Everything near the background green is treated as "no ink": alpha is a soft
    function of the colour distance from the measured green (one number, GREEN), and the colour of the ink is
    unmixed from the green, so the logo becomes one flat green plus a transparent ink layer. Putting the ink over
    exactly GREEN again gives the clean full square (no seam anywhere); the ink layer alone, without the frame,
    is the foreground of the Android adaptive icon.
  * The frame is dropped from the ink layer by connected components: the pieces that come close to the badge's edge.
  * The themed (monochrome) layer is the rocks and the glass as one white silhouette on transparent; the ring, the rays and the flag are
    left out, and the lens glass is a hole.
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont
from scipy import ndimage as ndi
from scipy.spatial import ConvexHull

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
SRC = HERE / "logo-source.jpg"
RES = ROOT / "mobile/android/app/src/main/res"
BUILD = ROOT / "build/brand"

DENSITIES = {  # name: (legacy icon px, adaptive layer px)
    "mdpi": (48, 108),
    "hdpi": (72, 162),
    "xhdpi": (96, 216),
    "xxhdpi": (144, 324),
    "xxxhdpi": (192, 432),
}

# The adaptive icon: 108 units square, the middle 66 always shown, the visible circle is 72 across.
# The rocks and the glass are scaled as large as the limits below allow; the rays run a little outside the safe middle.
SAFE = 66.0
ROCK_RADIUS = 34.5  # how far from the middle the rocks and the glass may reach (the safe circle is 33, the visible one 36)
EMBLEM_RADIUS = 39.0  # the rays and the flag may reach a little past the visible circle
# Where the rocks and the glass are in the cropped badge (x0, y0, x1, y1), read off the source once; the checks below
# fail loudly if the source changes so that this is no longer true.
ROCKS_BOX = (292, 384, 1282, 1277)
# Points inside the pieces that make the themed silhouette (cropped-badge pixels); the labels there are looked up.
MONO_SEEDS = [
    (748, 459), (748, 612), (748, 731), (595, 834), (680, 893), (748, 1089), (408, 1191), (629, 1217),  # rocks
    (1050, 1200),  # the rock under the handle
    (820, 820), (1174, 1174), (1251, 1254), (1058, 1033), (1077, 1075),  # lens rim, handle, end cap, collars
]
MONO_HOLE_SEED = (919, 919)  # the glass
MONO_ROCK_SEEDS = MONO_SEEDS[:9]


def enclosing_circle(pts):
    """A circle round a set of points, (centre, radius), within a pixel of the smallest (Badoiu-Clarkson: the centre
    steps towards the farthest point of the convex hull, by ever smaller steps); the radius is the true farthest point."""
    h = pts[ConvexHull(pts).vertices]
    c = h.mean(axis=0)
    for i in range(1, 6001):
        far = h[np.hypot(h[:, 0] - c[0], h[:, 1] - c[1]).argmax()]
        c = c + (far - c) / (i + 1)
    return (float(c[0]), float(c[1])), float(np.hypot(h[:, 0] - c[0], h[:, 1] - c[1]).max())


def sha256(path):
    h = hashlib.sha256()
    h.update(Path(path).read_bytes())
    return h.hexdigest()


# ---------------------------------------------------------------- taking the logo apart

def load_source():
    src = Image.open(SRC).convert("RGB")
    arr = np.asarray(src).astype(int)
    ys, xs = np.where(arr.sum(2) < 600)  # not white
    box = (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)
    assert box[2] - box[0] == box[3] - box[1] and 1500 < box[2] - box[0] < 1560, f"badge not found: {box}"
    return src.crop(box)


def measure_green(a):
    n = a.shape[0]
    strips = [a[500:1000, 8:40], a[500:1000, n - 40:n - 8], a[8:40, 500:1000], a[n - 40:n - 8, 500:1000]]
    px = np.concatenate([s.reshape(-1, 3) for s in strips])
    return np.median(px, axis=0)


def take_apart():
    """Returns dict: green (rgb tuple), size, ink (float array h,w,4: rgb 0..255 unmixed, alpha 0..1, frame included,
    outside corners cleared), emblem (the same without the frame), labels (components), mono (alpha 0..1)."""
    badge = load_source()
    a = np.asarray(badge).astype(float)
    n = a.shape[0]
    green = measure_green(a)
    gold = None
    dist = np.sqrt(((a - green) ** 2).sum(2))
    alpha = np.clip((dist - 14) / (44 - 14), 0, 1)
    # the white outside the rounded corners: connected to the crop's corners
    light = a.min(2) > 110
    lab, _ = ndi.label(light)
    outside = np.zeros_like(light)
    for y, x in ((0, 0), (0, n - 1), (n - 1, 0), (n - 1, n - 1)):
        assert lab[y, x] > 0, "a corner of the badge crop is not white"
        outside |= lab == lab[y, x]
    outside = ndi.binary_dilation(outside, iterations=5)
    outside_soft = ndi.gaussian_filter(outside.astype(float), 1.2)
    alpha = alpha * (1 - np.clip(outside_soft * 1.5, 0, 1))
    # unmix the ink colour from the green
    safe_a = np.maximum(alpha, 1e-3)[..., None]
    col = np.clip(green + (a - green) / safe_a, 0, 255)
    col = np.where(alpha[..., None] > 0.02, col, green)
    ink = np.dstack([col, alpha])
    # components of the clearly-inked pixels
    solid = (dist > 27) & ~outside
    labels, count = ndi.label(solid, structure=np.ones((3, 3)))
    yy, xx = np.indices(solid.shape)
    centre = n / 2
    radius = np.hypot(xx - centre, yy - centre)
    keep = np.zeros(count + 1, bool)
    for i, sl in enumerate(ndi.find_objects(labels), 1):
        m = labels[sl] == i
        if m.sum() >= 30 and radius[sl][m].min() < 600:  # the frame never comes closer than 635 to the centre
            keep[i] = True
    emblem_mask = keep[labels]
    emblem_mask = ndi.binary_dilation(emblem_mask, iterations=7)
    emblem = ink.copy()
    emblem[..., 3] = ink[..., 3] * ndi.gaussian_filter(emblem_mask.astype(float), 1.0).clip(0, 1) ** 0.5
    # gold of the frame, for the lettering
    top = a[60:110, 600:900].reshape(-1, 3)
    gold = tuple(int(v) for v in np.median(top[np.sqrt(((top - green) ** 2).sum(1)) > 150], axis=0))
    # the themed silhouette
    rock_labels = set()
    want = set()
    for (x, y) in MONO_SEEDS:
        window = labels[y - 25:y + 25, x - 25:x + 25]
        vals = window[window > 0]
        assert vals.size, f"no ink near seed {(x, y)}"
        l = int(np.bincount(vals).argmax())
        want.add(l)
        if (x, y) in MONO_ROCK_SEEDS:
            rock_labels.add(l)
    hole = labels[MONO_HOLE_SEED[1], MONO_HOLE_SEED[0]]
    assert hole and hole not in want, "the lens glass is not a piece of its own"
    mono = np.isin(labels, list(want))
    return dict(green=tuple(int(round(v)) for v in green), gold=gold, size=n, ink=ink, emblem=emblem, mono=mono,
                labels=labels, solid=solid, rocks=rock_labels)


# ---------------------------------------------------------------- composing

def to_image(arr_rgba):
    return Image.fromarray(np.clip(arr_rgba + 0.5, 0, 255).astype(np.uint8), "RGBA") if arr_rgba.dtype != np.uint8 else Image.fromarray(arr_rgba, "RGBA")


def ink_image(ink):
    out = np.dstack([ink[..., :3], ink[..., 3] * 255])
    return to_image(out)


def over(fg, rgb):
    bg = Image.new("RGBA", fg.size, tuple(rgb) + (255,))
    bg.alpha_composite(fg)
    return bg.convert("RGB")


def resized(img, size):
    """Resize with the colour weighted by alpha (no dark or green fringe on soft edges)."""
    if img.mode == "RGBA":
        return img.convert("RGBa").resize(size, Image.LANCZOS).convert("RGBA")
    return img.resize(size, Image.LANCZOS)


class Parts:
    def __init__(self):
        p = take_apart()
        self.green = p["green"]
        self.gold = p["gold"]
        self.size = p["size"]
        self.square_full = over(ink_image(p["ink"]), self.green)  # flat green + all the ink: the clean full square
        self.emblem = ink_image(p["emblem"])
        mono = p["mono"]
        # the silhouette: white where the pieces are, soft by a little blur, the glass stays a hole
        m = ndi.gaussian_filter(mono.astype(float), 1.2).clip(0, 1)
        white = np.dstack([np.full(m.shape + (3,), 255.0), m * 255])
        self.mono = to_image(white)
        self.parts = p
        # the extent of the emblem (rays, flag, rocks, glass) and of the rocks and the glass, in badge pixels
        ys, xs = np.where(np.asarray(self.emblem)[..., 3] > 40)
        self.emblem_box = (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)
        self._check()
        # scale and place: units of the 108 grid per badge pixel, the largest for which the rocks and the glass sit inside
        # the safe middle (the 66 square and, for a round mask, within ROCK_RADIUS of the centre) and the whole emblem,
        # rays and flag included, stays within EMBLEM_RADIUS (the visible circle is 36, so only ray tips may be cut).
        pts = self._rock_points()
        eh = np.column_stack([xs, ys]).astype(float)
        eh = eh[ConvexHull(eh).vertices]
        rh = pts[ConvexHull(pts).vertices]
        best = None
        (ex, ey), _ = enclosing_circle(rh)
        for s in np.arange(0.0640, 0.0500, -0.0002):
            for dx in np.arange(-6, 6.01, 0.5):
                for dy in np.arange(-6, 6.01, 0.5):
                    o = np.array([54 + dx - ex * s, 54 + dy - ey * s])
                    ru = rh * s + o
                    eu = eh * s + o
                    if (ru.min() >= 54 - SAFE / 2 and ru.max() <= 54 + SAFE / 2
                            and np.hypot(ru[:, 0] - 54, ru[:, 1] - 54).max() <= ROCK_RADIUS
                            and np.hypot(eu[:, 0] - 54, eu[:, 1] - 54).max() <= EMBLEM_RADIUS):
                        er = np.hypot(eu[:, 0] - 54, eu[:, 1] - 54).max()
                        if best is None or er < best[0]:
                            best = (er, o)
            if best:
                self.scale = float(s)
                self.origin = (float(best[1][0]), float(best[1][1]))
                break
        assert best, "the logo cannot be placed in the safe middle"
        self._check_safe(pts)

    def _rock_points(self):
        labels = self.parts["labels"]
        pick = list(self.parts["rocks"]) + [labels[1174, 1174], labels[1251, 1254], labels[820, 820], labels[919, 919]]
        m = np.isin(labels, pick) | (labels == labels[919, 919])
        ys, xs = np.where(m)
        return np.column_stack([xs, ys]).astype(float)

    def _check(self):
        e = self.emblem_box
        n = self.size
        assert e[0] > 150 and e[1] > 150 and e[2] < n - 150 and e[3] < n - 150, f"the emblem reaches the frame: {e}"
        alpha = np.asarray(self.emblem)[..., 3]
        # the rocks and the glass lie inside ROCKS_BOX
        ys, xs = np.where(np.isin(self.parts["labels"], list(self.parts["rocks"]) + [self.parts["labels"][1174, 1174]]))
        assert xs.min() >= ROCKS_BOX[0] - 8 and xs.max() <= ROCKS_BOX[2] + 8, (xs.min(), xs.max())
        assert ys.min() >= ROCKS_BOX[1] - 8 and ys.max() <= ROCKS_BOX[3] + 8, (ys.min(), ys.max())
        # nothing of the frame is left in the emblem: no ink in the outer ring of the badge
        yy, xx = np.indices(alpha.shape)
        edge = np.minimum(np.minimum(xx, yy), np.minimum(n - 1 - xx, n - 1 - yy))
        assert alpha[edge < 150].max() < 5, "some of the frame is left in the emblem"

    def _check_safe(self, pts):
        u = pts * self.scale + np.array(self.origin)
        r = np.hypot(u[:, 0] - 54, u[:, 1] - 54).max()
        assert r <= ROCK_RADIUS + 0.01, f"the rocks reach {r:.1f} from the middle, the limit is {ROCK_RADIUS}"
        self.rock_radius = r

    # the layer: a 108-unit canvas of px by px pixels carrying the ink (or the silhouette)
    def layer(self, px, source):
        unit = px / 108.0
        s = self.scale * unit
        w, h = round(self.size * s), round(self.size * s)
        img = resized(source, (w, h))
        canvas = Image.new("RGBA", (px, px), (0, 0, 0, 0))
        canvas.alpha_composite(img, (round(self.origin[0] * unit), round(self.origin[1] * unit))) if True else None
        return canvas

    def foreground(self, px):
        return self.layer(px, self.emblem)

    def monochrome(self, px):
        return self.layer(px, self.mono)

    def background(self, px):
        return Image.new("RGBA", (px, px), self.green + (255,))

    def composed(self, px):
        """Background + foreground: the whole 108 canvas (what a launcher masks)."""
        img = self.background(px)
        img.alpha_composite(self.foreground(px))
        return img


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
        arr = ((u ** 4 + v ** 4) <= 1).astype(np.uint8) * 255
        m = Image.fromarray(arr, "L")
    else:
        raise ValueError(shape)
    return m.resize((size, size), Image.LANCZOS)


def legacy(parts, px, shape):
    """A legacy launcher icon: the middle 72 of the 108 canvas, masked."""
    big = parts.composed(px * 4 * 108 // 72)  # supersampled, then the middle 72 units
    off = (big.width - px * 4) // 2
    mid = big.crop((off, off, off + px * 4, off + px * 4)).resize((px, px), Image.LANCZOS)
    out = Image.new("RGBA", (px, px), (0, 0, 0, 0))
    out.paste(mid, (0, 0), mask_shape(px, shape))
    return out


def save_png(img, path, **kw):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, optimize=True, **kw)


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
<!-- What the app shows while it starts: the flat green with the icon. Used as the window background before Android 12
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


def write_text(path, text):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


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
    hexv = "%02X%02X%02X" % parts.green
    write_text(RES / "values/ic_launcher_background.xml", BACKGROUND_XML.format(hex=hexv))
    outputs.append(RES / "values/ic_launcher_background.xml")
    # the splash screen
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
    sq = parts.square_full
    play = resized(sq, (512, 512)).convert("RGB")
    save_png(play, ROOT / "store/play/icon-512.png")
    ios = resized(sq, (1024, 1024)).convert("RGB")
    save_png(ios, ROOT / "store/ios/icon-1024.png")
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
    """The iPhone app's icon (the App Store icon itself, one 1024 picture) and its launch picture (the flat green with
    the emblem, as Android's splash). Only when the iOS project exists (npx cap add ios)."""
    if not IOS.is_dir():
        print("no iOS project: its icon and launch picture are not made")
        return
    icon = IOS / "AppIcon.appiconset/AppIcon-512@2x.png"
    shutil.copyfile(ROOT / "store/ios/icon-1024.png", icon)
    side = round(IOS_SPLASH_PX * IOS_SPLASH_EMBLEM)
    sheet = Image.new("RGBA", (IOS_SPLASH_PX, IOS_SPLASH_PX), parts.green + (255,))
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


def make_feature(parts, outputs):
    work = BUILD / "feature"
    work.mkdir(parents=True, exist_ok=True)
    # the middle of the logo: the emblem cropped to its own box, on transparent
    e = parts.emblem_box
    pad = 20
    emb = parts.emblem.crop((e[0] - pad, e[1] - pad, e[2] + pad, e[3] + pad))
    emb.save(work / "emblem.png")
    shutil.copy(ROOT / "mobile/app/assets/fonts/newsreader-latin-opsz-normal.woff2", work / "newsreader.woff2")
    html = (HERE / "feature.template.html").read_text(encoding="utf-8")
    html = html.replace("{{GREEN}}", "#%02X%02X%02X" % parts.green).replace("{{GOLD}}", "#%02X%02X%02X" % parts.gold)
    write_text(work / "feature.html", html)
    out = ROOT / "store/play/feature-1024x500.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, DISPLAY="")
    subprocess.run(["node", str(HERE / "render-feature.mjs"), str(work / "feature.html"), str(out)], check=True, env=env)
    img = Image.open(out)
    assert img.size == (1024, 500)
    img.convert("RGB").save(out, optimize=True)  # no transparency
    outputs.append(out)


# ---------------------------------------------------------------- the website and the app's own pages

SITE = ROOT / "site/public"


def make_site(parts, outputs):
    """The website's favicons, touch icon and social card, and the mark used in the site's header and the app's pages."""
    # the small icons: the launcher composition (green rounded square, the rocks and the glass), clear at 32 px
    save_png(legacy(parts, 32, "rounded"), SITE / "favicon-32.png")
    save_png(legacy(parts, 192, "rounded"), SITE / "favicon-192.png")
    # the touch icon: the whole badge, full square, no transparency (the phone rounds it)
    save_png(resized(parts.square_full, (180, 180)).convert("RGB"), SITE / "apple-touch-icon.png")
    # favicon.svg: the same small icon inside an svg (an svg cannot draw this artwork from a few shapes)
    import base64
    import io
    buf = io.BytesIO()
    legacy(parts, 64, "rounded").save(buf, "PNG", optimize=True)
    svg = ('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 64 64" width="64" height="64">'
           '<image width="64" height="64" xlink:href="data:image/png;base64,%s"/></svg>\n' % base64.b64encode(buf.getvalue()).decode())
    write_text(SITE / "favicon.svg", svg)
    # the mark for the header of the site (shown 30 px, so 96 px for sharp screens) and for the app's start and About pages
    save_png(legacy(parts, 96, "rounded"), SITE / "images/logo-mark.png")
    save_png(legacy(parts, 192, "rounded"), ROOT / "mobile/app/assets/brand/icon-192.png")
    outputs += [SITE / "favicon-32.png", SITE / "favicon-192.png", SITE / "apple-touch-icon.png", SITE / "favicon.svg",
                SITE / "images/logo-mark.png", ROOT / "mobile/app/assets/brand/icon-192.png"]
    # the social card
    work = BUILD / "card"
    work.mkdir(parents=True, exist_ok=True)
    e = parts.emblem_box
    pad = 20
    parts.emblem.crop((e[0] - pad, e[1] - pad, e[2] + pad, e[3] + pad)).save(work / "emblem.png")
    shutil.copy(ROOT / "mobile/app/assets/fonts/newsreader-latin-opsz-normal.woff2", work / "newsreader.woff2")
    shutil.copy(ROOT / "mobile/app/assets/fonts/ibm-plex-sans-latin-400-normal.woff2", work / "plex-sans.woff2")
    for n in ("app-map.webp", "app-card.webp"):
        shutil.copy(SITE / "images" / n, work / n)
    layers = json.loads((ROOT / "data/layers.json").read_text(encoding="utf-8"))
    total = "{:,}".format(sum(layer["count"] for layer in layers))
    dark = tuple(int(c * 0.62) for c in parts.green)
    html = (HERE / "card.template.html").read_text(encoding="utf-8")
    html = (html.replace("{{GREEN}}", "#%02X%02X%02X" % parts.green).replace("{{GOLD}}", "#%02X%02X%02X" % parts.gold)
            .replace("{{DARK}}", "#%02X%02X%02X" % dark).replace("{{TOTAL}}", total))
    write_text(work / "card.html", html)
    png = work / "card.png"
    subprocess.run(["node", str(HERE / "render-feature.mjs"), str(work / "card.html"), str(png), "1200", "630"], check=True,
                   env=dict(os.environ, DISPLAY=""))
    img = Image.open(png).convert("RGB")
    assert img.size == (1200, 630)
    img.save(SITE / "images/og.jpg", quality=88, optimize=True)
    outputs.append(SITE / "images/og.jpg")


# ---------------------------------------------------------------- the preview (build/brand/preview.png, not committed)

def tile(parts, icon_px, shape, bg=(236, 236, 232)):
    """The adaptive icon masked by a shape, on a light tile."""
    big = parts.composed(432)
    off = (432 - 288) // 2
    mid = big.crop((off, off, off + 288, off + 288))
    m = mask_shape(288, shape)
    out = Image.new("RGBA", (288, 288), (0, 0, 0, 0))
    out.paste(mid, (0, 0), m)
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
    img = Image.new("RGBA", (w * ss, h * ss), parts.green + (255,))
    ic = parts.foreground(288 * ss)
    img.alpha_composite(ic, ((w * ss - 288 * ss) // 2, (h * ss - 288 * ss) // 2))
    return img.convert("RGB").resize((w, h), Image.LANCZOS)


def make_preview(parts, outputs):
    W = 1700
    sheet = Image.new("RGB", (W, 1500), (214, 214, 208))
    d = ImageDraw.Draw(sheet)
    font = ImageFont.load_default()
    y = 20

    def label(x, yy, text):
        d.text((x, yy), text, fill=(20, 20, 20), font=font)

    # row 1: launcher icon under three masks, at 48 and 192
    x = 20
    for shape in ("circle", "squircle", "rounded"):
        for px in (48, 96, 192):
            t = tile(parts, px, shape)
            sheet.paste(t, (x, y + 14), t)
            x += px + 14
        x += 20
    label(20, y, "launcher icon: circle, squircle, rounded square at 48, 96 and 192 px")
    # row 2: themed light/dark, play icon rounded, legacy icons
    y = 270
    label(20, y, "themed icon on light and dark tile (48, 96, 192); Play icon with rounded corners (96, 192); legacy ic_launcher and _round at 48 and 192")
    x = 20
    for dark in (False, True):
        for px in (48, 96, 192):
            t = themed(parts, px, dark)
            sheet.paste(t, (x, y + 14), t)
            x += px + 14
    x += 20
    play = Image.open(ROOT / "store/play/icon-512.png").convert("RGBA")
    for px in (96, 192):
        p = play.resize((px, px), Image.LANCZOS)
        out = Image.new("RGBA", (px, px), (0, 0, 0, 0))
        out.paste(p, (0, 0), mask_shape(px, "rounded"))
        sheet.paste(out, (x, y + 14), out)
        x += px + 14
    x += 20
    for shape in ("rounded", "circle"):
        for px in (48, 192):
            t = Image.open(RES / f"mipmap-{'mdpi' if px == 48 else 'xxxhdpi'}" / ("ic_launcher.png" if shape == "rounded" else "ic_launcher_round.png"))
            sheet.paste(t, (x, y + 14), t)
            x += px + 14
    # row 3: the splash at phone proportions, the feature graphic, the foreground layer on its own, the full square
    y = 520
    label(20, y, "splash at phone proportions (360x780 dp); feature graphic; foreground layer (108 grid, safe 66 marked); themed silhouette")
    sp = splash_phone(parts)
    sheet.paste(sp, (20, y + 14))
    fg = Image.open(RES / "drawable-nodpi/splash_emblem.png").resize((432, 432), Image.LANCZOS)
    cell = Image.new("RGBA", (432, 432), parts.green + (255,))
    cell.alpha_composite(fg)
    dd = ImageDraw.Draw(cell)
    u = 432 / 108
    dd.rectangle((21 * u, 21 * u, 87 * u, 87 * u), outline=(255, 80, 80, 255))
    dd.ellipse((18 * u, 18 * u, 90 * u, 90 * u), outline=(80, 160, 255, 255))
    sheet.paste(cell.convert("RGB"), (400, y + 14))
    feat = Image.open(ROOT / "store/play/feature-1024x500.png").convert("RGB")
    sheet.paste(feat.resize((614, 300), Image.LANCZOS), (860, y + 14))
    mono = parts.monochrome(432)
    cell2 = Image.new("RGBA", (432, 432), (34, 40, 36, 255))
    tinted = Image.new("RGBA", (432, 432), (206, 226, 212, 255))
    tinted.putalpha(mono.getchannel("A"))
    cell2.alpha_composite(tinted)
    sheet.paste(cell2.convert("RGB"), (860, y + 14 + 320))
    full = parts.square_full.resize((300, 300), Image.LANCZOS)
    sheet.paste(full, (400, y + 14 + 450))
    BUILD.mkdir(parents=True, exist_ok=True)
    sheet.save(BUILD / "preview.png")


# ---------------------------------------------------------------- the record

def write_record(outputs):
    rec = {
        "note": "Written by make-icons.py. brand.test.mjs fails when the source or the script changed and the outputs were not made again.",
        "source": {"file": "scripts/app/brand/logo-source.jpg", "sha256": sha256(SRC)},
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
    print("green", "#%02X%02X%02X" % parts.green, "gold", "#%02X%02X%02X" % parts.gold, "emblem box", parts.emblem_box,
          "scale", round(parts.scale, 4))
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
