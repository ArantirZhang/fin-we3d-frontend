# we3dExt v2 (TS mixin + editor page) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace we3dExt's old web player + hand-rolled srcdoc mixin with the new 2026-07-19 We3D release, a TypeScript mixin (full parity), and a React editor page (entities/properties panel + fullscreen), all built from fin-we3d-frontend into the pod.

**Architecture:** Three same-origin layers: FIN page → mixin iframe (editor page at `we3dExt/res/web/editor/`) → player iframe (`we3dExt/res/web/we3d/Vlk/bin/web-js/We3D_ra.html?OpenFile=…`). The editor page transparently relays `{action,params}` down and `{cmd,…}` up, so the mixin's binding fan-out and scene events are unchanged. Player path derivation (`/bin/web-js` in pathname → baseUrl = release root) makes the pod's existing `res/web/we3d/` layout work with zero server changes.

**Tech Stack:** Bun 1.3.13 (`Bun.build` iife + HTML entrypoints, `bun test`), React 19, TypeScript 5.8 strict. Spec: `docs/superpowers/specs/2026-07-19-we3d-editor-pod-design.md`.

## Global Constraints

- Repo root: `/Users/arantir/workspace/projects/siemens-event/fin-we3d-frontend` (all relative paths below are from here).
- Pod root: `/Users/arantir/workspace/projects/we3dExt` (build script env override: `WE3DEXT_DIR`, default `../../we3dExt`).
- **Neither directory is a git repository.** All "Commit" steps are replaced by "Checkpoint" steps: run the stated verification and record the result. Task 5 makes a tar backup of the pod files being replaced before overwriting anything.
- Mixin public contract is frozen: UMD global name `"we3dViewer-mixin.js"`, mixin name `we3dExt::we3dEmbed`, properties `vpkFileRef`, `vpkPath`, `editMode`, `tag`, `equipBindingsJson`. `components.json` must not change.
- Player iframe element id is `we3d-frame` (`WE3D_FRAME_ID`) in both the event page and the editor page.
- FIN axon functions used verbatim: `we3dVpkUrl`, `we3dUploadVpk`, `we3dPointWrite`, `we3dPersistPosition`, `we3dKnowledgeUrl`, `readById(...)->curVal`.
- TypeScript: `bunx tsc --noEmit` must pass after every task (tsconfig `include` already covers `src/**` + `server.ts`).
- `verbatimModuleSyntax` is on: type-only imports must use `import type`.

## File Structure (final)

```
src/
  we3d/                       shared, FIN-agnostic lib (the mixin's TS port target)
    capi.ts                   moved from src/we3d.ts (typed WE3D_CAPI bridge) — content unchanged
    protocol.ts               NEW message-envelope + equip-binding model types
    bindings.ts               NEW pure functions: parseStateRule, scrubRefs, toAxonLiteral
    bindings.test.ts          NEW bun tests
    EntityTreePanel.tsx       moved from src/EntityTreePanel.tsx (+ css import line)
    entity-panel.css          NEW — .etp* rules extracted from src/styles.css
  editor/
    index.html                NEW editor page entry
    editor.tsx                NEW bootstrap (createRoot, fonts, css)
    EditorApp.tsx             NEW player iframe + relay + toolbar + panel
    editor.css                NEW page styles (vars, stage, toolbar)
  pod/
    fin.d.ts                  NEW ambient types (finstack, mixin controller env)
    we3dViewer-mixin.ts       NEW full-parity TS mixin (source of we3dExt/res/js/we3dViewer-mixin.js)
  App.tsx                     import paths updated
  FloorPanel.tsx              import path updated
  styles.css                  .etp* block removed
  we3d.ts                     DELETED (moved to src/we3d/capi.ts)
scripts/
  build-pod.ts                NEW builds mixin + editor into the pod, syncs player release
server.ts                     add /editor route
package.json                  add test / typecheck / build:pod scripts
we3dExt/build.fan             add res/web/editor/ to resDirs
```

---

### Task 1: Shared bindings lib (pure functions, TDD)

**Files:**
- Create: `src/we3d/bindings.ts`
- Test: `src/we3d/bindings.test.ts`
- Modify: `package.json` (scripts)

**Interfaces:**
- Consumes: nothing.
- Produces (used by Task 4's mixin):
  - `parseStateRule(rule: string): { ref: string; map: Record<string, string> } | null`
  - `scrubRefs(node: unknown): void` (mutates in place)
  - `toAxonLiteral(v: unknown): string`

- [ ] **Step 1: Add scripts to package.json**

In `package.json`, extend `"scripts"`:

```json
"scripts": {
  "dev": "bun --hot server.ts",
  "start": "NODE_ENV=production bun server.ts",
  "test": "bun test",
  "typecheck": "bunx tsc --noEmit",
  "build:pod": "bun scripts/build-pod.ts"
}
```

- [ ] **Step 2: Write the failing tests**

Create `src/we3d/bindings.test.ts`:

```ts
import { describe, expect, test } from "bun:test";

import { parseStateRule, scrubRefs, toAxonLiteral } from "./bindings";

describe("parseStateRule", () => {
  test("parses a two-state rule, keeping commas inside Vec4", () => {
    const r = parseStateRule(
      "state(@site.eq.alarm, true->Vec4(1,0,0,1), false->Vec4(0.1,0.5,1,1))",
    );
    expect(r).toEqual({
      ref: "@site.eq.alarm",
      map: { true: "Vec4(1,0,0,1)", false: "Vec4(0.1,0.5,1,1)" },
    });
  });

  test("parses a _default fallback entry", () => {
    const r = parseStateRule("state(@p, 1->Vec4(0,1,0,1), _default->Vec4(0,0,0,1))");
    expect(r?.map._default).toBe("Vec4(0,0,0,1)");
  });

  test("returns null for a non-state rule", () => {
    expect(parseStateRule("colorOf(@p)")).toBeNull();
  });

  test("skips segments without an arrow", () => {
    const r = parseStateRule("state(@p, junk, on->Vec4(1,1,1,1))");
    expect(r?.map).toEqual({ on: "Vec4(1,1,1,1)" });
  });
});

describe("scrubRefs", () => {
  test("strips whitespace inside @ref strings, recursively", () => {
    const node = { a: "@ref 1", nested: [{ b: "@x\n  y" }], plain: "keep me" };
    scrubRefs(node);
    expect(node.a).toBe("@ref1");
    expect(node.nested[0].b).toBe("@xy");
    expect(node.plain).toBe("keep me");
  });

  test("scrubs refs embedded in rule strings only", () => {
    const node = { rule: "state(@site .eq .alarm, true->Vec4(1,0,0,1))" };
    scrubRefs(node);
    expect(node.rule).toBe("state(@site.eq.alarm, true->Vec4(1,0,0,1))");
  });

  test("tolerates null / non-object input", () => {
    expect(() => scrubRefs(null)).not.toThrow();
    expect(() => scrubRefs("x")).not.toThrow();
  });
});

describe("toAxonLiteral", () => {
  test("booleans, null, numbers, strings", () => {
    expect(toAxonLiteral(true)).toBe("true");
    expect(toAxonLiteral(false)).toBe("false");
    expect(toAxonLiteral(null)).toBe("null");
    expect(toAxonLiteral(undefined)).toBe("null");
    expect(toAxonLiteral(42.5)).toBe("42.5");
    expect(toAxonLiteral('he said "hi"')).toBe(JSON.stringify('he said "hi"'));
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `bun test src/we3d/bindings.test.ts`
Expected: FAIL — `Cannot find module './bindings'`.

- [ ] **Step 4: Implement `src/we3d/bindings.ts`**

Direct port of the three helpers at the bottom of the old mixin (`we3dExt/res/js/we3dViewer-mixin.js:1537-1587`), typed:

```ts
// Pure helpers shared by the FIN pod mixin and (potentially) the pages.
// Ported unchanged from we3dExt/res/js/we3dViewer-mixin.js — behavior is
// contractual (FIN view-recs in the field depend on it).

export type StateRule = { ref: string; map: Record<string, string> };

// FIN's view-rec serializer can inject whitespace into long string
// properties. Strip internal whitespace from any string that looks like a
// Haystack Ref (starts with "@"), plus refs embedded inside state(...) rules.
export function scrubRefs(node: unknown): void {
  if (node == null) return;
  if (Array.isArray(node)) {
    node.forEach(scrubRefs);
    return;
  }
  if (typeof node !== "object") return;
  const obj = node as Record<string, unknown>;
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (typeof v === "string") {
      if (v.charAt(0) === "@") {
        obj[k] = v.replace(/\s+/g, "");
      } else if (k === "rule" && v.indexOf("@") !== -1) {
        obj[k] = v.replace(/@[^,)\s]*(?:\s+[^,)\s]*)+/g, (m) => m.replace(/\s+/g, ""));
      }
    } else if (v && typeof v === "object") {
      scrubRefs(v);
    }
  }
}

