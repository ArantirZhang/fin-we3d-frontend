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
