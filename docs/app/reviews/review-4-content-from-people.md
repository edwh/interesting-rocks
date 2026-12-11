# Review 4: photos, added places and comments from people, after their release (10 and 11 December 2026)

Three features that take content from the public went live on 10 December 2026, each built in a day and released
without an independent review, by the owner's rule of shipping first: photos on a visit log (0.4.0), adding a place
(0.5.0) and comments on a place (0.6.0). This is their review (REQ-16).

Three reviewers, each with its own lens and the same frozen copy of the released source (commit 0ee3297), none seeing
another's work, none allowed to change it or to reach the live service. Each had to trace every finding through the
code, and to run a test where one could show it. The lead session then checked every finding against the code itself
before anything was changed (the "Check" line of each). Real findings went to four fixers, each with its own part of
the tree, each fix to start from a test that fails on the released code.

25 findings; the check confirmed all 25 (two pairs are one fault seen through two lenses: A2 with P1, A3 with P2).
Eight are serious. None is known to have harmed anybody: the live server held five accounts, three of them the
operator's own, when they were found.

| Lens | Findings | Serious |
|---|---|---|
| The server: what a stranger, another account or a malformed upload can do | S1 to S8 | S1, S2, S3 |
| What people are told about their data, against what the code does | P1 to P10 | P1, P2 |
| The phone: what it keeps, queues, sends and shows | A1 to A7 | A1, A2 (P1), A3 (P2) |

State of each finding: at the end of its entry, with the commit that mended it and the tests that failed before it.
All four branches were merged by 01:05 UTC on 11 December 2026; two findings (S7, S8) are accepted as they are and
said (decision I-62). Every fix on the server is live: S1 and S2 since 00:27, the rest since 01:27 UTC on 11
December. The fixes in the app are in version 0.6.1, released on Google Play at 02:19 and on the App Store by 02:54
UTC on 11 December 2026 (its release build first passed a nine-step check on the emulator against the live server).
Nothing of this review is left to do.

## The server

### S1 (high) A small JPEG can need more memory to decode than the server has, and stop it

- Requirement: REQ-17 (the server runs unattended within its memory), REQ-22.
- Where: `server/internal/photo/photo.go` (`Make` checks only the side and the pixel count read from the header);
  the unit's limits in `server/deploy/interesting-rocks.service` (256 MB for Go, 400 MB at most).
- What happens: any signed-in account uploads a progressive JPEG of 6000 by 4000 pixels, 280 to 370 KB. It passes
  every check. The decoder keeps every coefficient of a progressive file (width times height times components times
  4 bytes) beside the image: 370 MB for three components, 580 MB for four. The unit is killed and restarted; the
  limiter that should stop a repeat lives in memory and starts full again.
- What should happen: no file that passes the checks can need more memory to decode than a stated bound.
- Evidence: the reviewer's files made with an image library and measured: baseline 91 MB, progressive three
  components 372 MB, progressive four components 583 MB; through the upload route the answer was 201 with the
  process at 582 MB.
- Check: confirmed by reading `Make` and the decoder's own allocation of coefficients.
- Mend (decision I-61): the server reads the frame header before decoding: a progressive file, and a file of four
  components, only up to 2048 by 2048 pixels in all, which is every such file a released app can send; other
  baseline files keep their limits. Refused as `bad_image`.
- State: fixed in 1e93c84 (merged at 5279f0e). Tests: SV-PHOTO-26, SV-PHOTO-27 (the most memory a decode can now take:
  171 MiB for the worst baseline file, 113 MiB for the worst progressive one), SV-PHOTO-28 (the count of scans). On the
  live server since 00:27 UTC on 11 December 2026, and proved there: an honest baseline photo and an honest progressive
  one of 2048 px were stored; the reviewer's two files and a file of 5,000 repeated scans were each refused as
  `bad_image` within 50 ms; the server's memory peaked at 49 MB and it did not restart.

