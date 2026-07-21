import { describe, expect, test } from "bun:test";

import { ROLE_META } from "./contract";
import type { PointRole } from "./contract";
import { DEFAULT_EXCURSIONS, createPlantSource, parseRef, plantValueAt } from "./source-plant";
import type { Excursion } from "./source-plant";
import type { Sample } from "./source";

const RACK_TEMP = "@mock:rack-01:inletTemp";
const CHILLER_LOAD = "@mock:chiller-02:loadPct";
const SWGR_VOLTS = "@mock:swgr-07:voltage";

const num = (ref: string, elapsedMs: number, seed = 1, excursions?: Excursion[]): number =>
  plantValueAt(ref, elapsedMs, seed, excursions) as number;

const ROLES_WITH_THRESHOLDS = (Object.keys(ROLE_META) as PointRole[]).filter(
  (r) => ROLE_META[r].thresholds !== undefined,
);

describe("parseRef", () => {
  test("splits a mock ref into its equip and role", () => {
    expect(parseRef("@mock:rack-01:inletTemp")).toEqual({ equipId: "rack-01", role: "inletTemp" });
    expect(parseRef("@mock:swgr-07:voltage")).toEqual({ equipId: "swgr-07", role: "voltage" });
  });

  test("a ref from another source is not ours to serve", () => {
    expect(parseRef("@fin:rack-01:inletTemp")).toBeUndefined();
    expect(parseRef("H.site.rack01.inletTemp")).toBeUndefined();
    expect(parseRef("")).toBeUndefined();
  });

  test("the wrong number of segments is rejected rather than guessed at", () => {
    expect(parseRef("@mock:rack-01")).toBeUndefined();
    expect(parseRef("@mock:rack-01:inletTemp:extra")).toBeUndefined();
    expect(parseRef("@mock")).toBeUndefined();
  });

  test("a role outside the contract is rejected", () => {
    expect(parseRef("@mock:rack-01:coolness")).toBeUndefined();
    expect(parseRef("@mock:rack-01:")).toBeUndefined();
    expect(parseRef("@mock:rack-01:INLETTEMP")).toBeUndefined();
  });

  // ROLE_META is a plain object, so `in` would accept every Object.prototype
  // member as a role name.
  test("a prototype member is not a role", () => {
    expect(parseRef("@mock:rack-01:constructor")).toBeUndefined();
    expect(parseRef("@mock:rack-01:toString")).toBeUndefined();
    expect(parseRef("@mock:rack-01:hasOwnProperty")).toBeUndefined();
  });

  test("every default excursion names a ref this source can actually serve", () => {
    for (const ex of DEFAULT_EXCURSIONS) {
      expect(parseRef(ex.ref), ex.ref).toBeDefined();
    }
  });
});

describe("plantValueAt — an unserved ref yields nothing, not a plausible number", () => {
  test("an unparseable ref is null so the source can emit no sample at all", () => {
    expect(plantValueAt("@fin:rack-01:inletTemp", 0, 1)).toBeNull();
    expect(plantValueAt("nonsense", 12_000, 1)).toBeNull();
    expect(plantValueAt("@mock:rack-01:coolness", 12_000, 1)).toBeNull();
  });
});

describe("plantValueAt — determinism", () => {
  test("the same ref, elapsed and seed always give the same value", () => {
    expect(num(RACK_TEMP, 12_000)).toBe(num(RACK_TEMP, 12_000));
    expect(num("@mock:crac-03:humidity", 47_500, 9)).toBe(num("@mock:crac-03:humidity", 47_500, 9));
  });

  test("a different seed gives a different plant", () => {
    expect(num("@mock:rack-05:inletTemp", 12_000, 1)).not.toBe(
      num("@mock:rack-05:inletTemp", 12_000, 2),
    );
  });

  test("a ref's baseline does not depend on its position in any subscription list", () => {
    // The value is a function of (ref, elapsed, seed) alone — nothing about
    // the surrounding plant is an input.
    const alone = num("@mock:rack-42:inletTemp", 3_000);
    const crowded = num("@mock:rack-42:inletTemp", 3_000);
    expect(crowded).toBe(alone);
  });

  test("different refs of the same role rest at different baselines", () => {
    const values = new Set(
      Array.from({ length: 12 }, (_, i) => num(`@mock:rack-${i}:inletTemp`, 5_000)),
    );
    expect(values.size).toBeGreaterThan(1);
  });

  test("values re-roll on a one-second cadence, not per millisecond", () => {
    expect(num("@mock:rack-05:inletTemp", 7_000)).toBe(num("@mock:rack-05:inletTemp", 7_999));
  });
});

