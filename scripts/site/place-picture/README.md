# The drawn parts of a place's preview picture

`GET /place/<id>/preview.png` is drawn by the server (`server/internal/placepages`) from files kept in
`server/internal/placepages/assets`. These scripts make those files again. Run them only when a source changes; the
results are committed, and nothing here runs in a build.

| File | Made by | From |
|---|---|---|
| `newsreader-600*.ttf`, `plex-*.ttf` | `fonts.py` (Python with fontTools and brotli) | the app's own fonts, `mobile/app/assets/fonts/*.woff2`: Newsreader at weight 600 and its display size, IBM Plex Sans as it is, both unpacked from WOFF2 because Go reads only TrueType |
| `icons.png`, `icons.json` | `icons.mjs` (Node, with the site's Playwright) | the project's own icons, `core/src/icons/website-svg.json` and `layer-glyphs.json` |
| `outline.json`, `outline-page.json` | `outline.py` (Python, no packages) | Natural Earth 1:10m land, see below |
| `logo-mark.png` | copied | `site/public/images/logo-mark.png` |

## Sources and licences

- **The outline of Britain and Ireland**: Natural Earth, 1:10m physical vectors, "Land", version 5.1.1,
  <https://naciscdn.org/naturalearth/10m/physical/ne_10m_land.zip>, fetched 28 December 2026, SHA-256
  `e547d749445eaa0964aba76738090ec88f5e63c4585122170f98c67a7ea922dc`. Natural Earth is in the public domain and asks
  for no credit (<https://www.naturalearthdata.com/about/terms-of-use/>). Simplified to about
  1 km for the picture and 3 km for the small map on the page.
- **Newsreader** and **IBM Plex Sans**: SIL Open Font Licence 1.1, texts in `mobile/app/assets/fonts/LICENSES`, copied
  beside the fonts.
- The icons and the logo are the project's own.

No photo and no map tile is used in the picture, and nothing is fetched when it is drawn.
