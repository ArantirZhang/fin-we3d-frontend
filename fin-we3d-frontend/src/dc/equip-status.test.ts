import { describe, expect, test } from "bun:test";

import type { Equip } from "./model";
import type { Sample } from "./source";
import { countByStatus, equipStatus, isSourceDown } from "./equip-status";

const NOW = 1_000_000;
const equip = (points: Equip["points"]): Equip => ({
  equipId: "rack-01",
  kind: "rack",
  entity: "Servers",
  points,
  thresholds: { inletTemp: { alarmLo: 15, warnLo: 18, warnHi: 27, alarmHi: 32 } },
});
const inlet = { role: "inletTemp" as const, ref: "@a", unit: "°C" };
const samples = (value: number, ageMs = 0): Map<string, Sample> =>
  new Map([["@a", { value, ts: NOW - ageMs, ok: true } as Sample]]);

describe("equipStatus", () => {
  test("reports the worst role status", () => {
    expect(equipStatus(equip([inlet]), samples(33), NOW).status).toBe("alarm");
    expect(equipStatus(equip([inlet]), samples(22), NOW).status).toBe("ok");
  });

  test("an equip with no points is unknown", () => {
    expect(equipStatus(equip([]), new Map(), NOW).status).toBe("unknown");
  });

  test("exposes the per-role breakdown for the drawer", () => {
    const result = equipStatus(equip([inlet]), samples(29), NOW);
    expect(result.roles).toHaveLength(1);
    expect(result.roles[0].role).toBe("inletTemp");
    expect(result.roles[0].status).toBe("warn");
    expect(result.roles[0].sample?.value).toBe(29);
  });
});

describe("countByStatus", () => {
  test("counts each status, including zeroes", () => {
    expect(countByStatus(["ok", "ok", "alarm", "unknown"])).toEqual({
      ok: 2,
      warn: 0,
      alarm: 1,
      stale: 0,
      unknown: 1,
    });
  });
});

describe("isSourceDown", () => {
  test("true when every bound equip has gone stale at once", () => {
    expect(isSourceDown({ ok: 0, warn: 0, alarm: 0, stale: 3, unknown: 0 })).toBe(true);
  });

  test("false while anything is still fresh", () => {
    expect(isSourceDown({ ok: 1, warn: 0, alarm: 0, stale: 3, unknown: 0 })).toBe(false);
  });

  test("false when there is nothing bound to be stale about", () => {
    expect(isSourceDown({ ok: 0, warn: 0, alarm: 0, stale: 0, unknown: 4 })).toBe(false);
  });
});
