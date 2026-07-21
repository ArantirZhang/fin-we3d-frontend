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
  test("rack requires inletTemp and offers outletTemp, power and energy", () => {
    expect(KIND_ROLES.rack.required).toEqual(["inletTemp"]);
    expect(KIND_ROLES.rack.optional).toEqual(["outletTemp", "power", "energy"]);
  });

  // Replaces an earlier test that asserted the four non-rack kinds were
  // empty. That encoded "not built yet", not a rule worth keeping — every
  // kind is now populated. What actually matters is the invariant below: a
  // kind with no required role can never produce a `missing-required-role`
  // diagnostic, so it silently accepts equipment bound to nothing at all.
  test("every kind declares at least one required role", () => {
    for (const kind of Object.keys(KIND_ROLES) as (keyof typeof KIND_ROLES)[]) {
      expect(KIND_ROLES[kind].required.length, kind).toBeGreaterThan(0);
    }
  });

  test("no role is both required and optional on the same kind", () => {
    for (const [kind, roles] of Object.entries(KIND_ROLES)) {
      const overlap = roles.optional.filter((r) => roles.required.includes(r));
      expect(overlap, `${kind} lists these twice`).toEqual([]);
    }
  });

  test("a kind's roles are unique — a duplicate would bind the same point twice", () => {
    for (const [kind, roles] of Object.entries(KIND_ROLES)) {
      const all = [...roles.required, ...roles.optional];
      expect(new Set(all).size, kind).toBe(all.length);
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
