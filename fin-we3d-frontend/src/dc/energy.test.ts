import { describe, expect, test } from "bun:test";

import type { EquipKind } from "./contract";
import { DEFAULT_TARIFF, co2Of, costOf, energyRollup, powerByKind, pueBand } from "./energy";
import type { Tariff } from "./energy";
import type { Equip } from "./model";
import type { Sample } from "./source";
import type { SampleMap } from "./store";

const NOW = 1_000_000;

// An equip with a power binding. `undefined` means the role is not bound at
// all, which is a different thing from bound-but-not-reporting.
const equip = (equipId: string, kind: EquipKind, powerRef?: string): Equip => ({
  equipId,
  kind,
  entity: equipId,
  points: powerRef === undefined ? [] : [{ role: "power", ref: powerRef, unit: "kW" }],
  thresholds: {},
});

const at = (value: Sample["value"], ok = true): Sample => ({ value, ts: NOW, ok });

const samples = (entries: Record<string, Sample>): SampleMap => new Map(Object.entries(entries));

// A small plant: 2 racks at 5 kW each (IT), 1 CRAC at 2 kW (overhead).
const IT_PLANT: Equip[] = [
  equip("rack-01", "rack", "p:rack-01"),
  equip("rack-02", "rack", "p:rack-02"),
  equip("crac-01", "crac", "p:crac-01"),
];

const IT_SAMPLES = samples({
  "p:rack-01": at(5),
  "p:rack-02": at(5),
  "p:crac-01": at(2),
});

describe("energyRollup — which bucket each kind lands in", () => {
  test("racks are the IT load and cooling is overhead", () => {
    const r = energyRollup(IT_PLANT, IT_SAMPLES);
    expect(r.itKw).toBe(10);
    expect(r.overheadKw).toBe(2);
    expect(r.totalKw).toBe(12);
  });

  test("cracs, chillers and vents all count as overhead", () => {
    const plant = [
      equip("rack-01", "rack", "p:rack-01"),
      equip("crac-01", "crac", "p:crac-01"),
      equip("chiller-01", "chiller", "p:chiller-01"),
      equip("vent-01", "vent", "p:vent-01"),
    ];
    const r = energyRollup(
      plant,
      samples({
        "p:rack-01": at(10),
        "p:crac-01": at(1),
        "p:chiller-01": at(2),
        "p:vent-01": at(4),
      }),
    );
    expect(r.itKw).toBe(10);
    expect(r.overheadKw).toBe(7);
  });

  // Switchgear *measures* the power the rest of the plant consumes. Counting
  // it would double-count the entire facility.
  test("switchgear changes neither sum, however much power it carries", () => {
    const base = energyRollup(IT_PLANT, IT_SAMPLES);
    const withSwitchgear = energyRollup(
      [...IT_PLANT, equip("swgr-01", "switchgear", "p:swgr-01")],
      samples({ ...Object.fromEntries(IT_SAMPLES), "p:swgr-01": at(5_000) }),
    );
    expect(withSwitchgear).toEqual(base);
  });

  test("switchgear is excluded from the contribution counts too, not just the sums", () => {
    const withSwitchgear = energyRollup(
      [...IT_PLANT, equip("swgr-01", "switchgear", "p:swgr-01")],
      samples({ ...Object.fromEntries(IT_SAMPLES), "p:swgr-01": at(5_000) }),
    );
    expect(withSwitchgear.expected).toBe(3);
    expect(withSwitchgear.contributing).toBe(3);
  });

  test("switchgear alone produces an empty roll-up, not a plant-sized one", () => {
    const r = energyRollup(
      [equip("swgr-01", "switchgear", "p:swgr-01")],
      samples({ "p:swgr-01": at(5_000) }),
    );
    expect(r).toEqual({
      itKw: 0,
      overheadKw: 0,
      totalKw: 0,
      pue: undefined,
      contributing: 0,
      expected: 0,
    });
  });

  test("an empty plant rolls up to zeros with no PUE", () => {
    expect(energyRollup([], new Map())).toEqual({
      itKw: 0,
      overheadKw: 0,
      totalKw: 0,
      pue: undefined,
      contributing: 0,
      expected: 0,
    });
  });
});

