# Shared interface pieces (components/ui)

Owner: the app-shell task. Everything here is framework glue that more than one screen uses. Names are in
PascalCase and also work as auto-imported tags (`<BottomSheet>`), because `nuxt.config.ts` sets
`pathPrefix: false` for components. Words come from `t()` (`@rocks/core/text`); colours, sizes and type come from the
tokens in `assets/tokens.css` (no literal colour in any `<style>`).

Services are reached with `useServices()` (`~/composables/useServices`). Layers are opened and closed through the ui
store (`~/stores/ui`).

## Opening a layer

```ts
import { LAYER } from '~/lib/layers'
const ui = useUiStore()
ui.openLayer(LAYER.CARD, { key: placeId, props: { placeId } })   // pushes onto the stack
ui.closeLayer(LAYER.CARD, placeId)                                 // a close button of your own
ui.confirm({ title, body, confirmLabel, cancelLabel, thirdLabel?, destructive? })  // Promise<'confirm'|'cancel'|'third'>
ui.toast('Text', { label: 'Undo', run: () => {...} })              // a snackbar; the action is optional
```

Rules of the stack (core `LayerStack`): opening the same kind and key moves it to the top without a copy; at most
four deep; **opening a sheet replaces any other sheet** (only one sheet at a time, ux.md D-UX-11); Back closes the
top layer, a route change closes them all.

`LayerHost` draws the stack. It loads each kind from a file by name, anywhere under `components/`:

| `LAYER.*` | File name |
|---|---|
| `WELCOME` | `WelcomeSheet.vue` |
| `MENU` | `MenuSheet.vue` |
| `FILTERS` | `FiltersSheet.vue` |
| `LIST` | `ListSheet.vue` |
| `CARD` | `PlaceCardSheet.vue` |
| `CHOOSER` | `WhichPlaceSheet.vue` |
| `VIEWER` | `PhotoViewer.vue` |
| `WAY` | `WhichWay.vue` |
| `LOG` | `LogVisitLayer.vue` |
| `PICK` | `PickPositionBar.vue` |
| `DIALOG` | drawn by the host itself from `ui.confirm` |

A layer component receives the `props` given to `openLayer` as props, plus `layerKey` (the key), and **emits `close`**
when it wants to go (the host removes it from the stack). A layer file that does not exist yet draws nothing.

A guarded layer (an unsent draft) opens with `{ guard: () => 'confirm', guardSpec: discardGuard(answer => ...) }`. On
Back the host asks "Keep this report for later?"; the answer reaches `answer` as `'confirm'` (keep), `'third'`
(throw away) or `'cancel'` (carry on, the layer stays).

The map's root element must carry the attribute `data-map-root`: a modal layer sets `inert` on it while open.

## Components

| Component | Props | Slots | Events |
|---|---|---|---|
| `BottomSheet` | `title: string` (required), `snap?: 'peek' \| 'half' \| 'full'` (default `half`), `testid?: string` (default `sheet`, gives `data-testid="layer-<testid>"`) | default (scrolls), `footer` (fixed under the content; its height becomes `--bottom-clear` so the snackbar sits above it) | `close` (close button, tap on the dimmed map, swipe down on the handle, all the same), `snap(state)` (swipe up asks for `full`; swipe down from `full` asks for `half`) |
| `FullLayer` | `title: string` (required), `testid?: string` (default `full`, gives `data-testid="layer-<testid>"`), `dark?: boolean` (the photo viewer) | default (scrolls), `actions` (right of the title), `footer` | `close` (the back arrow) |
| `ConfirmDialog` | `title`, `confirmLabel`, `cancelLabel` (required), `body?`, `thirdLabel?`, `destructive?: boolean` | none | `confirm`, `cancel` (Escape and a tap outside too), `third` |
| `LayerHost` | none | none | none. Mount once, in `layouts/default.vue`. |
| `AppToasts` | none | none | none. Mount once. Reads `ui.toasts`; 5 s, 12 s with an action; swipe dismisses. |
| `Icon` | `name: string` (a layer glyph from `@rocks/core/icons` or an interface icon, see `uiIcons.ts`), `size?: number` (24) | none | none. Decorative (`aria-hidden`). |
| `Spinner` | `size?: number` (20) | none | none. Static under reduced motion. |

`BottomSheet`, `FullLayer` and `ConfirmDialog` are modal for readers: focus goes to the heading (the title for the
dialog) when they open, Tab stays inside, the map is inert behind them and focus returns to the opener on close
(`composables/useModalFocus.ts`; use it for any modal of your own).

Test ids: `layer-<testid>` on a layer's root, `sheet-handle`, `sheet-close`, `sheet-scrim`, `layer-back`, `dialog`,
`dialog-confirm`, `dialog-cancel`, `dialog-third`, `snackbar`, `snackbar-action`.

## CSS variables set for you

`--safe-top`, `--safe-right`, `--safe-bottom`, `--safe-left` (system-bar insets, from `assets/app.css`); `--bottom-clear`
(pixels the bottom controls or the open sheet's footer take; the map sets it through `ui.setBottomClear(px)` while no
sheet is open).

## Tests in components

`fakeServices()` from `~/lib/adapters/fakes` builds a full `Services` of fakes; provide it with
`global: { provide: { [SERVICES_KEY as symbol]: services } }`.
