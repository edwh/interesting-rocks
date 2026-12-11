# Alert fixtures

Shared by the TypeScript engine (`core/src/alerts/`) and the Kotlin engine (`mobile/plugins/ir-alerts`), so that
the two decide the same way for the same walk. The rules are in `docs/app/design/alerts.md` section 4; the trace
format is section 4.9, with the additions below.

| File | What it is |
|---|---|
| `policy.json` | Every constant of section 4.8. `core/src/alerts/policy.ts` must equal it (a test checks), and the Kotlin `Policy` must too. Changing a number means changing the file and bumping `policyVersion`, which fails every trace until it is reviewed. |
| `index.json` | `{ format, policyVersion, policy, traces: [names] }`. Another language reads this to find the traces: a plain resource folder cannot be listed. A test checks the list is exactly the files in `traces/`. |
| `traces/*.json` | One scenario each. The file name is the trace's `name`. |

## How the traces were written

By hand, from the rules, one trace at a time: the places, the positions of every fix and every expected decision
were worked out from the design and the geometry of section 4.2, not by running an engine and copying what it said.
A distance such as 99 m is a position a stated number of 1e-5 degrees away (1e-5 degree of latitude is 1.1119 m),
chosen to stay at least 0.5 m clear of every threshold (the margin rule; `fixtureMargin.test.ts` checks it). They
have no generator: to change one, edit it and say why.

The thirteen driving traces of policy version 2 (`driving-lights`, `driving-park-walk`, `driving-walk-wobble`,
`driving-park-stand`, `driving-gap`, `driving-gap-fast`, `driving-pull-away`, `driving-queue`, `driving-slow-town`,
`driving-outlier`, `cycle-no-latch`, `cycle-descent`, `vehicles-allowed`; trips.md 6.3, the latch in its fourth version)
are written by `gen/driving.mjs`. A fix states its speed or not (four traces have fixes with none); one trace walks as a
phone reports a walk, its positions to 1e-7 degree. The generator works out the smoothed speed, the window of fast
travel, the walk judged whole (two steps running over 3 m/s move its start; a step that is itself fast, or of unknown
speed after a gap of over two minutes, never ends it), the five minutes and their quarter-hour limit, and which places
are inside their radius from the rules itself (it does not run an engine), writes a note where something changes, works
each trace out again with the speed gate alone, and refuses a trace that does not prove its row of trips.md 6.3 or that
comes within 0.05 m/s of the 6 m/s gate, of 11 m/s net (or, while driving, of 6), of 3 m/s for a walk's net speed or a
step's own speed, within 0.5 s of the quarter of an hour, within 0.5 m of an 80 m walk, of a radius or of twice a radius. To change one, change the scenario in the generator and
run `node core/fixtures/alerts/gen/driving.mjs`; `node --test core/fixtures/alerts/gen/driving.test.mjs` checks the committed
files are what it writes.

Policy version 2 (the driving latch, trips.md 6.2) raised every hand-written trace's `policyVersion` from 1 to 2 with
no other change. Under the latch as first built none of them passed 11 m/s except `speed-gate-bus`. Many of them join
their scenes by moving fast (11 km in 95 to 595 s, or 1.5 km a minute in `plan-levels`) with a walking speed stated on
every fix; under the latch as corrected (decision I-63, trips.md 6.2) a fix that states a walking pace never counts
towards driving, so none of their decisions changes.

## The format, as written in the design, plus

- Every key that may appear is listed in `core/src/alerts/fixtures.testkit.ts` (`validateTrace`). **An unknown key
  anywhere is an error**, in both languages.
- A step has `t` (the elapsed time in ms) and exactly one of `fix`, `action`, `marks`, `settings`, `skewMs`,
  `reload`, `silence`. `"silence": true` says no position has come and calls the engine's `onSilence(t)` (alerts.md
  4.7 rule 6); its `expect` may have only `request` and `silenceDue`. `expect.silenceDue` (on a silence or a fix step)
  is the elapsed time the engine names for its next silence step, or null. It may also have `wall` (an ISO time that replaces the wall time of that one fix), `note` (a sentence for
  the reader; ignored) and `expect`.
- A fix has `lat`, `lon`, `acc`, `speed` and may have `utcOffsetMin`. JSON has no NaN: **a `lat` or `lon` of `null`
  means NaN** (for the invalid-fix trace). `acc: null` is an unknown accuracy; a missing `speed` is `null`.
- An `action` step is `{ "type": "notNow" | "visited", "alert": n }`, `n` counting alerts shown so far from 0. It
  applies to every place told in that alert (also the places past the twelve held in the model). Its `expect` may
  have `ops` (the `op`/`placeId` pairs the engine returns), nothing else.
- `expect.alert` compares only the fields written: `kind`, `placeIds` (exactly, in order; the model holds at most
  twelve), `total`, `title`, `text`, `bigText`, `lines`, `more`, `credit`, `photoSrc` (the photo's `src`, or null).
  `expect.reason`, `expect.request` (`priority`, `intervalMs`, `minDistM`, `maxDelayMs`), `expect.nearestM` (rounded
  half up to a whole number; null for none) and `expect.ops` are compared when written. A fix step with no `expect`
  must give no alert and nothing else is compared.
- `layers` need `idx` from 0 with no gaps (the points file refuses a layer number past the count).
- `state.fired` entries are written as the engine stores them (`placeId`, `firedMs`, `rearmMs`, `left`, `lat5`,
  `lon5`, `radiusM`), with times in epoch milliseconds.
- A `settings` step is a patch over the settings in force, as the top-level `settings` is a patch over
  `core/src/alerts/defaults.ts`. A `marks` step changes the marks by place id; a `reload` step replaces the places
  (new row numbers) while what was told stays told by id.

## Timing rules the traces rely on

- A time limit is inclusive where the design says "at least": two fixes 120 s apart confirm, 121 s do not; an alert
  60 s after the last one is allowed, 59 s is not; a slower request level takes effect after 60 s of wanting it.
- Position jumps, speed and the radius use the distance of section 4.2, so a fixture's distances are the
  equirectangular ones, not great-circle ones.