export function toAxonLiteral(v: unknown): string {
  if (v === true) return "true";
  if (v === false) return "false";
  if (v == null) return "null";
  if (typeof v === "number") return String(v);
  return JSON.stringify(String(v));
}

// "state(@ref, true->Vec4(...), false->Vec4(...))" → { ref, map }.
// Splits on depth-0 commas only, so Vec4(1,0,0,1) stays intact.
export function parseStateRule(rule: string): StateRule | null {
  const m = String(rule).match(/^state\(\s*(@\S+?)\s*,\s*(.+)\)\s*$/);
  if (!m) return null;
  const ref = m[1];
  const body = m[2];
  const map: Record<string, string> = {};
  let depth = 0;
  let start = 0;
  const segs: string[] = [];
  for (let i = 0; i < body.length; i++) {
    const c = body.charAt(i);
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      segs.push(body.slice(start, i));
      start = i + 1;
    }
  }
  segs.push(body.slice(start));
  for (const seg of segs) {
    const idx = seg.indexOf("->");
    if (idx < 0) continue;
    const k = seg.slice(0, idx).trim();
    const v = seg.slice(idx + 2).trim();
    if (k && v) map[k] = v;
  }
  return { ref, map };
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `bun test src/we3d/bindings.test.ts`
Expected: PASS (9 tests).

- [ ] **Step 6: Checkpoint**

Run: `bunx tsc --noEmit` → no errors. Record: bindings lib done, 9/9 tests green.

---

### Task 2: Shared lib restructure (capi move, panel move, CSS extraction)

**Files:**
- Move: `src/we3d.ts` → `src/we3d/capi.ts` (content unchanged)
- Move: `src/EntityTreePanel.tsx` → `src/we3d/EntityTreePanel.tsx` (two-line change)
- Create: `src/we3d/protocol.ts`, `src/we3d/entity-panel.css`
- Modify: `src/App.tsx:3-5`, `src/FloorPanel.tsx:3-7`, `src/styles.css` (delete `.etp` block)

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces (used by Tasks 3 & 4):
  - `src/we3d/capi.ts`: `WE3D_FRAME_ID = "we3d-frame"`, `we3dCall`, `we3dEntityChildren`, `we3dEntityProperties`, `we3dSetEntityEnabled`, `we3dSetEntityProperty`, `we3dSendEntityMessage`, `type EntityRow`, `type EntityProperty` — signatures exactly as in today's `src/we3d.ts`.
  - `src/we3d/protocol.ts`: types below, notably `SET_EDIT_MODE` / `SetEditModeMsg` and `EquipBinding`.
  - `src/we3d/EntityTreePanel.tsx`: `EntityTreePanel({ live }: { live: boolean })`.

- [ ] **Step 1: Move the capi module**

```bash
mkdir -p src/we3d && mv src/we3d.ts src/we3d/capi.ts
```

Content stays byte-identical.

- [ ] **Step 2: Create `src/we3d/protocol.ts`**

```ts
// Message envelopes and the equip-binding model shared by the FIN mixin,
// the editor page relay, and (server-side) the model.json examples.

// Parent → player (relayed verbatim by the editor page): a WE3D_CAPI call.
export type PlayerAction = { action: string; params: unknown[] };

// Player → parent (relayed verbatim by the editor page). Known cmds:
// "onstartup" plus whatever the level posts via NotifyHostWindow
// ("equip_click", "ctrl_change", "equip_move_saved", ...).
export type PlayerEvent = { cmd: string; data?: Record<string, unknown> };

// Mixin → editor page control message (consumed by the page, not relayed).
export const SET_EDIT_MODE = "set_edit_mode";
export type SetEditModeMsg = { we3d: typeof SET_EDIT_MODE; value: boolean };

// equipBindingsJson model (see we3dExt/res/components/we3dViewer/model.json).
export type PointBinding = {
  name: string;
  ref: string;
  kind?: string;
  unit?: string;
  format?: string;
};
export type ColorBinding = { rule: string };
export type GroupBinding = { group: string; binding: string; ref: string; kind?: string };
export type CtrlBinding = { ref: string; writeOnClick?: boolean };
export type EquipBinding = {
  equipId: string;
  equipRef: string;
  points?: PointBinding[];
  colorBinding?: ColorBinding;
  groupBindings?: GroupBinding[];
  ctrlBinding?: CtrlBinding;
};
```

- [ ] **Step 3: Extract the panel CSS**

Cut the entity-tree block from `src/styles.css` — everything from the line
`/* ---- entity tree panel (lazy explorer, right side) ---- */` (line 208) up to but **not** including
`/* ---- boot veil, fades out on the player's onstartup message ---- */` (line 483) — and paste it verbatim into a new file `src/we3d/entity-panel.css`, with this header comment prepended:

```css
/* Entity tree panel (.etp*). Extracted from the event page's styles.css so
 * the editor page can reuse it. Relies on the host page defining these
 * custom properties on :root — --petrol, --ink, --font-mono. */
```

`src/styles.css` afterwards jumps straight from the `.flp-all` rule block to the boot-veil comment.

- [ ] **Step 4: Move the panel component**

```bash
mv src/EntityTreePanel.tsx src/we3d/EntityTreePanel.tsx
```

Then edit its imports (top of file): change `from "./we3d"` to `from "./capi"` and add the CSS import:

```ts
import "./entity-panel.css";

import {
  we3dEntityChildren,
  we3dEntityProperties,
  we3dSetEntityEnabled,
  type EntityProperty,
  type EntityRow,
} from "./capi";
```

No other changes to the component.

- [ ] **Step 5: Update the two consumer pages**

`src/App.tsx` imports become:

```ts
import { EntityTreePanel } from "./we3d/EntityTreePanel";
import { FloorPanel } from "./FloorPanel";
import { WE3D_FRAME_ID } from "./we3d/capi";
```

`src/FloorPanel.tsx` import becomes:

```ts
import {
  we3dEntityChildren,
  we3dSendEntityMessage,
  we3dSetEntityProperty,
} from "./we3d/capi";
```

- [ ] **Step 6: Verify — typecheck + bundle + tests**

```bash
bunx tsc --noEmit
bun test
bun build src/index.html --outdir /private/tmp/claude-501/-Users-arantir-workspace-projects-we3dExt/114443c5-496f-4a79-b06e-6ccf5ea5dbd4/scratchpad/event-page-check
```

Expected: no type errors, tests green, bundle succeeds. Then start `bun run dev` and load `http://localhost:9902/` in the browser: the event page must look and behave exactly as before (scene, floors, Entities panel with styling intact).

- [ ] **Step 7: Checkpoint**

Record: shared lib in place; event page regression-checked.

---

### Task 3: Editor page + dev route

