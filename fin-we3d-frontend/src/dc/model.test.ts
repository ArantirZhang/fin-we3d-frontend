import { describe, expect, test } from "bun:test";

import type { DcConfig } from "./config";
import { buildModel, refsOf } from "./model";

const cfg = (equips: DcConfig["equips"]): DcConfig => ({ version: 1, equips, halls: [] });

const rack = (equipId: string, entity: string) => ({
  equipId,
  kind: "rack" as const,
  entity,
  points: [{ name: "inletTemp" as const, ref: `@mock:${equipId}:inletTemp` }],
});

describe("buildModel", () => {
  test("builds one equip per config entry, clean", () => {
    const { equips, diagnostics } = buildModel(cfg([rack("rack-01", "Servers")]));
    expect(equips).toHaveLength(1);
    expect(equips[0].entity).toBe("Servers");
    expect(diagnostics).toEqual([]);
  });

  test("drops a duplicate equipId, keeping the first", () => {
    const { equips, diagnostics } = buildModel(
      cfg([rack("rack-01", "Servers"), rack("rack-01", "Servers#16F1")]),
    );
    expect(equips).toHaveLength(1);
    expect(equips[0].entity).toBe("Servers");
    expect(diagnostics[0].code).toBe("duplicate-equip-id");
  });

  test("drops an entry with an unknown kind but keeps the rest", () => {
    const { equips, diagnostics } = buildModel(
      cfg([
        { ...rack("rack-01", "Servers"), kind: "toaster" as never },
        rack("rack-02", "Servers#16F1"),
      ]),
    );
    expect(equips.map((e) => e.equipId)).toEqual(["rack-02"]);
    expect(diagnostics[0].code).toBe("unknown-kind");
  });

  test("drops an entry with no entity name", () => {
    const { equips, diagnostics } = buildModel(cfg([rack("rack-01", "")]));
    expect(equips).toEqual([]);
    expect(diagnostics[0].code).toBe("empty-entity");
  });

  test("keeps an equip missing a required role but flags it", () => {
    const { equips, diagnostics } = buildModel(
      cfg([{ equipId: "rack-01", kind: "rack", entity: "Servers", points: [] }]),
    );
    expect(equips).toHaveLength(1);
    expect(diagnostics[0].code).toBe("missing-required-role");
    expect(diagnostics[0].equipId).toBe("rack-01");
  });

  test("drops a point whose role is not in the contract", () => {
    const { equips, diagnostics } = buildModel(
      cfg([
        {
          ...rack("rack-01", "Servers"),
          points: [
            { name: "inletTemp", ref: "@a" },
            { name: "humidity" as never, ref: "@b" },
          ],
        },
      ]),
    );
    expect(equips[0].points.map((p) => p.role)).toEqual(["inletTemp"]);
    expect(diagnostics[0].code).toBe("unknown-role");
  });

  test("per-equip thresholds override the contract defaults", () => {
    const { equips } = buildModel(
      cfg([{ ...rack("rack-01", "Servers"), thresholds: { inletTemp: { alarmHi: 40 } } }]),
    );
    expect(equips[0].thresholds.inletTemp).toEqual({ alarmHi: 40 });
  });

  test("falls back to the contract thresholds when unset", () => {
    const { equips } = buildModel(cfg([rack("rack-01", "Servers")]));
    expect(equips[0].thresholds.inletTemp?.alarmHi).toBe(32);
  });
});

describe("refsOf", () => {
  test("collects every ref, deduplicated", () => {
    const { equips } = buildModel(cfg([rack("rack-01", "Servers"), rack("rack-02", "Servers#16F1")]));
    expect(refsOf(equips)).toEqual(["@mock:rack-01:inletTemp", "@mock:rack-02:inletTemp"]);
  });
});
