# Report, presence and sync fixtures

Shared by the TypeScript tests (`core/src/reports/`, `core/src/sync/`) and the Go server tests
(`server/internal/report/`, `server/internal/sync/` or wherever the server keeps them). Written by hand from
`docs/app/api.md` sections 7 and 8, never produced by the code that reads them. A change here changes both suites at
once: edit by hand, say why in the commit, run both. The sign-in and error fixtures are in `../auth/`.

## The clock the fixtures assume

Every fixture that depends on "now" is judged at **2026-12-08T12:00:00Z = 1796731200000 ms**. The server's UTC date is
therefore `2026-12-08`. A test passes this instant to the validator; nothing reads a system clock.

## Rules fixed here where `api.md` leaves a gap

These are decisions, taken so that two independent implementations agree. They are written into the fixtures.

| Topic | Decision |
|---|---|
| Order of checks | The first failure in this order is the answer: `v`, `id`, `place` (id, layer, name, pos, src, wikidata, dataVersion), `day`, `outcome`, `origin`, `presence`, `fix`, `condition`, `needs`, `gone`, `access`, `position`, `details`, `note`, `client`. A part that the outcome does not allow is refused when its turn comes (`part_not_allowed`, before its own contents are looked at). Each invalid fixture breaks exactly one rule, so the order matters only for a report with two faults. |
| Status for missing and wrong-type fields | A required field that is absent, or a field of the wrong JSON type (including a number that must be an integer but is not, a `pos` that is not two numbers, a report that is not an object), is `400 bad_request` with `field` and reason `missing` or `wrong_type`. A well-typed value that breaks a rule is `422 invalid`. |
| `field` | A dotted path to the offending value: `place.pos`, `position.accuracyM`, `details.2.field`, `needs.1`. For the report itself (not an object) it is the empty string. |
| `reason` | One of: `missing`, `wrong_type` (400); `bad_value` (not one of the listed values), `bad_format`, `bad_length`, `out_of_range`, `in_future`, `too_old`, `duplicate`, `too_many`, `too_many_lines`, `control_char`, `part_not_allowed`, `accuracy_required`, `accuracy_not_allowed`, `move_too_small`, `move_too_far`, `presence_inconsistent`, `report_version_unsupported` (422). |
| Required fields | `v`, `id`, `place.id`, `place.layer`, `place.name`, `place.pos`, `day`, `outcome`, `client.app`, `client.platform`. Optional: `origin`, `place.src`, `place.wikidata`, `place.dataVersion` and every other part. A whole `client` object that is absent is `missing` on `client`. |
| Trimming | Strings are trimmed of leading and trailing U+0020, U+0009, U+000A and U+000D and nothing else, **before** the length and control-character checks. |
| Unicode | Strings are put in NFC first (before trimming). Lengths are counted in Unicode code points, not UTF-16 units. `place.name`, `details[].text`: no control characters (U+0000 to U+001F, U+007F to U+009F) at all, line feed included. `note`: line feed only, at most 8 of them. |
| `place.src` | At most 200 code points. |
| `presence` shape | `band` is required and one of `at`, `near`, `away`, `unknown`. `at` and `near` need both `distanceM` (integer, 0 to 250 for `at`, 0 to 500 for `near`) and `accuracyM` (integer; at most 50 for `at`, at most 100 for `near`; at least 5 for both); `away` and `unknown` carry neither. Any breach is `presence_inconsistent` on `presence`. A bad `band` value is `bad_value` on `presence.band`. |
| Notification reports | `origin: "notification"` needs `outcome: "found"` (else `bad_value` on `outcome`) and allows no part but `presence` (else `part_not_allowed` on that part, `fix` included). |
| `fix` (decision I-31, api.md 8.0.4) | Allowed with `found` and `not_found` only (else `part_not_allowed` on `fix`). Must be an object (`null` and arrays are `wrong_type` on `fix`). Checked in this order: `fix.lat` present and a number, `fix.lon` the same, `fix.accuracyM` present and an integer (absent `missing`, otherwise `wrong_type`, all 400); then `lat` rounded to 5 decimals must be -90 to 90, `lon` rounded must be -180 to 180, `accuracyM` must be 0 to 100 (else `out_of_range` on that field, 422). Rounding comes before the range check, so -180.000004 is -180 and valid. More than 5 decimals is not an error. Unknown keys inside `fix` are dropped. No check against `presence` or `place.pos`. |
| `needs` | 1 to 7 values, distinct. An empty list is `bad_length`. A repeated or unknown value is reported at its index (`needs.1`). |
| `position` distance | The great-circle distance (haversine, Earth radius 6371008.8 m) between `place.pos` and `position` **after both are rounded to 5 decimals**. Under 5 m is `move_too_small`; over 50,000 m is `move_too_far`. All fixtures stay at least 0.5 m clear of both limits. |
| Rounding | Positions are rounded to 5 decimals, half away from zero; negative zero becomes 0. No fixture sits on a tie. |
| Defaults | Nothing is filled in: an absent `origin` stays absent in the canonical form. |

## `valid/`

