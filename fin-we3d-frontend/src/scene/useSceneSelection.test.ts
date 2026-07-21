import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, renderHook } from "@testing-library/react";

import type { Equip } from "../dc/model";

// The player runs as a canvas in this document now, so engine → app messages
// arrive as a direct callback (`onWe3dNotify`) instead of a window
// MessageEvent posted from an iframe. The bridge is stubbed at the `player`
// module with a real listener registry, which lets these tests deliver a
// payload by exactly the path the engine's own NotifyHostWindow handler uses
// — no iframe, no postMessage, no live engine.
//
// `emit` deliberately does NOT wrap listeners in try/catch, even though the
// real player.ts does. The hook's own error handling is what the malformed-
// payload test below is pinning, so a swallow here would make that test pass
// against a hook that had lost its guard.
//
// Every test file that depends on the player declares its own mock of it.
// `mock.module` in this Bun version patches the shared module registry for
// the whole `bun test` process, but a file's own top-level mock always wins
// during its own tests (both verified by hand), so declaring one here is what
// makes this file independent of the order test files happen to run in.
const listeners = new Set<(payload: unknown) => void>();

function emit(payload: unknown): void {
  for (const fn of [...listeners]) fn(payload);
}

mock.module("../we3d/player", () => ({
  onWe3dNotify: (fn: (payload: unknown) => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  onWe3dReady: (_fn: () => void) => () => {},
  bootPlayer: () => Promise.resolve(),
  resizePlayer: () => {},
  we3dCapi: () => null,
  isPlayerReady: () => false,
}));

const { entityForEquipId, equipIdForEntity, useSceneSelection } = await import("./useSceneSelection");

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

describe("useSceneSelection", () => {
  afterEach(() => {
    cleanup();
    listeners.clear();
  });

  // NOTE: the iframe build had a test here for a forged `equip_click` posted
  // by a different frame — the old window-message path had to compare
  // `e.source` against the scene iframe's contentWindow, because any page or
  // extension on the document could post one. That hazard is genuinely gone,
  // not merely untested: `onWe3dNotify` hands the hook a direct callback that
  // only the engine's own NotifyHostWindow handler can invoke, and there is
  // no cross-document channel left for another page to reach it through. A
  // rewritten "ignores a forged payload" test would only be asserting that
  // this file did not itself call `emit`, which pins nothing about the source.

  test("maps a well-formed equip_click to the right equipId", () => {
    const onSelect = mock((_id: string) => {});
    renderHook(() => useSceneSelection({ equips, onSelect }));

    emit({ cmd: "equip_click", data: { entity: "Servers#16F1" } });

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("rack-02");
  });

  test("does not select for an entity that is bound to no equipment", () => {
    const onSelect = mock((_id: string) => {});
    renderHook(() => useSceneSelection({ equips, onSelect }));

    // A real entity in the scene, but one the config binds nothing to —
    // clicking it must be inert, not select some arbitrary neighbour.
    emit({ cmd: "equip_click", data: { entity: "Chiller#188E" } });

    expect(onSelect).not.toHaveBeenCalled();
  });

  test("ignores a payload carrying a different command", () => {
    const onSelect = mock((_id: string) => {});
    renderHook(() => useSceneSelection({ equips, onSelect }));

    // The engine multiplexes every host notification down this one callback,
    // so anything that is not an equip_click must pass straight through —
    // including one whose data would otherwise resolve to a real equip.
    emit({ cmd: "hall_enter", data: { entity: "Servers#16F1" } });
    emit({ cmd: "equip_hover", data: { entity: "Servers#16F1" } });

    expect(onSelect).not.toHaveBeenCalled();
  });

  test("does not throw and does not select on a malformed payload", () => {
    const onSelect = mock((_id: string) => {});
    renderHook(() => useSceneSelection({ equips, onSelect }));

    // A payload shaped so reading it throws — a getter-backed object or a
    // Proxy coming out of the engine's JSON — must be caught, not propagated
    // into the notify dispatch that called us.
    const throwingData = {
      get cmd(): string {
        throw new Error("boom");
      },
    };

    expect(() => {
      emit(throwingData);
      emit(null);
      emit({ cmd: "equip_click", data: "not-an-object" });
      emit({ cmd: "equip_click", data: { entity: 42 } });
    }).not.toThrow();

    expect(onSelect).not.toHaveBeenCalled();
  });
});
