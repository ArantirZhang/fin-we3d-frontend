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
