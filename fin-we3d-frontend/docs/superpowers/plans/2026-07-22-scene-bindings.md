# Scene Bindings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From the Live page, let an operator bind a westack entity value to a vlk scene property and have it driven into the scene live.

**Architecture:** A same-origin `/westack/*` reverse proxy in `server.ts` (server-side token) fronts westack's REST API. A browser client reads the entity tree + values and persists bindings as JSON on one `we3dBindings`-marked westack entity. A polling engine writes each bound value into a vlk property via `we3dSetEntityProperty`. A gear button in the Live toolbar opens a two-pane authoring modal.

**Tech Stack:** Bun, React 19, TypeScript, `bun:test` + `@testing-library/react`, the we3d CAPI bridge (`src/we3d/capi.ts`).

## Global Constraints

- **Single repo:** everything is in `projects/siemens-event/fin-we3d-frontend`. No westack-node change.
- **Imports carry NO extension** (`from "./capi"`, not `"./capi.js"`) — match every existing file in this project.
- **Tests:** `import { describe, expect, test } from "bun:test"`. Component tests add `import { afterEach } from "bun:test"` + `import { cleanup, render, screen } from "@testing-library/react"` and `afterEach(cleanup)`. `test-setup.ts` (happy-dom + real localStorage) is preloaded via `bunfig.toml`; never import `@testing-library/react` from a non-test module.
- **Run a test file:** `bun test src/we3d/<file>.test.ts`. **Typecheck:** `bunx tsc --noEmit`.
- **Value written to a vlk property is a bare string** (`"36.7"`), never with a unit appended. `unit` is UI-only.
- **westack PUT replaces the property bag; PATCH merges** — the config entity is saved with `PATCH`.
- **Design tokens** (from `src/ui/system.css`): spacing `var(--s-1..-4)`, lines `var(--line-1)`, ink `var(--ink-1..-3)`, type `var(--t-micro/-tiny/-small/-large)`. Reuse them; do not hardcode colors.
- Commit after each task. Do NOT `git add -A`; add only the files the task lists.

---

### Task 1: westack proxy (`server.ts`)

**Files:**
- Create: `src/we3d/westackProxy.ts`
- Create: `src/we3d/westackProxy.test.ts`
- Modify: `server.ts` (add a `/westack/` branch before the 404)

**Interfaces:**
- Produces: `proxyWestack(req: Request, env: { url: string; token: string | undefined }, fetchImpl?: typeof fetch): Promise<Response | null>` — returns `null` when the path is not under `/westack/api/` (caller falls through), a `Response` otherwise.

- [ ] **Step 1: Write the failing test**

Create `src/we3d/westackProxy.test.ts`:

```ts
import { describe, expect, test } from "bun:test";

import { proxyWestack } from "./westackProxy";

const ENV = { url: "http://westack.test", token: "wat_abc" };

describe("proxyWestack", () => {
  test("returns null for a path outside /westack/api/ so the caller falls through", async () => {
    const res = await proxyWestack(new Request("http://app/niLang/x.js"), ENV);
    expect(res).toBeNull();
  });

  test("503s when the token is unset rather than proxying unauthenticated", async () => {
    const res = await proxyWestack(
      new Request("http://app/westack/api/entities"),
      { url: ENV.url, token: undefined },
    );
    expect(res?.status).toBe(503);
  });

  test("forwards to the westack base URL with the bearer token injected", async () => {
    let seenUrl = "";
    let seenAuth = "";
    const stub: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenAuth = new Headers(init?.headers).get("authorization") ?? "";
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const res = await proxyWestack(
      new Request("http://app/westack/api/entities?marker=site"),
      ENV,
      stub,
    );
    expect(seenUrl).toBe("http://westack.test/api/entities?marker=site");
    expect(seenAuth).toBe("Bearer wat_abc");
    expect(res?.status).toBe(200);
    expect(await res?.json()).toEqual({ items: [] });
  });

  test("forwards method and body for a PATCH", async () => {
    let seenMethod = "";
    let seenBody = "";
    const stub: typeof fetch = async (_input, init) => {
      seenMethod = init?.method ?? "GET";
      seenBody = typeof init?.body === "string" ? init.body : await new Response(init?.body).text();
      return new Response(null, { status: 200 });
    };
    await proxyWestack(
      new Request("http://app/westack/api/entities/e1", {
        method: "PATCH",
        body: JSON.stringify({ properties: { bindings: "[]" } }),
        headers: { "content-type": "application/json" },
      }),
      ENV,
      stub,
    );
    expect(seenMethod).toBe("PATCH");
    expect(JSON.parse(seenBody)).toEqual({ properties: { bindings: "[]" } });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test src/we3d/westackProxy.test.ts`
Expected: FAIL — `Cannot find module "./westackProxy"`.

- [ ] **Step 3: Implement**

Create `src/we3d/westackProxy.ts`:

```ts
// Same-origin reverse proxy for westack's REST API, used ONLY by the dev/
// standalone Bun server (server.ts). The browser calls `/westack/api/...`; this
// forwards to `${WESTACK_URL}/api/...` with a server-side token, so no CORS is
// needed and the token never reaches the client. It is deliberately NOT an open
// relay: only `/westack/api/` forwards; anything else returns null and the
// caller falls through to its own routing.

const PREFIX = "/westack/";

export async function proxyWestack(
  req: Request,
  env: { url: string; token: string | undefined },
  fetchImpl: typeof fetch = fetch,
): Promise<Response | null> {
  const { pathname, search } = new URL(req.url);
  if (!pathname.startsWith(`${PREFIX}api/`)) return null;

  if (!env.token) {
    return new Response("westack proxy: WESTACK_TOKEN is not set", { status: 503 });
  }

  const rest = pathname.slice(PREFIX.length); // "api/..."
  const target = `${env.url.replace(/\/$/, "")}/${rest}${search}`;

  const headers = new Headers();
  headers.set("authorization", `Bearer ${env.token}`);
  const ct = req.headers.get("content-type");
  if (ct) headers.set("content-type", ct);

  const method = req.method.toUpperCase();
  const body = method === "GET" || method === "HEAD" ? undefined : await req.arrayBuffer();

  const upstream = await fetchImpl(target, { method, headers, body });
  // Re-wrap so we control which headers reach the browser (drop hop-by-hop/CORS).
  const outHeaders = new Headers();
  const uct = upstream.headers.get("content-type");
  if (uct) outHeaders.set("content-type", uct);
  return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `bun test src/we3d/westackProxy.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Wire into `server.ts`**

