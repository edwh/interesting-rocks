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

The replaced rule was then reviewed in its turn ("The second round", below): six more findings, and a third
version of the rule. The lesson the lead session takes: a rule about what a phone reports must be tried against
what a phone reports, noise and all, before it is built twice.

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

## The second round (11 December 2026, 03:58 UTC): the corrected rule reviewed by a fresh reviewer

The rule that answered the eight findings above (decision I-63 as first written: driving begins after 20 seconds of
net travel above 11 m/s; it ends when 80 m are walked in steps of 2 m/s or less, or 5 minutes after the last such
travel) was built in both engines that night and read at once by a second reviewer who had seen neither the first
review's work nor the rule's making, on a frozen copy (commit 8182ab8). It measured as well as read: a position
source that follows the engine's own request plan, with models of a phone's noise, 200 runs a case. Six findings,
all confirmed by the lead session; two serious. Nothing had been merged or released.

It also found what the first round had asked for: no person who had not driven was latched in any run (30 hours of
walking a model, with positions that jump, with Wi-Fi positions that hop), where the first rule had been quiet for
99.6% of fixes in the first reviewer's worst model; and the two engines agree line for line.

| Finding | Weight | In one line |
|---|---|---|
| M1 | serious | With ordinary wobble in positions the walk of 80 m rarely completes: the quiet lasts the whole five minutes |
| M2 | serious | Slow streets after a fast road end the quiet in the car after five minutes; a drive all under 25 mph never counts |
| M3 | moderate | A still Android phone beside a place is told after about ten minutes, or not at all |
| M4 | moderate | On an iPhone any glance away from the app empties the driving state: a buzz at the next lights |
| M5 | moderate | The words still promise more than the rule keeps |
| M6 | minor | No trace walks as a phone reports a walk; two tests prove less than their names say |

### M1 (serious) The walk had to be at walking pace in every single step

A walk counted only if each step was at 2 m/s or less both by the speed stated and by the ground covered between
two fixes, with the steps in a row reaching 80 m: 57 steps in a row on an iPhone with the app open, 12 on Android.
One wobble of 0.7 m in ten seconds broke it on an iPhone; one of 3.5 m a minute on Android. Measured: with no noise
alerts were back 58 to 61 seconds after the car stopped; with any noise tried on an iPhone, after 270 seconds in
every run; on Android with the reviewer's standard noise, after a median of 257 seconds. A place 60 m from the car
was never told on the walk past it in 174 of 200 runs on Android and 200 of 200 on an iPhone (none with the latch
off).

**Check.** Confirmed from the code and the reviewer's two-line proof: a fix a second at 1.4 m/s with one position
0.7 m out covers 2.1 m in that second. The trace and the test that pinned "about a minute" walked without any
wobble (M6), which is how it passed.

**Decision.** A walk is judged whole: the quiet ends when the person is 80 m from where the walk could first have
begun, and that place moves only when a fix is plainly not walking (a stated speed above 3 m/s, a smoothed speed
above the gate, or net travel above 3 m/s over at least 20 seconds). Only the two ends are measured, so wobble
between them does not matter. `trips.md` 6.2, third version.

**State:** corrected by the third version: TypeScript 456e614 (measured first, with this reviewer's own files), Kotlin
197181c. Tests: CU-ALERT-259, 260 (the walk judged whole, what moves its start), 282 (80 m in under 20 s is no walk),
283 (the reviewer's wobble cases: released at 58 s on an iPhone with a 0.7 m wobble, 55 s on Android with 3.5 m;
both the five minutes before), 284 (a brisk walker whose stated speed wanders to 2.6 m/s: 45 s), and JV-ENGINE-68,
69, 90 to 92 in Kotlin; trace `driving-walk-wobble` (8996ca0). Measured again with the reviewer's files, second
version against third, and the same on the finished engine (200 runs each):

| After parking, walking at once | Alerts back (s), second version | Third version |
|---|---|---|
| Android, standard noise, 1.4 m/s | median 257, 90% 287, worst 295 | median 61, 90% 67, worst 83 |
| Android, standard noise, 60 m short | never | median 45, 90% 50, worst 64 |
| Android, brisk 1.8 m/s | median 305, 90% never | median 47, 90% 53, worst 65 |
| iPhone, any noise tried | 270 in every run | median 54, 90% 58, worst 63 |
| iPhone, brisk 1.8 m/s | 270 in every run | median 42, 90% 45, worst 51 |

Runs in which a well 60 m and 200 m from the car was never told on the walk past it: Android standard noise 174 and
118, now 0 and 0; medium noise 71 and 11, now 0 and 0; iPhone 200 and 200, now 0 and 0.

### M2 (serious) The quiet ended in the car after five minutes of slow streets; a slow town never counted

Only travel above 11 m/s renewed the five minutes. Measured in the car, buzzes with the latch against without: a
20 mph town with a place beside every other set of lights, 179 against 179 (the latch never set); a 30 mph town, 19
against 180; an A-road for five minutes and then a 20 mph town, 179 against 180; a motorway and then a jam of 25
minutes, 123 against 128.

**Check.** Confirmed from the code. The first case is the design's own choice (D-TRIP-18: only a sustained 25 mph
latches, so that a bicycle does not), but `trips.md` did not say it among the things the rule cannot know, and the
words on the screen promised the opposite.

