// MECHANISM (see useEntityStatusTint.ts) is a hardcoded module constant
// pinned to `{ kind: "none" }` with no injection point: `tintCommands`
// returns `[]` unconditionally whenever it sees that, before it ever
// touches equips/samples/now. That makes the hook's diff/cache/dispatch
// path unreachable through its public `{equips, samples, now, live}`
// surface today, for *any* combination of live/changed-status/bridge-ready
// inputs — the `useEntityStatusTint` describe block below pins exactly that
// (a smoke/regression test: nothing is ever dispatched). The real
// diff/cache/retry/prune contract (Findings 2 and 4) is instead pinned
// directly against the small pure helpers the hook is built from
// (`diffTint`, `commitTintChanges`, `pruneStaleCache`), each exported
// specifically so this is possible without an active mechanism — see the
// task-14 report for why a mechanism-override parameter was not added to
// the hook itself instead.
import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, renderHook } from "@testing-library/react";

import type { Equip } from "../dc/model";
import type { Sample } from "../dc/source";
import { WE3D_FRAME_ID } from "../we3d/capi";
import type { SceneCommand } from "./commands";
import {
  commitTintChanges,
  diffTint,
  pruneStaleCache,
  tintCommands,
  useEntityStatusTint,
} from "./useEntityStatusTint";

afterEach(() => {
  cleanup();
  document.getElementById(WE3D_FRAME_ID)?.remove();
});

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

describe("diffTint", () => {
  const cmd = (entity: string, value: string): SceneCommand => ({
    kind: "property",
    entity,
    key: "style",
    value,
  });

  test("keeps a command for an entity never seen before", () => {
    const cache = new Map<string, string>();
    expect(diffTint([cmd("Servers", "ok")], cache)).toEqual([cmd("Servers", "ok")]);
  });

  test("drops a command whose cached value is unchanged", () => {
    const cache = new Map([["Servers", "ok"]]);
    expect(diffTint([cmd("Servers", "ok")], cache)).toEqual([]);
  });

  test("keeps a command whose cached value differs from the new one", () => {
    const cache = new Map([["Servers", "ok"]]);
    expect(diffTint([cmd("Servers", "alarm")], cache)).toEqual([cmd("Servers", "alarm")]);
  });

  test("reads a message command's value from varA, not from value", () => {
    const cache = new Map([["Servers", "ok"]]);
    const unchanged: SceneCommand = { kind: "message", entity: "Servers", msg: "Custom3", varA: "ok" };
    const changed: SceneCommand = { kind: "message", entity: "Servers", msg: "Custom3", varA: "alarm" };
    expect(diffTint([unchanged], cache)).toEqual([]);
    expect(diffTint([changed], cache)).toEqual([changed]);
  });

  test("is read-only — never mutates the cache it diffs against", () => {
    const cache = new Map([["Servers", "ok"]]);
    diffTint([cmd("Servers", "alarm")], cache);
    expect(cache.get("Servers")).toBe("ok");
  });
});

