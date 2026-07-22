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
