# Interesting Rocks: the logo and the icons made from it

`logo-simple-source.jpg` is the logo as the owner supplied it on 9 December 2026 (2048 by 2048: a cream rounded square
on white; in it a stack of angular rocks in dark green with thin gold lines, and a magnifying glass over the stack with
a gold double ring, the rocks showing through the lens, and a handle outlined in green with gold stripes). It replaced
the first logo the same day (a dark green badge with a gold frame, rays and a flag), at the owner's word: "Simpler logo
for everywhere but lose some of the margin." Everything below is made from it by one script, and the outputs are
committed.

```
python3 -I scripts/app/brand/make-icons.py      # about 10 seconds; needs Python 3 with Pillow, numpy and scipy, and node
node --test scripts/app/brand/brand.test.mjs     # ST-BRAND: sizes, no transparency, the cream, the hash record
```

How it adapts the logo: the JPEG's very slightly uneven cream is keyed to one measured cream (`#F5F2E9`) with a soft
edge and the ink is unmixed from it, so every picture is the flat cream plus the emblem with no seam or halo; only the
emblem's own box is taken, so the white corners of the supplied picture never appear. "Lose some of the margin": in the
source the emblem spans 62% of the width (a fifth of the picture is empty on every side); here it is drawn larger:

- where the whole square is shown (the Play and App Store icons, the touch icon, the favicons, the header mark and the
  app's own pages) it spans 80% of the width, optically centred: a third of the way from the centre of its box towards
  the centre of its mass, because the thin handle sticks out to the lower right and the rocks are heaviest at their foot;
- on Android's adaptive icon it is as large as keeps the rocks and the glass within 34 units of the middle of the
  108-unit canvas and the end of the handle within 35.4 (a round mask shows 36), which is 79% of the visible 72 units;
  the splash screen uses the same layer at 288dp.

The themed layer (Android 13 and later) is a white silhouette cut from the logo itself: the rocks solid (thinned a
little so the cream gaps between them stay open), the double ring as one ring, the handle solid, a clear gap round the
ring and the handle, and the glass empty. The small tiles for light pages (favicons, the website's header mark, the
icon on the app's start screen and About page) are the cream rounded square edged with a hairline of the dark green at
30% (about one pixel where each is shown), so the light cream holds together on the website's and the app's light grey
page instead of floating as a pale blob.

| Output | What it is for |
| --- | --- |
| `store/play/icon-512.png` | Google Play listing icon, 512 by 512, full square: the cream with the emblem at 80% (Play rounds the corners) |
| `store/play/feature-1024x500.png` | Play feature graphic: the emblem on the cream and the name in the dark green, set in Newsreader (the app's heading font), with two gold rules |
| `store/ios/icon-1024.png` | The App Store icon, 1024 by 1024, full square as the Play icon, no transparency |
| `mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png` | The iPhone app's icon: the same picture as the App Store icon (Xcode 14 and later make every smaller size from one 1024 picture) |
| `mobile/ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732.png` and its `Contents.json` | The iPhone launch picture: the flat cream with the emblem in the middle at 0.34 of the square, which the launch screen scales to cover the screen (on an upright phone the emblem is then about Android's 288dp); `LaunchScreen.storyboard` has the same cream behind it. Made only when `mobile/ios` exists; Capacitor's two other default pictures are removed |
| `mobile/android/app/src/main/res/mipmap-*/ic_launcher_foreground.png` | Adaptive icon foreground, 108 units at 108, 162, 216, 324 and 432 px |
| `mobile/android/app/src/main/res/mipmap-*/ic_launcher_monochrome.png` | Themed icon layer (Android 13 and later), white on transparent, same sizes |
| `mobile/android/app/src/main/res/mipmap-*/ic_launcher.png`, `ic_launcher_round.png` | Legacy launcher icons (before Android 8) at 48, 72, 96, 144 and 192 px: rounded square and circle |
| `mobile/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher*.xml` | The adaptive icon: background colour, foreground and monochrome layers |
| `mobile/android/app/src/main/res/values/ic_launcher_background.xml` | The adaptive background, the flat cream as a colour |
| `mobile/android/app/src/main/res/drawable/splash.xml`, `splash_icon.xml`, `drawable-nodpi/splash_emblem.png` | The splash screen: the flat cream with the icon (window background before Android 12; `values/styles.xml` points the Android 12 splash at the same colour and icon, and gives the system bars dark icons over the cream) |
| `site/public/favicon-32.png`, `favicon-192.png`, `favicon.svg` | The website's favicons: the cream rounded tile with its hairline edge; the svg holds the same picture |
| `site/public/apple-touch-icon.png` | The website's touch icon, 180 by 180, the full square, no transparency |
| `site/public/images/og.jpg` | The website's social card, 1200 by 630 (`card.template.html`: the emblem on the cream, the name in the dark green, the place count rounded down to 5,000, two phone screenshots). Made with `IR_CARD_LAYERS` set to the `data/layers.json` that has every layer; raise `v` in `site/app/pages/index.vue` when it changes, because Facebook keeps a picture by its address |
| `site/public/images/logo-mark.png` | The mark in the website's header (shown 30 px, made at 96): the tile |
| `mobile/app/assets/brand/icon-192.png` | The tile for the app's start screen (96 px) and About page (48 px) |
| `brand-record.json` | SHA-256 of the source, of the scripts and of every output; `brand.test.mjs` fails when the source or a script changed and the outputs were not made again |
| `build/brand/preview.png` (not committed) | A sheet to look at: the launcher icon under a circle, a squircle and a rounded square, the themed icon, the Play icon, legacy icons, the splash, the feature graphic, the website's header mark and favicons at their real sizes, the app's own icon, the social card |

`render-feature.mjs` draws the feature graphic and the social card from their templates with headless Chromium
(Playwright from `mobile/node_modules`, no display). The make script also removes the build tool's default art (the
teal grid launcher background, the Android-robot foreground vector and Capacitor's splash pictures).

The small single-colour notification icon belongs to the alerts plugin and is not made here.
