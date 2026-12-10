# Photos and comments from people (REQ-22, decision I-29)

Owner: this file, for the third wave. It settles what was left open in I-29. Where it changes another design file
(`server.md`, `api.md`, `ux.md`, `data.md`, `architecture.md`), the build step that does the work brings that file
into line; until then this file wins for photos. Written 10 December 2026, on paper only: nothing here is built.

The owner's words: "Third wave should allow upload of photos, comments, with server side review. So will need camera
perms." "Uppy for upload." "Position data is desirable to include along with accuracy, can help place things." (9
December 2026). "User should always see their own submissions even if rejected but need review before public." (9
December, of proposed places; applied here.) "Did you add photo upload for visit logging?" (10 December 2026).

## 1. Scope and stages

| Stage | What is in it | Why |
|---|---|---|
| **A: photos on a visit log** | Signed in, a person adds up to four photos to a visit log (Log a visit, S-12), taken with the camera or chosen from the phone. Each is queued on the phone, uploaded once, held on the server until the owner accepts it on the review pages, then shown on the place to everyone, credited. Anybody can report a shown photo and hide one person's photos on their phone; the owner can take a photo down and mute its author. The person sees their own photos in every state, and can remove any of them. | It is what the owner asked about on 10 December. It needs everything the stores require of user content (report, hide, rules, contact), so it can be released alone. |
| **B: comments** | A short text on a place ("Add a comment" on the place card), shown under the place with the writer's name and date once accepted, through the same review queue, reports, hiding, removal and account deletion as photos. | Text needs no new permission and no new store answer beyond "Other user content", which is already declared. It reuses all of A, so it is small once A exists. The note of a visit log stays as it is: private to the owner unless he publishes it into the map. |

Not in either: video, editing or cropping in the app, photos of a proposed place (I-32 takes them when it is built),
automatic scanning of images, photos in the offline data or in the corrections export.

## 2. The person's side (stage A)

1. **Where.** Log a visit (S-12) gets a row **Photos**, after "Add a note", for every outcome, with two buttons: "Take a
   photo" and "Choose from phone", and below them the photos added so far as thumbnails, each with a remove button and
   one line about its position (step 5). At most four per visit log; a fifth tap shows `photo.max`. A photo is part of
   the visit log being written: Save report queues the report and then its photos, in that order.
2. **First time: the agreement.** The first tap on either button, and the first after the rules change, opens the
   agreement screen (section 8) before anything else. It asks for the name to be credited with. "I agree" records the
   agreement on the phone (`ir.photos.agreement`: version, time, name) and carries on to the camera or the picker;
   "Not now" goes back to the sheet with nothing added. Every photo record carries the version and time (section 6).
3. **Camera.** "Take a photo" opens the phone's own camera through the Capacitor camera plugin (`takePhoto`, section
   4). On Android the system camera is handed the capture, so the app holds no camera permission and nothing is asked.
   On an iPhone or iPad the system asks once, at that first tap, with the purpose string of section 13. Refused, or
   refused before: the dialog `photo.camera_off_*`, with "Open settings" and the note that choosing from the phone
   still works; nothing else in the app changes. No camera (a simulator, some tablets): `photo.camera_none`.
4. **Choose.** "Choose from phone" opens the system photo picker (`chooseFromGallery`, one at a time). It needs no
   permission on either platform (Android's photo picker; Apple's picker), so none is asked for.
5. **Position, per photo.** A photo taken in the app carries the phone's fix by the rule of a report's fix (api.md
   8.0.4: no older than 120 seconds, 100 m or better, not a mock location), taken at the moment the camera returns,
   with `from: "phone"`. A chosen photo carries the position written in its own file if the plugin hands one over
   (`from: "file"`; Android hides it from apps without `ACCESS_MEDIA_LOCATION`, which this app does not ask for, so in
   practice only iPhones and iPads give one) and never the phone's fix, because it may have been taken anywhere. Under
   each thumbnail one line says which: `photo.pos.camera`, `photo.pos.file` or `photo.pos.none`; a tap on the line
   toggles `photo.pos.switch` for that photo (`photo.pos.off`). The default follows the report's own "Send my phone's
   position" box.
6. **Sending, and with no connection.** Saved photos wait in the photo outbox (section 3) and go when the report
   ahead of them has gone and the phone is online, signed in to the account they were written under (I-36). The
   report's result line is unchanged; photos report their own state.
7. **States, as the person sees them** (`photo.state.*`, on the place card's "Your photos of this place", in the
   report's detail in My reports, and as a small label on the thumbnail):

   | State | Shown | Where the picture comes from |
   |---|---|---|
   | waiting | Waiting to send | the phone's own copy |
   | sending | Sending… n% | the phone's own copy |
   | failed | Could not be sent, with the reason and Remove | the phone's own copy |
   | pending | Waiting to be checked | the phone's copy, or the server's small copy for the author (E31) on another phone |
   | accepted | Shown on the place, credited to {name} | the public copy |
   | rejected | Not used: {reason}. Only you can see this. | the phone's small copy if it has one, else a grey tile |
   | expired | Not checked in time | as rejected |
   | taken down | Taken down after a report | as rejected |

   A person always sees their own photos, in every state, on every phone they sign in on (E30), until they remove them.
   Nobody else sees any state but accepted.
8. **Removing.** "Remove this photo" (dialog `photo.remove_*`) on any own photo: unsent, it is deleted from the phone;
   sent, a removal is queued (E32), the photo leaves the place at once on this phone and on the server when it goes.
9. **Limits and what is said** (server-enforced, section 6.6): four per visit log (`photo.max`, in the sheet); 20 a
   day (`photo.limit.day`: kept, sent the next day); 200 held by an account, pending and accepted together
   (`photo.limit.total`: marked failed, the person removes some); the server's space (`photo.limit.server`: kept,
   retried every 6 hours).
10. **On the phone.** A taken or chosen photo is copied, already made small (section 4), into the app's own storage
    (`Directory.Data/photos/<id>.jpg`), never into the phone's gallery. Once the server has decided, the file is
    replaced by a 480 px copy kept with the row; removing the photo, deleting the account, or the 90-day rule of I-36
    deletes it.

## 3. Uploading

**Chosen: Uppy's plain XHR upload (`@uppy/core` with `@uppy/xhr-upload`, no Uppy screens) of a photo already made
small on the phone, one multipart request per photo, retried whole by the app's own retry policy. Not tus.** (I-41)

| | tus | plain XHR (chosen) |
|---|---|---|
| Server | tusd as a library is one Go module, `github.com/tus/tusd/v2`, whose go.mod requires 29 modules directly and 90 more indirectly (cloud storage kits, gRPC, Prometheus; read 10 December 2026). The server's rule is the standard library and the SQLite driver only (D-SRV-01). Writing our own tus handler means creation, offsets, locking, expiry of partial uploads and their clean-up. | One handler, standard library: stream the body to a temporary file while hashing it, check, make the copies, one transaction. |
| A poor connection | Resumes from the last byte. | A dropped upload starts again. At about 1 MB a photo (section 4), a restart costs a minute at worst on a weak signal, and the outbox simply tries again later, often on Wi-Fi at home. |
| Sent once | Needs its own upload ids beside the record's id. | The record's client id (UUIDv7) is the idempotency key, as for reports (D-API-35), and the record carries the file's SHA-256: a repeat is answered 200 before the file is read. |
| Memory and disk | Partial files that may never be finished. | Nothing is stored unless the whole request was good; no unclaimed uploads exist. |

