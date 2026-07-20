# we3dExt v2 — TS mixin + editor page, built from fin-we3d-frontend

Date: 2026-07-19
Status: approved (design approved in-session; full parity, editor UI gated on
editMode with a panel show/hide toggle, new player release replaces the old
pod bundle)

## Goal

Modernize the we3dExt FIN pod's 3D viewer:

1. Replace the old we3d web release + the mixin's hand-rolled srcdoc bootstrap
   with the new 2026-07-19 We3D release (`We3D_ra.html` player, `WE3D_CAPI`).
2. Re-author `res/js/we3dViewer-mixin.js` in TypeScript with **full feature
   parity**, developed in `fin-we3d-frontend` and built into the pod.
3. Add an **editor page** (React) that hosts the player and, in edit mode,
   shows an entities/properties panel (with a show/hide toggle button) and a
   fullscreen button.

## Architecture

Three same-origin layers:

```
FIN Graphic Builder / runtime page
└─ mixin  (we3dExt/res/js/we3dViewer-mixin.js — BUILT from TS, same UMD contract)
   └─ iframe: editor page  (we3dExt/res/web/editor/ — built React app)
      └─ iframe: player  (we3dExt/res/web/we3d/Vlk/bin/web-js/We3D_ra.html?OpenFile=…)
```

Load-bearing fact: `We3D_ra.js` derives `baseUrl` from `location.pathname` —
when the path contains `/bin/web-js` the base is the release root, so serving
the player at the pod's existing `res/web/we3d/Vlk/bin/web-js/` layout makes
all engine-data fetches (`<base>/niLang/data/…`, `<base>/Vlk/data/…`) resolve
to paths the pod already serves (resDirs already list them). The old mixin's
srcdoc bootstrap (Module config, FS manifest preload, NIAPP proxy stub, JSCC
input wiring, pointer-lock) is all built into the new player and is deleted.

## Components

### 1. Player release swap (`we3dExt/res/web/we3d/`)

- Copy `fin-we3d-frontend/player/We3D_ra.{html,js,wasm}` →
  `res/web/we3d/Vlk/bin/web-js/` (replace old files).
- Copy `fin-we3d-frontend/engine/niLang/data`, `engine/Vlk/data` →
  `res/web/we3d/{niLang,Vlk}/data` (replace).
- Delete `res/web/we3d/data-manifest.json` (only the srcdoc bootstrap used it).
- No `build.fan` change needed for this part (tree shape is identical).

### 2. Shared TS lib (`fin-we3d-frontend/src/we3d/`)

The actual "port the mixin to TS" target — FIN-agnostic:

- `protocol.ts` — message types both directions (`{action, params}` into the
  player, `{cmd, data}` out: `onstartup`, `loading_finished`, `equip_click`,
  `ctrl_change`, `equip_move_saved`), `EntityRow`, `EntityProperty`, and the
  equip-binding model (`EquipBinding`, `PointBinding`, `ColorBinding`,
  `GroupBinding`, `CtrlBinding`).
- `capi.ts` — typed `WE3D_CAPI` accessor generalized from today's
  `src/we3d.ts` (lazy `EntityChildren` explorer, `EntityProperties`,
  `EntitySetEnabled`, `EntitySetProperty`, `EntitySendMessage`).
- `bindings.ts` — pure functions ported from the mixin: `parseStateRule`,
  `scrubRefs`, `toAxonLiteral`. Unit-tested with `bun test`.

The existing Siemens event page (`src/App.tsx`, `EntityTreePanel.tsx`,
`FloorPanel.tsx`) migrates to import from this lib; no behavior change.

### 3. Editor page (`fin-we3d-frontend/src/editor/` → `we3dExt/res/web/editor/`)

- Entry `src/editor/index.html` + `EditorApp.tsx`; also served at `/editor`
  by the Bun dev server for HMR development.
- Query params: `open=<vpk url>` (required), `edit=0|1` (initial edit mode),
  `player=<player html url>` (default `../we3d/Vlk/bin/web-js/We3D_ra.html`
  relative to the editor page; dev server passes `/niLang/We3D_ra.html`).
- **Transparent relay**: `{action,params}` messages from the parent are
  forwarded to the player iframe; `{cmd,…}` messages from the player are
  forwarded to the parent. The mixin's binding fan-out and the scene's
  equip events pass through unchanged.
- Control messages (consumed, not relayed): `{we3d:"set_edit_mode", value}`.
- **Edit-mode UI** (visible only when edit mode is on):
  - toolbar with an **Entities** toggle (shows/hides the panel) and a
    **fullscreen** button (`requestFullscreen()` on the editor page root, so
    scene + panels fullscreen together; button flips to exit state on
    `fullscreenchange`).
  - entities/properties panel: lazy tree via `EntityChildren` (roots → expand
    per node), per-row enable/disable dot, click row → properties table via
    `EntityProperties` (reuses the existing `EntityTreePanel` component,
    moved/parameterized to the shared lib or editor dir).
