# Datacenter BMS Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the datacenter BMS operator app — domain contract, mock-driven point layer, operator UI and 3D coupling — proven on rack inlet temperature across the 8 `Servers` entities.

**Architecture:** A new React entry at `src/bms/` served at `/bms`, alongside the existing event page. Pure domain logic in `src/dc/` (no React, no I/O) carries the test weight; `src/ui/` renders it; `src/scene/` couples it to the We3D player through the existing `src/we3d/capi.ts` bridge. All data comes from a seeded mock source behind a `PointSource` interface, so nothing depends on FIN.

**Tech Stack:** Bun (`bun test`, `Bun.serve` routes, HTML entrypoints), React 19, TypeScript 5.8 strict. Spec: `docs/superpowers/specs/2026-07-20-datacenter-bms-foundation-design.md`.

> **⚠️ The reference code below is superseded where review found defects.**
> Several code blocks in this plan contained real bugs that were caught in
> review and fixed after the fact — a mock closure capturing the wrong scope,
> an interface documenting a contract it did not honour, `explainStatus`
> fabricating ages and limits it did not have, and `buildModel` throwing
> despite promising it never would (including `in`-based validation that
> accepted `Object.prototype` member names as valid enum values).
>
> **The committed code in git is authoritative, not this document.** Read this
> plan for intent, sequencing and requirements; read `git log` on
> `feat/datacenter-bms-foundation` for what the code actually is. Exported
> signatures have been held stable throughout, so later tasks' briefs remain
> valid. Per-task findings and their disposition are in
> `.superpowers/sdd/progress.md`.

## Global Constraints

- Working dir: `/Users/arantir/workspace/projects/siemens-event/fin-we3d-frontend`. All paths below are relative to it.
- **Git root is the parent**, `/Users/arantir/workspace/projects/siemens-event` (initialised 2026-07-20). Work happens on branch `feat/datacenter-bms-foundation`.
- Every "Checkpoint" step means: run the stated verification, confirm it passes, **then commit**. Stage only the files that task lists. Use a conventional-commit subject, e.g. `feat(bms): add domain contract` / `test(bms): …` / `docs(bms): …`. Never commit with failing tests or type errors.
- `bunx tsc --noEmit` must pass at the end of every task.
- `bun test` must pass at the end of every task.
- `verbatimModuleSyntax` is on: **type-only imports must use `import type`**.
- Nothing in `src/dc/` may import React or touch the DOM. It is pure and I/O-free.
- Do not modify `src/we3d/`, `src/pod/`, `src/editor/`, `scripts/build-pod.ts`, or `we3dExt`. They are out of scope.
- The existing event page at `/` must keep working unchanged.
- Scene entity names are fixed and case-sensitive, exactly: `Servers`, `Servers#16F1`, `Servers#234D`, `Servers#2ED3`, `Servers#4188`, `Servers#52A9`, `Servers#6A76`, `Servers#C9CE`.
- ASHRAE rack inlet-temp thresholds are exactly `alarmLo: 15, warnLo: 18, warnHi: 27, alarmHi: 32` (°C).
- Badge severity order is exactly `alarm > warn > stale > unknown > ok`.
- Status must never be conveyed by colour alone — every status carries a distinct glyph.

---

### Task 1: Verify the scene's status-tint hook

The spec's one real unknown. **No later task may depend on a guess here.** This task produces a recorded decision, not code.

**Files:**
- Create: `docs/superpowers/notes/2026-07-20-scene-tint-probe.md`

**Interfaces:**
- Consumes: nothing.
- Produces: a decision recorded as `MECHANISM: style` | `MECHANISM: message` | `MECHANISM: none`, consumed by Task 13.

- [ ] **Step 1: Start the dev server**

Run: `bun run dev`
Expected: `siemens-event on http://localhost:9902`

- [ ] **Step 2: Open the event page and wait for the scene**

Open `http://localhost:9902/` in Chrome. Wait until the boot veil fades (up to ~60 s on first load; the vpk is 62 MB).

- [ ] **Step 3: Confirm the CAPI bridge is reachable**

In the DevTools console of the **top-level page**, run:

```js
const w = document.getElementById("we3d-frame").contentWindow;
typeof w.WE3D_CAPI.EntityGetChildren
```

Expected: `"function"`. If it is `"undefined"`, the bridge has not finished initialising — wait and retry.

- [ ] **Step 4: Inspect a rack entity's property table**

```js
w.WE3D_CAPI.EntityProperties("Servers#16F1")
```

Expected: an array of `{name, value}`. **Record the full output in the notes file.** Look specifically for a `style` property.

- [ ] **Step 5: Try the `style` write**

```js
w.WE3D_CAPI.EntitySetProperty("Servers#16F1", "style", "alarm");
```

Watch the rack in the 3D view. Record whether its appearance changes, and whether re-reading `EntityProperties` shows the new value.

- [ ] **Step 6: If `style` did nothing, try the authored-message path**

```js
w.WE3D_CAPI.EntitySendMessage(w.WE3D_CAPI.MSG.Custom0, "Servers#16F1", "alarm", "");
```

Try `Custom0` through `Custom7`. Record any visible change.

- [ ] **Step 7: Record the decision**

Write `docs/superpowers/notes/2026-07-20-scene-tint-probe.md` containing the raw `EntityProperties` output, what each attempt did, and a final line that is exactly one of:

```
MECHANISM: style          # EntitySetProperty(entity, "style", <status>) tints the entity
MECHANISM: message        # EntitySendMessage(MSG.CustomN, entity, <status>) tints it — record N
MECHANISM: none           # neither works; scene authoring needed in Vlk (out of scope)
```

- [ ] **Step 8: Checkpoint**

Verify the notes file exists and ends with one of the three exact `MECHANISM:` lines. Report the mechanism found — Task 13 branches on it.

---

### Task 2: Domain contract

**Files:**
- Create: `src/dc/contract.ts`
- Test: `src/dc/contract.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `EquipKind`, `PointRole`, `Thresholds`, `RoleMeta`, `ROLE_META`, `KIND_ROLES`.

- [ ] **Step 1: Write the failing test**

```ts
// src/dc/contract.test.ts
import { describe, expect, test } from "bun:test";

import { KIND_ROLES, ROLE_META, type PointRole } from "./contract";

describe("ROLE_META", () => {
  test("every role named in KIND_ROLES has a ROLE_META entry", () => {
    for (const [kind, roles] of Object.entries(KIND_ROLES)) {
      for (const role of [...roles.required, ...roles.optional]) {
        expect(ROLE_META[role], `${kind} → ${role}`).toBeDefined();
      }
    }
  });

  test("rack inlet temp carries the ASHRAE envelope", () => {
    expect(ROLE_META.inletTemp.thresholds).toEqual({
      alarmLo: 15,
      warnLo: 18,
      warnHi: 27,
      alarmHi: 32,
    });
    expect(ROLE_META.inletTemp.unit).toBe("°C");
  });
});