### S2 (high) One upload can keep the server's processor busy for twenty minutes

- Requirement: REQ-17, REQ-22.
- Where: `server/internal/photo/photo.go` (nothing bounds the number of scans; the request's deadline does not stop
  a decode once begun).
- What happens: a progressive JPEG with one small scan repeated thousands of times is valid and tiny. Each scan
  loops over every block: a file of 744 KB took 122 s of processor, one of 8 MB would take about 22 minutes.
  Meanwhile every other upload waits for the one decode at a time and fails.
- What should happen: the work a file can ask for is bounded before decoding starts.
- Evidence: the reviewer's builder of such files and timings on one processor (1,000 scans 11 s; 10,000 scans 122 s).
- Check: confirmed by reading; the decoder has no limit of its own.
- Mend (I-61): scans are counted first, by walking the file's segments; more than 40 is refused (an ordinary
  progressive file has 6 to 18), and so is a baseline file that names a component in more than one scan.
- State: fixed in 1e93c84 (merged at 5279f0e). Tests: SV-PHOTO-26, SV-PHOTO-27 (the most memory a decode can now take:
  171 MiB for the worst baseline file, 113 MiB for the worst progressive one), SV-PHOTO-28 (the count of scans). On the
  live server since 00:27 UTC on 11 December 2026, and proved there: an honest baseline photo and an honest progressive
  one of 2048 px were stored; the reviewer's two files and a file of 5,000 repeated scans were each refused as
  `bad_image` within 50 ms; the server's memory peaked at 49 MB and it did not restart.

### S3 (high) One account can hide anybody's accepted photo or comment for good

- Requirement: REQ-22 (what the owner accepted is shown until the owner decides otherwise).
- Where: `server/internal/privacy/privacy.go` and `server/internal/comments/store.go` (deleting an account deletes
  the reports its devices made; nothing works the hidden mark out again); the reported lists show only items with
  open reports; "keep" needs an open report.
- What happens: three devices signed in to one account report an item, which hides it. The account is deleted. The
  reports go; the item stays hidden, is on no list the owner sees, and "keep" is refused. Its sender still sees it
  as accepted.
- What should happen: an item is hidden only while the reports that hide it exist.
- Evidence: the reviewer's test through the review routes: after the deletion, open reports 0, hidden 1, the public
  file 404, the reported list empty, keep answered `not_pending`.
- Check: confirmed by reading the deletion and every writer of the hidden mark.
- Mend: with S4, decision I-58.
- State: fixed in f012e0b (merged at c5f9fb8). One rule for photos and comments in a package of its own (`server/internal/hiding`),
  worked out again at every report, keep and its undo, account deletion, mute and unmute, and daily. Tests:
  SV-PHOTO-30 to 32, SV-COMMENT-15; the browser tests BE-PHOTO-04 and BE-COMMENT-04 now show both halves end to
  end (b076a0b): reports from phones that are not signed in hide nothing; those of three accounts hide.

### S4 (medium) "Three phones' reports" is three unauthenticated registrations from one client

- Requirement: REQ-22; `photos.md` 9.2 and decision I-50 as they stood.
- Where: `server/internal/photo/flags.go`, `server/internal/comments/store.go` (an item is hidden at three devices'
  open reports); `server/internal/api/devices.go` (a device is one request, five at once from an address).
- What happens: a script registers three devices and reports an item: it disappears for everyone until the owner
  decides. After a keep, three fresh devices hide it again.
- What should happen: the design said devices, and the code does what it said. The rule was too weak.
- Evidence: the reviewer's test from one address: hidden after three registrations, shown after keep, hidden again
  after three more.