**Files:**
- Create: `src/editor/index.html`, `src/editor/editor.tsx`, `src/editor/EditorApp.tsx`, `src/editor/editor.css`
- Modify: `server.ts:27` (import) and `server.ts:97-99` (routes)

**Interfaces:**
- Consumes: `WE3D_FRAME_ID` from `src/we3d/capi.ts`; `EntityTreePanel` from `src/we3d/EntityTreePanel.tsx`; `SET_EDIT_MODE` from `src/we3d/protocol.ts`.
- Produces (used by Task 4's mixin): the page URL contract —
  `index.html?open=<vpk url>&edit=0|1[&player=<player html url>]`; consumes `{we3d:"set_edit_mode", value}` messages; relays `{action,params}` down / `{cmd,…}` up.

- [ ] **Step 1: Create `src/editor/index.html`**

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>We3D Editor</title>
    <script type="module" src="./editor.tsx"></script>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
```

- [ ] **Step 2: Create `src/editor/editor.tsx`**

```tsx
import { createRoot } from "react-dom/client";

import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./editor.css";
import { EditorApp } from "./EditorApp";

createRoot(document.getElementById("root")!).render(<EditorApp />);
```

- [ ] **Step 3: Create `src/editor/EditorApp.tsx`**

```tsx
import { useCallback, useEffect, useMemo, useState } from "react";

import { WE3D_FRAME_ID } from "../we3d/capi";
import { EntityTreePanel } from "../we3d/EntityTreePanel";
import { SET_EDIT_MODE } from "../we3d/protocol";

// Player URL: explicit ?player= wins; on the dev server (/editor route) the
// player is mounted at /niLang/; in the pod the page sits at
// <pod>/res/web/editor/index.html so the release-layout player is a sibling
// tree away (its /bin/web-js pathname makes the engine self-derive baseUrl).
function sceneUrl(params: URLSearchParams): string | null {
  const open = params.get("open");
  if (!open) return null;
  const base =
    params.get("player") ??
    (location.pathname.startsWith("/editor")
      ? "/niLang/We3D_ra.html"
      : "../we3d/Vlk/bin/web-js/We3D_ra.html");
  return `${base}${base.includes("?") ? "&" : "?"}OpenFile=${encodeURIComponent(open)}`;
}

export function EditorApp() {
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const src = useMemo(() => sceneUrl(params), [params]);
  const [live, setLive] = useState(false);
  const [edit, setEdit] = useState(params.get("edit") === "1");
  const [panelOpen, setPanelOpen] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);

  // Relay: player events up to the embedding page (the FIN mixin), parent
  // {action,params} calls down to the player. {we3d:...} control messages
  // are consumed here and NOT relayed.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin) return;
      const frame = document.getElementById(WE3D_FRAME_ID) as HTMLIFrameElement | null;
      const player = frame?.contentWindow ?? null;
      const parent = window.parent !== window ? window.parent : null;
      if (player && e.source === player) {
        if (e.data?.cmd === "onstartup") setLive(true);
        parent?.postMessage(e.data, location.origin);
      } else if (parent && e.source === parent) {
        const d = e.data ?? {};
        if (d.we3d === SET_EDIT_MODE) setEdit(!!d.value);
        else if (d.action) player?.postMessage(d, location.origin);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Fullscreens the whole editor document (scene + panels). Inside the FIN
  // mixin this needs allow="fullscreen" on the embedding iframe.
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen();
  }, []);

  if (!src) {
    return <div className="ed-empty">No scene. Open with ?open=&lt;vpk url&gt;.</div>;
  }

  return (
    <div className="ed-stage">
      <iframe id={WE3D_FRAME_ID} className="ed-scene" src={src} title="We3D scene" />
      {edit && (
        <div className="ed-toolbar">
          <button
            type="button"
            className={"ed-btn" + (panelOpen ? " is-active" : "")}
            onClick={() => setPanelOpen(!panelOpen)}
          >
            Entities
          </button>
          <button type="button" className="ed-btn" onClick={toggleFullscreen}>
            {fullscreen ? "Exit fullscreen" : "Fullscreen"}
          </button>
        </div>
      )}
      {edit && panelOpen && <EntityTreePanel live={live} />}
    </div>
  );
}
```

- [ ] **Step 4: Create `src/editor/editor.css`**

```css
/* Editor page. Defines the :root vars entity-panel.css expects. */
:root {
  --petrol: #00a0a0;
  --petrol-deep: #041416;
  --ink: #eaf4f4;
  --hairline: rgba(234, 244, 244, 0.28);
  --font-mono: "IBM Plex Mono", monospace;
}

* {
  box-sizing: border-box;
}

html,
body,
#root {
  height: 100%;
  margin: 0;
  background: var(--petrol-deep);
  overflow: hidden;
  font-family: var(--font-mono);
}

.ed-stage {
  position: fixed;
  inset: 0;
}

.ed-scene {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
  display: block;
}

.ed-empty {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--ink);
  font: 500 14px/1.5 var(--font-mono);
}

.ed-toolbar {
  position: absolute;
  top: 14px;
  left: 14px;
  z-index: 4;
  display: flex;
  gap: 8px;
}

.ed-btn {
  padding: 7px 14px;
  font: 500 12px/1 var(--font-mono);
  letter-spacing: 0.04em;
  color: var(--ink);
  background: rgba(4, 20, 22, 0.82);
  border: 1px solid var(--hairline);
  border-radius: 4px;
  cursor: pointer;
}

.ed-btn:hover {
  border-color: var(--petrol);
}

.ed-btn.is-active {
  color: #041416;
  background: var(--petrol);
  border-color: var(--petrol);
}
```

- [ ] **Step 5: Add the dev route**

In `server.ts`, next to the existing index import (line 27):

```ts
import editor from "./src/editor/index.html";
```

and extend the routes map (currently `routes: { "/": index }`):

```ts
routes: {
  "/": index,
  "/editor": editor,
},
```

- [ ] **Step 6: Verify in the browser**

```bash
bunx tsc --noEmit && bun run dev
```

Load `http://localhost:9902/editor?open=/Siemens_138.vpk&edit=1`:
- scene boots (player spinner → 3D), Entities + Fullscreen buttons top-left,
- Entities panel opens with the lazy tree; row click shows properties; power dot toggles,
- Entities button hides/shows the panel; Fullscreen button enters/exits fullscreen with label flip,
- `http://localhost:9902/editor?open=/Siemens_138.vpk` (no `edit`) shows no toolbar/panel,
- `http://localhost:9902/editor` shows the "No scene" message,
- console: `window.postMessage({ we3d: "set_edit_mode", value: true }, location.origin)` from DevTools has no effect (comes from self, not parent) — instead verify the relay by checking the event page still works and by Task 6's nested test.

- [ ] **Step 7: Checkpoint**

Record: editor page working on dev server; screenshots of panel + fullscreen state.

---

### Task 4: TS pod mixin (full parity)

**Files:**
- Create: `src/pod/fin.d.ts`, `src/pod/we3dViewer-mixin.ts`

**Interfaces:**
- Consumes: `parseStateRule`, `scrubRefs`, `toAxonLiteral` from `src/we3d/bindings.ts`; `SET_EDIT_MODE` and `type EquipBinding` from `src/we3d/protocol.ts`; the editor page URL contract from Task 3.
- Produces: iife bundle whose only side effect is the UMD registration of the mixin object under global `"we3dViewer-mixin.js"` — same contract as the current `we3dExt/res/js/we3dViewer-mixin.js:15-19`.

- [ ] **Step 1: Create `src/pod/fin.d.ts`**

```ts
// Ambient FIN environment for the pod mixin (Graphic Builder runtime).

// finstack is provided by the FIN shell; absent in bare test pages.
declare var finstack:
  | { eval(axon: string): Promise<unknown> }
  | undefined;

// UMD envelope feature-detection targets (absent in the browser).
declare var define: { (deps: unknown[], factory: () => unknown): void; amd?: unknown } | undefined;
declare var module: { exports: unknown } | undefined;
```

