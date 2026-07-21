// MECHANISM (see useEntityStatusTint.ts) is a hardcoded module constant
// pinned to `{ kind: "none" }`: `tintCommands` returns `[]` unconditionally
// whenever it sees that, before it ever touches equips/samples/now. Left at
// that default, the hook's diff/cache/dispatch path is unreachable through
// its public surface for *any* combination of live/changed-status/
// bridge-ready inputs — the first `useEntityStatusTint` test below pins
// exactly that (a smoke/regression test against the real production
// default: nothing is ever dispatched with no `mechanism` override).
//
// The hook also accepts an optional `mechanism` (default: the module
// MECHANISM), added specifically so the "composition" describe block further
// down can drive the actual diff/cache/prune/dispatch wiring end to end with
// an active mechanism — a real seam, not a testability hack: production
// callers pass nothing and get the same `none` behaviour as before. The pure
// helpers the hook is built from (`diffTint`, `commitTintChanges`,
// `pruneStaleCache`) are additionally pinned directly, independent of any
// mechanism, in their own describe blocks below.
import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, renderHook } from "@testing-library/react";

import type { Equip } from "../dc/model";
import type { Sample } from "../dc/source";
import type { SceneCommand } from "./commands";

// The bridge is stubbed at the `player` module — the module-level singleton
// that now owns the CAPI. The iframe-era version of this file planted a
// stubbed WE3D_CAPI on `#we3d-frame`'s contentWindow; with the player running
// as a canvas in this document there is no frame to hang it on, so the stub
// is handed to the player instead.
//
// `we3d/capi.ts` is deliberately NOT mocked. The real we3dBridgeReady /
// we3dSetEntityProperty / we3dSendEntityMessage path still runs on top of the
// stub, which keeps these tests pinning the actual composition rather than a
// stand-in for it — the same reason the old version mocked the frame rather
// than the capi module.
//
// Every test file that depends on the player declares its own mock of it.
// `mock.module` in this Bun version patches the shared module registry for
// the whole `bun test` process, but a file's own top-level mock always wins
// during its own tests (both verified by hand), so declaring one here is what
// makes this file independent of the order test files happen to run in.
type CapiStub = {
  EntitySetProperty: (name: string, key: string, value: string) => void;
  EntitySendMessage: (msg: number, name: string, varA?: unknown, varB?: unknown) => void;
  MSG: Record<string, number>;
  EntityGetChildren: (name: string) => string;
};

let bridge: CapiStub | null = null;

// Mirrors the real we3dCapi()/isPlayerReady(): `Initialize()` is what cwraps
// `EntityGetChildren` onto the CAPI object, so a CAPI without that method is
// a bridge that is not up yet. Reproducing that here rather than just
// returning `bridge` keeps the readiness signal these tests depend on the
// same one production uses.
const liveBridge = (): CapiStub | null =>
  bridge && typeof bridge.EntityGetChildren === "function" ? bridge : null;

mock.module("../we3d/player", () => ({
  we3dCapi: liveBridge,
  isPlayerReady: () => liveBridge() !== null,
  onWe3dNotify: (_fn: (payload: unknown) => void) => () => {},
  onWe3dReady: (_fn: () => void) => () => {},
  bootPlayer: () => Promise.resolve(),
  resizePlayer: () => {},
}));

const {
  commitTintChanges,
  diffTint,
  pruneStaleCache,
  tintCommands,
  useEntityStatusTint,
} = await import("./useEntityStatusTint");
type TintMechanism = import("./useEntityStatusTint").TintMechanism;