- Check: confirmed by reading.
- Decision I-58: an item is hidden only while open reports of it exist from devices signed in to at least three
  different accounts (neither muted nor the stores' test account), and only if the owner has not already kept it.
  Every report, signed in or not, still reaches the owner at once on the reported lists and in the notice mail. The
  mark is worked out again at every event that can change it and once a day.
- State: fixed with S3 in f012e0b (merged at c5f9fb8); the same tests.

### S5 (medium) Two accounts that stall their uploads block uploads for everybody

- Requirement: REQ-22.
- Where: `server/internal/api/photos.go` (the upload takes one of two slots before its file has arrived; the body
  may take 120 s).
- What happens: two accounts each send the start of an upload and stop. Every other upload answers `busy` for up to
  140 s, and they can repeat it for ever; no row is written, so no limit counts it.
- What should happen: a slow or stalled client holds nothing that another upload needs.
- Evidence: the reviewer's test over a real socket: an honest upload answered 503 while two were stalled.
- Check: confirmed by reading the order of the slot and the reading of the file.
- Mend: the file is received first (at most eight at once, one per account, ended when it makes no progress), and
  only then is the decode slot taken.
- State: fixed in eaa0a2d (merged at c9790a3). Test: SV-PHOTO-29, over a real socket: with seven uploads stalled an
  honest one is stored; the ninth receiver is told busy; each stalled upload is ended after 15 s and leaves no file.
  The room kept free in the disk budget rose from 3 MB to 88 MB for the eight files that may be arriving.
  On the live server since 01:27 UTC on 11 December 2026, and proved there: a stalled upload by the stores' test
  account was ended after 15.0 s and left nothing.

### S6 (low) Reports of an item whose acceptance was undone and which was then rejected stay open for ever

- Requirement: REQ-14; the notice: a report "is deleted 180 days after it is decided".
- Where: `server/internal/photo/review.go`, `server/internal/comments/review.go` (undo and reject leave the item's
  reports open; the prune deletes only decided ones).
- What happens: such reports, with the reporting device's id and the words typed, are never decided, so never
  deleted, and are on no list.
- Evidence: the reviewer's test: one open report left after 400 days and a prune.
- Check: confirmed by reading.
- Mend: no report can be open on an item that is not accepted; when an item leaves that state its open reports are
  closed, and the prune closes any older ones.
- State: fixed in f012e0b (merged at c5f9fb8). Tests: SV-PHOTO-33, SV-COMMENT-16. A report closed because its item is no longer
  shown is kept as taken down (the schema has no other closed state) and deleted 180 days later.

### S7 (low) A published place's id shows the moment its sender pressed Send

- Requirement: REQ-14.
- Where: `server/internal/export/export.go` (the published id is `ir-` and the proposal's own id, decision I-46; the
  id's first 48 bits are the phone's clock in milliseconds).
- What happens: for a place put at the phone's position, the public data says that somebody stood at that spot at
  that moment. Not who.
- Check: confirmed by reading.
- Decision I-62: accepted and said. The phones in people's hands find their own place in the data by that id, so it
  cannot change without leaving them with two pins. The privacy notice now says that the public id shows the moment
  the place was sent (commit b27bafe).
- State: accepted; the notice corrected in b27bafe.

### S8 (low) Removing a waiting place frees its place in the account's limits

- Where: `server/internal/places/store.go` (a waiting proposal that its sender removes is deleted outright, so the
  counts of 10 a day and 20 waiting do not see it).
- What happens: an account can send 10, remove them and send 10 more. One a minute still holds, the queue never
  holds more than 20 of an account's, and the owner can mute.
- Check: confirmed by reading.
- Decision I-62: accepted as it is; `api.md` says so.
- State: accepted; `api.md` says so (4e735d5, merged at c5f9fb8).

### Tried and found sound (the server)

Every route that takes an id or a key is tied to its owner (another account gets 404). Only accepted, unhidden items
of accounts neither muted nor the stores' test account reach a public route, the notice or the export; an exported
place carries its id, layer, name, position, description and day and nothing else. File names are built only from
keys the server made. The upload's record comes first and is checked; the file is checked against its declared size
and hash; the copies carry no metadata; the temporary file goes on every path. Repeated ids are safe under
concurrency. Every review route asks for a reviewer on every call; the review pages check session, origin and CSRF;
the cookie is confined to the review pages. All HTML is escaped by the template package; the notice mail carries
counts only. With a feature's switch empty its routes are not there. The client's address is taken only from
configured proxies.

### Not looked at (the server)

The inside of the review package beyond how it is called; the older deletion pages; the proxy's log filter; the
command line beyond the export's field list; the app.

## What people are told, against what the code does

### P1 (high) On a shared phone the next person's photos go out under the first person's name and agreement

- The same fault as A2, below. Told: a photo carries "the name you chose to be credited with and your agreement to
  the photo licence"; accepted photos are shown "with the name you chose".
- State: fixed in 40c38a3 (merged at e1bd9ae), decision I-59; the tests are listed under A2.

### P2 (high) A kept visit log, with its photos and their positions, is shown to the next account and sent under it

- The same fault as A3, below. Told: "If someone else signs in on your phone, your reports and the marks you have
  not yet sent stay on the phone, hidden from them and sent only when you sign in again; if you have not signed in
  on that phone again within 90 days, they are deleted from it."
- State: fixed in 8f2411e (merged at e1bd9ae), decision I-60; the tests are listed under A3. The notice's sentence
  now names kept visit logs, photos, places and comments, and says whose the credit name is (eb0976a).

### P3 (medium) The public lists give a code that links everything one account sends, and each photo's day

- Told: an accepted photo is shown "with the name you chose and the licence you agreed to"; nothing of a code or a
  day.
- Where: `server/internal/api/photos.go` (E33 gives `author` and `takenDay`), `server/internal/api/comments.go` (E46
  gives `author`). The code is the same for all of an account's photos and comments, across a change of name.
- What happens: a person who credits early items with their real name and later ones with another can be linked by
  anybody who reads the lists. The day of the visit is given though no app shows it.
- Check: confirmed by reading; the app reads the day only if present and shows it nowhere.
- Mend: the code is how a phone hides a person and stays; the privacy notice now says what it is and what it shows
  (b27bafe). The day is no longer given.
- State: the notice corrected in b27bafe; the day no longer given since 1ec3459 (merged at c5f9fb8; SV-PHOTO-37).

### P4 (medium) On a second phone the app says the note of an added place is private when it is published

- Told: "Only you and the person who checks it can see your note." (the line meant for a place sent under the first
  rules).
- Where: `mobile/app/lib/places/card.ts` (the line is chosen by the version of the rules in the row's record); a
  place first learnt from the server's list has no version in it, because the list did not give one
  (`server/internal/places/store.go`).
- Check: confirmed by reading both sides.
- Mend: the list gives the version; the card shows the private line only for a known version 1, the public line for
  a known version 2 or later, and neither when it does not know.
- State: fixed: the list in 1ec3459 (merged at c5f9fb8; SV-PLACE-18), the card in c2f23aa (merged at bf5386a; AU-PLACE-08,
  CT-PLACE-07).

### P5 (medium) The phone's removal of a picture's metadata keeps whatever follows the picture in the file

- Told: "No position is sent with this photo." when the person switches it off.
- Where: `core/src/photos/jpeg.ts` (`stripJpegMetadata` copies from the start of the scan to the end of the file).
- What happens: a JPEG of 2048 px or less that needs no turning is sent as it is with its metadata segments taken
  out. Anything after the end of its picture goes too: a second picture with its own position (as multi-picture
  files have), a gain map, an appended video. The server keeps none of it, but it is sent.
- Evidence: the reviewer built a JPEG followed by a second whose EXIF held a position, ran the function, and read
  the position back out of the output.
- Check: confirmed by reading the function.
- Mend (I-61): a chosen JPEG is sent unchanged only when it is a plain baseline file of one or three components
  with no multi-picture index, and then only up to the marker that ends its picture; every other is redrawn.
- State: fixed in d29aa81 (merged at bf5386a). Tests: CU-PHOTO-13 (a multi-picture file made of two JPEGs, the
  second with a position: no byte of the second is in the output), AU-PHOTO-14 (a progressive file and a
  four-component file are each drawn again).

### P6 (medium) With a feature switched off on the server, deletion and the keeping periods stop being kept

- Told: "We delete ... your photos and comments ... within 30 days"; a report is "deleted 180 days after it is
  decided".
- Where: `server/internal/api/privacy.go` (photo files are deleted only while photos are on), the photo and comment
  prunes (they return at once when their feature is off).
- Check: confirmed by reading.
- Mend: the deletion of files and the prunes run whatever the switches say.
- State: fixed in 3a29a69 (merged at c5f9fb8). Tests: SV-PHOTO-34, SV-COMMENT-17.

### P7 (medium) The download of one's data leaves out the reports one made of photos and comments

- Told: "You can download your data."
- Where: `server/internal/privacy/privacy.go` (deletion treats those reports as the account's; the download does not
  list them).
- Check: confirmed by reading both functions.
- Mend: the download lists them, and its page says so.
- State: fixed in 98b14a7 (merged at c5f9fb8). Tests: SV-PHOTO-35, SV-COMMENT-18.

### P8 (low) A released place keeps the phone's position as sent and exact times; one sentence was untrue of places put at one's own position

- Told: "our server keeps only the place itself, with nothing linking it to you"; "Where your phone was ... never
  published".
- Where: `server/internal/places/store.go` (releasing clears the account, the note, the separate position and the
  nearby list, and leaves the position as sent, its accuracy and the times). And a place put with "Use my position"
  is published at the phone's position, which the sentence denied.
- Check: confirmed by reading.
- Mend: releasing also puts the final position in place of the sent one where the place was moved, and clears the
  accuracy, the method, the time of agreement and the time of day it was made. The notice and the rules for places
  now say that only a place put by hand keeps the phone's position unpublished (b27bafe; the rules' row in
  `review4-app-2`).
- State: fixed: the notice in b27bafe; the release in 9817f9c and d0698be (merged at c5f9fb8; SV-PLACE-17 and 19; places released
  before are released again by the new rule at the next daily prune); the rules' row in 0bf74ee (merged at bf5386a).

### P9 (low) "Goes from our server at once" was true only of the content

- Where: a removed photo or comment keeps a row for 30 days with the name it was credited with; an accepted photo's
  file may be kept by a phone for an hour, a place's comments for ten minutes.
- Check: confirmed by reading.
- Mend: removing clears the name; the notice now says what is deleted at once, what record is kept for 30 days and
  why, and how long a phone that already had the item may show it (b27bafe).
- State: fixed: the notice in b27bafe; removing clears the name since ab0dad7 (merged at c5f9fb8; SV-PHOTO-36, SV-COMMENT-19),
  and the daily prune clears it on rows removed before.

### P10 (low) Android's backup carries more than "your lists and reports"

- Where: the backup takes the whole of the app's own database, which also holds the details of photos, places and
  comments sent and the visit logs kept for later.
- Check: confirmed by reading the backup rules.
- Mend: the notice says so (b27bafe).
- State: corrected in b27bafe.

### Checked and kept (what people are told)

The server keeps no uploaded file, and both copies are made again from the pixels with no metadata. The position of
a photo is shown only on the review pages and is cleared when the photo is rejected, taken down, expired or removed.
The licence is fixed on both sides, the credit frozen with each item, the agreement's version and time stored. The
note of a place sent under the first rules is not offered as its description. The export carries nothing of the
sender. A place's separate position is sent only for a place put by hand with the tick on. A comment carries no
position. The review notice carries counts only. The server's request log holds no query, body or address. Account
deletion removes photos with their files, comments, reports made from its devices and unaccepted places, in one
transaction. Backups are kept inside the promised periods. Rows on the phone are written and sent for their own
account, forgotten after 90 days and deleted with the account. The list of hidden people stays on the phone.

### Not looked at (what people are told)

The live server's settings and its proxy's logs; what the camera library returns on an iPhone; iPhone backups beyond
the database being left out of iCloud; the web deletion page; the App Store answers in detail; the advertising kit.

## The phone

### A1 (high) Photos added to a visit log can be lost when Save report is tapped

- Requirement: REQ-22 (a photo a person adds is kept until it is sent or they remove it).
- Where: `mobile/app/lib/reports/service.ts` (Save queues the report and drops the kept draft),
  `mobile/app/components/report/LogVisitLayer.vue` (only afterwards are the photos given their rows), the sweep at
  start-up that deletes any photo file named by no row and no draft.
- What happens, four ways: (a) the app is stopped while the report is being sent, before the photos have rows;
  (b) photos are off or not yet known to be on at Save: they are passed over in silence; (c) a photo is refused when
  queued (its id is made from the phone's own clock, not the corrected one, so a wrong clock fails every photo; or
  the agreement must be asked again); (d) the report is refused and the draft is restored without the photos added
  since the sheet opened, or not restored. In each the files are deleted at the next start and the report goes
  without them.
- Evidence: the reviewer's test: Save drops the draft, and the sweep then deletes the file.
- Check: confirmed by reading the order of the steps in Save.
- Mend: from the moment a photo's file is written until it is sent or removed, a kept draft or a row names it,
  whatever instant the app is stopped; where the photos cannot be queued the person is told and they stay in a kept
  draft; photo ids take the corrected clock.
- State: fixed in 092a428 and 34a2569 (merged at e1bd9ae). Before the report is sent, Save replaces the sheet's draft
  by one that keeps the photos for that report; it is dropped when each photo has its row, and stays, with words
  that say so (`log.photos_kept`), when any could not be queued. Tests: AU-REPORTS-59 (the named files at each
  instant; way a), AU-REPORTS-60 and CT-PHOTO-09 (way b), AU-REPORTS-61 and CT-PHOTO-10 (way c), AU-REPORTS-62 (way
  d), AU-LOGFLOW-09 (the words).

### A2 (high) The agreements and the credit name belong to the phone, not the account

- Requirement: REQ-13 (a photo is credited to the person who sent it), REQ-14, decision I-36.
- Where: the three agreement records in the phone's settings (`core/src/photos/agreement.ts`,
  `core/src/comments/agreement.ts`, `core/src/proposals/agreement.ts`); nothing clears them at sign-out, at a change
  of account or when the account is deleted.
