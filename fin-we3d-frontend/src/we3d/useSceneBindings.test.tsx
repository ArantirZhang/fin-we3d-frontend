// Pins the review-fix defect: the mount effect (`useEffect(() => { void
// reload(); }, [reload])`) must never let `loadBindingsRaw`'s rejection
// become an unhandled promise rejection. `reload` now catches its own
// failure and surfaces it via `loadError` instead.
//
// `./capi` is stubbed with `we3dBridgeReady` returning `false` so the poll
// effect's `applyBindings` call short-circuits before it ever reaches
// `wsValue`/`we3dSetEntityProperty` (see bindingEngine.ts's `if
// (!deps.bridgeReady()) return out;` guard) — that keeps the poll effect
// inert and the tests deterministic (no real interval work, nothing left
// pending after unmount).
//
// `loadImpl` is a mutable indirection (mirroring the `listeners` pattern in
// useSceneSelection.test.ts) so each test can pick its own
// resolve/reject behavior for the single `mock.module("./westack", …)`
// registration — `mock.module` patches the shared module registry for the
// whole `bun test` process, and a file's own top-level mock always wins
// during its own tests.
import { afterEach, describe, expect, mock, test } from "bun:test";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

import type { DataBinding } from "./dataBinding";

type LoadResult = { entityId: string; json: string };

let loadImpl: () => Promise<LoadResult> = () => Promise.resolve({ entityId: "cfg", json: "[]" });
let saveImpl: (entityId: string, json: string) => Promise<void> = async () => {};

mock.module("./westack", () => ({
  loadBindingsRaw: () => loadImpl(),
  saveBindingsRaw: (entityId: string, json: string) => saveImpl(entityId, json),
  wsValue: async () => null,
}));

const BINDING: DataBinding = {
  id: "b1",
  src: { entityId: "p1", label: "Return Air Temp" },
  target: { entity: "AHU1", property: "temp" },
  enabled: true,
};

mock.module("./capi", () => ({
  we3dBridgeReady: () => false,
  we3dSetEntityProperty: () => {},
}));

const { useSceneBindings } = await import("./useSceneBindings");

afterEach(() => {
  cleanup();
});

describe("useSceneBindings", () => {
  test("a successful mount load clears loadError and populates bindings", async () => {
    loadImpl = () => Promise.resolve({ entityId: "cfg", json: "[]" });

    const { result } = renderHook(() => useSceneBindings());

    await waitFor(() => {
      expect(result.current.loadError).toBeNull();
    });
    expect(result.current.bindings).toEqual([]);
  });

  test("a failed mount load surfaces loadError instead of an unhandled rejection", async () => {
    loadImpl = () => Promise.reject(new Error("westack proxy not up"));

    const { result } = renderHook(() => useSceneBindings());

    // If `reload` ever stopped catching its own failure, this `waitFor`
    // would just time out (loadError would stay null forever) rather than
    // the process crashing on an unhandled rejection — but bun:test also
    // fails the run outright on an unhandled rejection, which is the
    // primary guard this test relies on.
    await waitFor(() => {
      expect(result.current.loadError).not.toBeNull();
    });
    expect(result.current.loadError).toBe("westack proxy not up");
    expect(result.current.bindings).toEqual([]);
  });

  test("saveAll commits bindings only after a successful write", async () => {
    loadImpl = () => Promise.resolve({ entityId: "cfg", json: "[]" });
    saveImpl = async () => {};

    const { result } = renderHook(() => useSceneBindings());
    await waitFor(() => {
      expect(result.current.loadError).toBeNull();
    });

    await act(async () => {
      await result.current.saveAll([BINDING]);
    });

    expect(result.current.bindings).toEqual([BINDING]);
  });

  test("a failed saveAll leaves bindings unchanged (state committed after the write, not before)", async () => {
    loadImpl = () => Promise.resolve({ entityId: "cfg", json: "[]" });
    saveImpl = async () => {
      throw new Error("502 westack down");
    };

    const { result } = renderHook(() => useSceneBindings());
    await waitFor(() => {
      expect(result.current.loadError).toBeNull();
    });

    let caught: unknown = null;
    await act(async () => {
      try {
        await result.current.saveAll([BINDING]);
      } catch (err) {
        caught = err;
      }
    });

    expect(caught).not.toBeNull();
    expect(result.current.bindings).toEqual([]);
  });
});
