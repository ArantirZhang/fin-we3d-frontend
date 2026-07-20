import { describe, expect, test } from "bun:test";

import { KIND_ROLES, ROLE_META, type PointRole } from "./contract";

describe("ROLE_META", () => {
  test("every role named in KIND_ROLES has a ROLE_META entry", () => {
    for (const [kind, roles] of Object.entries(KIND_ROLES)) {
      for (const role of [...roles.required, ...roles.optional]) {
        expect(ROLE_META[role], `${kind} → ${role}`).toBeDefined();
      }
    }
  });

  test("rack inlet temp carries the ASHRAE envelope", () => {
    expect(ROLE_META.inletTemp.thresholds).toEqual({
      alarmLo: 15,
      warnLo: 18,
      warnHi: 27,
      alarmHi: 32,
    });
    expect(ROLE_META.inletTemp.unit).toBe("°C");
  });
});

describe("KIND_ROLES", () => {
  test("rack requires inletTemp and offers outletTemp + power", () => {
    expect(KIND_ROLES.rack.required).toEqual(["inletTemp"]);
    expect(KIND_ROLES.rack.optional).toEqual(["outletTemp", "power"]);
  });

  test("the other four kinds are declared but unpopulated in this spec", () => {
    for (const kind of ["crac", "chiller", "switchgear", "vent"] as const) {
      expect(KIND_ROLES[kind].required).toEqual([]);
      expect(KIND_ROLES[kind].optional).toEqual([]);
    }
  });

  test("thresholds are ascending where defined", () => {
    for (const role of Object.keys(ROLE_META) as PointRole[]) {
      const t = ROLE_META[role].thresholds;
      if (!t) continue;
      const bounds = [t.alarmLo, t.warnLo, t.warnHi, t.alarmHi].filter(
        (n): n is number => n !== undefined,
      );
      const sorted = [...bounds].sort((a, b) => a - b);
      expect(bounds, role).toEqual(sorted);
    }
  });
});