**Decision.** Once driving, any 20 seconds of net travel above the old gate's 13 mph starts the five minutes again:
it costs nothing while moving, because the gate is quiet then anyway, and it carries the quiet through slow streets
after a faster road. A drive that never passes 25 mph stays what it was before the slice, and is now said plainly
in `trips.md` 6.2 and in the words (M5). A jam of over five minutes below 13 mph still ends the quiet, and is said.

**State:** corrected by the third version (456e614, 197181c). Tests: CU-ALERT-261 (travel over the gate starts the
five minutes again; under it, or with a stated walking pace, it does not), 285 (an A-road and then eight minutes of
8 m/s streets with stops: driving at every stop), JV-ENGINE-70 and 93; trace `driving-slow-town`. Buzzes in the car
(30 drives, Android unless said):

| Drive | Second version | Third version | Latch off |
|---|---|---|---|
| 20 mph town | 179 | 179 | 179 |
| 30 mph town, 11.5 m/s | 19 | 19 | 180 |
| A-road, then a 20 mph town | 179 | 0 | 180 |
| Motorway, then a stop-and-go jam (0 / 2.5 m/s) | 123 | 128 | 128 |
| Motorway, then a crawl at 1.2 to 1.8 m/s | 7 | 30 | 30 |

The crawl and the jam at walking pace are taken for a walk, as 6.2 says it cannot know.

### M3 (moderate) A still Android phone beside a place was told late or not at all

While the latch holds, the engine clears its count of fixes inside a radius, so the request plan never sees the
person as inside; after three minutes without moving 50 m the plan asks for a position only every two minutes and
only after 50 m; and the five minutes were looked at only when a position came. Standing 60 m from a place by the
parked car: told after a median of 600 seconds if a still phone gets positions, never within half an hour if it
gets none. The line on the screen stayed the whole time.

**Check.** Confirmed by reading `plan.ts` and step 10. It is the other face of what the owner asked for: with the
latch off the buzz comes as the car stops, which is the buzz in the car park he does not want. The phone cannot
know the person is on foot until they walk.

**Decision.** Left as a limit and said in `trips.md` 6.2: a person who parks beside a place and stays within 80 m
of where the car slowed is told when they next move, or when the phone next asks for a position by itself. One
small mend: the five minutes are also looked at when the platform calls `onSilence`, so the line on the screen goes
and the next position is judged free. Teaching the request plan about a place held back by the latch is left for a
later version; the owner's first drives will say whether it is wanted.

**State:** partly corrected: the five minutes are looked at in `onSilence` (456e614, 197181c; CU-ALERT-261 and
JV-ENGINE-70 end the hold there exactly), and the Android service tells the page when a silence alarm ends it
(RB-ALARM-06). The rest accepted and said. Measured: standing 60 m from a place by the car, told after a median of
605 s if a still phone gets positions (600 before), never within half an hour if it gets none (as before).

### M4 (moderate) On an iPhone a glance away from the app emptied the driving state

The answer to L6 emptied the state at every start of watching, and on an iPhone watching stops whenever the app
loses the screen: the screen locking, another app, a call. Hidden for the last 10, 60 or 160 seconds of a drive and
shown at a stop of a minute beside a place: a buzz in 50 of 50 drives; open throughout, none.

**Check.** Confirmed from `session.ts` and the controller.

