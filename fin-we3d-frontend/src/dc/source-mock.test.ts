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