`valid/<name>.json` is one report. `valid/<name>.canonical.json` is `{ "canonical": "<string>", "sha256": "<hex>" }`:
`canonical` is the exact text the server stores (and `sha256` is the SHA-256 of its UTF-8 bytes, the content hash used for
the idempotency check). The canonical form is: known fields only (unknown fields at any level are dropped), keys sorted
by code point at every level, no spaces, strings in NFC and trimmed, numbers at 5 decimals written in the shortest form
that reads back the same (51.5073, not 51.50730), `needs` sorted, arrays such as `details` kept in the order given,
`gone` as `true` and nothing else, characters written as UTF-8 (no `\u` escapes, no `&`, `<` or `>` escaping; the only
control character that can appear, line feed, is written `\n`; U+2028 and U+2029 are written as themselves, which Go's
`encoding/json` does not do by default, so the Go canonicaliser must turn that escaping off).

Every valid file is judged valid at the clock above, and its canonical form must match. `unicode-nfc.json` carries the
traps: unknown fields, padding spaces, decomposed accents, unsorted `needs`, extra decimals. `note-500-code-points.json`
is 500 code points but 592 UTF-16 units. `day-oldest.json` and `id-time-limit.json` sit exactly on the limits.

The `fix` part (decision I-31): `fix-found.json` is a find with a fix and presence `at`; `fix-not-found.json` is a failed search
with a fix whose keys are out of order, whose `lat` and `lon` have 9 decimals (rounded to 5, no tie) and which carries an unknown
`altitudeM` (dropped), at the accuracy ceiling of 100; `fix-edges.json` sits on the limits (`lat` 90, `lon` -180.000004 which rounds
to -180, `accuracyM` 0) and has no presence. A find without a fix stays valid: `found-condition-needs.json`, `position-gps.json`
and every other find without one. Their canonical texts and hashes were worked out by a separate script (Python, using
`decimal` for the rounding, not part of the repository), which reproduces the existing canonical files before it was trusted
with the new ones.

## `invalid/`

`invalid/<case>.json` is `{ "report": <anything>, "expect": { "status", "error", "field", "reason" } }`. The validator
must refuse `report` with exactly that status, error code, field and reason. The names the api table lists are all here;
a few extra cases are added where a rule has more than one edge.

## `presence-cases.json`

`[ { name, nowMs, dayIsToday, permission, fix, place, expect } ]`. `fix` is `{ lat, lon, accuracyM, atMs, mock? }` or
`null`; a `lat`/`lon`/`accuracyM` of `null` is a fix that cannot be used. `permission` is the position permission
(`granted`, `approximate`, `denied`, `prompt`); only `granted` counts. `place` is `{ lat, lon, approximate }`.
`expect` is `{ band, distanceM?, accuracyM? }`, the exact object `derivePresence` returns: `distanceM` is the distance
rounded up to the next multiple of 25, `accuracyM` the fix accuracy rounded up to the next multiple of 5 (never under 5),
both only for `at` and `near`. A fix is fresh when `nowMs - atMs <= 120000` (one in the future is fresh). Distances are
haversine on the unrounded coordinates, Earth radius 6371008.8 m. The expectations were checked by a separate
implementation (a small Python script, not part of the repository) and every distance is at least 0.5 m clear of a
limit or a rounding step.

## `sync-cases.json`

`[ { name, stored, incoming, expect, winner? } ]`. `stored` is a sync row (`kind`, `placeId`, `present`, `at`, `device`,
and for a present row `day`, `name`, `layer`, `pos`) or `null`. `incoming` is the pushed row **with `device` set to the
calling device's id** (on the wire the client never sends it; the server stamps it). `expect` is `accepted` (the incoming
row replaces the stored one), `noop` (same `at` and `device`: nothing changes, and the push still reports it accepted) or
`lost` (the stored row stays; `winner` is `{ at, device, present }` of the stored row, as the server reports it in
`lost`). Rule (D-API-22): the larger `at` wins; on equal `at` the larger `device`, compared as bytes (code unit by code
unit, not by locale), wins. This rule is for one row per `(kind, placeId)`.

## `sync-scenarios.json`

Several devices, one account, a sequence of `POST /v1/sync` calls. Top level: `serverNowMs`, `devices` (`A`, `B` and
their ids; `A` is the larger id), and `scenarios`. A step is `{ device, items, limit?, cursor?, expect }`:

- `items` are the rows pushed (no `device`, the server stamps it), as on the wire.
- The request carries the cursor from that device's previous response, unless `cursor` is `"none"` (start again).
- `limit` is the request's `limit` (default 300).
- `expect.accepted` is the response's `accepted`; `lost` and `rejected` are compared as written; `more` is `more`.
- `expect.returned` is the response's `items` in order, compared on `kind`, `placeId`, `present`, `at`, `device` only. A
  response holds every change after the cursor, the caller's own accepted rows included; a no-op push adds no change.
- `final` lists the account's rows after the last step, sorted by `kind` then `placeId`, on the same five fields.

## Changing a fixture

By hand, with the reason in the commit message, and both suites run afterwards.
