# siemens-event — web app

Bun + React event page with the We3D web player (VlkPlayerSA web-js release)
drawing an interactive 3D scene as the fullscreen background. (This file
documents the web app only — `README.md` is the pre-existing event material.)

## Run

```bash
bun install
bun run dev        # http://localhost:9902  (HMR)
bun run start      # production mode (no HMR)
```

`PORT` / `HOST` env vars override the defaults (9902 / localhost).

Caching: all static files (player, vpk, engine data) are served with ETags and
`no-cache` — browsers keep them and revalidate with a cheap `304` per reload,
so nothing big re-downloads unless the file actually changed. The `.vpk` is
too large for Chrome's HTTP disk cache (per-entry cap), so `sw.js` (a service
worker registered by the app) additionally stores it in the Cache API and
serves it cache-first with the same ETag revalidation — a re-exported vpk is
still picked up on the next reload. To wipe it manually: DevTools →
Application → Storage → Clear site data. For event day,
`CACHE_MAX_AGE=86400 bun run start` switches the HTTP layer to `max-age`
caching (no revalidation requests at all) — only use it while the files are
frozen, and hard-reload (Cmd+Shift+R) after swapping any of them.

## Layout

```
player/            We3D_ra.{html,js,wasm} — the We3D web release
assets/            Siemens_138.vpk — the scene package
engine/            full resource package (niLang/data/…, Vlk/data/…)
src/               React app (fullscreen iframe background + HUD overlay)
server.ts          Bun fullstack server (app + player + vpk + engine-data routes)
```

`player/` + `engine/` both come from the published We3D release package
(`niTools/publish/We3D/We3D-<stamp>/We3D-<stamp>/` → `Vlk/bin/web-js/*` and
the two `<sibling>/data/` trees). The full resource package is required —
the player fetches those files at runtime.

The player bundle is served under `/niLang/` — this mount point is
load-bearing (niLang's emscripten preRun derives its in-VFS exe path from the
URL and only creates `/Work/niLang`). Don't move it. The scene is loaded via
`?OpenFile=/Siemens_138.vpk` on the iframe URL (see `src/App.tsx`).

## Updating the release / scene

- New We3D web release: copy `niDataLink/bin/web-js/We3D_ra.{html,js,wasm}`
  into `player/` (or take them from a publish package under
  `niTools/publish/We3D/`, which also carries the `engine/` data trees).
  Current player: 2026-07-19 build (`niDataLink` master + Vlk arantir-we3d).
  **Resolved (2026-07-19):** the wasm `function signature mismatch` boot
  crash of newer web builds was vtable-slot skew from stale niLang web-js
  libs (built Jul 5, pre-IME-interface change) — always rebuild the chain
  in order (`wsb up niLang/Vlk/niDataLink --toolchain web-js`) after niLang
  interface changes.
- New scene: drop the `.vpk` into `assets/` and adjust the filename in
  `server.ts` + `src/App.tsx`.
- `DATA_FALLBACK=/path/to/workspace bun server.ts` serves engine files missing
  from `engine/` out of a workspace checkout and logs them as
  `[fallback] <path>` — useful to spot anything a newer engine build starts
  requesting beyond the package.

## Talking to the scene

The player iframe accepts `{ action, params }` messages that call
`WE3D_CAPI[action](...params)` inside the engine — use `we3dCall(action,
...params)` from `src/we3d.ts`. The iframe posts `{ cmd: "onstartup" }` when
the first frame has rendered (this is what fades the boot veil), and forwards
engine `NotifyHostWindow` payloads to the parent window as parsed JSON.

Same-origin, the page can also call the CAPI directly on the iframe's window
(`iframe.contentWindow.WE3D_CAPI`):

- `EntityChildren(name?)` — ONE level of the entity tree (the lazy-explorer
  query the right-side Entities panel uses): no name → the root rows (the
  loaded level entities, so the tree starts at the level file; parentless
  entities only when no level exists), a name → that entity's direct
  children, unknown → `null`. Shape: `[{name, class, childCount}, ...]` —
  expand by querying the child's name.