Tus can be added later behind the same record if failed uploads turn out to matter; nothing here prevents it.

**How the upload is made.** The phone's HTTP port carries JSON text only (architecture.md 2.1, D-ARCH-05), so photos
get their own port, `UploadPort` (`core/src/ports/upload.ts`: `send({url, token, record, file, onProgress}) ->
{status, headers, text}`): phone and browser both use Uppy in the WebView (`limit: 1`, `formData: true`, `fieldName:
'file'`, the record as the meta field `record`, which Uppy appends before the file; `headers: { Authorization: 'Bearer
…' }` read from secure storage per send; `timeout: 60000` between progress events; `shouldRetry: () => false`, so the
one retry policy stays the sync engine's, D-API-10 and architecture.md 8.2); the fake records sends and can fail.

**The photo outbox.** A new job `photos` runs after `outbox` (architecture.md 8.3), signed in and online, one photo at
a time, oldest first, each under its own account (I-36), and only once the report it belongs to has left the phone
(state `sent`, `failed` or `withdrawn`). User database migration 4 (data.md 6.2) adds `my_photos(client_id PK, account,
report_client_id, place_id, place_snapshot, file, thumb, record, sha256, state, attempts, last_error, server_key,
server_state, reason, created_at, updated_at)` with states `waiting`, `sending`, `sent`, `failed`, `removing`,
`removed`. A row found `sending` at start is `waiting` again (the id makes a repeat safe). The job also sends queued
removals, and refreshes own photos from E30 when My reports or a place card asks for news (at most once a minute).

**Tying a photo to its visit log.** The record names the report by its client id (`report`). The server stores it as
text with no foreign key: report ids are unique per account, so `(user_id, report)` finds the report when the review
page wants it, and a missing one (not yet arrived, withdrawn, deleted) shows "no visit log". Photos never wait on the
server for their report, and withdrawing a report does not remove its photos (its dialog says so).

**Content security policy and Capacitor.** The app sets no content security policy of its own today, so none changes.
The upload is a cross-origin XHR from `https://localhost` (Android) or `capacitor://localhost` (iPhone): both are
already in `CORS_ORIGINS`, E29 is under `/v1`, and the preflight already allows `POST`, `DELETE`, `Authorization` and
`Content-Type`, so CORS needs no change. E29 is the one exception to D-API-01: its body is `multipart/form-data`. Public photo files are `<img>` loads and need no CORS. Capacitor's HTTP patch stays off.
Android needs no manifest change for the camera or the picker (section 13).

**Size and licences.** `@uppy/core` and `@uppy/xhr-upload` (MIT, copyright Transloadit) and their dependencies come into
the client bundle; `@capacitor/camera` 8.1 or later (MIT) adds native code on both platforms, whose libraries go into
`scripts/app/android-licences.json` and the iPhone list. The bundle size added is measured in build step 6 and written
to `budgets.json`; the expectation is tens of kilobytes. All are on the allow-list (architecture.md 12); they are added
by the person running the build between waves (I-16).

## 4. The picture

| Step | Rule |
|---|---|
| Made small on the phone | By the camera plugin itself: `takePhoto` and `chooseFromGallery` with `targetWidth: 2048, targetHeight: 2048` (both must be set; the aspect ratio is kept), `quality: 85`, `encodingType: JPEG`, `correctOrientation: true`, `saveToGallery: false`, `includeMetadata: true` (only to read a chosen photo's position). Result: a JPEG, upright, at most 2048 px on its long side, typically 0.6 to 1.5 MB. The browser build (tests, web) uses a file input and a canvas: `createImageBitmap(file, { imageOrientation: 'from-image' })`, drawn at most 2048 px, `toBlob('image/jpeg', 0.85)`. |
| Formats arriving | The plugin documents JPEG only from Android and iOS ("iOS and Android only support jpeg"; `metadata.format` may say `jpg`). A HEIC in the iPhone's library, or on an Android 9+ phone, is decoded and re-encoded by the plugin because a target size is set. The app checks the first bytes (`FF D8 FF`); anything else is drawn through the canvas path once, and if that fails `photo.bad_format` is shown. Shorter than 400 px on the long side: `photo.too_small`. |
| What the server accepts | JPEG only, by signature, whatever the name or type says. Body at most 8 MB (413 `too_large`); `image.DecodeConfig` first, refused (422 `bad_image`) above 6000 px on a side or 24 million pixels, before any pixel is decoded, which stops decompression bombs; then `image/jpeg.Decode`. One decode at a time in the whole server (a semaphore), so the 400 MB unit never holds two. |
| Orientation | The phone sends upright pixels. The server still reads the EXIF Orientation tag with a small parser of its own (APP1 only) and turns the pixels to match, so a wrong client cannot publish a photo on its side. |
| Copies | Two, both re-encoded by Go's `image/jpeg` from decoded pixels, which writes no metadata at all: **display**, at most 2048 px on the long side, quality 82; **thumb**, at most 480 px, quality 75. Down-scaling by area averaging, written in the package (the standard library has none). Files `PHOTO_DIR/files/<key>-d.jpg` and `<key>-t.jpg`, `key` 22 random base64url characters (128 bits), never reused. |
| Metadata | No copy anyone can fetch, the author and the reviewer included, holds EXIF, XMP, IPTC, comments or a thumbnail: position above all. A test parses every copy's segments (SV-PHOTO-06). |
| The original | Not kept. The uploaded file is a temporary file that exists only while its request runs; it is deleted whether the upload succeeds or not, and a start-up sweep deletes any left in `PHOTO_DIR/tmp` older than an hour. The person's own phone keeps its copy (section 2, step 10). |

## 5. Position

| Question | Answer |
|---|---|
| What is sent | `pos: { lat, lon, accuracyM, from }`, lat and lon rounded to 5 decimals, `accuracyM` whole metres 0 to 100 (absent for `from: "file"` unless the file gives one), `from` `phone` or `file`. |
| When nothing is sent | The person switched it off for the photo; a camera photo with no fresh fix; a chosen photo whose file holds none (every chosen photo on Android); a photo from the browser build's file input with no GPS in its EXIF. |
| Where it is stored | Columns of the `photos` row; never in a file. |
| Who sees it | The author (E30, the download of their data) and the reviewer. Never the place list, a public file, the corrections export or a log line. |
| On the review page | As a report's fix (I-33): "Where it was taken, by the phone: 14 m north-west of the pin, accurate to 8 m" or "from the photo's file", with the `geo:` link "Open on a map"; never a web map's address. |
| When it goes | When the photo is removed (by the author, the reviewer, staleness) the row's position is cleared at once; with the account. |

## 6. The server

### 6.1 Migration `0005_photos.sql`

```sql
CREATE TABLE photos (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  id          TEXT    NOT NULL,                      -- client UUIDv7
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key         TEXT    NOT NULL UNIQUE,               -- 22 random base64url chars: names the files, public id
  place_id    TEXT NOT NULL, layer TEXT NOT NULL, place_name TEXT NOT NULL, place_lat5 INTEGER NOT NULL, place_lon5 INTEGER NOT NULL,
  report_id   TEXT,                                  -- the visit log's client id, no foreign key
  taken_day   TEXT    NOT NULL,
  source      TEXT    NOT NULL CHECK (source IN ('camera','library')),
  pos_lat5 INTEGER, pos_lon5 INTEGER, pos_acc_m INTEGER, pos_from TEXT CHECK (pos_from IN ('phone','file')),
  credit      TEXT    NOT NULL,                      -- the name, frozen for this photo
  licence     TEXT    NOT NULL CHECK (licence = 'CC-BY-SA-4.0'),
  agreement   INTEGER NOT NULL, agreed_at INTEGER NOT NULL,
  sha256      BLOB    NOT NULL,                      -- of the upload, for the idempotency check
  width INTEGER NOT NULL, height INTEGER NOT NULL,   -- of the display copy
  disk_bytes  INTEGER NOT NULL,                      -- both copies; 0 once the files are gone
  state       TEXT    NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','accepted','rejected','removed','taken_down','expired')),
  reason      TEXT,                                  -- reject reason code
  hidden      INTEGER NOT NULL DEFAULT 0,            -- 1 while three open reports hide it
  created_at  INTEGER NOT NULL, decided_at INTEGER,
  decided_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (user_id, id)
);
CREATE INDEX photos_place ON photos(place_id, state, decided_at);
CREATE INDEX photos_queue ON photos(created_at) WHERE state = 'pending';
CREATE INDEX photos_user  ON photos(user_id, seq DESC);
CREATE TABLE photo_flags (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  photo_seq  INTEGER NOT NULL REFERENCES photos(seq) ON DELETE CASCADE,
  device_id  TEXT    NOT NULL,                       -- the reporting device; not a foreign key
  reason     TEXT    NOT NULL CHECK (reason IN ('person','offensive','unlawful','private','copy','wrong_place','other')),
  note       TEXT,                                   -- 0 to 300 characters
  state      TEXT    NOT NULL DEFAULT 'open' CHECK (state IN ('open','kept','taken_down')),
  created_at INTEGER NOT NULL, decided_at INTEGER,
  UNIQUE (photo_seq, device_id)
);
CREATE INDEX flags_open ON photo_flags(created_at) WHERE state = 'open';
```

Files are deleted after the transaction that changes a row's state away from `pending` or `accepted` commits; a
failure to delete is logged and retried by the daily prune, which deletes any file whose key has no row in a state
that keeps files.

### 6.2 Endpoints (api.md numbering continues; written there in build step 2)

| # | Method and path | Who | What |
|---|---|---|---|
| E29 | `POST /v1/photos` | account | `multipart/form-data`, the part `record` (JSON, at most 4 KB) first, then `file` (JPEG, at most 8 MB). Record: `{ v: 1, id, place: {id, layer, name, pos}, report?, takenDay, source, pos?, credit, licence: "CC-BY-SA-4.0", agreement: {version, atMs}, sha256, bytes }`. The record is checked before the file is read: rules of the report model for `id`, `place` and `takenDay`; `credit` 2 to 40 characters, letters, digits, spaces and `.-'`, no `@`, no `://`; `agreement.version` must be the current one (`PHOTO_AGREEMENT`, 1), else 422 `agreement_outdated`. A stored `(user, id)` with the same `sha256`: 200 with the stored item, the rest of the body is not read; different: 409 `id_conflict`. Then limits, the file (section 4), the copies, one transaction. 201 `{ photo: { id, key, state, ... } }` in the E30 item shape. Read deadline 120 s for this route only (`SetReadDeadline`), not the 10 s body rule. Errors: 400, 401, 403, 409 (`id_conflict`, `photo_limit`), 413, 415, 422 (`invalid`, `bad_image`, `agreement_outdated`), 426, 429, 503 (`photos_full`, Retry-After 21600). |
| E30 | `GET /v1/me/photos?cursor=&limit=&place=` | account | Own photos in every state, newest first: `{ id, key, placeId, report, takenDay, state, reason, pos, credit, createdDay, decidedDay, w, h, url? }`; `url` only when accepted. |
| E31 | `GET /v1/me/photos/{id}/image?size=t|d` | account | The author's own copy in `pending` or `accepted`; `Cache-Control: private, no-store`. Others' ids: 404. |
| E32 | `DELETE /v1/photos/{id}` | account | The author removes it: state `removed`, position cleared, files deleted after commit; idempotent, 200; unknown: 404 (the client treats it as done). |
| E33 | `GET /v1/places/{placeId}/photos` | device | Accepted, not hidden, of accounts neither muted nor sandbox, newest decided first, at most 8: `{ photos: [ { key, url, thumbUrl, w, h, credit, licence, takenDay, author } ], day }`. `author` is 12 base64url characters of HMAC(secret, "photo-author:" + user id): enough to hide one person's photos, unlinkable to the review handle. No position, no id, no email. |
| E34 | `POST /v1/photos/{key}/flags` | device (no account needed) | `{ reason, note? }`. One per device and photo (a repeat is 200, unchanged); `flag_device` limit 10 an hour. When three devices have open flags on a photo it is `hidden` until decided. 200 `{ ok: true }` for any accepted key, 404 otherwise. |
| E35 | `GET /photos/{key}-{d|t}.jpg` (also `HEAD`) | anyone | Served by the Go server after one indexed look-up: the row is `accepted`, not `hidden`, its author neither muted nor sandbox; otherwise 404, the same for every reason. `image/jpeg`, `Cache-Control: public, max-age=3600`, strong ETag, `Cross-Origin-Resource-Policy: cross-origin`, `nosniff`. Through the data download limiter (`data_ip`). |
| E36 | `GET /v1/review/photos?cursor=&limit=` and `GET /v1/review/flags` | reviewer | Pending photos oldest first (not muted, not sandbox) with `author` handle, credit, place, visit log outcome, `pos` with distance and bearing from `place.pos`; open flags grouped by photo with counts, reasons, notes and their devices' count. |
| E37 | `POST /v1/review/photos/decisions` | reviewer | `{ key, decision: accept | reject | keep | take_down | undo, reason? }`. `reject` needs a reason from `blurry`, `other_place`, `people`, `private`, `rules`, `copy`, `duplicate`; `keep` and `take_down` answer open flags; `undo` of an accept or keep within 24 hours only, never of a reject or take-down (the files are gone). Muting is E24 as now, by handle. |
| E38 | pages | reviewer by cookie, and anyone | `/review/photos` and `/review/flags` (E36 and E37 as HTML, each photo drawn from `/review/photos/{key}/{d|t}`, cookie session); `/rules` (section 9.3, anyone); the review pages that show photos send `img-src 'self'` in their content security policy, every other page keeps `default-src 'none'`. |

E03 `GET /v1/me` gains `"features": { "photos": true }` when `PHOTOS_ENABLED=1`; the app shows the Photos row, the
place card's people's photos and the report button only when it is true, so an app version can ship before the server
is ready and the owner can switch photos off without a release.

### 6.3 States

`pending` (on upload) to `accepted` or `rejected` (E37) or `expired` (90 days undecided, by the prune); `accepted` to
`taken_down` (E37 on a flag) or back to `pending` (undo, 24 h); any state to `removed` (E32). `rejected`, `expired`,
`taken_down` and `removed` have no files and no position. Rows `removed` are deleted 30 days later (other phones learn
of the removal meanwhile); the others stay for the account's life so the author still sees them, and go with it.

### 6.4 The review queue and the notice

Photos and flags are two new lists beside the report queue (tabs "Photos" and "Reported photos" on `/review`); the
report queue, its 300-item window and its order are untouched. The counts line of each page says how many wait. The
review notice (I-40, server.md 8.6) counts two more kinds by the same rules (new since the last notice, decided at
the moment of sending, never a reminder): pending photos of accounts neither muted nor sandbox, and open flags; two more
`meta` rows, `review_notice_photo_seq` and `review_notice_flag_seq`. The mail names them (`mail.notice.photos_*`,
`mail.notice.flags_*`) and still holds counts only. **Mute** (E24) keeps the author's photos stored, takes their
accepted ones out of E33 and E35 at once and keeps new ones out of the queue; unmute restores. The author is not told.

### 6.5 What is public, and from where

Only E33 and E35, both computed from the database on each request, so a decision, a removal, a mute or a third flag
takes effect on the next request. Names cannot be guessed (128 random bits) and are not the client's id. Nothing
pending, rejected or hidden is reachable without the author's bearer or a review session. Served by the Go server, not
by Caddy from a folder: one folder holds every copy, and the look-up is the one gate.

### 6.6 Limits, quotas, disk

| Limit | Value | Answer |
|---|---|---|
| Per visit log | 4 photos with the same `report` | 409 `photo_limit`, `reason: "per_visit"` |
| Per account per day | 20 uploads (rows created in the last 24 h, removed ones included) | 429 `rate_limited`, Retry-After to the oldest's 24 h |
| Per account in all | 200 in `pending` or `accepted`; 30 in `pending` | 409 `photo_limit`, `reason: "total"` or `"pending"` |
| Rate | `photo_user`: bucket 10, 1 a minute | 429 |
| Uploads at once | 2 in the server, 1 per account (`MAX_PHOTO_UPLOADS`) | 503 `busy`, Retry-After 30 |
| Disk budget | `SUM(disk_bytes)` plus 3 MB must stay under `PHOTO_BUDGET_MB` (2000), and the file system must keep `PHOTO_MIN_FREE_MB` (2048) free (`syscall.Statfs`) | 503 `photos_full`, Retry-After 21600; nothing is written. One log line a day while it lasts; the review pages show `page.review.photo.space`, and `space_low` from 80 per cent |
| Reports of photos | `flag_device` 10 an hour; note 300 characters | 429; 422 |

At 2000 MB the budget holds about 2,000 accepted photos (about 1 MB each for both copies); it is one setting.

### 6.7 Settings, backups, deletion, export, the place card

- **Settings** (server.md 12): `PHOTOS_ENABLED` (empty: off; E29 to E37 answer 404 and the app hides photos),
  `PHOTO_DIR` (`$STATE_DIR/photos`), `PHOTO_BUDGET_MB` (2000), `PHOTO_MIN_FREE_MB` (2048), `PHOTO_AGREEMENT` (1),
  `MAX_PHOTO_UPLOADS` (2). Refused at start: `PHOTO_DIR` not writable when enabled.
- **Backups.** The daily database backup covers the rows. The files are not copied on the machine (the same disk, a
  shared budget); they are written once and never changed. An off-machine copy of `PHOTO_DIR/files` (for example a
  nightly `rsync`) is listed in the deploy README for the owner to choose.
- **Deleting an account** (server.md 10.2) deletes every photo row of the account, accepted ones too, and its files
  after commit, and the flags made by its devices. Reason in I-43.
- **Download of my data** (E19) gains `photos`: every own row with state, reason, position, credit, licence,
  agreement version and time, and the public address of accepted ones; the sentence `page.export.notes` changes
  (section 14). The images themselves are on the phone that took them and, when accepted, at their addresses.
- **The corrections export** says nothing of photos: none is exported in stage A, so the export file and
  `apply-corrections.mjs` are unchanged. A photo of a moved place is evidence on the review page only.
- **How a card learns of people's photos.** When a place card opens online and `features.photos` is on, the app calls
  E33 once (with the same one retry as community status, architecture.md 8.2), and keeps the answer in memory for 10
  minutes for that place. Offline, people's photos are not shown (as with the data's own photos, REQ-03); the card
  still shows the person's own photos from the phone. Nothing about people's photos is written to the phone's database.

## 7. Showing them

- **On the card** (S-08): the photo block shows the data's own photos first (up to four, as now), then people's
  accepted photos from E33 (up to eight), newest first, as one carousel with one counter. People's photos by an author
  the person has hidden are left out. The credit line uses the existing form `card.credit`, "Photo: {artist},
  {licence}, via {host}": artist is the frozen credit name (no link), licence "CC BY-SA 4.0" linked to the deed, host
  `card.host.app` "Interesting Rocks" linked to `/rules`. This is REQ-13's "Photo: <name>, <licence>".
- **Public name.** An account has no public name today: the review pages show a 6-character handle and nothing else is
  public. Stage A adds one: the name typed on the agreement screen, kept on the phone, sent in each photo's record and
  frozen in that photo's row, so a changed name (Account, `account.credit_*`) applies to photos sent afterwards and no
  accepted credit changes without review. The reviewer sees the credit with every photo and rejects (`rules`) one whose
  name breaks the rules.
- **The person's own photos** of this place, in any state, in a row "Your photos of this place" under "Your reports on
  this place", each with its state word (section 2, step 7); a tap opens it in the viewer with its state and Remove.
- **Full view**: the photo viewer (S-09) as it is, with the credit at the foot and, for people's photos only, "Report
  this photo" (section 9).

## 8. The licence

**Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)** (I-42). Weighed against the photos the map
already shows: every Geograph photo is CC BY-SA 2.0 and most Wikimedia Commons photos are CC BY-SA, so the same terms
sit beside them and the credit reads the same way; Commons accepts it, so an accepted photo could later be offered
there; share-alike keeps derived maps and collections open, as the map's own data is open. CC BY 4.0 would allow
closed reuse of people's work; CC0 needs no credit, but REQ-13 credits every photo and people expect their name on
their photo. Commercial use is allowed, which the app (with advertisements) needs. The deed: "The licensor cannot
revoke these freedoms as long as you follow the license terms."

