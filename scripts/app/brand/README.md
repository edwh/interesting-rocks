# Interesting Rocks: the logo and the icons made from it

`logo-source.jpg` is the logo as the owner supplied it (2048 by 2048: a dark green rounded badge on white, a gold
double-line frame, and in the middle a stack of rocks with a flag, a ring, rays and a magnifying glass). Everything
below is made from it by one script, and the outputs are committed.

```
python3 -I scripts/app/brand/make-icons.py      # about 10 seconds; needs Python 3 with Pillow, numpy and scipy, and node
node --test scripts/app/brand/brand.test.mjs     # ST-BRAND: sizes, no transparency, the green, the hash record
```

How it adapts the logo: the badge is cropped out of the white; the JPEG's uneven green is keyed to one measured green
(`#163223`) with a soft edge and the ink is unmixed from it, so the full square is flat green plus ink with no seam
and the rounded corners are filled with the same green; the frame is dropped from the ink by connected components to
make the foreground layer; the rocks and the glass are scaled to sit inside the 66-unit safe middle of the 108-unit
adaptive canvas (the rays and the flag may run a little outside it). The themed layer is a white silhouette of the
rocks and the magnifying glass cut from the logo itself (the ring, rays and flag are left out, the lens glass is a
hole); the project's cairn drawing in `core/src/icons` was not needed.

| Output | What it is for |
| --- | --- |
| `store/play/icon-512.png` | Google Play listing icon, 512 by 512, full square with the gold frame (Play rounds the corners) |
| `store/play/feature-1024x500.png` | Play feature graphic: the middle of the logo and the name in gold, set in Newsreader (the app's heading font) |
| `store/ios/icon-1024.png` | The App Store icon, 1024 by 1024, full square, no transparency |
| `mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png` | The iPhone app's icon: the same picture as the App Store icon (Xcode 14 and later make every smaller size from one 1024 picture) |
| `mobile/ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732.png` and its `Contents.json` | The iPhone launch picture: the flat green with the emblem in the middle at 0.34 of the square, which the launch screen scales to cover the screen (on an upright phone the emblem is then about Android's 288dp); `LaunchScreen.storyboard` has the same green behind it. Made only when `mobile/ios` exists; Capacitor's two other default pictures are removed |
| `mobile/android/app/src/main/res/mipmap-*/ic_launcher_foreground.png` | Adaptive icon foreground, 108 units at 108, 162, 216, 324 and 432 px |
| `mobile/android/app/src/main/res/mipmap-*/ic_launcher_monochrome.png` | Themed icon layer (Android 13 and later), white on transparent, same sizes |
| `mobile/android/app/src/main/res/mipmap-*/ic_launcher.png`, `ic_launcher_round.png` | Legacy launcher icons (before Android 8) at 48, 72, 96, 144 and 192 px: rounded square and circle |
| `mobile/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher*.xml` | The adaptive icon: background colour, foreground and monochrome layers |
| `mobile/android/app/src/main/res/values/ic_launcher_background.xml` | The adaptive background, the flat green as a colour |
| `mobile/android/app/src/main/res/drawable/splash.xml`, `splash_icon.xml`, `drawable-nodpi/splash_emblem.png` | The splash screen: the flat green with the icon (window background before Android 12 and after the splash; `values/styles.xml` points the Android 12 splash at the same colour and icon) |
| `site/public/favicon-32.png`, `favicon-192.png`, `favicon.svg` | The website's favicons: the launcher composition (green rounded square, rocks and glass); the svg holds the same picture |
| `site/public/apple-touch-icon.png` | The website's touch icon, 180 by 180, the whole badge, no transparency |
| `site/public/images/og.jpg` | The website's social card, 1200 by 630 (`card.template.html`: the logo's middle, the name, the place count, two phone screenshots) |
| `site/public/images/logo-mark.png` | The mark in the website's header (shown 30 px, made at 96) |
| `mobile/app/assets/brand/icon-192.png` | The same icon for the app's start screen (96 px) and About page (48 px) |
| `brand-record.json` | SHA-256 of the source, of the scripts and of every output; `brand.test.mjs` fails when the source or a script changed and the outputs were not made again |
| `build/brand/preview.png` (not committed) | A sheet to look at: the launcher icon under a circle, a squircle and a rounded square, the themed icon, the Play icon, legacy icons, the splash, the feature graphic |

`render-feature.mjs` and `feature.template.html` draw the feature graphic with headless Chromium (Playwright from
`mobile/node_modules`, no display). The make script also removes the build tool's default art (the teal grid
launcher background, the Android-robot foreground vector and Capacitor's splash pictures).

The small single-colour notification icon belongs to the alerts plugin and is not made here.