- [ ] **Step 2: Create `src/pod/we3dViewer-mixin.ts`**

Full-parity port. Structure mirrors the original descriptor-based proto; the
srcdoc bootstrap (`we3dBootstrap`, manifest preload, NIAPP stub, JSCC input
wiring), the custom loading overlay, and the unused `_renderPlaceholder` are
**deleted** — the new player handles all of that. `_mountIframe` now points
at the editor page.

```ts
/**
 * we3dExt::we3dEmbed — mixin for the FIN Graphic Builder (TypeScript v2).
 *
 * Mounts the editor page (res/web/editor/) in an iframe; the page hosts the
 * We3D player and relays the {action,params}/{cmd,data} protocol, so this
 * mixin only does FIN glue: property preflight, axon vpk resolution, upload,
 * Haystack subscriptions, and equip event handling.
 *
 * Convention (matches fin5BaseViewExt graphic-include / mjpeg):
 *   - DOM operations go through `this.view` (the underlying div).
 *   - Property setters cache state; FIN calls them BEFORE initialize
 *     (preflight) and again after (commit) — guard on `_inited`.
 */
import { parseStateRule, scrubRefs, toAxonLiteral } from "../we3d/bindings";
import { SET_EDIT_MODE, type EquipBinding } from "../we3d/protocol";

const POD_NAME = "we3dExt";
const FRAME_ORIGIN = window.location.origin;
const LOG_PREFIX = "[we3dViewer]";

// Silent by default. Set `window.WE3D_DEBUG = true` in DevTools + reload.
const WE3D_DEBUG: boolean =
  (typeof window !== "undefined" && (window as { WE3D_DEBUG?: boolean }).WE3D_DEBUG) || false;
function dbg(...args: unknown[]): void {
  if (WE3D_DEBUG) try { console.log(...args); } catch {}
}
function dwarn(...args: unknown[]): void {
  if (WE3D_DEBUG) try { console.warn(...args); } catch {}
}

function findPodBase(): string {
  try {
    const entries = performance.getEntriesByType("resource");
    for (const e of entries) {
      const n = e.name;
      const idx = n.indexOf("/" + POD_NAME + "/");
      if (idx !== -1) return n.substring(0, idx + POD_NAME.length + 2);
    }
  } catch {}
  try {
    const scripts = document.querySelectorAll<HTMLScriptElement>("script[src]");
    for (const s of Array.from(scripts)) {
      const src = s.src || "";
      const k = src.indexOf("/" + POD_NAME + "/");
      if (k !== -1) return src.substring(0, k + POD_NAME.length + 2);
    }
  } catch {}
  return "/finPod/" + POD_NAME + "/";
}

type Subscription = { ref: string; stop(): void };

// The mixin controller: FIN applies `proto` onto its view controller, so
// `this` in every method carries our state plus the FIN surface.
interface Ctl {
  view?: HTMLElement | null;
  dispatchChangeEvent?(name: string, value: unknown): void;

  _inited: boolean;
  _iframe: HTMLIFrameElement | null;
  _iframeHost: HTMLElement | null;
  _iframeShield: HTMLElement | null;
  _ready: boolean;
  _pendingFlush: boolean;
  _rafId: number;
  _vpkFileRef: string;
  _vpkPath: string;
  _editMode: boolean;
  _tag: string;
  _equipBindingsRaw?: string;
  _equipBindings: EquipBinding[];
  _bindingByEquip: Record<string, EquipBinding>;
  _subscriptions: Subscription[];
  _queue: Map<string, [string, string, unknown]>;
  _onMessage: (ev: MessageEvent) => void;

  vpkFileRef: string;
  vpkPath: string;
  editMode: boolean;
  tag: string;
  equipBindingsJson: string;

  _normalizeVpkUrl(raw: unknown): string | null;
  _unwrapHaystackValue(v: unknown): unknown;
  _extractScalar(g: unknown): unknown;
  _resolveOpenFile(): Promise<string | null>;
  _mountIframe(openFile: string): void;
  _reloadScene(): void;
  _renderUploadPrompt(): void;
  _uploadVpk(file: File, btn: HTMLButtonElement, status: HTMLElement): void;
  _post(action: string, params: unknown): void;
  _postEditMode(): void;
  _enqueueSet(target: string, key: string, value: unknown): void;
  _flush(): void;
  _subscribe(ref: string | undefined, cb: (v: unknown) => void): void;
  _tearDownSubscriptions(): void;
  _wireBindings(): void;
  _wireColor(b: EquipBinding): void;
  _handleMessage(ev: MessageEvent): void;
  _onEquipClick(d: { equipId?: string }): void;
  _onCtrlChange(d: { equipId?: string; value?: unknown }): void;
  _onPositionSaved(d: { equipId?: string; position?: unknown }): void;
}

const mixin = {
  name: "we3dExt::we3dEmbed",
  displayName: "we3d Embed Mixin",
  proto: Object.create(Object.prototype, {
    we3dViewer: { get() { return "✓"; }, enumerable: true, configurable: false },

    // —— internal state defaults (FIN sets properties BEFORE initialize, so
    //     every _xxx field needs a safe proto default) ——
    _inited:       { value: false, enumerable: false, configurable: true, writable: true },
    _iframe:       { value: null,  enumerable: false, configurable: true, writable: true },
    _iframeHost:   { value: null,  enumerable: false, configurable: true, writable: true },
    _iframeShield: { value: null,  enumerable: false, configurable: true, writable: true },
    _ready:        { value: false, enumerable: false, configurable: true, writable: true },
    _pendingFlush: { value: false, enumerable: false, configurable: true, writable: true },
    _rafId:        { value: 0,     enumerable: false, configurable: true, writable: true },
    _vpkFileRef:   { value: "",    enumerable: false, configurable: true, writable: true },
    _vpkPath:      { value: "",    enumerable: false, configurable: true, writable: true },
    _editMode:     { value: false, enumerable: false, configurable: true, writable: true },
    _tag:          { value: "cmWe3dViewer", enumerable: false, configurable: true, writable: true },

    initialize: {
      value(this: Ctl) {
        dbg(LOG_PREFIX, "initialize start", { view: !!this.view });
        this._subscriptions = [];
        this._queue = new Map();
        // Lazy init: setters may run before initialize — don't clobber a
        // binding map the preflight pass already filled.
        if (!this._equipBindings) this._equipBindings = [];
        if (!this._bindingByEquip) this._bindingByEquip = Object.create(null);
        this._onMessage = this._handleMessage.bind(this);

        const v = this.view;
        if (v && v.style) {
          if (!v.style.position) v.style.position = "relative";
          v.style.overflow = "hidden";
          v.style.background = "#1a1a1a";
        }
        window.addEventListener("message", this._onMessage);

        this._inited = true;
        if (this._vpkFileRef || this._vpkPath) this._reloadScene();
        else this._renderUploadPrompt();
        dbg(LOG_PREFIX, "initialize done");
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— Property bindings (preflight-safe setters) ——————————————
    vpkFileRef: {
      get(this: Ctl) { return this._vpkFileRef; },
      set(this: Ctl, val: unknown) {
        const v = val != null ? String(val) : "";
        if (this._vpkFileRef === v) return;
        this._vpkFileRef = v;
        this.dispatchChangeEvent?.("vpkFileRef", v);
        dbg(LOG_PREFIX, "vpkFileRef =", v, "inited=", this._inited);
        if (this._inited) this._reloadScene();
      },
      enumerable: true, configurable: true,
    },

    vpkPath: {
      get(this: Ctl) { return this._vpkPath; },
      set(this: Ctl, val: unknown) {
        const v = val != null ? String(val) : "";
        if (this._vpkPath === v) return;
        this._vpkPath = v;
        this.dispatchChangeEvent?.("vpkPath", v);
        dbg(LOG_PREFIX, "vpkPath =", v, "inited=", this._inited);
        if (this._inited && !this._vpkFileRef) this._reloadScene();
      },
      enumerable: true, configurable: true,
    },

    editMode: {
      get(this: Ctl) { return this._editMode; },
      set(this: Ctl, val: unknown) {
        const v = !!val;
        if (this._editMode === v) return;
        this._editMode = v;
        this.dispatchChangeEvent?.("editMode", v);
        if (this._inited && this._ready) {
          this._enqueueSet("equips_panel", "editable", v);
          this._postEditMode();
        }
      },
      enumerable: true, configurable: true,
    },

    tag: {
      get(this: Ctl) { return this._tag; },
      set(this: Ctl, val: unknown) {
        const v = val != null ? String(val) : "";
        if (this._tag === v) return;
        this._tag = v;
        this.dispatchChangeEvent?.("tag", v);
      },
      enumerable: true, configurable: true,
    },

    equipBindingsJson: {
      get(this: Ctl) { return this._equipBindingsRaw != null ? this._equipBindingsRaw : "[]"; },
      set(this: Ctl, val: unknown) {
        const raw = val != null ? String(val) : "[]";
        if (this._equipBindingsRaw === raw) return;
        dbg(LOG_PREFIX, "equipBindingsJson SET len=" + raw.length);
        let parsed: EquipBinding[];
        try { parsed = raw ? JSON.parse(raw) : []; }
        catch (e) { dwarn(LOG_PREFIX, "equipBindingsJson parse failed:", e); return; }
        scrubRefs(parsed);
        this._equipBindingsRaw = raw;
        this._equipBindings = parsed;
        this._bindingByEquip = Object.create(null);
        for (const b of parsed) this._bindingByEquip[b.equipId] = b;
        this.dispatchChangeEvent?.("equipBindingsJson", raw);
        if (this._inited && this._ready) {
          this._tearDownSubscriptions();
          this._wireBindings();
        }
      },
      enumerable: true, configurable: true,
    },

    propertyChanged: {
      value(this: Ctl, name: string, _oldVal: unknown, newVal: unknown) {
        switch (name) {
          case "vpkFileRef":        this.vpkFileRef = newVal as string; break;
          case "vpkPath":           this.vpkPath = newVal as string; break;
          case "editMode":          this.editMode = newVal as boolean; break;
          case "tag":               this.tag = newVal as string; break;
          case "equipBindingsJson": this.equipBindingsJson = newVal as string; break;
        }
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— vpk resolution ———————————————————————————————
    _normalizeVpkUrl: {
      value(this: Ctl, raw: unknown): string | null {
        if (!raw) return null;
        let s = String(raw).trim().replace(/^['"]+|['"]+$/g, "");
        if (!s) return null;
        if (/^https?:\/\//i.test(s)) return s;
        if (s.indexOf("/finPod/") === 0 || s.indexOf("/api/") === 0) return s;
        // OS path or bare filename → basename served from pod vpks/.
        s = s.replace(/\\/g, "/");
        const slash = s.lastIndexOf("/");
        const name = slash === -1 ? s : s.substring(slash + 1);
        if (!name) return null;
        return findPodBase() + "res/web/we3d/vpks/" + name;
      },
      enumerable: false, configurable: true, writable: true,
    },

    _unwrapHaystackValue: {
      value(this: Ctl, v: unknown): unknown {
        if (v == null) return null;
        if (typeof v === "object") {
          const o = v as Record<string, unknown>;
          if (typeof o.val !== "undefined") return o.val;
          if (typeof o.value !== "undefined") return o.value;
          if (typeof o.toString === "function") {
            const s = String(v);
            if (s && s !== "[object Object]") return s;
          }
        }
        return v;
      },
      enumerable: false, configurable: true, writable: true,
    },

    _extractScalar: {
      value(this: Ctl, g: unknown): unknown {
        if (!g) return null;
        const grid: any = (g as any).result || g;
        if (!grid) return null;
        try {
          const rows = grid.gridRows || grid.rows;
          const cols = grid.columns || grid.cols;
          if (!rows || !rows.length) return null;
          const row = rows[0];
          if (row._tagsTable) {
            const tt = row._tagsTable;
            if (tt.val != null) return this._unwrapHaystackValue(tt.val);
            if (tt.result != null) return this._unwrapHaystackValue(tt.result);
            if (cols && cols.length) {
              for (const c of cols) {
                const n = c && c.name;
                if (n && tt[n] != null) return this._unwrapHaystackValue(tt[n]);
              }
            }
          }
          const firstCol = (cols && cols[0] && cols[0].name) || "val";
          if (typeof row.getTag === "function") {
            const t = row.getTag(firstCol);
            if (t != null) return this._unwrapHaystackValue(t);
          }
          if (typeof row.get === "function") {
            const rv = row.get(firstCol);
            if (rv != null) return this._unwrapHaystackValue(rv);
          }
          if (row._tags && row._tags.length) return this._unwrapHaystackValue(row._tags[0]);
          dwarn(LOG_PREFIX, "extractScalar: unknown row shape; row keys=", Object.keys(row));
        } catch (e) { dwarn(LOG_PREFIX, "extractScalar threw:", e); }
        return null;
      },
      enumerable: false, configurable: true, writable: true,
    },

    _resolveOpenFile: {
      value(this: Ctl): Promise<string | null> {
        if (this._vpkFileRef && typeof finstack !== "undefined" && finstack) {
          const ref = String(this._vpkFileRef).replace(/\s+/g, "");
          const axon = "we3dVpkUrl(" + ref + ")";
          dbg(LOG_PREFIX, "resolving vpkFileRef via axon:", axon);
          return finstack.eval(axon).then(
            (g) => this._normalizeVpkUrl(this._extractScalar(g) || this._vpkPath),
            (err: any) => {
              console.error(LOG_PREFIX, "we3dVpkUrl eval failed:", err && err.message, err);
              return this._normalizeVpkUrl(this._vpkPath);
            },
          );
        }
        return Promise.resolve(this._normalizeVpkUrl(this._vpkPath));
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— Iframe lifecycle ————————————————————————————————
    _mountIframe: {
      value(this: Ctl, openFile: string) {
        dbg(LOG_PREFIX, "_mountIframe enter; openFile=", openFile);
        const v = this.view;
        if (!v) { dwarn(LOG_PREFIX, "no view to mount iframe"); return; }
        while (v.firstChild) v.removeChild(v.firstChild);

        const host = document.createElement("div");
        host.style.cssText =
          "position:relative;width:100%;height:100%;overflow:hidden;background:#1a1a1a;";

        const iframe = document.createElement("iframe");
        iframe.setAttribute("allow", "fullscreen");
        iframe.style.cssText = "width:100%;height:100%;border:0;display:block;";
        iframe.src =
          findPodBase() + "res/web/editor/index.html" +
          "?open=" + encodeURIComponent(openFile) +
          "&edit=" + (this._editMode ? "1" : "0");
        host.appendChild(iframe);

        // Builder-mode shield: catches mouse events so Graphic Builder can
        // select/move/resize the component. Runtime pages get no shield.
        let inBuilder = false;
        try {
          const topDoc = window.top!.document;
          inBuilder = !!(topDoc.querySelector("aux-panel") || topDoc.getElementById("appToolBar"));
        } catch { /* cross-origin — assume runtime */ }
        if (inBuilder) {
          const shield = document.createElement("div");
          shield.setAttribute("data-we3d-shield", "1");
          shield.style.cssText =
            "position:absolute;inset:0;background:transparent;pointer-events:auto;cursor:move;";
          host.appendChild(shield);
          this._iframeShield = shield;
          dbg(LOG_PREFIX, "Builder detected — installed edit-mode shield");
        } else {
          this._iframeShield = null;
        }

        v.appendChild(host);
        this._iframe = iframe;
        this._iframeHost = host;
        dbg(LOG_PREFIX, "iframe mounted →", iframe.src);
      },
      enumerable: false, configurable: true, writable: true,
    },

    _reloadScene: {
      value(this: Ctl) {
        dbg(LOG_PREFIX, "_reloadScene; vpkFileRef=", this._vpkFileRef, "vpkPath=", this._vpkPath);
        this._tearDownSubscriptions();
        if (this._iframe) {
          try { this._iframe.src = "about:blank"; } catch {}
          const host = this._iframeHost || this._iframe;
          if (host && host.parentNode) host.parentNode.removeChild(host);
          this._iframe = null;
          this._iframeHost = null;
          this._iframeShield = null;
        }
        this._ready = false;
        this._resolveOpenFile().then(
          (openFile) => {
            dbg(LOG_PREFIX, "_resolveOpenFile →", openFile);
            if (openFile) this._mountIframe(openFile);
            else this._renderUploadPrompt();
          },
          (err) => console.error(LOG_PREFIX, "_resolveOpenFile rejected:", err),
        );
      },
      enumerable: false, configurable: true, writable: true,
    },

    // Placeholder shown when no scene is set: upload a .vpk directly. On
    // success the new file-rec ref goes into vpkFileRef (persists + mounts).
    _renderUploadPrompt: {
      value(this: Ctl) {
        const v = this.view;
        if (!v) return;
        while (v.firstChild) v.removeChild(v.firstChild);

        const wrap = document.createElement("div");
        wrap.style.cssText =
          "display:flex;flex-direction:column;gap:12px;align-items:center;" +
          "justify-content:center;height:100%;color:#888;font:14px/1.4 sans-serif;" +
          "padding:16px;text-align:center;";

        const msg = document.createElement("div");
        msg.textContent = "No 3D scene set. Upload a .vpk file, or set vpkPath in the model.";
        wrap.appendChild(msg);

        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".vpk";
        input.style.display = "none";

        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = "Upload .vpk";
        btn.style.cssText =
          "padding:8px 16px;font:600 13px sans-serif;color:#fff;" +
          "background:#1e90ff;border:0;border-radius:4px;cursor:pointer;";
        btn.onclick = () => input.click();

        const status = document.createElement("div");
        status.style.cssText = "font-size:12px;color:#aaa;min-height:16px;";

        input.onchange = () => {
          const f = input.files && input.files[0];
          if (f) this._uploadVpk(f, btn, status);
        };

        wrap.appendChild(btn);
        wrap.appendChild(input);
        wrap.appendChild(status);
        v.appendChild(wrap);
      },
      enumerable: false, configurable: true, writable: true,
    },

    _uploadVpk: {
      value(this: Ctl, file: File, btn: HTMLButtonElement, status: HTMLElement) {
        const fail = (m: string) => {
          if (status) status.textContent = m;
          if (btn) { btn.disabled = false; btn.style.opacity = "1"; }
        };
        if (typeof finstack === "undefined" || !finstack) {
          fail("finstack unavailable; cannot upload.");
          return;
        }
        const MAX = 256 * 1024 * 1024;
        if (file.size > MAX) {
          fail("File too large (" + Math.round(file.size / 1048576) + " MB; max " + MAX / 1048576 + " MB).");
          return;
        }
        btn.disabled = true;
        btn.style.opacity = "0.6";
        status.textContent = "Uploading " + file.name + " …";

        const reader = new FileReader();
        reader.onerror = () => fail("Could not read file.");
        reader.onload = () => {
          const dataUrl = String(reader.result || "");
          const comma = dataUrl.indexOf(",");
          const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : "";
          if (!b64) { fail("Empty file."); return; }
          const axon = "we3dUploadVpk(" + JSON.stringify(file.name) + "," + JSON.stringify(b64) + ")";
          finstack!.eval(axon).then(
            (g) => {
              let ref = this._extractScalar(g);
              if (!ref) { fail("Upload failed (no ref returned)."); return; }
              let r = String(ref);
              if (r.charAt(0) !== "@") r = "@" + r;
              dbg(LOG_PREFIX, "uploaded vpk →", r);
              this.vpkFileRef = r; // setter persists + reloads
            },
            (err: any) => {
              console.error(LOG_PREFIX, "we3dUploadVpk failed:", err && (err.message || err.dis), err);
              fail("Upload failed: " + ((err && (err.dis || err.message)) || "error"));
            },
          );
        };
        reader.readAsDataURL(file);
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— postMessage out (FIN → editor page → 3D), rAF-batched ——————
    _post: {
      value(this: Ctl, action: string, params: unknown) {
        if (!this._iframe || !this._iframe.contentWindow) return;
        dbg(LOG_PREFIX, "outbound", action, params);
        try { this._iframe.contentWindow.postMessage({ action, params }, FRAME_ORIGIN); }
        catch { /* iframe gone */ }
      },
      enumerable: false, configurable: true, writable: true,
    },

    _postEditMode: {
      value(this: Ctl) {
        if (!this._iframe || !this._iframe.contentWindow) return;
        try {
          this._iframe.contentWindow.postMessage(
            { we3d: SET_EDIT_MODE, value: this._editMode },
            FRAME_ORIGIN,
          );
        } catch { /* iframe gone */ }
      },
      enumerable: false, configurable: true, writable: true,
    },

    _enqueueSet: {
      value(this: Ctl, target: string, key: string, value: unknown) {
        this._queue.set(target + "|" + key, [target, key, value]);
        if (!this._pendingFlush) {
          this._pendingFlush = true;
          this._rafId = requestAnimationFrame(this._flush.bind(this));
        }
      },
      enumerable: false, configurable: true, writable: true,
    },

    _flush: {
      value(this: Ctl) {
        this._queue.forEach((p) => this._post("EntitySetProperty", p));
        this._queue.clear();
        this._pendingFlush = false;
        this._rafId = 0;
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— Folio subscriptions (1 Hz poll v1) ————————————————————
    _subscribe: {
      value(this: Ctl, ref: string | undefined, cb: (v: unknown) => void) {
        if (!ref || typeof finstack === "undefined" || !finstack) return;
        const cleanRef = String(ref).replace(/\s+/g, "");
        const handle = setInterval(() => {
          try {
            finstack!.eval("readById(" + cleanRef + ")->curVal").then(
              (grid) => {
                const v = this._extractScalar(grid);
                if (v != null) cb(v);
              },
              (err: any) => console.warn(LOG_PREFIX, "eval err", cleanRef, err && err.message),
            );
          } catch { /* finstack hiccup; next tick retries */ }
        }, 1000);
        this._subscriptions.push({ ref: cleanRef, stop: () => clearInterval(handle) });
      },
      enumerable: false, configurable: true, writable: true,
    },

    _tearDownSubscriptions: {
      value(this: Ctl) {
        (this._subscriptions || []).forEach((s) => { try { s.stop(); } catch {} });
        this._subscriptions = [];
        if (this._rafId) { cancelAnimationFrame(this._rafId); this._rafId = 0; }
        if (this._queue) this._queue.clear();
        this._pendingFlush = false;
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— Binding wiring (once after onstartup) ————————————————
    _wireBindings: {
      value(this: Ctl) {
        this._enqueueSet("equips_panel", "editable", this._editMode);
        for (const b of this._equipBindings) {
          for (const p of b.points || []) {
            this._subscribe(p.ref, (val) => {
              this._enqueueSet(b.equipId, "point", {
                id: p.name, value: val, unit: p.unit || "", writable: false,
              });
            });
          }
          if (b.colorBinding && b.colorBinding.rule) this._wireColor(b);
          for (const g of b.groupBindings || []) {
            this._subscribe(g.ref, (val) => this._enqueueSet(g.group, g.binding, val));
          }
        }
      },
      enumerable: false, configurable: true, writable: true,
    },

    _wireColor: {
      value(this: Ctl, b: EquipBinding) {
        const parsed = parseStateRule(b.colorBinding!.rule);
        if (!parsed) {
          dwarn(LOG_PREFIX, "unparseable colorBinding for", b.equipId, ":", b.colorBinding!.rule);
          return;
        }
        this._subscribe(parsed.ref, (val) => {
          const vec4 = parsed.map[String(val)] || parsed.map._default;
          if (vec4) this._enqueueSet(b.equipId, "color", vec4);
        });
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— postMessage in (3D → editor page → FIN) ——————————————
    _handleMessage: {
      value(this: Ctl, ev: MessageEvent) {
        if (!this._iframe || ev.source !== this._iframe.contentWindow) return;
        if (ev.origin !== FRAME_ORIGIN) return;
        const msg = (ev.data || {}) as { cmd?: string; data?: Record<string, unknown> };
        if (!msg.cmd) return;
        dbg(LOG_PREFIX, "inbound", msg.cmd, msg.data || {});
        switch (msg.cmd) {
          case "onstartup":
            this._ready = true;
            this._postEditMode();
            this._wireBindings();
            break;
          case "equip_click":      this._onEquipClick(msg.data || {}); break;
          case "ctrl_change":      this._onCtrlChange(msg.data || {}); break;
          case "equip_move_saved": this._onPositionSaved(msg.data || {}); break;
        }
      },
      enumerable: false, configurable: true, writable: true,
    },

    _onEquipClick: {
      value(this: Ctl, d: { equipId?: string }) {
        const b = d.equipId ? this._bindingByEquip[d.equipId] : undefined;
        if (!b) return;
        const v = this.view;
        if (v && typeof CustomEvent === "function") {
          v.dispatchEvent(new CustomEvent("cm:we3d:select", {
            bubbles: true,
            detail: { equipId: d.equipId, equipRef: b.equipRef, tag: this._tag, raw: d },
          }));
        }
        if (typeof finstack === "undefined" || !finstack) return;
        const equipRef = String(b.equipRef || "").replace(/\s+/g, "");
        if (!equipRef) return;
        finstack.eval("we3dKnowledgeUrl(" + equipRef + ")").then(
          (r) => {
            const url = this._extractScalar(r);
            if (url && v) {
              v.dispatchEvent(new CustomEvent("cm:we3d:knowledge", {
                bubbles: true,
                detail: { equipId: d.equipId, equipRef: b.equipRef, url },
              }));
            }
          },
          () => {},
        );
      },
      enumerable: false, configurable: true, writable: true,
    },

    _onCtrlChange: {
      value(this: Ctl, d: { equipId?: string; value?: unknown }) {
        const b = d.equipId ? this._bindingByEquip[d.equipId] : undefined;
        if (!b || !b.ctrlBinding || !b.ctrlBinding.ref) return;
        if (typeof finstack === "undefined" || !finstack) return;
        const ptRef = String(b.ctrlBinding.ref).replace(/\s+/g, "");
        finstack.eval(
          "we3dPointWrite(" + ptRef + "," + toAxonLiteral(d.value) + ', 16, "we3dViewer")',
        );
      },
      enumerable: false, configurable: true, writable: true,
    },

    _onPositionSaved: {
      value(this: Ctl, d: { equipId?: string; position?: unknown }) {
        const b = d.equipId ? this._bindingByEquip[d.equipId] : undefined;
        if (!b || typeof finstack === "undefined" || !finstack) return;
        const equipRef = String(b.equipRef || "").replace(/\s+/g, "");
        if (!equipRef) return;
        finstack.eval(
          "we3dPersistPosition(" + equipRef + "," + JSON.stringify(d.position) + ")",
        );
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— Teardown ————————————————————————————————————
    disposeMixinView: {
      value(this: Ctl) {
        dbg(LOG_PREFIX, "disposeMixinView");
        window.removeEventListener("message", this._onMessage);
        this._tearDownSubscriptions();
        if (this._iframe) {
          try { this._iframe.src = "about:blank"; } catch {}
          const host = this._iframeHost || this._iframe;
          if (host && host.parentNode) host.parentNode.removeChild(host);
          this._iframe = null;
          this._iframeHost = null;
          this._iframeShield = null;
        }
      },
      enumerable: true, configurable: true, writable: true,
    },
  }),
};

// UMD registration — same contract as the original hand-written envelope:
// FIN loads this file and reads the global named after the file.
if (typeof module === "object" && module && typeof module.exports !== "undefined") {
  module.exports = mixin;
} else if (typeof define === "function" && define.amd) {
  define([], () => mixin);
} else {
  (window as unknown as Record<string, unknown>)["we3dViewer-mixin.js"] = mixin;
}
```