**The agreement**, shown once before the first photo and again when `PHOTO_AGREEMENT` rises: the words `photo_agree.*`
of section 14, the name field, links to the rules (section 9.3) and the licence deed, "I agree" and "Not now". The tap
on "I agree" is the act of agreeing; there is no box to tick. **Recorded**: on the phone (`ir.photos.agreement`:
`{version, atMs, name}`); with every photo, in its record and row (`licence`, `agreement`, `agreed_at`, `credit`), so
each photo carries the terms it was sent under. **The credit**: "Photo: {credit}, CC BY-SA 4.0, via Interesting Rocks".

## 9. Reporting and blocking

### 9.1 The rules, read 10 December 2026

- **Google Play, User Generated Content** (https://support.google.com/googleplay/android-developer/answer/9876937):
  apps with UGC "must implement robust, effective, and ongoing UGC moderation", which "Requires users accept the app's
  terms of use and/or user policy before users can create or upload UGC", "Defines objectionable content and behaviors",
  and includes "providing an in-app system for reporting and blocking objectionable UGC and users"; for publicly
  accessible UGC, in-app reporting of users and content and user blocking. "Continually failing to address user
  complaints" is a listed violation.
- **Apple, App Review Guideline 1.2** (https://developer.apple.com/app-store/review/guidelines/#user-generated-content):
  "To prevent abuse, such apps must include: A method for filtering objectionable material from being posted to the
  app; A mechanism to report offensive content and timely responses to concerns; The ability to block abusive users
  from the service; Published contact information so users can easily reach you."

### 9.2 The least that satisfies both

| Required | What the app does | Stage A |
|---|---|---|
| Terms accepted before posting | The agreement screen (section 8) includes the rules; nothing is sent before "I agree". | yes |
| Objectionable content defined and banned | The rules (9.3), in the app (About, and linked from the agreement and the report dialog) and at `/rules`. | yes |
| Filtering before posting | Every photo is reviewed by a person before anyone else sees it (pre-moderation). No automatic scanning. | yes |
| Report content, for anybody | "Report this photo" in the viewer, signed in or not (E34, device level): a reason, an optional note, and the tick "Also hide photos by this person on this phone". The photo is hidden on that phone at once. Offline: hidden at once, with `photo_flag.offline`. | yes |
| Timely response | A report enters "Reported photos" and the review notice (within the hour); three devices' reports hide the photo until decided; "Take it down" deletes the files. | yes |
| Block users (Google: by users; Apple: from the service) | A person hides an author's photos on their phone (by E33's `author`; Settings shows how many are hidden, with "Show them again"). The owner mutes an author (E24), which hides all their photos from everyone and keeps new ones out of review. | yes |
| Published contact | `OWNER_CONTACT_EMAIL` on `/rules`, `/privacy`, in the report dialog (`photo_flag.contact`) and in the store listings' support address. | yes |
| Monetisation does not reward abuse | Nothing is paid or ranked by photos. | yes |

Stage B extends the same to comments (report, hide, take down); nothing more is required for it.

### 9.3 The rules (the words of `/rules` and the in-app page; `page.rules.*`)

"Rules for photos. Send only photos you took yourself. Show the place: what it is, what state it is in, how to find
it. Nobody should be recognisable unless they agreed, and never a child. Leave out number plates, the inside of homes
and gardens, and anything else private. Nothing sexual, violent, hateful, threatening, unlawful or advertising. The
name you are credited with follows the same rules. Photos that break these rules are not used, are taken down when
reported, and can stop you sending more. To report a photo, tap Report under it, or write to {contact}." (Stage B
adds "and comments" to the heading and the first sentence.)

