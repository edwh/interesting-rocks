# Photo fixtures

Shared by the Go server tests (`server/internal/photo/`, and the upload tests in `server/internal/api/`) and, from
build step 6 of `docs/app/design/photos.md`, the TypeScript record builder and its tests (CU-PHOTO-01). The design is
`docs/app/design/photos.md` sections 4 to 6.

## `images/`: tiny pictures, made by a generator

Never camera originals: each is a few kilobytes and holds exactly what its name says. They are written by
`server/internal/photo/fixtures_gen_test.go`, and `TestPhotoFixtures` fails when a committed file differs from what
the generator makes. To change one, change the generator and rewrite them:

```
cd server && go test ./internal/photo -run TestPhotoFixtures -update
```

| File | What it is | The server's answer |
|---|---|---|
| `plain.jpg` | 96 by 64, no metadata | accepted |
| `gps.jpg` | 96 by 64 with a made-up position four ways: EXIF GPS (big-endian TIFF), XMP, a Photoshop IPTC block, a comment | accepted; the copies hold none of it (SV-PHOTO-06) |
| `orientation-6.jpg` | stored 64 by 32 with a red square at the top-left, EXIF Orientation 6 (little-endian TIFF) | accepted; the copies are 32 by 64 with the red square at the top-right |
| `not-a-jpeg.png`, `not-a-jpeg.gif`, `not-a-jpeg.heic` | a PNG, a GIF, the first box of a HEIC file | 422 `bad_image` by the first bytes |
| `text-named.jpg` | a text file named `.jpg` | 422 `bad_image` |
| `broken.jpg` | starts `FF D8 FF`, then nothing a decoder can read | 422 `bad_image` |
| `header-6001-wide.jpg`, `header-25-mp.jpg` | a frame header claiming 6001 by 10, and 5000 by 5000 (25 million pixels), with no pixel data | 422 `bad_image` from the header alone, before any decode (SV-PHOTO-05) |

The largest allowed picture (6000 by 4000) for SV-PHOTO-21 is made by that test at run time, not committed.

## `records/`: the upload record of E29, written by hand

Judged at **2026-12-08T12:00:00Z = 1796731200000 ms** (the clock of `../reports/README.md`) with the agreement version
in force 1 (`PHOTO_AGREEMENT`).

`records/valid/<name>.json` is `{ "record", "expect" }`: the record must be accepted, and `expect` gives the
normalised `place`, `report`, `pos` and `credit` (null when absent).

`records/invalid.json` holds a `base` record (valid) and `cases`: each is the base with the values of `set` put at their
dotted paths and the paths of `drop` removed (or, with `replace`, that whole value instead of a record), and must be
refused with exactly the `status`, `error`, `field` and `reason` of its `expect`.

| Topic | Rule |
|---|---|
| Order of checks | `v`, `id`, `place` (id, layer, name, pos), `report`, `takenDay`, `source`, `pos`, `credit`, `licence`, `agreement` (version, then atMs), `sha256`, `bytes`. The first failure is the answer. |
| 400 or 422 | As for reports: a missing field or a wrong JSON type is `400 bad_request` (`missing`, `wrong_type`); a well-typed value that breaks a rule is `422 invalid`. A `null` is a wrong type. |
| `v` | 1; anything else is `bad_value`. |
| `id`, `place`, `takenDay` | The report model's rules for `id`, `place` and `day` (api.md 8.0; `../reports/README.md`): UUIDv7, not before 2026, at most a day ahead; place id and layer formats, name 1 to 200 code points after NFC and trimming with no control character, `pos` two numbers rounded to 5 decimals inside the UK and Ireland box; a real date at most 400 days back and at most one day ahead. Other keys of `place` are dropped. |
| `report` | Optional; a UUIDv7 (format only: the report may not have arrived yet). |
| `source` | `camera` or `library`. |
| `pos` | Optional. `lat`, `lon` numbers, `accuracyM` an integer when present, `from` a string, in that order of type checks; then `lat` rounded to 5 decimals within -90 to 90, `lon` within -180 to 180, `from` one of `phone` and `file`; `accuracyM` required from the phone (`accuracy_required`) and 0 to 100 when present. Unknown keys are dropped. |
| `credit` | NFC and trimmed, then 2 to 40 code points (`bad_length`); only letters (with combining accents), digits, spaces and `. - '`, and also the typographic apostrophe `’` (U+2019), which phones type for `'` (`bad_format`); so never an email or web address. |
| `licence` | Exactly `CC-BY-SA-4.0` (`bad_value`). |
| `agreement` | An object; `version` an integer equal to the one in force, else `422 agreement_outdated`, field `agreement.version`, reason `outdated` (a newer one too); `atMs` an integer not before 2026 (`too_old`) and at most a day ahead (`in_future`). |
| `sha256` | 64 lower-case hexadecimal characters (`bad_format`). The file must then have exactly this hash (`422 invalid`, `sha256`, `mismatch`). |
| `bytes` | An integer, at least 1 (`out_of_range`); over 8388608 is `413 too_large`, field `bytes`, reason `out_of_range`, before the file is read. The file must then have exactly this length (`422 invalid`, `bytes`, `mismatch`). |