- [ ] **Step 3: Typecheck**

Run: `bunx tsc --noEmit`
Expected: no errors. (Common trip-ups: `verbatimModuleSyntax` — the `EquipBinding` import must stay `import { SET_EDIT_MODE, type EquipBinding }`; `window.top` needs the non-null assertion inside the try block.)

- [ ] **Step 4: Smoke-bundle**

```bash
bun build src/pod/we3dViewer-mixin.ts --format=iife --target=browser \
  --outdir /private/tmp/claude-501/-Users-arantir-workspace-projects-we3dExt/114443c5-496f-4a79-b06e-6ccf5ea5dbd4/scratchpad/mixin-check
grep -c 'we3dViewer-mixin.js' /private/tmp/claude-501/-Users-arantir-workspace-projects-we3dExt/114443c5-496f-4a79-b06e-6ccf5ea5dbd4/scratchpad/mixin-check/we3dViewer-mixin.js
```

Expected: build succeeds; grep finds ≥1 (the UMD global assignment survived bundling).

- [ ] **Step 5: Checkpoint**

Record: mixin ported (≈550 → typed, srcdoc bootstrap deleted); typecheck + iife bundle green.

---

### Task 5: build-pod script + pod sync + build.fan

**Files:**
- Create: `scripts/build-pod.ts`
- Modify: `/Users/arantir/workspace/projects/we3dExt/build.fan` (resDirs)
- Output (generated, in pod): `res/js/we3dViewer-mixin.js`, `res/web/editor/*`, `res/web/we3d/Vlk/bin/web-js/We3D_ra.{html,js,wasm}`, refreshed `res/web/we3d/{niLang,Vlk}/data/**`