## 10. Deleting

- **Own photo**: E32, at any time, in any state; it is gone from the server and the place at once. The agreement and
  the remove dialog say that copies others made while it was public are allowed by the licence and outside our reach.
- **The account** (I-43): every photo goes, accepted ones too, with their files, in the deletion's transaction (files
  after commit). Reasons: the notice promises "We delete your account and reports", and a photo with a name on it is
  the person's own; the licence being irrevocable binds those who already copied a photo, not us to keep showing it;
  and an anonymised photo would need a credit nobody gave. The map loses those photos; that is the price of the simplest
  rule, and the deletion screen and page say it (`delete.body`, `page.delete.body` change, section 14).

## 11. People in photos and other risks

No automatic scanning. The photo review page shows this checklist above every photo (`page.review.photo.check_*`):
it shows this place; no face can be recognised, unless small and by chance, and never a child's; no number plate can
be read; no home, garden or window is the subject; nothing sexual, violent, hateful, unlawful or advertising; it does
not look copied (a watermark, a print, a screenshot). If it may show the abuse of a child: reject it with "breaks the
rules" (the file is deleted at once), keep no copy, and report it to the Internet Watch Foundation.

## 12. The privacy notice (`core/text/privacy.en-GB.md`; final words, entered in build step 10)

In **What stays on your phone**, the last sentence becomes: "Apart from reports and photos, the app does not send your
position to anyone. A photo you take in the app is kept in the app's own storage, not added to your phone's pictures;
once it has been checked only a small copy of it stays."