- `EntityTree(name?)` — the full recursive tree in one call (prefer
  `EntityChildren` for UI; this one serializes the whole subtree). Shape:
  `{name, class, children: [...]}`. (Raw JSON string: `EntityGetTree(name)`.)
- `EntityProperties(name)` — the entity's property table as
  `[{name, value}, ...]` (values stringified; internal `__` rows skipped).
  This feeds the property view that opens when a tree row's body is clicked.
- `EntitySetEnabled(name, 0|1)` — enable/disable an entity (the per-row
  power dot in the panel). Row shape from `EntityChildren` includes the
  live `enabled` flag.
- `EntityGetProperty(name, key)` / `EntitySetProperty(name, key, value)` —
  read/write a single property.
- `EntitySendMessage(WE3D_CAPI.MSG.Custom0…7, name, varA, varB)` — trigger
  authored actions on an entity.

## Datacenter BMS app (`/bms`)

A second app in this repo, alongside the event page above: the operator app
for a datacenter BMS, built against a mock data source while FIN integration
is designed separately. Entry `src/bms/` (route added in `server.ts`; `bun run
dev` → `http://localhost:9902/bms`). Three layers:

- `src/dc/` — pure domain: no React, no I/O, carries the test weight.
  `contract.ts` declares the equipment kinds, point roles and thresholds;
  `status.ts` derives `ok|warn|alarm|stale|unknown` plus the operator-facing
  "why" sentence the detail drawer shows; `model.ts` turns config into
  equipment plus diagnostics (a malformed entry becomes a diagnostic, never a
  throw — one bad hand-edited FIN record must not blank the operator's view).
- `src/ui/` — the React components (`EquipList`, `EquipDetail`, `Rollup`,
  `HallNav`, `StatusGlyph`, `BootVeil`).
- `src/scene/` — 3D coupling: translates domain state into We3D CAPI calls
  and back.

`src/scene/` must not import from `src/ui/` — that's why `equip-status.ts`
(rolling a piece of equipment's bound points up to one status) lives in
`src/dc/` rather than next to the components that also consume it.

### Data: mock only

Nothing here talks to FIN yet. `src/dc/source-mock.ts` emits at 1 Hz from a
seeded PRNG (`mulberry32`), with a scripted excursion on the first subscribed
ref: warn at 20 s, alarm at 40 s. That's how the warn/alarm status paths —
and the "why" sentence in the detail drawer — get exercised without waiting
on real data or real hardware.

Bindings (which scene entity is which rack, which point ref feeds which
role) come from `src/dc/fixture-racks.ts` — 8 racks, the `Servers`/
`Servers#*` entities in `3F-DC-Room` — loaded through `createLocalConfigStore`
(a localStorage overlay over the checked-in fixture, `src/dc/config-local.ts`).
A `FinRecordConfigStore` is meant to replace it later behind the same
`ConfigStore` interface (`src/dc/config.ts`); that store does not exist yet.

Thresholds follow the ASHRAE thermal guidelines for rack inlet temperature:
recommended envelope 18–27 °C, allowable 15–32 °C (`ROLE_META.inletTemp` in
`src/dc/contract.ts`). Outside allowable is alarm; the margin between
recommended and allowable is warn.

### Status is never colour-only

Every status carries a distinct glyph and an accessible label, both from the
same lookup (`src/ui/StatusGlyph.tsx`): `●` ok, `◆` warn, `▲` alarm, `◌`
stale, `○` unknown (unbound). This is deliberate — colour-vision-deficient
operators exist, and red-vs-amber is exactly the confusion that costs someone
a data hall in a control room. Keep it that way; a future change must not
collapse status back to colour alone.

### The 3D view shows no status — probed, not unimplemented

A 2026-07-20 browser probe against the live scene
(`docs/superpowers/notes/2026-07-20-scene-tint-probe.md`) established that
**per-rack tinting is currently impossible**: the 8 rack entities (`Servers`,
`Servers#*`) are transform-only logical markers with no mesh of their own —
the rack geometry an operator actually sees is baked into the room's single
`3F-DC-Room` mesh. Neither `EntitySetProperty(..., "style", <status>)` nor
`EntitySendMessage(MSG.CustomN, …)` for any of the 8 custom message slots
produced any visible change, and even `EntitySetEnabled(false)` — confirmed
to genuinely flip the entity's internal `enabled` flag — changed nothing on
screen (disabling `3F-DC-Room` itself, by contrast, visibly hides the whole
room, which is what proves the bridge and the test method both work).

`MECHANISM` in `src/scene/useEntityStatusTint.ts` is therefore set to
`{ kind: "none" }`, so `tintCommands` emits no scene writes and the 3D view
never reflects rack status. Fixing this is **Vlk scene authoring** —
splitting the baked room mesh into per-rack geometry — not frontend work.
Once that exists, flipping `MECHANISM` to `{ kind: "style" }` or
`{ kind: "message", msg: "CustomN" }` is the only frontend change needed; the
protocol and the hook are already built and tested against it.

The same root cause explains why `equip_click` (3D → UI selection,
`src/scene/useSceneSelection.ts`) doesn't fire either: there's nothing under
the pointer to click. Clicking a rack's visible geometry hits the baked
`3F-DC-Room` mesh, not a `Servers#*` entity. This is expected, not a bug —
don't spend time debugging it.

What does work: **camera focus is per-rack.** The probe's same-day follow-up
confirmed that writing a rack marker's name into `cam_ob`'s `look`
dtproperty — the same mechanism the hall navigator already drives — moves
the camera to that marker's own coordinates, verified both visually and
numerically across two racks several units apart. Selecting a rack in the
list (`focusEntity` in `useSceneSelection.ts`) flies the camera to it, even
though the rack itself still can't visually announce its own status.

### FIN deployment — verified, not built

The deployment target is `finWe3dModule` (see
`docs/superpowers/specs/2026-07-20-datacenter-bms-foundation-design.md`):
served same-origin with FIN so the app can call the Haystack API directly
using the browser's existing session cookie, no separate auth flow. That
packaging work is not done in this repo yet — `/bms` here is the dev-mode
stand-in.

A 2026-07-20 read-only spike against a live FIN instance
(`docs/superpowers/notes/2026-07-20-fin-verification-spike.md`) checked the
assumptions behind that plan:

- **Forces a change.** FIN has no `wasm` entry in its extension→MIME table,
  and `FileWeblet` sends no `Content-Type` header at all for unmapped
  extensions — not even a generic fallback — confirmed against exact-version
  upstream Fantom source and live-tested for a mapped extension.
  `WebAssembly.instantiateStreaming()` requires an exact `application/wasm`
  Content-Type, so the We3D player will not boot when served from
  `finWe3dModule` as-is. Needs `We3dModWeb.onPage` (in the `fin-we3d-module`
  repo) to special-case `.wasm` and set the header explicitly before handing
  off to `FileWeblet`.
- **Confirmed.** A same-origin page can call axon `eval` (and `read`,
  `hisRead`, etc.) over the plain browser session cookie — no separate auth
  handshake needed, live-tested end to end. Caveat: the live test account was
  admin; `eval` itself has no admin gate in the open-source op-dispatch code,
  but that's unverified against an actual non-admin account — only write
  primitives (`commit`, `hisWrite`, `pointWrite` at a level) are confirmed to
  require `isAdmin`.
- **No request/upload size cap** was found anywhere in FIN's config or in
  the open-source `web`/`wisp` code paths; the only relevant limit is a 10 s
  idle-read timeout, not a size or duration cap.
- **Caching is already cheap.** `FileWeblet` emits `ETag`/`Last-Modified`
  unconditionally, so even though the page route sets
  `Cache-Control: no-cache`, revalidation is a bodyless `304`, live-confirmed.

### Retired: `we3dExt` / mixin path

`src/pod/`, `src/editor/` and `scripts/build-pod.ts` are dead code, kept only
for reference — the app is no longer built as a `we3dExt` Graphic Builder pod
fed by a mixin. The 2026-07-19 editor-pod spec
(`docs/superpowers/specs/2026-07-19-we3d-editor-pod-design.md`) describes
that superseded architecture; it reads as current but is not — the
datacenter BMS app is an ordinary same-origin page (see the FIN deployment
section above), not a pod.
