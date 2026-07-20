# Datacenter BMS — foundation + rack thermal slice

Date: 2026-07-20
Status: design approved in-session; awaiting written-spec review

## Goal

Turn the Siemens event frontend into a datacenter BMS operator app, delivered
as a FIN app through `finWe3dModule`. This spec covers **the app itself, built
against a mock data source** — the layer that is unblocked today. FIN wiring
and the binding configurator follow in later specs.

Proven end-to-end on one vertical slice: **rack inlet temperature across the 8
`Servers` entities** in `3F-DC-Room`.

## Context and prior decisions

The scene (`assets/Siemens_138.vpk`) is already a datacenter:

| Entities | Count | Role |
| --- | --- | --- |
| `Servers`, `Servers#…` | 8 | rack groups — **this spec's slice** |
| `Switchgear#…` | 21 | power chain |
| `Chiller#…`, `Water-Controller` | 4 + 1 | cooling plant |
| `AirVent-*` | 30 | supply A–E east/west, `Heat1-3`, `Return1-2` |
| `AirFlowVolume`, `Streamlines` | — | GPU airflow sim (`vlk.airflow.gpu=1`) |
| `VESDA PIPES MODEL`, `Chemical-Container-*` | — | fire detection / suppression |

Floors `1F`–`4F` exist with `<n>F_POS` / `<n>F_POS_LOOK` markers driven by
`FloorManager.floor`; `3F` holds the data hall.

**Superseded decisions.** Earlier in the design session the app was scoped as a
`we3dExt` Graphic Builder pod fed by the `we3dViewerMixin`. `finWe3dModule`
replaces that: the app is a full FIN app, served by the module from
`var/we3d/pages/` and therefore **same-origin with FIN**. Consequences:

- `we3dExt`, `src/pod/we3dViewer-mixin.ts` and `scripts/build-pod.ts` are dead
  for this product. They are left in place by this spec (deletion belongs with
  the packaging spec, once the module path is proven).
- No mixin data conduit, no shadow-DOM mount, no `equipBindingsJson` component
  property. The app is an ordinary page in its own document.
- Same-origin is load-bearing **twice**: for FIN's session cookie, and because
  `capi.ts` reaches `iframe.contentWindow.WE3D_CAPI`, which is blocked
  cross-origin. Player, engine data and vpk must ship in the same upload as the
  app.

## Architecture

Target deployment (realised in the packaging spec):

```
FIN UI  (session cookie, same origin throughout)
└─ LoadApplication → /finWe3dModule/pages/app.html      wrapper, ?u= overrides for dev
   └─ iframe → /finWe3dModule/pages/bms/index.html      the BMS app
      ├─ fetch → /api/{proj}/… + axon eval              FIN data (later spec)
      └─ iframe → …/we3d/Vlk/bin/web-js/We3D_ra.html    player, same-origin → CAPI works
```

This spec builds the middle box, served by `server.ts` at `/bms` for
development. `app.html`'s existing `?u=` override points at it during dev.

### Source layout

```
src/we3d/        unchanged transport: capi, protocol, bindings
src/dc/          domain — no React, no I/O
  contract.ts      EquipKind, PointRole, ROLE_META, KIND_ROLES, default thresholds
  model.ts         DcConfig → Equip[]; validation and diagnostics
  status.ts        pure: samples + thresholds → Status
  source.ts        PointSource interface, Sample
  source-mock.ts   seeded-PRNG fixture source
  config.ts        DcConfig types, ConfigStore interface
  config-local.ts  LocalConfigStore (dev: fixture + localStorage overlay)
  store.ts         Map<ref, Sample> + useSyncExternalStore binding
src/ui/          operator shell: Shell, HallNav, EquipList, EquipDetail, StatusGlyph, Rollup
src/scene/       3D coupling: useEntityStatusTint, useSceneSelection, useCameraFocus
src/bms/         entry: index.html, bms.tsx, BmsApp.tsx
```

`server.ts` gains one route serving the `src/bms/index.html` entry at `/bms`,
alongside the existing event-page, player, vpk and engine-data routes. This is
the only change to `server.ts` in this spec.

`src/App.tsx` currently holds boot veil, branding HUD, floor nav and the debug
entity tree in one file. The boot veil and floor navigator are extracted into
shared components used by both pages; the event page keeps its branding and
continues to work unchanged.