In **What leaves your phone, and when**, a new item after the one about signing in: "- If you add a photo to a visit
log: the photo, the day it was taken, whether it came from the camera or from your phone's pictures, the name you
chose to be credited with and your agreement to the photo licence go to our server. Unless you switch it off for that
photo, so does where it was taken and how accurate that was: for a photo you take in the app, your phone's position at
that moment; for a photo you choose, the position written in the picture's own details, if it has one."

A new section after **Notes you write**:

"## Photos you send

The person who looks after the map checks every photo before anyone else sees it. Until then, and if it is not used,
only you and that person see it. An accepted photo is shown to everyone on its place, with the name you chose and the
licence you agreed to (Creative Commons Attribution-ShareAlike 4.0), and anyone may copy it under that licence. Our
server keeps two smaller copies of each photo, with everything else in the file taken out, including any position,
date and camera details; it does not keep the file your phone sent. Where the photo was taken is seen only by the
person who looks after the map, on our review pages, as a distance and direction from the place's pin; it is never
shown to other people or put on the map.

You can remove any of your photos in the app at any time: it goes from our server and from the place at once. Copies
that other people made while it was shown, which the licence allows, are outside our control. A photo that is not used
is deleted from our server when that is decided; the app still shows you that you sent it and why it was not used. Our
reason for holding your photos and where they were taken is to show the places and keep the map right (our legitimate
interest), and you choose each photo you send.

Anyone using the app can report a photo. A report sends which photo, the reason chosen, any words typed and the
phone's device id to our server, where the person who looks after the map reads it; it is deleted 180 days after it is
decided. Hiding someone's photos is kept on your phone only."

In **Keeping and deleting**, the second sentence becomes: "We delete your account, your reports and your photos,
accepted ones too, within 30 days." The date line becomes the day the build that carries photos is released.

## 13. Store declarations (entered when the first build with photos is submitted; the store files are not edited here)

**Google Play**

| Where | New answer | Reason |
|---|---|---|
| Data safety: Photos and videos, Photos | Collected Yes, Shared No, Optional, App functionality | Photos sent with a visit log go to our server; accepted ones are shown by the owner, not a third party. |
| Data safety: Personal info, Name | Collected Yes, Shared No, Optional, App functionality | The credit name. |
| Data safety: Location, Precise | Unchanged answers; reason adds "and where a photo was taken, unless switched off" | Section 5. |
| Data safety: Other user-generated content | Unchanged (Yes); reason adds "reports of photos" (and comments in stage B) | |
| Content rating: users interact follow-ups | Block users or content: **Yes**; report users or content: **Yes**; UGC the primary source: No; public sharing of nudity: No; of graphic violence: No | Section 9; the rules forbid both and every photo is pre-moderated. |
| Manifest: CAMERA | **Not declared** | The plugin hands capture to the system camera; its documentation: "The Camera plugin requires no permissions, unless using saveToGallery: true". Declaring CAMERA without holding it would make the system camera intent fail. `check-merged-manifest.mjs` gains CAMERA, READ_MEDIA_IMAGES, READ_MEDIA_VISUAL_USER_SELECTED, READ_EXTERNAL_STORAGE and ACCESS_MEDIA_LOCATION as refused (ST-PHOTO-01). |
| Photo and video permissions declaration | **Not needed** | The system photo picker needs no permission; Play restricts READ_MEDIA_IMAGES, which the app does not hold. |
| App access (reviewer) | Add: "Photos: Log a visit, Photos. Reports: Report this photo in the photo viewer." | |

**App Store**