- What happens: A agrees with a name and signs out. B signs in on the same phone and adds a photo or a comment: B is
  shown no rules, and the item goes out under B's account credited with A's name; Account shows B that name as
  theirs.
- Check: confirmed by reading every reader of the three records.
- Decision I-59: an agreement and its name belong to the account that made it; a record of another account, or one
  with no account (every record made up to 0.6.0), counts for nobody. So each person is asked once more after the
  update, with the name field empty.
- State: fixed in 40c38a3 (merged at e1bd9ae). Tests: CU-PHOTO-14, CU-COMMENT-03, CU-COMMENT-04, CU-PLACE-21 (the
  records and the one name, by account), CT-PHOTO-11, CT-COMMENT-07, CT-PLACE-08 (the second person is asked, with
  an empty name, for a record of another account and for one with none), CT-ACCOUNT-18 (Account shows no name),
  AU-PHOTO-16 (deleting the account removes the records).

### A3 (high) A kept visit log with photos and positions moves to whoever signs in next

- Requirement: REQ-14, decision I-36 (which left drafts out because they then held no position; since 0.4.0 they
  hold photos with positions).
- Where: `mobile/app/lib/reports/drafts.ts` (a draft is one setting for a place, with no account); the 90-day rule
  and account deletion do not touch drafts or their files.