**Decision.** The while-open session empties the driving state only when it had been stopped for five minutes or
more by the wall clock (the page's own clock may stand still while a phone sleeps), or was never started. Opening
the app at a place after a drive, which L6 was about, is still told at once when the drive was longer than that.
Start exploring on Android still empties it: that is a person's own act.

**State:** corrected in 456e614 (`session.ts`). Tests: CU-ALERT-271 (a pause of 60 s keeps the state; five minutes by
the wall clock empty it, even with the page's own clock stood still; 4 minutes 59.999 s do not), AU-ALERT-113 (two
minutes keep it, five empty it, through the real engine; f4b4848). Measured: hidden 10, 60 or 160 s and shown at the
lights, a buzz in 0 of 50 drives each (50 of 50 before).

### M5 (moderate) The words still promised more than the rule keeps

"so traffic lights and car parks stay quiet too" is untrue of a town drive under 25 mph and of lights met five
minutes after the car last moved fast; "Alerts start again once you have walked a little way" was untrue as built
(M1).

**Check.** Confirmed.

**Decision.** The hint: "After a faster drive they also wait until you have walked a little way, so most traffic
lights and car parks stay quiet." The line on the card stays, and is true once M1 is corrected. What's new says
"most" as well.

**State:** corrected in 88a45e0: the hint in ux.md S-16 and the catalogue, both units; CT-ALERT-56 quotes it.

### M6 (minor) Traces and tests that proved less than they said

No shared trace walked with wobble; the row of `driving-park-stand` relied on a position every five seconds from a
phone the same table says gives none while still; the branch for the first step after a start of watching was
reached by no trace and by none of the 60,000 fixes of the random walk; and the "hidden drive" halves of
CU-ALERT-265 and JV-ENGINE-74 stated a walking speed on every fix, so they would have passed under the faulty
window too.

**Check.** Confirmed; the generator's own comment said "never here".

**Decision.** A trace that walks as a phone reports a walk, at a fix every 5 seconds and every second
(`driving-walk-wobble`); a trace for slow streets after a fast road (`driving-slow-town`); `driving-park-stand`'s
row says which phone it models; the hidden-drive tests use fixes with no stated speed.

**State:** corrected in 8996ca0 and 02e31bf: `driving-walk-wobble` (positions up to 3.5 m out from fix to fix, stated
speeds wandering from 0.8 to 2.6 m/s, at 5 s and at 1 s; GEN-DRIVE-07 checks it really wobbles) and
`driving-slow-town`; `driving-park-stand`'s about says it models a phone that keeps giving positions; the hidden-drive
parts of CU-ALERT-265 and JV-ENGINE-74 state no speed. The branch for the first step after the state was emptied is
still reached by the unit tests only (CU-ALERT-265, 271, 273; JV-ENGINE-74, 81), not by a trace or the random walk.

## The third round (11 December 2026, 04:47 UTC): the third version checked by the second reviewer

The same reviewer checked each of its six findings against both engines as rebuilt (commit d2371f7), ran its own
simulations again on the finished TypeScript engine, and then tried to break the third version as it had the
second. Its verdict: "not yet fit to release as Quiet when I am driving, but close." The builder's figures held
seed for seed; the two engines are the same line for line; four of the six findings are corrected (M2, M4, M5, M6)
and two partly (M1, M3, the latter as decided). Four new findings, all confirmed by the lead session; two serious.
The answer is a fourth version of `trips.md` 6.2: four small changes to the third, measured again before they are
built twice.

| Finding | Weight | In one line |
|---|---|---|
| N1 | serious | A car pulling away after a stop of over two minutes, its first position stating no speed, was taken for a walk and could alert |
| N2 | serious for cyclists | One fast descent kept a cyclist quiet for the whole ride, because riding on above 13 mph renewed the hold for ever |
| N3 | moderate | On an iPhone a pause of just under five minutes kept the hold running on a clock that may have stood still |
| N4 | minor | No trace reached N1's pattern; one test's name said more than it showed |
| M1, the rest | moderate | One fix stating a burst of speed still moved the start of the walk; with noisy stated speeds a brisk walker lost the place |

### N1 (serious) A step of which nothing is known ended the quiet in a moving car

On Android a still phone gets no position, so a stop of over two minutes is a gap. The first position on pulling
away came from the network, stated no speed, and lay 90 m on. After a gap that long the engine's smoothed speed is
unknown, so the fix was not "plainly not walking"; it was 80 m from the start of the walk at under 3 m/s net (93 m
in 135 seconds): a walk. Driving ended, the old gate was open as well, and a place inside its radius alerted in a
car moving at 13 m/s. In a town driven at 30 mph with real acceleration, 40 drives: the latch let go in a moving
car 79 to 90 times, 42 of them exactly so, and 8 buzzes came while the car moved. It is review 5's L2 again; the
second version, which asked every step of a walk for a known speed, had been quiet here, and the third dropped
that with the step-by-step test.

**Check.** Confirmed from the code, and it contradicts 6.2's own sentence ("and so does one pulling slowly away").

**Decision.** A step of which nothing can be known (no stated speed after a gap longer than the engine's speed
reset) never ends driving, and leaves the start of the walk where it was (as first decided it moved the start to
itself; the builder measured that a person who sat three minutes in the parked car then lost the place 60 m away
in 29 runs of 200, and the gentler form costs two more buzzes in 800 stops). And each step's own speed counts again: the
stated one, or one worked out over a step of 10 seconds to 2 minutes. What remains is named among the things the
rule cannot know: with positions a minute apart that state no speed, a red light and a slow pull-away can look
like a walk.

**State:** corrected in e705394 and 2e8cac4 (`engine.ts`) and a4caf02 (`AlertEngine.kt`), as measured: the step of
unknown speed only bars the release and leaves the start of the walk where it was (82719c2; moving the start cost a
person who sat three minutes after parking the place 60 m from the car in 29 runs of 200). Tests: CU-ALERT-288 and
JV-ENGINE-96 (E1, and a gap of exactly 120 s), CU-ALERT-289 and JV-ENGINE-97 (the sitter), CU-ALERT-287 and JV-ENGINE-95
(a step's own speed over 10 s, not 9.999 s); the trace `driving-pull-away` (b1c5ac5). Third version against fourth,
40 town drives on Android with real acceleration: the latch let go in the moving car 88, 90 and 79 times against 28,
57 and 59; buzzes in the car 49, 16 and 22 against 21, 13 and 22 (240, 160 and 160 with the latch off); releases after
a gap of over 2 minutes with no stated speed, 42 against 1; E1 an alert against quiet.

### N2 (serious for cyclists) The renewed hold kept a cyclist quiet for the whole ride

The third version's answer to M2 renewed the five minutes with any travel above the gate's 13 mph. A road cyclist
who goes down a hill above 25 mph for 20 seconds and rides on at 15 mph renews it with every window; the climbs,
where the old gate would let alerts through, stayed quiet for the rest of the ride. Twenty rides on an iPhone: none
of 210 places beside the climbs was told, against 121 with the latch off. D-TRIP-18 and 6.4 said "five minutes of
slow riding".

**Check.** Confirmed. It is a real trade with M2: speed cannot tell a brisk cyclist from a car in a slow town.

**Decision.** The hold is renewed only for a quarter of an hour after the phone last travelled above the latch
speed. A car is still quiet through slow streets for that long after a faster road; a cyclist is quiet for twenty
minutes at most after a fast descent. D-TRIP-18, 6.4 and the list of what the rule cannot know say so.

**State:** corrected in e705394 and 2e8cac4 (`engine.ts`) and a4caf02 (`AlertEngine.kt`): `drivingMaxHoldMs` and
`lastLatchMs`. Tests: CU-ALERT-290 and JV-ENGINE-98 (the last start of the hold within 15 minutes, not after),
CU-ALERT-291 and JV-ENGINE-99 (the rider told on the climb 21 minutes after the descent); the second part of
`cycle-descent` (b1c5ac5), proved against the hold with no limit as well. Third version against fourth, 20 rides on
an iPhone after one minute at 12 m/s: places beside the climbs told 0 against 120 of 210 (121 with the latch off).

### N3 (moderate) A short pause kept the hold running on the page's own clock

The answer to M4 kept the driving state across a pause of under five minutes by the wall clock; but the hold is
measured on the page's monotonic clock, which may stand still while the phone sleeps. Park, lock the phone, walk
330 m, open the app at the place 4 minutes 40 seconds later: told 280 seconds after parking if the page's clock
ran, 571 if it stood still.

**Check.** Confirmed from `session.ts`. Whether an iPhone's page clock runs in sleep needs a real phone; the mend
does not depend on the answer.

**Decision.** At a start of watching after a short pause, the part of the pause the page's clock did not count
(the wall clock's pause less the page clock's) is taken off the hold's two times, and the measures start afresh. A
wall clock set back gives a pause of nought, which keeps the state: rare, and it ends by itself with the hold.

**State:** corrected in e705394 (`session.ts`, and the engine's `resumeDriving`). Tests: CU-ALERT-294 (E2 in the
session: told five minutes after the last fast travel by the wall clock, whether the page's clock stood still or
ran), CU-ALERT-293 (`resumeDriving`, never less than nought). E2: 571 and 280 seconds after parking against 294 and
294.

### N4 (minor) No trace reached N1's pattern

Every fix of the two new traces stated a speed; and CU-ALERT-275's name ("the walk can begin only at the first fix
after the gap") was true only because its gap was 60 seconds.

**Decision.** A trace with N1's pattern (`driving-pull-away`); a part of `driving-walk-wobble` with no stated speed
at all; the test renamed for what it shows.

**State:** corrected in b1c5ac5: `driving-pull-away` and the third part of `driving-walk-wobble` (no stated speed, a
fix a second), GEN-DRIVE-08; four traces now have fixes with no stated speed. CU-ALERT-275 renamed in 2e8cac4 and
JV-ENGINE-83 in a4caf02. The random walk reaches a step of unknown speed while driving and two fast steps running in
each of its three walks; its digests were made again in a4caf02.

### M1, what was left: one burst of stated speed moved the start of the walk

With the walk judged whole, wobble in positions no longer mattered (58 and 55 seconds in the reviewer's two cases,
299 and 295 before). But any single fix stating over 3 m/s still moved the start. With stated speeds noisy by
0.3 m/s nobody lost a place; by 0.5 m/s a brisk walker on an iPhone lost it in 14 runs of 200; by 0.7 m/s, in 109.
How noisy real phones are is not known (the emulator's passed a stated 1.3 m/s on as 0.95 to 1.88).

**Decision.** Only two steps running above 3 m/s move the start of the walk; one such fix does not, and cannot
itself be the fix that ends the quiet.

**State:** corrected in e705394 and 2e8cac4 (`engine.ts`) and a4caf02 (`AlertEngine.kt`): `fastSteps`. Tests:
CU-ALERT-260 and JV-ENGINE-69 (two running move the start, one does not), CU-ALERT-286 and JV-ENGINE-94 (a fix itself
fast at the 80 m), CU-ALERT-292 and JV-ENGINE-100 (E3); `driving-queue`'s moves are now 4 and 3.5 m/s (b1c5ac5).
Third version against fourth, places 60 m from the car not told in 200 runs: an iPhone brisk walker with stated
speeds noisy by 0.7 m/s, 109 against 2 (34 against 0 at 1.4 m/s; by 0.5 m/s, 14 against 0); Android by 0.7 m/s, 13
against 0. E3 released after 295 seconds against 50. The price: a car park or queue at walking pace is taken for a
walk more often (an iPhone car park 80 against 100 runs of 100); the hint no longer names car parks (789b79f).

## The fourth round (11 December 2026, 05:30 UTC): the verdict on the fourth version

The same reviewer checked N1 to N4 and what was left of M1 against both engines as rebuilt (commit 25225e9), ran
its simulations again, and looked for what the four changes could have broken. **Its verdict: fit to release as
"Quiet when I am driving".** Every earlier finding is corrected in both engines; step 5b in TypeScript and in
Kotlin matches `trips.md` 6.2 in every branch, line for line; the builder's figures hold seed for seed. On its
measurements walkers lose nothing against the latch switched off (alerts back a median of 45 to 61 seconds after
the car stops, no place untold, none after sitting in the car for 2 to 10 minutes either); in town driving the
latch removes about nine buzzes in ten on Android and all of them on an iPhone; a cyclist is told on the climbs
again (120 of 210 places, 121 with the latch off). Three new findings, all minor:

- **P1** One sentence of 6.2's list of limits was narrower than the behaviour: with positions a minute or more
  apart on Android, one slow fix at a stop can end the quiet when the average since the walk's possible start is
  under 3 m/s, about once in a drive of twenty stops in the models. Decision: the sentence is rewritten to say
  so; no rule change. **State:** corrected in `trips.md` 6.2.
- **P2** On an iPhone, a wall clock set back during a short pause kept the old drive's hold (572 seconds against
  294); and a stop during a start could overwrite the time of the earlier stop. Decision: a negative pause is
  treated as a long one (the driving state is emptied), and the time of a stop is kept only if none is pending.
  **State:** corrected in ffb8385 (`session.ts`; alerts.md names the negative pause). Tests: CU-ALERT-295 (the clock
  set back a minute while hidden: told at once on showing), CU-ALERT-296 (shown and hidden again while the stored
  state loads: the first stop's time is kept, and ten minutes away empties the state).
- **P3** The directory form of `node --test` named in `testing.md` and in the trace generator's header fails on
  the present Node; and the generator's own tests were not part of the gate. Decision: the documents name the
  files, and the gate runs the generator's tests and its check. **State:** corrected in ecbd22d (`make verify-data`
  runs GEN-DRIVE-01 to 09 and `driving.mjs --check`, and fails at GEN-DRIVE-02 when one byte of a generated trace is
  changed; `testing.md` names the files as the Makefile runs them); the generator's header was corrected in b1c5ac5.

What the reviewer would watch on the owner's first drives: whether on Android in town the latch lets go between
lights (P1); what speed real phones state on Wi-Fi and cell positions in a car (a phone that states nought while
moving is never seen as driving); how long the line stays on the screen after parking; and whether a brisk
walker's stated speed really spikes above 3 m/s twice running.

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