Units are kept small enough to read whole. `contract.ts`, `status.ts` and
`model.ts` are pure and carry the test weight; nothing in `src/dc/` imports
React or touches the DOM.

## Domain contract

The app runs **no Haystack queries**. Each binding names its point's role, and
the data layer resolves refs. The tag contract below is what the FIN model must
be built to satisfy — it is not parsed at runtime.

```ts
export type EquipKind = "rack" | "crac" | "chiller" | "switchgear" | "vent";
export type PointRole = "inletTemp" | "outletTemp" | "power" | "runState";

export type Thresholds = {           // ascending; omit a pair to disable that side
  alarmLo?: number; warnLo?: number; warnHi?: number; alarmHi?: number;
};
```

`KIND_ROLES: Record<EquipKind, { required: PointRole[]; optional: PointRole[] }>`.
All five kinds are declared so the type is total, but **only `rack` is
populated** in this spec — required `["inletTemp"]`, optional `["outletTemp",
"power"]`. The other four map to empty arrays and are filled in by their own
specs.

`ROLE_META: Record<PointRole, { label; unit; type: "number"|"bool"|"enum"; thresholds?: Thresholds }>`.

**Haystack tags the FIN model must provide** (for the later modelling work):

| Concept | Tags |
| --- | --- |
| Rack equip | `equip, dcEquip, rack, siteRef, spaceRef` |
| Inlet temp | `point, sensor, temp, air, inlet, equipRef, unit:"°C"` |
| Outlet temp | `point, sensor, temp, air, outlet, equipRef, unit:"°C"` |
| Rack power | `point, sensor, elec, power, equipRef, unit:"kW"` |

### Binding configuration

```ts
export type EquipBindingConfig = {
  equipId: string;          // stable app id, e.g. "rack-03"
  kind: EquipKind;
  entity: string;           // scene entity name, e.g. "Servers#16F1"
  equipRef?: string;        // FIN equip @ref (unused until the FIN spec)
  hall?: string;            // e.g. "3F-DC-Room"
  points: { name: PointRole; ref: string; unit?: string }[];
  thresholds?: Partial<Record<PointRole, Thresholds>>;  // per-equip override
};
export type HallConfig = {
  id: string;               // e.g. "3F-DC-Room"
  label: string;            // e.g. "Data Hall 3F"
  floor: number;            // FloorManager.floor value, e.g. 3
  lookEntity?: string;      // camera target, e.g. "3F_POS_LOOK"
};
export type DcConfig = { version: 1; equips: EquipBindingConfig[]; halls: HallConfig[] };
export interface ConfigStore { load(): Promise<DcConfig>; save(c: DcConfig): Promise<void>; }
```

`entity` is why the mapping stays configuration: `Servers#16F1` belongs to one
scene, and code must not know it. `LocalConfigStore` ships a checked-in fixture
binding the 8 rack entities to mock refs; `FinRecordConfigStore` arrives later
behind the same interface.

## Status derivation

`status.ts` is pure: `(samples, thresholds, now) => RoleStatus`.

Rack inlet temperature defaults follow the **ASHRAE thermal guidelines** —
recommended envelope 18–27 °C, A1 allowable 15–32 °C:

| Status | Condition (`t` in °C) |
| --- | --- |
| `alarm` | `t < 15` or `t > 32` |
| `warn` | `15 ≤ t < 18` or `27 < t ≤ 32` |
| `ok` | `18 ≤ t ≤ 27` |

Two non-value states, deliberately distinct:

- `stale` — newest sample older than `staleAfterMs` (default `5000`), or the
  sample carries `ok: false`. A read error is **never** rendered as `0`.
- `unknown` — a required role has no binding, or no sample has ever arrived.
  This is a *configuration* fault, not an alarm.

**Equip badge severity:** `alarm > warn > stale > unknown > ok`. Ranking drives
only the single badge; the detail drawer lists every role's own state and the
roll-up counts `stale` and `unbound` separately, so neither can hide behind a
warn.

## Point layer

```ts
export type Sample = { value: number | boolean | string | null; ts: number; ok: boolean };
export interface PointSource {
  subscribe(refs: string[], cb: (updates: Map<string, Sample>) => void): () => void;
}
```