describe("energyRollup — PUE", () => {
  test("PUE is total facility power over IT power", () => {
    expect(energyRollup(IT_PLANT, IT_SAMPLES).pue).toBe(1.2);
  });

  test("with no IT load at all the PUE is undefined, never Infinity", () => {
    const r = energyRollup(
      [equip("crac-01", "crac", "p:crac-01")],
      samples({ "p:crac-01": at(4) }),
    );
    expect(r.overheadKw).toBe(4);
    expect(r.pue).toBeUndefined();
    expect(r.pue).not.toBe(Infinity);
  });

  test("racks reporting exactly 0 kW give no PUE, never a fabricated 1.0", () => {
    const r = energyRollup(
      IT_PLANT,
      samples({ "p:rack-01": at(0), "p:rack-02": at(0), "p:crac-01": at(2) }),
    );
    expect(r.itKw).toBe(0);
    expect(r.pue).toBeUndefined();
    expect(r.pue).not.toBe(1);
  });

  test("racks bound but not reporting give no PUE even though overhead is known", () => {
    const r = energyRollup(IT_PLANT, samples({ "p:crac-01": at(2) }));
    expect(r.pue).toBeUndefined();
    expect(r.expected).toBe(3);
    expect(r.contributing).toBe(1);
  });

  test("IT load with no overhead is a PUE of exactly 1", () => {
    const r = energyRollup(
      [equip("rack-01", "rack", "p:rack-01")],
      samples({ "p:rack-01": at(8) }),
    );
    expect(r.pue).toBe(1);
  });
});

describe("energyRollup — contributing versus expected", () => {
  test("an equip bound to a power point but not reporting raises expected, not contributing", () => {
    const r = energyRollup(IT_PLANT, samples({ "p:rack-01": at(5), "p:crac-01": at(2) }));
    expect(r.expected).toBe(3);
    expect(r.contributing).toBe(2);
    expect(r.itKw).toBe(5);
  });

  test("an equip with no power binding at all raises neither count", () => {
    const r = energyRollup([...IT_PLANT, equip("rack-99", "rack")], IT_SAMPLES);
    expect(r.expected).toBe(3);
    expect(r.contributing).toBe(3);
  });

  test("a failed read contributes nothing and is not counted as reporting", () => {
    const r = energyRollup(
      IT_PLANT,
      samples({
        "p:rack-01": at(5),
        "p:rack-02": at(9_999, false),
        "p:crac-01": at(2),
      }),
    );
    expect(r.itKw).toBe(5);
    expect(r.contributing).toBe(2);
    expect(r.expected).toBe(3);
  });

  test("NaN and Infinity contribute nothing and never poison a sum", () => {
    const r = energyRollup(
      IT_PLANT,
      samples({
        "p:rack-01": at(NaN),
        "p:rack-02": at(Infinity),
        "p:crac-01": at(2),
      }),
    );
    expect(r.itKw).toBe(0);
    expect(Number.isFinite(r.totalKw)).toBe(true);
    expect(r.totalKw).toBe(2);
    expect(r.contributing).toBe(1);
    expect(r.pue).toBeUndefined();
  });

  test("a null or non-numeric value contributes nothing rather than being coerced", () => {
    const r = energyRollup(
      IT_PLANT,
      samples({
        "p:rack-01": at(null),
        "p:rack-02": at("5"),
        "p:crac-01": at(true),
      }),
    );
    expect(r).toEqual({
      itKw: 0,
      overheadKw: 0,
      totalKw: 0,
      pue: undefined,
      contributing: 0,
      expected: 3,
    });
  });
});

describe("pueBand", () => {
  test("best-in-class up to and including 1.2", () => {
    expect(pueBand(1.0)).toBe("excellent");
    expect(pueBand(1.2)).toBe("excellent");
  });

  test("just past 1.2 is good, up to and including 1.5", () => {
    expect(pueBand(1.21)).toBe("good");
    expect(pueBand(1.5)).toBe("good");
  });

  test("just past 1.5 is fair, up to and including 2.0", () => {
    expect(pueBand(1.51)).toBe("fair");
    expect(pueBand(2.0)).toBe("fair");
  });

  test("past 2.0 overhead exceeds the IT load it exists to serve", () => {
    expect(pueBand(2.01)).toBe("poor");
    expect(pueBand(40)).toBe("poor");
  });

  test("no PUE is unknown, not excellent", () => {
    expect(pueBand(undefined)).toBe("unknown");
  });

  test("a non-finite PUE is unknown, never a band", () => {
    expect(pueBand(Infinity)).toBe("unknown");
    expect(pueBand(NaN)).toBe("unknown");
  });

  test("the band of a rolled-up plant agrees with the roll-up's own PUE", () => {
    expect(pueBand(energyRollup(IT_PLANT, IT_SAMPLES).pue)).toBe("excellent");
    expect(pueBand(energyRollup(IT_PLANT, samples({ "p:crac-01": at(2) })).pue)).toBe("unknown");
  });
});