In `server.ts`, add near the other env reads (after `const PORT = ...`):

```ts
const WESTACK_URL = process.env.WESTACK_URL ?? "http://localhost:4000";
const WESTACK_TOKEN = process.env.WESTACK_TOKEN; // knowledge:write wat_ token; server-side only
```

Add the import at the top (with the other `./src` imports):

```ts
import { proxyWestack } from "./src/we3d/westackProxy";
```

Inside the `async fetch(req)` handler, as the FIRST check after the `..` guard (before the `/sw.js` block):

```ts
    // westack REST proxy: /westack/api/... → ${WESTACK_URL}/api/... (server-side token)
    const westackRes = await proxyWestack(req, { url: WESTACK_URL, token: WESTACK_TOKEN });
    if (westackRes) return westackRes;
```

- [ ] **Step 6: Verify typecheck + manual proxy**

Run: `bunx tsc --noEmit`
Expected: no errors.

Optional manual check (needs westack on :4000 + a token):
Run: `WESTACK_TOKEN=<wat_token> bun server.ts` then `curl -s localhost:9902/westack/api/entities?marker=systemRoot`
Expected: JSON `{ items: [...] }` with the `entities`/`workflows` roots.

- [ ] **Step 7: Commit**

```bash
git add src/we3d/westackProxy.ts src/we3d/westackProxy.test.ts server.ts
git commit -m "feat(we3d): same-origin westack REST proxy in the dev server"
```

---

### Task 2: westack client (`src/we3d/westack.ts`)

**Files:**
- Create: `src/we3d/westack.ts`
- Create: `src/we3d/westack.test.ts`

**Interfaces:**
- Consumes: nothing (talks to `/westack/api/...` via `fetch`).
- Produces:
  - `type WsRow = { id: string; name: string; markers: string[]; hasValue: boolean }`
  - `wsRoots(): Promise<WsRow[]>` — children of the `entities` system root
  - `wsChildren(id: string): Promise<WsRow[]>`
  - `wsValue(id: string): Promise<number | string | boolean | null>`
  - `loadBindingsRaw(): Promise<{ entityId: string; json: string }>` — finds/creates the config entity, returns its id + `bindings` string
  - `saveBindingsRaw(entityId: string, json: string): Promise<void>`

- [ ] **Step 1: Write the failing test**

Create `src/we3d/westack.test.ts`:

```ts
import { afterEach, describe, expect, test } from "bun:test";

import { wsChildren, wsRoots, wsValue, loadBindingsRaw, saveBindingsRaw } from "./westack";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function stub(routes: Record<string, unknown>) {
  const calls: { url: string; method: string; body?: string }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? String(init.body) : undefined });
    const key = `${method} ${new URL(url, "http://x").pathname}${new URL(url, "http://x").search}`;
    const body = routes[key] ?? routes[`${method} ${new URL(url, "http://x").pathname}`];
    if (body === undefined) return new Response("not stubbed: " + key, { status: 404 });
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

describe("westack client", () => {
  test("wsRoots returns children of the entities system root", async () => {
    stub({
      "GET /westack/api/entities?marker=systemRoot&limit=10": {
        items: [{ id: "root-e", name: "entities", markers: ["systemRoot"] }],
      },
      "GET /westack/api/entities/root-e/children": {
        items: [{ id: "dc", name: "dc", properties: { dis: "DataCenter" }, markers: ["site"] }],
      },
    });
    const rows = await wsRoots();
    expect(rows).toEqual([{ id: "dc", name: "DataCenter", markers: ["site"], hasValue: false }]);
  });

  test("wsChildren maps dis→name and flags value nodes", async () => {
    stub({
      "GET /westack/api/entities/dc/children": {
        items: [
          { id: "p1", name: "p1", properties: { dis: "Return Air Temp", value: 36.7 }, markers: ["point"] },
          { id: "f1", name: "f1", properties: { dis: "Floor3" }, markers: ["floor"] },
        ],
      },
    });
    expect(await wsChildren("dc")).toEqual([
      { id: "p1", name: "Return Air Temp", markers: ["point"], hasValue: true },
      { id: "f1", name: "Floor3", markers: ["floor"], hasValue: false },
    ]);
  });

  test("wsValue reads the decoded value", async () => {
    stub({ "GET /westack/api/entities/p1/value": { id: "p1", property: "value", value: 36.7 } });
    expect(await wsValue("p1")).toBe(36.7);
  });

  test("loadBindingsRaw finds the existing config entity", async () => {
    stub({
      "GET /westack/api/entities?marker=we3dBindings&limit=1": {
        items: [{ id: "cfg", name: "we3d-scene-bindings", markers: ["we3dBindings"], properties: { bindings: "[1]" } }],
      },
    });
    expect(await loadBindingsRaw()).toEqual({ entityId: "cfg", json: "[1]" });
  });

  test("loadBindingsRaw creates the config entity when none exists", async () => {
    const calls = stub({
      "GET /westack/api/entities?marker=we3dBindings&limit=1": { items: [] },
      "POST /westack/api/entities": { id: "cfg-new", properties: { bindings: "[]" } },
    });
    expect(await loadBindingsRaw()).toEqual({ entityId: "cfg-new", json: "[]" });
    const post = calls.find((c) => c.method === "POST");
    expect(JSON.parse(post!.body!)).toEqual({
      name: "we3d-scene-bindings",
      markers: ["we3dBindings"],
      properties: { bindings: "[]" },
    });
  });

  test("saveBindingsRaw PATCHes the config entity's bindings property", async () => {
    const calls = stub({ "PATCH /westack/api/entities/cfg": { id: "cfg" } });
    await saveBindingsRaw("cfg", "[7]");
    const patch = calls.find((c) => c.method === "PATCH");
    expect(patch!.url).toContain("/westack/api/entities/cfg");
    expect(JSON.parse(patch!.body!)).toEqual({ properties: { bindings: "[7]" } });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test src/we3d/westack.test.ts`
