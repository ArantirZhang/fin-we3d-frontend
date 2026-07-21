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
src/               both React apps — see below
server.ts          Bun fullstack server (app + player + vpk + engine-data routes)
```

`src/` holds two apps sharing one player and one scene package: the event page
at `/` (`App.tsx` — fullscreen iframe background + HUD overlay) and the
datacenter BMS at `/bms` (`bms/` → `shell/` → `modules/`, over `dc/`, `ui/`,
`scene/`, `we3d/`). Each mounts its own We3D iframe; they are never both live.

`player/` + `engine/` both come from the published We3D release package
(`niTools/publish/We3D/We3D-<stamp>/We3D-<stamp>/` → `Vlk/bin/web-js/*` and
the two `<sibling>/data/` trees). The full resource package is required —
the player fetches those files at runtime.

The player bundle is served under `/niLang/` — this mount point is
load-bearing (niLang's emscripten preRun derives its in-VFS exe path from the
URL and only creates `/Work/niLang`). Don't move it. The scene is loaded via
`?OpenFile=/Siemens_138.vpk` on the iframe URL — `src/App.tsx` for the event
page, `src/shell/SceneLayer.tsx` for `/bms` (which also passes
`vlk.airflow.gpu=1`).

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
  `server.ts`, `src/App.tsx` and `src/shell/SceneLayer.tsx` (and the
  `SCENE_PACKAGE` constant in `src/modules/Settings.tsx`, which only reports
  it). `src/shell/SceneLayer.test.tsx` asserts the URL, so a missed one fails
  a test rather than silently loading the old scene.
- `DATA_FALLBACK=/path/to/workspace bun server.ts` serves engine files missing
  from `engine/` out of a workspace checkout and logs them as
  `[fallback] <path>` — useful to spot anything a newer engine build starts
  requesting beyond the package.

## Talking to the scene

The player iframe accepts `{ action, params }` messages that call
`WE3D_CAPI[action](...params)` inside the engine — use `we3dCall(action,
...params)` from `src/we3d.ts`. The iframe posts `{ cmd: "onstartup" }` when
the first frame has rendered, and forwards engine `NotifyHostWindow` payloads
to the parent window as parsed JSON. `onstartup` is the only signal either app
has that the scene is live: on the event page it fades the boot veil; in
`/bms` it clears the scene layer's in-place loading indicator, which is scoped
to the 3D viewport and blocks nothing.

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
dev` → `http://localhost:9902/bms`).

**This is now a ten-module application, not the single screen it started as.**
`src/bms/bms.tsx` renders `AppShell`. `src/bms/BmsApp.tsx` and `src/ui/bms.css`
are the superseded single-screen view, kept only until the shell has been
exercised in a live demo — they are not reachable from any route. The same
goes for what only they still import: `fixture-racks.ts`, `source-mock.ts`,
`config-local.ts` / `createLocalConfigStore`, `EquipList`, `EquipDetail`,
`Rollup`, `HallNav`, and `useEntityStatusTint`. Don't read those as current.

Layers:

- `src/dc/` — pure domain: no React, no I/O, carries the test weight.
  `contract.ts` declares the equipment kinds, point roles and thresholds;
  `status.ts` derives `ok|warn|alarm|stale|unknown` plus the operator-facing
  "why" sentence; `model.ts` turns config into equipment plus diagnostics (a
  malformed entry becomes a diagnostic, never a throw — one bad hand-edited
  FIN record must not blank the operator's view). `plant.tsx` is the one
  exception to "no React": it is the single live plant context, and it is a
  `.tsx` because it has to be a provider.
- `src/shell/` — registry, routing, spine, scene layer. Derives everything it
  can from one list of modules.
- `src/modules/` — the ten modules, one file each. A module reads the plant
  context and renders; it owns no source and no scene.
- `src/ui/` — the design system (`system.css`), layout primitives (`prim.tsx`),
  charts (`charts.tsx`), `StatusGlyph`.
- `src/scene/` — 3D coupling: translates domain state into We3D CAPI calls
  and back.

`src/scene/` must not import from `src/ui/` — that's why `equip-status.ts`
(rolling a piece of equipment's bound points up to one status) lives in
`src/dc/` rather than next to the components that also consume it.

Every module reads the same `PlantProvider` (`src/dc/plant.tsx`): one source,
one sample store, one history, one alarm reducer, created once at the root.
No module may create its own source. Two subscriptions would mean two
independent excursion clocks and two different answers to "what is rack-01
doing right now" — a class of bug an operator cannot diagnose from the screen.

### The ten modules

Order is the order in the spine, and it is the registry's order
(`src/shell/modules.ts`). Adding a module is adding a row there.

| Module | Route | Spatial | What it is for |
| --- | --- | --- | --- |
| Dashboard | `#/dashboard` | | The plant at a glance, in a fixed order: is anything wrong, how hard is the plant working, what changed. Alarms first because that is what an operator returning from a break needs before anything else. |
| Live Monitoring | `#/live` | **yes** | The resting screen — the only one that may be left up for eight hours. Roll-up, hall/kind filters, exception list. Deliberately sparse: it shows the plant and the exceptions and nothing that rewards staring. |
| Alarms | `#/alarms` | | The incident console. Buckets by attention (active / cleared / acked / shelved), not by severity — severity is the leading glyph, attention is the state pill, and they are separate axes on purpose. |
| Trends | `#/trends` | | History of a few points against each other and against their limits. Ranges 1 / 5 / 15 min — the longest range offered is the longest range the ring buffer holds, so the axis never claims more than it knows. |
| Graphics / Floorplan | `#/graphics` | **yes** | 2D hot-aisle/cold-aisle plan of the data hall, with the 3D scene as an alternate view of the same selection. Read the coordinate caveat below before trusting a position. |
| Assets | `#/assets` | | The device explorer, and the only screen that accounts for equipment the configuration *failed* to produce. The config-gap list is half the inventory, not an appendix. |
| Device Detail | `#/device` | | Everything known about one equip: points table, thresholds, recent history, and the "why" sentence per role. Focuses the camera on mount even though it is not spatial. |
| Energy | `#/energy` | | What the plant costs to run and how much of that does work — cost, carbon, PUE over time, per-kind composition. Every derived figure shows its derivation. |
| Users & Roles | `#/users` | | Access administration over the identity fixture. Computes *effective* access, because role names alone tell an admin nothing. Writes nothing back. |
| Settings / Integrations | `#/settings` | | Where the data supply is audited: connector health first, config diagnostics second, system facts last — including the plain statement that this build reads a mock source. |

Only **Live Monitoring** and **Graphics** are spatial: they render translucent
chrome over the live 3D scene. The other eight sit on the opaque data
substrate.

Device Detail is the interesting non-obvious case. It is dense — a points
table, a threshold chart, a binding list — and rendering that over a moving 3D
render is exactly the legibility problem the two-substrate split exists to
prevent. So it is `spatial: false`, but it still calls `focusEntity` on mount,
which means the scene is already framed on that device when the operator
switches to Live or Graphics. (The header comment in `system.css` lists Device
Detail as spatial. That comment is stale; `modules.ts` is the code of record.)

### The scene is mounted once — the invariant to protect

If you read one thing in this section, read this one.

The We3D iframe is created by `src/shell/SceneLayer.tsx` and mounted exactly
once for the life of the application. **It must never unmount, and its `src`
must never change.** The scene is a 62 MB package with a boot of up to 60 s;
remounting it mid-session costs the operator the whole load again, and in a
demo produces a minute of black screen at the worst possible moment.

That is why:

- Visibility is driven by a **CSS class** (`.scene-layer.is-shown`), never by
  conditional rendering.
- The scene layer sits in the shell as a **sibling of the module outlet**, not
  inside any module. A module that wants the scene sets `spatial: true` in the
  registry; it does not render the scene itself.
- The module outlet is keyed on module id (a fresh mount per navigation, which
  is what re-runs the entrance animation). The scene layer above it is
  deliberately **not** keyed and **not** conditional.
- `SceneLayer` is memoised on `shown` so the once-a-second plant clock tick
  can't reconcile the iframe into a different position in the tree.

`src/shell/SceneLayer.test.tsx` pins this: it asserts the iframe *element
identity* and its `src` both survive a spatial → data → spatial navigation —
the exact sequence that would remount a conditionally-rendered scene. Nothing
in the type system prevents that refactor; that test does. Making the scene
conditional on the active module is the obvious, natural thing to write, and
it is wrong.

**There is deliberately no full-screen boot veil.** Scene loading is reported
inside the scene layer's own area and only while the scene is both visible and
not yet live. A veil over the whole app would make every module wait out a
62 MB boot, including the nine that need nothing from the scene. Even the two
spatial modules stay useful meanwhile — Live's roll-up and exception list are
real data, and Graphics defaults to the 2D plan, which is not a scene view at
all. So the chrome is always interactive and only the 3D viewport says it is
still loading. (`BootVeil` still exists and is still used, by the event page
at `/`.) The test pins this too.

### The design system: one token set, two substrates

`src/ui/system.css`. Read its header comment; it states the rules.

Spatial modules render on translucent panels with backdrop blur and the scene
visible behind. Data modules render on an opaque milled surface: no blur, no
translucency, full contrast. The split is not stylistic. Translucent panels
over a moving 3D render destroy legibility at density, and this is
safety-adjacent software — an alarm table must never become harder to read
because the scene behind it happened to pan onto a bright surface.

Two other rules in there that are easy to undo by accident:

- **Motion budget.** The alarm pulse is the only continuous animation in the
  application. Everything else is a state transition of ≤180 ms plus one
  non-repeating staggered entrance per module mount. In a control room,
  movement means "look here"; spending it on decoration is a safety cost.
- **Numerals are monospaced, tabular, slashed-zero** (`.num` / `.mono`). At
  1 Hz, proportional figures visibly jitter as digit widths change, and an
  operator comparing a column of readings needs the decimal points to line up.

### Three series, then the chart changes form

This cap looks arbitrary. It is not, and the reasoning is worth keeping.

The status palette — `--st-ok`, `--st-warn`, `--st-alarm`, `--st-stale` — is
**RESERVED**. A trend line must never be readable as a plant state, so no
categorical series may borrow those hues. That reservation eats the useful
warm and teal range and leaves too little hue space for a large categorical
palette.

What survives colourblind validation all-pairs (protanopia, deuteranopia,
tritanopia) against `--bg-data` is exactly three:

- `--series-1` `#3987e5` blue
- `--series-2` `#d55181` magenta
- `--series-3` `#6d9628` olive

There is no validated fourth. Blue and violet — the obvious next pick — are
indistinguishable under protanopia at any step, so a fourth series would be a
line an operator with the most common CVD cannot separate from the first one.

So **Trends changes form rather than degrading**. Past three points it becomes
small multiples on a shared y-scale instead of adding an unvalidated colour,
and it says so on screen rather than quietly dropping the operator's fourth
selection. `MAX_SERIES` in `src/ui/charts.tsx` is derived from `SERIES_VARS`,
so the cap can't drift out of sync with the tokens.

The same reasoning kills dual axes: **a selection spanning mixed units gets one
panel set per unit, each with its own shared scale — never one chart with two
y-axes.** A dual-scale axis lets the reader infer a crossing or a correlation
that the numbers do not support.

Do not add a fourth colour, and do not recycle hues, dash lines, or borrow
`--st-warn` to get around the cap. If you need a fourth series, you need small
multiples.

Caveat, stated because the comment implies otherwise: `system.css` attributes
the validation to `scripts/validate_palette.js`, and **that script is not in
the repo**. The three colours are the surviving result; the validator that
produced them isn't checked in, so re-running it before changing a token is
not currently possible.

### Domain layer

- **`alarms.ts` — alarm lifecycle.** The distinction it exists to preserve: a
  *condition* is what the plant is doing now; an *alarm* is a record that a
  condition happened. They must not share a lifetime. States are `active`,
  `acked`, `cleared`, `closed`, `shelved`. The one that matters:
  **`cleared` ≠ `closed`.** `cleared` means the condition is gone but nobody
  ever acknowledged it — a rack that crossed 32 °C and dropped back two
  seconds later. It **stays visible in the console**, because that transient is
  precisely what would otherwise vanish unseen and become an unexplained
  outage next week. `closed` (gone *and* acknowledged) is the only terminal
  state. `shelved` is distinct from `acked`: acked says "I know", shelved says
  "stop telling me", and it expires on wall-clock without a state write. Only
  `warn` and `alarm` raise — `stale`/`unknown` are data faults and go to the
  roll-up and Integrations instead, because routing connectivity noise into
  the alarm console is how operators learn to ignore the console. Recurrence
  on the same equip+role increments a count rather than adding a row.
- **`history.ts` — bounded ring buffer.** Per ref, 900 points, 1 Hz = 15
  minutes. A ring rather than an array because ~200 refs running for a shift
  makes an unbounded array a memory leak with a chart attached. Failed reads
  never enter history — a dead sensor leaves a gap, because an operator reading
  a trend line has no way to tell a real 0 from a dead sensor. `downsample`
  keeps **min and max per bucket rather than averaging**: a 200 ms spike to
  40 °C inside a 10 s bucket averages away to nothing, and the one event the
  operator needed to see is the one the chart would delete.
- **`energy.ts` — roll-ups and PUE.** IT load is racks; overhead is CRAC,
  chiller, vent. **Switchgear is excluded from both sums, and therefore from
  PUE.** It *measures* the power the other equipment *consumes*, so counting it
  double-counts the entire plant. PUE is `undefined` — rendered "—" with a
  reason — when IT load is zero rather than shown as `Infinity` or a
  fabricated 1.0, and the roll-up carries `contributing`/`expected` so the UI
  can say a PUE came from 3 of 30 units. Tariff and carbon intensity are
  parameters, not constants: they are commercial facts that vary by site.
- **`identity.ts` — users, roles, capabilities.** Grants are (scope, level)
  pairs; levels are ordered (`config` implies `write` implies `read`, never
  independent flags); roles combine by union-of-maximum; superuser bypasses
  every check; an inactive user is denied everything regardless of roles.
- **`integrations.ts` — field connectors.** `degraded` is deliberately its own
  state, not rounded to "connected": a connector that is up but failing a
  fraction of its reads is the case that silently poisons a BMS, because every
  individual point still looks plausible. `derivedState` believes the
  connector's own arithmetic over its self-report.

### What is fixture, unverified, or deliberately broken

These four all look like bugs. None of them is.

**The 4 CRAC units have `entity: ""` on purpose.** `src/dc/fixture-plant.ts`
declares 68 equips; **64 load.** `buildModel` rejects the four CRACs with an
`empty-entity` diagnostic, so they are absent from `plant.equips` entirely —
not unhealthy, not stale, simply gone — and appear only in `plant.diagnostics`,
which Assets and Settings surface. The scene has no CRAC geometry at all (it
models air handling as `AirVent-*` outlets, not room units), and a datacenter
BMS without CRACs is not a datacenter BMS, so they are declared but left
unbound. Binding them to a fake entity would have been a lie. If you are
counting equipment and get 64 where you expected 68, this is why. To bring
them online: author them in Vlk, then fill in `CRAC_ENTITIES`.

**Only the rack entity names are verified.** The 8 `Servers` / `Servers#*`
names were probed against the live scene. The switchgear, chiller and vent
names follow the counts in the foundation spec (21 switchgear, 4 chillers plus
`Water-Controller`, 30 `AirVent-*`) but **their exact suffixes are guesses** —
the scene uses opaque hash suffixes (`Servers#16F1`) that cannot be derived,
only read off the entity tree. The blast radius is bounded and non-silent:
`entity` is used only for camera focus, so a wrong name makes `focusEntity` a
no-op for that one equip. Status, alarms, trends and energy are unaffected.
To verify, run `WE3D_CAPI.EntityChildren("3F-DC-Room")` against the live scene
(same-origin, straight off the iframe's window — see "Talking to the scene")
and correct the names in place.

**The Graphics 2D floorplan coordinates are derived topology, not a survey.**
No floor plan of the facility exists in this repo, and the scene's rack
markers are transform-only with world coordinates this app cannot read. So
`layoutFor` computes a conventional hot-aisle/cold-aisle arrangement from the
equipment list. The **adjacency is real inference** from the model — which
racks are in a row, which CRAC serves which row — and it is deterministic, so
an operator's spatial memory of the screen stays valid between sessions. The
**distances and the orientation are not real**. The module says so on screen.
Do not use it to send an engineer to a physical location. Replace `layoutFor`
when the facility provides coordinates; nothing else changes.

**The data is still 100 % mock.** Nothing talks to a real backend.
`src/dc/source-plant.ts` emits at 1 Hz from a seeded PRNG (`mulberry32`),
covering every point role the contract declares, at values where a real
datacenter's would sit. Refs carry their own meaning (`@mock:<equipId>:<role>`)
which keeps the source a pure function of (ref, elapsed, seed) — so the whole
plant is reproducible in tests and identical across reloads during a demo.
Three scripted excursions are staggered over the first 80 s (rack-01 inlet
temp, chiller-02 load, swgr-07 voltage) so the alarm console fills over a
minute rather than all at once, which is what makes its sort order and
recurrence counting visible. Baselines are chosen so the contract's thresholds
sit outside normal operation: a plant that alarms on its own baseline teaches
operators to ignore alarms.

The config path is now direct — `PLANT_FIXTURE` → `buildModel`, computed in a
memo, no store and no loading state. The `ConfigStore` interface
(`src/dc/config.ts`) still exists and a `FinRecordConfigStore` is still the
intended eventual source, but nothing in the shell goes through a store today.

Thresholds follow the ASHRAE thermal guidelines for rack inlet temperature:
recommended envelope 18–27 °C, allowable 15–32 °C (`ROLE_META.inletTemp` in
`src/dc/contract.ts`). Outside allowable is alarm; the margin between
recommended and allowable is warn.

### westack — the shape the data layer is aiming at

`identity.ts` and `integrations.ts` are modelled on the westack platform's
real API rather than on something invented here. The point is that swapping
mock for real becomes a **data-layer change, not a UI rewrite** — the Users
and Integrations modules are already rendering the shape the backend returns.

What was mirrored:

- **Access** is (scope, level). Scopes are `knowledge`, `drivers`, `users`,
  `workflows`; levels are ordered `read` < `write` < `config`; superuser
  bypasses every check.
- **Entities** are `{ id: guid, name, type, markers, properties, value }`.
- **History** is `GET /api/entities/:id/value/history`.
- **Realtime** is `/ws`.
- **Auth** is a bearer token (`Authorization: Bearer wat_…`). Read it from a
  `WESTACK_TOKEN` env var. **No token or credential belongs in this repo** —
  the `wat_…` strings in `TOKEN_FIXTURE` are display prefixes for a fixture
  table, not secrets, and the real thing is shown once at creation and stored
  only as a hash, which is also why the UI never reads one back.

Connectors are shaped to land on `/api/drivers`, `/api/driver-packages` and
`/api/link-bindings`; users and roles onto `/auth/me` and `/api/users`.

### Status is never colour-only

Every status carries a distinct glyph and an accessible label, both from the
same lookup (`src/ui/StatusGlyph.tsx`): `●` ok, `◆` warn, `▲` alarm, `◌`
stale, `○` unknown (unbound). This is deliberate — colour-vision-deficient
operators exist, and red-vs-amber is exactly the confusion that costs someone
a data hall in a control room. Keep it that way; a future change must not
collapse status back to colour alone.

It holds across all ten modules, and the three-series cap above is the same
principle applied to charts: where a glyph cannot be attached to a mark, the
palette itself has to survive validation, and where it can't, the view changes
form. Two places to watch when adding UI — the Graphics floorplan (fills are
status-coloured, so every rect needs its glyph or label) and any new chart
(status hues stay reserved).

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

Consequently the shell **writes no status to the scene at all**. `MECHANISM`
in `src/scene/useEntityStatusTint.ts` is set to `{ kind: "none" }`, and the
hook is not mounted by any of the ten modules — only the superseded `BmsApp`
still calls it. Fixing this is **Vlk scene authoring** — splitting the baked
room mesh into per-rack geometry — not frontend work. Once that exists,
flipping `MECHANISM` to `{ kind: "style" }` or `{ kind: "message", msg:
"CustomN" }` and mounting the hook in the shell is the only frontend change
needed; the protocol and the hook are already built and tested against it.

Until then, status lives in the chrome, which is also why the two spatial
modules put their roll-up and exception list in panels over the scene rather
than relying on the scene to announce anything. Graphics' 2D floorplan is the
closest thing to spatial status the app has, and it is a schematic (see the
coordinate caveat above), not the 3D view.

The same root cause explains why `equip_click` (3D → UI selection,
`src/scene/useSceneSelection.ts`) doesn't fire either: there's nothing under
the pointer to click. Clicking a rack's visible geometry hits the baked
`3F-DC-Room` mesh, not a `Servers#*` entity. This is expected, not a bug —
don't spend time debugging it. Live Monitoring still mounts the hook, because
it costs nothing and is correct the moment the scene is re-authored.

What does work: **camera focus is per-rack.** The probe's same-day follow-up
confirmed that writing a rack marker's name into `cam_ob`'s `look`
dtproperty — the same mechanism the hall navigator already drives — moves
the camera to that marker's own coordinates, verified both visually and
numerically across two racks several units apart. Selecting equipment
(`focusEntity` in `useSceneSelection.ts`) flies the camera to it from Live,
Graphics and Device Detail, even though the rack itself still can't visually
announce its own status. Device Detail guards the call on a non-empty
`entity`, so the unbound CRACs can't write `""` into the camera target.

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

The other dead-code pocket is the single-screen operator view that the
ten-module shell replaced — `src/bms/BmsApp.tsx`, `src/ui/bms.css` and what
only they import. It is listed at the top of the BMS section above rather than
here, because it is recent enough that it still looks live.
