# Words used by the formatting helpers

`ux.md` section 0 says every word the person can see lives in `core/text/en-GB.json`, but its tables leave out the
small words that `core/src/format/` puts into distances, bearings, dates and counts. They are listed here, in the
same table form, and `scripts/app/extract-text.mjs` adds them to the catalogue after the words of `ux.md`, so that
TypeScript, Go and Kotlin read them from the one file.

Distances (D-UX-05). `{n}` is already written with `fmtNumber`.

| key (prefix `fmt.`) | text |
|---|---|
| `yd` | {n} yd |
| `mi` | {n} mi |
| `m` | {n} m |
| `km` | {n} km |

Compass words (D-UX-07), from north clockwise.

| key (prefix `fmt.compass.`) | text |
|---|---|
| `n` | north |
| `ne` | north-east |
| `e` | east |
| `se` | south-east |
| `s` | south |
| `sw` | south-west |
| `w` | west |
| `nw` | north-west |

Count words (D-UX-08), the capitalised form used for `{Count}`.

| key (prefix `fmt.count.`) | text |
|---|---|
| `1` | One |
| `2` | Two |
| `3` | Three |
| `4` | Four |
| `5` | Five |
| `6` | Six |
| `7` | Seven |
| `8` | Eight |
| `9` | Nine |
| `10` | Ten |

Dates (D-UX-04): "5 Dec 2026" in lists and tags, "5 December 2026" in sentences, "December 2026" or "2026" for a
partial date. `{year}` is passed as text, never as a number (a number would gain a comma).

| key (prefix `fmt.`) | text |
|---|---|
| `date_short` | {day} {mon} {year} |
| `date_long` | {day} {month} {year} |
| `date_month` | {month} {year} |
| `date_year` | {year} |

| key (prefix `fmt.month.`) | text |
|---|---|
| `1` | January |
| `2` | February |
| `3` | March |
| `4` | April |
| `5` | May |
| `6` | June |
| `7` | July |
| `8` | August |
| `9` | September |
| `10` | October |
| `11` | November |
| `12` | December |

| key (prefix `fmt.mon.`) | text |
|---|---|
| `1` | Jan |
| `2` | Feb |
| `3` | Mar |
| `4` | Apr |
| `5` | May |
| `6` | Jun |
| `7` | Jul |
| `8` | Aug |
| `9` | Sep |
| `10` | Oct |
| `11` | Nov |
| `12` | Dec |