describe("commitTintChanges", () => {
  const cmd = (entity: string, value: string): SceneCommand => ({
    kind: "property",
    entity,
    key: "style",
    value,
  });

  test("does nothing, and never even probes the bridge, when nothing changed", () => {
    const cache = new Map<string, string>();
    const bridgeReady = mock(() => true);
    const send = mock((_cmds: SceneCommand[]) => {});
    commitTintChanges([], cache, bridgeReady, send);
    expect(bridgeReady).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  test("dispatches and caches once the bridge is ready", () => {
    const cache = new Map<string, string>();
    const send = mock((_cmds: SceneCommand[]) => {});
    commitTintChanges([cmd("Servers", "alarm")], cache, () => true, send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith([cmd("Servers", "alarm")]);
    expect(cache.get("Servers")).toBe("alarm");
  });

  test("neither dispatches nor caches while the bridge is not ready — Finding 2's race", () => {
    const cache = new Map<string, string>();
    const send = mock((_cmds: SceneCommand[]) => {});
    const changed = [cmd("Servers", "alarm")];

    commitTintChanges(changed, cache, () => false, send);

    expect(send).not.toHaveBeenCalled();
    expect(cache.has("Servers")).toBe(false);
    // The retry contract: because the cache was never written, the next
    // tick's diff still sees this entity's write as unsent.
    expect(diffTint(changed, cache)).toEqual(changed);
  });

  test("a write dropped by an unready bridge is retried and delivered once the bridge comes up", () => {
    const cache = new Map<string, string>();
    const send = mock((_cmds: SceneCommand[]) => {});
    const changed = [cmd("Servers", "alarm")];

    commitTintChanges(changed, cache, () => false, send); // tick 1: bridge not up yet
    expect(send).not.toHaveBeenCalled();

    const retried = diffTint(changed, cache); // tick 2: still unsent, so still "changed"
    commitTintChanges(retried, cache, () => true, send); // bridge is up now

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(changed);
    expect(cache.get("Servers")).toBe("alarm");
  });
});

describe("pruneStaleCache", () => {
  const equip = (equipId: string, entity: string): Equip => ({
    equipId,
    kind: "rack",
    entity,
    points: [],
    thresholds: {},
  });

  test("drops cache entries for entities no longer present in equips", () => {
    const cache = new Map([
      ["Servers", "ok"],
      ["Chiller", "warn"],
    ]);
    pruneStaleCache(cache, [equip("rack-01", "Servers")]);
    expect([...cache.keys()]).toEqual(["Servers"]);
  });

  test("leaves cache entries for entities still present untouched", () => {
    const cache = new Map([["Servers", "ok"]]);
    pruneStaleCache(cache, [equip("rack-01", "Servers")]);
    expect(cache.get("Servers")).toBe("ok");
  });

  test("is a no-op on an already-empty cache", () => {
    const cache = new Map<string, string>();
    expect(() => pruneStaleCache(cache, [])).not.toThrow();
    expect(cache.size).toBe(0);
  });
});

// Mocks the bridge boundary the same way useSceneSelection.test.ts does:
// a real `#we3d-frame` iframe carrying a stubbed WE3D_CAPI on its
// contentWindow, rather than a live player — no bun:test module mocking is
// used here, deliberately: `mock.module` in this Bun version patches the
// shared module registry for the whole `bun test` process (verified by
// hand), so mocking `../we3d/capi` or `./commands` from this file would leak
// into other files' tests (e.g. useSceneSelection.test.ts, which imports
// WE3D_FRAME_ID from the same module) run in the same invocation.
describe("useEntityStatusTint", () => {
  const equip = (equipId: string, entity: string, ref: string): Equip => ({
    equipId,
    kind: "rack",
    entity,
    points: [{ role: "inletTemp", ref, unit: "°C" }],
    thresholds: { inletTemp: { alarmLo: 15, warnLo: 18, warnHi: 27, alarmHi: 32 } },
  });

  const samplesAt = (ref: string, value: number): Map<string, Sample> =>
    new Map([[ref, { value, ts: NOW, ok: true } as Sample]]);

  type CapiStub = {
    EntitySetProperty: (name: string, key: string, value: string) => void;
    EntitySendMessage: (msg: number, name: string, varA?: unknown, varB?: unknown) => void;
    MSG: Record<string, number>;
    EntityGetChildren: (name: string) => string;
  };

  // A fully-up fake bridge: EntityGetChildren being a function is exactly
  // what we3dCapi()/we3dBridgeReady() require to consider it ready.
  function mountReadyBridge() {
    const frame = document.createElement("iframe");
    frame.id = WE3D_FRAME_ID;
    document.body.appendChild(frame);
    const setProperty = mock((_n: string, _k: string, _v: string) => {});
    const sendMessage = mock((_m: number, _n: string, _a?: unknown, _b?: unknown) => {});
    const stub: CapiStub = {
      EntitySetProperty: setProperty,
      EntitySendMessage: sendMessage,
      MSG: { Custom3: 3 },
      EntityGetChildren: () => "[]",
    };
    (frame.contentWindow as unknown as { WE3D_CAPI: CapiStub }).WE3D_CAPI = stub;
    return { setProperty, sendMessage };
  }

  test("never dispatches to the bridge, for any combination of live / a changed status / bridge readiness — MECHANISM is `none` today (see file-level comment)", () => {
    const { setProperty, sendMessage } = mountReadyBridge();
    const rackEquips = [equip("rack-01", "Servers", "@a")];

    const { rerender } = renderHook(
      ({ live, value }: { live: boolean; value: number }) =>
        useEntityStatusTint({ equips: rackEquips, samples: samplesAt("@a", value), now: NOW, live }),
      { initialProps: { live: false, value: 22 } },
    );
    rerender({ live: true, value: 22 }); // goes live, status unchanged
    rerender({ live: true, value: 40 }); // status would flip to alarm
    rerender({ live: false, value: 40 }); // goes not-live again

    expect(setProperty).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  test("does not throw when equips changes (the unconditional cache-pruning path)", () => {
    const a = [equip("rack-01", "Servers", "@a")];
    const b = [equip("rack-02", "Chiller", "@b")];

    const { rerender } = renderHook(
      ({ eq }: { eq: Equip[] }) =>
        useEntityStatusTint({ equips: eq, samples: samplesAt("@a", 22), now: NOW, live: true }),
      { initialProps: { eq: a } },
    );

    expect(() => rerender({ eq: b })).not.toThrow();
  });
});