describe("KIND_ROLES", () => {
  test("rack requires inletTemp and offers outletTemp + power", () => {
    expect(KIND_ROLES.rack.required).toEqual(["inletTemp"]);
    expect(KIND_ROLES.rack.optional).toEqual(["outletTemp", "power"]);
  });

  test("the other four kinds are declared but unpopulated in this spec", () => {
    for (const kind of ["crac", "chiller", "switchgear", "vent"] as const) {
      expect(KIND_ROLES[kind].required).toEqual([]);
      expect(KIND_ROLES[kind].optional).toEqual([]);
    }
  });

  test("thresholds are ascending where defined", () => {
    for (const role of Object.keys(ROLE_META) as PointRole[]) {
      const t = ROLE_META[role].thresholds;
      if (!t) continue;
      const bounds = [t.alarmLo, t.warnLo, t.warnHi, t.alarmHi].filter(
        (n): n is number => n !== undefined,
      );
      const sorted = [...bounds].sort((a, b) => a - b);
      expect(bounds, role).toEqual(sorted);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/dc/contract.test.ts`
Expected: FAIL — `Cannot find module './contract'`

- [ ] **Step 3: Write the implementation**

```ts
// src/dc/contract.ts
// The datacenter domain contract. Pure declarations — this module is what the
// FIN model must eventually be built to satisfy, and what the app binds by
// role name. It never parses Haystack tags at runtime.

export type EquipKind = "rack" | "crac" | "chiller" | "switchgear" | "vent";

export type PointRole = "inletTemp" | "outletTemp" | "power" | "runState";

//! Ascending bounds. Omit a pair to disable that side of the band.
export type Thresholds = {
  alarmLo?: number;
  warnLo?: number;
  warnHi?: number;
  alarmHi?: number;
};

export type RoleMeta = {
  label: string;
  unit: string;
  type: "number" | "bool" | "enum";
  thresholds?: Thresholds;
};

// Rack inlet temperature follows the ASHRAE thermal guidelines: recommended
// envelope 18–27 °C, A1 allowable 15–32 °C. Outside allowable is an alarm;
// the margins between recommended and allowable are warnings.
export const ROLE_META: Record<PointRole, RoleMeta> = {
  inletTemp: {
    label: "Inlet temp",
    unit: "°C",
    type: "number",
    thresholds: { alarmLo: 15, warnLo: 18, warnHi: 27, alarmHi: 32 },
  },
  outletTemp: { label: "Outlet temp", unit: "°C", type: "number" },
  power: { label: "Power", unit: "kW", type: "number" },
  runState: { label: "Run state", unit: "", type: "bool" },
};

// All five kinds are declared so the record is total, but only `rack` is
// populated in this spec — the other verticals fill in their own.
// Readonly because every layer imports this module: a mutable shared array
// would let one consumer corrupt the contract for all the others.
export const KIND_ROLES: Record<
  EquipKind,
  { readonly required: readonly PointRole[]; readonly optional: readonly PointRole[] }
> = {
  rack: { required: ["inletTemp"], optional: ["outletTemp", "power"] },
  crac: { required: [], optional: [] },
  chiller: { required: [], optional: [] },
  switchgear: { required: [], optional: [] },
  vent: { required: [], optional: [] },
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test src/dc/contract.test.ts`
Expected: PASS, 5 tests

- [ ] **Step 5: Checkpoint**

Run: `bunx tsc --noEmit && bun test`
Expected: no type errors; all tests pass. Record the test count.

---

### Task 3: Point source interface and seeded mock

**Files:**
- Create: `src/dc/source.ts`, `src/dc/source-mock.ts`
- Test: `src/dc/source-mock.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `Sample`, `PointSource`, `mockValueAt(refIndex, elapsedMs, seed): number`, `createMockSource(opts): PointSource`.

`mockValueAt` is pure so the whole value schedule is testable without timers. `createMockSource` is the thin `setInterval` wrapper around it.

- [ ] **Step 1: Write the failing test**

```ts
// src/dc/source-mock.test.ts
import { describe, expect, test } from "bun:test";

import { mockValueAt, createMockSource } from "./source-mock";

describe("mockValueAt", () => {
  test("is deterministic for a given seed", () => {
    expect(mockValueAt(3, 12_000, 7)).toBe(mockValueAt(3, 12_000, 7));
  });

  test("differs between seeds", () => {
    expect(mockValueAt(3, 12_000, 7)).not.toBe(mockValueAt(3, 12_000, 8));
  });

  test("racks rest inside the ASHRAE recommended envelope", () => {
    for (let i = 0; i < 8; i++) {
      const v = mockValueAt(i, 5_000, 1);
      expect(v, `rack ${i}`).toBeGreaterThanOrEqual(18);
      expect(v, `rack ${i}`).toBeLessThanOrEqual(27);
    }
  });

  test("rack 0 crosses into the warn band after 20 s", () => {
    const v = mockValueAt(0, 25_000, 1);
    expect(v).toBeGreaterThan(27);
    expect(v).toBeLessThanOrEqual(32);
  });

  test("rack 0 crosses into the alarm band after 40 s", () => {
    expect(mockValueAt(0, 45_000, 1)).toBeGreaterThan(32);
  });

  test("the excursion touches only rack 0", () => {
    for (let i = 1; i < 8; i++) {
      expect(mockValueAt(i, 45_000, 1), `rack ${i}`).toBeLessThanOrEqual(27);
    }
  });
});

describe("createMockSource", () => {
  test("emits a sample per ref on the first tick and stops on unsubscribe", async () => {
    const source = createMockSource({ seed: 1, intervalMs: 10 });
    const seen: string[] = [];
    const stop = source.subscribe(["a", "b"], (updates) => {
      for (const [ref, sample] of updates) {
        seen.push(ref);
        expect(sample.ok).toBe(true);
        expect(typeof sample.value).toBe("number");
      }
    });
    await Bun.sleep(35);
    stop();
    const countAtStop = seen.length;
    expect(countAtStop).toBeGreaterThanOrEqual(2);
    expect(new Set(seen)).toEqual(new Set(["a", "b"]));
    await Bun.sleep(30);
    expect(seen.length).toBe(countAtStop);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/dc/source-mock.test.ts`
Expected: FAIL — `Cannot find module './source-mock'`

- [ ] **Step 3: Write the interface**

```ts
// src/dc/source.ts
// One interface, two implementations: the seeded mock today, a FIN-backed
// source later. The UI never learns which one it is bound to.

export type Sample = {
  value: number | boolean | string | null;
  ts: number; // epoch ms when the value was read
  ok: boolean; // false = read error; callers must render this as stale, not 0
};

export interface PointSource {
  //! Subscribe to refs. Returns an unsubscribe function. The callback fires
  //! with only the refs that changed on that tick.
  subscribe(refs: string[], cb: (updates: Map<string, Sample>) => void): () => void;
}
```

- [ ] **Step 4: Write the mock**

```ts
// src/dc/source-mock.ts
// Seeded mock source: reproducible in tests, and scripted so the warn and
// alarm paths are reachable on a fixed schedule instead of by luck.
import type { PointSource, Sample } from "./source";

const EXCURSION_WARN_MS = 20_000;
const EXCURSION_ALARM_MS = 40_000;
const DEFAULT_INTERVAL_MS = 1_000; // 1 Hz — the cadence FIN will provide

// mulberry32: small, fast, fully determined by its seed.
function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

//! Inlet temperature for rack `refIndex` at `elapsedMs` since the source
//! started. Pure: same inputs always give the same value, so the whole
//! schedule is testable without timers.
//!
//! Base 20.0–24.9 °C spread across racks, ±0.8 °C drift that re-rolls once a
//! second, plus a scripted excursion on rack 0 only: +9 °C at 20 s (into the
//! warn band) and +14 °C at 40 s (into alarm). The drift is deliberately
//! narrower than each band's margin, so a band is never straddled.
export function mockValueAt(refIndex: number, elapsedMs: number, seed: number): number {
  const base = 20 + refIndex * 0.7;
  const second = Math.floor(elapsedMs / 1000);
  const drift = (mulberry32(seed + refIndex * 1000 + second)() - 0.5) * 1.6;
  let excursion = 0;
  if (refIndex === 0) {
    if (elapsedMs >= EXCURSION_ALARM_MS) excursion = 14;
    else if (elapsedMs >= EXCURSION_WARN_MS) excursion = 9;
  }
  return Math.round((base + drift + excursion) * 10) / 10;
}

//! A PointSource that ticks `mockValueAt` for each subscribed ref. Ref order
//! determines rack index, so the excursion always lands on the first ref.
export function createMockSource(opts: { seed?: number; intervalMs?: number } = {}): PointSource {
  const seed = opts.seed ?? 1;
  const intervalMs = opts.intervalMs ?? DEFAULT_INTERVAL_MS;
  return {
    subscribe(refs, cb) {
      const started = Date.now();
      const tick = () => {
        const now = Date.now();
        const updates = new Map<string, Sample>();
        refs.forEach((ref, i) => {
          updates.set(ref, { value: mockValueAt(i, now - started, seed), ts: now, ok: true });
        });
        cb(updates);
      };
      tick(); // emit immediately so the UI is never blank for a whole interval
      const timer = setInterval(tick, intervalMs);
      return () => clearInterval(timer);
    },
  };
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `bun test src/dc/source-mock.test.ts`
Expected: PASS, 7 tests

- [ ] **Step 6: Checkpoint**

Run: `bunx tsc --noEmit && bun test`
Expected: no type errors; all tests pass.

---

### Task 4: Status derivation

**Files:**
- Create: `src/dc/status.ts`
- Test: `src/dc/status.test.ts`

**Interfaces:**
- Consumes: `Thresholds`, `PointRole`, `ROLE_META` (Task 2); `Sample` (Task 3).
- Produces: `Status`, `STATUS_SEVERITY`, `DEFAULT_STALE_AFTER_MS`, `statusForSample(sample, thresholds, now, staleAfterMs?)`, `worstStatus(list)`, `explainStatus(role, sample, thresholds, status)`.

- [ ] **Step 1: Write the failing test**

```ts
// src/dc/status.test.ts
import { describe, expect, test } from "bun:test";

import { ROLE_META } from "./contract";
import type { Sample } from "./source";
import { explainStatus, statusForSample, worstStatus } from "./status";

const TH = ROLE_META.inletTemp.thresholds!;
const NOW = 1_000_000;
const at = (value: number | null, ageMs = 0, ok = true): Sample => ({
  value,
  ts: NOW - ageMs,
  ok,
});

describe("statusForSample — ASHRAE bands", () => {
  test("inside the recommended envelope is ok, inclusive at both ends", () => {
    expect(statusForSample(at(18), TH, NOW)).toBe("ok");
    expect(statusForSample(at(22.5), TH, NOW)).toBe("ok");
    expect(statusForSample(at(27), TH, NOW)).toBe("ok");
  });

  test("the allowable margins are warn, inclusive at the outer edges", () => {
    expect(statusForSample(at(15), TH, NOW)).toBe("warn");
    expect(statusForSample(at(17.9), TH, NOW)).toBe("warn");
    expect(statusForSample(at(27.1), TH, NOW)).toBe("warn");
    expect(statusForSample(at(32), TH, NOW)).toBe("warn");
  });

  test("outside allowable is alarm", () => {
    expect(statusForSample(at(14.9), TH, NOW)).toBe("alarm");
    expect(statusForSample(at(32.1), TH, NOW)).toBe("alarm");
  });
});

describe("statusForSample — non-value states", () => {
  test("no sample at all is unknown", () => {
    expect(statusForSample(undefined, TH, NOW)).toBe("unknown");
  });

  test("a null value is unknown", () => {
    expect(statusForSample(at(null), TH, NOW)).toBe("unknown");
  });

  test("a read error is stale, never a value", () => {
    expect(statusForSample(at(22, 0, false), TH, NOW)).toBe("stale");
  });

  test("stale exactly at the boundary, fresh just inside it", () => {
    expect(statusForSample(at(22, 4_999), TH, NOW)).toBe("ok");
    expect(statusForSample(at(22, 5_000), TH, NOW)).toBe("stale");
  });

  test("staleness outranks the value — a stale alarm reads stale", () => {
    expect(statusForSample(at(40, 9_000), TH, NOW)).toBe("stale");
  });

  test("with no thresholds a fresh value is ok", () => {
    expect(statusForSample(at(999), undefined, NOW)).toBe("ok");
  });
});

describe("worstStatus", () => {
  test("ranks alarm > warn > stale > unknown > ok", () => {
    expect(worstStatus(["ok", "warn", "alarm", "stale"])).toBe("alarm");
    expect(worstStatus(["ok", "stale", "warn"])).toBe("warn");
    expect(worstStatus(["ok", "unknown", "stale"])).toBe("stale");
    expect(worstStatus(["ok", "unknown"])).toBe("unknown");
    expect(worstStatus(["ok", "ok"])).toBe("ok");
  });

  test("an empty list is unknown — nothing bound means nothing known", () => {
    expect(worstStatus([])).toBe("unknown");
  });
});

describe("explainStatus", () => {
  test("names the breached bound for an alarm", () => {
    expect(explainStatus("inletTemp", at(33.4), TH, "alarm", NOW)).toBe(
      "Inlet temp 33.4 °C above 32 °C alarm limit",
    );
  });

  test("names the breached bound for a low alarm", () => {
    expect(explainStatus("inletTemp", at(12), TH, "alarm", NOW)).toBe(
      "Inlet temp 12 °C below 15 °C alarm limit",
    );
  });

  test("names the breached bound for a warning", () => {
    expect(explainStatus("inletTemp", at(29), TH, "warn", NOW)).toBe(
      "Inlet temp 29 °C above 27 °C recommended limit",
    );
  });

  test("reports the age of a stale reading", () => {
    expect(explainStatus("inletTemp", at(22, 12_000), TH, "stale", NOW)).toBe(
      "Inlet temp last updated 12 s ago",
    );
  });

  test("says unbound rather than anything about a value", () => {
    expect(explainStatus("inletTemp", undefined, TH, "unknown", NOW)).toBe(
      "Inlet temp is not bound to a point",
    );
  });

  test("states the healthy value when ok", () => {
    expect(explainStatus("inletTemp", at(22.5), TH, "ok", NOW)).toBe(
      "Inlet temp 22.5 °C within 18–27 °C",
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/dc/status.test.ts`
Expected: FAIL — `Cannot find module './status'`

- [ ] **Step 3: Write the implementation**

```ts
// src/dc/status.ts
// Pure status derivation. The rule that shapes everything here: missing data
// must never look like good data — a dead point is `stale` (with its age
// shown), an unbound role is `unknown`, and neither is ever rendered as 0.
import type { PointRole, Thresholds } from "./contract";
import { ROLE_META } from "./contract";
import type { Sample } from "./source";

export type Status = "ok" | "warn" | "alarm" | "stale" | "unknown";

//! Five missed samples at the 1 Hz cadence.
export const DEFAULT_STALE_AFTER_MS = 5_000;

// Badge ranking only. The detail drawer shows every role's own state and the
// roll-up counts stale/unknown separately, so neither hides behind a warn.
export const STATUS_SEVERITY: Record<Status, number> = {
  alarm: 4,
  warn: 3,
  stale: 2,
  unknown: 1,
  ok: 0,
};

//! Staleness is checked before the value: a reading we can no longer trust
//! must not be reported as an alarm we would act on.
export function statusForSample(
  sample: Sample | undefined,
  thresholds: Thresholds | undefined,
  now: number,
  staleAfterMs: number = DEFAULT_STALE_AFTER_MS,
): Status {
  if (!sample || sample.value === null) return "unknown";
  if (!sample.ok) return "stale";
  if (now - sample.ts >= staleAfterMs) return "stale";
  if (typeof sample.value !== "number" || !thresholds) return "ok";

  const v = sample.value;
  const { alarmLo, warnLo, warnHi, alarmHi } = thresholds;
  if (alarmLo !== undefined && v < alarmLo) return "alarm";
  if (alarmHi !== undefined && v > alarmHi) return "alarm";
  if (warnLo !== undefined && v < warnLo) return "warn";
  if (warnHi !== undefined && v > warnHi) return "warn";
  return "ok";
}

//! Worst of a set, for an equip's single badge. Empty means nothing is bound.
export function worstStatus(list: Status[]): Status {
  if (list.length === 0) return "unknown";
  return list.reduce((a, b) => (STATUS_SEVERITY[b] > STATUS_SEVERITY[a] ? b : a));
}

//! Why this status, in words. A red dot does not tell an operator what to do.
//! `now` is a parameter rather than a Date.now() call so the sentence is
//! deterministic and testable.
export function explainStatus(
  role: PointRole,
  sample: Sample | undefined,
  thresholds: Thresholds | undefined,
  status: Status,
  now: number,
): string {
  const meta = ROLE_META[role];
  const unit = meta.unit ? ` ${meta.unit}` : "";

  if (status === "unknown") return `${meta.label} is not bound to a point`;
  if (status === "stale") {
    const age = sample ? Math.round((now - sample.ts) / 1000) : 0;
    return `${meta.label} last updated ${age} s ago`;
  }

  const v = sample?.value;
  if (status === "alarm" && typeof v === "number" && thresholds) {
    if (thresholds.alarmHi !== undefined && v > thresholds.alarmHi) {
      return `${meta.label} ${v}${unit} above ${thresholds.alarmHi}${unit} alarm limit`;
    }
    return `${meta.label} ${v}${unit} below ${thresholds.alarmLo}${unit} alarm limit`;
  }
  if (status === "warn" && typeof v === "number" && thresholds) {
    if (thresholds.warnHi !== undefined && v > thresholds.warnHi) {
      return `${meta.label} ${v}${unit} above ${thresholds.warnHi}${unit} recommended limit`;
    }
    return `${meta.label} ${v}${unit} below ${thresholds.warnLo}${unit} recommended limit`;
  }
  if (thresholds?.warnLo !== undefined && thresholds.warnHi !== undefined) {
    return `${meta.label} ${v}${unit} within ${thresholds.warnLo}–${thresholds.warnHi}${unit}`;
  }
  return `${meta.label} ${v}${unit}`;
}
```

Note: `explainStatus` for `stale` uses `Date.now()` against the sample's own `ts`. The test constructs samples relative to a fixed `NOW` equal to real wall-clock only in age terms, so build the stale test sample as `{ value: 22, ts: Date.now() - 12_000, ok: true }` if the fixed-`NOW` helper drifts. Adjust the helper, not the implementation.

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test src/dc/status.test.ts`
Expected: PASS, 17 tests

- [ ] **Step 5: Checkpoint**

Run: `bunx tsc --noEmit && bun test`
Expected: no type errors; all tests pass.

---

### Task 5: Config types, model builder and diagnostics

**Files:**
- Create: `src/dc/config.ts`, `src/dc/model.ts`
- Test: `src/dc/model.test.ts`

**Interfaces:**
- Consumes: `EquipKind`, `PointRole`, `Thresholds`, `KIND_ROLES`, `ROLE_META` (Task 2).
- Produces: `PointBindingConfig`, `EquipBindingConfig`, `HallConfig`, `DcConfig`, `ConfigStore`, `Equip`, `Diagnostic`, `buildModel(config)`, `refsOf(equips)`.

- [ ] **Step 1: Write the failing test**

```ts
// src/dc/model.test.ts
import { describe, expect, test } from "bun:test";

import type { DcConfig } from "./config";
import { buildModel, refsOf } from "./model";

const cfg = (equips: DcConfig["equips"]): DcConfig => ({ version: 1, equips, halls: [] });

const rack = (equipId: string, entity: string) => ({
  equipId,
  kind: "rack" as const,
  entity,
  points: [{ name: "inletTemp" as const, ref: `@mock:${equipId}:inletTemp` }],
});

describe("buildModel", () => {
  test("builds one equip per config entry, clean", () => {
    const { equips, diagnostics } = buildModel(cfg([rack("rack-01", "Servers")]));
    expect(equips).toHaveLength(1);
    expect(equips[0].entity).toBe("Servers");
    expect(diagnostics).toEqual([]);
  });

  test("drops a duplicate equipId, keeping the first", () => {
    const { equips, diagnostics } = buildModel(
      cfg([rack("rack-01", "Servers"), rack("rack-01", "Servers#16F1")]),
    );
    expect(equips).toHaveLength(1);
    expect(equips[0].entity).toBe("Servers");
    expect(diagnostics[0].code).toBe("duplicate-equip-id");
  });

  test("drops an entry with an unknown kind but keeps the rest", () => {
    const { equips, diagnostics } = buildModel(
      cfg([
        { ...rack("rack-01", "Servers"), kind: "toaster" as never },
        rack("rack-02", "Servers#16F1"),
      ]),
    );
    expect(equips.map((e) => e.equipId)).toEqual(["rack-02"]);
    expect(diagnostics[0].code).toBe("unknown-kind");
  });

  test("drops an entry with no entity name", () => {
    const { equips, diagnostics } = buildModel(cfg([rack("rack-01", "")]));
    expect(equips).toEqual([]);
    expect(diagnostics[0].code).toBe("empty-entity");
  });

  test("keeps an equip missing a required role but flags it", () => {
    const { equips, diagnostics } = buildModel(
      cfg([{ equipId: "rack-01", kind: "rack", entity: "Servers", points: [] }]),
    );
    expect(equips).toHaveLength(1);
    expect(diagnostics[0].code).toBe("missing-required-role");
    expect(diagnostics[0].equipId).toBe("rack-01");
  });

  test("drops a point whose role is not in the contract", () => {
    const { equips, diagnostics } = buildModel(
      cfg([
        {
          ...rack("rack-01", "Servers"),
          points: [
            { name: "inletTemp", ref: "@a" },
            { name: "humidity" as never, ref: "@b" },
          ],
        },
      ]),
    );
    expect(equips[0].points.map((p) => p.role)).toEqual(["inletTemp"]);
    expect(diagnostics[0].code).toBe("unknown-role");
  });

  test("per-equip thresholds override the contract defaults", () => {
    const { equips } = buildModel(
      cfg([{ ...rack("rack-01", "Servers"), thresholds: { inletTemp: { alarmHi: 40 } } }]),
    );
    expect(equips[0].thresholds.inletTemp).toEqual({ alarmHi: 40 });
  });

  test("falls back to the contract thresholds when unset", () => {
    const { equips } = buildModel(cfg([rack("rack-01", "Servers")]));
    expect(equips[0].thresholds.inletTemp?.alarmHi).toBe(32);
  });
});

describe("refsOf", () => {
  test("collects every ref, deduplicated", () => {
    const { equips } = buildModel(cfg([rack("rack-01", "Servers"), rack("rack-02", "Servers#16F1")]));
    expect(refsOf(equips)).toEqual(["@mock:rack-01:inletTemp", "@mock:rack-02:inletTemp"]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/dc/model.test.ts`
Expected: FAIL — `Cannot find module './config'`

- [ ] **Step 3: Write the config types**

```ts
// src/dc/config.ts
// The binding configuration. `entity` is why this is configuration and not
// code: "Servers#16F1" belongs to one scene, and the domain must not know it.
import type { EquipKind, PointRole, Thresholds } from "./contract";

export type PointBindingConfig = {
  name: PointRole;
  ref: string;
  unit?: string;
};

export type EquipBindingConfig = {
  equipId: string; // stable app id, e.g. "rack-03"
  kind: EquipKind;
  entity: string; // scene entity name, e.g. "Servers#16F1"
  equipRef?: string; // FIN equip @ref — unused until the FIN spec
  hall?: string; // e.g. "3F-DC-Room"
  points: PointBindingConfig[];
  thresholds?: Partial<Record<PointRole, Thresholds>>;
};

export type HallConfig = {
  id: string; // e.g. "3F-DC-Room"
  label: string; // e.g. "Data Hall 3F"
  floor: number; // FloorManager.floor value
  lookEntity?: string; // camera target, e.g. "3F_POS_LOOK"
};

export type DcConfig = {
  version: 1;
  equips: EquipBindingConfig[];
  halls: HallConfig[];
};

export interface ConfigStore {
  load(): Promise<DcConfig>;
  save(config: DcConfig): Promise<void>;
}
```

- [ ] **Step 4: Write the model builder**

```ts
// src/dc/model.ts
// Config → runtime model. Every rejection produces a diagnostic rather than a
// throw: one bad entry must not blank the whole operator view, and the
// diagnostics are what the configurator will eventually surface.
import type { DcConfig, EquipBindingConfig } from "./config";
import type { EquipKind, PointRole, Thresholds } from "./contract";
import { KIND_ROLES, ROLE_META } from "./contract";

export type EquipPoint = { role: PointRole; ref: string; unit: string };

export type Equip = {
  equipId: string;
  kind: EquipKind;
  entity: string;
  hall?: string;
  points: EquipPoint[];
  thresholds: Partial<Record<PointRole, Thresholds>>;
};

export type DiagnosticCode =
  | "duplicate-equip-id"
  | "unknown-kind"
  | "empty-entity"
  | "unknown-role"
  | "missing-required-role";

export type Diagnostic = { code: DiagnosticCode; equipId?: string; message: string };

function isEquipKind(k: string): k is EquipKind {
  return k in KIND_ROLES;
}

function isPointRole(r: string): r is PointRole {
  return r in ROLE_META;
}

//! Build the equipment model from configuration. Never throws.
export function buildModel(config: DcConfig): { equips: Equip[]; diagnostics: Diagnostic[] } {
  const equips: Equip[] = [];
  const diagnostics: Diagnostic[] = [];
  const seen = new Set<string>();

  for (const entry of config.equips) {
    if (seen.has(entry.equipId)) {
      diagnostics.push({
        code: "duplicate-equip-id",
        equipId: entry.equipId,
        message: `Duplicate equipId "${entry.equipId}" — keeping the first entry`,
      });
      continue;
    }
    if (!isEquipKind(entry.kind)) {
      diagnostics.push({
        code: "unknown-kind",
        equipId: entry.equipId,
        message: `Unknown kind "${entry.kind}" on "${entry.equipId}"`,
      });
      continue;
    }
    if (!entry.entity) {
      diagnostics.push({
        code: "empty-entity",
        equipId: entry.equipId,
        message: `"${entry.equipId}" has no scene entity`,
      });
      continue;
    }
    seen.add(entry.equipId);
    equips.push(toEquip(entry, entry.kind, diagnostics));
  }

  return { equips, diagnostics };
}

function toEquip(
  entry: EquipBindingConfig,
  kind: EquipKind,
  diagnostics: Diagnostic[],
): Equip {
  const points: EquipPoint[] = [];
  for (const p of entry.points ?? []) {
    if (!isPointRole(p.name)) {
      diagnostics.push({
        code: "unknown-role",
        equipId: entry.equipId,
        message: `Unknown role "${p.name}" on "${entry.equipId}"`,
      });
      continue;
    }
    points.push({ role: p.name, ref: p.ref, unit: p.unit ?? ROLE_META[p.name].unit });
  }

  for (const required of KIND_ROLES[kind].required) {
    if (!points.some((p) => p.role === required)) {
      diagnostics.push({
        code: "missing-required-role",
        equipId: entry.equipId,
        message: `"${entry.equipId}" has no ${required} binding`,
      });
    }
  }

  const thresholds: Partial<Record<PointRole, Thresholds>> = {};
  for (const p of points) {
    const override = entry.thresholds?.[p.role];
    const fallback = ROLE_META[p.role].thresholds;
    if (override) thresholds[p.role] = override;
    else if (fallback) thresholds[p.role] = fallback;
  }

  return {
    equipId: entry.equipId,
    kind,
    entity: entry.entity,
    hall: entry.hall,
    points,
    thresholds,
  };
}

//! Every ref the model needs, deduplicated — the subscription set.
export function refsOf(equips: Equip[]): string[] {
  return [...new Set(equips.flatMap((e) => e.points.map((p) => p.ref)))];
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `bun test src/dc/model.test.ts`
Expected: PASS, 9 tests

- [ ] **Step 6: Checkpoint**

Run: `bunx tsc --noEmit && bun test`
Expected: no type errors; all tests pass.

---

### Task 6: Sample store

**Files:**
- Create: `src/dc/store.ts`
- Test: `src/dc/store.test.ts`

**Interfaces:**
- Consumes: `PointSource`, `Sample` (Task 3).
- Produces: `SampleMap`, `SampleStore`, `createSampleStore(source, refs)`.

`getSnapshot` must return the **same** Map reference between updates — `useSyncExternalStore` re-renders forever otherwise. That invariant is what the test pins.

- [ ] **Step 1: Write the failing test**

```ts
// src/dc/store.test.ts
import { describe, expect, test } from "bun:test";

import type { PointSource, Sample } from "./source";
import { createSampleStore } from "./store";

function manualSource(): PointSource & { push(ref: string, s: Sample): void; subscribers: number } {
  let cb: ((u: Map<string, Sample>) => void) | null = null;
  return {
    subscribers: 0,
    subscribe(_refs, callback) {
      cb = callback;
      this.subscribers++;
      return () => {
        cb = null;
        this.subscribers--;
      };
    },
    push(ref, s) {
      cb?.(new Map([[ref, s]]));
    },
  };
}

const sample = (value: number): Sample => ({ value, ts: 1000, ok: true });

describe("createSampleStore", () => {
  test("starts empty", () => {
    const store = createSampleStore(manualSource(), ["@a"]);
    expect(store.getSnapshot().size).toBe(0);
    store.stop();
  });

  test("records pushed samples", () => {
    const src = manualSource();
    const store = createSampleStore(src, ["@a"]);
    src.push("@a", sample(21));
    expect(store.getSnapshot().get("@a")?.value).toBe(21);
    store.stop();
  });

  test("returns a stable snapshot reference between updates", () => {
    const src = manualSource();
    const store = createSampleStore(src, ["@a"]);
    src.push("@a", sample(21));
    const first = store.getSnapshot();
    expect(store.getSnapshot()).toBe(first);
    src.push("@a", sample(22));
    expect(store.getSnapshot()).not.toBe(first);
    store.stop();
  });

  test("notifies subscribers on update and stops after unsubscribe", () => {
    const src = manualSource();
    const store = createSampleStore(src, ["@a"]);
    let calls = 0;
    const unsub = store.subscribe(() => calls++);
    src.push("@a", sample(21));
    expect(calls).toBe(1);
    unsub();
    src.push("@a", sample(22));
    expect(calls).toBe(1);
    store.stop();
  });

  test("stop() releases the source subscription", () => {
    const src = manualSource();
    const store = createSampleStore(src, ["@a"]);
    expect(src.subscribers).toBe(1);
    store.stop();
    expect(src.subscribers).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/dc/store.test.ts`
Expected: FAIL — `Cannot find module './store'`

- [ ] **Step 3: Write the implementation**

```ts
// src/dc/store.ts
// Holds the latest sample per ref and notifies React. The snapshot reference
// is replaced only when a value actually arrives — useSyncExternalStore
// re-renders in a loop if getSnapshot returns a fresh object every call.
import type { PointSource, Sample } from "./source";

export type SampleMap = ReadonlyMap<string, Sample>;

export type SampleStore = {
  subscribe(cb: () => void): () => void;
  getSnapshot(): SampleMap;
  stop(): void;
};

export function createSampleStore(source: PointSource, refs: string[]): SampleStore {
  let snapshot: SampleMap = new Map();
  const listeners = new Set<() => void>();

  const unsubscribeSource = source.subscribe(refs, (updates) => {
    const next = new Map(snapshot);
    for (const [ref, sample] of updates) next.set(ref, sample);
    snapshot = next;
    for (const l of listeners) l();
  });

  return {
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getSnapshot: () => snapshot,
    stop() {
      unsubscribeSource();
      listeners.clear();
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test src/dc/store.test.ts`
Expected: PASS, 5 tests

- [ ] **Step 5: Checkpoint**

Run: `bunx tsc --noEmit && bun test`
Expected: no type errors; all tests pass.

---

### Task 7: Rack fixture and local config store

**Files:**
- Create: `src/dc/fixture-racks.ts`, `src/dc/config-local.ts`
- Test: `src/dc/config-local.test.ts`

**Interfaces:**
- Consumes: `DcConfig`, `ConfigStore` (Task 5).
- Produces: `RACK_FIXTURE: DcConfig`, `createLocalConfigStore(fallback, storageKey?)`.

- [ ] **Step 1: Write the failing test**

```ts
// src/dc/config-local.test.ts
import { describe, expect, test } from "bun:test";

import { createLocalConfigStore } from "./config-local";
import { RACK_FIXTURE } from "./fixture-racks";
import { buildModel } from "./model";

describe("RACK_FIXTURE", () => {
  test("binds all 8 Servers entities with no diagnostics", () => {
    const { equips, diagnostics } = buildModel(RACK_FIXTURE);
    expect(equips).toHaveLength(8);
    expect(diagnostics).toEqual([]);
  });

  test("names the scene entities exactly", () => {
    expect(RACK_FIXTURE.equips.map((e) => e.entity)).toEqual([
      "Servers",
      "Servers#16F1",
      "Servers#234D",
      "Servers#2ED3",
      "Servers#4188",
      "Servers#52A9",
      "Servers#6A76",
      "Servers#C9CE",
    ]);
  });

  test("declares the 3F data hall", () => {
    expect(RACK_FIXTURE.halls.find((h) => h.id === "3F-DC-Room")?.floor).toBe(3);
  });
});

describe("createLocalConfigStore", () => {
  test("returns the fallback when storage is empty", async () => {
    const store = createLocalConfigStore(RACK_FIXTURE, "bms.test.empty");
    expect((await store.load()).equips).toHaveLength(8);
  });

  test("round-trips a saved config", async () => {
    const store = createLocalConfigStore(RACK_FIXTURE, "bms.test.roundtrip");
    const trimmed = { ...RACK_FIXTURE, equips: RACK_FIXTURE.equips.slice(0, 2) };
    await store.save(trimmed);
    expect((await store.load()).equips).toHaveLength(2);
    localStorage.removeItem("bms.test.roundtrip");
  });

  test("falls back when stored JSON is corrupt", async () => {
    localStorage.setItem("bms.test.corrupt", "{not json");
    const store = createLocalConfigStore(RACK_FIXTURE, "bms.test.corrupt");
    expect((await store.load()).equips).toHaveLength(8);
    localStorage.removeItem("bms.test.corrupt");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/dc/config-local.test.ts`
Expected: FAIL — `Cannot find module './config-local'`

- [ ] **Step 3: Write the fixture**

```ts
// src/dc/fixture-racks.ts
// The rack thermal slice: the 8 `Servers` entities of 3F-DC-Room bound to
// mock refs. Ref order is load-bearing for the mock source — the first ref
// carries the scripted warn/alarm excursion.
import type { DcConfig, EquipBindingConfig } from "./config";

const ENTITIES = [
  "Servers",
  "Servers#16F1",
  "Servers#234D",
  "Servers#2ED3",
  "Servers#4188",
  "Servers#52A9",
  "Servers#6A76",
  "Servers#C9CE",
] as const;

const equips: EquipBindingConfig[] = ENTITIES.map((entity, i) => {
  const equipId = `rack-${String(i + 1).padStart(2, "0")}`;
  return {
    equipId,
    kind: "rack",
    entity,
    hall: "3F-DC-Room",
    points: [{ name: "inletTemp", ref: `@mock:${equipId}:inletTemp` }],
  };
});

export const RACK_FIXTURE: DcConfig = {
  version: 1,
  equips,
  halls: [
    { id: "1F", label: "Level 1", floor: 1, lookEntity: "1F_POS_LOOK" },
    { id: "2F", label: "Level 2", floor: 2, lookEntity: "2F_POS_LOOK" },
    { id: "3F-DC-Room", label: "Data Hall 3F", floor: 3, lookEntity: "3F_POS_LOOK" },
    { id: "4F", label: "Level 4", floor: 4, lookEntity: "4F_POS_LOOK" },
  ],
};
```

- [ ] **Step 4: Write the local config store**

```ts
// src/dc/config-local.ts
// Dev-side ConfigStore: the checked-in fixture with a localStorage overlay.
// FinRecordConfigStore arrives later behind the same interface.
import type { ConfigStore, DcConfig } from "./config";

export function createLocalConfigStore(
  fallback: DcConfig,
  storageKey = "bms.config",
): ConfigStore {
  return {
    async load() {
      try {
        const raw = localStorage.getItem(storageKey);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw) as DcConfig;
        if (parsed?.version !== 1 || !Array.isArray(parsed.equips)) return fallback;
        return parsed;
      } catch {
        // Corrupt storage must never blank the operator view.
        return fallback;
      }
    },
    async save(config) {
      localStorage.setItem(storageKey, JSON.stringify(config));
    },
  };
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `bun test src/dc/config-local.test.ts`
Expected: PASS, 6 tests

- [ ] **Step 6: Checkpoint**

Run: `bunx tsc --noEmit && bun test`
Expected: no type errors; all tests pass.

---

### Task 8: BMS entry, design tokens and shell skeleton

First runnable milestone — `/bms` loads the scene with an empty operator chrome.

**Files:**
- Create: `src/bms/index.html`, `src/bms/bms.tsx`, `src/bms/BmsApp.tsx`, `src/ui/bms.css`, `src/ui/BootVeil.tsx`, `src/ui/ErrorBoundary.tsx`
- Modify: `server.ts:27-28` (imports), `server.ts:98-101` (routes)

**Interfaces:**
- Consumes: nothing.
- Produces: `BootVeil({ slow, title, kicker })`, `ErrorBoundary({ children })`, the `--st-*` CSS custom properties, and a running `/bms` route.

- [ ] **Step 1: Write the boot veil component**

Extracted from `src/App.tsx:50-59` so both pages share it. `src/App.tsx` is **not** modified in this task — extraction there is Task 11.

```tsx
// src/ui/BootVeil.tsx
// Cover shown until the player posts onstartup. Same markup the event page
// uses, so `.veil` styling in styles.css and bms.css stays in sync.
export function BootVeil({ slow, title, kicker }: { slow: boolean; title: string; kicker: string }) {
  return (
    <div className="veil">
      <div className="veil-mark">
        <span className="veil-kicker">{kicker}</span>
        <span className="veil-title">{title}</span>
      </div>
      <div className="veil-bar" />
      <div className="veil-status">
        {slow ? "Still loading — large scene (~70 MB)" : "Preparing experience"}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Write the error boundary**

A render crash must not leave an operator staring at a blank screen with no
idea whether the plant is on fire. It fails to a visible, explicit message.

```tsx
// src/ui/ErrorBoundary.tsx
import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode };
type State = { message: string | null };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { message: null };

  static getDerivedStateFromError(error: unknown): State {
    return { message: error instanceof Error ? error.message : String(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error("[bms] render crash:", error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.message === null) return this.props.children;
    return (
      <div className="bms-crash" role="alert">
        <strong>The operator view stopped updating.</strong>
        <p>Reload the page. Equipment status shown before this point is no longer live.</p>
        <code>{this.state.message}</code>
      </div>
    );
  }
}
```

- [ ] **Step 3: Write the design tokens**

```css
/* src/ui/bms.css */
/* Extends the event page's industrial-control-room language. Petrol is not
   just the brand accent here — it IS the resting state, which is why warn and
   alarm need their own hues rather than tints of it. */
@import "../styles.css";

:root {
  --st-ok: #00a0a0;
  --st-warn: #e8a33d;
  --st-alarm: #ff4d4d;
  --st-stale: #6b7f82;
  --st-unknown: transparent;
  --st-unknown-line: rgba(234, 244, 244, 0.35);

  --panel-bg: rgba(4, 20, 22, 0.72);
  --panel-line: rgba(234, 244, 244, 0.18);
}

.bms {
  position: fixed;
  inset: 0;
  background: var(--petrol-deep);
}

.bms-scene {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
  display: block;
}

.bms-chrome {
  position: absolute;
  inset: 0;
  z-index: 20;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.6s ease 0.3s;
}

.bms.is-live .bms-chrome {
  opacity: 1;
}

.bms-chrome > * {
  pointer-events: auto;
}

.bms-crash {
  position: absolute;
  inset: 0;
  z-index: 40;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 32px;
  background: var(--petrol-deep);
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 12px;
  text-align: center;
}

.bms-crash strong { color: var(--st-alarm); font-size: 14px; }
.bms-crash code { color: rgba(234, 244, 244, 0.6); }
```

- [ ] **Step 4: Write the shell**

```tsx
// src/bms/BmsApp.tsx
import { useEffect, useState } from "react";

import { WE3D_FRAME_ID } from "../we3d/capi";
import { BootVeil } from "../ui/BootVeil";

const SCENE_URL = "/niLang/We3D_ra.html?vlk.airflow.gpu=1&OpenFile=/Siemens_138.vpk";

export function BmsApp() {
  const [live, setLive] = useState(false);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.cmd === "onstartup") setLive(true);
    };
    window.addEventListener("message", onMessage);
    const slowTimer = setTimeout(() => setSlow(true), 30_000);
    return () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(slowTimer);
    };
  }, []);

  return (
    <div className={live ? "bms is-live" : "bms"}>
      <iframe
        id={WE3D_FRAME_ID}
        className="bms-scene"
        src={SCENE_URL}
        title="We3D scene"
        allow="fullscreen"
      />
      <div className="bms-chrome" />
      {!live && <BootVeil slow={slow} kicker="Datacenter" title="BMS" />}
    </div>
  );
}
```

- [ ] **Step 5: Write the entry pair**

```html
<!-- src/bms/index.html -->
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Datacenter BMS</title>
    <script type="module" src="./bms.tsx"></script>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
```

```tsx
// src/bms/bms.tsx
import { createRoot } from "react-dom/client";

import "@fontsource-variable/archivo";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "../ui/bms.css";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { BmsApp } from "./BmsApp";

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <BmsApp />
  </ErrorBoundary>,
);

// Caches the .vpk in the Cache API — Chrome's HTTP cache won't hold a body
// that large, so without this every reload re-downloads the full scene.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
```

- [ ] **Step 6: Register the route**

In `server.ts`, add the import beside the existing two (line 27-28), keeping alphabetical order:

```ts
import bms from "./src/bms/index.html";
import editor from "./src/editor/index.html";
import index from "./src/index.html";
```

and add the route to the `routes` object (line 98-101):

```ts
  routes: {
    "/": index,
    "/bms": bms,
    "/editor": editor,
  },
```

Also add `/bms` to the route list in the header comment at `server.ts:6-10`:

```
//   /bms                    → the datacenter BMS app (src/bms/index.html)
```

- [ ] **Step 7: Verify it runs**

Run: `bun run dev`, then open `http://localhost:9902/bms`
Expected: boot veil reading "DATACENTER / BMS", then the 3D scene once the player starts. No console errors.

- [ ] **Step 8: Verify the event page still works**

Open `http://localhost:9902/`
Expected: unchanged — branding HUD, floor navigator, entity tree all still render.

- [ ] **Step 9: Checkpoint**

Run: `bunx tsc --noEmit && bun test`
Expected: no type errors; all tests pass. Record that both `/` and `/bms` load.

---

### Task 9: Status glyph, equipment list and roll-up

**Files:**
- Create: `src/ui/StatusGlyph.tsx`, `src/ui/EquipList.tsx`, `src/ui/Rollup.tsx`, `src/dc/equip-status.ts`
- Modify: `src/ui/bms.css` (append), `src/bms/BmsApp.tsx`
- Test: `src/dc/equip-status.test.ts`

**Interfaces:**
- Consumes: `Equip` (Task 5), `SampleMap` (Task 6), `statusForSample`/`worstStatus` (Task 4).
- Produces: `equipStatus(equip, samples, now)`, `countByStatus(list)`, `StatusGlyph({status})`, `EquipList({equips, samples, now, selected, onSelect})`, `Rollup({counts})`.

`equip-status.ts` lives in `src/dc/` rather than `src/ui/`: it is pure, imports
no React, and both `src/ui/` and `src/scene/` consume it. Putting it in `ui`
would force `scene` to depend on `ui`.

- [ ] **Step 1: Write the failing test**

```ts
// src/dc/equip-status.test.ts
import { describe, expect, test } from "bun:test";

import type { Equip } from "./model";
import type { Sample } from "./source";
import { countByStatus, equipStatus, isSourceDown } from "./equip-status";

const NOW = 1_000_000;
const equip = (points: Equip["points"]): Equip => ({
  equipId: "rack-01",
  kind: "rack",
  entity: "Servers",
  points,
  thresholds: { inletTemp: { alarmLo: 15, warnLo: 18, warnHi: 27, alarmHi: 32 } },
});
const inlet = { role: "inletTemp" as const, ref: "@a", unit: "°C" };
const samples = (value: number, ageMs = 0): Map<string, Sample> =>
  new Map([["@a", { value, ts: NOW - ageMs, ok: true } as Sample]]);

describe("equipStatus", () => {
  test("reports the worst role status", () => {
    expect(equipStatus(equip([inlet]), samples(33), NOW).status).toBe("alarm");
    expect(equipStatus(equip([inlet]), samples(22), NOW).status).toBe("ok");
  });

  test("an equip with no points is unknown", () => {
    expect(equipStatus(equip([]), new Map(), NOW).status).toBe("unknown");
  });

  test("exposes the per-role breakdown for the drawer", () => {
    const result = equipStatus(equip([inlet]), samples(29), NOW);
    expect(result.roles).toHaveLength(1);
    expect(result.roles[0].role).toBe("inletTemp");
    expect(result.roles[0].status).toBe("warn");
    expect(result.roles[0].sample?.value).toBe(29);
  });
});

describe("countByStatus", () => {
  test("counts each status, including zeroes", () => {
    expect(countByStatus(["ok", "ok", "alarm", "unknown"])).toEqual({
      ok: 2,
      warn: 0,
      alarm: 1,
      stale: 0,
      unknown: 1,
    });
  });
});

describe("isSourceDown", () => {
  test("true when every bound equip has gone stale at once", () => {
    expect(isSourceDown({ ok: 0, warn: 0, alarm: 0, stale: 3, unknown: 0 })).toBe(true);
  });

  test("false while anything is still fresh", () => {
    expect(isSourceDown({ ok: 1, warn: 0, alarm: 0, stale: 3, unknown: 0 })).toBe(false);
  });

  test("false when there is nothing bound to be stale about", () => {
    expect(isSourceDown({ ok: 0, warn: 0, alarm: 0, stale: 0, unknown: 4 })).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/dc/equip-status.test.ts`
Expected: FAIL — `Cannot find module './equip-status'`

- [ ] **Step 3: Write the status derivation helper**

```ts
// src/dc/equip-status.ts
// Rolls per-point status up to an equip: the per-role breakdown the drawer
// shows, plus the single worst status used for the badge. Pure — no React.
import type { PointRole } from "./contract";
import type { Equip } from "./model";
import type { Sample } from "./source";
import type { SampleMap } from "./store";
import type { Status } from "./status";
import { statusForSample, worstStatus } from "./status";

export type RoleStatus = {
  role: PointRole;
  ref: string;
  unit: string;
  sample: Sample | undefined;
  status: Status;
};

export type EquipStatus = { status: Status; roles: RoleStatus[] };

export function equipStatus(equip: Equip, samples: SampleMap, now: number): EquipStatus {
  const roles: RoleStatus[] = equip.points.map((p) => {
    const sample = samples.get(p.ref);
    return {
      role: p.role,
      ref: p.ref,
      unit: p.unit,
      sample,
      status: statusForSample(sample, equip.thresholds[p.role], now),
    };
  });
  return { status: worstStatus(roles.map((r) => r.status)), roles };
}

export function countByStatus(list: Status[]): Record<Status, number> {
  const counts: Record<Status, number> = { ok: 0, warn: 0, alarm: 0, stale: 0, unknown: 0 };
  for (const s of list) counts[s]++;
  return counts;
}

//! Every bound equip going stale at once means the source is gone, not that
//! each rack independently died — that distinction is worth a banner.
//! Unbound equipment is a config gap and doesn't count either way.
export function isSourceDown(counts: Record<Status, number>): boolean {
  const bound = counts.ok + counts.warn + counts.alarm + counts.stale;
  return bound > 0 && counts.stale === bound;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test src/dc/equip-status.test.ts`
Expected: PASS, 8 tests

- [ ] **Step 5: Write the status glyph**

```tsx
// src/ui/StatusGlyph.tsx
// Status is NEVER colour-only: each state carries a distinct shape. Control
// rooms have colour-vision-deficient operators and red-vs-amber is exactly
// the confusion that costs someone a data hall.
import type { Status } from "../dc/status";

const GLYPH: Record<Status, string> = {
  ok: "●",
  warn: "◆",
  alarm: "▲",
  stale: "◌",
  unknown: "○",
};

const LABEL: Record<Status, string> = {
  ok: "OK",
  warn: "Warning",
  alarm: "Alarm",
  stale: "Stale",
  unknown: "Unbound",
};

export function StatusGlyph({ status }: { status: Status }) {
  return (
    <span className={`sg sg-${status}`} role="img" aria-label={LABEL[status]} title={LABEL[status]}>
      {GLYPH[status]}
    </span>
  );
}

export { LABEL as STATUS_LABEL };
```

- [ ] **Step 6: Write the list and roll-up**

```tsx
// src/ui/EquipList.tsx
import { equipStatus } from "../dc/equip-status";
import type { Equip } from "../dc/model";
import type { SampleMap } from "../dc/store";
import { StatusGlyph } from "./StatusGlyph";

export function EquipList({
  equips,
  samples,
  now,
  selected,
  onSelect,
}: {
  equips: Equip[];
  samples: SampleMap;
  now: number;
  selected: string | null;
  onSelect: (equipId: string) => void;
}) {
  return (
    <div className="eqlist">
      <span className="eqlist-label">Equipment</span>
      <ul className="eqlist-rows">
        {equips.map((e) => {
          const { status, roles } = equipStatus(e, samples, now);
          const primary = roles[0];
          const reading =
            primary?.sample && typeof primary.sample.value === "number" && status !== "unknown"
              ? `${primary.sample.value} ${primary.unit}`
              : "—";
          return (
            <li key={e.equipId}>
              <button
                type="button"
                className={"eqrow" + (selected === e.equipId ? " is-selected" : "")}
                onClick={() => onSelect(e.equipId)}
              >
                <StatusGlyph status={status} />
                <span className="eqrow-name">{e.equipId}</span>
                <span className="eqrow-value">{reading}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
```

```tsx
// src/ui/Rollup.tsx
import type { Status } from "../dc/status";
import { StatusGlyph } from "./StatusGlyph";

// `unbound` is the operator-facing label for the `unknown` status.
const ORDER: { status: Status; label: string }[] = [
  { status: "alarm", label: "Alarm" },
  { status: "warn", label: "Warn" },
  { status: "stale", label: "Stale" },
  { status: "unknown", label: "Unbound" },
  { status: "ok", label: "OK" },
];

export function Rollup({ counts }: { counts: Record<Status, number> }) {
  return (
    <div className="rollup">
      {ORDER.map(({ status, label }) => (
        <span key={status} className="rollup-item">
          <StatusGlyph status={status} />
          <span className="rollup-n">{counts[status]}</span>
          <span className="rollup-label">{label}</span>
        </span>
      ))}
    </div>
  );
}
```

- [ ] **Step 7: Append the styles**

Append to `src/ui/bms.css`:

```css
/* ---- status glyphs ---- */
.sg { font-size: 11px; line-height: 1; }
.sg-ok { color: var(--st-ok); }
.sg-warn { color: var(--st-warn); }
.sg-stale { color: var(--st-stale); }
.sg-unknown { color: var(--st-unknown-line); }
.sg-alarm { color: var(--st-alarm); animation: sg-pulse 1.2s ease-in-out infinite; }

/* Alarm is the only thing on screen permitted to move. */
@keyframes sg-pulse { 50% { opacity: 0.35; } }

@media (prefers-reduced-motion: reduce) {
  .sg-alarm { animation: none; }
}

/* ---- equipment list ---- */
.eqlist {
  position: absolute;
  top: 28px;
  right: 32px;
  width: 260px;
  padding: 14px;
  background: var(--panel-bg);
  border: 1px solid var(--panel-line);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
}

.eqlist-label,
.rollup-label {
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.3em;
  text-transform: uppercase;
  color: rgba(234, 244, 244, 0.5);
}

.eqlist-rows { list-style: none; margin: 10px 0 0; padding: 0; }

.eqrow {
  display: grid;
  grid-template-columns: 16px 1fr auto;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 7px 6px;
  border: 0;
  border-left: 2px solid transparent;
  background: none;
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 11px;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.eqrow:hover { background: rgba(234, 244, 244, 0.06); }
.eqrow.is-selected { border-left-color: var(--petrol); background: rgba(0, 160, 160, 0.16); }
.eqrow-value { color: rgba(234, 244, 244, 0.7); }

/* ---- roll-up ---- */
.rollup {
  position: absolute;
  left: 32px;
  bottom: 26px;
  display: flex;
  gap: 18px;
  align-items: center;
}

.rollup-item { display: flex; align-items: center; gap: 6px; }

.rollup-n {
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--ink);
}

/* ---- source-down banner ---- */
.srcdown {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  padding: 9px 32px;
  background: rgba(255, 77, 77, 0.16);
  border-bottom: 1px solid var(--st-alarm);
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  text-align: center;
}
```

- [ ] **Step 8: Wire them into the shell**

Replace the body of `src/bms/BmsApp.tsx` with the wired version. `now` ticks once a second so `stale` transitions render without a new sample arriving — a dead point must go grey on its own.

```tsx
// src/bms/BmsApp.tsx
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { createLocalConfigStore } from "../dc/config-local";
import { countByStatus, equipStatus, isSourceDown } from "../dc/equip-status";
import { RACK_FIXTURE } from "../dc/fixture-racks";
import { buildModel, refsOf, type Equip } from "../dc/model";
import { createMockSource } from "../dc/source-mock";
import { createSampleStore } from "../dc/store";
import { BootVeil } from "../ui/BootVeil";
import { EquipList } from "../ui/EquipList";
import { Rollup } from "../ui/Rollup";
import { WE3D_FRAME_ID } from "../we3d/capi";

const SCENE_URL = "/niLang/We3D_ra.html?vlk.airflow.gpu=1&OpenFile=/Siemens_138.vpk";
const EMPTY: ReadonlyMap<string, never> = new Map();

export function BmsApp() {
  const [live, setLive] = useState(false);
  const [slow, setSlow] = useState(false);
  const [equips, setEquips] = useState<Equip[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.cmd === "onstartup") setLive(true);
    };
    window.addEventListener("message", onMessage);
    const slowTimer = setTimeout(() => setSlow(true), 30_000);
    const clock = setInterval(() => setNow(Date.now()), 1_000);
    return () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(slowTimer);
      clearInterval(clock);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    createLocalConfigStore(RACK_FIXTURE)
      .load()
      .then((config) => {
        if (cancelled) return;
        const { equips, diagnostics } = buildModel(config);
        for (const d of diagnostics) console.warn(`[bms] ${d.code}: ${d.message}`);
        setEquips(equips);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const store = useMemo(
    () => (equips.length ? createSampleStore(createMockSource({ seed: 1 }), refsOf(equips)) : null),
    [equips],
  );
  useEffect(() => () => store?.stop(), [store]);

  const samples = useSyncExternalStore(
    store ? store.subscribe : () => () => {},
    store ? store.getSnapshot : () => EMPTY,
  );

  const counts = countByStatus(equips.map((e) => equipStatus(e, samples, now).status));

  return (
    <div className={live ? "bms is-live" : "bms"}>
      <iframe
        id={WE3D_FRAME_ID}
        className="bms-scene"
        src={SCENE_URL}
        title="We3D scene"
        allow="fullscreen"
      />
      <div className="bms-chrome">
        {isSourceDown(counts) && (
          <div className="srcdown" role="alert">
            Data source unavailable — all readings stale
          </div>
        )}
        <EquipList
          equips={equips}
          samples={samples}
          now={now}
          selected={selected}
          onSelect={(id) => setSelected((cur) => (cur === id ? null : id))}
        />
        <Rollup counts={counts} />
      </div>
      {!live && <BootVeil slow={slow} kicker="Datacenter" title="BMS" />}
    </div>
  );
}
```

- [ ] **Step 9: Verify in the browser**

Run: `bun run dev`, open `http://localhost:9902/bms`
Expected: 8 rack rows with petrol `●` glyphs and temperatures near 20–25 °C; roll-up reads `8 OK`. After 20 s `rack-01` turns amber `◆`; after 40 s it turns red `▲` and pulses. Roll-up counts follow.

- [ ] **Step 10: Checkpoint**

Run: `bunx tsc --noEmit && bun test`
Expected: no type errors; all tests pass. Record the observed warn/alarm transition times.

---

### Task 10: Detail drawer

**Files:**
- Create: `src/ui/EquipDetail.tsx`
- Modify: `src/ui/bms.css` (append), `src/bms/BmsApp.tsx`

**Interfaces:**
- Consumes: `Equip` (Task 5), `equipStatus` (Task 9), `explainStatus` (Task 4), `STATUS_LABEL` (Task 9).
- Produces: `EquipDetail({ equip, samples, now, onClose })`.

- [ ] **Step 1: Write the component**

```tsx
// src/ui/EquipDetail.tsx
import { ROLE_META } from "../dc/contract";
import { equipStatus } from "../dc/equip-status";
import type { Equip } from "../dc/model";
import { explainStatus } from "../dc/status";
import type { SampleMap } from "../dc/store";
import { StatusGlyph, STATUS_LABEL } from "./StatusGlyph";

export function EquipDetail({
  equip,
  samples,
  now,
  onClose,
}: {
  equip: Equip;
  samples: SampleMap;
  now: number;
  onClose: () => void;
}) {
  const { status, roles } = equipStatus(equip, samples, now);

  return (
    <aside className="eqdetail">
      <header className="eqdetail-head">
        <StatusGlyph status={status} />
        <span className="eqdetail-id">{equip.equipId}</span>
        <button type="button" className="eqdetail-close" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </header>

      <dl className="eqdetail-meta">
        <dt>Kind</dt>
        <dd>{equip.kind}</dd>
        <dt>Entity</dt>
        <dd>{equip.entity}</dd>
        <dt>Hall</dt>
        <dd>{equip.hall ?? "—"}</dd>
        <dt>Status</dt>
        <dd>{STATUS_LABEL[status]}</dd>
      </dl>

      {roles.length === 0 ? (
        <p className="eqdetail-empty">No points bound to this equipment.</p>
      ) : (
        <ul className="eqdetail-roles">
          {roles.map((r) => (
            <li key={r.role} className="eqdetail-role">
              <div className="eqdetail-rolehead">
                <StatusGlyph status={r.status} />
                <span>{ROLE_META[r.role].label}</span>
                <span className="eqdetail-value">
                  {typeof r.sample?.value === "number" && r.status !== "unknown"
                    ? `${r.sample.value} ${r.unit}`
                    : "—"}
                </span>
              </div>
              {/* Why, not just what — a red dot doesn't tell an operator what to do. */}
              <p className="eqdetail-why">
                {explainStatus(r.role, r.sample, equip.thresholds[r.role], r.status, now)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
```

- [ ] **Step 2: Append the styles**

```css
/* ---- detail drawer ---- */
.eqdetail {
  position: absolute;
  top: 28px;
  right: 308px;
  width: 300px;
  padding: 16px;
  background: var(--panel-bg);
  border: 1px solid var(--panel-line);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 11px;
  animation: eqdetail-in 0.28s cubic-bezier(0.2, 0.7, 0.2, 1);
}

@keyframes eqdetail-in {
  from { opacity: 0; transform: translateX(8px); }
  to { opacity: 1; transform: none; }
}

@media (prefers-reduced-motion: reduce) {
  .eqdetail { animation: none; }
}

.eqdetail-head { display: flex; align-items: center; gap: 9px; }

.eqdetail-id {
  flex: 1;
  font-family: var(--font-display);
  font-size: 14px;
  letter-spacing: 0.18em;
  text-transform: uppercase;
}

.eqdetail-close {
  border: 0; background: none; cursor: pointer;
  color: rgba(234, 244, 244, 0.6); font-size: 12px;
}
.eqdetail-close:hover { color: var(--ink); }

.eqdetail-meta {
  display: grid;
  grid-template-columns: 68px 1fr;
  gap: 4px 10px;
  margin: 14px 0;
  padding: 12px 0;
  border-top: 1px solid var(--panel-line);
  border-bottom: 1px solid var(--panel-line);
}
.eqdetail-meta dt { color: rgba(234, 244, 244, 0.5); }
.eqdetail-meta dd { margin: 0; }

.eqdetail-roles { list-style: none; margin: 0; padding: 0; }
.eqdetail-role + .eqdetail-role { margin-top: 12px; }

.eqdetail-rolehead { display: flex; align-items: center; gap: 9px; }
.eqdetail-value { margin-left: auto; }

.eqdetail-why {
  margin: 5px 0 0 25px;
  color: rgba(234, 244, 244, 0.62);
  line-height: 1.5;
}

.eqdetail-empty { color: rgba(234, 244, 244, 0.62); }
```

- [ ] **Step 3: Wire it into the shell**

In `src/bms/BmsApp.tsx`, add the import:

```tsx
import { EquipDetail } from "../ui/EquipDetail";
```

and render it inside `.bms-chrome`, immediately after `<EquipList … />`:

```tsx
        {selected && equips.some((e) => e.equipId === selected) && (
          <EquipDetail
            equip={equips.find((e) => e.equipId === selected)!}
            samples={samples}
            now={now}
            onClose={() => setSelected(null)}
          />
        )}
```

- [ ] **Step 4: Verify in the browser**

Run: `bun run dev`, open `http://localhost:9902/bms`, click a rack row.
Expected: drawer opens left of the list showing kind, entity, hall, status, and a sentence like `Inlet temp 22.5 °C within 18–27 °C`. Wait for `rack-01`'s excursion and confirm the sentence becomes `Inlet temp 29.x °C above 27 °C recommended limit`, then `… above 32 °C alarm limit`. Clicking the row again or ✕ closes it.

- [ ] **Step 5: Checkpoint**

Run: `bunx tsc --noEmit && bun test`
Expected: no type errors; all tests pass.

---

### Task 11: Hall navigator

Generalises `FloorPanel` to be config-driven and shares it with the event page.

**Files:**
- Create: `src/scene/commands.ts`, `src/ui/HallNav.tsx`
- Modify: `src/bms/BmsApp.tsx`, `src/ui/bms.css` (append), `src/App.tsx:50-59`
- Test: `src/scene/commands.test.ts`

**Interfaces:**
- Consumes: `HallConfig` (Task 5), `we3dSetEntityProperty`/`we3dSendEntityMessage` (`src/we3d/capi.ts`).
- Produces: `SceneCommand`, `hallCommands(hall)`, `runSceneCommands(cmds)`, `HallNav({ halls, selected, onSelect })`.

The scene protocol lives in `src/scene/commands.ts` as pure data — a
`SceneCommand[]` — so it is testable without a running player, and so Task 13
can reuse `runSceneCommands` without `src/scene/` importing from `src/ui/`.
`HallNav.tsx` stays presentation only.

- [ ] **Step 1: Write the failing test**

```ts
// src/scene/commands.test.ts
import { describe, expect, test } from "bun:test";

import { hallCommands } from "./commands";

const hall = { id: "3F-DC-Room", label: "Data Hall 3F", floor: 3, lookEntity: "3F_POS_LOOK" };

describe("hallCommands", () => {
  test("selecting a hall sets the floor and retargets the camera", () => {
    expect(hallCommands(hall)).toEqual([
      { kind: "property", entity: "FloorManager", key: "floor", value: "3" },
      { kind: "property", entity: "cam_ob", key: "look", value: "3F_POS_LOOK" },
    ]);
  });

  test("deselecting collapses to floor 0 and resets the rig", () => {
    expect(hallCommands(null)).toEqual([
      { kind: "property", entity: "FloorManager", key: "floor", value: "0" },
      { kind: "property", entity: "cam_ob", key: "look", value: "0" },
      { kind: "message", entity: "cam_ob_default", msg: "Custom7", varA: "reset" },
    ]);
  });

  test("a hall with no camera target only moves the floor", () => {
    expect(hallCommands({ id: "2F", label: "Level 2", floor: 2 })).toEqual([
      { kind: "property", entity: "FloorManager", key: "floor", value: "2" },
    ]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/scene/commands.test.ts`
Expected: FAIL — `Cannot find module './commands'`

- [ ] **Step 3: Write the scene command module**

```ts
// src/scene/commands.ts
// Scene writes as pure data. The level owns the exploded view: FloorManager's
// Int `floor` dtproperty has a PropertyChanged timeline that broadcasts the
// storey move, so selecting a hall is just writing its floor number. The
// camera rig follows by writing the hall's `lookEntity` into cam_ob's `look`
// dtproperty. Deselecting collapses to 0, restores the authored "0"
// placeholder (so re-selecting the same hall is a fresh property change), and
// snaps the rig back via the authored Custom7 "reset" handler on
// cam_ob_default.
import type { HallConfig } from "../dc/config";
import { we3dSendEntityMessage, we3dSetEntityProperty } from "../we3d/capi";

export type SceneCommand =
  | { kind: "property"; entity: string; key: string; value: string }
  | { kind: "message"; entity: string; msg: string; varA: string };

//! The scene writes for selecting a hall, or null to collapse.
export function hallCommands(hall: HallConfig | null): SceneCommand[] {
  if (!hall) {
    return [
      { kind: "property", entity: "FloorManager", key: "floor", value: "0" },
      { kind: "property", entity: "cam_ob", key: "look", value: "0" },
      { kind: "message", entity: "cam_ob_default", msg: "Custom7", varA: "reset" },
    ];
  }
  const cmds: SceneCommand[] = [
    { kind: "property", entity: "FloorManager", key: "floor", value: String(hall.floor) },
  ];
  if (hall.lookEntity) {
    cmds.push({ kind: "property", entity: "cam_ob", key: "look", value: hall.lookEntity });
  }
  return cmds;
}

//! The only place commands reach the player.
export function runSceneCommands(cmds: SceneCommand[]): void {
  for (const c of cmds) {
    if (c.kind === "property") we3dSetEntityProperty(c.entity, c.key, c.value);
    else we3dSendEntityMessage(c.msg, c.entity, c.varA);
  }
}
```

- [ ] **Step 4: Write the component**

```tsx
// src/ui/HallNav.tsx
// Presentation only — the floor/camera protocol lives in src/scene/commands.ts.
import type { HallConfig } from "../dc/config";
import { hallCommands, runSceneCommands } from "../scene/commands";

export function HallNav({
  halls,
  selected,
  onSelect,
}: {
  halls: HallConfig[];
  selected: string | null;
  onSelect: (hallId: string | null) => void;
}) {
  if (!halls.length) return null;

  const select = (hall: HallConfig | null) => {
    runSceneCommands(hallCommands(hall));
    onSelect(hall ? hall.id : null);
  };

  return (
    <nav className="hallnav">
      <span className="hallnav-label">Hall</span>
      {[...halls].reverse().map((h) => (
        <button
          key={h.id}
          type="button"
          title={h.label}
          className={"hallnav-btn" + (selected === h.id ? " is-active" : "")}
          onClick={() => select(selected === h.id ? null : h)}
        >
          {h.floor}F
        </button>
      ))}
      <button
        type="button"
        className={"hallnav-btn hallnav-all" + (selected === null ? " is-active" : "")}
        onClick={() => selected !== null && select(null)}
      >
        All
      </button>
    </nav>
  );
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `bun test src/scene/commands.test.ts`
Expected: PASS, 3 tests

- [ ] **Step 6: Append the styles**

```css
/* ---- hall navigator ---- */
.hallnav {
  position: absolute;
  left: 32px;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.hallnav-label {
  margin-bottom: 4px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.3em;
  text-transform: uppercase;
  color: rgba(234, 244, 244, 0.5);
}

.hallnav-btn {
  width: 52px;
  padding: 9px 0;
  border: 1px solid var(--panel-line);
  background: var(--panel-bg);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  color: rgba(234, 244, 244, 0.75);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.18em;
  text-indent: 0.18em;
  cursor: pointer;
  transition: color 0.2s ease, border-color 0.2s ease, background 0.2s ease;
}

.hallnav-btn:hover { color: var(--ink); border-color: rgba(0, 160, 160, 0.6); }

.hallnav-btn.is-active {
  border-color: var(--petrol);
  background: rgba(0, 160, 160, 0.22);
  color: var(--ink);
  box-shadow: inset 2px 0 0 var(--petrol), 0 0 12px rgba(0, 160, 160, 0.25);
}

.hallnav-all { margin-top: 8px; font-size: 9px; }
```

- [ ] **Step 7: Wire it into the shell**

In `src/bms/BmsApp.tsx`, add:

```tsx
import { HallNav } from "../ui/HallNav";
```

add the state beside the others:

```tsx
  const [hall, setHall] = useState<string | null>(null);
  const [halls, setHalls] = useState<HallConfig[]>([]);
```

with `import type { HallConfig } from "../dc/config";`, set it in the config effect right after `setEquips(equips)`:

```tsx
        setHalls(config.halls);
```

and render it inside `.bms-chrome`, before `<EquipList … />`:

```tsx
        <HallNav halls={halls} selected={hall} onSelect={setHall} />
```

- [ ] **Step 8: Replace the event page's inline veil with the shared component**

In `src/App.tsx`, add `import { BootVeil } from "./ui/BootVeil";` and replace the inline `<div className="veil">…</div>` block (lines 50-59) with:

```tsx
      <BootVeil slow={slow} kicker="Interactive Experience" title="Siemens" />
```

Leave `FloorPanel` and the branding HUD in `src/App.tsx` untouched — the event page keeps its own floor navigator.

- [ ] **Step 9: Verify both pages**

Run: `bun run dev`
- `http://localhost:9902/bms` — hall buttons `4F 3F 2F 1F All` on the left; clicking `3F` explodes to that storey and moves the camera; `All` collapses.
- `http://localhost:9902/` — boot veil still reads "INTERACTIVE EXPERIENCE / SIEMENS" and the page behaves exactly as before.

- [ ] **Step 10: Checkpoint**

Run: `bunx tsc --noEmit && bun test`
Expected: no type errors; all tests pass.

---

### Task 12: Scene selection coupling

> **✅ PROBED 2026-07-20 — the two directions have different answers.**
>
> **UI → 3D (`focusEntity`) WORKS, per-rack.** Writing a rack marker name into
> `cam_ob.look` moves the camera rig by exactly the coordinate delta between
> the markers' own positions — verified numerically on `cam_ob_pos` and
> visually with distinct pans for `Servers#16F1` vs `Servers#C9CE`, in both
> flat and floor-exploded views. Rack markers have no mesh but they do have
> positions, and that is all the camera needs. **Build this; it is the feature
> that keeps the 3D view meaningful.**
>
> **3D → UI (`equip_click`) is expected to be dead.** Racks are transform-only
> markers with no geometry (see Task 13's note), so there is nothing to click.
> Build the handler anyway — it is ~10 lines, it is what a re-authored scene
> would emit, and `equipIdForEntity` is needed regardless — but **do not treat
> its silence as a bug**, and do not spend time debugging why no `equip_click`
> arrives. Note the expectation in the verification step.

**Files:**
- Create: `src/scene/useSceneSelection.ts`
- Modify: `src/bms/BmsApp.tsx`
- Test: `src/scene/useSceneSelection.test.ts`

**Interfaces:**
- Consumes: `Equip` (Task 5).
- Produces: `equipIdForEntity(equips, entity)`, `entityForEquipId(equips, equipId)`, `focusEntity(entity)`, `useSceneSelection({ equips, onSelect })`.

- [ ] **Step 1: Write the failing test**

```ts
// src/scene/useSceneSelection.test.ts
import { describe, expect, test } from "bun:test";

import type { Equip } from "../dc/model";
import { entityForEquipId, equipIdForEntity } from "./useSceneSelection";

const equips: Equip[] = [
  { equipId: "rack-01", kind: "rack", entity: "Servers", points: [], thresholds: {} },
  { equipId: "rack-02", kind: "rack", entity: "Servers#16F1", points: [], thresholds: {} },
];

describe("equipIdForEntity", () => {
  test("maps a scene entity to its equip", () => {
    expect(equipIdForEntity(equips, "Servers#16F1")).toBe("rack-02");
  });

  test("returns null for an entity that is bound to nothing", () => {
    expect(equipIdForEntity(equips, "Chiller#188E")).toBeNull();
  });
});

describe("entityForEquipId", () => {
  test("maps an equip back to its scene entity", () => {
    expect(entityForEquipId(equips, "rack-01")).toBe("Servers");
  });

  test("returns null for an unknown equipId", () => {
    expect(entityForEquipId(equips, "rack-99")).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/scene/useSceneSelection.test.ts`
Expected: FAIL — `Cannot find module './useSceneSelection'`

- [ ] **Step 3: Write the implementation**

```ts
// src/scene/useSceneSelection.ts
// Two-way selection. 3D → UI depends on the scene emitting `equip_click`
// through NotifyHostWindow, which is unverified for this scene; if it never
// fires, UI → 3D camera focus still works and the app is not blocked.
import { useEffect } from "react";

import type { Equip } from "../dc/model";
import { we3dSetEntityProperty } from "../we3d/capi";

export function equipIdForEntity(equips: Equip[], entity: string): string | null {
  return equips.find((e) => e.entity === entity)?.equipId ?? null;
}

export function entityForEquipId(equips: Equip[], equipId: string): string | null {
  return equips.find((e) => e.equipId === equipId)?.entity ?? null;
}

//! Point the orbit rig at an entity, reusing the `look` dtproperty the hall
//! navigator drives. Writing "0" first makes re-selecting the same entity a
//! fresh property change, which is what triggers the PropertyChanged timeline.
export function focusEntity(entity: string): void {
  we3dSetEntityProperty("cam_ob", "look", "0");
  we3dSetEntityProperty("cam_ob", "look", entity);
}

//! Subscribe to the player's equip_click events and translate them to equipIds.
export function useSceneSelection({
  equips,
  onSelect,
}: {
  equips: Equip[];
  onSelect: (equipId: string) => void;
}): void {
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.cmd !== "equip_click") return;
      const entity = e.data?.data?.entity ?? e.data?.data?.name;
      if (typeof entity !== "string") return;
      const equipId = equipIdForEntity(equips, entity);
      if (equipId) onSelect(equipId);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [equips, onSelect]);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test src/scene/useSceneSelection.test.ts`
Expected: PASS, 4 tests

- [ ] **Step 5: Wire it into the shell**

In `src/bms/BmsApp.tsx`, add:

```tsx
import { focusEntity, useSceneSelection } from "../scene/useSceneSelection";
```

add the hook call after the config effect:

```tsx
  useSceneSelection({ equips, onSelect: setSelected });
```

and replace the `EquipList`'s `onSelect` prop so selecting a row also moves the camera:

```tsx
          onSelect={(id) => {
            setSelected((cur) => {
              if (cur === id) return null;
              const entity = equips.find((e) => e.equipId === id)?.entity;
              if (entity) focusEntity(entity);
              return id;
            });
          }}
```

- [ ] **Step 6: Verify in the browser**

Run: `bun run dev`, open `http://localhost:9902/bms`, wait for the scene, click `rack-02`.
Expected: the camera swings to `Servers#16F1`. Then click a rack in the 3D view — if the scene emits `equip_click`, the matching row selects; if nothing happens, record that `equip_click` is not emitted by this scene (expected per the spec, and not a failure of this task).

- [ ] **Step 7: Checkpoint**

Run: `bunx tsc --noEmit && bun test`
Expected: no type errors; all tests pass. Record whether `equip_click` fired.

---

### Task 13: Scene status tint

> **✅ RESOLVED 2026-07-20 — `MECHANISM: none`. Implement Step 3 only (the
> no-op path), then stop. Do not go hunting for a hook; there isn't one.**
>
> The browser probe found the cause, and it is not a missing property. The 8
> rack entities (`Servers`, `Servers#16F1`, …) are **transform-only logical
> markers with no mesh of their own** — the visible rack geometry is baked into
> the room's single `3F-DC-Room` mesh. Evidence: `EntitySetEnabled` on a rack
> correctly flipped its internal `enabled` flag (confirmed via
> `EntityChildren`) yet changed nothing on screen, while disabling
> `3F-DC-Room` visibly hid the entire room. The bridge, entity-name resolution
> and render pipeline all work — there is simply no per-rack geometry to
> affect. Neither `style` (tried `"alarm"`, `"warn"`, `"ok"`, `"1"`, `"0"`, a
> `Vec4` colour) nor `EntitySendMessage(MSG.CustomN, …)` for N = 0…7 produced
> any visible change. No console errors throughout.
>
> **So no mechanism can show per-rack status in the 3D view as the scene is
> currently authored.** Enabling it later is Vlk scene work — splitting the
> baked room mesh into per-rack entities — not frontend work. This task is
> still built (the pure `tintCommands` function and its tests), so that when
> the scene gains per-rack geometry, switching it on is a one-line change to
> the `MECHANISM` constant. Full evidence:
> `docs/superpowers/notes/2026-07-20-scene-tint-probe.md`.

**Files:**
- Create: `src/scene/useEntityStatusTint.ts`
- Modify: `src/bms/BmsApp.tsx`
- Test: `src/scene/useEntityStatusTint.test.ts`

**Interfaces:**
- Consumes: `Equip` (Task 5), `Status` (Task 4), `equipStatus` (Task 9).
- Produces: `tintCommands(equips, samples, now, mechanism)`, `useEntityStatusTint({ equips, samples, now, live })`.

- [ ] **Step 1: Write the failing test**

```ts
// src/scene/useEntityStatusTint.test.ts
import { describe, expect, test } from "bun:test";

import type { Equip } from "../dc/model";
import type { Sample } from "../dc/source";
import { tintCommands } from "./useEntityStatusTint";

const NOW = 1_000_000;
const equips: Equip[] = [
  {
    equipId: "rack-01",
    kind: "rack",
    entity: "Servers",
    points: [{ role: "inletTemp", ref: "@a", unit: "°C" }],
    thresholds: { inletTemp: { alarmLo: 15, warnLo: 18, warnHi: 27, alarmHi: 32 } },
  },
];
const samples = (value: number): Map<string, Sample> =>
  new Map([["@a", { value, ts: NOW, ok: true } as Sample]]);

describe("tintCommands", () => {
  test("style mechanism writes the status to the entity's style property", () => {
    expect(tintCommands(equips, samples(33), NOW, { kind: "style" })).toEqual([
      { kind: "property", entity: "Servers", key: "style", value: "alarm" },
    ]);
  });

  test("message mechanism sends the status as the configured Custom message", () => {
    expect(tintCommands(equips, samples(22), NOW, { kind: "message", msg: "Custom3" })).toEqual([
      { kind: "message", entity: "Servers", msg: "Custom3", varA: "ok" },
    ]);
  });

  test("the none mechanism emits nothing", () => {
    expect(tintCommands(equips, samples(33), NOW, { kind: "none" })).toEqual([]);
  });

  test("unbound equipment still gets a tint command so it reads as unbound in 3D", () => {
    const unbound: Equip[] = [
      { equipId: "rack-09", kind: "rack", entity: "Servers#C9CE", points: [], thresholds: {} },
    ];
    expect(tintCommands(unbound, new Map(), NOW, { kind: "style" })).toEqual([
      { kind: "property", entity: "Servers#C9CE", key: "style", value: "unknown" },
    ]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/scene/useEntityStatusTint.test.ts`
Expected: FAIL — `Cannot find module './useEntityStatusTint'`

- [ ] **Step 3: Write the implementation**

Set `MECHANISM` to match Task 1's recorded finding — this is the only line to change:

```ts
// src/scene/useEntityStatusTint.ts
// Drives entity appearance from status. The mechanism is whatever Task 1's
// probe found the scene actually supports; `none` is a valid outcome and
// leaves the app working with UI-only status.
import { useEffect, useRef } from "react";

import { equipStatus } from "../dc/equip-status";
import type { Equip } from "../dc/model";
import type { SampleMap } from "../dc/store";
import type { SceneCommand } from "./commands";
import { runSceneCommands } from "./commands";

export type TintMechanism =
  | { kind: "style" }
  | { kind: "message"; msg: string }
  | { kind: "none" };

// ↓ SET THIS from docs/superpowers/notes/2026-07-20-scene-tint-probe.md
export const MECHANISM: TintMechanism = { kind: "none" };

//! One command per equip. Pure, so the tint protocol is testable without a
//! running player.
export function tintCommands(
  equips: Equip[],
  samples: SampleMap,
  now: number,
  mechanism: TintMechanism,
): SceneCommand[] {
  if (mechanism.kind === "none") return [];
  return equips.map((e) => {
    const { status } = equipStatus(e, samples, now);
    return mechanism.kind === "style"
      ? { kind: "property", entity: e.entity, key: "style", value: status }
      : { kind: "message", entity: e.entity, msg: mechanism.msg, varA: status };
  });
}

//! Push tints only when an entity's status actually changes — the scene does
//! not need a write per second per rack.
export function useEntityStatusTint({
  equips,
  samples,
  now,
  live,
}: {
  equips: Equip[];
  samples: SampleMap;
  now: number;
  live: boolean;
}): void {
  const lastSent = useRef(new Map<string, string>());

  useEffect(() => {
    if (!live) return;
    const changed = tintCommands(equips, samples, now, MECHANISM).filter((c) => {
      const value = c.kind === "property" ? c.value : c.varA;
      if (lastSent.current.get(c.entity) === value) return false;
      lastSent.current.set(c.entity, value);
      return true;
    });
    if (changed.length) runSceneCommands(changed);
  }, [equips, samples, now, live]);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test src/scene/useEntityStatusTint.test.ts`
Expected: PASS, 4 tests

- [ ] **Step 5: Wire it into the shell**

In `src/bms/BmsApp.tsx`, add:

```tsx
import { useEntityStatusTint } from "../scene/useEntityStatusTint";
```

and call it after `useSceneSelection`:

```tsx
  useEntityStatusTint({ equips, samples, now, live });
```

- [ ] **Step 6: Verify in the browser**

If `MECHANISM` is `none`, skip to Step 7 — there is nothing to observe.

Otherwise run `bun run dev`, open `http://localhost:9902/bms`, and watch `Servers` (rack-01) through its excursion.
Expected: it changes appearance at ~20 s and again at ~40 s, matching the list glyph. Other racks stay unchanged.

- [ ] **Step 7: Checkpoint**

Run: `bunx tsc --noEmit && bun test`
Expected: no type errors; all tests pass. Record the mechanism used and whether the tint was visible.

---

### Task 14: Component tests

The spec calls for component tests, and there is no React test infrastructure
in this repo yet — so it is set up here rather than bloating Tasks 9 and 10.
These are written after the components exist; that is a deliberate exception to
the TDD ordering used everywhere else in this plan.

What they pin is the requirement most easily broken by a later well-meaning
refactor: **status is never conveyed by colour alone.**

**Files:**
- Create: `happydom.ts`, `src/ui/EquipList.test.tsx`, `src/ui/EquipDetail.test.tsx`
- **Modify (do NOT create — they already exist):** `bunfig.toml`, `test-setup.ts`
- Modify: `package.json` (devDependencies)

> **⚠️ `bunfig.toml` and `test-setup.ts` already exist.** Task 7 added them to
> polyfill `localStorage` for `config-local.test.ts`; `bunfig.toml` currently
> reads `preload = ["./test-setup.ts"]`. Overwriting it breaks Task 7's tests.
>
> Happy-dom supplies a real `localStorage`, so the hand-rolled polyfill becomes
> redundant once it registers — and the existing polyfill is subtly wrong
> anyway (`length` is hardcoded to `0` and never tracks the store). Register
> happy-dom **inside `test-setup.ts`, before the polyfill's
> `typeof localStorage === "undefined"` guard**, and delete the polyfill body,
> leaving `bunfig.toml`'s single preload entry pointing at `test-setup.ts`.
> Then confirm `bun test src/dc/config-local.test.ts` still passes — those
> tests exercise `localStorage` round-tripping and corrupt-JSON fallback, so
> they are the check that the swap actually worked.

**Interfaces:**
- Consumes: `EquipList` (Task 9), `EquipDetail` (Task 10).
- Produces: nothing.

- [ ] **Step 1: Install the test dependencies**

Run: `bun add -d @happy-dom/global-registrator @testing-library/react @testing-library/dom`
Expected: three packages added to `devDependencies`.

- [ ] **Step 2: Register the DOM**

```ts
// happydom.ts
import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register();
```

- [ ] **Step 3: Preload it for every test run**

```toml
# bunfig.toml
[test]
preload = ["./happydom.ts"]
```

- [ ] **Step 4: Write the list test**

```tsx
// src/ui/EquipList.test.tsx
import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";

import type { Equip } from "../dc/model";
import type { Sample } from "../dc/source";
import { EquipList } from "./EquipList";

const NOW = 1_000_000;
const TH = { alarmLo: 15, warnLo: 18, warnHi: 27, alarmHi: 32 };

const equip = (equipId: string, ref: string): Equip => ({
  equipId,
  kind: "rack",
  entity: `E-${equipId}`,
  points: [{ role: "inletTemp", ref, unit: "°C" }],
  thresholds: { inletTemp: TH },
});

describe("EquipList", () => {
  test("gives each status a distinct accessible label, not just a colour", () => {
    const equips = [
      equip("rack-ok", "@ok"),
      equip("rack-warn", "@warn"),
      equip("rack-alarm", "@alarm"),
      equip("rack-stale", "@stale"),
    ];
    const samples = new Map<string, Sample>([
      ["@ok", { value: 22, ts: NOW, ok: true }],
      ["@warn", { value: 29, ts: NOW, ok: true }],
      ["@alarm", { value: 40, ts: NOW, ok: true }],
      ["@stale", { value: 22, ts: NOW - 9_000, ok: true }],
    ]);

    render(
      <EquipList equips={equips} samples={samples} now={NOW} selected={null} onSelect={() => {}} />,
    );

    expect(screen.getByLabelText("OK")).toBeDefined();
    expect(screen.getByLabelText("Warning")).toBeDefined();
    expect(screen.getByLabelText("Alarm")).toBeDefined();
    expect(screen.getByLabelText("Stale")).toBeDefined();
  });

  test("shows a dash rather than a number for unbound equipment", () => {
    const unbound: Equip[] = [
      { equipId: "rack-09", kind: "rack", entity: "Servers", points: [], thresholds: {} },
    ];
    render(
      <EquipList equips={unbound} samples={new Map()} now={NOW} selected={null} onSelect={() => {}} />,
    );
    expect(screen.getByText("—")).toBeDefined();
    expect(screen.getByLabelText("Unbound")).toBeDefined();
  });
});
```

- [ ] **Step 5: Write the drawer test**

```tsx
// src/ui/EquipDetail.test.tsx
import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";

import type { Equip } from "../dc/model";
import type { Sample } from "../dc/source";
import { EquipDetail } from "./EquipDetail";

const NOW = 1_000_000;
const equip: Equip = {
  equipId: "rack-01",
  kind: "rack",
  entity: "Servers",
  hall: "3F-DC-Room",
  points: [{ role: "inletTemp", ref: "@a", unit: "°C" }],
  thresholds: { inletTemp: { alarmLo: 15, warnLo: 18, warnHi: 27, alarmHi: 32 } },
};

describe("EquipDetail", () => {
  test("explains an alarm in words, naming the breached limit", () => {
    const samples = new Map<string, Sample>([["@a", { value: 33.4, ts: NOW, ok: true }]]);
    render(<EquipDetail equip={equip} samples={samples} now={NOW} onClose={() => {}} />);
    expect(screen.getByText("Inlet temp 33.4 °C above 32 °C alarm limit")).toBeDefined();
  });

  test("reports staleness as an age, never as a reading", () => {
    const samples = new Map<string, Sample>([["@a", { value: 22, ts: NOW - 12_000, ok: true }]]);
    render(<EquipDetail equip={equip} samples={samples} now={NOW} onClose={() => {}} />);
    expect(screen.getByText("Inlet temp last updated 12 s ago")).toBeDefined();
  });

  test("says a point is unbound rather than showing a value", () => {
    const bare: Equip = { ...equip, points: [] };
    render(<EquipDetail equip={bare} samples={new Map()} now={NOW} onClose={() => {}} />);
    expect(screen.getByText("No points bound to this equipment.")).toBeDefined();
  });
});
```

- [ ] **Step 6: Run the component tests**

Run: `bun test src/ui`
Expected: PASS, 5 tests

- [ ] **Step 7: Checkpoint**

Run: `bunx tsc --noEmit && bun test`
Expected: no type errors; all tests pass. Confirm the earlier `src/dc` and `src/scene` tests still pass with happy-dom preloaded.

---

### Task 15: Documentation

**Files:**
- Modify: `WEB-README.md`

**Interfaces:**
- Consumes: everything.
- Produces: nothing.

- [ ] **Step 1: Document the BMS app**

Add this section to `WEB-README.md` after the "Layout" section:

```markdown
## Datacenter BMS app (`/bms`)

The operator app: `src/bms/` (entry) + `src/dc/` (domain) + `src/ui/`
(components) + `src/scene/` (3D coupling). Runs on a **mock point source** —
nothing here talks to FIN yet.

- `src/dc/` is pure: no React, no I/O, and carries the test weight.
  `contract.ts` declares the equipment kinds, point roles and ASHRAE
  thresholds; `status.ts` derives `ok|warn|alarm|stale|unknown`; `model.ts`
  turns config into equipment plus diagnostics.
- Bindings come from `src/dc/fixture-racks.ts` via `LocalConfigStore`
  (localStorage overlay). `FinRecordConfigStore` replaces it later behind the
  same `ConfigStore` interface.
- `source-mock.ts` emits at 1 Hz from a seeded PRNG, and scripts an excursion
  on the first ref: warn at 20 s, alarm at 40 s. That is how you exercise the
  status paths without waiting on real data.
- Status is never colour-only — every state has its own glyph
  (`●◆▲◌○`). Keep it that way.

Deployment target is `finWe3dModule`, which serves `var/we3d/pages/**` from
disk per request (so uploads are live without a FIN restart). Serving the app
there makes it same-origin with FIN, which is what will let it call the
Haystack API directly. See the spec for the packaging work, which is not done
yet: `docs/superpowers/specs/2026-07-20-datacenter-bms-foundation-design.md`.

**`we3dExt` and the mixin path are retired.** `src/pod/`, `src/editor/` and
`scripts/build-pod.ts` are dead code kept only for reference; the
2026-07-19 editor-pod spec describes an architecture we no longer use.
```

- [ ] **Step 2: Checkpoint**

Run: `bunx tsc --noEmit && bun test`
Expected: no type errors; all tests pass. Confirm `WEB-README.md` renders correctly.

---

## Deviations from the spec

Recorded rather than silently applied:

1. **The floor navigator is not shared between pages.** The spec said both the
   boot veil and the floor navigator become shared components. The veil is
   (Task 11). The navigator is not: the event page's `FloorPanel` discovers
   `<n>F_POS` markers by querying the live scene, while `HallNav` is driven by
   configuration. Unifying them would mean reworking a working event page for
   no gain in this slice, so `FloorPanel` is left alone.
2. **"Config names a missing entity" produces no diagnostic.** The spec lists
   it in the error table. `buildModel` is pure and never queries the scene, so
   it cannot know which entities exist; detecting this needs an `EntityChildren`
   sweep that belongs with the configurator. Degradation is still correct — the
   equip lists, and camera focus on a missing entity is a no-op.
3. **Component tests come after their components** (Task 14) rather than
   test-first, because the React test infrastructure does not exist yet and
   installing it inside Tasks 9 and 10 would have obscured them.

## Verification Summary

After all tasks, the following must hold:

- `bunx tsc --noEmit` — clean
- `bun test` — all pass (~73 tests across 12 files; treat per-task counts as
  guides, not contracts — a differing count is worth a look, not a failure)
- `http://localhost:9902/` — event page unchanged
- `http://localhost:9902/bms` — 8 racks listed, roll-up counts correct, `rack-01` goes warn at 20 s and alarm at 40 s, detail drawer explains why in words, hall nav drives the exploded view, selecting a rack moves the camera
- `docs/superpowers/notes/2026-07-20-scene-tint-probe.md` — records the tint mechanism
