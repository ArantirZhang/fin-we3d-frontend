# Scene Bindings — author westack → vlk property bindings from the Live page

**Date:** 2026-07-22
**Status:** Design (awaiting review)
**Repo:** `projects/siemens-event/fin-we3d-frontend` (single repo — no westack-node change)

## Goal

Let an operator, from the **Live** page, bind a **westack entity value** to a **vlk
scene property** and have the value driven into the scene live. Concretely: a Rack's
*Return Air Temp* (a westack value node) → an `AirVent`'s `temperature` property, so the
airflow visualization reflects real data.

A gear button in the Live toolbar opens a **Scene Bindings** modal with two panes — the
westack entity tree (source) and the vlk scene tree + property (target) — plus a list of
existing bindings. A binding engine subscribes each source value and writes the target
property via `we3dSetEntityProperty` on every update.

## Context (what already exists)

- **Live page** (`src/modules/Live.tsx`) — 3D scene / 2D plan of the hall, with a
  `Module` `actions` toolbar slot (where the gear button goes).
- **we3d SDK** (`src/we3d/capi.ts`) — `we3dSetEntityProperty(name, key, value)` is the
  write primitive; `we3dEntityChildren(name?)` / `we3dEntityProperties(name)` browse the
  scene tree; `we3dBridgeReady()` reports whether the bridge is up.
- **`EntityTreePanel`** (`src/we3d/EntityTreePanel.tsx`) — a lazy vlk-scene tree with a
  read-only property view. Its tree/property rendering is reused for the target pane.
- **`server.ts`** — a static Bun file server (no backend proxy today).
- **No westack API client, no Modal primitive** (`src/ui/prim.tsx`) exist yet.
- Data source of a binding is the **westack entity graph** (e.g. the DataCenter: 278
  entities, 204 live `boundTo` values imported 2026-07-22). This app currently reads FIN
  via `finstack.eval` + a mock; the binding feature adds a **separate** westack data path.

## Decisions (locked with the user)

1. **Value handling:** raw value, with optional per-binding `round`/`scale`/`offset`. The
   written property value is a bare numeric string (e.g. `"36.7"`). `unit` is UI-only,
   never written into the property.
2. **Persistence:** store all bindings as JSON on **one westack entity** (`we3dBindings`
   marker), via the existing `/api/entities` API. No westack-node change.
3. **Connection:** the browser calls **same-origin `/westack/*`**, proxied by `server.ts`
   to the westack base URL with a server-side token. No CORS, token never reaches the client.
4. **Scope:** full feature, end-to-end, with live polling.

## Architecture & data flow

```
                    author (modal)                          drive (engine)
 westack tree ──pick──►┐                       ┌── poll wsValue(src) every ~3s
 vlk tree+prop ─pick──►┤ DataBinding ──save──► westack entity (we3dBindings)
                       └──────────────┘         │
                                                └─ load ─► useSceneBindings ─►
                                                   format(raw) ─► we3dSetEntityProperty(
                                                       target.entity, target.property, str)
                                                       ─► scene property updates live
```

All westack traffic is same-origin `GET/POST/PUT /westack/api/...`, forwarded by `server.ts`.

## Components

### 1. westack proxy — `server.ts` (modified)

Add a `/westack/` branch to the existing `fetch` handler, **before** the 404. Forward
`/westack/<rest>` → `${WESTACK_URL}/<rest>`, method + body passed through, injecting
`Authorization: Bearer ${WESTACK_TOKEN}`. Stream the upstream response back (status +
`content-type`). Reject if `WESTACK_TOKEN` is unset (503 with a clear message) rather than
proxying unauthenticated.

- Env: `WESTACK_URL` (default `http://localhost:4000`), `WESTACK_TOKEN` (required; a
  **knowledge:write** `wat_` token — covers reading the tree and writing the config entity).