| Where | New answer | Reason |
|---|---|---|
| Privacy: User Content, Photos or Videos | Collected Yes, Linked Yes, Tracking No, App Functionality | Apple: if "you have a feature that enables users to upload ... photos ... you'll need to disclose" it. |
| Privacy: Contact Info, Name | Collected Yes, Linked Yes, Tracking No, App Functionality | The credit name. |
| Privacy: Location, Precise | Unchanged; reason adds photos | Section 5. |
| Privacy: User Content, Other User Content | Unchanged (Yes); reason adds reports of photos | |
| `NSCameraUsageDescription` | "Interesting Rocks uses the camera only when you tap Take a photo, to add your photo of a place to your visit log." | Asked at that tap (section 2). |
| `NSPhotoLibraryUsageDescription` | "Interesting Rocks opens your photos only when you tap Choose from phone, so you can add one to your visit log." | The plugin references the library; Apple's picker itself needs no permission. |
| `NSPhotoLibraryAddUsageDescription` | "Interesting Rocks does not save photos to your library." | The plugin's code references saving; the app never saves (`saveToGallery: false`). Present so the binary is accepted. |
| Age rating: user-generated content | Unchanged (Yes) | Already Yes for notes. |
| Age rating: other answers | Unchanged | Pre-moderation and the rules keep nudity, violence and the rest where they are. |
| App Review notes | Add how to add a photo with the review account, where Report this photo is, and that every photo is checked before it is shown (1.2) | |

## 14. Texts (planned: not in `ux.md` or `core/text` yet; build step 5 moves them there)

| key | text |
|---|---|
| `log.photo.head` | Photos |
| `log.photo.hint` | Add up to four photos of the place. They are checked before anyone else sees them. |
| `log.photo.take` | Take a photo |
| `log.photo.choose` | Choose from phone |
| `log.photo.remove` | Remove this photo |
| `log.photo.max` | You can add up to four photos to one visit. |
| `log.photo.public_warn` | If a photo is used, everyone can see it on the place with your name, under CC BY-SA 4.0. |
| `photo.pos.camera` | Where it was taken is sent with it (GPS ±{n} m). |
| `photo.pos.file` | Where it was taken, from the photo's own details, is sent with it. |
| `photo.pos.none` | No position is sent with this photo. |
| `photo.pos.off` | Where it was taken will not be sent. |
| `photo.pos.switch` | Send where it was taken |
| `photo.pos.why` | It helps the person who looks after the map put the pin in the right place. Only they see it. |
| `photo.camera_off_title` | The camera is off for Interesting Rocks |
| `photo.camera_off_body` | You can still choose a photo from your phone, or allow the camera in your phone's settings. |
| `photo.camera_settings` | Open settings |
| `photo.camera_none` | This phone has no camera the app can use. |
| `photo.bad_format` | This picture cannot be sent. Try another one. |
| `photo.too_small` | This picture is too small to show the place. Try another one. |
| `photo.read_failed` | The picture could not be read. Try again. |
| `photo.state.waiting` | Waiting to send |
| `photo.state.sending` | Sending… {percent}% |
| `photo.state.failed` | Could not be sent |
| `photo.state.pending` | Waiting to be checked |
| `photo.state.accepted` | Shown on the place |
| `photo.state.rejected` | Not used |
| `photo.state.expired` | Not checked in time |
| `photo.state.taken_down` | Taken down after a report |
| `photo.explain.waiting` | It will be sent when you are online. |
| `photo.explain.pending` | The person who looks after the map checks every photo before anyone else sees it. |
| `photo.explain.accepted` | Everyone can see it on this place, credited to {name}. |
| `photo.explain.rejected` | It was not used because {reason}. Only you can see this. |
| `photo.explain.failed` | The server could not use this photo: {reason}. |
| `photo.reason.blurry` | it is too dark or blurred to show the place |
| `photo.reason.other_place` | it does not show this place |
| `photo.reason.people` | people can be recognised in it |
| `photo.reason.private` | it shows something private, such as a home or a number plate |
| `photo.reason.rules` | it breaks the photo rules |
| `photo.reason.copy` | it may be someone else's photo |
| `photo.reason.duplicate` | the place already has photos like it |
| `photo.limit.day` | You have sent 20 photos today. The rest are kept on this phone and sent tomorrow. |
| `photo.limit.total` | Your account holds 200 photos. Remove some to send more. |
| `photo.limit.pending` | You have 30 photos waiting to be checked. The rest are sent once some are checked. |
| `photo.limit.server` | There is no room for new photos on our server just now. Yours is kept on this phone and sent later. |
| `photo.remove_title` | Remove this photo? |
| `photo.remove_body` | It goes from our server and from the place at once. Copies others made while it was shown are allowed by its licence. |
| `photo.remove_yes` | Remove |
| `photo.remove_no` | Keep it |
| `photo.removed` | Photo removed. |
| `photo.mine_head` | Your photos of this place |
| `report.sum.photos_one` | 1 photo |
| `report.sum.photos_other` | {n} photos |
| `reports.withdraw_photos` | Its photos stay. Remove them one by one if you want them gone too. |
| `photo_agree.title` | Before your first photo |
| `photo_agree.check` | Every photo is checked by the person who looks after the map before anyone else sees it. |
| `photo_agree.licence` | A photo that is used is shown to everyone on its place with your name, under the licence Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0). |
| `photo_agree.means` | Anyone may then copy and use it, even to make money, if they credit you and share what they make from it under the same licence. That cannot be taken back for copies already made. |
| `photo_agree.remove` | You can remove your photo from Interesting Rocks at any time. |
| `photo_agree.promise_head` | By sending a photo you confirm that: |
| `photo_agree.promise_own` | you took it yourself; |
| `photo_agree.promise_people` | nobody can be recognised in it unless they agreed, and no child at all; |
| `photo_agree.promise_rules` | it follows the photo rules. |
| `photo_agree.rules_link` | Read the photo rules |
| `photo_agree.licence_link` | Read the licence |
| `photo_agree.name_label` | Name to credit you with |
| `photo_agree.name_hint` | Shown with every photo you send. Any name you like, but not your email address. |
| `photo_agree.name_bad` | Use 2 to 40 letters, numbers or spaces, and no email or web address. |
| `photo_agree.agree` | I agree |
| `photo_agree.later` | Not now |
| `photo_agree.changed` | The photo rules have changed. Please read them again before your next photo. |
| `photo_flag.button` | Report this photo |
| `photo_flag.title` | Report this photo |
| `photo_flag.why` | What is wrong with it? |
| `photo_flag.person` | It shows a person who can be recognised |
| `photo_flag.offensive` | It is offensive or unpleasant |
| `photo_flag.unlawful` | It may be unlawful |
| `photo_flag.private` | It shows something private |
| `photo_flag.copy` | It is someone else's photo, used without permission |
| `photo_flag.wrong_place` | It is not this place |
| `photo_flag.other` | Something else |
| `photo_flag.note_label` | Anything to add (optional) |
| `photo_flag.hide` | Also hide photos by this person on this phone |
| `photo_flag.send` | Send report |
| `photo_flag.cancel` | Cancel |
| `photo_flag.sent` | Thank you. The person who looks after the map will look at it. It is hidden on this phone. |
| `photo_flag.offline` | You are offline. The photo is hidden on this phone. Report it again when you are online. |
| `photo_flag.contact` | You can also write to {contact}. |
| `card.host.app` | Interesting Rocks |
| `settings.hidden_people` | Photos hidden from {n} people |
| `settings.unhide` | Show them again |
| `account.credit_name` | Name on your photos: {name} |
| `account.credit_change` | Change |
| `account.credit_hint` | A new name is used for photos you send from now on. |
| `delete.body` (changed) | This deletes your account, the reports you sent and your photos from our server, straight away. The counts from your reports come off the places. Anything already used to correct the map for everyone stays, with nothing linking it to you. |
| `page.delete.body` (changed) | This deletes your account, your reports and your photos, straight away. Their counts come off the places. Corrections already made to the map stay, with nothing linking them to you. Backups and logs holding your details go within 14 days. |
| `page.export.notes` (changed) | Everything the Interesting Rocks server keeps about your account: your address, your devices, the places you marked, and the reports, photos and suggestions you sent. A report or photo holds where it was made, unless you said no. |
| `mail.notice.photos_one` | 1 photo |
| `mail.notice.photos_other` | {n} photos |
| `mail.notice.flags_one` | 1 reported photo |
| `mail.notice.flags_other` | {n} reported photos |
| `mail.notice.list` | {items} and {last} |
| `page.review.photo.title` | Photos waiting for review |
| `page.review.photo.to_photos` | Photos |
| `page.review.photo.to_flags` | Reported photos |
| `page.review.photo.empty` | No photos are waiting. |
| `page.review.photo.meta` | Sent {created} by {author} for {place}, taken {day}, {source}. |
| `page.review.photo.source.camera` | taken in the app |
| `page.review.photo.source.library` | chosen from the phone |
| `page.review.photo.credit` | Credit: {credit} |
| `page.review.photo.visit` | Visit log: {outcome}. |
| `page.review.photo.no_visit` | No visit log goes with it. |
| `page.review.photo.pos_phone` | Where it was taken, by the phone: {distance} m {direction} of the pin, accurate to {accuracy} m. |
| `page.review.photo.pos_file` | Where it was taken, from the photo's file: {distance} m {direction} of the pin. |
| `page.review.photo.pos_none` | No position came with it. |
| `page.review.photo.check_head` | Before you accept |
| `page.review.photo.check_place` | It shows this place. |
| `page.review.photo.check_faces` | No face can be recognised, unless small and by chance; never a child's. |
| `page.review.photo.check_plates` | No number plate can be read. |
| `page.review.photo.check_private` | No home, garden or window is the subject. |
| `page.review.photo.check_content` | Nothing sexual, violent, hateful, unlawful or advertising. |
| `page.review.photo.check_copy` | It does not look copied: no watermark, print or screenshot. |
| `page.review.photo.check_abuse` | If it may show the abuse of a child, do not use it (breaks the rules), keep no copy, and report it to the Internet Watch Foundation. |
| `page.review.photo.accept` | Accept |
| `page.review.photo.reject` | Do not use |
| `page.review.photo.reason` | Why not |
| `page.review.photo.flag_meta` | Reported by {count} phones. Latest {day}: {reasons}. |
| `page.review.photo.flag_note` | Words with a report: {note} |
| `page.review.photo.keep` | Keep it shown |
| `page.review.photo.take_down` | Take it down |
| `page.review.photo.hidden` | Hidden until you decide: three phones reported it. |
| `page.review.photo.space` | Photo space: {used} MB of {budget} MB. |
| `page.review.photo.space_low` | Photo space is nearly full. New photos are refused at {budget} MB. |
| `page.rules.title` | Rules for photos |
| `page.rules.own` | Send only photos you took yourself. |
| `page.rules.place` | Show the place: what it is, what state it is in, how to find it. |
| `page.rules.people` | Nobody should be recognisable unless they agreed, and never a child. |
| `page.rules.private` | Leave out number plates, the inside of homes and gardens, and anything else private. |
| `page.rules.content` | Nothing sexual, violent, hateful, threatening, unlawful or advertising. |
| `page.rules.name` | The name you are credited with follows the same rules. |
| `page.rules.enforce` | Photos that break these rules are not used, are taken down when reported, and can stop you sending more. |
| `page.rules.report` | To report a photo, tap Report under it, or write to {contact}. |