afterEach(() => {
  cleanup();
  bridge = null;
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

// The bridge stub is installed at the `player` module (see the file-level
// comment); `mountReadyBridge` below hands it a fully-up fake CAPI.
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

  // A fully-up fake bridge: EntityGetChildren being a function is exactly
  // what we3dCapi()/we3dBridgeReady() require to consider it ready.
  function mountReadyBridge() {
    const setProperty = mock((_n: string, _k: string, _v: string) => {});
    const sendMessage = mock((_m: number, _n: string, _a?: unknown, _b?: unknown) => {});
    bridge = {
      EntitySetProperty: setProperty,
      EntitySendMessage: sendMessage,
      MSG: { Custom3: 3 },
      EntityGetChildren: () => "[]",
    };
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

  // The tests above exercise only the real production default (`mechanism`
  // omitted, i.e. MECHANISM = `none`), so they cannot observe the hook's
  // diff/cache/prune/dispatch wiring actually firing — with `none`,
  // `tintCommands` always returns `[]` before any of that logic runs, so a
  // mutation deleting a piece of that wiring is invisible to them. These
  // tests pass an active `mechanism` override (see the file-level comment
  // and useEntityStatusTint.ts) specifically to reach and pin the real
  // composition. Each test below is named for, and was verified by hand to
  // fail against, one specific mutation of the hook's effect body — see the
  // task report for the mutation-testing transcript.
  describe("composition (mechanism override)", () => {
    const ACTIVE: TintMechanism = { kind: "style" };

    test("nothing is dispatched while live is false, even with an active mechanism and a changed status — catches removing `if (!live) return`", () => {
      const { setProperty, sendMessage } = mountReadyBridge();
      const rackEquips = [equip("rack-01", "Servers", "@a")];

      const { rerender } = renderHook(
        ({ value }: { value: number }) =>
          useEntityStatusTint({
            equips: rackEquips,
            samples: samplesAt("@a", value),
            now: NOW,
            live: false,
            mechanism: ACTIVE,
          }),
        { initialProps: { value: 22 } }, // ok
      );
      rerender({ value: 40 }); // status flips to alarm, but still not live

      expect(setProperty).not.toHaveBeenCalled();
      expect(sendMessage).not.toHaveBeenCalled();
    });

    test("a changed status is dispatched on a later render, while an unchanged one is not re-dispatched — catches removing the commitTintChanges call", () => {
      const { setProperty } = mountReadyBridge();
      const rackEquips = [equip("rack-01", "Servers", "@a")];

      const { rerender } = renderHook(
        ({ value }: { value: number }) =>
          useEntityStatusTint({
            equips: rackEquips,
            samples: samplesAt("@a", value),
            now: NOW,
            live: true,
            mechanism: ACTIVE,
          }),
        { initialProps: { value: 22 } }, // ok
      );
      expect(setProperty).toHaveBeenCalledTimes(1);
      expect(setProperty).toHaveBeenLastCalledWith("Servers", "style", "ok");

      rerender({ value: 22 }); // unchanged status — must not be re-sent
      expect(setProperty).toHaveBeenCalledTimes(1);

      rerender({ value: 40 }); // status changes to alarm — must be sent
      expect(setProperty).toHaveBeenCalledTimes(2);
      expect(setProperty).toHaveBeenLastCalledWith("Servers", "style", "alarm");
    });

    test("cache entries for equips that disappear are pruned — a later re-add dispatches again instead of being suppressed by a stale entry — catches removing the pruneStaleCache call", () => {
      const { setProperty } = mountReadyBridge();
      const rackEquips = [equip("rack-01", "Servers", "@a")];

      const { rerender } = renderHook(
        ({ eq }: { eq: Equip[] }) =>
          useEntityStatusTint({
            equips: eq,
            samples: samplesAt("@a", 22),
            now: NOW,
            live: true,
            mechanism: ACTIVE,
          }),
        { initialProps: { eq: rackEquips } },
      );
      expect(setProperty).toHaveBeenCalledTimes(1);
      expect(setProperty).toHaveBeenLastCalledWith("Servers", "style", "ok");

      rerender({ eq: [] }); // the equip disappears — its cache entry should be pruned
      expect(setProperty).toHaveBeenCalledTimes(1); // nothing to send for an empty equip list

      rerender({ eq: rackEquips }); // same equip, same status, re-added
      expect(setProperty).toHaveBeenCalledTimes(2); // pruned cache treats this as unseen -> resend
      expect(setProperty).toHaveBeenLastCalledWith("Servers", "style", "ok");
    });
  });
});