Expected: FAIL — `Cannot find module "./westack"`.

- [ ] **Step 3: Implement**

Create `src/we3d/westack.ts`:

```ts
// Browser client for westack, over the same-origin `/westack/*` proxy
// (see westackProxy.ts). Kept dependency-free and framework-free so the binding
// engine and the modal can both use it and it stays unit-testable with a stubbed
// `fetch`.

const BASE = "/westack/api";

export type WsRow = { id: string; name: string; markers: string[]; hasValue: boolean };

type RawEntity = { id: string; name: string; markers?: string[]; properties?: Record<string, unknown> };

async function getJson(path: string): Promise<any> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`westack ${path} → ${res.status}`);
  return res.json();
}

function toRow(e: RawEntity): WsRow {
  const props = e.properties ?? {};
  const dis = typeof props.dis === "string" ? props.dis : undefined;
  return {
    id: e.id,
    name: dis || e.name,
    markers: e.markers ?? [],
    hasValue: props.value !== undefined,
  };
}

export async function wsRoots(): Promise<WsRow[]> {
  const { items } = (await getJson(`/entities?marker=systemRoot&limit=10`)) as { items: RawEntity[] };
  const entitiesRoot = items.find((e) => e.name === "entities");
  if (!entitiesRoot) return [];
  return wsChildren(entitiesRoot.id);
}

export async function wsChildren(id: string): Promise<WsRow[]> {
  const { items } = (await getJson(`/entities/${encodeURIComponent(id)}/children`)) as { items: RawEntity[] };
  return items.map(toRow);
}

export async function wsValue(id: string): Promise<number | string | boolean | null> {
  const r = (await getJson(`/entities/${encodeURIComponent(id)}/value`)) as { value: unknown };
  const v = r.value;
  if (v == null || typeof v === "number" || typeof v === "string" || typeof v === "boolean") {
    return v ?? null;
  }
  return null;
}

const CONFIG_NAME = "we3d-scene-bindings";
const CONFIG_MARKER = "we3dBindings";

export async function loadBindingsRaw(): Promise<{ entityId: string; json: string }> {
  const { items } = (await getJson(`/entities?marker=${CONFIG_MARKER}&limit=1`)) as { items: RawEntity[] };
  const existing = items[0];
  if (existing) {
    const json = typeof existing.properties?.bindings === "string" ? (existing.properties.bindings as string) : "[]";
    return { entityId: existing.id, json };
  }
  const res = await fetch(`${BASE}/entities`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: CONFIG_NAME, markers: [CONFIG_MARKER], properties: { bindings: "[]" } }),
  });
  if (!res.ok) throw new Error(`westack create config entity → ${res.status}`);
  const created = (await res.json()) as RawEntity;
  return { entityId: created.id, json: "[]" };
}

export async function saveBindingsRaw(entityId: string, json: string): Promise<void> {
  const res = await fetch(`${BASE}/entities/${encodeURIComponent(entityId)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ properties: { bindings: json } }),
  });
  if (!res.ok) throw new Error(`westack save bindings → ${res.status}`);
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `bun test src/we3d/westack.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add src/we3d/westack.ts src/we3d/westack.test.ts
git commit -m "feat(we3d): westack client — tree, value, bindings config entity"
```

---

### Task 3: binding model + format (`src/we3d/dataBinding.ts`)

**Files:**
- Create: `src/we3d/dataBinding.ts`
- Create: `src/we3d/dataBinding.test.ts`

**Interfaces:**
- Produces:
  - `type DataBinding = { id: string; src: { entityId: string; label: string }; target: { entity: string; property: string }; format?: { round?: number; scale?: number; offset?: number; unit?: string }; enabled: boolean }`
  - `formatValue(raw: unknown, fmt?: DataBinding["format"]): string | null`
  - `parseBindings(json: string): DataBinding[]` — tolerant parse (bad JSON → `[]`)

- [ ] **Step 1: Write the failing test**

Create `src/we3d/dataBinding.test.ts`:

```ts
import { describe, expect, test } from "bun:test";

import { formatValue, parseBindings } from "./dataBinding";

describe("formatValue", () => {
  test("passes a number through as a bare string", () => {
    expect(formatValue(36.7)).toBe("36.7");
  });
  test("applies scale then offset then round, in that order", () => {
    expect(formatValue(10, { scale: 2, offset: 1, round: 0 })).toBe("21");
    expect(formatValue(36.66, { round: 1 })).toBe("36.7");
  });
  test("never appends the unit to the written value", () => {
    expect(formatValue(36.7, { unit: "°C" })).toBe("36.7");
  });
  test("returns null for absent or non-finite input so the engine skips the write", () => {
    expect(formatValue(null)).toBeNull();
    expect(formatValue(undefined)).toBeNull();
    expect(formatValue(Number.NaN)).toBeNull();
  });
  test("passes a non-numeric string through unchanged", () => {
    expect(formatValue("Vec3(0,10,0)")).toBe("Vec3(0,10,0)");
  });
});

describe("parseBindings", () => {
  test("parses a valid array", () => {
    const b = [{ id: "1", src: { entityId: "e", label: "x" }, target: { entity: "A", property: "temperature" }, enabled: true }];
    expect(parseBindings(JSON.stringify(b))).toEqual(b);
  });
  test("returns [] for malformed json rather than throwing", () => {
    expect(parseBindings("not json")).toEqual([]);
    expect(parseBindings("{}")).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test src/we3d/dataBinding.test.ts`
Expected: FAIL — `Cannot find module "./dataBinding"`.

- [ ] **Step 3: Implement**

Create `src/we3d/dataBinding.ts`:

```ts
// The binding record and the value→property formatter. A binding pushes one
// westack value into one vlk property; `format` scales/rounds a number before it
// is written. The written value is ALWAYS a bare string — the unit is a UI label
// only, never appended (a vlk numeric property would reject "36.7 °C").

export type DataBinding = {
  id: string;
  src: { entityId: string; label: string };
  target: { entity: string; property: string };
  format?: { round?: number; scale?: number; offset?: number; unit?: string };
  enabled: boolean;
};

export function formatValue(raw: unknown, fmt?: DataBinding["format"]): string | null {
  if (raw == null) return null;
  if (typeof raw === "number") {
    let n = raw;
    if (!Number.isFinite(n)) return null;
    if (fmt?.scale != null) n *= fmt.scale;
    if (fmt?.offset != null) n += fmt.offset;
    if (fmt?.round != null) {
      const f = 10 ** fmt.round;
      n = Math.round(n * f) / f;
    }
    return String(n);
  }
  if (typeof raw === "boolean") return String(raw);
  if (typeof raw === "string") return raw;
  return null;
}

export function parseBindings(json: string): DataBinding[] {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? (v as DataBinding[]) : [];
  } catch {
    return [];
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `bun test src/we3d/dataBinding.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
git add src/we3d/dataBinding.ts src/we3d/dataBinding.test.ts
git commit -m "feat(we3d): DataBinding model + value formatter"
```

---

### Task 4: binding engine + hook (`src/we3d/bindingEngine.ts`, `useSceneBindings.ts`)

**Files:**
- Create: `src/we3d/bindingEngine.ts`
- Create: `src/we3d/bindingEngine.test.ts`
- Create: `src/we3d/useSceneBindings.ts`

**Interfaces:**
- Consumes: `DataBinding`, `formatValue` (Task 3); `wsValue`, `loadBindingsRaw`, `saveBindingsRaw` (Task 2); `parseBindings` (Task 3); `we3dSetEntityProperty`, `we3dBridgeReady` (`./capi`).
- Produces:
  - `applyBindings(bindings, deps: { getValue; setProp; bridgeReady }): Promise<Record<string, string | null>>` — writes each enabled binding, returns `bindingId → written value | null`.
  - `useSceneBindings(): { bindings, reload, saveAll, lastWrites }` — the hook.

- [ ] **Step 1: Write the failing test**

Create `src/we3d/bindingEngine.test.ts`:

```ts
import { describe, expect, test } from "bun:test";

import { applyBindings } from "./bindingEngine";
import type { DataBinding } from "./dataBinding";

const bind = (over: Partial<DataBinding> = {}): DataBinding => ({
  id: "b1",
  src: { entityId: "e1", label: "Return Air Temp" },
  target: { entity: "AirVent-1", property: "temperature" },
  enabled: true,
  ...over,
});

function harness() {
  const writes: { entity: string; key: string; value: string }[] = [];
  return {
    writes,
    setProp: (entity: string, key: string, value: string) => writes.push({ entity, key, value }),
  };
}

describe("applyBindings", () => {
  test("writes the formatted value into the target property", async () => {
    const h = harness();
    await applyBindings([bind({ format: { round: 1 } })], {
      getValue: async () => 36.66,
      setProp: h.setProp,
      bridgeReady: () => true,
    });
    expect(h.writes).toEqual([{ entity: "AirVent-1", key: "temperature", value: "36.7" }]);
  });

  test("skips a disabled binding", async () => {
    const h = harness();
    await applyBindings([bind({ enabled: false })], {
      getValue: async () => 20,
      setProp: h.setProp,
      bridgeReady: () => true,
    });
    expect(h.writes).toEqual([]);
  });

  test("skips the write when the value is null (leaves the last scene value)", async () => {
    const h = harness();
    await applyBindings([bind()], {
      getValue: async () => null,
      setProp: h.setProp,
      bridgeReady: () => true,
    });
    expect(h.writes).toEqual([]);
  });

  test("writes nothing while the bridge is down", async () => {
    const h = harness();
    await applyBindings([bind()], {
      getValue: async () => 20,
      setProp: h.setProp,
      bridgeReady: () => false,
    });
    expect(h.writes).toEqual([]);
  });

  test("a failing source does not stop the other bindings", async () => {
    const h = harness();
    const a = bind({ id: "a", src: { entityId: "bad", label: "a" } });
    const b = bind({ id: "b", src: { entityId: "ok", label: "b" }, target: { entity: "V2", property: "speed" } });
    const result = await applyBindings([a, b], {
      getValue: async (id) => { if (id === "bad") throw new Error("boom"); return 5; },
      setProp: h.setProp,
      bridgeReady: () => true,
    });
    expect(h.writes).toEqual([{ entity: "V2", key: "speed", value: "5" }]);
    expect(result.a).toBeNull();
    expect(result.b).toBe("5");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test src/we3d/bindingEngine.test.ts`
Expected: FAIL — `Cannot find module "./bindingEngine"`.

- [ ] **Step 3: Implement the pure engine**

Create `src/we3d/bindingEngine.ts`:

```ts
// The pure heart of scene-binding: given the bindings and three injected
// capabilities (read a value, write a property, is the bridge up), apply every
// enabled binding once. Kept free of React and of the concrete capi/westack
// modules so it is exhaustively unit-testable; the hook wires the real deps.

import { formatValue, type DataBinding } from "./dataBinding";

export type ApplyDeps = {
  getValue: (entityId: string) => Promise<unknown>;
  setProp: (entity: string, key: string, value: string) => void;
  bridgeReady: () => boolean;
};

export async function applyBindings(
  bindings: DataBinding[],
  deps: ApplyDeps,
): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  if (!deps.bridgeReady()) return out;
  await Promise.all(
    bindings
      .filter((b) => b.enabled)
      .map(async (b) => {
        try {
          const raw = await deps.getValue(b.src.entityId);
          const str = formatValue(raw, b.format);
          if (str == null) { out[b.id] = null; return; }
          deps.setProp(b.target.entity, b.target.property, str);
          out[b.id] = str;
        } catch {
          // Contain per binding: one dead source must not stop the rest, and a
          // dropped poll leaves the last good value in the scene.
          out[b.id] = null;
        }
      }),
  );
  return out;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `bun test src/we3d/bindingEngine.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Implement the hook**

Create `src/we3d/useSceneBindings.ts`:

```ts
// React glue for the binding engine: loads bindings from westack, applies them on
// an interval (v1 polling; a WS push path can replace `applyBindings`'s data dep
// later), and exposes save/reload for the modal. Mount it once in the Live scene
// so bindings drive the scene whether or not the modal is open.

import { useCallback, useEffect, useRef, useState } from "react";

import { we3dBridgeReady, we3dSetEntityProperty } from "./capi";
import { applyBindings } from "./bindingEngine";
import { parseBindings, type DataBinding } from "./dataBinding";
import { loadBindingsRaw, saveBindingsRaw, wsValue } from "./westack";

const POLL_MS = 3000;

export function useSceneBindings() {
  const [bindings, setBindings] = useState<DataBinding[]>([]);
  const [lastWrites, setLastWrites] = useState<Record<string, string | null>>({});
  const cfgId = useRef<string | null>(null);
  const bindingsRef = useRef<DataBinding[]>([]);
  bindingsRef.current = bindings;

  const reload = useCallback(async () => {
    const { entityId, json } = await loadBindingsRaw();
    cfgId.current = entityId;
    setBindings(parseBindings(json));
  }, []);

  const saveAll = useCallback(async (next: DataBinding[]) => {
    setBindings(next);
    // Narrow into a local — a ref's `.current` is not narrowed across the await,
    // so `saveBindingsRaw(cfgId.current, …)` would be `string | null` to tsc.
    let id = cfgId.current;
    if (!id) {
      const loaded = await loadBindingsRaw();
      id = loaded.entityId;
      cfgId.current = id;
    }
    await saveBindingsRaw(id, JSON.stringify(next));
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      const writes = await applyBindings(bindingsRef.current, {
        getValue: wsValue,
        setProp: we3dSetEntityProperty,
        bridgeReady: we3dBridgeReady,
      });
      if (!cancelled) setLastWrites(writes);
    };
    void tick();
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  return { bindings, reload, saveAll, lastWrites };
}
```

- [ ] **Step 6: Typecheck**

Run: `bunx tsc --noEmit`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add src/we3d/bindingEngine.ts src/we3d/bindingEngine.test.ts src/we3d/useSceneBindings.ts
git commit -m "feat(we3d): binding engine + useSceneBindings hook (polling)"
```

---

### Task 5: Modal primitive + vlk property picker

**Files:**
- Modify: `src/ui/prim.tsx` (add `Modal`)
- Create: `src/we3d/VlkPropertyPicker.tsx`
- Create: `src/we3d/VlkPropertyPicker.test.tsx`

**Interfaces:**
- Consumes: `we3dEntityChildren`, `we3dEntityProperties` (`./capi`).
- Produces:
  - `Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode })` from `../ui/prim`
  - `VlkPropertyPicker({ onPick }: { onPick: (entity: string, property: string) => void })` — a lazy scene tree; selecting an entity lists its properties; clicking a property calls `onPick`.

- [ ] **Step 1: Write the failing test (property picker)**

Create `src/we3d/VlkPropertyPicker.test.tsx`:

```tsx
import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

afterEach(cleanup);

// Stub the capi bridge the picker reads from.
mock.module("./capi", () => ({
  we3dEntityChildren: (name?: string) =>
    name === "AirVent-1"
      ? []
      : [{ name: "AirVent-1", class: "AirVent", childCount: 0, enabled: true }],
  we3dEntityProperties: (name: string) =>
    name === "AirVent-1" ? [{ name: "temperature", value: "18" }, { name: "speed", value: "0" }] : [],
}));

const { VlkPropertyPicker } = await import("./VlkPropertyPicker");

describe("VlkPropertyPicker", () => {
  test("picks an entity+property and reports it", async () => {
    const picked: string[] = [];
    render(<VlkPropertyPicker onPick={(e, p) => picked.push(`${e}.${p}`)} />);

    fireEvent.click(await screen.findByText("AirVent-1"));
    fireEvent.click(await screen.findByText("temperature"));

    expect(picked).toEqual(["AirVent-1.temperature"]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test src/we3d/VlkPropertyPicker.test.tsx`
Expected: FAIL — `Cannot find module "./VlkPropertyPicker"`.

- [ ] **Step 3: Add the `Modal` primitive**

In `src/ui/prim.tsx`, add (keep the file's existing import of `ReactNode`; it already imports from "react"):

```tsx
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.55)",
        display: "grid",
        placeItems: "center",
        zIndex: 1000,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(920px, 92vw)",
          maxHeight: "88vh",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          background: "var(--bg-1, #14171c)",
          border: "1px solid var(--line-1)",
          borderRadius: 8,
        }}
      >
        <header
          className="row"
          style={{
            justifyContent: "space-between",
            padding: "var(--s-3)",
            borderBottom: "1px solid var(--line-1)",
          }}
        >
          <span className="cap" style={{ letterSpacing: "0.14em" }}>{title}</span>
          <button type="button" className="btn-ghost" onClick={onClose} aria-label="Close">✕</button>
        </header>
        <div style={{ padding: "var(--s-3)", overflow: "auto" }}>{children}</div>
      </div>
    </div>
  );
}
```

If `src/ui/prim.tsx` does not already `import { type ReactNode } from "react"`, add it to the existing react import (the file already uses `ReactNode` in `Empty`, so it is imported — confirm and reuse).

- [ ] **Step 4: Implement the property picker**

Create `src/we3d/VlkPropertyPicker.tsx`:

```tsx
import { useEffect, useState } from "react";

import { we3dEntityChildren, we3dEntityProperties } from "./capi";
import type { EntityProperty, EntityRow } from "./capi";

// A lean scene-entity → property picker for the binding modal. Reuses the same
// lazy capi tree EntityTreePanel does, but its leaf action is "pick this
// property" rather than "show it read-only".
export function VlkPropertyPicker({ onPick }: { onPick: (entity: string, property: string) => void }) {
  const [roots, setRoots] = useState<EntityRow[] | null>(null);
  const [kids, setKids] = useState<Record<string, EntityRow[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [props, setProps] = useState<EntityProperty[] | null>(null);

  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pull = () => {
      const rows = we3dEntityChildren();
      if (rows) setRoots(rows);
      else if (++tries < 10) timer = setTimeout(pull, 500);
    };
    pull();
    return () => clearTimeout(timer);
  }, []);

  const toggle = (name: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else {
        next.add(name);
        setKids((c) => (c[name] ? c : { ...c, [name]: we3dEntityChildren(name) ?? [] }));
      }
      return next;
    });
  };

  const select = (name: string) => {
    setSelected(name);
    setProps(we3dEntityProperties(name));
  };

  const rows = (list: EntityRow[], depth: number): React.ReactNode =>
    list.map((r, i) => {
      const expandable = r.childCount > 0 && r.name !== "";
      const isOpen = expandable && expanded.has(r.name);
      return (
        <div key={`${r.name}#${i}`}>
          <div className="row" style={{ paddingLeft: 8 + depth * 14, gap: "var(--s-1)" }}>
            {expandable ? (
              <button type="button" className="btn-ghost" onClick={() => toggle(r.name)}>
                {isOpen ? "▾" : "▸"}
              </button>
            ) : (
              <span style={{ width: 16, display: "inline-block" }} />
            )}
            <button
              type="button"
              className={"btn-ghost" + (selected === r.name ? " is-selected" : "")}
              onClick={() => r.name && select(r.name)}
              style={{ flex: 1, textAlign: "left" }}
            >
              {r.name || "(unnamed)"} <span className="cap-2" style={{ color: "var(--ink-3)" }}>{r.class}</span>
            </button>
          </div>
          {isOpen && kids[r.name] && rows(kids[r.name], depth + 1)}
        </div>
      );
    });

  return (
    <div className="stack" style={{ gap: "var(--s-2)" }}>
      <div className="cap-2" style={{ color: "var(--ink-3)" }}>Scene entity</div>
      <div style={{ maxHeight: "34vh", overflow: "auto", border: "1px solid var(--line-1)", borderRadius: 6 }}>
        {roots ? rows(roots, 0) : <div className="cap-2" style={{ padding: "var(--s-2)" }}>Waiting for scene…</div>}
      </div>
      {selected && (
        <>
          <div className="cap-2" style={{ color: "var(--ink-3)" }}>{selected} · property</div>
          <div style={{ maxHeight: "22vh", overflow: "auto", border: "1px solid var(--line-1)", borderRadius: 6 }}>
            {props?.length ? (
              props.map((p, i) => (
                <button
                  key={`${p.name}#${i}`}
                  type="button"
                  className="row btn-ghost"
                  style={{ width: "100%", justifyContent: "space-between", gap: "var(--s-2)" }}
                  onClick={() => onPick(selected, p.name)}
                >
                  <span>{p.name}</span>
                  <span className="mono cap-2" style={{ color: "var(--ink-3)" }}>{p.value}</span>
                </button>
              ))
            ) : (
              <div className="cap-2" style={{ padding: "var(--s-2)" }}>No properties</div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
```

Note: if `btn-ghost`/`is-selected` classes are absent in `src/ui/system.css`, they render as unstyled buttons — acceptable; a follow-up may add them. Do not block on styling.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `bun test src/we3d/VlkPropertyPicker.test.tsx`
Expected: PASS, 1 test.

- [ ] **Step 6: Typecheck**

Run: `bunx tsc --noEmit`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add src/ui/prim.tsx src/we3d/VlkPropertyPicker.tsx src/we3d/VlkPropertyPicker.test.tsx
git commit -m "feat(we3d): Modal primitive + vlk property picker"
```

---

### Task 6: BindingModal (`src/we3d/BindingModal.tsx`)

**Files:**
- Create: `src/we3d/BindingModal.tsx`
- Create: `src/we3d/BindingModal.test.tsx`

**Interfaces:**
- Consumes: `Modal` (`../ui/prim`); `VlkPropertyPicker` (`./VlkPropertyPicker`); `wsRoots`, `wsChildren`, `wsValue` (`./westack`); `DataBinding` (`./dataBinding`); the `useSceneBindings` return shape (Task 4) is passed in as props so the modal stays testable.
- Produces: `BindingModal({ bindings, onClose, onSave }: { bindings: DataBinding[]; onClose: () => void; onSave: (next: DataBinding[]) => Promise<void> })`.

- [ ] **Step 1: Write the failing test**

Create `src/we3d/BindingModal.test.tsx`:

```tsx
import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

afterEach(cleanup);

mock.module("./westack", () => ({
  wsRoots: async () => [{ id: "p1", name: "Return Air Temp", markers: ["point"], hasValue: true }],
  wsChildren: async () => [],
  wsValue: async () => 36.7,
}));
mock.module("./VlkPropertyPicker", () => ({
  // A stub picker with a single button that reports a fixed entity+property.
  VlkPropertyPicker: ({ onPick }: { onPick: (e: string, p: string) => void }) => (
    <button type="button" onClick={() => onPick("AirVent-1", "temperature")}>pick-target</button>
  ),
}));

const { BindingModal } = await import("./BindingModal");
const { Modal } = await import("../ui/prim"); // ensure it resolves

describe("BindingModal", () => {
  test("authors a binding from a westack source + a vlk target and saves it", async () => {
    let saved: unknown = null;
    render(<BindingModal bindings={[]} onClose={() => {}} onSave={async (n) => { saved = n; }} />);

    // pick the source (a value node in the westack tree)
    fireEvent.click(await screen.findByText("Return Air Temp"));
    // pick the target via the stub picker
    fireEvent.click(screen.getByText("pick-target"));
    // bind
    fireEvent.click(screen.getByRole("button", { name: /^Bind$/ }));

    await waitFor(() => expect(saved).not.toBeNull());
    const list = saved as any[];
    expect(list).toHaveLength(1);
    expect(list[0].src.entityId).toBe("p1");
    expect(list[0].target).toEqual({ entity: "AirVent-1", property: "temperature" });
    expect(list[0].enabled).toBe(true);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test src/we3d/BindingModal.test.tsx`
Expected: FAIL — `Cannot find module "./BindingModal"`.

- [ ] **Step 3: Implement**

Create `src/we3d/BindingModal.tsx`:

```tsx
import { useCallback, useEffect, useState } from "react";

import { Modal } from "../ui/prim";
import type { DataBinding } from "./dataBinding";
import { formatValue } from "./dataBinding";
import { VlkPropertyPicker } from "./VlkPropertyPicker";
import { wsChildren, wsRoots, wsValue, type WsRow } from "./westack";

// One authoring session: pick a westack value (left), a vlk entity+property
// (right), optionally a round/scale/offset, preview the result, and Bind. The
// existing bindings are listed below with enable/remove. Persistence + the live
// engine live in useSceneBindings (passed via `bindings`/`onSave`), so this
// component is pure UI and unit-testable against stubbed westack + picker.
export function BindingModal({
  bindings,
  onClose,
  onSave,
}: {
  bindings: DataBinding[];
  onClose: () => void;
  onSave: (next: DataBinding[]) => Promise<void>;
}) {
  const [src, setSrc] = useState<{ entityId: string; label: string } | null>(null);
  const [srcValue, setSrcValue] = useState<unknown>(null);
  const [target, setTarget] = useState<{ entity: string; property: string } | null>(null);
  const [round, setRound] = useState<string>("");

  const pickSrc = useCallback(async (row: WsRow) => {
    setSrc({ entityId: row.id, label: row.name });
    try { setSrcValue(await wsValue(row.id)); } catch { setSrcValue(null); }
  }, []);

  const fmt = round === "" ? undefined : { round: Number(round) };
  const preview = src && target ? formatValue(srcValue, fmt) : null;

  const canBind = !!src && !!target;
  const bind = async () => {
    if (!src || !target) return;
    const next: DataBinding[] = [
      ...bindings,
      { id: crypto.randomUUID(), src, target, format: fmt, enabled: true },
    ];
    await onSave(next);
    setSrc(null); setTarget(null); setSrcValue(null); setRound("");
  };

  const setEnabled = (id: string, enabled: boolean) =>
    onSave(bindings.map((b) => (b.id === id ? { ...b, enabled } : b)));
  const remove = (id: string) => onSave(bindings.filter((b) => b.id !== id));

  return (
    <Modal title="Scene Bindings" onClose={onClose}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--s-3)" }}>
        <WestackTree onPick={pickSrc} selectedId={src?.entityId ?? null} />
        <VlkPropertyPicker onPick={(entity, property) => setTarget({ entity, property })} />
      </div>

      <div
        className="row"
        style={{ gap: "var(--s-3)", marginTop: "var(--s-3)", paddingTop: "var(--s-3)", borderTop: "1px solid var(--line-1)", flexWrap: "wrap" }}
      >
        <span className="cap-2">{src ? src.label : "— source —"}</span>
        <span aria-hidden>→</span>
        <span className="cap-2">{target ? `${target.entity}.${target.property}` : "— target —"}</span>
        <label className="row cap-2" style={{ gap: "var(--s-1)" }}>
          round
          <input
            value={round}
            onChange={(e) => setRound(e.target.value.replace(/[^\d]/g, ""))}
            style={{ width: 40 }}
            aria-label="round"
          />
        </label>
        <span className="mono cap-2" style={{ color: "var(--ink-3)" }}>
          {preview != null ? `= ${preview}` : ""}
        </span>
        <button type="button" onClick={bind} disabled={!canBind}>Bind</button>
      </div>

      <div className="stack" style={{ gap: "var(--s-1)", marginTop: "var(--s-3)" }}>
        {bindings.length === 0 ? (
          <div className="cap-2" style={{ color: "var(--ink-3)" }}>No bindings yet.</div>
        ) : (
          bindings.map((b) => (
            <div key={b.id} className="row" style={{ gap: "var(--s-2)", justifyContent: "space-between" }}>
              <span className="cap-2">
                {b.src.label} → {b.target.entity}.{b.target.property}
              </span>
              <span className="row" style={{ gap: "var(--s-2)" }}>
                <label className="row cap-2" style={{ gap: 4 }}>
                  <input
                    type="checkbox"
                    checked={b.enabled}
                    onChange={(e) => setEnabled(b.id, e.target.checked)}
                    aria-label={`enable ${b.id}`}
                  />
                  on
                </label>
                <button type="button" onClick={() => remove(b.id)} aria-label={`remove ${b.id}`}>✕</button>
              </span>
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}

// Lazy westack tree, inline (small enough not to be its own file). A row with
// `hasValue` is a selectable source; others expand.
function WestackTree({ onPick, selectedId }: { onPick: (row: WsRow) => void; selectedId: string | null }) {
  const [roots, setRoots] = useState<WsRow[] | null>(null);
  const [kids, setKids] = useState<Record<string, WsRow[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    wsRoots().then(setRoots).catch((e) => setError(String(e)));
  }, []);

  const toggle = async (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
    if (!kids[id]) {
      try { setKids((c) => ({ ...c, [id]: [] })); const rows = await wsChildren(id); setKids((c) => ({ ...c, [id]: rows })); }
      catch (e) { setError(String(e)); }
    }
  };

  const render = (list: WsRow[], depth: number): React.ReactNode =>
    list.map((r) => (
      <div key={r.id}>
        <div className="row" style={{ paddingLeft: 8 + depth * 14, gap: "var(--s-1)" }}>
          {r.hasValue ? (
            <span style={{ width: 16, display: "inline-block" }} />
          ) : (
            <button type="button" onClick={() => toggle(r.id)}>{expanded.has(r.id) ? "▾" : "▸"}</button>
          )}
          <button
            type="button"
            className={selectedId === r.id ? "is-selected" : ""}
            onClick={() => r.hasValue && onPick(r)}
            style={{ flex: 1, textAlign: "left", opacity: r.hasValue ? 1 : 0.8 }}
          >
            {r.name}
          </button>
        </div>
        {expanded.has(r.id) && kids[r.id] && render(kids[r.id], depth + 1)}
      </div>
    ));

  return (
    <div className="stack" style={{ gap: "var(--s-2)" }}>
      <div className="cap-2" style={{ color: "var(--ink-3)" }}>westack value</div>
      <div style={{ maxHeight: "40vh", overflow: "auto", border: "1px solid var(--line-1)", borderRadius: 6 }}>
        {error ? (
          <div className="cap-2" style={{ padding: "var(--s-2)", color: "var(--ink-3)" }}>westack unavailable — {error}</div>
        ) : roots ? (
          render(roots, 0)
        ) : (
          <div className="cap-2" style={{ padding: "var(--s-2)" }}>Loading…</div>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `bun test src/we3d/BindingModal.test.tsx`
Expected: PASS, 1 test.

- [ ] **Step 5: Typecheck**

Run: `bunx tsc --noEmit`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add src/we3d/BindingModal.tsx src/we3d/BindingModal.test.tsx
git commit -m "feat(we3d): scene-binding authoring modal"
```

---

### Task 7: wire the gear button + engine into Live

**Files:**
- Modify: `src/modules/Live.tsx`

**Interfaces:**
- Consumes: `useSceneBindings` (Task 4); `BindingModal` (Task 6); `Chip` (`../ui/prim`).

- [ ] **Step 1: Add imports**

In `src/modules/Live.tsx`, add to the imports:

```tsx
import { useSceneBindings } from "../we3d/useSceneBindings";
import { BindingModal } from "../we3d/BindingModal";
```

`Chip` is already imported from `../ui/prim`; add `useState` is already imported from "react".

- [ ] **Step 2: Wire state + engine in `LiveModule`**

Immediately after the existing `const sceneSlot = useSceneSlot<HTMLDivElement>();` line, add:

```tsx
  const { bindings, saveAll } = useSceneBindings();
  const [bindingsOpen, setBindingsOpen] = useState(false);
```

- [ ] **Step 3: Add the gear Chip to the toolbar**

In the `Module`'s `actions` prop, add a gear `Chip` after the 2D/3D toggle bar. Replace the existing `actions={ ... }` block's inner `<div className="bar" ...>` closing so it reads:

```tsx
      actions={
        <div className="bar" style={{ marginLeft: "var(--s-4)" }}>
          <Chip active={view === "plan"} onClick={() => setView("plan")}>
            2D plan
          </Chip>
          <Chip active={view === "scene"} onClick={() => setView("scene")}>
            3D scene
          </Chip>
          <Chip active={bindingsOpen} onClick={() => setBindingsOpen(true)} title="Scene bindings">
            ⚙ Bindings
          </Chip>
        </div>
      }
```

- [ ] **Step 4: Render the modal**

Just before the final closing `</Module>` in the returned JSX, add:

```tsx
      {bindingsOpen && (
        <BindingModal
          bindings={bindings}
          onClose={() => setBindingsOpen(false)}
          onSave={saveAll}
        />
      )}
```

- [ ] **Step 5: Typecheck + existing tests**

Run: `bunx tsc --noEmit`
Expected: no errors.

Run: `bun test`
Expected: the full suite passes (new we3d tests + the pre-existing ones). If a pre-existing test imports `capi` and a `mock.module("./capi", …)` from a new test leaked, confirm each test file stubs capi independently (bun isolates module mocks per test file).

- [ ] **Step 6: Manual smoke (optional, needs westack + a scene)**

Run: `WESTACK_TOKEN=<wat_token> bun run dev`, open the Live page, click **⚙ Bindings**, expand the westack tree to a value node (e.g. a Rack's *Return Air Temp*), pick a scene `AirVent` + `temperature`, Bind. Confirm the property updates in the scene within ~3 s.

- [ ] **Step 7: Commit**

```bash
git add src/modules/Live.tsx
git commit -m "feat(live): gear button opens Scene Bindings; mount the binding engine"
```

---

## Verification checklist

- [ ] `bun test` — all files pass (7 new test files + pre-existing).
- [ ] `bunx tsc --noEmit` — clean.
- [ ] Proxy: `/westack/api/...` forwards with the server-side token; non-`/api` 404s; missing token 503s.
- [ ] A binding authored in the modal persists (reload the page → it is still listed) and drives its target property live.
- [ ] Disabling a binding stops its writes; removing it deletes it from the config entity.
- [ ] No unit is ever appended to a written property value.