describe("powerByKind", () => {
  test("sums per kind and sorts largest first", () => {
    const plant = [
      equip("crac-01", "crac", "p:crac-01"),
      equip("rack-01", "rack", "p:rack-01"),
      equip("rack-02", "rack", "p:rack-02"),
      equip("vent-01", "vent", "p:vent-01"),
    ];
    const out = powerByKind(
      plant,
      samples({
        "p:crac-01": at(8),
        "p:rack-01": at(5),
        "p:rack-02": at(5),
        "p:vent-01": at(1),
      }),
    );
    expect(out).toEqual([
      { kind: "rack", kw: 10, count: 2 },
      { kind: "crac", kw: 8, count: 1 },
      { kind: "vent", kw: 1, count: 1 },
    ]);
  });

  test("a kind with no reading is omitted rather than shown as a zero slice", () => {
    const plant = [
      equip("rack-01", "rack", "p:rack-01"),
      equip("chiller-01", "chiller", "p:chiller-01"), // bound, not reporting
      equip("vent-01", "vent"), // not bound at all
    ];
    const out = powerByKind(plant, samples({ "p:rack-01": at(5) }));
    expect(out.map((s) => s.kind)).toEqual(["rack"]);
    expect(out.some((s) => s.kw === 0)).toBe(false);
  });

  test("a failed or non-finite read is omitted, and does not inflate the kind's count", () => {
    const plant = [
      equip("rack-01", "rack", "p:rack-01"),
      equip("rack-02", "rack", "p:rack-02"),
      equip("rack-03", "rack", "p:rack-03"),
    ];
    const out = powerByKind(
      plant,
      samples({ "p:rack-01": at(5), "p:rack-02": at(5, false), "p:rack-03": at(NaN) }),
    );
    expect(out).toEqual([{ kind: "rack", kw: 5, count: 1 }]);
  });

  // Unlike the roll-up, this is a breakdown of measured power — switchgear
  // belongs in it, which is exactly why it must not be fed back into PUE.
  test("switchgear does appear in the breakdown even though it is excluded from PUE", () => {
    const plant = [...IT_PLANT, equip("swgr-01", "switchgear", "p:swgr-01")];
    const map = samples({ ...Object.fromEntries(IT_SAMPLES), "p:swgr-01": at(50) });
    expect(powerByKind(plant, map)[0]).toEqual({ kind: "switchgear", kw: 50, count: 1 });
    expect(energyRollup(plant, map).totalKw).toBe(12);
  });

  test("a plant with nothing reporting has an empty breakdown", () => {
    expect(powerByKind(IT_PLANT, new Map())).toEqual([]);
    expect(powerByKind([], new Map())).toEqual([]);
  });
});

describe("cost and carbon", () => {
  test("cost uses the tariff's price per kWh", () => {
    expect(costOf(100, DEFAULT_TARIFF)).toBeCloseTo(72, 10);
  });

  test("carbon is reported in kilograms, not grams", () => {
    expect(co2Of(1_000, DEFAULT_TARIFF)).toBeCloseTo(581, 10);
  });

  test("a site's own tariff overrides the default — rates are commercial facts, not constants", () => {
    const ppa: Tariff = { pricePerKwh: 0.11, currency: "EUR", gramsCo2PerKwh: 24 };
    expect(costOf(100, ppa)).toBeCloseTo(11, 10);
    expect(co2Of(100, ppa)).toBeCloseTo(2.4, 10);
    expect(costOf(100, ppa)).not.toBeCloseTo(costOf(100, DEFAULT_TARIFF), 5);
  });

  test("zero energy costs nothing and emits nothing", () => {
    expect(costOf(0)).toBe(0);
    expect(co2Of(0)).toBe(0);
  });
});