**Interfaces:**
- Consumes: `src/pod/we3dViewer-mixin.ts` (Task 4), `src/editor/index.html` (Task 3), `player/` + `engine/` release trees (already in repo).
- Produces: the pod artifacts above; `bun run build:pod` as the single sync command.

- [ ] **Step 1: One-time backup of the pod files being replaced**

```bash
cd /Users/arantir/workspace/projects/we3dExt && mkdir -p backup && \
tar czf backup/we3d-v1-$(date +%Y%m%d).tgz res/js/we3dViewer-mixin.js res/web/we3d
```

Expected: `backup/we3d-v1-*.tgz` exists (`tar -tzf` lists the mixin + old player). The pod has no VCS — this is the only rollback path.

- [ ] **Step 2: Create `scripts/build-pod.ts`**

```ts
// Builds the we3dExt pod artifacts from this repo:
//   1. res/js/we3dViewer-mixin.js   ← src/pod/we3dViewer-mixin.ts (iife)
//   2. res/web/editor/              ← src/editor/index.html (static bundle)
//   3. res/web/we3d/                ← player/ + engine/ release sync
// Then sanity-checks build.fan resDirs against the produced tree.
// Pod location: $WE3DEXT_DIR or ../../we3dExt relative to this repo.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const POD = resolve(ROOT, process.env.WE3DEXT_DIR ?? "../../we3dExt");
if (!existsSync(resolve(POD, "build.fan"))) {
  console.error(`we3dExt pod not found at ${POD} — set WE3DEXT_DIR`);
  process.exit(1);
}

// 1. mixin → res/js/we3dViewer-mixin.js (entry filename becomes the output name)
const mixin = await Bun.build({
  entrypoints: [resolve(ROOT, "src/pod/we3dViewer-mixin.ts")],
  format: "iife",
  target: "browser",
  outdir: resolve(POD, "res/js"),
});
if (!mixin.success) { console.error(mixin.logs.join("\n")); process.exit(1); }
console.log("mixin  →", resolve(POD, "res/js/we3dViewer-mixin.js"));

// 2. editor page → res/web/editor/ (clean rebuild; Bun emits relative ./chunk-* URLs)
const editorOut = resolve(POD, "res/web/editor");
rmSync(editorOut, { recursive: true, force: true });
const editor = await Bun.build({
  entrypoints: [resolve(ROOT, "src/editor/index.html")],
  target: "browser",
  outdir: editorOut,
  minify: true,
});
if (!editor.success) { console.error(editor.logs.join("\n")); process.exit(1); }
console.log("editor →", editorOut, `(${editor.outputs.length} files)`);

// 3. player release sync (deterministic mirror; vpks/ is left untouched)
const we3d = resolve(POD, "res/web/we3d");
const binDir = resolve(we3d, "Vlk/bin/web-js");
rmSync(binDir, { recursive: true, force: true });
mkdirSync(binDir, { recursive: true });
for (const f of ["We3D_ra.html", "We3D_ra.js", "We3D_ra.wasm"]) {
  cpSync(resolve(ROOT, "player", f), join(binDir, f));
}
for (const sibling of ["niLang", "Vlk"]) {
  const dst = resolve(we3d, sibling, "data");
  rmSync(dst, { recursive: true, force: true });
  cpSync(resolve(ROOT, "engine", sibling, "data"), dst, { recursive: true });
}
rmSync(resolve(we3d, "data-manifest.json"), { force: true });
console.log("player →", binDir);

// 4. resDirs sanity: every dir under res/web must appear in build.fan
//    (Fantom resDirs are non-recursive).
function dirsUnder(base: string): string[] {
  const out: string[] = [base];
  for (const e of readdirSync(base)) {
    const p = join(base, e);
    if (statSync(p).isDirectory()) out.push(...dirsUnder(p));
  }
  return out;
}
const fan = readFileSync(resolve(POD, "build.fan"), "utf8");
const missing = dirsUnder(resolve(POD, "res/web"))
  .map((d) => relative(POD, d) + "/")
  .filter((rel) => !fan.includes("`" + rel + "`"));
if (missing.length) {
  console.warn("WARNING — build.fan resDirs is missing:\n  " + missing.join("\n  "));
  process.exit(2);
}
console.log("build:pod OK");
```