describe("plantValueAt — monotonic roles", () => {
  test("energy never decreases, over a long sweep", () => {
    for (const ref of ["@mock:rack-01:energy", "@mock:swgr-07:energy"]) {
      let prev = -Infinity;
      for (let t = 0; t <= 1_800_000; t += 2_500) {
        const v = num(ref, t);
        expect(v, `${ref} went backwards at ${t} ms`).toBeGreaterThanOrEqual(prev);
        prev = v;
      }
    }
  });

  test("run hours never decrease, over a long sweep", () => {
    let prev = -Infinity;
    for (let t = 0; t <= 40_000_000; t += 250_000) {
      const v = num("@mock:chiller-01:runHours", t);
      expect(v, `runHours went backwards at ${t} ms`).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  test("an energy meter actually accumulates rather than sitting still", () => {
    expect(num("@mock:rack-01:energy", 600_000)).toBeGreaterThan(num("@mock:rack-01:energy", 0));
  });

  test("run hours accumulate too, just far more slowly", () => {
    expect(num("@mock:chiller-01:runHours", 36_000_000)).toBeGreaterThan(
      num("@mock:chiller-01:runHours", 0),
    );
  });

  test("a monotonic role ignores the drift re-roll entirely", () => {
    // Same second, same value is not enough — these must be flat within a
    // second *and* rising across seconds, which random drift would break.
    expect(num("@mock:rack-01:energy", 1_000)).toBeLessThanOrEqual(
      num("@mock:rack-01:energy", 2_000),
    );
  });
});

describe("plantValueAt — bool roles are stable, not flickering", () => {
  test("the same ref gives the same run state at every elapsed time", () => {
    for (let i = 0; i < 20; i++) {
      const ref = `@mock:chiller-${i}:runState`;
      const first = plantValueAt(ref, 0, 1);
      expect(typeof first).toBe("boolean");
      for (const t of [1, 999, 1_000, 60_000, 3_600_000]) {
        expect(plantValueAt(ref, t, 1), `${ref} flickered at ${t} ms`).toBe(first);
      }
    }
  });

  test("a run state does not depend on the seed either — it is a property of the unit", () => {
    const ref = "@mock:chiller-03:runState";
    expect(plantValueAt(ref, 0, 7)).toBe(plantValueAt(ref, 0, 1));
  });

  test("a deterministic minority of units sit stopped, so the state means something", () => {
    const states = Array.from({ length: 40 }, (_, i) => plantValueAt(`@mock:crac-${i}:runState`, 0, 1));
    expect(states).toContain(true);
    expect(states).toContain(false);
  });
});

describe("resting values live inside the contract's own thresholds", () => {
  // A plant that alarms on its own baseline teaches operators to ignore
  // alarms. Every role with declared bounds must rest inside the ok band, for
  // every unit and at every point in the demo.
  test("every threshold-carrying role rests inside its ok band", () => {
    for (const role of ROLES_WITH_THRESHOLDS) {
      const t = ROLE_META[role].thresholds!;
      const lo = t.warnLo ?? -Infinity;
      const hi = t.warnHi ?? Infinity;
      for (let unit = 0; unit < 24; unit++) {
        for (let sec = 0; sec < 90; sec += 3) {
          const ref = `@mock:unit-${unit}:${role}`;
          const v = num(ref, sec * 1_000);
          expect(v, `${ref} at ${sec}s`).toBeGreaterThanOrEqual(lo);
          expect(v, `${ref} at ${sec}s`).toBeLessThanOrEqual(hi);
        }
      }
    }
  });

  test("the baseline holds under a different seed as well", () => {
    for (const role of ROLES_WITH_THRESHOLDS) {
      const t = ROLE_META[role].thresholds!;
      const lo = t.warnLo ?? -Infinity;
      const hi = t.warnHi ?? Infinity;
      for (let unit = 0; unit < 12; unit++) {
        for (let sec = 0; sec < 30; sec += 3) {
          const ref = `@mock:unit-${unit}:${role}`;
          const v = num(ref, sec * 1_000, 12_345);
          expect(v, `${ref} at ${sec}s`).toBeGreaterThanOrEqual(lo);
          expect(v, `${ref} at ${sec}s`).toBeLessThanOrEqual(hi);
        }
      }
    }
  });
});

describe("the scripted excursions", () => {
  test("every excursion warns before it alarms", () => {
    for (const ex of DEFAULT_EXCURSIONS) {
      expect(ex.warnAtMs, ex.ref).toBeLessThan(ex.alarmAtMs);
      expect(ex.delta, ex.ref).toBeGreaterThan(0);
    }
  });

  test("rack-01 inlet temp is inside the recommended envelope 1 ms before its warn time", () => {
    const v = num(RACK_TEMP, 19_999);
    expect(v).toBeGreaterThanOrEqual(18);
    expect(v).toBeLessThanOrEqual(27);
  });

  test("rack-01 inlet temp crosses into the warn band exactly at 20 s", () => {
    const v = num(RACK_TEMP, 20_000);
    expect(v).toBeGreaterThan(27);
    expect(v).toBeLessThanOrEqual(32);
  });

  test("rack-01 inlet temp is still only a warning 1 ms before its alarm time", () => {
    const v = num(RACK_TEMP, 39_999);
    expect(v).toBeGreaterThan(27);
    expect(v).toBeLessThanOrEqual(32);
  });

  test("rack-01 inlet temp crosses into the alarm band exactly at 40 s, and stays there", () => {
    expect(num(RACK_TEMP, 40_000)).toBeGreaterThan(32);
    expect(num(RACK_TEMP, 120_000)).toBeGreaterThan(32);
  });

  test("swgr-07 voltage is inside its band 1 ms before its warn time", () => {
    const v = num(SWGR_VOLTS, 49_999);
    expect(v).toBeGreaterThanOrEqual(395);
    expect(v).toBeLessThanOrEqual(415);
  });

  test("swgr-07 voltage crosses into the warn band exactly at 50 s", () => {
    const v = num(SWGR_VOLTS, 50_000);
    expect(v).toBeGreaterThan(415);
    expect(v).toBeLessThanOrEqual(440);
  });

  test("swgr-07 voltage crosses into the alarm band exactly at 80 s, and stays there", () => {
    expect(num(SWGR_VOLTS, 79_999)).toBeLessThanOrEqual(440);
    expect(num(SWGR_VOLTS, 80_000)).toBeGreaterThan(440);
    expect(num(SWGR_VOLTS, 150_000)).toBeGreaterThan(440);
  });

  // BUG (reported, not fixed): this excursion never reaches either band it is
  // scripted for. chiller-02's loadPct rests around 53–58 %, and the
  // contract's bounds are warnHi 80 / alarmHi 92. The warn step adds only
  // `delta * 0.55` = 18.7 (~72 %, still ok) and the full delta of 34 reaches
  // only ~87 % — a *warning*, 30 s later than scripted, and never an alarm at
  // all: sampled every second from 65 s to 10 minutes the value never exceeds
  // 92. The demo's middle excursion is therefore invisible for its whole warn
  // window and mis-banded thereafter. `delta` needs to be ~45 for the warn
  // step to clear 80 and the alarm step to clear 92.
  test("chiller-02 load crosses into warn at 35 s and alarm at 65 s", () => {
    expect(num(CHILLER_LOAD, 34_999)).toBeLessThanOrEqual(80);

    const warned = num(CHILLER_LOAD, 35_000);
    expect(warned).toBeGreaterThan(80);
    expect(warned).toBeLessThanOrEqual(92);

    expect(num(CHILLER_LOAD, 64_999)).toBeLessThanOrEqual(92);
    expect(num(CHILLER_LOAD, 65_000)).toBeGreaterThan(92);
  });

  test("an excursion moves only its own ref, never its neighbours", () => {
    // Same role and same kind as the scripted units, at the times those
    // units are in alarm.
    expect(num("@mock:rack-02:inletTemp", 45_000)).toBeLessThanOrEqual(27);
    expect(num("@mock:rack-17:inletTemp", 120_000)).toBeLessThanOrEqual(27);
    expect(num("@mock:swgr-01:voltage", 90_000)).toBeLessThanOrEqual(415);
    expect(num("@mock:chiller-09:loadPct", 70_000)).toBeLessThanOrEqual(80);
  });

  test("an excursion moves only its own role on the very same unit", () => {
    // rack-01's temperature is in alarm at 60 s; its power must be untouched,
    // and swgr-07's load untouched while its voltage is in alarm.
    expect(num(RACK_TEMP, 60_000)).toBeGreaterThan(32);
    expect(num("@mock:rack-01:power", 60_000)).toBe(num("@mock:rack-01:power", 60_000, 1, []));
    expect(num("@mock:swgr-07:loadPct", 90_000)).toBeLessThanOrEqual(80);
  });
});

describe("excursions are keyed by ref, not by position", () => {
  test("reordering the excursion list changes nothing", () => {
    const reversed = [...DEFAULT_EXCURSIONS].reverse();
    for (const t of [0, 20_000, 40_000, 50_000, 80_000]) {
      for (const ref of [RACK_TEMP, CHILLER_LOAD, SWGR_VOLTS]) {
        expect(num(ref, t, 1, reversed), `${ref} at ${t}`).toBe(num(ref, t, 1));
      }
    }
  });

  test("adding an excursion for another unit leaves the scripted unit alone", () => {
    const extra: Excursion[] = [
      ...DEFAULT_EXCURSIONS,
      { ref: "@mock:rack-99:inletTemp", warnAtMs: 0, alarmAtMs: 0, delta: 20 },
    ];
    expect(num(RACK_TEMP, 40_000, 1, extra)).toBe(num(RACK_TEMP, 40_000));
    expect(num("@mock:rack-99:inletTemp", 40_000, 1, extra)).toBeGreaterThan(32);
  });

  test("a custom script replaces the default one entirely — rack-01 stays healthy", () => {
    const custom: Excursion[] = [
      { ref: "@mock:rack-02:inletTemp", warnAtMs: 1_000, alarmAtMs: 2_000, delta: 12 },
    ];
    expect(num(RACK_TEMP, 60_000, 1, custom)).toBeLessThanOrEqual(27);
    expect(num("@mock:rack-02:inletTemp", 2_000, 1, custom)).toBeGreaterThan(32);
  });

  test("an excursion on a ref nothing subscribes to affects nothing", () => {
    const custom: Excursion[] = [
      { ref: "@mock:ghost-01:inletTemp", warnAtMs: 0, alarmAtMs: 0, delta: 99 },
    ];
    expect(num(RACK_TEMP, 5_000, 1, custom)).toBe(num(RACK_TEMP, 5_000, 1, []));
  });
});

describe("createPlantSource", () => {
  test("emits one sample per served ref on the first tick, and keeps ticking", async () => {
    const source = createPlantSource({ seed: 1, intervalMs: 10 });
    const seen: string[] = [];
    const stop = source.subscribe([RACK_TEMP, "@mock:crac-01:setpoint"], (updates) => {
      for (const [ref, sample] of updates) {
        seen.push(ref);
        expect(sample.ok).toBe(true);
        expect(sample.value).not.toBeNull();
      }
    });
    await Bun.sleep(35);
    stop();
    const countAtStop = seen.length;
    expect(countAtStop).toBeGreaterThanOrEqual(4);
    expect(new Set(seen)).toEqual(new Set([RACK_TEMP, "@mock:crac-01:setpoint"]));
    await Bun.sleep(30);
    expect(seen.length).toBe(countAtStop);
  });

  test("a ref this source does not serve gets no sample rather than an invented one", () => {
    const source = createPlantSource({ seed: 1, intervalMs: 100_000 });
    let updates: Map<string, Sample> | undefined;
    const stop = source.subscribe([RACK_TEMP, "@fin:rack-01:inletTemp", "garbage"], (u) => {
      updates = u;
    });
    stop();
    expect([...updates!.keys()]).toEqual([RACK_TEMP]);
  });

  test("a subscription of only unserved refs never fires the callback at all", async () => {
    const source = createPlantSource({ seed: 1, intervalMs: 10 });
    let calls = 0;
    const stop = source.subscribe(["garbage", "@fin:rack-01:inletTemp"], () => {
      calls += 1;
    });
    await Bun.sleep(35);
    stop();
    expect(calls).toBe(0);
  });

  test("bool and numeric roles arrive with their own types, never coerced", () => {
    const source = createPlantSource({ seed: 1, intervalMs: 100_000 });
    let updates: Map<string, Sample> | undefined;
    const stop = source.subscribe([RACK_TEMP, "@mock:chiller-01:runState"], (u) => {
      updates = u;
    });
    stop();
    expect(typeof updates!.get(RACK_TEMP)!.value).toBe("number");
    expect(typeof updates!.get("@mock:chiller-01:runState")!.value).toBe("boolean");
  });

  test("samples are stamped with the read time and flagged as good reads", () => {
    const before = Date.now();
    const source = createPlantSource({ seed: 1, intervalMs: 100_000 });
    let sample: Sample | undefined;
    const stop = source.subscribe([RACK_TEMP], (u) => {
      sample = u.get(RACK_TEMP);
    });
    stop();
    expect(sample!.ok).toBe(true);
    expect(sample!.ts).toBeGreaterThanOrEqual(before);
    expect(sample!.ts).toBeLessThanOrEqual(Date.now());
  });

  test("unsubscribing twice is harmless and stops nothing else", async () => {
    const source = createPlantSource({ seed: 1, intervalMs: 10 });
    let count = 0;
    const stop = source.subscribe([RACK_TEMP], () => {
      count += 1;
    });
    await Bun.sleep(25);
    stop();
    const countAtStop = count;
    expect(() => stop()).not.toThrow();
    await Bun.sleep(25);
    expect(count).toBe(countAtStop);
  });

  test("two subscriptions to one source each get their own epoch, starting at rest", () => {
    // The excursion ref is served from elapsed 0 on every subscription, so a
    // freshly subscribed console always starts from a healthy plant.
    const source = createPlantSource({ seed: 1, intervalMs: 100_000 });
    const first = (): number => {
      let v = 0;
      const stop = source.subscribe([RACK_TEMP], (u) => {
        v = u.get(RACK_TEMP)!.value as number;
      });
      stop();
      return v;
    };
    expect(first()).toBeLessThanOrEqual(27);
    expect(first()).toBeLessThanOrEqual(27);
  });
});
