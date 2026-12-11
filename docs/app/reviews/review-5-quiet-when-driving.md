# Review 5: "Quiet when I am driving", before its release (11 December 2026)

The first slice of journeys (REQ-21; `design/trips.md` section 6) keeps alerts quiet after a drive until the person
is on foot again. Its rule, the driving latch, was built in both alert engines on 11 December 2026 and reviewed the
same night, before anything of it was merged or released (REQ-16).

One reviewer, with a frozen copy of the branch (commit 375c5c2), not allowed to change it. It had to trace every
finding through the code and to run a scenario where one could show it: eight scenarios of its own against the
TypeScript engine, the Kotlin engine read line by line beside it. The lead session then checked every finding
against the code and the reviewer's runs before anything was changed (the "Check" line of each).

Eight findings, all confirmed; two serious. Nobody was affected: nothing of the slice had left its branch. The
answer to six of them is one decision (I-63): the rule itself is replaced. `trips.md` 6.2 has the new rule and says
what it cannot know.

| Finding | Weight | In one line |
|---|---|---|
| L1 | serious | Standing still counted as walking pace: a car stopped over two minutes buzzed |
| L2 | serious | A gap of over two minutes ending slow, or with no speed, ended the quiet at once, even in a moving car |
| L3 | moderate | One bad position latched a walker who had not driven; three seconds above 25 mph latched a cyclist for the ride |
| L4 | moderate | Time sat still in the parked car did not count: up to four minutes of quiet, not two |
| L5 | moderate | On Android the line on the screen changed only with a fix: wrong after the switch, missing after Stop and Start |
| L6 | moderate | The while-open mode times a fix by its arrival; one stale fix after a drive cost two minutes of quiet |
| L7 | minor | The shared tests did not hold the two engines together on gaps or on speeds worked out from positions |
| L8 | minor | The words promised more than the rule kept ("so traffic lights stay quiet too") |

State of each finding: at the end of its entry.

## The findings

### L1 (serious) Standing still for two minutes counted as "two minutes at walking pace"

A car drives at 13 m/s and stops at roadworks lights, a level crossing or in a queue, 60 m from a place. The first
rule's hold counted any smoothed speed of 2.5 m/s or less, nought included. About 130 seconds after stopping the
latch let go and the next trusted fix inside the radius alerted, in the stopped car; or one of the first fixes as
the car pulled away did. The reviewer's run: stood 90 s, quiet; stood 125 s, an alert on pulling away; stood 180 s,
an alert while standing. The hint on the screen said "so traffic lights stay quiet too".

**Check.** Confirmed from the code (`engine.ts` step 5b as first built, the same lines in `AlertEngine.kt`) and the
run. It is what the design said, so the design was at fault, not the build.

**Decision.** Standing still is no longer evidence of being on foot. The quiet ends when 80 m have been walked, or
5 minutes after the last fast travel (I-63). A stop of over five minutes still ends it; `trips.md` 6.2 says so.

**State:** corrected by the rule of `trips.md` 6.2 in dfb94a1 (TypeScript) and eb99588 (Kotlin), as corrected the
same night in fcb29a1 (both). CU-ALERT-268 failed
before (stood 125 s: an alert on pulling away; 180 s: an alert while standing; no fix while stopped: an alert at the
first fix on pulling away), and passes; JV-ENGINE-77 is the same in Kotlin. The trace `driving-lights` (9f08311) has a
three-minute stop with a fix every 5 s, and one with none.

### L2 (serious) A long gap ending slow, or with no stated speed, ended the quiet at once

Two cases. A still Android phone gets no fixes (every level of the request plan sets a least distance), so a car
stopped for over two minutes produced a gap; the first fix on pulling away, slow or with no speed, cleared the
latch, and with the smoothed speed reset the old gate was open too: an alert. And a car at 25 m/s with no accepted
fix for 130 seconds (a tunnel, a spell of coarse fixes) whose next fix stated no speed was treated as at walking
pace, although it had covered 2.9 km in the gap.

**Check.** Confirmed from the code and the runs (R2, R2b). The second case is a hole the old gate has always had;
the first rule did not close it.

**Decision.** There is no gap rule any more. The net speed from the last anchor is always worked out, however long
the gap, so a fix 9 km on after six minutes is seen as fast travel and holds the quiet; and five minutes must pass
since the last fast travel before the quiet ends without a walk (I-63).

