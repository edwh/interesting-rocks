# Auth fixtures

Shared by the TypeScript client (`core/src/auth/`, `core/src/server/`) and the Go server (`server/internal/...`).
Written by hand from `docs/app/api.md` (sections 2, 5 and the fixture table in 8.0.3), never produced by the code
that reads them. A change here changes both suites at once. The reports fixtures are in `../reports/`.

The host written into every link is `rocks.example.org` (the "configured host"); the base URL is
`https://rocks.example.org`.

| File | Shape | Rule it pins |
|---|---|---|
| `email-normalise.json` | `[ { name, in, out } ]`; `out` is the normalised address or `null` when the address is refused (`400 bad_email`) | api.md 5.2. Trim **spaces only** (U+0020; a tab, CR or LF at either end is not trimmed and makes the address invalid). Lower-case ASCII `A-Z` only. Valid when: 3 to 254 characters (counted after trimming; ASCII only, printable, no space); exactly one `@`; local part 1 to 64 characters from `A-Za-z0-9.!#$%&'*+/=?^_{\|}~-` with no leading, trailing or doubled dot; domain of at least two dot-separated labels of 1 to 63 characters from `a-z0-9-`, no label starting or ending with `-`, last label of at least 2 characters and **letters only** (no punycode top-level domains in version 1). Nothing else is changed (no `+tag` or dot stripping). Characters are counted as UTF-16 units and Unicode code points alike because only ASCII is valid. |
| `deep-links.json` | `[ { name, url, token } ]`; `token` is the 43-character token or `null` for a link that must not be accepted | api.md D-API-16 and the fixture table. Accepted only when: scheme `https` (any case); host equal to `rocks.example.org` ignoring case, nothing else (no userinfo, no port even `:443`, no trailing dot); path exactly `/signin` or `/signin/` (one trailing slash; the path is case-sensitive); no fragment (not even an empty `#`); exactly one query parameter named `t` (case-sensitive; `T` is a different parameter), whose value is exactly 43 characters of `A-Za-z0-9_-` (no percent escapes; the value is not decoded); other parameters are ignored. The whole string is judged as given: no trimming, no line breaks. |
| `error-codes.json` | `{ format, actions, backoff, errors: [ { status, error, kind, action, retryable, field, retryAfter, special? } ], byStatusOnly: [ { cases: [ { status, kind, action, retryable } ] } ], transport }` | api.md section 2 and D-API-10. The Go side checks that every code it emits is in `errors` with the right status; the TypeScript classifier maps a response to `kind`, `action` and `retryable`. `field` says the error carries `field` and `reason` (400 and 422); `retryAfter` says it carries `retryAfterS`. A 5xx or 4xx whose body is not the error shape is classified by `byStatusOnly`. |
| `signin-flow.json` | `{ format, publicUrl, startMs, setup, vocabulary, scenarios: [ { name, about, steps } ] }` | api.md 5.1 to 5.5, rules S-09 to S-30 of `design/server.md`. The step vocabulary is written in the file's `vocabulary` key: `request`, `advance`, `mail`, `fault`. `shape` keys may be dotted paths (`account.syncId`). |

## Reading `signin-flow.json`

Start every scenario from a fresh server whose clock is at `startMs` (2026-12-08T10:15:00Z) with devices `A` and `B`
registered and no accounts. Run the steps in order. A step that fails stops the scenario. The scenarios use no
rate limit (the limits of api.md are not under test here); a server under test must have them high enough, or off.

## Changing a fixture

Edit it by hand and say why in the commit message. Do not regenerate a fixture from code. Run both suites.
