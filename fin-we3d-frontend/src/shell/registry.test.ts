// Route resolution, including the redirects left behind by the module merge.
import { describe, expect, test } from "bun:test";

import { hashFor, idFromHash, MODULE_IDS } from "./registry";
import { MODULES } from "./modules";

describe("idFromHash", () => {
  test("resolves every registered module", () => {
    for (const id of MODULE_IDS) {
      expect(idFromHash(hashFor(id), "dashboard"), id).toBe(id);
    }
  });

  test("ignores anything after the module segment", () => {
    // Deep links are not implemented, but a stale one must still land on the
    // right module rather than the fallback.
    expect(idFromHash("#/alarms/alm-3", "dashboard")).toBe("alarms");
  });

  test("falls back for an unknown route", () => {
    expect(idFromHash("#/nope", "dashboard")).toBe("dashboard");
    expect(idFromHash("", "dashboard")).toBe("dashboard");
  });

  // The merge removed two routes. A bookmark to either should land on the
  // page that absorbed its content — falling back to the dashboard would
  // look like the link was simply wrong, when in fact the content moved.
  test("redirects the merged-away routes to their new homes", () => {
    expect(idFromHash("#/graphics", "dashboard")).toBe("live");
    expect(idFromHash("#/device", "dashboard")).toBe("assets");
  });

  test("the merged-away routes are no longer modules in their own right", () => {
    expect(MODULE_IDS).not.toContain("graphics" as never);
    expect(MODULE_IDS).not.toContain("device" as never);
  });
});

describe("MODULES", () => {
  test("every registered id has exactly one module, and vice versa", () => {
    // A registry entry the router cannot reach — or an id with no component —
    // is a blank screen behind a nav item that looks live.
    expect(MODULES.map((m) => m.id).sort()).toEqual([...MODULE_IDS].sort());
  });

  test("no duplicate ids", () => {
    const ids = MODULES.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("every module has a component, a label and a spine glyph", () => {
    for (const m of MODULES) {
      expect(typeof m.Component, m.id).toBe("function");
      expect(m.label.length, m.id).toBeGreaterThan(0);
      expect(m.glyph.length, m.id).toBeGreaterThan(0);
      // The spine rail is 60px; a long short-label wraps and breaks the row.
      expect(m.short.length, `${m.id} short label too long for the spine`).toBeLessThanOrEqual(6);
    }
  });

  test("exactly one module reveals the 3D scene", () => {
    // The scene layer is shown per-module. More than one spatial module is
    // fine in principle, but today only Live is — and if that changes,
    // whoever changes it should have to update this test and think about
    // whether the scene's geometry still makes sense on the new screen.
    expect(MODULES.filter((m) => m.spatial).map((m) => m.id)).toEqual(["live"]);
  });
});
