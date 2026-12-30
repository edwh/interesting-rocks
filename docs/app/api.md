# API: the HTTP contract and the report model

Owner: the server and wire design. This file is exact enough to write a client and a server from
independently. How the server is built (database, state machines, algorithms, deployment) is in
`design/server.md`. Requirement ids are `REQ-nn` from `requirements.md`; decisions are `D-API-nn`.
Written 8 December 2026.

Facts from outside, checked 8 December 2026:

- Android checks `https://<host>/.well-known/assetlinks.json` for every host in an `autoVerify` intent filter, and
  re-checks in the background on Android 15 and later (https://developer.android.com/training/app-links/verify-android-applinks).
- Capacitor's Android WebView origin is `https://localhost` by default (https://capacitorjs.com/docs/config, `server.androidScheme`
  and `server.hostname`). The CORS list below starts from that.

## 1. Conventions (all endpoints)

| Id | Decision | Reason / requirement |
|---|---|---|
| D-API-01 | All JSON endpoints live under `/v1`. Bodies are UTF-8 JSON, `Content-Type: application/json` (a charset parameter is accepted). Anything else on a POST with a body gets 415 `bad_content_type`. The one exception is the photo upload E29, whose body is `multipart/form-data` (anything else is 415 there). | One versioned surface. |
| D-API-02 | Authentication is `Authorization: Bearer <device token>`. No cookies are used on `/v1`. The token is 43 base64url characters (32 random bytes). | REQ-07; brief H. |
| D-API-03 | Requests are read leniently and validated strictly: unknown fields are ignored; every known field is checked. Clients must ignore unknown response fields. | A queued report written by a newer app must still be accepted by an older server (REQ-08). |
| D-API-04 | Instants appear only where the protocol needs one (`expiresAt` as RFC 3339 UTC with seconds, `at` and `serverNowMs` as integer milliseconds since the Unix epoch). Everything else is a day, `YYYY-MM-DD`. | REQ-14 minimisation. |
| D-API-05 | One error shape for every failure (section 2). | One client path. |
| D-API-06 | Every response carries `X-Request-Id` (16 hex characters). The same id is in the server's log line. | Support without logging bodies. |
| D-API-07 | Clients send `User-Agent: InterestingRocks/<semver> (<platform>)`. Requests the app's web view makes itself (the photo upload E29, an XHR that cannot set the agent) carry the system's agent with `InterestingRocks/<semver> (+<website>)` appended at its end. The server finds the token `InterestingRocks/<semver>` wherever it stands in the agent, as a word of its own, and the platform in the brackets after it, or for the web view's requests from the system's agent (Android, or iPhone and iPad). If the version is below its platform's minimum (the rules set with `rocks-server app-version`, `docs/app/app-versions.md`) or below `MIN_APP_VERSION` (every platform), every `/v1` endpoint except `health`, `me` and `app-version` answers 426 `upgrade_required`. A missing or unparsable agent, or one without the token (a browser), is allowed; so is a version whose platform cannot be told, unless `MIN_APP_VERSION` refuses it. | Retire a broken client, uploads included (REQ-26). |
| D-API-08 | Place ids match `^[a-z0-9][a-z0-9_-]{0,79}$` (the underscore since 28 December 2026, for the Milestone Society's own numbers); layer keys match `^[a-z0-9-]{1,32}$`. The server does not hold the places database and accepts ids it does not know. | The phone's database is the authority; a report for an id that has since disappeared must still be accepted (data design, section 14). |
| D-API-09 | Pagination uses opaque `cursor` strings and `limit`; a response with `"more": true` or `"next": "<cursor>"` has another page. | One idiom. |

### Methods, paths and caller (index)

"Device" means any registered device (signed in or not). "Account" means a device signed in to an account.
"Reviewer" means an account whose email is on the server's allow-list.

| # | Method and path | Who | Section |
|---|---|---|---|
| E01 | `GET /v1/health` | anyone | 4.1 |
| E02 | `POST /v1/devices` | anyone (limited by address) | 4.2 |
| E03 | `GET /v1/me` | device | 5.1 |
| E04 | `POST /v1/auth/start` | device | 5.2 |
| E05 | `GET /v1/auth/poll/{request}` | the device that asked | 5.3 |
| E06 | `POST /v1/auth/approve` | anyone holding a link | 5.4 |
| E07 | `POST /v1/auth/signout` | device | 5.5 |
| E08 | `GET /v1/me/devices` | account | 6.1 |
| E09 | `POST /v1/me/devices/{id}/signout` | account | 6.2 |
| E10 | `POST /v1/sync` | account | 7 |
| E11 | `POST /v1/reports` | account | 8.1 |
| E12 | `GET /v1/reports` | account | 8.2 |
| E13 | `GET /v1/reports/{id}` | account | 8.3 |
| E14 | `DELETE /v1/reports/{id}` | account | 8.4 |
| E15 | `GET /v1/status` | device | 9.1 |
| E16 | `GET /v1/status/changes` | device | 9.2 |
| E17 | `POST /v1/suggestions` | account | 10.1 |
| E18 | `GET /v1/suggestions` | account | 10.2 |
| E19 | `GET /v1/me/export` | account | 11 |
| E20 | `POST /v1/me/deletion` | account | 12.1 |
| E21 | `POST /v1/me/delete` | account | 12.2 |
| E22 | `GET /v1/review/queue` | reviewer | 13.1 |
| E23 | `POST /v1/review/decisions` | reviewer | 13.2 |
| E24 | `POST /v1/review/mute`, `POST /v1/review/unmute` | reviewer | 13.3 |
| E25 | `GET /v1/review/suggestions`, `POST /v1/review/suggestions/{id}` | reviewer | 13.4 |
| E26 | `GET /data/manifest.json`, `GET /data/{file}` (also `HEAD`) | anyone | 14 |
| E27 | `GET /.well-known/assetlinks.json` | anyone | 15 |
| E28 | pages (HTML): `/`, `/privacy`, `/signin`, `/account/delete`, `/account/delete/confirm`, `/review/...`, `/robots.txt` | anyone / reviewer by cookie | 16 |
| E29 | `POST /v1/photos` | account | 18.1 |
| E30 | `GET /v1/me/photos` | account | 18.2 |
| E31 | `GET /v1/me/photos/{id}/image` | account | 18.3 |
| E32 | `DELETE /v1/photos/{id}` | account | 18.4 |
| E33 | `GET /v1/places/{placeId}/photos` | device | 18.5 |
| E34 | `POST /v1/photos/{key}/flags` | device | 18.7 |
| E35 | `GET /photos/{key}-{d\|t}.jpg` (also `HEAD`) | anyone | 18.6 |
| E36 | `GET /v1/review/photos`, `GET /v1/review/flags` | reviewer | 18.8 |
| E37 | `POST /v1/review/photos/decisions` | reviewer | 18.9 |
| E38 | pages: `/review/photos`, `/review/flags`, `/review/photos/{key}/{d\|t}`, `/review/photos/decide`, `/rules` | reviewer by cookie / anyone | 18.10 |
| E39 | `POST /v1/places` | account | 19.1 |
| E40 | `GET /v1/me/places` | account | 19.2 |
| E41 | `DELETE /v1/places/{id}` | account | 19.3 |
| E42 | `GET /v1/review/places` | reviewer | 19.4 |
| E43 | `POST /v1/review/places/decisions` | reviewer | 19.5 |
| E44 | pages: `/review/places`, `/review/places/decide` (and the places part of `/rules`) | reviewer by cookie / anyone | 19.6 |
| E45 | `POST /v1/comments` | account | 20.1 |
| E46 | `GET /v1/places/{placeId}/comments` | device | 20.2 |
| E47 | `GET /v1/me/comments` | account | 20.3 |
| E48 | `DELETE /v1/comments/{id}` | account | 20.4 |
| E49 | `POST /v1/comments/{key}/flags` | device | 20.5 |
| E50 | `GET /v1/review/comments`, `GET /v1/review/comment-flags` | reviewer | 20.6 |
| E51 | `POST /v1/review/comments/decisions` | reviewer | 20.7 |
| E52 | pages: `/review/comments`, `/review/comments/decide` (and the comments part of `/rules`) | reviewer by cookie / anyone | 20.8 |
| E53 | `GET /v1/app-version` | anyone | 4.3 |
| E54 | `POST /v1/visits/share` | account | 21 |

E29 to E38 exist only while the server's `PHOTOS_ENABLED` is `1`; otherwise every one of them is 404 like any unknown path,
and E03 carries no `features` (section 18). E39 to E44 exist only while `PLACES_ENABLED` is `1`, by the same rule (section 19),
and E45 to E52 only while `COMMENTS_ENABLED` is `1` (section 20).

## 2. Errors

```json
{ "error": "rate_limited", "message": "Too many requests. Try again in a minute.", "retryAfterS": 60, "field": null }
```

`error` is a snake_case code from the table. `message` is plain English for a person and may change; clients
branch on `error`. `field` (a dotted path such as `position.lat`) and `reason` (a short code) appear on 400 and
422 only, and `reason` also on 409 `photo_limit` and `place_limit`. `retryAfterS` appears on 429 and 503 and equals the `Retry-After` header.

| Status | `error` | Meaning |
|---|---|---|
| 400 | `bad_request` | Not JSON, trailing data, wrong type, missing required field (`field` says which). |
| 400 | `bad_email` | The address is not acceptable (section 5.2). |
| 400 | `link_invalid` | Sign-in or deletion link unknown, expired, withdrawn or used. One code, one message, for all four. |
| 400 | `code_invalid` | Deletion code wrong, expired or used up. One code for all three. |
| 401 | `invalid_token` | No bearer, or the server does not know it. Header `WWW-Authenticate: Bearer realm="interesting-rocks"`. |
| 403 | `not_signed_in` | The device is not signed in to an account. |
| 403 | `forbidden` | Signed in but not a reviewer. |
| 404 | `not_found` | Unknown path, unknown id, or someone else's id (never 403, so ids do not leak). |
| 405 | `method_not_allowed` | With `Allow` header. |
| 409 | `id_conflict` | A report or suggestion id already exists with different content. |
| 409 | `cursor_mismatch` | A cursor belongs to another account or database. Restart from no cursor. |
| 409 | `sync_full` | The account holds the maximum number of sync rows. |
| 409 | `too_many_for_place` | More than 5 reports for one place on one day. |
| 409 | `report_limit` | The account holds 2,000 active reports. |
| 413 | `too_large` | Body over the endpoint's cap. |
| 415 | `bad_content_type` | |
| 422 | `invalid` | Well-formed but breaks a rule; `field` and `reason` say which. |
| 426 | `upgrade_required` | App version below the minimum. |
| 429 | `rate_limited` | With `Retry-After`. Never says whether an address has an account. |
| 500 | `internal` | Nothing about the cause is revealed. |
| 502 | `mail_failed` | The sign-in email could not be handed to the mail system. |
| 503 | `busy` | Server over its concurrent request cap; `Retry-After: 2` (photo uploads at once: `Retry-After: 30`, section 18.1). |
| 409 | `photo_limit` | A photo limit (section 18.1): `reason` is `per_visit`, `total` or `pending`. |
| 422 | `bad_image` | The photo is not a JPEG by its first bytes, is over 6000 px a side or 24 million pixels, or cannot be decoded. |
| 422 | `agreement_outdated` | The photo record, or the new place, names another agreement than the one in force (`field` `agreement.version`, `reason` `bad_value`). |
| 503 | `photos_full` | The server has no room for new photos; `Retry-After: 21600`. |
| 409 | `place_limit` | A new-place limit (section 19.1): `reason` is `pending` (20 waiting; the app tries again after 6 hours) or `total` (500 held). |
| 409 | `place_exists` | The account already has a waiting or accepted place of the same name within 25 m (section 19.1). |
| 409 | `comment_limit` | A comment limit (section 20; `design/comments.md` 4.4): `reason` is `per_place` (5 held on one place), `pending` (20 waiting; the app tries again after 6 hours) or `total` (500 held). |
| 409 | `comment_exists` | The account already has a waiting or accepted comment of the same words on that place (section 20). |

**D-API-10. Client retry rule** (REQ-08; the outbox and the sync queue follow it; fixture `core/fixtures/auth/error-codes.json`
holds this table and both test suites read it):

| Outcome | Client action |
|---|---|
| 2xx | Done. Remove from the queue. |
| 401 `invalid_token` | The server forgot this device. Keep all local data, register a new device (E02, once, with the 10-minute guard in the client design), then retry. A person who was signed in is shown as signed out. |
| 403 `not_signed_in` | Keep the item; ask the person to sign in; retry after sign-in. |
| 408, 429, 503 | Wait `Retry-After` seconds (default 30), then retry. |
| 5xx other, timeout, no connection | Retry after 30 s, 2 min, 10 min, then every hour, with up to 20 percent random jitter. |
| 426 | Stop sending; keep the queue; show only the Update screen (ux.md S-28) until the app is updated or E53 lets this version through. |
| Any other 4xx | Permanent. Mark the item failed with the `error` and `reason`; the person can read and discard it. Never retried automatically. |

## 3. Limits that apply everywhere

| Limit | Value | Where enforced |
|---|---|---|
| Request body | 16 KB unless the endpoint says otherwise (sync 256 KB, deletion and sign-in 4 KB, photo upload 8 MB and 64 KB) | `http.MaxBytesReader`, 413 `too_large` |
| Request line plus headers | 16 KB | `http.Server.MaxHeaderBytes` |
| Requests per device | bucket of 60, refilling 4 per second | 429, `Retry-After` |
| Requests per client address | bucket of 300, refilling 10 per second | 429 |
| Requests in flight | 32 | 503 `busy` |
| Read of a whole request | 15 s (data files: 10 min to write; a photo upload's body: 120 s) | server timeouts |

Endpoint-specific limits are in each section. All limiter sizes, keys and memory bounds are in `design/server.md`.

## 4. Anyone

### 4.1 E01 `GET /v1/health`

No authentication. Cheap: one `SELECT 1`. Response 200, or 503 with `"ok": false` when the database does not answer.

```json
{ "ok": true, "version": "1.0.0", "schemaVersion": 4, "dataVersion": "2026-11-30.286e0343", "serverNowMs": 1765190400000 }
```

`dataVersion` is read from `DATA_DIR/manifest.json` and is `null` when there is none. Test: `TestHealth_OkAndDown`.

### 4.2 E02 `POST /v1/devices`

Registers an installation. Body cap 1 KB. Limits: per client address bucket of 5, refilling 1 per 2 minutes; 30 per hour per
address; 1,000 per hour overall. Not idempotent: a lost answer leaves an unused device, which is deleted after 180 days. (REQ-07)

```json
{ "platform": "android", "appVersion": "1.0.0", "label": "Pixel 8" }
```

| Field | Rule |
|---|---|
| `platform` | `android`, `ios`, `web`, `test` (`test` only when the server runs with `ROCKS_ENV=test`) |
| `appVersion` | semver, at most 20 characters |
| `label` | optional, at most 40 characters, no control characters. The app sends the phone model, never a person's name. |

Response 201:

```json
{ "deviceId": "q3JfX1eYk9sA2mTd", "token": "yq1V4kP0m6bq7Zx8nE3sWc2LrT9uGhJ5aBdF0oKiNvM" }
```

The token is shown once and only its SHA-256 is stored. Errors: 400, 413, 415, 422 (`platform`), 429.
Tests: `TestDevices_RegisterReturnsTokenOnce`, `TestDevices_TokenStoredHashedOnly`, `TestDevices_RateLimitedPerAddress`.

### 4.3 E53 `GET /v1/app-version`

No authentication; never refused by the version gate (D-API-07). The rule for the app that asks, read from its agent:
whether it must update (`upgrade`: every other `/v1` request it makes is 426), whether a newer version is recommended,
and the two versions for its platform (`null` when there is none). The app asks at start, on coming back to the
foreground and on coming back online, at most every six hours (REQ-26, `docs/app/app-versions.md`). Reads only the
rules, which the server keeps for 10 seconds.

```json
{ "upgrade": false, "recommend": true, "min": "0.8.0", "recommended": "0.9.0" }
```

Errors: 429. Tests: `TestAppVersion_Rule`, `TestAppVersion_Gate`.

## 5. Sign-in (REQ-07)

Rules for the whole flow (the state machine and its numbered edge cases are in `design/server.md` section 5):

| Id | Decision |
|---|---|
| D-API-11 | The emailed link is `<PUBLIC_URL>/signin?t=<link>`; `<link>` is 43 base64url characters (32 random bytes). Only its SHA-256 is stored. |
| D-API-12 | Approving a link signs in **the device that asked**, at once, in one database transaction. Opened on that device (its own bearer comes with the call) the link is enough. Opened anywhere else it also needs the **code** that device shows; without it nobody is signed in and the link stays unused (decision I-78). Every app version is held to this. The poll only reads the result. |
| D-API-13 | A GET never changes state. Opening the link in a browser shows a page with a button; the button POSTs. |
| D-API-14 | A link works once and for 15 minutes. A request lasts 15 minutes. |
| D-API-15 | Answers never show whether an address has an account. |
| D-API-16 | The phone also catches the link directly (Android App Links, section 15) and sends it to E06 with its own bearer. |

### 5.1 E03 `GET /v1/me`

Device. Always 200 for a known device. The app calls it at start and on resume.

```json
{
  "device": { "id": "q3JfX1eYk9sA2mTd", "createdDay": "2026-12-08" },
  "signedIn": true,
  "account": { "email": "person@example.org", "createdDay": "2026-12-08", "reviewer": false, "syncId": "k3v9x2ab" },
  "api": { "version": 1, "minApp": "1.0.0" },
  "serverNowMs": 1765190400000
}
```

`account` is absent when `signedIn` is false. `reviewer` is true only for allow-listed addresses and only decides whether
the app shows a link to the review pages; the server checks the allow-list again on every review call. With the server's
`PHOTOS_ENABLED` set the body also carries `"features": { "photos": true }`, signed in or not; the app shows photos (the Photos row
of Log a visit, people's photos on the card) only when it is there (section 18). With `PLACES_ENABLED` set it carries
`"places": true` beside it (`{ "photos": true, "places": true }` with both on); the app shows Add a place only then (section 19).
With `COMMENTS_ENABLED` set it carries `"comments": true` beside them; the app shows the card's Comments section only then
(section 20). With none on there is no `features` key at all. Tests:
`TestMe_AnonymousDevice`, `TestMe_ShowsEmailEvenIfAppNeverPolled`, `TestMe_ReviewerFlagFollowsAllowList`.

### 5.2 E04 `POST /v1/auth/start`

Device. Body cap 1 KB. Asks for a link by email. Not idempotent: each call is a new request.

```json
{ "email": "Person@Example.org " }
```

Normalisation (fixture `core/fixtures/auth/email-normalise.json`, read by both test suites): trim spaces; lower-case ASCII; the
result is valid when all hold: 3 to 254 characters; ASCII only (printable, no space); exactly one `@`; local part 1 to 64
characters from `A-Za-z0-9.!#$%&'*+/=?^_{|}~-` with no leading, trailing or doubled dot; domain at least two labels of 1 to 63
characters from `a-z0-9-`, no label starting or ending with `-`, last label at least 2 letters. The address is never
altered beyond case and trimming (no `+tag` or dot stripping). Anything else is 400 `bad_email`.

Response 200 (identical for every valid address, known or not):

```json
{ "request": "Zk2n0wQ8c5Jt7LfV3bYh1pRa", "code": "4821", "expiresAt": "2026-12-08T10:30:00Z", "pollAfterMs": 3000 }
```

`request` is 24 base64url characters. `code` is 4 digits for the asking device's screen: the same each time that device asks for
that address, never in the mail, never in a poll. Limits: per address bucket of 2 refilling 1 per 30 s, and 6 per hour; per client address
bucket of 10 refilling 1 per 3 minutes, and 20 per hour; per device 10 per hour; 300 emails per hour overall. A refusal is 429
with `Retry-After`; the text never mentions accounts. Mail could not be handed over: 502 `mail_failed` (the request row stays and
expires; nothing is echoed). Withdrawal: starting with a different address withdraws this device's unopened links to other
addresses; the same address keeps earlier links valid.

Errors: 400, 401, 413, 415, 429, 502. Tests: section 5 table of `design/server.md` (rules S-01 to S-12).

### 5.3 E05 `GET /v1/auth/poll/{request}`

Device that asked. Poll every 3 s for at most 15 minutes. Limit: bucket of 5 refilling 1 per 2 s per device.

```json
{ "status": "pending" }
{ "status": "approved", "account": { "email": "person@example.org", "createdDay": "2026-12-08", "reviewer": false, "syncId": "k3v9x2ab" } }
{ "status": "expired" }
{ "status": "unknown" }
```

| Status | When |
|---|---|
| `pending` | Waiting; not yet expired. |
| `approved` | The link was approved and this device is still signed in to that account. Repeats give the same answer. |
| `expired` | Not approved within 15 minutes. |
| `unknown` | No such request for this device, withdrawn, or the device has since signed out or switched account. Another device's request is always `unknown`. |

The client stops on `approved`, `expired`, `unknown`, or 15 minutes. A network error keeps waiting. A client numbers each
wait so an old wait cannot overwrite a newer one (client rule, owned by the app design). Errors: 401, 429.

### 5.4 E06 `POST /v1/auth/approve`

No authentication needed. Body cap 4 KB. Limit: 30 per minute per client address (bucket 30, refill 0.5 per second).

```json
{ "link": "dGhpcy1pcy1ub3QtYS1yZWFsLWxpbmstanVzdC1hbi1leGFtcGxl", "code": "4821" }
```

`code` (optional; spaces in it are ignored) is what the device that asked shows. It is needed unless the request carries that
device's own bearer.

Response 200 `{ "ok": true, "signedIn": false }`. `signedIn` is true only when the request carried the bearer of the device that asked
(so the app can skip a poll). With another device's bearer, or none, and the right code, the asker is signed in and the answer is
`signedIn: false`. With no code: 400 `link_invalid` with `reason: "other_device"`; nothing has changed and the link still works. With a
wrong code: the same with `reason: "wrong_code"`; the fifth wrong code withdraws the link and is answered as any bad link.
Unknown, expired, withdrawn, used: 400 `link_invalid`, same message in every case. If signing the asker in fails, the approval is
rolled back, the answer is 500, and the same link can be tried again. The browser page uses `POST /signin` (section 16), which calls
the same function. Tests: rules S-13 to S-24 and S-42 to S-44.

### 5.5 E07 `POST /v1/auth/signout`

Device. No body. Unbinds this device from its account, withdraws this device's unopened links, ends nothing else. Idempotent: 200
`{ "ok": true }` even when not signed in. Account data stays with the account. Tests: S-25 to S-27.

## 6. Account

### 6.1 E08 `GET /v1/me/devices`

Account. Lists the devices signed in to the account.

```json
{ "devices": [
  { "id": "q3JfX1eYk9sA2mTd", "label": "Pixel 8", "platform": "android", "createdDay": "2026-12-08", "lastSeenDay": "2026-12-08", "current": true },
  { "id": "Rm4b7Wc1Hq0pLz9T", "label": "Pixel 6", "platform": "android", "createdDay": "2026-10-02", "lastSeenDay": "2026-11-20", "current": false } ] }
```

### 6.2 E09 `POST /v1/me/devices/{id}/signout`

Account. Unbinds that device (it stays registered and becomes anonymous) and withdraws its unopened links. Another account's
device id: 404. Idempotent. `{ "ok": true }`. Signing out the current device by this route is allowed and has the same effect
as E07. Tests: `TestAccount_SignOutOtherDevice`, `TestAccount_CannotSignOutSomeoneElsesDevice`.

## 7. E10 `POST /v1/sync`: visited and wishlist (REQ-09)

Account. Body cap 256 KB. Limit: bucket of 12 refilling 1 per 10 s per account. One request pushes local changes and pulls the
account's changes. It is safe to repeat. It works after weeks offline and with two phones.

| Id | Decision |
|---|---|
| D-API-20 | The unit is one row per `(kind, placeId)`, where `kind` is `visited` or `wishlist`. |
| D-API-21 | A row is present (`present: true`) or a remembered deletion (`present: false`, the "tombstone"). Tombstones are kept for the life of the account. |
| D-API-22 | Last writer wins per row. The writer is compared by `at` (the person's clock, milliseconds), then by `device` (string comparison, larger wins). The server stamps `device` with the calling device's id; the client never sends it. |
| D-API-23 | A pushed row that loses is not stored and is reported back in `lost`. A pushed row that equals the stored one in `at` and `device` is a no-op and reported accepted. |
| D-API-24 | The server gives every stored change a number `seq` from one counter. The cursor is `"<syncId>.<seq>"`. A cursor from another account is 409 `cursor_mismatch`; the client then keeps its local rows, clears its cursor and pulls everything. |
| D-API-25 | The response always includes every change after the cursor, the caller's own accepted rows too; applying a row is idempotent by `(at, device)`. |
| D-API-26 | A row with `at` more than 24 hours after the server's clock is rejected (`at_in_future`). The client should keep the difference between `serverNowMs` and its own clock and add it to new `at` values when it exceeds 5 minutes. |
| D-API-27 | An account holds at most 10,000 rows (all kinds, tombstones included). A push that would add more is 409 `sync_full`: the rows of that push that fit (updates of rows that exist, and new rows up to the cap) are applied, the rest are not, and nothing is pulled. |

Request:

```json
{
  "cursor": "k3v9x2ab.1204",
  "limit": 300,
  "items": [
    { "kind": "visited", "placeId": "plaques-1201", "present": true, "day": "2026-12-01", "at": 1764590400000,
      "name": "Blue plaque, Ada Lovelace", "layer": "plaques", "pos": [51.50730, -0.12760] },
    { "kind": "wishlist", "placeId": "wd-q42", "present": false, "at": 1764676800000 }
  ]
}
```

| Field | Rule |
|---|---|
| `cursor` | optional; omit or `""` for everything. |
| `limit` | optional, 1 to 500, default 300: the most changes returned. |
| `items` | 0 to 500 rows. |
| `kind` | `visited` or `wishlist`. |
| `placeId` | as D-API-08. |
| `present` | boolean. |
| `day` | `YYYY-MM-DD`, a real date from 2000-01-01 to 1 day after the server's UTC date: the person's local calendar date. Required when `present` is true. For `visited` it is the day of the visit (visits imported from the website may be old); for `wishlist` the day it was added. |
| `at` | integer milliseconds. |
| `name` | the snapshot of the place name (the person's lists work without the place being loaded); a name over 200 characters is cut to its first 200 (and any space left at the cut), never refused, since 74 places in the data have longer names. Optional when `present` is false. |
| `layer` | layer key; same rule. |
| `pos` | `[lat, lon]`, 5 decimals, inside the UK and Ireland box (lat 49.8 to 61, lon -10.7 to 2). Optional when `present` is false. |

Response 200:

```json
{
  "items": [
    { "kind": "visited", "placeId": "plaques-1201", "present": true, "day": "2026-12-01", "at": 1764590400000, "device": "q3JfX1eYk9sA2mTd",
      "name": "Blue plaque, Ada Lovelace", "layer": "plaques", "pos": [51.5073, -0.1276] }
  ],
  "accepted": 2,
  "lost": [ { "kind": "wishlist", "placeId": "wd-q42", "winner": { "at": 1764680000000, "device": "Rm4b7Wc1Hq0pLz9T", "present": true } } ],
  "rejected": [ { "kind": "visited", "placeId": "x", "reason": "bad_place_id" } ],
  "cursor": "k3v9x2ab.1207",
  "more": false,
  "serverNowMs": 1765190400000
}
```

`reason` values for `rejected`: `bad_place_id`, `bad_layer`, `bad_day`, `bad_pos`, `bad_at`, `at_in_future`, `bad_kind`, `bad_name`. A rejected row is
permanent (the client drops it from its queue and logs it), except `at_in_future`: that row is stamped again with the server's
time (`serverNowMs`) and sent once more in the same run, so a removal from a phone whose clock is a day ahead is not lost
(decision I-79). The client also adds its stored clock difference to every new `at`, and never stamps a removal before the
mark it replaces. The other rows of the request are still applied. If `more` is true
the client repeats with the returned `cursor` and `items: []` until `more` is false. The client stores `cursor` only after it
has applied every returned row. Errors: 400, 401, 403 `not_signed_in`, 409 `cursor_mismatch`, 409 `sync_full`, 413, 429.

Merge fixture: `core/fixtures/reports/sync-cases.json` (rows: stored, incoming, expected winner and `lost`), read by the server
merge test and the client merge test. Tests: `TestSync_PushThenPullOnTwoDevices`, `TestSync_LaterWriterWins`,
`TestSync_TieBreakOnDevice`, `TestSync_DeletionIsRemembered`, `TestSync_ResurrectOnlyByLaterWrite`, `TestSync_ReplayIsNoOp`,
`TestSync_WeeksOfflineBothPhones`, `TestSync_CursorFromOtherAccountIs409`, `TestSync_FirstSyncAfterSignInMergesLocalRows`,
`TestSync_FullAccount`, `TestSync_FutureAtRejected`, `TestSync_PagesWithMore`; client: `sync merge matches fixtures`.

## 8. Reports (REQ-08, REQ-10)

### 8.0 The report model

One report is one visit to one place. `outcome` is required; every other part is optional. Example (all parts):

```json
{
  "v": 1,
  "id": "0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e5f",
  "place": { "id": "plaques-1201", "layer": "plaques", "name": "Blue plaque, Ada Lovelace",
             "pos": [51.50730, -0.12760], "src": "openplaques 1201", "wikidata": "Q7259", "dataVersion": "2026-11-30.286e0343" },
  "day": "2026-12-08",
  "outcome": "found",
  "origin": "sheet",
  "presence": { "band": "at", "distanceM": 25, "accuracyM": 10 },
  "fix": { "lat": 51.50741, "lon": -0.12771, "accuracyM": 8 },
  "condition": "fair",
  "needs": ["clean", "signage"],
  "access": "limited",
  "position": { "lat": 51.50741, "lon": -0.12771, "method": "gps", "accuracyM": 8 },
  "details": [ { "field": "name", "text": "The sign says Lovelace House" } ],
  "note": "Moss on the lower half. Sign is hidden behind a bin.",
  "client": { "app": "1.0.0", "platform": "android" }
}
```

(The example's `fix` is where the phone was when the report was written, section 8.0.4; its `position` is the place's proposed new
position. They are different things that happen to be the same here, because the person used "Use my position".)

Minimal valid report: `{ "v":1, "id":"…", "place":{"id":"…","layer":"…","name":"…","pos":[…]}, "day":"…", "outcome":"not_looked", "client":{…} }`.

**Value lists**

| Field | Values | Meaning |
|---|---|---|
| `outcome` | `found`, `not_found`, `not_looked` | I found it (this is also "visited"); I looked and could not find it; I did not look (a note or a detail only). |
| `origin` | `sheet`, `notification` | Made on the Log a visit sheet; made from a notification button. Default `sheet`. A `notification` report has `outcome: "found"` and nothing but `presence` optional. |
| `condition` | `good`, `fair`, `poor`, `very_poor`, `cant_tell` | Per-layer wording is the app's. |
| `needs` | `repair`, `clean`, `vegetation`, `safety`, `path`, `signage`, `other` | What it needs. Distinct, 1 to 7 values. |
| `access` | `open`, `limited`, `restricted` | Open to all; open with conditions (permission, hours, fee, season); not open to the public now. |
| `position.method` | `gps`, `map` | Taken from the phone's fix; placed by hand on the map. |
| `details[].field` | `name`, `kind`, `year`, `artist`, `description`, `layer`, `position`, `other` | Which fact is wrong. |
| `presence.band` | `at`, `near`, `away`, `unknown` | Section 8.0.2. |
| `client.platform` | `android`, `ios`, `web` | |

**Which parts go with which outcome** (D-API-30; enforced by the server, 422 `invalid` with `reason: "part_not_allowed"`; fixtures
`invalid/part-*.json`):

| Part | `found` | `not_found` | `not_looked` |
|---|---|---|---|
| `presence` | yes | yes | yes |
| `fix` (section 8.0.4) | yes | yes | no |
| `condition` | yes | no | no |
| `needs` | yes | no | no |
| `gone` (only the value `true`) | no | yes | no |
| `access` | yes | yes | no |
| `position` | yes | no | no |
| `details` | yes | yes | yes |
| `note` | yes | yes | yes |

"The location is wrong" is `details` with `field: "position"` (and `not_found` if it could not be found). "The location is wrong and
it is actually here" is `found` plus `position`. A `position` part is itself a claim that the old position is wrong.

**Rules per field** (D-API-31; each is an `invalid/*.json` fixture):

| Field | Rule |
|---|---|
| `v` | The integer `1`. Higher: 422 `invalid`, `reason: "report_version_unsupported"`; the app keeps the report until it is updated. |
| `id` | Lower-case canonical UUID version 7 (36 characters). The embedded millisecond time must be at or after 2026-01-01 and at most 1 day after the server's clock. |
| `place.id`, `place.layer` | D-API-08. |
| `place.name` | 1 to 200 characters, trimmed, no control characters. A snapshot. |
| `place.pos` | `[lat, lon]` numbers inside lat 49.8 to 61, lon -10.7 to 2; rounded to 5 decimals by the server. A snapshot of the position the phone showed. |
| `place.src` | optional, at most 200 characters. |
| `place.wikidata` | optional, `^Q[0-9]{1,12}$`. |
| `place.dataVersion` | `^[A-Za-z0-9._-]{1,40}$`. |
| `day` | A real calendar date `YYYY-MM-DD`: the person's local date of the visit. From 400 days before to 1 day after the server's UTC date. |
| `presence` | Optional. Section 8.0.2. |
| `fix` | Optional; `found` and `not_found` only. Section 8.0.4. |
| `condition`, `needs`, `access`, `outcome`, `origin` | Values above; `needs` has no duplicates and is stored sorted. |
| `gone` | Only `true`. `false` is invalid. |
| `position.lat`, `position.lon` | In the box above; rounded to 5 decimals. |
| `position.accuracyM` | Integer 1 to 50; required for `gps`, forbidden for `map`. |
| distance moved | The server computes the great-circle distance from `place.pos` to `position`; it must be 5 m to 50,000 m (`reason: "move_too_small"` or `"move_too_far"`). |
| `details` | 0 to 5 entries; `field` unique except `other` (at most 2); `text` 1 to 200 characters, except for `position` where it may be empty; no control characters. |
| `note` | After trimming, 1 to 500 characters (counted as Unicode code points), no control characters except line feed, at most 8 line feeds. |
| `client.app` | semver, at most 20 characters. |

The server stores the canonical form: known fields only, keys sorted, numbers at 5 decimals, `needs` sorted, strings trimmed and in
Unicode NFC. Its SHA-256 is the report's content hash (`body_hash`).

#### 8.0.1 What is public and what waits (D-API-32)

Public at once, as numbers and dates only, in the community status (section 9): the counts of people who found it and who could not,
the dates, the condition, the `needs` counts, the `access` counts, and "may be gone". Never names, emails or times of day.

Waits for the owner: `position`, `gone` (as a change to the map), `access` (as a change to the map), each `details` entry, the
`note` text. Nothing on the map changes without the owner's acceptance. Not reviewed: `outcome`, `condition`, `needs`, `presence`.

Never public, never reviewed as a part and never exported: `fix` (section 8.0.4). Only the reviewer sees it, as evidence.

#### 8.0.2 How "was the person at the place" is worked out on the phone (D-API-33, REQ-14)

The phone sends the answer. (Until decision I-31 it sent the answer and never its coordinates; since then a `found` or
`not_found` report may also carry the fix itself, section 8.0.4. The presence is worked out and sent exactly as before.) The function is `derivePresence(fix, place, nowMs)` in `core/`; fixture
`core/fixtures/reports/presence-cases.json` (inputs and expected outputs), read by the core tests and by the server's consistency test.

1. The fix is the phone's latest position fix taken within 120 seconds before the person taps Save, and only if the report's `day` is the
   person's local today. Otherwise there is no fix.
2. `unknown` if there is no fix, location permission is off, the fix's accuracy is worse than 100 m, or the platform flags the fix as a
   mock location. Only Android says so: the app reads Android's own flag on the phone's newest fix through the alerts plugin's
   `lastFixMock` (alerts.md 2.2) when the Log a visit sheet works out presence and again at Send. On an iPhone and in a browser
   the platform does not tell the app, so there a position counts as real (review 3 AR-03).
3. Let `d` be the distance in metres from the fix to the place's position as the app database holds it (not to a proposed position).
   Let `limit` be 75, or 250 when the place is marked approximate.
4. `at` if `d <= limit` and accuracy is 50 m or better.
5. Otherwise `near` if `d <= 500`.
6. Otherwise `away`.

Sent fields: `band` always; `accuracyM` (integer, rounded up to the next 5, 5 to 100) for `at` and `near`; `distanceM` (rounded up to the
next multiple of 25) for `at` and `near` only. For `away` and `unknown` neither is sent. A `position` with `method: "gps"` is
standing at the proposed position by definition; the report may still have any band. The server checks consistency only:
`at` needs `distanceM <= 250` and `accuracyM <= 50`; `near` needs `distanceM <= 500` and `accuracyM <= 100`; `away` and
`unknown` carry no distance or accuracy (422, `reason: "presence_inconsistent"`).

#### 8.0.3 Fixture files (D-API-34)

All under `core/fixtures/reports/`; read by the TypeScript tests (`core/src/reports/*.test.ts`) and the Go tests
(`server/internal/report/*_test.go`). A fixture change changes both suites at once.

| File | Content | Read by |
|---|---|---|
| `valid/minimal.json`, `valid/full.json`, `valid/found-condition-needs.json`, `valid/not-found-gone.json`, `valid/position-gps.json`, `valid/position-map.json`, `valid/not-looked-note.json`, `valid/notification.json`, `valid/fix-found.json`, `valid/fix-not-found.json`, `valid/fix-edges.json` | one valid report each | TS `validateReport`, Go `report.Validate` |
| `valid/*.canonical.json` | the canonical form of each | Go canonicaliser; TS `canonicalise` |
| `invalid/<case>.json` | `{ "report": {…}, "expect": { "status": 422, "error": "invalid", "field": "…", "reason": "…" } }`, one per rule: `outcome-missing`, `outcome-unknown`, `part-condition-with-not-found`, `part-gone-with-found`, `part-position-with-not-found`, `part-needs-with-not-looked`, `gone-false`, `position-outside-box`, `move-too-small`, `move-too-far`, `gps-without-accuracy`, `map-with-accuracy`, `note-too-long` (501 code points), `note-control-char`, `needs-duplicate`, `needs-unknown`, `details-too-many`, `details-empty-text`, `day-format`, `day-in-future`, `day-too-old`, `id-not-v7`, `id-time-in-future`, `version-unsupported`, `presence-inconsistent`, `place-id-bad`, and for `fix` (section 8.0.4): `fix-with-not-looked`, `fix-with-notification`, `fix-lat-out-of-range`, `fix-lon-out-of-range`, `fix-accuracy-negative`, `fix-accuracy-over-100`, `fix-accuracy-not-integer`, `fix-accuracy-missing`, `fix-lat-missing`, `fix-lat-string`, `fix-not-object`, `fix-null` | both |
| `presence-cases.json` | `[ { "fix": {…}|null, "place": {…}, "nowMs": …, "dayIsToday": true, "expect": {…} } ]` | TS `derivePresence`; Go presence consistency |
| `sync-cases.json` | `[ { "stored": {…}|null, "incoming": {…}, "expect": "accepted"|"noop"|"lost" } ]` | TS merge; Go merge |
| `status-rollup.json` | scenarios `{ "nowDay": "…", "accounts": […], "reports": […], "expect": {…public status…} }` | Go roll-up; TS status parser |
| `export/accepted.json`, `export/corrections.expected.json`, `export/layer-source.json`, `export/overrides.expected.json`, `export/built.expected.json` | the export round trip (see `design/server.md` section 8) | Go export; Node `apply-corrections` and build tests |

Under `core/fixtures/auth/`:

| File | Content | Read by |
|---|---|---|
| `email-normalise.json` | `[ { "in": " Person@Example.org ", "out": "person@example.org" } , { "in": "a@b", "out": null } ]`, with all of: spaces, case, no `@`, `a@b`, `@x.org`, `x@`, inner space, `<` `>`, CR, LF, NUL, non-ASCII, 255 characters, double dot, leading hyphen label | TS `normaliseEmail`; Go `auth.NormaliseEmail` |
| `deep-links.json` | `[ { "url": "…", "token": "…"|null } ]`: accepted only for `https`, the configured host, path `/signin` (one trailing slash allowed), exactly one `t` of 43 base64url characters, no userinfo or port; look-alike hosts, `http`, extra path, empty and duplicate `t`, fragments | TS `parseSignInLink`; Go checks the links it builds |
| `signin-flow.json` | named scripted scenarios (`start`, `approve`, `poll`, `signout`, `advance` the clock, `mail` read), each step with the expected status and body shape: ask then approve then poll; link opened on another device; second request; expiry; reuse; withdrawal on a different address; withdrawal on sign-in and sign-out; failed completion undone | Go (server, fake clock and mailer); TS (the app's auth store against a scripted fake) |
| `error-codes.json` | the error table of section 2 with the client action of D-API-10 | TS error classifier; Go check that every emitted code is listed |

#### 8.0.4 Where the phone was: `fix` (decision I-31, REQ-08, REQ-14)

This supersedes the earlier rule that a report sends no coordinates except a proposed new position for the place (the old first
sentence of 8.0.2). A report whose outcome is `found` or `not_found` may carry the phone's own position at the moment the report was
written, and how accurate it was, so that the reviewer can place or move things. It is an optional part:

```json
"fix": { "lat": 51.50741, "lon": -0.12771, "accuracyM": 8 }
```

| Rule | Value |
|---|---|
| Which reports | `found` and `not_found`. `not_looked`: 422 `invalid`, `reason: "part_not_allowed"`, `field: "fix"`. A `notification` report allows nothing but `presence`, so a `fix` on one is the same 422. |
| Shape | An object holding `lat`, `lon` and `accuracyM`, all three required. Not an object (`null` included): 400 `bad_request`, `wrong_type`, `field: "fix"`. One absent: 400 `missing` on `fix.lat`, `fix.lon` or `fix.accuracyM`. Unknown keys inside it are dropped, as everywhere. |
| `lat`, `lon` | Numbers (else 400 `wrong_type` on that field), rounded by the server to 5 decimals (about a metre) half away from zero, as every position. After rounding `lat` must be -90 to 90 and `lon` -180 to 180, else 422 `out_of_range` on `fix.lat` or `fix.lon`. More decimals are not an error: they are rounded away (the phone rounds before it sends). There is no UK and Ireland box: the fix is where the phone was, not a position for a place. |
| `accuracyM` | Whole metres, 0 to 100: the fix's accuracy rounded up to the metre. Not an integer: 400 `wrong_type`. Below 0 or above 100: 422 `out_of_range` on `fix.accuracyM`. 100 is the presence rule's own limit (8.0.2 step 2), so no fix the phone may use is refused. |
| Order of checks | After `presence`, before `condition`. Inside it: the type of `lat`, of `lon`, of `accuracyM`, then the range of `lat`, of `lon`, of `accuracyM`. |
| No cross-check | The server does not compare `fix` with `presence` or with `place.pos`: both are the phone's own reading, and an edge of rounding must not refuse an honest report. The reviewer sees both. |
| Canonical form | As every part: the key `fix` sorts between `details` and `id`; inside it `accuracyM`, `lat`, `lon`; numbers in the shortest form. It is part of the content hash. |
| Version | `v` stays `1`. A report without `fix` (every report an older app writes) is exactly as valid as before, and an older server drops the key as it drops any unknown one, so neither side has to be updated first. |

**When the phone adds it** (`core/src/reports/draft.ts`, `reportFix`). When the report is written, if the outcome is `found` or
`not_found`, the person has not switched it off on the Log a visit sheet, and the presence rule of 8.0.2 would use the fix (taken
within 120 seconds, a visit dated today, permission granted, not a mock location, accuracy 100 m or better: the same checks, in one
function), then `fix` is that fix with `lat` and `lon` rounded to 5 decimals and `accuracyM` rounded up to a whole metre. Otherwise
the report has none. The switch is remembered on the phone for the next report. The sheet says, for found and not found, that the
position is sent, why, and how accurate it is, or that none will be sent (ux.md S-12).

**Who sees it.** The author: E12, E13 and the download of their data (E19). The reviewer: E22 and the review pages, which show it as a
distance and compass direction from the place's pin with its accuracy, in words alone (never in an address: decision I-33; the
place's own page opens in a pop-up, decision I-96), and group a place's found-it
positions to show whether they agree with the pin. Never: the community status (section 9), the corrections export (section 14), any
page or file other people can see, the server's logs. It is not a reviewable part: no `parts` entry, no review state.

**When it goes.** Withdrawing the report (E14) removes `fix` from the stored report at once: the stored text is rewritten without it.
The content hash kept for the idempotency check stays the hash of the report as it was sent, so sending the same report again still
answers 200 and it stays withdrawn. Deleting the account (section 12) deletes the reports and their fixes with it.

### 8.1 E11 `POST /v1/reports`

Account. Body cap 16 KB. Limits: per account bucket of 30 refilling 1 per 2 minutes, 150 per day; per place and account at most 5 per
`day`; at most 2,000 active reports per account. Idempotent on `id` (D-API-35): the first call stores and answers 201; any repeat
with the same content answers 200 with the stored result (also after the report was withdrawn: it stays withdrawn); the same `id` with different
content is 409 `id_conflict`. Offline queued reports are sent oldest first, one at a time.

Request: the report. Response 201 or 200:

```json
{ "report": { "id": "0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e5f", "placeId": "plaques-1201", "layer": "plaques", "day": "2026-12-08",
              "outcome": "found", "status": "active", "createdDay": "2026-12-08",
              "parts": [ { "part": "position", "review": "pending" }, { "part": "detail:0", "review": "pending" }, { "part": "note", "review": "pending" } ] } }
```

`status` is `active` or `withdrawn`. `review` is `pending`, `accepted`, `rejected` or `stale`. Part names are `position`, `gone`, `access`,
`detail:<index>`, `note`. A report from a muted account is stored and answered exactly the same (D-API-36: the person is not told).
Errors: 400, 401, 403, 409 (`id_conflict`, `too_many_for_place`, `report_limit`), 413, 415, 422, 426, 429.
Tests: `TestReports_CreateIs201ThenReplayIs200`, `TestReports_ReplayAfterWithdrawStaysWithdrawn`, `TestReports_SameIdDifferentContentIs409`,
`TestReports_UnknownPlaceIdAccepted`, `TestReports_PartMatrix`, `TestReports_ValidationFixtures`, `TestReports_NeedsSignIn`,
`TestReports_RateLimited`, `TestReports_FiveAPlacePerDay`, `TestReports_NoDuplicateCountAfterRetry`; client `outbox sends once after lost answer`.

### 8.2 E12 `GET /v1/reports?cursor=&limit=&place=`

Account. The caller's own reports, newest first. `limit` 1 to 100, default 50; `place` filters by place id.

```json
{ "reports": [ { "id": "…", "status": "active", "createdDay": "2026-12-08", "parts": [ { "part": "note", "review": "pending" } ],
                 "report": { "v": 1, "id": "…", "place": { }, "day": "2026-12-08", "outcome": "found" } } ],
  "next": "2041" }
```

An accepted part whose correction changes the map also has `"map"`: `"due"` until the published map holds it, then `"live"` (decision I-97;
the app then thanks the sender). A part that changes nothing on the map by itself has none: one not accepted, a note kept private, a detail put right by hand.

`report` is the stored canonical report. `next` is `null` on the last page. Withdrawn reports appear with `status: "withdrawn"` for 30 days.

### 8.3 E13 `GET /v1/reports/{id}`

Account. One of the caller's own reports in the E12 shape (the item, not the list). Someone else's id: 404.

### 8.4 E14 `DELETE /v1/reports/{id}`

Account. Withdraws the report: it stops counting in the community status at once, its pending parts leave the review queue and
its `fix` (section 8.0.4) is removed from the stored report.
Parts the owner already accepted stay accepted and stay on the map (a merged correction has no link to the person); the app warns
before sending (REQ-14). Idempotent: 200 with the report (`status: "withdrawn"`) each time. Unknown or someone else's id: 404 (the
client treats 404 on a delete as done). Tests: `TestReports_WithdrawRemovesFromStatus`, `TestReports_WithdrawLeavesAcceptedCorrection`,
`TestReports_WithdrawOthersIs404`, `TestReports_WithdrawTwice`.

## 9. Community status (REQ-08)

The record (all keys optional except `id`; absent means none):

```json
{ "id": "plaques-1201",
  "found":    { "n": 3, "last": "2026-11-12" },
  "notFound": { "n": 2, "last": "2026-12-01" },
  "condition": { "value": "fair", "n": 2, "of": 3 },
  "needs":  { "clean": 2, "path": 1 },
  "access": { "limited": 2 },
  "mayBeGone": true,
  "day": "2026-12-01" }
```

`found.n` is the number of different people who found it in the last 24 months. `notFound.n` is the number whose latest log is "could
not find it" and later than the latest find. `condition.of` is how many people gave a condition. `day` is the day the record last changed. The
exact algorithm and constants are in `design/server.md` section 7. The wording on the place card is the app's (`ux.md`).

### 9.1 E15 `GET /v1/status?ids=a,b,c`

Device (signed in or not). 1 to 100 ids (D-API-08). Limit: the device bucket. Ids with no record are absent from the answer.

```json
{ "status": [ { "id": "plaques-1201", "found": { "n": 3, "last": "2026-11-12" } } ], "asOf": "4711" }
```

The app uses this for a place card when online. Cache-Control `no-store`. Errors: 400 (`field: "ids"`), 401, 429.

### 9.2 E16 `GET /v1/status/changes?since=&limit=`

Device. Everything that changed after the cursor, oldest change first. `since` is absent or `0` for everything. `limit` 1 to 1,000,
default 500. A place that lost its last report appears as `{ "id": "…", "removed": true }`.

```json
{ "items": [ { "id": "plaques-1201", "found": { "n": 3, "last": "2026-11-12" }, "day": "2026-12-01" }, { "id": "wd-q42", "removed": true } ],
  "cursor": "4711", "more": false }
```

The client stores `cursor` after applying every item, repeats while `more`, and does a full resync (no `since`) when it has not synced for 300
days (removal markers are kept for 400 days). A `since` larger than the server's highest number is 409 `cursor_mismatch` (the server was
restored from an older backup): the client does a full resync. Size: a record is about 150 bytes, a page of 1,000 about 150 KB; the
whole 120,000-place set would be 120 pages once, then only changes. Tests: `TestStatus_ByIds`, `TestStatus_ChangesPaging`,
`TestStatus_RemovedMarker`, `TestStatus_CursorAheadIs409`, `TestStatus_NoPersonalData`, `TestStatus_ChangesQueryUsesIndex` (query plan),
`TestStatus_FullSetOf120kPlacesPagesWithBoundedMemory`.

## 10. Suggest a data source (REQ-11)

### 10.1 E17 `POST /v1/suggestions`

Account. Body cap 4 KB. Limits: 5 per day and 20 unclosed per account. Idempotent on `id` exactly as reports (201 then 200; different content
409 `id_conflict`). The URL is stored as text and never fetched.

```json
{ "id": "0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e60",
  "name": "County sculpture trail register",
  "url": "https://example.org/sculpture-trail",
  "covers": "Public sculpture in Devon",
  "layer": "artwork",
  "size": "about 300 records",
  "format": "csv",
  "licence": "ogl",
  "why": "Has dated photos and exact positions.",
  "iRunIt": false,
  "contactOk": false }
```

| Field | Rule |
|---|---|
| `id` | UUIDv7 as for reports. |
| `name` | required, 1 to 120 characters. |
| `url` | optional, `http` or `https`, at most 300 characters, no userinfo, valid URL. |
| `covers` | required, 1 to 200 characters. |
| `layer` | optional layer key, or `new`. |
| `size` | optional, at most 60 characters. |
| `format` | `csv`, `geojson`, `api`, `web_page`, `other`, `unknown`. |
| `licence` | `ogl`, `cc0`, `cc_by`, `cc_by_sa`, `odbl`, `public_domain`, `unknown`, `other`. |
| `why` | optional, at most 500 characters. |
| `iRunIt`, `contactOk` | booleans; `contactOk` default false. When true the owner may email the account address about this suggestion. |

Response 201 or 200: `{ "suggestion": { "id": "…", "status": "new", "createdDay": "2026-12-08" } }`. `status`: `new`, `seen`, `accepted`, `declined`, `done`.
Tests: `TestSuggestions_CreateAndReplay`, `TestSuggestions_Validation`, `TestSuggestions_UrlNeverFetched`, `TestSuggestions_Limits`,
`TestSuggestions_NeedSignIn`.

### 10.2 E18 `GET /v1/suggestions`

Account. The caller's own suggestions: `{ "suggestions": [ { "id": "…", "name": "…", "status": "seen", "createdDay": "…" } ] }`, newest first, at most 50.

## 11. E19 `GET /v1/me/export`: download my data (REQ-14)

Account. Limit 5 per hour per account. Response 200, `Content-Type: application/json`, `Content-Disposition: attachment; filename="interesting-rocks-data.json"`,
`Cache-Control: no-store`. Streamed. Content:

```json
{ "format": "interesting-rocks-export-1",
  "exportedDay": "2026-12-08",
  "account": { "email": "person@example.org", "createdDay": "2026-12-08" },
  "devices": [ { "id": "…", "label": "Pixel 8", "platform": "android", "createdDay": "…", "lastSeenDay": "…" } ],
  "visited":  [ { "placeId": "…", "present": true, "day": "…", "name": "…", "layer": "…", "pos": [0, 0], "at": 0 } ],
  "wishlist": [ ],
  "reports": [ { "status": "active", "createdDay": "…", "parts": [ { "part": "note", "review": "pending" } ], "report": { } } ],
  "suggestions": [ { "id": "…", "name": "…", "status": "new", "createdDay": "…", "contactOk": false } ],
  "notes": "…the sentence page.export.notes of the catalogue…" }
```

A report's `report` is the stored canonical report, so it holds its `fix` (section 8.0.4) when it had one; the notes sentence says so.

**Photos** (section 18, `design/photos.md` 6.7): while `PHOTOS_ENABLED` is `1` the export has `"photos"`, every own photo in
every state, oldest first; with photos off the key is there only when the account still holds photos (so an export is
otherwise what it was before photos, and nothing held is left out):

```json
"photos": [ { "id": "0193f0c2-…", "key": "Jm3x9Qe2kTzA1bC4dE5fGh", "placeId": "plaques-1201", "layer": "plaques",
              "placeName": "Blue plaque, Ada Lovelace", "report": "0193f0c2-…", "takenDay": "2026-12-08", "source": "camera",
              "state": "accepted", "reason": null, "pos": { "lat": 51.50744, "lon": -0.12772, "accuracyM": 8, "from": "phone" },
              "credit": "Ada L.", "licence": "CC-BY-SA-4.0", "agreement": { "version": 1, "at": "2026-12-08T10:11:12Z" },
              "w": 2048, "h": 1365, "createdDay": "2026-12-08", "decidedDay": "2026-12-09",
              "url": "https://rocks.example.org/photos/Jm3x9Qe2kTzA1bC4dE5fGh-d.jpg" } ]
```

`url` (the public address) only while accepted; `pos` is `null` once the photo has lost its files. The images themselves
are not in the export. Tests: SV-PHOTO-18.

**Places** (section 19, `design/new-places.md` 4.6): by the same rule with `PLACES_ENABLED`, the export has `"places"`, every
own proposal oldest first, each exactly the E40 item (section 19.2), the note and the phone's position (`fix`) included.
Released proposals belong to nobody and are not in it. Tests: SV-PLACE-12.

**Comments** (section 20, `design/comments.md` 4.7): by the same rule with `COMMENTS_ENABLED`, the export has `"comments"`, every
own comment in every state, oldest first:

```json
"comments": [ { "id": "01a2554f-…", "key": "Jm3x9Qe2kTzA1bC4dE5fGh", "place": { "id": "goldsworthy-12", "layer": "goldsworthy",
                "name": "Sheepfold at Rydal" }, "day": "2026-12-08", "text": "The fold is in good repair. …", "credit": "Jo Bloggs",
                "licence": "CC-BY-SA-4.0", "agreement": { "version": 1, "at": "2026-12-08T10:50:00Z" }, "state": "rejected",
                "reason": "personal", "createdDay": "2026-12-08", "decidedDay": "2026-12-09" } ]
```

`text` is `""` once removed (a removed comment is listed until its row goes, 30 days later). Tests: SV-COMMENT-13.

**Reports of photos and comments** (11 December 2026, finding P7 of the review of 10 December): the reports made from the
devices signed in to the account, which its deletion deletes, oldest first. `"photoReports"` while `PHOTOS_ENABLED` is `1` or
whenever the account holds such reports, `"commentReports"` by the same rule with `COMMENTS_ENABLED`; each item is the reported
photo or comment by its public key, the reason, the words typed (`null` for none), the day it was made and its state (`open`,
`kept`, or `taken_down`: taken down, or closed because the item is no longer shown):

```json
"photoReports": [ { "key": "Jm3x9Qe2kTzA1bC4dE5fGh", "reason": "private", "note": "That is my house", "day": "2026-12-08", "state": "kept" } ],
"commentReports": [ { "key": "Jm3x9Qe2kTzA1bC4dE5fGh", "reason": "spam", "note": null, "day": "2026-12-08", "state": "open" } ]
```

Tests: SV-PHOTO-35, SV-COMMENT-18.

Tests: `TestExport_ContainsEverythingStored` (compares against a list of every table that holds the person's rows), `TestExport_OnlyOwnData`,
`TestExport_DeletedAccountGets401or403`.

## 12. Delete my account (REQ-14)

Two ways, one result: the app (E20 then E21) and the web page (section 16). Deleting is immediate and complete for what the server holds
(`design/server.md` section 10 lists what goes and what stays without a link).

### 12.1 E20 `POST /v1/me/deletion`

Account. No body. Emails the account address a message holding a link and a 6-digit code, both valid for 30 minutes. Limit: 3 per hour per account.
Response 200 `{ "sent": true, "expiresAt": "2026-12-08T11:00:00Z" }`. Errors: 401, 403, 429, 502. (A phone someone else picks up cannot delete the account:
the code is in the mailbox.)

### 12.2 E21 `POST /v1/me/delete`

Account. Body `{ "code": "123456" }`, cap 1 KB. The code allows 5 wrong tries, then it is dead. Response 200
`{ "deleted": true, "removed": { "reports": 4, "syncRows": 211, "devices": 2, "suggestions": 1 } }`. After this the device token is dead:
every later call is 401 `invalid_token`. Wrong, expired or used code: 400 `code_invalid`. Tests: `TestDelete_InAppWithCode`, `TestDelete_WrongCodeFiveTimes`,
`TestDelete_CodeExpires`, `TestDelete_TokensDeadAfterwards`, `TestDelete_RequestNeedsSignIn`.

## 13. Review (REQ-10)

Reviewer only (the allow-list is `REVIEWER_EMAILS`; 403 `forbidden` otherwise; checked on every call). These JSON endpoints and the
HTML review pages (section 16) use the same functions. The reviewer never sees an email: authors appear as `author`, a 6-character handle
(first 6 hex characters of HMAC-SHA256(secret, user id)).

### 13.1 E22 `GET /v1/review/queue?cursor=&limit=&kind=`

`limit` 1 to 100, default 50; `kind` is one of the part names without index (`position`, `gone`, `access`, `detail`, `note`). Order and the 300-item window are in
`design/server.md` section 8. `next` is the cursor of the next page: the sort key of the last item shown (tier, corroboration, kind order,
created time, report number and part, joined by dots), so a page never repeats or skips an item when decisions change the queue
between pages; a cursor the server did not give is 400.

Every item carries `item`, the stored report's server number as text. Report ids are chosen by the phone and unique per account only,
so two accounts can send the same id; `item` says which stored report the part belongs to (review round 2, SL-02).

`placeName`, `layer`, `payload.from`, `payload.movedM` and `fix` are our own place's when the server has the places database
(`PLACE_PAGES_DB`), and `placeCheck` says what it found: `checked` (the database was asked), `known` (it has the id), our `name`,
`layer`, `src` and `pos`, `warnings` (any of `unknown`, `name`, `layer`, `pos`, `src`: what the phone sent that differs) and `offM` (how
far the phone's pin is from ours, with `pos`). Without the database `checked` is false and the values are the phone's (decision I-80).
`corroboratedBy` counts other accounts at least 48 hours old, or reviewers, whose part names the same layer, place id and source id.

```json
{ "items": [
   { "item": "4127", "reportId": "0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e5f", "part": "position", "placeId": "plaques-1201", "layer": "plaques",
     "placeName": "Blue plaque, Ada Lovelace", "day": "2026-12-08", "author": "a1b2c3", "presence": { "band": "at", "distanceM": 25, "accuracyM": 10 },
     "payload": { "from": [51.5073, -0.1276], "to": [51.50741, -0.12771], "movedM": 14, "method": "gps" },
     "corroboratedBy": 1, "flags": [], "createdDay": "2026-12-08",
     "placeCheck": { "checked": true, "known": true, "name": "Blue plaque, Ada Lovelace", "layer": "plaques", "src": "openplaques 1201",
       "pos": [51.5073, -0.1276], "warnings": [] } } ],
  "next": null, "pending": 37, "waiting": 0 }
```

An item whose report carries a `fix` (section 8.0.4) has `"fix": { "lat": 51.50741, "lon": -0.12771, "accuracyM": 8, "distanceM": 14,
"bearing": 328 }`: the fix, its great-circle distance from the report's `place.pos` in whole metres, and the initial compass bearing
from the pin to the fix in whole degrees (0 is north, 90 east). Without one the key is absent.

`payload` by part: `position` as shown; `gone` `{}`; `access` `{ "value": "limited" }`; `detail` `{ "field": "name", "text": "…" }`; `note` `{ "text": "…" }`.
`flags` lists `url`, `email`, `phone` when the text contains one. `pending` is all pending parts; `waiting` is how many lie beyond the 300 shown.

### 13.2 E23 `POST /v1/review/decisions`

Body cap 16 KB, at most 50 decisions.

```json
{ "decisions": [
  { "item": "4127", "reportId": "…", "part": "position", "decision": "accept" },
  { "item": "4127", "reportId": "…", "part": "note", "decision": "publish", "text": "Moss on the lower half." },
  { "reportId": "…", "part": "detail:0", "decision": "reject" } ] }
```

A decision should send the queue item's `item`, so it lands on the report the reviewer was shown. Without it the `reportId` must
name one stored report only; when two accounts sent the same id the decision is refused with the item error `ambiguous` and nothing
changes. An `item` that is not a number the queue gave, or that names another report, is `not_found`.

| Part | Allowed `decision` | `text` |
|---|---|---|
| `position`, `gone`, `access` | `accept`, `reject`, `undo` | not allowed |
| `detail:n` | `accept`, `reject`, `undo` | optional, 1 to 200 characters: the corrected wording that goes into the map |
| `note` | `publish`, `keep`, `reject`, `undo` | optional, 1 to 500 characters: the edited wording (names removed). `publish` puts the note in the map; `keep` acknowledges it privately and exports nothing. |

`undo` returns a decided part to `pending`, also once its correction is live: the change comes off the map with the next daily update.
Response 200: `{ "results": [ { "item": "4127", "reportId": "…", "part": "position", "review": "accepted" }, { "reportId": "…", "part": "x", "error": "not_found" } ] }`;
each result echoes the decision's `item` when it had one.
Item errors: `not_found`, `not_pending`, `bad_decision`, `bad_text`, `ambiguous`. A withdrawn report's part is `not_pending`.

### 13.3 E24 mute

`POST /v1/review/mute` and `/unmute`, body `{ "author": "a1b2c3" }`. Muting hides the author's reports from the community status and the queue; they stay stored and
are still answered normally to the author. 200 `{ "ok": true }`; unknown handle: 404.

### 13.4 E25 suggestions

`GET /v1/review/suggestions?status=new&cursor=&limit=` returns `{ "suggestions": [...], "next": … }`: suggestions in the E17 shape plus
`item` (the stored suggestion's server number, as text), `status`, `createdDay`, `contact` (the account email, only when `contactOk` is true)
and `author`, in the order they arrived. `next` is the `item` of the last suggestion shown (null on the last page); the next page starts
after it. A cursor the server did not give is 400.

`POST /v1/review/suggestions/{id}` with `{ "status": "seen"|"accepted"|"declined"|"done", "item": "…" }`. 200 `{ "ok": true }`. Suggestion
ids are chosen by the phone and unique per account only, so `item` (optional) names the stored suggestion the reviewer was shown. Without
it the id must name one suggestion only: an id two accounts share is 400 with `field: "item"` and nothing changes. An `item` that does not
name a suggestion with that id is 404.

Tests for the review endpoints: `TestReview_AnonymousIs401`, `TestReview_PlainUserIs403`, `TestReview_AllowListedUserIs200`,
`TestReview_DemotedByConfigIs403AtOnce`, `TestReview_QueueOrder`, `TestReview_DecisionPerPart`, `TestReview_UndoBeforeExport`,
`TestReview_UndoAfterExportRefused`, `TestReview_MuteHidesAuthor`, `TestReview_NoEmailsInQueue`, `TestReview_StaleAfter90Days`.

## 14. E26 the data files

`GET` and `HEAD /data/manifest.json` and `GET /data/{file}`. No authentication. The server serves the files in `DATA_DIR` and nothing else. What the files
contain, their names and the manifest fields are owned by `data.md`; this section says only how they are served.

| Rule | Value |
|---|---|
| File name | must match `^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$`, be a regular file directly in `DATA_DIR` (no sub-folders, no links followed). Otherwise 404. |
| Content-Type | `.json` as `application/json`; `.gz` as `application/gzip`; `.db`, `.bin` as `application/octet-stream`; others 404. Never `Content-Encoding`. The bytes served are the bytes on disk. |
| Ranges | `Accept-Ranges: bytes`; `Range` and `If-Range` supported so a download resumes. |
| Validators | strong `ETag` (SHA-256 of the file, computed once and kept until the modification time changes), `Last-Modified`, `Content-Length`; `If-None-Match` gives 304. |
| Caching | `manifest.json`, `routing.json` and `ads.json`: `Cache-Control: no-cache`, with the same `ETag` and `Last-Modified`, so a client asks again each time and gets 304 when nothing changed (the last two change in place with no version in their names: `routing.json` is the switch for trip planning, decision I-56). Any other file: `public, max-age=31536000, immutable` (names carry the version). |
| CORS | `Access-Control-Allow-Origin: *` for `GET` and `HEAD` (public data, no credentials). |
| Limits | 6 concurrent downloads (`manifest.json`, `routing.json` and `ads.json` take no download slot, SV-DATA-25); each may take up to 10 minutes; per client address 20 requests per minute; the global in-flight cap does not apply to downloads. |

Tests: `TestData_ServesManifestNoCache`, `TestData_RangeResume`, `TestData_NoTraversal` (`..`, encoded slashes, backslash, absolute path, link out of the folder),
`TestData_NoContentEncodingOnGzip`, `TestData_ImmutableOnVersionedFiles`, `TestData_Etag304`, `TestData_UnknownExtension404`, `TestData_DownloadsCapped`;
SV-DATA-24 for `routing.json` and `ads.json` (and that no other name changed).

## 15. E27 `GET /.well-known/assetlinks.json`

No authentication. 200 `application/json`, no redirect, `Cache-Control: public, max-age=3600`. Built from `APP_ID` (default `io.github.edwh.interestingrocks`),
`ASSETLINKS_FINGERPRINTS` (comma list of upper-case colon-separated SHA-256 certificate fingerprints) and, when set, `ASSETLINKS_DEBUG_FINGERPRINT` for the
debug build (`<APP_ID>.dev`). When no fingerprint is set the path answers 404 (an empty list would claim nothing and hide the mistake).

```json
[ { "relation": ["delegate_permission/common.handle_all_urls"],
    "target": { "namespace": "android_app", "package_name": "io.github.edwh.interestingrocks",
                "sha256_cert_fingerprints": ["AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99"] } } ]
```

The app's intent filter (the mobile design owns it): `autoVerify`, scheme `https`, host from `PUBLIC_URL`, path `/signin`. Tests:
`TestAssetLinks_Json`, `TestAssetLinks_404WhenUnset`, `TestAssetLinks_DebugEntry`.

### E27b `GET /.well-known/apple-app-site-association`

The same for the iPhone and iPad app (decision I-39). No authentication. 200 `application/json` (the path has no file extension, and Apple
requires JSON with no redirect), `Cache-Control: public, max-age=3600`. Built from `APPLE_TEAM_ID` (the Apple developer team's id, ten capital
letters and digits) and `APP_ID` (the bundle id is the same as the Android application id). When `APPLE_TEAM_ID` is not set the path answers 404.

```json
{ "applinks": { "details": [ { "appIDs": ["ABCDE12345.io.github.edwh.interestingrocks"],
    "components": [ { "/": "/signin", "comment": "the emailed sign-in link opens the app" } ] } ] } }
```

It claims the path `/signin` and nothing else: no web credentials, no other page (`/place/*` waits until every app in use knows it, `design/server.md` section 17). The app's side is the associated domain
`applinks:<host of PUBLIC_URL>` in its entitlements (the mobile design owns it). Apple's servers fetch the file, not the phone, and keep
their copy for a time: publish it before a build that carries the entitlement reaches people. Tests: `TestAppleAssociation_Json`,
`TestAppleAssociation_404WhenUnset`, and SV-DATA-23 through the server.

## 16. E28 pages the server renders

HTML, server rendered, no scripts, no external resources, no cookies except review sessions. Every page sends the security headers in
`design/server.md` section 13. The words on them are plain; the sign-in and deletion pages are written by the server design, the visual style is the
website's tokens in one inline stylesheet (`ux.md` owns the tokens; this server uses the colours and fonts' fallbacks only).

| Path | Method | Behaviour |
|---|---|---|
| `/` | GET | Short page: what this server is, links to `/privacy` and `/account/delete`. |
| `/robots.txt` | GET | `Disallow: /`. |
| `/privacy` | GET | The privacy notice (outline in `design/server.md` section 11). |
| `/signin?t=<link>` | GET | A page with a button "Sign in on my phone". It is the same page for any `t` (valid or not) and changes nothing. With no `t` it says the link is incomplete. `Cache-Control: no-store`, `Referrer-Policy: no-referrer`. |
| `/signin` | POST | Form `application/x-www-form-urlencoded`, field `t`. Approves as E06. 200 page "You are signed in. Go back to the app." or 400 page "This link has expired or has already been used. Ask for a new one in the app." (same page for every failure). |
| `/account/delete` | GET | A form asking for the account's email address and explaining what deletion does. |
| `/account/delete` | POST | Field `email`. Always shows "If that address has an account we have emailed it a link. It works for 30 minutes." and sends mail only when an account exists (the mail is sent after the answer, so timing is the same). Limits: per address 3 per hour, per client address 5 per hour. |
| `/account/delete/confirm?t=<link>` | GET | A page with a button "Delete my account and data". Same page for any `t`; changes nothing. |
| `/account/delete/confirm` | POST | Field `t`. Deletes as E21. 200 "Your account and data have been deleted." or the same 400 page as the sign-in page. |
| `/review/signin` | GET, POST | Form for the reviewer's email. Always answers "If this address may review, a link has been sent." The mail goes only to allow-listed addresses. |
| `/review/session` | GET | Opened from the emailed link (`t`): starts a browser session cookie (section 13 of `design/server.md`) and goes on to `/review` by itself. The link works for 15 minutes, more than once. A link that does not work is 400, with the form that asks for another. HEAD changes nothing. |
| `/review` | GET | Queue page (E22 as HTML), 50 per page, filter by part kind; each item has Accept and Reject buttons (a form POST to `/review/decide`). Needs a session cookie, else redirects to `/review/signin`. |
| `/review/decide`, `/review/mute`, `/review/unmute`, `/review/signout` | POST | Form posts with a CSRF field; same effects as E23 and E24. |
| `/review/suggestions` | GET, POST | List and status change (E25 as HTML). |
| `/review/photos`, `/review/flags`, `/rules` and the rest of E38 | GET, POST | Only while photos are on: section 18.10. |
| `/place/<id>`, `/place/<id>/preview.png` | GET | Only with `PLACE_PAGES_DB` set: a public page for one place and the picture shown with a link to it (`design/server.md` section 17). Unlike the pages above it uses the website's own fonts, badges and pictures, and may be indexed. 301 for an id that moved, 404 page for an unknown one, 503 while the places cannot be read; `Cache-Control: public, max-age=3600` with a strong `ETag`. |

Tests: `TestPages_SigninGetDoesNotApprove`, `TestPages_SigninHeadDoesNotApprove`, `TestPages_SigninPostApproves`, `TestPages_SigninSameForBadToken`,
`TestPages_DeleteFormNeutralAnswer`, `TestPages_DeleteConfirmGetDoesNotDelete`, `TestPages_DeleteWithoutApp`, `TestPages_ReviewNeedsSession`,
`TestPages_ReviewCsrfRequired`, `TestPages_NoExternalResources` (every page's HTML has no `http(s)://` URL in `src`, `href` to other hosts or `<script>`).

## 17. Client bits the server depends on (stated so they can be checked)

The app, not this file, owns these; the server design assumes them.

| Assumption | Why |
|---|---|
| The device token lives in secure storage; a read that returns nothing for an install that once had a token never registers a new device for ten minutes. | A lost token would sign the person out (the failure the reference research found). |
| A report's `id` is made when the sheet is saved and never changes. | Idempotency. |
| The outbox sends in order, one request at a time, and honours D-API-10. | No duplicates. |
| Sync rows carry `at` and the writing device's id in the phone's database, because pulled rows must compare. | D-API-22. |
| Signing in to a different account on the same phone puts the previous account's rows aside, synced or not, and clears the sync cursor; a report, a withdrawal, a mark or a removal is sent only under the account it was written under, so a 404 to a withdrawal is never another account's answer (decision I-36, `data.md` 6.4). | D-API-24; 8.0.4 (the fix goes only to its author). |

## 18. Photos from people (REQ-22)

The design, the reasons and what is still to be built are in `design/photos.md` (decisions I-29, I-41 to I-43); this section is
the wire contract of what the server has (build steps 1 to 4 of that file). Everything here exists only while `PHOTOS_ENABLED` is
`1`: otherwise E29 to E38 are 404 and E03 has no `features`. A photo is in one of the states `pending` (on upload), `accepted`,
`rejected`, `expired`, `taken_down` and `removed`; nobody but its author sees any state but `accepted`, and only `pending` and
`accepted` keep files. A photo's position is never public: only its author (E30) and the reviewer see it.

### 18.1 E29 `POST /v1/photos`

Account. Body `multipart/form-data`, at most 8 MB and 64 KB, in this order: the part `record` (JSON, at most 4 KB), then the part
`file` (the JPEG, at most 8 MB). The body may take 120 s to arrive (not the 10 s of other routes), but no more than 15 s may pass
without a byte arriving: the body is then ended, answered 400 as a body that cannot be read, and nothing of it is kept. Fixtures:
`core/fixtures/photos/records.json` (every record case, read by both the app's and the server's tests; its `about` holds
the order of the checks) and `core/fixtures/photos/images/` (pictures).

```json
{ "v": 1, "id": "0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4f01",
  "place": { "id": "plaques-1201", "layer": "plaques", "name": "Blue plaque, Ada Lovelace", "pos": [51.5073, -0.1276] },
  "report": "0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e01", "takenDay": "2026-12-08", "source": "camera",
  "pos": { "lat": 51.50744, "lon": -0.12772, "accuracyM": 8, "from": "phone" },
  "credit": "Ada L.", "licence": "CC-BY-SA-4.0", "agreement": { "version": 1, "atMs": 1796731100000 },
  "sha256": "0b6c…b8c7", "bytes": 912345 }
```

| Field | Rule |
|---|---|
| `v`, `id`, `place`, `takenDay` | As the report's `v`, `id`, `place` (id, layer, name, pos) and `day` (section 8.0). |
| `report` | Optional: the client id of the visit log the photo belongs to (a UUIDv7; the report need not have arrived). |
| `source` | `camera` or `library`. |
| `pos` | Optional. `lat`, `lon` (5 decimals), `accuracyM` (whole metres 0 to 100; required when `from` is `phone`: absent there is 400 `missing`), `from` `phone` or `file`, and it must match `source`: `phone` for `camera`, `file` for `library` (else 422 `bad_value` on `pos.from`; a chosen photo never carries the phone's fix). |
| `credit` | The name to credit: 2 to 40 characters after trimming, letters, digits, spaces and `. - '` (and `’`); so no email or web address. |
| `licence` | `CC-BY-SA-4.0`. |
| `agreement` | `version` must be the server's `PHOTO_AGREEMENT`, else 422 `agreement_outdated` (`reason` `bad_value`); `atMs` when the person agreed, any positive integer (0 or less is 422 `out_of_range`: a phone with a wrong clock is not locked out). |
| `sha256`, `bytes` | Of the file: 64 lower-case hexadecimal characters, and 1 to 8388608 (else 422 `invalid`, `out_of_range` on `bytes`, before the file is read; a body that really is larger is 413 `too_large`). The file must match both, else 422 `invalid` with `field` `sha256` or `bytes` and `reason` `mismatch`. |

In order: the record is checked before the file is read. A photo of the account with the same `id` is answered at once, before
the file is read (D-API-35): 200 with the stored item when the `sha256` is the same, 409 `id_conflict` otherwise. Then the server
takes a receiving slot (8 in the server and 1 per account; else 503 `busy`, Retry-After 30); applies the limits below; checks its
disk budget (all copies plus 176 MB, the room of sixteen files being received and their copies, under `PHOTO_BUDGET_MB`, and
`PHOTO_MIN_FREE_MB` free, else 503 `photos_full`, Retry-After 21600, nothing written); and only then receives the file into a
temporary file. Once the whole file has arrived and matches the record, it waits its turn for one of `MAX_PHOTO_UPLOADS` slots (2)
in which the picture is checked, decoded (one at a time in the server), made into its copies and stored; so a client that sends
slowly or stops never holds what other people's uploads need (review 4, S5).

The picture's checks, all before any pixel or coefficient is decoded, each failing as 422 `bad_image`: JPEG by its first bytes;
from its frame header, at most 6000 px a side and 24 million pixels; grey or three components (YCbCr or RGB) as above, four
components (CMYK or YCCK) only up to 4,194,304 pixels (2048 by 2048); a progressive file only up to 4,194,304 pixels; at most 40
scans, counted by walking the file's segments, and in a sequential (baseline) file no component in more than one scan. These bound
what a decode can take: at most about 171 MiB of memory for the worst file allowed (a baseline 6000 by 4000 file of three
full-resolution components marked RGB: 72 MB of planes and the 96 MB picture they become, then the copies) and about 113 MiB for the
worst progressive one (2048 by 2048, four components: 67 MB of coefficients), measured by SV-PHOTO-27 with one processor and a
256 MiB Go memory limit as the server runs; and about a third of a second of one processor for the slowest (SV-PHOTO-28). Every
photo the app sends passes: it sends a chosen JPEG unchanged only when its long side is at most 2048 px, and draws anything
larger again as a baseline file. The server keeps two copies made from the decoded pixels, turned upright by the EXIF
orientation, with no metadata at all (display at most 2048 px on the long side, thumb at most 480 px); it does not keep the file
sent.

| Limit | Value | Answer |
|---|---|---|
| Per visit log | 4 pending or accepted photos with the same `report` | 409 `photo_limit`, `reason: "per_visit"` |
| Per account per day | 20 uploads in 24 hours, removed ones included | 429 `rate_limited`, Retry-After until the oldest is 24 hours old |
| Per account in all | 200 pending or accepted; 30 pending | 409 `photo_limit`, `reason: "total"` or `"pending"` |
| Rate | bucket of 10, refilling 1 a minute, per account | 429 |

Response 201 (200 for a repeat): `{ "photo": <the E30 item> }`. A muted author is answered exactly the same.
Errors: 400 (also when `record` is not the first part, `field: "record"`, or `file` is missing, `field: "file"`), 401, 403, 409
(`id_conflict`, `photo_limit`), 413, 415, 422 (`invalid`, `bad_image`, `agreement_outdated`), 426, 429, 503 (`busy`, `photos_full`).
CORS: the preflight from the app's origins (`CORS_ORIGINS`) allows `POST` with `Authorization` as for every `/v1` route.
Tests: SV-PHOTO-02 to 05, 07, 08, 20, 22 and 26 to 29 (`server/internal/api/photos_test.go` and `photo_receive_test.go`,
`server/internal/photo/`).

### 18.2 E30 `GET /v1/me/photos?cursor=&limit=&place=`

Account. The caller's own photos in every state, newest first; `limit` 1 to 100, default 50; `place` filters by place id; `next`
is `null` on the last page. A removed photo is listed for 30 days, then its row is deleted.

```json
{ "photos": [ { "id": "0193f0c2-…", "key": "Jm3x9Qe2kTzA1bC4dE5fGh", "placeId": "plaques-1201", "report": "0193f0c2-…",
                "takenDay": "2026-12-08", "state": "accepted", "reason": null,
                "pos": { "lat": 51.50744, "lon": -0.12772, "accuracyM": 8, "from": "phone" },
                "credit": "Ada L.", "createdDay": "2026-12-08", "decidedDay": "2026-12-09", "w": 2048, "h": 1365,
                "url": "https://rocks.example.org/photos/Jm3x9Qe2kTzA1bC4dE5fGh-d.jpg" } ],
  "next": null }
```

`reason` is the reject reason code (`photos.md` 6.2, E37) or `null`; `pos` is `null` when none was sent and once the photo is
rejected, expired, taken down or removed; `decidedDay` is the day of the decision or removal; `url` is there only when accepted.
Tests: SV-PHOTO-11.

### 18.3 E31 `GET /v1/me/photos/{id}/image?size=t|d`

Account. The author's own copy, thumb (`t`) or display (`d`), of a pending or accepted photo: `image/jpeg`,
`Cache-Control: private, no-store`. Any other state, another account's id or an unknown id: 404. `size` other than `t` or `d`:
400. Tests: SV-PHOTO-11.

### 18.4 E32 `DELETE /v1/photos/{id}`

Account. The author removes the photo, in any state: it becomes `removed`, its position and its credit name are cleared
(`credit` is `""` from then on; 11 December 2026, finding P9), its open reports are closed, its files are deleted after the
change is stored, and it leaves the place at once. The row stays 30 days, with its state and days, so the author's other phones
learn of the removal (E30). Idempotent: 200 `{ "photo": <item> }` each time. Unknown or another
account's id: 404 (the client treats it as done). Tests: SV-PHOTO-12.

### 18.5 E33 `GET /v1/places/{placeId}/photos`

Device. The place's accepted photos that are not hidden, of accounts neither muted nor the store reviewer's, the most
recently taken first, at most 8. A bad place id is 400.

```json
{ "photos": [ { "key": "Jm3x9Qe2kTzA1bC4dE5fGh", "url": "https://rocks.example.org/photos/Jm3x9Qe2kTzA1bC4dE5fGh-d.jpg",
                "thumbUrl": "https://rocks.example.org/photos/Jm3x9Qe2kTzA1bC4dE5fGh-t.jpg", "w": 2048, "h": 1365,
                "credit": "Ada L.", "licence": "CC-BY-SA-4.0", "author": "x7Qm2LkP0aZr" } ],
  "day": "2026-12-08" }
```

`author` is 12 base64url characters of HMAC(server secret, `"photo-author:"` + account number): the same for every photo of one
account, enough to hide that person's photos on a phone, and unlinkable to the review handle. No position, no id, no address,
and no day of the visit (`takenDay` was given until 11 December 2026, finding P3; no app showed it, and the apps read it only
when present). `day` is the server's date. Tests: SV-PHOTO-10, 19, 37.

### 18.6 E35 `GET /photos/{key}-{d|t}.jpg` (also `HEAD`)

Anyone; through the data limiter (20 a minute per client address). The display (`d`) or thumb (`t`) copy of an accepted photo
that is not hidden, of an account neither muted nor the store reviewer's, after one look-up by `key` on each request; in every
other case 404 with the same body. `image/jpeg`, `Cache-Control: public, max-age=3600`, a strong `ETag` (the files of a key never
change; `If-None-Match` gives 304), `Cross-Origin-Resource-Policy: cross-origin`, `X-Content-Type-Options: nosniff`. Served by the
Go server, not by the proxy from a folder, so a decision, a removal or a mute takes effect on the next request. Tests: SV-PHOTO-09.

### 18.7 E34 `POST /v1/photos/{key}/flags`

Device, signed in or not (a report of a photo needs no account); limit `flag_device`, 10 an hour per device (a repeat
counts), else 429. Body (at most 4 KB): `{ "reason": "offensive", "note": "Rude words on the sign." }`.

| Field | Rule |
|---|---|
| `reason` | Required: `person`, `offensive`, `unlawful`, `private`, `copy`, `wrong_place` or `other` (400 when missing, 422 `invalid` `bad_value` otherwise). |
| `note` | Optional: at most 300 characters after trimming (422 `bad_length`); no control, direction-changing or invisible characters (422 `control_char`), as a report's note. |

200 `{ "ok": true }` for any `key` of an accepted photo, hidden or not; 404 otherwise, the same for every reason (pending,
decided, removed, unknown, malformed). One report per device and photo: a repeat is 200 and changes nothing, whatever became
of the first. Every report, signed in or not, is stored and reaches the reviewer. A photo is hidden (E33 and E35 leave it
out) only while devices signed in to at least three different accounts, neither muted nor the store reviewer's, have open
reports on it (the account a device is signed in to when the count is taken), and only if the reviewer has not already kept
it: a kept photo is not hidden again by later reports, which still reach the reviewer. The mark is worked out again at
every report, keep and its undo, account deletion, mute and unmute, and by the daily prune. Keep shows it again, take down
deletes it (E37). When a photo leaves the accepted state its open reports are closed with the time, so the 180-day rule
deletes them. Tests: SV-PHOTO-14, SV-PHOTO-30 to SV-PHOTO-33.

### 18.8 E36 `GET /v1/review/photos?cursor=&limit=` and `GET /v1/review/flags`

Reviewer (section 13). The queue: pending photos of accounts neither muted nor the store reviewer's, oldest first; `limit` 1
to 100, default 50; `next` is the cursor of the next page (`null` on the last); a cursor the server did not give is 400.

```json
{ "photos": [ { "key": "Jm3x9Qe2kTzA1bC4dE5fGh", "author": "a1b2c3", "credit": "Ada L.",
                "place": { "id": "plaques-1201", "layer": "plaques", "name": "Blue plaque, Ada Lovelace", "pos": [51.5073, -0.1276],
                           "checked": true, "known": true, "warnings": [] },
                "report": "0193f0c2-…", "visit": "found", "takenDay": "2026-12-08", "source": "camera", "createdDay": "2026-12-08",
                "pos": { "lat": 51.50744, "lon": -0.12772, "accuracyM": 8, "from": "phone", "distanceM": 18, "bearing": 332 },
                "w": 2048, "h": 1365, "hidden": false, "image": "/review/photos/Jm3x9Qe2kTzA1bC4dE5fGh/d" } ],
  "next": null, "pending": 1, "space": { "usedMB": 812, "budgetMB": 2000 } }
```

`author` is the review handle (section 13); `visit` is the outcome of the visit log the photo names when that report is stored
and active, else `null`; `pos` is `null` when none came, and otherwise carries the distance (whole metres) and initial bearing
(whole degrees) from `place.pos`, as a report's `fix` in E22. `place` is our own place's name, layer and pin when the server has
the places database, with `checked`, `known` and `warnings` as E22's `placeCheck` and, when there is a warning, `sent` (`name`, `layer`,
`pos` as the phone sent them); without it `checked` is false and the values are the phone's (decision I-80); `image` is the copy under a review browser session (18.10), not
reachable with a bearer.

`GET /v1/review/flags`: accepted photos with open reports, grouped by photo, the longest waiting first, at most 100: the item
above (without `visit`) plus `devices` (how many devices reported it), `reasons` (each reason given, once), `notes` (the words
typed), `firstDay` and `latestDay`: `{ "flags": [ … ] }`. Tests: SV-PHOTO-13, 14.

### 18.9 E37 `POST /v1/review/photos/decisions`

Reviewer. One decision a request: `{ "key": "Jm3x9Qe2kTzA1bC4dE5fGh", "decision": "reject", "reason": "blurry" }`.

| `decision` | From | Effect |
|---|---|---|
| `accept` | `pending` | `accepted`: public on the next request (E33, E35). |
| `reject` | `pending` | `rejected`; `reason` required: `blurry`, `other_place`, `people`, `private`, `rules`, `copy`, `duplicate`. Position cleared, files deleted. |
| `keep` | `accepted` with open reports | The reports are answered kept; the photo is shown again. |
| `take_down` | `accepted` | `taken_down`; its open reports are answered so; position cleared, files deleted. |
| `undo` | `accepted` | The latest accept or keep, if within 24 hours: an accept goes back to `pending` (its open reports closed); a keep reopens its reports (hidden again when E34's rule holds). A reject or a take-down cannot be undone: the files are gone. |

Response 200 `{ "key": "…", "state": "rejected", "reason": "blurry", "hidden": false }`, or 200 `{ "key": "…", "error": "…" }` with an
item error and nothing changed: `not_found`, `not_pending` (not in a state the decision applies to), `bad_decision`, `bad_reason`,
`cannot_undo`. A missing `key` or `decision` is 400. The author is never told who decided; their own list (E30) shows the state
and the reason. Muting is E24 as for reports: it keeps the author's pending photos out of the queue and their accepted ones out of
E33 and E35 at once. Tests: SV-PHOTO-13, 14.

### 18.10 E38 pages

| Path | Method | Behaviour |
|---|---|---|
| `/review/photos` | GET | The queue as HTML, 20 photos a page, the checklist of `design/photos.md` 11 folded above the first, each photo drawn from `/review/photos/{key}/d`; Accept, and Do not use with a reason; Mute this author; the reviewer's accepts of the last 24 hours with Undo; the space line, and from 80 per cent of `PHOTO_BUDGET_MB` the warning. |
| `/review/flags` | GET | The reported photos, with how many phones, the reasons and words, whether hidden; Keep it shown, Take it down, Mute; the keeps of the last 24 hours with Undo. |
| `/review/photos/decide` | POST | Form (`key`, `decision`, `reason`, `back`, `csrf`): E37, then back to the page with the result. CSRF and origin as the other review forms. |
| `/review/photos/{key}/{d\|t}` | GET | The copy of a pending or accepted photo for a live review session; otherwise 404. `Cache-Control: private, no-store`. |
| `/rules` | GET | Anyone: the rules for photos (`page.rules.*`) with `OWNER_CONTACT_EMAIL`. |

`/review/photos` and `/review/flags` send `img-src 'self'` in their content security policy; every other page keeps
`default-src 'none'` with no image source. `/review` gains the tabs "Photos" and "Reported photos" and the space warning.
Session, cookie and CSRF as in section 16. Tests: SV-PHOTO-13, 14, 03 (off).

## 19. New places proposed by people (REQ-23)

The design, the reasons and the app's side are in `design/new-places.md` (decisions I-32, I-44 to I-46); this section is the
wire contract of what the server has (build steps 2 to 4 of that file). Everything here exists only while `PLACES_ENABLED` is
`1`: otherwise E39 to E44 are 404 and E03 does not name `places`. A proposal is in one of the states `pending` (when sent),
`accepted`, `rejected`, `expired` (90 days undecided) and `taken_down`; nobody but its sender and the reviewer ever sees one.
An accepted place reaches other people only through the owner's next data update, under its permanent id `ir-` followed by
the proposal's id (decision I-46).

### 19.1 E39 `POST /v1/places`

Account; limit `place_user` (a bucket of 10, refilling 1 a minute, per account: 429). JSON body, at most 16 KB. Fixtures:
`core/fixtures/places/proposals.json` (every valid record with its canonical form, hash and place id, every invalid one with
its answer; its `about` holds the order of the checks and every rule) and `core/fixtures/places/open-layers.json` (the 13
layers open to proposals and the 5 closed), read by both the app's and the server's tests.

```json
{ "v": 1, "id": "01a2554f-7380-7b2c-8d3e-4f5a6b7c8d9e", "layer": "plaques", "name": "Harbour wall plaque",
  "note": "Brass plaque on the harbour wall, left of the steps down to the slipway.",
  "pos": { "lat": 54.12345, "lon": -3.23456, "method": "map" }, "fix": { "lat": 54.12361, "lon": -3.23411, "accuracyM": 9 },
  "day": "2026-12-08", "nearby": [ { "id": "artwork-88", "name": "Seal on the slipway", "layer": "artwork", "distM": 64 } ],
  "dataVersion": "2026-11-30.286e0343", "agreement": { "version": 1, "atMs": 1796727000000 },
  "client": { "app": "1.4.0", "platform": "android" } }
```

| Field | Rule |
|---|---|
| `v`, `id`, `day`, `dataVersion`, `client` | As a report's (section 8.0): `v` the integer 1 (else 422 `bad_value`); `id` a lower-case UUIDv7, its time from 2026 to a day ahead; `day` a real date from 400 days back to a day ahead; `dataVersion` optional. |
| `layer` | Optional (absent: "I am not sure"); when present one of the 13 open layers, anything else 422 `layer_closed`; `null` is 400. |
| `name` | 2 to 120 characters after NFC and trimming, no control characters, at least one letter, none of `://`, `@`, `www.`. |
| `note` | Required: 10 to 500 characters, at most 8 line feeds, by the rules of a report's note. |
| `pos` | `lat`, `lon` rounded to 5 decimals inside the box of the map (lat 49.8 to 61, lon -10.7 to 2), `method` `gps` (then `accuracyM` 1 to 50, required) or `map` (then no `accuracyM`). |
| `fix` | Only with `method: "map"` (with `gps` 422 `part_not_allowed`): where the phone was, exactly a report's `fix` (section 8.0.4). |
| `nearby` | Required: what the phone showed as already on the map within 150 m, 0 to 5 entries `{id, name, layer, distM}` (`distM` 0 to 150), in the order sent. |
| `agreement` | `version` must be from the server's `PLACE_AGREEMENT_MIN` to its `PLACE_AGREEMENT` (1 to 2 since 10 December 2026: version 2 says the note is published with the place; a phone on app 0.5.0 sends version 1, whose note stays private), else 422 `agreement_outdated`; `atMs` any positive integer. |

Unknown fields are dropped. The record is stored in its canonical form (a report's), and its SHA-256 is the idempotency check
(D-API-35): the same `id` and hash from the same account is 200 with the stored item; any other stored use of the `id` (other
content, another account, a removed and released place) is 409 `id_conflict`. Ids are unique over all accounts, since the id
becomes the place's. Then the limits, counted in the same transaction as the insert:

| Limit | Value | Answer |
|---|---|---|
| Per account per day | 10 created in the last 24 hours | 429 `rate_limited`, Retry-After until the oldest is 24 hours old |
| Waiting | 20 `pending` | 409 `place_limit`, `reason: "pending"` |
| In all | 500 held, any state | 409 `place_limit`, `reason: "total"` |
| Duplicate of one's own | a `pending` or `accepted` proposal of the account within 25 m whose name, or accepted name, folds to the same (lower case, letters and digits only) | 409 `place_exists` |

Removing a waiting proposal (E41) deletes its row, so it frees its place in the day's count, the waiting count and the count in
all; the rate `place_user` (one a minute) still holds, and the owner can mute (accepted as it is, finding S8 of the review of 10
December 2026).

Response 201 (200 for a repeat): `{ "place": <the E40 item> }`. Errors: 400, 401, 403, 409 (`id_conflict`, `place_limit`,
`place_exists`), 413, 415, 422 (`invalid`, `agreement_outdated`), 426, 429. A muted sender is answered exactly the same.
Tests: SV-PLACE-02 to 04 (`server/internal/api/places_test.go`, `server/internal/places/`).

### 19.2 E40 `GET /v1/me/places?cursor=&limit=`

Account. The caller's own proposals in every state, newest first; `limit` 1 to 500, default 100; `next` is `null` on the last
page; a cursor the server did not give is 400.

```json
{ "places": [ { "id": "01a2554f-…", "placeId": "ir-01a2554f-…", "state": "accepted", "reason": null, "layer": "plaques",
                "name": "Harbour wall plaque", "note": "Brass plaque on the harbour wall, …",
                "pos": { "lat": 54.12345, "lon": -3.23456, "method": "map" },
                "fix": { "lat": 54.12361, "lon": -3.23411, "accuracyM": 9 }, "day": "2026-12-08",
                "createdDay": "2026-12-08", "decidedDay": "2026-12-09",
                "final": { "layer": "plaques", "name": "Harbour wall plaque", "pos": { "lat": 54.12346, "lon": -3.23455 } },
                "agreement": { "version": 2 } } ],
  "next": null }
```

`layer` is `null` for "I am not sure"; `pos` has `accuracyM` only for `gps`; `fix` is `null` when none was sent; `reason` is the
reason code of a rejection or take-down (E43) or `null`; `decidedDay` the day of the last decision (or expiry); `final` the
values the reviewer accepted (`layer`, `name`, `pos` as `{lat, lon}`), there while `accepted` or `taken_down`, else `null`;
`agreement.version` the version of the rules for places it was sent under (since 11 December 2026, finding P4: under version 2
the note is published, decision I-53, and a second phone reads it from here). E39 answers the same item. Released proposals
(19.3) are never listed. Tests: SV-PLACE-05, SV-PLACE-18.

### 19.3 E41 `DELETE /v1/places/{id}`

Account. The sender removes a proposal: one never exported and not accepted is deleted; any other (accepted, or taken down
after an export) is released: the place stays, with nothing of the person (account, note, the phone's position, the nearby
list and the hash are cleared; the position as sent becomes the final one where the reviewer moved it, the accuracy goes, the
method becomes `map`, the time of agreement goes and the time created is cut to its day), and it is never listed or undone
again. Tests: SV-PLACE-06, SV-PLACE-17. 200 `{ "id": "01a2554f-…", "removed": "deleted" }` (or
`"released"`). A repeat, an unknown id or another account's is 404 `not_found`, which the phone treats as done (the row is gone
or no longer the person's, so the server cannot tell a repeat from a stranger).

Deleting the account (E21) does the same to each of its proposals (decision I-45). Tests: SV-PLACE-11.

### 19.4 E42 `GET /v1/review/places?state=&cursor=&limit=`

Reviewer (section 13). `state` `pending` (the default: senders neither muted nor the store reviewer's, oldest first) or
`accepted` (newest decided first, released ones included); anything else is 400. `limit` 1 to 100, default 50; `next` is the
cursor of the next page (`null` on the last; a server number for `pending`, `"<decidedAt>.<number>"` for `accepted`); a cursor the
server did not give is 400. `pending` counts the whole queue.

```json
{ "places": [ { "item": "17", "id": "01a2554f-…", "placeId": "ir-01a2554f-…", "author": "a1b2c3", "state": "pending",
                "reason": null, "layer": "plaques", "name": "Harbour wall plaque", "note": "Brass plaque on …", "flags": [],
                "pos": { "lat": 54.12345, "lon": -3.23456, "method": "map" },
                "fix": { "lat": 54.12361, "lon": -3.23411, "accuracyM": 9, "distanceM": 34, "bearing": 59 },
                "day": "2026-12-08", "createdDay": "2026-12-08", "decidedDay": null, "dataVersion": "2026-11-30.286e0343",
                "agreement": { "version": 1, "atDay": "2026-12-08" },
                "nearby": [ { "id": "artwork-88", "name": "Seal on the slipway", "layer": "artwork", "distM": 64, "bearing": null } ],
                "history": { "accepted": 0, "rejected": 0, "pending": 1, "reports": 1, "accountDays": 0 },
                "others": [ { "name": "Lifeboat bell", "layer": "plaques", "distanceM": 22, "bearing": 0, "state": "pending", "author": "d4e5f6" } ],
                "final": null, "about": null, "exportedIn": null, "removedIn": null } ],
  "next": null, "pending": 1 }
```

`author` is the review handle (section 13), `null` once released, and then `history` is `null` too; `flags` names a web
address, an email address or a phone number found in the note (`url`, `email`, `phone`); `fix` carries the distance (whole
metres) and initial bearing (whole degrees) from the proposed position; `nearby` is the list the phone showed, and its `bearing`
is always `null`: the phone sends no position for those places, only the distance. `others` are proposals of any account, pending
or accepted, within 150 m of where this one stands (its accepted position once accepted), nearest first, with their accepted name,
layer and position when accepted. Tests: SV-PLACE-07.

### 19.5 E43 `POST /v1/review/places/decisions`

Reviewer. One decision a request, body at most 4 KB: `{ "item": "17", "decision": "accept", "name": "Harbour wall plaque",
"layer": "plaques", "lat": 54.12346, "lon": -3.23455, "about": "Brass plaque left of the harbour steps." }`.

| `decision` | From | Effect |
|---|---|---|
| `accept` | `pending` | `accepted`, the final values written: `layer` the given one (any of the 18 layers, closed ones included), else the one sent; none is the item error `bad_layer`. `name` the given one (2 to 120 characters by the record's rule, else `bad_name`), else the sent one. `lat` and `lon` together (else `outside`), rounded to 5 decimals, inside the box (`outside`) and within 5 km of the sent position (`too_far`), else the sent position. `about` 0 to 1,000 characters on one line (`bad_about`); empty is none. |
| `reject` | `pending` | `rejected`; `reason` required (`bad_reason`): `exists`, `unconfirmed`, `no_layer`, `private`, `outside`, `copied`, `rules`. |
| `take_down` | `accepted` | `taken_down`, with a reason as `reject`; the final values stay. Once it was exported, the next export lists it in `removed`. |
| `undo` | `accepted` or `rejected` | An accepted place back to `pending` while it is not exported and still has its sender (its final values go); a rejected one within 24 hours of the decision. Otherwise `cannot_undo`. A take-down cannot be undone. |

Response 200 `{ "item": "17", "state": "accepted", "reason": null, "final": { "layer": …, "name": …, "pos": {…} }, "about": … }`, or
200 `{ "item": "17", "error": "…" }` with an item error and nothing changed: `not_found`, `not_pending` (not in a state the decision
applies to), `bad_decision`, `bad_reason`, `bad_layer`, `bad_name`, `outside`, `too_far`, `bad_about`, `cannot_undo`. A missing
`item` or `decision`, or an `item` that is not a number, is 400. The sender is never told who decided; E40 shows the state, the
reason and the final values. Muting is E24 by the handle: the sender's pending proposals leave the queue and the notice at once,
and their own answers do not change. Tests: SV-PLACE-08, 09.

### 19.6 E44 pages

| Path | Method | Behaviour |
|---|---|---|
| `/review/places` | GET | The tab Waiting (the queue as HTML, 20 a page): per place the name, the layer chosen or not sure, the position with its method and accuracy, where the phone was (distance, direction, accuracy), each with a `geo:` link (decision I-33); the places on the map nearby as the phone showed them, with the data version; other proposals nearby; the note with its text flags; the days seen and sent; the sender's handle and history; the form of E43 with name, layer (the 18, the sent one chosen), latitude, longitude and description filled; Accept; a reason and Not accept; Mute; and the reviewer's rejections of the last 24 hours with Undo. `?tab=accepted`: the accepted places, newest decided first, each saying whether it is on the map or goes on with the next update, with a reason and Take off the map, and Undo while not exported. A place our data has opens in a pop-up of its own page, as do those nearby; the fields are folded until something is to be changed or has to be filled in (decision I-98). |
| `/review/places/decide` | POST | Form (`item`, `decision`, `name`, `layer`, `lat`, `lon`, `about`, `reason`, `back`, `csrf`): E43, then back to the tab with the result. An empty name or position keeps the sent one. CSRF, origin and `Referrer-Policy: same-origin` as the other review forms. |
| `/rules` | GET | Anyone, while photos, places or comments are on: the rules for photos (while photos are on), then the part for places (`page.rules.places_*`, while places are on), then the part for comments (`page.rules.comments_*`, while comments are on; section 20.8). |

Every review page (`/review`, `/review/suggestions`, `/review/photos`, `/review/flags`, `/review/places`) has the tab "New places"
while places are on. The page draws no image. Session, cookie and CSRF as in section 16. Tests: SV-PLACE-07.

### 19.7 Into the map's data

Not an endpoint: `rocks-server places-current` (`design/server.md` 8.3) lists the places that belong on the map
and `scripts/layers/apply-corrections.mjs` writes them into
`scripts/layers/app-places.json`, and `scripts/build-layers.mjs` adds each to its layer under its `ir-` id, credited "Places
added through Interesting Rocks (CC0)." in the layer's attribution (`design/new-places.md` 5). Until the owner's next data
update an accepted place is seen only by its sender (E40). Tests: SV-PLACE-13, 14, DB-PLACE-01 to 04.

## 20. Comments on a place (REQ-22)

The design, the reasons and the app's side are in `design/comments.md` (decisions I-47 to I-52); this section is the wire
contract of what the server has (build steps 2 and 3 of that file). Everything here exists only while `COMMENTS_ENABLED` is
`1`: otherwise E45 to E52 are 404 and E03 does not name `comments`. A comment is in one of the states `pending` (when sent),
`accepted`, `rejected`, `removed` (by its writer), `taken_down` and `expired` (90 days undecided); only an `accepted` one is
ever seen by anyone but its writer and the reviewer. A comment is plain text: the server never makes markup, a link or a
mention of it, and every page shows it as text.

### 20.1 E45 `POST /v1/comments`

Account; limit `comment_user` (a bucket of 10, refilling 1 a minute, per account: 429). JSON body, at most 16 KB. Fixtures:
`core/fixtures/comments/records.json` (every valid record with its canonical form, hash and text flags, every invalid one with its
answer; its `about` holds the order of the checks and every rule), read by both the app's and the server's tests.

```json
{ "v": 1, "id": "01a2554f-7380-7c1d-8e2f-3a4b5c6d7e8f",
  "place": { "id": "goldsworthy-12", "layer": "goldsworthy", "name": "Sheepfold at Rydal", "pos": [54.45123, -2.99871],
                             "checked": false, "known": false, "warnings": [] },
  "day": "2026-12-08", "text": "The fold is in good repair. Park in the lay-by and follow the wall uphill for ten minutes.",
  "credit": "Jo Bloggs", "licence": "CC-BY-SA-4.0", "agreement": { "version": 1, "atMs": 1796727000000 } }
```

| Field | Rule |
|---|---|
| `v`, `id`, `place`, `day` | As a report's and a photo's (section 8.0): `v` the integer 1 (else 422 `bad_value`); `id` a lower-case UUIDv7, its time from 2026 to a day ahead; `place.id` and `place.layer` by D-API-08; `place.name` 1 to 200 characters after NFC and trimming, no control character; `place.pos` `[lat, lon]` rounded to 5 decimals inside the box of the map; `day` a real date from 400 days back to a day ahead. |
| `text` | NFC, then trimmed of spaces, tabs and line ends at both ends; 2 to 500 characters (`bad_length`); at least one letter or digit (`bad_format`); no control, direction-changing or invisible character, the line feed and the joiners U+200C and U+200D allowed (`control_char`); at most 8 line feeds (`too_many_lines`). The rules and the functions of a report's note. A web address, an email address or a phone number (seven or more digits) is not refused: it is flagged for the reviewer. |
| `credit` | As a photo's: 2 to 40 characters after NFC and trimming, letters, digits, spaces and `.-'’` only, never `@` or `://`. |
| `licence` | Exactly `CC-BY-SA-4.0` (else `bad_value`). |
| `agreement` | `version` must be the server's `COMMENT_AGREEMENT`, else 422 `agreement_outdated` (`field: "agreement.version"`, `reason: "bad_value"`); `atMs` any positive integer. |

Every field is required. Checks run in the order of the record and the first failure is the answer; a missing field or a value of
the wrong JSON type is 400 `bad_request` (`reason` `missing` or `wrong_type`), a well-typed value that breaks a rule is 422
`invalid` with `field` and `reason`. Unknown fields at any level are dropped (a `client` block too). The record is stored in its
canonical form (a report's), and its SHA-256 is the idempotency check (D-API-35): the same account, `id` and hash is 200 with the
stored item; the same account and `id` with another hash is 409 `id_conflict`. Ids are the account's own: another account may
use the same id for its own comment. Then the limits, counted in the same transaction as the insert, in this order:

| Limit | Value | Answer |
|---|---|---|
| Per account per day | 10 created in the last 24 hours, removed ones included | 429 `rate_limited`, Retry-After until the oldest is 24 hours old |
| Waiting | 20 `pending` | 409 `comment_limit`, `reason: "pending"` |
| On one place | 5 `pending` or `accepted` with the same `place.id` | 409 `comment_limit`, `reason: "per_place"` |
| In all | 500 `pending` or `accepted` | 409 `comment_limit`, `reason: "total"` |
| Duplicate of one's own | a `pending` or `accepted` comment of the account on the same `place.id` whose text folds to the same (lower case, letters and digits only) | 409 `comment_exists` |

Response 201 (200 for a repeat): `{ "comment": <the E47 item> }`, `state` `pending`. Errors: 400, 401, 403, 409 (`id_conflict`,
`comment_limit`, `comment_exists`), 413, 415, 422 (`invalid`, `agreement_outdated`), 426, 429. A muted writer is answered exactly
the same. Tests: SV-COMMENT-02 to 04 (`server/internal/api/comments_test.go`, `server/internal/comments/`).

### 20.2 E46 `GET /v1/places/{placeId}/comments`

Device (no account needed). The place's accepted comments that are not hidden, of accounts neither muted nor the store
reviewer's, newest `day` first, then the newest sent first, at most 20. A bad place id is 400.

```json
{ "comments": [ { "key": "Jm3x9Qe2kTzA1bC4dE5fGh", "text": "The fold is in good repair. …", "credit": "Jo Bloggs",
                  "licence": "CC-BY-SA-4.0", "day": "2026-12-08", "author": "x7Qm2LkP0aZr" } ],
  "more": false, "day": "2026-12-08" }
```

`author` is exactly E33's for the same account (one function makes both), so a phone's list of hidden people hides their
photos and comments alike, and it is unlinkable to the review handle. `more` is true when the place has more than 20 such
comments; `day` is the server's date. No id, position, email or handle. Computed from the database on each request: a
decision, a removal, a mute or a third report takes effect on the next. Tests: SV-COMMENT-05.

### 20.3 E47 `GET /v1/me/comments?cursor=&limit=`

Account. The caller's own comments in every state, newest first; `limit` 1 to 500, default 100; `next` is `null` on the last
page; a cursor the server did not give is 400.

```json
{ "comments": [ { "id": "01a2554f-7380-7c1d-8e2f-3a4b5c6d7e8f", "key": "Jm3x9Qe2kTzA1bC4dE5fGh", "placeId": "goldsworthy-12",
                  "place": { "name": "Sheepfold at Rydal", "layer": "goldsworthy" }, "day": "2026-12-08",
                  "text": "The fold is in good repair. …", "credit": "Jo Bloggs", "state": "rejected", "reason": "personal",
                  "createdDay": "2026-12-08", "decidedDay": "2026-12-09" } ],
  "next": null }
```

`reason` is the reject reason code (E51) or `null`; `decidedDay` the day of the last decision, expiry or removal, else `null`;
`text` is `""` once removed. A removed comment is listed for 30 days, then its row is deleted. Tests: SV-COMMENT-06.

### 20.4 E48 `DELETE /v1/comments/{id}`

Account. The writer removes a comment, in any state: it becomes `removed`, its text and its credit name are cleared (`text` and
`credit` are `""` from then on; 11 December 2026, finding P9), its open reports are closed, and it leaves E46 at once.
Idempotent: 200 `{ "comment": <item> }` each time while the row is kept. Unknown or another account's id: 404 (the phone treats
it as done). Tests: SV-COMMENT-06.

Deleting the account (E21) deletes every comment of it, accepted ones too, and the reports of comments its devices made
(decision I-51); E21's `removed` is unchanged. Tests: SV-COMMENT-12.

### 20.5 E49 `POST /v1/comments/{key}/flags`

Device (no account needed); limit `flag_device`, the one limiter of E34: 10 reports an hour per device, photos and comments
together. Body at most 4 KB: `{ "reason": "spam", "note": "…" }`. `reason` is one of `offensive`, `private`, `spam`, `misleading`,
`unlawful`, `other` (missing 400, else 422 `bad_value`); `note` is optional, cleaned, at most 300 characters (`bad_length`) and
with no control, direction-changing or invisible character (`control_char`), exactly as E34's. One report per device and
comment: a repeat is 200 and changes nothing. A comment is hidden from everyone until the reviewer decides by E34's rule, the
same for photos and comments: open reports from devices signed in to at least three different accounts, neither muted nor the
store reviewer's, and not already kept. When a comment leaves the accepted state its open reports are closed with the time.
200 `{ "ok": true }` for the key of any accepted comment, hidden or not; any other key (unknown, pending, rejected, removed,
taken down) is 404 with the same body. Tests: SV-COMMENT-07, SV-COMMENT-15, SV-COMMENT-16.

### 20.6 E50 `GET /v1/review/comments?cursor=&limit=` and `GET /v1/review/comment-flags`

Reviewer (section 13). The queue: pending comments of accounts neither muted nor the store reviewer's, oldest first; `limit`
1 to 100, default 50; `next` is the server number of the last item (`null` on the last page); a cursor the server did not give
is 400; `pending` counts the whole queue.

```json
{ "comments": [ { "key": "Jm3x9Qe2kTzA1bC4dE5fGh", "author": "a1b2c3", "credit": "Jo Bloggs",
                  "place": { "id": "goldsworthy-12", "layer": "goldsworthy", "name": "Sheepfold at Rydal", "pos": [54.45123, -2.99871] },
                  "day": "2026-12-08", "createdDay": "2026-12-08", "text": "Call 0161 496 0000 or see www.example.org …",
                  "flags": ["url", "phone"], "hidden": false } ],
  "next": null, "pending": 1 }
```

`author` is the review handle (section 13), never E46's; `place` is as E36's (our own place's when the server has the places database, decision I-80); `flags` names a
web address, an email address or a phone number found in the text (`url`, `email`, `phone`). The reported list,
`GET /v1/review/comment-flags`: accepted comments with open reports, one entry a comment, the longest waiting first, at most 100,
`{ "comments": [ <the item above> + { "devices": 3, "reasons": ["offensive", "private"], "notes": ["…"], "firstDay": "2026-12-08",
"latestDay": "2026-12-09" } ] }`: how many devices reported it, the reasons given (each once, in E49's order), the words typed,
and the days of the first and the latest report; `hidden` is true while E49's rule hides it (three accounts' reports). Tests:
SV-COMMENT-08.

### 20.7 E51 `POST /v1/review/comments/decisions`

Reviewer. One decision a request, body at most 1 KB: `{ "key": "Jm3x9Qe2kTzA1bC4dE5fGh", "decision": "reject", "reason": "personal" }`.
There is no field for a changed text: a comment is accepted as written or not at all (a `text` sent is ignored, as any unknown
field).

| `decision` | From | Effect |
|---|---|---|
| `accept` | `pending` | `accepted`: in E46 on the next request. |
| `reject` | `pending` | `rejected`; `reason` required (`bad_reason`): `personal`, `offensive`, `advert`, `off_topic`, `unsafe`, `copied`, `rules`. The writer sees the reason (E47) and keeps the text. |
| `keep` | `accepted` with open reports | The open reports are answered kept and the comment is shown again. |
| `take_down` | `accepted` | `taken_down`, its open reports answered so; out of E46 at once; the writer keeps the text. |
| `undo` | `accepted` or `rejected` | The latest accept, keep or reject of the comment, within 24 hours: an accept or a reject back to `pending` (the reason goes; an accept's open reports closed), a keep's reports open again (and the comment hidden again while E49's rule holds). Otherwise `cannot_undo`. A take-down cannot be undone. |

Response 200 `{ "key": "…", "state": "rejected", "reason": "personal", "hidden": false }`, or 200 `{ "key": "…", "error": "…" }`
with an item error and nothing changed: `not_found`, `not_pending` (not in a state the decision applies to), `bad_decision`,
`bad_reason`, `cannot_undo`. A missing `key` or `decision` is 400. The writer is never told who decided. Muting is E24 by the
handle: the writer's accepted comments leave E46 and their pending ones the queue and the notice at once; their own answers do
not change; unmute restores. Tests: SV-COMMENT-09, 10.

### 20.8 E52 pages

| Path | Method | Behaviour |
|---|---|---|
| `/review/comments` | GET | The tab Waiting (the queue as HTML, 20 a page): per comment the place's name, layer and id, the checklist (`page.review.comment.check_*`), the text in a block that keeps its line breaks (`white-space: pre-line`, `dir="auto"`, escaped, never a link), the days written and sent with the writer's handle, the credit, the text flags; Accept, and Do not use with a reason (the app's `comment.reason.*` words); Mute; and the reviewer's accepts and rejections of the last 24 hours with Undo. `?tab=reported`: the accepted comments with open reports, each with how many phones, the reasons and the words typed, whether it is hidden, Keep it shown and Take it down, and the keeps of the last 24 hours with Undo. There is no field to change a text. |
| `/review/comments/decide` | POST | Form (`key`, `decision`, `reason`, `back`, `csrf`): E51, then back to the tab with the result (`?done=`). CSRF, origin and `Referrer-Policy: same-origin` as the other review forms. |
| `/rules` | GET | Anyone, while photos, places or comments are on: after the other parts, the part for comments (`page.rules.comments_*`) while comments are on, with `OWNER_CONTACT_EMAIL`. |

Every review page (`/review`, `/review/suggestions`, `/review/photos`, `/review/flags`, `/review/places`, `/review/comments`) has
the tab "Comments" while comments are on. No page draws an image: `default-src 'none'` as the other pages. The review notice
counts new comments and newly reported comments as two kinds of their own (`design/server.md` 8.6). Tests: SV-COMMENT-11, 14.

## 21. A visit shared by its link (REQ-22)

### 21.1 E54 `POST /v1/visits/share`

Account; limit `visitshare_user` (a bucket of 20, refilling 1 a minute, per account: 429). Makes the page of one visit
(`design/server.md` section 18) and gives its address. Exists while `PLACE_PAGES_DB` is set (404 otherwise).

```json
{ "placeId": "goldsworthy-12", "day": "2026-12-28", "report": "01a2554f-7380-7c1d-8e2f-3a4b5c6d7e8f",
  "photo": "01a2554f-7380-7c1d-8e2f-3a4b5c6d7e90", "comment": "01a2554f-7380-7c1d-8e2f-3a4b5c6d7e91" }
```

| Field | Rule |
|---|---|
| `placeId` | A place in the server's places database, by its present id or an old one; anything else is 404, and the app shares the place's own page. |
| `day` | The day of the visit, `YYYY-MM-DD`, not to come (a day and a half is allowed for clocks and time zones); else 400. |
| `report`, `photo`, `comment` | Each optional: the ids the phone gave the visit's report, the photo that leads the page and the comment whose words it shows. A UUIDv7, else 400. They need not have arrived yet: each shows once it has, while it may be shown, and only the account's own are looked for. |

```json
{ "key": "Jm3x9Qe2kTzA1bC4dE5fGh", "url": "https://rocks.example.org/visit/Jm3x9Qe2kTzA1bC4dE5fGh" }
```

200 every time: the same account, place and day keeps its address, and the page shows what was asked for last. No words or
name are taken here, so a page shows nothing that does not also go through the review. The page is gone (404) once the
person's visited mark on the place has been taken off (E10), and comes back with it.

Tests: SV-VISIT-06 to 08.

## Tests

Server tests are Go (`go test -race`) through `httptest` with a fake mailer and a fake clock; "core unit" is Vitest in `core/`; "app unit" is Vitest in `mobile/`;
"data build" is the Node test runner. Each name below is a test (or a small group sharing a prefix) that must exist.

| Level | Tests |
|---|---|
| Server | Every `Test...` named in sections 4 to 16 above. The sign-in rules S-01 to S-41 of `design/server.md`. `TestErrors_OneShape` (every error response decodes into the section 2 shape and its code is in `error-codes.json`). `TestLenientReader_UnknownFieldsIgnored`. `TestUpgradeRequired_426`. `TestRequestId_Header`. `TestBodyCaps_413PerEndpoint`. `TestContentType_415`. |
| Core unit | `validateReport matches valid and invalid fixtures`, `canonicalise matches .canonical.json`, `derivePresence matches presence-cases`, `normaliseEmail matches fixtures`, `parseSignInLink matches deep-links`, `sync merge matches sync-cases`, `status parser accepts every rollup expectation`, `error classifier matches error-codes`. |
| App unit | The auth store plays `signin-flow.json` against a scripted fake; the outbox follows D-API-10 for every row of `error-codes.json`. |
| Browser end to end | Sign in (captured mail), report, withdraw, sync across two browser contexts, delete from the web page, against the real Go server. |
| Data build (Node) | The `apply-corrections` and export round-trip tests listed in `design/server.md` section 8. |

## What this section needs from the others

- **data.md**: the user database must store, for every visited and wishlist row, `at` (milliseconds), the writing device's id (`writer`), `present`, `day` and the place snapshot (name, layer, position), and keep tombstones, so the merge rule of D-API-22 can run on the phone. It must keep the sync cursor per account and clear it on account switch. It owns the outbox table for reports, whose row keeps the report JSON exactly as sent plus its attempt count and last error.
- **data.md**: `GET /data/...` serves whatever is in `DATA_DIR`; the build must write `manifest.json` last and use versioned file names so `immutable` caching is safe. The place's `src` and `wikidata` (when known) are needed by the report writer to fill `place.src` and `place.wikidata`.
- **alerts.md**: a notification button that marks a place visited produces a visited sync row (`at` = tap time). If it also produces a report, the report has `origin: "notification"`, `outcome: "found"`, nothing else but `presence`, and a UUIDv7 made by the native outbox when the tap happens. Default taken: it produces the sync row only, no report.
- **ux.md**: the screens and words for sign-in waiting, errors (one sentence per `error` code), the Log a visit sheet and its mapping to the parts above, the warning before sending a note or a moved pin that accepted text cannot be fully withdrawn, the status card wording, the deletion flow, the suggestion form, and the privacy notice's in-app link.
- **architecture.md**: the app's build configuration holds `PUBLIC_URL` and the API base address; a single HTTP client enforces D-API-10 and sends the `User-Agent` of D-API-07; the Android intent filter and the Capacitor WebView origin `https://localhost` must match the CORS list in `design/server.md`.
- **testing.md**: a harness that starts the real server on a port from 7400 to 7499 with `ROCKS_ENV=test`, a temporary state folder and `MAIL_OUTBOX_DIR`, and reads the mail files; a fake clock endpoint is not offered by the server, so tests that need time to pass use `ROCKS_TEST_CLOCK_FILE` (documented in `design/server.md`).

## Objections to the brief

1. **Brief H says the device "polls while it waits".** Kept. But the brief's "approval signs in the device that asked" is made literal here (D-API-12): the poll does no work. This is a clarification, not an objection.
2. **Brief I says reports roll up "at once"; research says only accounts at least 48 hours old count.** Kept as a rule (`design/server.md` section 7), which means a brand-new account's first reports appear in the public status two days later. The brief's "at once" is therefore "as soon as the account is eligible". Flagged so the owner can set the constant to 0.
3. None blocks a requirement.

## Open issues

| Issue | Default taken |
|---|---|
| Should a notification "Mark visited" also send a report? | No: a visited sync row only (see needs from alerts.md). The API accepts `origin: "notification"` if alerts.md decides otherwise. |
| Clock skew between phones decides sync ties. | Client adds the server-minus-phone difference when it exceeds 5 minutes; a phone with a wrong clock can still lose or win a tie. Accepted. |
| Minimum age and controller identity in the privacy notice. | 13 and over; the owner's name and a contact address come from `OWNER_NAME` and `OWNER_CONTACT_EMAIL`. |
| Whether the web deletion page needs a CAPTCHA. | No; mail-link confirmation and per-address limits only. |
| IPv6 clients all share a /64 limit. | One /64 counts as one client address. |
| Photo evidence on reports. | None in version 1 (requirement reading 7). |

## Not in this version

Photos attached to a report itself (photos go with a visit log through section 18 instead); push notifications; a missing-place report (a new place goes through "Suggest a data source"); anonymous (signed-out) reports; a typed fallback code for sign-in; an admin API outside the allow-list; webhooks; bulk status download as a file; GraphQL; server-side search; importing visits from the website through the API (the app imports locally and then syncs); end-to-end encryption of sync rows.

## As built

Where the Go server (milestone 3, and the fixes after review round 2 on 9 December 2026) answers differently from
the sections above. `design/server.md`, "As built", has the reasons on the server's side.

- **E05 `POST /v1/auth/start`**: besides the limits of section 5, 429 `rate_limited` once sign-in mail has used
  `RATE_MAIL_SIGNIN_SHARE` (80) per cent of the hourly mail ceiling (decisions.md I-19). Retry-After is the time
  until the hour's oldest sign-in mail is an hour old.
- **Limits since 29 December 2026 (decisions.md I-81)**: E05 allows six links an hour for one address by one device and by
  one network, and 20 by everyone, and an old link is withdrawn only by the device that asked for it. E10, E11, E17, the
  routes that share a visit, propose a place, comment or report an item answer 503 `busy` while the server's disk has less
  than `MIN_FREE_MB` free, and E10 also while too many syncs are under way: try again after Retry-After. E11 answers 409
  `too_many_for_place` for an account's 61st report of a place too. E19 answers 503 `busy` while others' are being made.
- **E15 and E16 change once a night (I-81)**: a report, its withdrawal and an account's deletion show in the public status
  from the next nightly publish, with the places in no telling order. Muting shows at once.
- **E09 `POST /v1/me/devices/{id}/signout`**: a device that belongs to no account is 404 `not_found`, the same as an
  unknown id, and its waiting links are left alone (review 2, SA-07). The call stays idempotent for a device this
  account signed in before (an approved link of this account): 200 again, nothing changed.
- **E11 create**: the id is looked up before any limit is counted, so a replay is 200 even when the limits are used
  up (D-API-35). The five-a-day count per place includes withdrawn reports. Free text (note, place name, detail
  text, place src) refuses control, direction-changing, zero-width and line or paragraph separator characters
  (review 2, SD-6) with 400 `invalid`.
- **E14 `DELETE /v1/reports/{id}`**: answers the E13 item shape, not `{report: ...}`, to match the client's type.
- **E15 and E16**: a report counts only once its account is 48 hours old, unless the account's address is on the
  reviewer allow-list (decisions.md I-08 revised); the hourly maturity sweep then gives the place a new status
  number.
- **E17**: both the 5-a-day and the 20-open limits answer 429 `rate_limited` (no code of their own). Retry-After is
  the time until the oldest of the day's suggestions is 24 hours old, or 3600 for the open limit.
- **E19 export**: carries more than the example: the app version of each device, the device that wrote each sync
  row, `withdrawnDay`, and every stored suggestion field.
- **E20** for the store-reviewer account answers `{ "sent": true }` and sends nothing.
- **E26 `/data/`**: at most 2 downloads at once from one client address (the third is 503 `busy`, Retry-After 30,
  while others are served); a download that makes no progress for 30 seconds is cut; `manifest.json` needs no
  download slot (review 2, SD-4), nor do `routing.json` and `ads.json` (SV-DATA-25).
- **Every route**: one client address holds at most a quarter of `MAX_INFLIGHT` requests at once; beyond it, 503
  `busy` with Retry-After 2 for that address only. A request body must arrive within 10 seconds of the request
  being taken on, or the connection is closed (review 2, SD-3).
- **Pages**: the deletion form (`POST /account/delete`) answers before anything is looked up; the lookup, the
  limits and the mail run afterwards in the mail queue's worker (review 2, SD-9). A refused deletion confirmation
  shows `page.delete.failed`. `/` and `/robots.txt` exist; `/review/suggestions` is E25 as a page.
- **Error messages** are English constants on the server; the app words its own text from `error`.