**State:** corrected by the rule of `trips.md` 6.2 in dfb94a1 and eb99588, and fcb29a1. CU-ALERT-269 failed before (an alert at
the fix with no stated speed after six minutes, and after 130 s, without an accepted fix at 25 m/s), and passes;
JV-ENGINE-78 in Kotlin. Traces `driving-lights` (second part) and `driving-gap-fast` (9f08311).

### L3 (moderate) One bad position latched a walker; a few seconds of speed latched a cyclist

A person walks at 1.4 m/s with a fix every 20 seconds and no stated speed. One fix lands 400 to 500 m off and the
next is back. The jump gate refuses only more than 55 m/s within 20 seconds, so the speed worked out from the
outlier (20 to 25 m/s) set the latch, and the walker went through a place's radius untold; without the latch the
same outlier cost one or two fixes. On an iPhone with the app open, one fix with no speed landing 21 to 55 m from
the last did the same. And a cyclist: three fixes at 12 m/s a second apart, or one at 18 m/s, set the latch; nothing
buzzed until a two-minute stop, against D-TRIP-18 ("only a sustained 25 mph latches").

**Check.** Confirmed by the arithmetic of the smoothing (half the newest speed, half the old) and the runs (R1,
R1b, R6). The lead session weighs it as serious: alerts on foot are the app's main purpose.

**Decision.** Driving begins only after 20 seconds of net travel above 11 m/s between positions, confirmed by a
speed the phone itself states or by a second look 20 seconds later that sees the travel still going on: fast from
the same starting position, and fast since the first sighting too. A position that lands far off and comes back
shows no net travel from the start; ground covered while the phone had no position, by a person who is walking
when it has one again, shows none since the first sighting (I-63; the second condition was added the same night,
when the fixer showed that without it a drive with the app hidden latched the person at the place, and twelve of
the older traces changed).

