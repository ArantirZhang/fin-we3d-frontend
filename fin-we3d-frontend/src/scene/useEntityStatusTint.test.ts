import { describe, expect, test } from "bun:test";

import type { Equip } from "../dc/model";
import type { Sample } from "../dc/source";
import { tintCommands } from "./useEntityStatusTint";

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
