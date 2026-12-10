# Photo fixtures

Shared by the Go server tests (`server/internal/photo/`, and the upload tests in `server/internal/api/`) and the
TypeScript record builder and its tests (`core/src/photos/`, CU-PHOTO-01). The design is `docs/app/design/photos.md`
sections 4 to 6.

## `records.json`: the upload record of E29, one file for both sides

Written by hand, never produced by the code that reads it; its `about` field holds the order of the checks and the
rules fixed where `photos.md` is silent. Both suites read it: every valid case must be accepted and normalised as its
`normalised` says, every invalid case refused with exactly its `status`, `error`, `field` and `reason`
(`server/internal/photo/record_test.go`, SV-PHOTO-22; `core/src/photos/record.test.ts`, CU-PHOTO-01). A change here
changes both at once: run both.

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