**State:** corrected by the rule of `trips.md` 6.2 in dfb94a1 and eb99588, and as corrected (the second look sees
the travel going on) in fcb29a1 and (a stated walking pace never counts towards driving) in 0006dfc, with
CU-ALERT-272 and JV-ENGINE-80. CU-ALERT-266 failed before (with one
position 500 m off the walker was never told; the decisions differed from the speed gate alone's) and CU-ALERT-267
failed before (three seconds at 12 m/s: no alert); both pass, and so do JV-ENGINE-75 and 76. Traces `driving-outlier`,
`cycle-no-latch`, `cycle-descent` (9f08311).

### L4 (moderate) Sitting in the parked car did not count towards the two minutes

On Android nothing arrives while the phone is still, so the hold began only at the first fix after the person got
out. Sat 0 s: quiet ended 125 s after parking; sat 110 s: 230 s; sat 119 s: 239 s; sat 121 s: 121 s. After 239
seconds the person has walked about 170 m. And with ordinary noise in speeds worked out from positions, the hold
kept starting again: in the reviewer's runs the median wait was 220 to 600 seconds, and with a fix every 5 seconds
and no stated speed it never ended within the hour.

**Check.** Confirmed from the code and the runs (R3, R4). The runs of R4 are a model, not recorded walks; their
direction is what counts.

**Decision.** The quiet ends by distance walked, not by time at a speed: 80 m from where the walking began, however
long the person sat first; a step whose speed is unknown or above 2 m/s starts the 80 m again, and five minutes
after the last fast travel end the quiet whatever the noise (I-63).

**State:** corrected by the rule of `trips.md` 6.2 in dfb94a1 and eb99588, and fcb29a1. CU-ALERT-270 failed before (the quiet
ended 183 m from where the car slowed, after 120 s of walking), and passes: 85 m and 50 s, sat 0 s or 110 s;
JV-ENGINE-79 in Kotlin. Trace `driving-park-walk` (second part, 9f08311).

### L5 (moderate) On Android the line was brought up to date only by a fix

The line "Quiet while you seem to be driving." stayed as it was after the switch was changed, until the next fix
(minutes, with a still phone); and after Stop and Start while latched, the engine stayed quiet with the line
missing. In the while-open mode the change of settings was published before the engine was reloaded, not after.

**Check.** Confirmed by reading `PluginHandlers.kt`, `ExploreController.kt` and `controller.ts`. No test changed
the switch while the line showed.

**Decision.** The value is worked out again and told to the page after the settings change and when watching
starts; and a start of watching empties the driving state, so the line and the engine cannot disagree.

**State:** corrected in a902bb6 (Android: Start exploring empties the driving state and works the line out again;
`configure` tells the page at once) and 9cbf666 (the while-open mode: published after the reload; each start of
watching empties the driving state). AU-ALERT-112 failed before (the line stayed on after the switch until a fix) and
CU-ALERT-271 failed before (the line stayed on after a new start); both pass. RB-PLG-47 (the switch, both ways, no fix)
and RB-PLG-48 (Stop and Start while latched) pass; they were written with the fix and not run before it. BE-ALERT-44
(af832ff) turns the switch off and on while the line shows.

### L6 (moderate) The while-open mode times a fix by its arrival, not by when it was taken

On an iPhone the app is open during the drive, the phone is locked at the car park, and the app is opened again at
the place ten minutes on. If the system first hands over its last position from the drive, the engine takes it as
new; and if the page's clock did not run while the phone slept, the ten minutes look like seconds. Under the first
rule either cost two minutes of quiet at the place with the app open.

**Check.** Confirmed by reading `whileOpen.ts` and `session.ts`: the position's own time is not passed on. What an
iPhone really hands over, and whether the page's clock runs in sleep, need a real phone.

**Decision.** The driving state starts empty each time the while-open session starts to watch, since nothing was
seen while the app was hidden: a person who opens the app after a drive is told at once. A stale first fix then
costs the old gate a fix or two, as before. Timing fixes by their own time is older than this slice and is left;
it is listed with the things only a real iPhone can show.

**State:** corrected in 9cbf666: the driving state starts empty each time the while-open session starts to watch
(CU-ALERT-271, which failed before; AU-ALERT-113). Timing a fix by its own time is left, as decided.

### L7 (minor) The shared tests did not hold the two engines together everywhere

The random walk's steps were 1 to 120 seconds, so no gap of over two minutes was ever in its digest; the trace
generator stated a speed on every fix, so no shared trace set or released the latch by a speed worked out from
positions.

**Check.** Confirmed by reading the generator and `walkDigest.ts`.

**Decision.** The random walk gains gaps of 2 to 12 minutes and fixes with no stated speed; two of the new traces
have no stated speed where it matters.

**State:** corrected in 89e9276: the random walk has gaps of 2 to 12 minutes (and about 30% of its fixes state no
speed); CU-ALERT-250 checks the latch begins, and ends by a walk and by the five minutes, in each walk; the digests
were made again from the TypeScript engine and the Kotlin engine matches them on all 60,000 fixes (JV-WALK-02). Two
traces have fixes with no stated speed (9f08311; GEN-DRIVE-06).

### L8 (minor) Words that said more than the engine did

"so traffic lights stay quiet too" was untrue for stops of over two minutes; "sustained 25 mph" and "waits the same
two minutes" were untrue as built.

**Check.** Confirmed.

**Decision.** With the new rule the hint reads "After a drive they stay quiet until you have walked a little way,
so traffic lights and car parks stay quiet too.", the line "Alerts start again once you have walked a little way.",
and `trips.md` 6.2 lists what the rule cannot know.

**State:** corrected in e420170: the three texts of `trips.md` 7 through ux.md S-16 and the catalogue; CT-ALERT-56
checks the hint says a walk ends the quiet and names no time, CT-ALERT-57 quotes the line.

## Tried and found sound

- The switch shows the stored `includeVehicles` inverted and writes it inverted; its key, default and meaning are
  unchanged in `defaults.ts`, `Types.kt` and `Config.kt`: nobody's choice changes at the update, after a restore, or
  between the page and the Android service.
- Step 5b and `quietForSpeed` were the same in both engines, at every edge, and the unit tests pinned those edges in
  both languages.
- Coarse, stale, invalid and refused fixes left the latch and the line alone.
- With fast travel allowed the latch never made the engine quiet; turning the switch on in the middle of a drive was
  quiet at once.
- The Android service writes the value on one thread and reads it without touching the engine.
- The generator's own test fails if the committed traces differ from what it writes.
- Plain noise in positions at the spacing of an Android phone away from places never latched a walker who had not
  driven.

## Not looked at

- The Kotlin tests, the app's tests, the emulator walk and the browser test could only be read, not run.
- How often real phones give fixes with no speed, or positions that hop, needs the positions of a real drive and
  walk recorded.
- On an iPhone: what the system hands over first after the phone is unlocked, and whether the page's clock runs
  while the phone sleeps.