- [ ] **Step 3: Run it — expect the resDirs warning first**

Run: `bun run build:pod`
Expected: mixin + editor + player lines print, then exit code 2 with `WARNING — build.fan resDirs is missing: res/web/editor/`.

- [ ] **Step 4: Add `res/web/editor/` to build.fan**

In `/Users/arantir/workspace/projects/we3dExt/build.fan`, inside `resDirs`, after the `` `res/web/` `` line, add:

```fantom
      `res/web/editor/`,
```

- [ ] **Step 5: Re-run and verify the output tree**

```bash
bun run build:pod
ls /Users/arantir/workspace/projects/we3dExt/res/web/editor/
head -c 400 /Users/arantir/workspace/projects/we3dExt/res/js/we3dViewer-mixin.js
grep -c 'we3dViewer-mixin.js' /Users/arantir/workspace/projects/we3dExt/res/js/we3dViewer-mixin.js
test ! -f /Users/arantir/workspace/projects/we3dExt/res/web/we3d/data-manifest.json && echo "manifest gone"
ls /Users/arantir/workspace/projects/we3dExt/res/web/we3d/Vlk/bin/web-js/
```

Expected: `build:pod OK`; editor dir holds `index.html` + hashed chunks (incl. `.woff2` font assets); mixin file starts with the bundled iife and contains the UMD global; `manifest gone`; `bin/web-js` holds exactly the three new `We3D_ra.*` files.

