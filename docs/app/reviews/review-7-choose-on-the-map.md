# Review 7: "Choose on the map" could not be moved (11 December 2026)

Two released screens ask a person to "move the map so the cross sits on" a place: the corrected position of Log a
visit (ux.md S-12) and the position of Add a place (S-26). On three of the four ways into that pick mode the map
could not be moved. Nobody had reported it. It was inferred from the code by the lead session on the morning of
11 December, after the same fault had been seen on the emulator on an unreleased screen (the trip sheet, branch
trips-fix2, commit acbf304), then proved on the emulator on the released code (0.7.0) and mended the same day.

| Finding | Weight | In one line |
|---|---|---|
| K1 | serious | Log a visit's "Choose on the map", from the card: the map was held `inert`; a swipe moved nothing |
| K2 | serious | The same from Which way?'s Log a visit at the place: the cross was drawn over Which way?, not over the map |
| K3 | serious | Add a place, "Change" on the form: the map was held `inert`; a swipe moved nothing |
| K4 | moderate | In all three, focus was lost to the page when the layer hid, and did not come back to the control after |

## The fault

`useModalFocus` holds the map (`[data-map-root]`: the page's `main` and the map) `inert` for as long as a modal layer
is mounted. The screens that open pick mode hid themselves with `v-show` while it was open, and the card did the same.
Hidden is not unmounted: the layers kept their hold, so a finger, a mouse and the keyboard all reached the app's
frame under the map, and the map stood still. "Use this position" still worked, for wherever the map already was;
for Log a visit that is where the map has the place, which the bar refuses as "the same spot". So a person could
correct a position only with "Use my position", and could change a new place's position only to the phone's own.

- K1. Card, Log a visit, "I found it", "Choose on the map": the visit log (full layer) and the card (a modal sheet on a
  phone) both held the map. On a wide window the card is a side panel and holds nothing, but the visit log did.
- K2. On arrival Which way? offers Log a visit, which opens over it. Which way? did not hide itself for pick mode at
  all: the person saw Which way? with the cross and the pick bar drawn over it, and no map. The visit log under it
  held the map inert as well.
- K3. Add a place: the first pick, from the Menu, the list or Your places, opens before the form exists and always
  worked (EM-PLACE-02 swipes there). "Change" on the form opens pick mode again with the form hidden, holding the map.
- K4. When a focused control is hidden the browser moves focus to the page. Pick mode put it nowhere, so a screen
  reader was left on nothing, and nothing gave focus back when the layer returned.

Since when, from the history and the release records (`play-release.md`, `ios-release.md`):

| Finding | Made by | First release with it | In production |
|---|---|---|---|
| K1 | b2f8d73 and 601db0b (9 Dec), with the map's hold of 0a643de | 0.2.0 (Play open testing and TestFlight, 9 Dec) | 0.3.0: Play 9 Dec, App Store 10 Dec; every version since, 0.7.0 included |
| K2 | 245d25a (9 Dec) | 0.2.0 | as K1 |
| K3 | 003acc0 (10 Dec) | 0.5.0 (both stores, 10 Dec) | 0.5.0 to 0.7.0 |
| K4 | with K1 | 0.2.0 | as K1 |

## How it was found, and why no test caught it

The trips emulator pass (trips-fix2, part 4 of its report) swiped the map in the trip sheet's pick mode and kept two
screenshots the same to the byte. The lead session read the released code and saw the same pattern in Log a visit,
Add a place and the card. EM-PICK-01 then proved it on the released 0.7.0 debug build with real swipes: in K1 and K3
the screenshots before and after the swipe are the same to the byte, `main` and `map` are listed inert, and the point
under the finger is the app frame. K2 was found by the sweep (every layer that can lie under pick mode) and proved in
the browser (BE-PICK-03 failed: Which way? visible over the cross).

No test moved the map in pick mode. The browser tests put the map where they wanted it through the test seam's
`setView` and then pressed "Use this position"; the emulator scenarios used "Use my position", or swiped only in the
first pick of Add a place, which works. The component tests of pick mode moved the map store's centre by hand. Every
test of the feature passed while the one thing the screen asks the person to do could not be done. The trip sheet's
own test of the same thing had been added an hour before, on its branch only.

## The mend

One rule, in one place each, instead of a setting every screen must remember (ux.md section B, "Choose on the map"):

- `core/src/nav/layers.ts` `asideForPick`: every layer under the topmost pick mode steps aside. The layer host hides
  them (still open); no screen hides itself for pick mode any more (the three `v-show="!picking"` are gone).
- `useModalFocus`: a layer open when pick mode opens holds nothing inert and traps no focus until pick mode closes; it
  notes the control that had focus, and gives focus back to it when it shows again (unless a question raised as pick
  mode closed has taken it). A layer opened above pick mode stays modal.
- `PickPositionBar`: focus goes to the bar's words, which say what to do; the map is before them in the order and its
  arrow keys move it.

Weighed against the trips branch's `stepAside` setting of BottomSheet (acbf304): that works for the sheet that sets it
and for nothing else, and the released fault was exactly a screen that did not know it had to. The rule here covers
the trip sheet as well. Merging acbf304 needs nothing more: its BottomSheet setting and TripSheet's `v-show` become
redundant (both say the same as the rule while pick mode is open) and can stay or go; CT-TRIP-02's test passes with
either. Taking them out after the merge is tidier: the trip sheet would then rely on the rule like every other layer.

## Tests added

All failed on the code before the mend (the useModalFocus parts switched off in place, then put back) and pass after:

- CU-NAV-20: which layers step aside for pick mode, Which way? and the card included; none above it.
- CT-MODAL-01: a full layer and a sheet under pick mode let go of the map and trap no focus, and hold it again; focus
  comes back to the control; a layer opened above pick mode holds the map.
- CT-LOGL-12, CT-PLACE-03 (Change): the map is not inert while pick mode is open from each form.
- CT-PICK-04: focus on the bar's words when pick mode opens.
- BE-PICK-01 to 03 (`mobile/e2e/pick-map.e2e.ts`): from the card's Log a visit (phone and wide window), from Add a
  place's first pick and its Change, and from Which way?'s Log a visit: a real mouse drag and the map's arrow keys
  move the map's centre; focus back on "Choose on the map" or "Change". Before: "the map moved under a drag", 0 m
  (BE-PICK-01, 02); Which way? visible (BE-PICK-03).
- EM-PICK-01 (`scripts/app/emulator/em-pick.mjs`): the same three ways in on the emulator with real swipes. On 0.7.0:
  K1 and K3 failed, the first pick of Add a place passed. On the mended build: all pass.

## The lesson

A test of a screen that asks a person to do something to the map must do that thing the way a person does: a drag, a
key, a touch. Putting the map in place through the seam and pressing the button proves the button, not the screen.
testing.md 9.1 now asks it of every test (question 9). And a rule that every screen must remember (hide yourself, let
go of the map) belongs in one place that every screen passes through.
