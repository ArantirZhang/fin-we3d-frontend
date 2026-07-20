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

  test("rack 0 is still inside the ok band 1 ms before the warn excursion", () => {
    const v = mockValueAt(0, 19_999, 1);
    expect(v).toBeGreaterThanOrEqual(18);
    expect(v).toBeLessThanOrEqual(27);
  });

  test("rack 0 is inside the warn band at the exact warn boundary", () => {
    const v = mockValueAt(0, 20_000, 1);
    expect(v).toBeGreaterThan(27);
    expect(v).toBeLessThanOrEqual(32);
  });

  test("rack 0 is still inside the warn band 1 ms before the alarm excursion", () => {
    const v = mockValueAt(0, 39_999, 1);
    expect(v).toBeGreaterThan(27);
    expect(v).toBeLessThanOrEqual(32);
  });

  test("rack 0 is inside the alarm band at the exact alarm boundary", () => {
    const v = mockValueAt(0, 40_000, 1);
    expect(v).toBeGreaterThan(32);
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

  test("two subscriptions to the same source share one epoch", () => {
    // Patch Date.now so the schedule is exercised deterministically instead
    // of racing a real 20+ second sleep.
    const realNow = Date.now;
    let fakeNow = 1_700_000_000_000;
    Date.now = () => fakeNow;
    try {
      const source = createMockSource({ seed: 1, intervalMs: 1_000_000 }); // no interval tick fires in this test
      let atCreation: number | undefined;
      const stopA = source.subscribe(["a"], (updates) => {
        atCreation = updates.get("a")!.value as number;
      });
      stopA();

      fakeNow += 25_000; // simulate 25 s of wall-clock time passing
      let atResubscribe: number | undefined;
      const stopB = source.subscribe(["a"], (updates) => {
        atResubscribe = updates.get("a")!.value as number;
      });
      stopB();

      // ref "a" is refIndex 0, so it carries the scripted excursion. With one
      // shared epoch, the second subscription sees elapsedMs ~25s and lands
      // in the warn band. A per-subscription epoch (Finding A's bug) would
      // restart at elapsedMs ~0 and stay in the ok band instead.
      expect(atCreation).toBeLessThanOrEqual(27);
      expect(atResubscribe).toBeGreaterThan(27);
      expect(atResubscribe).toBeLessThanOrEqual(32);
    } finally {
      Date.now = realNow;
    }
  });

  test("calling unsubscribe twice does not throw and causes no further emissions", async () => {
    const source = createMockSource({ seed: 1, intervalMs: 10 });
    let count = 0;
    const stop = source.subscribe(["a"], () => {
      count++;
    });
    await Bun.sleep(25);
    stop();
    const countAtStop = count;
    expect(() => stop()).not.toThrow();
    await Bun.sleep(25);
    expect(count).toBe(countAtStop);
  });
});