- [ ] **Step 6: Checkpoint**

Record: pod fully synced; backup path; resDirs guard active.

---

### Task 6: End-to-end verification

**Files:** none (verification only).

- [ ] **Step 1: Full local gates**

```bash
bun test && bunx tsc --noEmit
```

Expected: all green.

- [ ] **Step 2: Editor page E2E on the dev server**

`bun run dev`, then in the browser at `http://localhost:9902/editor?open=/Siemens_138.vpk&edit=1`:
- scene renders; Entities panel: expand a node, click a row → properties table, toggle a power dot,
- Entities button hides/shows the panel; Fullscreen enters/exits (label flips),
- event page `http://localhost:9902/` still fully working (regression).

- [ ] **Step 3: Nested-embed relay test (simulates the FIN mixin)**

Serve a minimal harness that iframes the editor page and exercises the relay, e.g. paste into the DevTools console on `http://localhost:9902/`:

```js
const f = Object.assign(document.createElement("iframe"),
  { src: "/editor?open=/Siemens_138.vpk&edit=0", allow: "fullscreen" });
f.style.cssText = "position:fixed;inset:10%;z-index:9999;border:2px solid red";
document.body.appendChild(f);
window.addEventListener("message", (e) => console.log("relayed up:", e.data));
// after the scene is live (watch for {cmd:"onstartup"} logged above):
//   f.contentWindow.postMessage({ we3d: "set_edit_mode", value: true }, location.origin);
//     → toolbar + panel appear inside the red iframe
//   f.contentWindow.postMessage({ action: "EntitySetProperty",
//     params: ["FloorManager", "floor", "2"] }, location.origin);
//     → scene explodes to floor 2 (action relayed down to the player)
```

Expected: `{cmd:"onstartup"}` logged (relay up), edit-mode flip works (control consumed), action relayed down visibly affects the scene.

- [ ] **Step 4: FIN smoke test (user-run — needs a FIN instance)**

Checklist to hand over:
- restart FIN / rebuild pod (`fan build.fan` in we3dExt) so the new resources serve,
- drop the "3D Viewer (we3d)" component in Graphic Builder → upload prompt appears with no vpk set,
- set `vpkPath` → scene loads via the editor page; Builder shield still allows select/move,
- flip `editMode` → toolbar + entities panel appear live; fullscreen works (iframe has `allow="fullscreen"`),
- bindings: a point ref updates `EntitySetProperty` fan-out (watch with `WE3D_DEBUG=true`),
- `equip_click` from the scene raises `cm:we3d:select` on the view.

- [ ] **Step 5: Final checkpoint**

Record results of all four steps; list any FIN-side issues as follow-ups.

---

## Self-Review Notes

- **Spec coverage:** player swap → Task 5 step 5 (sync in build:pod) + backup step 1; shared lib → Tasks 1–2; editor page (relay, toolbar, panel toggle, fullscreen, dev route, no-open message, 30 s hint dropped — the player's own spinner covers slow loads, deviation noted); TS mixin full parity → Task 4; build script + resDirs guard → Task 5; testing section → Tasks 1, 6.
- **Deviations from spec (deliberate, minor):** `capi.ts` is the moved `we3d.ts` rather than a rewritten generalization (both pages share one frame id, so no parameterization needed — YAGNI). The editor page's 30 s "still loading" veil was dropped for the same reason. `_renderPlaceholder` (dead code in the original) is not ported.
- **Type consistency check:** `SET_EDIT_MODE`/`SetEditModeMsg` (protocol.ts) ↔ EditorApp `d.we3d === SET_EDIT_MODE` ↔ mixin `_postEditMode`; `EquipBinding` consumed by mixin matches model.json fields; `WE3D_FRAME_ID` used by EditorApp + EntityTreePanel via capi.ts. Verified.
```
