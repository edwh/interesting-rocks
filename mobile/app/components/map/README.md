# The map (components/map, lib/map, stores/map.ts)

Owner: the map task. Design: `docs/app/design/architecture.md` section 9, `data.md` sections 2 and 12, `ux.md` S-03 and S-04.

## Using it from a page

```vue
<MapView @select="openCard" @choose="openChooser" @empty-tap="closeCard" @credits="openCredits" />
```

Mount `MapView` once, in `pages/index.vue`. (Which way? has a small map of its own, `components/place/WayMap.vue`, with
the same base layers, pin drawing and position dot but no clusters; the overview file is read once for both,
`lib/map/baseLayers/overviewFile.ts`.) It fills its positioned parent (`position: absolute; inset: 0`) and carries
`data-map-root` (a modal layer sets `inert` on it). It draws its own attribution (bottom left) and the "Loading places"
pill. It puts up the "Overview map unavailable" chip through the map store (`overviewNotice`), and the page's pills
(MapPills) show it, in their column under the search bar, so it never lies over the search chip. Everything else on the map screen (top bar,
zoom buttons, Locate, Filters, List) is the page's.

| Event | Payload | Meaning |
|---|---|---|
| `ready` | none | the map exists and has a view |
| `select` | `row: number` | one place was tapped or activated by keyboard; its row number (`PlacesStore.byNumber`) |
| `choose` | `rows: number[]` | several places under the tap, nearest to the touch first, at most 20; open the "Which place?" chooser (it shows the first 8) |
| `empty-tap` | none | a tap on empty map: close the open card |
| `credits` | none | the attribution was tapped (MapView also pushes `ROUTE.SETTINGS_CREDITS` when a router is installed) |

A tap on a cluster is handled inside: it asks the engine where the cluster breaks up and zooms there.

## Feeding it: the map store

`useMapStore()` (`~/stores/map`). Written by the page, read by `MapView`:

| Setter | What |
|---|---|
| `setLayers(rows)` | colour, ink, glyph and name of each layer (a `LayerRow` fits) |
| `setFilter(spec)` | a `PinFilter` (`lib/map/protocol.ts`); `buildPinFilter` makes one from the filters store |
| `setMarks(visitedRows, wantedRows)` | `Set` of row numbers; a badge changes at once |
| `setSelected(pin)` | the place whose card is open: drawn larger, on top, even when filtered out (`selectedPin(placeRow)`) |
| `setNear(area)` | the start point of Places near and its circle |
| `setNamesFor(fn)` | `PlacesStore.namesForNumbers`, for the labels of DOM markers |

`useMapFeed({ places, layers, near, searchRows })` (`lib/map/useMapFeed.ts`) does the first four from the filters store,
the marks store and the page's own state, including the id-to-row conversion. Call it once in the page's `setup`.

Read by the page: `view` (`centre`, `zoom`, `box` in integers of 1e-5 degree), `box`, `centre`, `shown`
(`items`, `places`, `mode`), `busy`, `ready`, `overviewOff`, `overviewNotice` (the six-second chip, shown by MapPills), `attribution`.

Commands, for the browse seam's `MapCommands`: `map.commands` is `{ flyTo(point, minZoom), fit(bounds, {padding, maxZoom}) }`;
`map.zoomIn()` and `map.zoomOut()` are for the + and - buttons. They do nothing while no map is mounted.

My position and follow mode come from the location store: `fix`, `headingDeg` and `follow`. A drag or a zoom by hand
calls `location.setFollow(false)`. Online tiles follow `connectivity.online` and `settings.values.onlineTiles`.

## Files

| File | Role |
|---|---|
| `lib/map/protocol.ts` | worker messages, `PinFilter`, the packed item layout, the limits (300, 240, 8000) |
| `lib/map/filterMask.ts`, `clusterEngine.ts` | the points file as typed columns, the pass mask, Supercluster; no DOM |
| `lib/map/engineHost.ts`, `clusterWorker.ts`, `transports.ts` | the worker, and the same engine on the main thread |
| `lib/map/clusterClient.ts` | sequence numbers, latest wins, fallback to the main thread |
| `lib/map/hit.ts`, `rules.ts`, `position.ts`, `diff.ts` | tested decisions: taps, draw mode, saved view, follow, throttle, marker diff |
| `lib/map/pinLook.ts`, `pinSprites.ts` | what a pin looks like: DOM markup and canvas sprites from the same geometry |
| `lib/map/PinDomLayer.ts`, `PinCanvasLayer.ts`, `PositionLayer.ts` | thin Leaflet layers |
| `lib/map/baseLayers/` | `BaseLayer`, the in-memory overview, online tiles, plain background, the manager |
| `lib/map/MapController.ts` | wires all of it to one Leaflet map |
| `lib/map/feed.ts`, `useMapFeed.ts`, `pinFilter.ts` | stores to `PinFilter` |

## Test seam

`window.__IR_TEST__.api.map` is `controller.testApi()`: `view()`, `drawn()` (mode and items), `hit(x, y)`, `setView`, `idle()`.