## 15. Tests planned (ids in testing.md's manner; tags `[REQ-22]`, plus `[REQ-13]` or `[REQ-14]` where noted)

| Id | Level | Proves (REQ-22's evidence) |
|---|---|---|
| SV-PHOTO-01 | server | Migration 0005 on a database holding rows of every earlier table; every read of the photo package runs. |
| SV-PHOTO-02 | server | Upload: 201; a repeat is 200 without the file part being read; same id with another SHA-256 is 409. |
| SV-PHOTO-03 | server | Signed out 403; feature off 404; a muted author is answered the same and never queued. |
| SV-PHOTO-04 | server | JPEG by signature only: PNG, HEIC, GIF, a renamed text file are 422 `bad_image`; `record` after `file` is 400. |
| SV-PHOTO-05 | server | Over 6000 px a side or 24 MP refused before decoding; a body over 8 MB is 413; a SHA-256 mismatch is 422. |
| SV-PHOTO-06 | server | Copies hold no APP1, APP13 or COM segment; an upload with GPS EXIF yields copies with none; Orientation 6 is turned. [REQ-14] |
| SV-PHOTO-07 | server | Limits: four per visit, 20 a day, 200 in all, 30 pending, two uploads at once. |
| SV-PHOTO-08 | server | Disk budget and free-space floor: 503 `photos_full`, nothing written, temporary file gone. |
| SV-PHOTO-09 | server | E35 serves accepted only: pending, rejected, removed, hidden and a muted author's give the same 404. |
| SV-PHOTO-10 | server | E33: accepted only, newest first, at most 8, no position, id or email; `author` differs from the review handle. [REQ-14] |
| SV-PHOTO-11 | server | E30 and E31: the author sees every state and reason; another account gets 404. |
| SV-PHOTO-12 | server | E32 removes files and position at once; repeat 200; the row goes after 30 days. |
| SV-PHOTO-13 | server | Review: accept publishes; reject needs a reason and deletes files; undo within 24 h; non-reviewer 403; CSRF. |
| SV-PHOTO-14 | server | Flags: one per device and photo; three devices hide; keep restores; take down deletes; 10 an hour. |
| SV-PHOTO-15 | server | Review notice counts new photos and flags apart, once, never as a reminder (extends SV-NOTICE). |
| SV-PHOTO-16 | server | Account deletion deletes every photo, accepted ones too, its files and its devices' flags. [REQ-14] |
| SV-PHOTO-17 | server | Prune: 90 days pending becomes expired with files deleted; orphan files and stale temporary files go. |
| SV-PHOTO-18 | server | E19 lists photos with position and agreement; the corrections export is byte-identical with and without photos. |
| SV-PHOTO-19 | server | Position never in E33, a public file, the export or a log line. [REQ-14] |
| SV-PHOTO-20 | server | CORS preflight for E29 from both app origins; review photo pages allow `img-src 'self'`, others still `default-src 'none'`. |
| SV-PHOTO-21 | server | A largest-allowed upload decodes under the unit's memory limit with one decode at a time (peak printed). |
| CU-PHOTO-01 | core unit | Record builder and validation read the shared fixtures `core/fixtures/photos/` that the Go tests read. |
| CU-PHOTO-02 | core unit | Position rule: camera uses a fix by the report rule; chosen uses the file only; the switch sends none. [REQ-14] |
| CU-PHOTO-03 | core unit | Status words for every local and server state; an outdated agreement asks again; credit name rules. |
| AU-PHOTO-01 | app unit | Photo outbox: one id, sent after its report, once after a dropped answer, under its own account only. |
| AU-PHOTO-02 | app unit | Every row of `error-codes.json` plus `photos_full`, `photo_limit`, `agreement_outdated`, `bad_image`. |
| AU-PHOTO-03 | app unit | A queued photo survives a restart (file and row); a removal queued offline is sent. |
| AU-PHOTO-04 | app unit | Upload port with Uppy against a fake XHR: record before file, bearer header, progress, no Uppy retry. |
| AU-PHOTO-05 | app unit | Capture adapter: camera refused gives the dialog; a non-JPEG is converted or refused; too small refused. |
| AU-PHOTO-06 | app unit | Hiding: a reported photo and a hidden author's photos are left out of the card. |
| CT-PHOTO-01 | component | Agreement screen: name rules, "I agree" records version and time, "Not now" adds nothing. |
| CT-PHOTO-02 | component | Log a visit Photos row: up to four, one position line per photo, the switch, remove. |
| CT-PHOTO-03 | component | Own photos in each state on the card and in My reports; Remove. |
| CT-PHOTO-04 | component | Card carousel: data photos first, then people's with "via Interesting Rocks"; Report only on people's. [REQ-13] |
| CT-PHOTO-05 | component | Report dialog: reasons, note, hide tick, offline line, contact. |
| BE-PHOTO-01 | browser e2e | Sign in, log a visit with a chosen photo, accept it on the review page, see it credited on the card in a second browser context; the served file has no EXIF. |
| BE-PHOTO-02 | browser e2e | Offline: queued, sent once when back online, no duplicate after a dropped answer. |
| BE-PHOTO-03 | browser e2e | Not used: the author sees the reason; another context never sees it; its address is 404. |
| BE-PHOTO-04 | browser e2e | A signed-out device reports a photo; three hide it; the reviewer takes it down. |
| BE-PHOTO-05 | browser e2e | Deleting the account removes its accepted photo from the card for others. [REQ-14] |
| ST-PHOTO-01 | checks | The merged manifest has no CAMERA, READ_MEDIA_*, READ_EXTERNAL_STORAGE or ACCESS_MEDIA_LOCATION. |
| ST-PHOTO-02 | checks | The licence lists carry Uppy's packages and the camera plugin's native libraries. |
| IOS-PHOTO-01 | iOS project | Info.plist holds the three purpose strings with the words of section 13. |
| EM-PHOTO-01 | emulator | Take a photo with the emulator's camera: no permission dialog; it reaches the emulator server. |
| EM-PHOTO-02 | emulator | Choose a pushed JPEG with GPS EXIF from the photo picker: sent with no position. |
| EM-PHOTO-03 | emulator | A pushed HEIC arrives on the server as a JPEG. |
| EM-PHOTO-04 | emulator | Network off: queued; network on: sent once. |

## 16. Build plan

Each step is one agent in one sitting, ends with `make verify` green, and is committed. Two lines run side by side:
the server (1 to 4) and the app (5 to 9); 10 and 11 need both; 12 and 13 need 11.

1. **Server: the photo package.** `internal/photo`: record validation, JPEG check, size limits, EXIF orientation
   parser, area-average resize, the two copies; fixtures `core/fixtures/photos/`. Proved by SV-PHOTO-04 to 06, 21.
2. **Server: upload and own photos.** Migration 0005, settings, E29 to E33, E35, the feature flag in E03, limits,
   disk budget, CORS, api.md and server.md brought into line. SV-PHOTO-01 to 03, 07 to 12, 19, 20.
3. **Server: review.** E36, E37, the pages and their CSP, mute, the notice counts, prune, account deletion, E19.
   SV-PHOTO-13, 15 to 18.
4. **Server: reports of photos and the rules page.** E34, `/rules`, flags in review. SV-PHOTO-14.
5. **Words.** Section 14 into `ux.md` (S-08, S-09, S-12, S-13, S-15, S-20 and the appendix), section 12 into
   `privacy.en-GB.md`, `make text`. Proved by the three text checks and the server's text tests. Before 6 to 9.
6. **App: outbox and upload.** Dependencies `@uppy/core`, `@uppy/xhr-upload` and `@capacitor/camera` added by the
   build runner first (I-16). `UploadPort` (phone, browser, fake), user database migration 4, the `photos` job,
   core record builder and position rule. CU-PHOTO-01 to 03, AU-PHOTO-01 to 04; bundle size into `budgets.json`.
7. **App: capture.** `CapturePort` over the camera plugin, the browser file-input fallback, the camera-refused
   dialog, format and size checks. AU-PHOTO-05.
8. **App: screens for one's own photos.** Agreement, the Photos row in Log a visit, own photos on the card, in My
   reports and in Account. CT-PHOTO-01 to 03.
9. **App: people's photos.** Card carousel from E33, credit, viewer, report dialog, hiding and Settings row.
   AU-PHOTO-06, CT-PHOTO-04, 05.
10. **End to end in the browser.** BE-PHOTO-01 to 05 against the real server.
11. **Native.** Android: merged-manifest refusals, licence list; iPhone: the three purpose strings, licence list.
    ST-PHOTO-01, 02, IOS-PHOTO-01.
12. **Android emulator.** EM-PHOTO-01 to 04 (the emulator's virtual camera, files pushed to its picker, network off
    and on). Must be proved here: no camera permission is asked or held; the picker hands over JPEG from a HEIC; a
    chosen photo's position is hidden by Android; a queued photo is sent once after the network returns.
13. **iPhone.** The CircleCI simulator build with the purpose strings (one Mac run). Cannot be proved without a real
    iPhone: the camera question and its refusal path; the library picker with real HEIC photos and their position;
    `crypto.subtle` for the SHA-256 in the WebView on `capacitor://`; an upload on a mobile connection.
14. **Release.** The server deployed with `PHOTOS_ENABLED=1`, then the app; the declarations of section 13 entered with
    the build; the privacy notice live first.
15. **Stage B, comments.** Endpoints E39 to E42 (create, place list, delete own, report) on the same tables' pattern
    (`comments`, `comment_flags`), the card's Comments section, the same review, notice, hiding and deletion; its words
    and tests in a follow-up of this file.

## 17. For the owner

1. Licence: people's photos are CC BY-SA 4.0, like Geograph's; CC BY or CC0 are the alternatives.
2. Upload: Uppy's plain upload, not tus: a dropped upload of a 1 MB photo starts again (tus would need 119 Go modules).
3. Deleting an account deletes all its photos, accepted ones too, so the map loses them.
4. A photo not used is deleted from the server; its sender keeps the record, the reason and their phone's small copy.
5. People choose the name they are credited with (any name, not an email); it is frozen per photo.
6. Limits: four photos a visit, 20 a day, 200 per account, 2 GB on the server in all.
7. Three reports from different phones hide a photo until you decide.
8. A chosen photo carries a position only if its file has one, which Android never gives the app.
9. Comments come after photos (stage B); the visit log's note stays private.
10. Photo files are not backed up off the machine until you choose a place for them.

## Sources (read 10 December 2026)

- Google Play, User Generated Content: https://support.google.com/googleplay/android-developer/answer/9876937
- Apple, App Review Guidelines 1.2: https://developer.apple.com/app-store/review/guidelines/
- Apple, App privacy details: https://developer.apple.com/app-store/app-privacy-details/
- Capacitor camera plugin (8.1 API: `takePhoto`, `chooseFromGallery`, permissions, formats): https://capacitorjs.com/docs/apis/camera
- Android photo picker: https://developer.android.com/training/data-storage/shared/photopicker
- Android media location ("the system hides location information by default"): https://developer.android.com/training/data-storage/shared/media
- Uppy XHR upload options: https://uppy.io/docs/xhr-upload/ ; Uppy licence (MIT): https://github.com/transloadit/uppy/blob/main/LICENSE
- tusd's module and its requirements: https://github.com/tus/tusd/blob/main/go.mod
- Creative Commons BY-SA 4.0 deed: https://creativecommons.org/licenses/by-sa/4.0/