- What happens: A keeps a visit log with photos and signs out. B signs in, sees it in My reports and on the place,
  opens it with A's note and photos, and can send it as theirs.
- Check: confirmed by reading.
- Decision I-60: a draft belongs to the account that kept it; only that account sees, opens or sends it; the 90-day
  rule and account deletion remove it with its files; drafts kept by versions up to 0.6.0 go to the account the
  phone's rows belong to.
- State: fixed in 8f2411e (merged at e1bd9ae). A draft is kept under its place and its account, so two accounts'
  drafts for one place do not meet. Tests: AU-DRAFT-08 to 10, AU-REPORTS-58, AU-USR-66 (the 90-day rule),
  AU-ACCOUNT-71 to 74 (deletion; drafts of older versions claimed by the phone's account).

### A4 (medium) Removing a photo the server may already hold deletes it on the phone and sends no removal

- Where: `core/src/photos/outbox.ts` (a waiting row is deleted whatever has been tried; the file is read before the
  row is marked as being sent).
- What happens: (a) the answer to an upload was lost: the server holds the photo, Remove deletes it here and tells
  the server nothing, the reviewer may publish it, and it comes back as "sent from another phone"; (b) Remove is
  tapped while the file is being read: the row goes and the photo is uploaded all the same.
- Evidence: two tests by the reviewer in the photo job's own harness.
- Check: confirmed by reading; comments and places already treat a tried row as one the server may hold.
- State: fixed in e13e083 (merged at bf5386a), for photos, comments and places alike. Tests: AU-PHOTO-11,
  AU-COMMENT-07, AU-PLACE-07.

### A5 (low) While photos wait for a limit to pass, the whole sync runs every five minutes

- Where: `core/src/photos/outbox.ts` (`hasWork` ignores the kept wait). Nothing is sent twice.
- State: fixed in e13e083 (merged at bf5386a). Test: AU-PHOTO-12.

### A6 (low) A photo removed on another phone can stay shown as sent for ever

- Where: `core/src/photos/outbox.ts` (the server forgets a removed row after 30 days; the photo news never drops a
  row the server no longer lists, as comments and places do).
- State: fixed in e13e083 (merged at bf5386a). Test: AU-PHOTO-13.

### A7 (low) One's own comment can be drawn twice, once as somebody else's

- Where: `mobile/app/lib/comments/peopleComments.ts` (own comments are matched to the public list by the server's
  key, which a row whose answer was lost does not have).
- What happens: until the next news, the card draws it as the person's own and again as another person's, with
  Report and the offer to hide its sender.
- State: fixed in e99794a (merged at bf5386a): an own comment with no key yet is matched to the public list by its
  words, day and name, and drawn once, as one's own. Tests: AU-COMMENT-08, CT-COMMENT-06. The same question asked of
  photos found the same fault: one's own accepted photo was drawn in the place's photos as well as under "Your
  photos", with "Report this photo" under it; fixed in 37b7753 (CT-PHOTO-08, AU-PHOTO-15).

### Walked and found sound (the phone)

Each queue is sent only under the account it was written under, and stops when the account changes. A lost answer
is safe to repeat. A row found half sent after the app was killed is sent again. Every answer in the shared table of
error codes is treated as it says, in all three queues. Removing in every state, for comments and places. News drops
rows only after a complete listing. Sign-out with rows waiting and sign-in as someone else. The 90-day rule. A
feature switched off and on. Rows queued under the first rules for places after the rules went to version 2. The
phone's own database's changes only add. Hiding and showing again; reports queued with no connection.

### Not looked at (the phone)

The server beyond the order of its checks; the native adapters; the drawing of Your places and the map's pins; any
device or emulator.