`source-mock.ts` drives the 8 racks from a **seeded PRNG** (mulberry32) so runs
are reproducible in tests, with a slow drift per rack plus a **scripted
excursion** — one rack crosses 27 °C then 32 °C on a fixed schedule — so warn
and alarm paths are reachable in both tests and demos without waiting on luck.
It emits at **1 Hz**, the cadence FIN will provide, which is what makes the
`staleAfterMs` default of 5000 mean "five consecutive missed samples".

`store.ts` holds `Map<ref, Sample>`, notifies subscribers, and exposes
`useEquip(equipId)` via `useSyncExternalStore`. The UI never learns which
source it is bound to.

## Operator UI

**Aesthetic direction: extend the existing language, do not replace it.** The
event page already speaks industrial control room — petrol `#00a0a0` on
near-black `#041416`, Archivo in tracked-out uppercase, IBM Plex Mono
micro-caps, hairline borders, backdrop-blur glass, staggered reveals. That
register is correct for a BMS and is retained.

What is new is **status semantics**, which collide with the brand accent. So
petrol becomes deliberate: it *is* the resting state.

| Status | Fill | Glyph | Motion |
| --- | --- | --- | --- |
| `ok` | petrol `#00a0a0` | ● circle | none |
| `warn` | amber `#e8a33d` | ◆ diamond | none |
| `alarm` | red `#ff4d4d` | ▲ triangle | pulse — the only moving thing on screen |
| `stale` | slate `#6b7f82` | ◌ dotted circle | none; shows sample age |
| `unknown` | none — dashed hairline outline | ○ hollow circle | none |

**Status is never colour-only.** Each state carries a distinct glyph. Control
rooms have colour-vision-deficient operators and this is safety-adjacent;
red-versus-amber is precisely the confusion that costs someone a data hall. All
status text meets WCAG AA (4.5:1) against the dark background.

Layout keeps the scene fullscreen behind:

- **Left edge** — hall nav, the `FloorPanel` pattern: `1F`–`4F` with
  `3F-DC-Room` emphasised, plus `All`.
- **Right** — equipment list grouped by hall then kind; each row is glyph +
  name + primary metric (inlet temp).
- **Bottom-left** — roll-up: `n ok / warn / alarm / stale / unbound`, where
  *unbound* is the operator-facing label for the `unknown` status.