- Only forwards `/westack/api/...`; any other subpath 404s (don't become an open relay).
- Methods forwarded: `GET`, `POST`, `PUT` (enough for tree read + config entity CRUD).

### 2. westack client — `src/we3d/westack.ts` (new)

Typed, dependency-free helpers over the proxy. All return parsed JSON or throw on non-2xx.

```ts
type WsEntity = { id: string; name: string; markers: string[]; properties: Record<string, unknown> };
type WsRow    = { id: string; name: string; dis?: string; markers: string[]; hasValue: boolean; hasChildren: boolean };

wsRoots(): Promise<WsRow[]>                 // GET /westack/api/entities/-/entities (top level)
wsChildren(id: string): Promise<WsRow[]>    // GET /westack/api/entities/:id/children
wsEntity(id: string): Promise<WsEntity>     // GET /westack/api/entities/:id
wsValue(id: string): Promise<number|string|boolean|null>  // GET /westack/api/entities/:id/value → decoded value
loadBindings(): Promise<DataBinding[]>      // read the config entity's bindings JSON
saveBindings(list: DataBinding[]): Promise<void>          // upsert the config entity
```

`hasValue` = `properties.value !== undefined`; `hasChildren` from the children endpoint's
shape. The config entity is found via `GET /westack/api/entities?marker=we3dBindings`;
if absent, `POST /westack/api/entities { name:'we3d-scene-bindings', markers:['we3dBindings'],
properties:{ bindings:'[]' } }`. `saveBindings` PUTs `{ properties:{ bindings: JSON } }`
(the plan verifies whether westack merges or replaces the property bag and sends the whole
bag if it replaces).

### 3. Binding model + format — `src/we3d/dataBinding.ts` (new)

```ts
export type DataBinding = {
  id: string;                                   // crypto.randomUUID()
  src: { entityId: string; label: string };     // westack value entity + a display label
  target: { entity: string; property: string }; // vlk entity name + property key
  format?: { round?: number; scale?: number; offset?: number; unit?: string };
  enabled: boolean;
};

// raw → numeric string written to the vlk property. unit is NOT appended.
export function formatValue(raw: unknown, fmt?: DataBinding["format"]): string | null;
```

`formatValue` returns `null` for non-finite/absent input (the engine then skips the write,
so a stale scene value is left rather than writing `"NaN"`). Numeric path only in v1;
non-numeric values pass through as `String(raw)`.

### 4. Live engine — `src/we3d/useSceneBindings.ts` (new hook)

Mounted by the Live module so bindings drive the scene whether or not the modal is open.

- Loads bindings on mount (and exposes a `reload()` the modal calls after save).
- Every `intervalMs` (default 3000), for each `enabled` binding: `wsValue(src.entityId)`
  → `formatValue` → `we3dSetEntityProperty(target.entity, target.property, str)`.
- Guards `we3dBridgeReady()` before writing; retries the initial load briefly (same
  startup-race pattern `EntityTreePanel` uses).
- Per-binding failures are contained and surfaced to the modal (last-error per binding),
  never thrown into render. A single dropped poll leaves the last good value in the scene.
- **Scale caveat (logged, not silent):** v1 polls one request per binding. Fine for tens
  of bindings; the WS push path (Phase 2) replaces polling for larger sets.

### 5. Modal + primitive — `src/we3d/BindingModal.tsx` (new), `Modal` in `src/ui/prim.tsx` (new)

- **`Modal`** — a minimal overlay primitive (backdrop, centered panel, Esc/backdrop close,
  focus trap) styled with the existing design tokens. Added to `ui/prim.tsx` since none exists.
- **Left pane (source):** lazy westack tree via `wsRoots`/`wsChildren`; value nodes show
  their live value; selecting a value node sets the binding source.
- **Right pane (target):** the vlk scene tree (reuse `EntityTreePanel`'s tree/property
  rendering, extracted into a shared inner component with an `onPickProperty(entity, key)`
  callback); selecting an entity lists its properties (`we3dEntityProperties`), and clicking
  one sets the binding target.
- **Compose row:** source label · target `entity.property` · optional `round`/`scale`/
  `offset`/`unit` fields · live preview (`36.7 → temperature = "36.7"`) · **Bind** button.
- **Bindings list:** each row shows source label, target, live value, enable/disable toggle,
  and remove. Edits call `saveBindings` then `reload()`.

### 6. Live page wiring — `src/modules/Live.tsx` (modified)

- Add a gear button (`Chip`) to the `Module` `actions` toolbar, opening the modal.
- Mount `useSceneBindings()` (in the scene branch) so bindings apply on load.
- **Gating:** the gear is shown to users with config capability via `src/dc/identity.ts`
  (mirrors the westack access model); in the current mock-identity build it defaults to
  visible. Final gate confirmed in the plan.

## Testing

Following the project's `bun:test` + `@testing-library/react` convention:

- `dataBinding.test.ts` — `formatValue`: round/scale/offset, null/NaN → null, string
  pass-through. **Intent:** a bad reading never writes a garbage property value.
- `westack.test.ts` — client over a stubbed `fetch`: URL/method shapes, config-entity
  find-or-create, save round-trip. **Intent:** the app never talks to westack directly,
  only through `/westack/*`.
- `useSceneBindings.test.tsx` — stub `capi` + `wsValue`; assert a change writes the right
  property, a `null` value skips the write, disabled bindings never write, bridge-down
  never writes. **Intent:** the engine's contract with the scene.
- `BindingModal.test.tsx` — author a binding end-to-end against stubs; assert save shape.
- `server.ts` proxy — a small integration test: `/westack/api/...` forwards with the token
  header; non-`/api` subpaths 404; missing token → 503.

## Phasing (single feature, sequenced in the plan)

1. Proxy (`server.ts`) + `westack.ts` client (+ tests).
2. `dataBinding.ts` model/format (+ tests).
3. `useSceneBindings.ts` engine (+ tests).
4. `Modal` primitive + extract the reusable vlk tree from `EntityTreePanel`.
5. `BindingModal.tsx` (+ tests).
6. Live page wiring (gear + engine mount).

## Open items / risks

- **Property write shape:** some vlk properties want non-scalar strings (e.g.
  `Vec3(...)`/`Vec4(...)`). v1 targets scalar numeric properties (temperature, speed);
  a transform-expression mode (thresholds → color) is explicitly deferred (the user chose
  raw+format). The property picker shows current values so the operator can see the shape.
- **Config-entity property merge vs replace** on `PUT /api/entities/:id` — the plan pins
  this and sends the whole property bag if writes replace.
- **Token scope:** `WESTACK_TOKEN` must be knowledge:write (tree read + config-entity CRUD).
  A read-only token silently breaks save; the proxy/save surfaces the 403 rather than
  swallowing it.
- **Poll vs WS:** v1 polls; Phase 2 proxies westack's per-entity WS (`/ws`) for push. Out
  of scope here, noted so the engine's interface (`reload()` + interval) stays WS-swappable.