- Player boot race: same retry pattern as today (`EntityGetChildren` cwrap'd
  only after `Initialize()`; poll briefly after `onstartup`).
- Failure UX: 30 s "still loading" hint like the event page veil.

### 4. TS mixin (`fin-we3d-frontend/src/pod/mixin.ts` → `we3dExt/res/js/we3dViewer-mixin.js`)

Built as an iife bundle whose top-level side effect performs the same UMD
dance as today (global name `"we3dViewer-mixin.js"`), exporting the mixin
object `{name: "we3dExt::we3dEmbed", displayName, proto}` — `components.json`
stays unchanged.

Keeps (full parity):
- preflight-safe property descriptors for `vpkFileRef`, `vpkPath`, `editMode`,
  `tag`, `equipBindingsJson` (+ `propertyChanged`, `dispatchChangeEvent`).
- vpk resolution: `we3dVpkUrl(@ref)` via `finstack.eval`, `_normalizeVpkUrl`
  fallback for `vpkPath`, `findPodBase()` sniffing.
- `.vpk` upload prompt (`we3dUploadVpk` axon, base64, 256 MB cap).
- 1 Hz `readById(...)->curVal` polling subscriptions; rAF-batched
  `EntitySetProperty` queue; `equips_panel.editable` on editMode.
- inbound handlers: `equip_click` (CustomEvent `cm:we3d:select` +
  `we3dKnowledgeUrl` → `cm:we3d:knowledge`), `ctrl_change`
  (`we3dPointWrite`), `equip_move_saved` (`we3dPersistPosition`).
- Builder detection + transparent shield; `disposeMixinView` teardown.
- Haystack grid scalar extraction (`_extractScalar`, `_unwrapHaystackValue`).

Changes:
- `_mountIframe` now points at the editor page:
  `<podBase>res/web/editor/index.html?open=…&edit=…` with
  `allow="fullscreen"`; no srcdoc, no manifest fetch.
- `editMode` setter additionally posts `{we3d:"set_edit_mode", value}` to the
  editor page (live flip without reload).
- Custom loading overlay dropped — the player's built-in spinner covers it.
- `fin.d.ts` ambient types for `finstack`, the mixin controller surface
  (`view`, `dispatchChangeEvent`), and the Builder DOM probes.

### 5. Build script (`fin-we3d-frontend/scripts/build-pod.ts`, `bun run build:pod`)

- `Bun.build` mixin: entry `src/pod/mixin.ts`, target browser, single-file
  output → `we3dExt/res/js/we3dViewer-mixin.js`.
- `Bun.build` editor page: HTML entry `src/editor/index.html` →
  `we3dExt/res/web/editor/` with relative asset paths (must load under any
  pod URL prefix — `/finPod/`, `/pod/`, …).
- Sync player release (component 1) — copy + delete obsolete files.
- Sanity check: warn if `build.fan` `resDirs` is missing any dir the output
  tree contains.
- Pod path configurable: `WE3DEXT_DIR` env, default
  `../../we3dExt` relative to the repo.

### 6. Pod edits (`we3dExt/`)

- `build.fan`: add `res/web/editor/` to `resDirs`.
- `components.json`, `res/components/**` (old Ractive path): untouched.

## Error handling

- Editor page with no `open` param → centered message (mirrors the mixin's
  upload-prompt flow which only mounts the page once a vpk URL resolves).
- Player message relay validates `event.source` (player frame vs parent) and
  same-origin (accepting `"null"` for opaque origins is no longer needed —
  no srcdoc anywhere).
- Mixin keeps its existing guard behavior on axon failures (log + fallback).

## Testing

- `bun test`: `bindings.ts` (parseStateRule shapes incl. nested Vec4 commas,
  scrubRefs whitespace-in-@ref cases, toAxonLiteral).
- Manual dev pass: `/editor?open=/Siemens_138.vpk&edit=1` — tree lazy-expand,
  props view, enable/disable, panel toggle, fullscreen enter/exit, relay
  round-trip (post `EntitySetProperty` from console, observe scene).
- `bun run build:pod` then FIN smoke test on a FIN instance (user-run; not
  automatable here): component drops, scene loads, editMode flip shows panel,
  bindings still write.

## Out of scope

- Replacing 1 Hz polling with a watch/push API.
- The old Ractive `init.js` component path.
- New scene-side features (the `equips_panel` etc. are authored in levels).

## Trade-offs noted

- Pod frontend source lives in the siemens-event repo (user's choice);
  `build-pod.ts` reaches over via `WE3DEXT_DIR`. Neither directory is a git
  repo today, so no commits — flagged for later.