- **Detail drawer** — on selection: identity, every bound role with value, unit
  and sample age, and **status reasoning in words** ("inlet 33.4 °C > 32 °C
  alarm"). A red dot alone does not tell an operator what to do.
- **Boot veil** — reused unchanged, including the 30 s slow-load hint.

## 3D coupling

Three couplings, each with a verified fallback. **The tint mechanism is the one
real unknown and is the first task in the implementation plan** — nothing else
may depend on it until it is settled.

1. **status → entity tint.** The level exposes `@style`. If that is the
   appearance hook, tint is an `EntitySetProperty` write. If it is not, the
   fallback is already-authored machinery: the level contains
   `EntitySendMessageStr` + `MessageReceivedStrEq` (how `cam_ob_default`'s
   `reset` works), so a state string via `Custom0…7` is a second path — but it
   **requires scene authoring in Vlk, outside this repo**. If neither is
   available, the app ships with UI-only status and the tint lands in a later
   spec. The operator view must not be blocked on scene work.
2. **click → selection.** The player forwards `NotifyHostWindow` payloads and
   `protocol.ts` already declares `equip_click`. Whether *this* scene emits it
   for `Servers` entities is unverified. Fallback: UI → 3D selection still
   works; 3D → UI waits.
3. **selection → camera.** Reuses `cam_ob.look`, the mechanism `FloorPanel`
   already drives. `FloorPanel` writes authored `<n>F_POS_LOOK` dummies; that
   the property accepts an arbitrary entity name is assumed and must be
   verified.

## Error handling

The theme: **missing data must never look like good data.**

| Condition | Behaviour |
| --- | --- |
| Bridge not up | Existing retry: 10 × 500 ms, then give up quietly |
| Point stale past threshold | `stale`, last value greyed **with age shown** |
| Read error (`ok: false`) | `stale` — never rendered as `0` |
| Required role unbound | `unknown`, counted in the roll-up |
| Config names a missing entity | Equip listed but not locatable; recorded as a diagnostic for the configurator |
| Source disconnect | Global banner; all equips go `stale` |
| Malformed / duplicate config entry | Entry dropped with a diagnostic; the rest of the config still loads |
| Scene fails to boot | Boot veil's existing 30 s hint |
| React render crash | Error boundary around the shell |

## Testing

`bun test`, over the pure layers:

- `status.ts` — exact boundaries 15, 18, 27, 32 on both sides; stale edge at
  `staleAfterMs`; `ok:false` mapping to `stale`; badge severity ordering.
- `model.ts` — `DcConfig` → `Equip[]`; malformed entries, duplicate `equipId`,
  unknown `kind`, binding to an absent entity, missing required role.
- `source-mock.ts` — determinism for a fixed seed; the scripted excursion
  reaches `warn` and `alarm` at the expected times.
- `contract.ts` — every `PointRole` in the union has a `ROLE_META` entry, and
  every role named in `KIND_ROLES` is a valid `PointRole`.

Component tests: equip list renders each status, detail drawer renders
reasoning text.

Manual dev pass at `/bms`: values crossing thresholds change list, roll-up and
(if the hook exists) entity tint; selection round-trips; hall nav moves the
camera; boot veil clears.

`bunx tsc --noEmit` must pass after every task.

## Out of scope

- Fantom module work: package upload, atomic swap, deploy script, moving
  player/engine/vpk under `var/we3d/`.
- `FinPointSource`, `FinRecordConfigStore`, `watchSub`/`watchPoll`, axon eval.
- The binding configurator UI (entity tree, point search, bind editor).
- The other verticals: airflow/thermal beyond racks, power chain, alarm
  console, roll-up dashboard.
- Trend history and charts.
- Deleting `we3dExt`, `src/pod/`, `src/editor/`, `scripts/build-pod.ts`.

## Deferred verification — RESOLVED 2026-07-20

Probed against the live FIN instance at `$FIN_HOME=/Users/arantir/workspace/projects/hetan`.
Full evidence: `docs/superpowers/notes/2026-07-20-fin-verification-spike.md`.

| # | Question | Answer | Confidence |
| --- | --- | --- | --- |
| 1 | Browser session may call axon `eval`? | **Yes.** `/api/{proj}/eval` uses the same session-cookie gateway as the UI; SCRAM login sets `skyarc-auth-8080`, and a cookie-only `read` succeeded. No admin gate on `eval` in source — only write primitives (`commit`, `hisWrite`, `pointWrite` at level) require admin. | Confirmed for cookie auth + read ops; **Likely** for non-admin `eval` |
| 2 | `.wasm` Content-Type from `FileWeblet`? | **No Content-Type header at all** — `wasm` is unmapped in `ext2mime.props` and `FileWeblet` omits the header with no fallback. | Confirmed |
| 3 | Upload / request size limits? | None found in config, Wisp source, or `onUpload`. Only a 10 s socket idle timeout, which is not a size cap. Actual server is Jetty via closed-source `finStackHost` wiring, so a Jetty-level limit cannot be fully excluded. | Likely |
| 4 | Cache headers adequate? | **Yes.** `FileWeblet` emits `ETag` and `Last-Modified` alongside `onPage`'s `Cache-Control: no-cache`; a live conditional GET returned a bodyless `304`. Revalidation is already cheap — no change needed. | Confirmed |

**Design impact — item 2 only.** The We3D player is a large WASM binary and
`WebAssembly.instantiateStreaming` rejects a response without
`application/wasm`. Serving the player from the module therefore does not work
as-is. Three options, in preference order:

1. **Special-case the MIME in `We3dModWeb.onPage`** — the fix lives in our own
   module, ships with the pod, and survives FIN upgrades. **Preferred.**
2. Add `wasm=application/wasm` to FIN's `ext2mime.props` — modifies the FIN
   install itself, so it must be redone on every upgrade and on every new site.
3. Patch the player to use non-streaming `WebAssembly.instantiate()` — requires
   changing emscripten-generated code we do not own. Rejected.

Items 1, 3 and 4 support the same-origin plan unchanged. **Still open:** `eval`
was verified with an account that turned out to be admin, so non-admin
reachability rests on source reading rather than a live test. Confirm with a
non-admin account before the configurator relies on it.

## Notes

Version control was initialised at the `siemens-event` level on 2026-07-20,
covering both `fin-we3d-frontend` and `fin-we3d-module`. The We3D release
package (`engine/`, `player/`), the exported scene (`assets/*.vpk`) and the
FIN database dump are gitignored as regenerable; restore steps are in
`WEB-README.md`. This work happens on `feat/datacenter-bms-foundation`.
