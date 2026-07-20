import { describe, expect, test } from "bun:test";

import { createLocalConfigStore } from "./config-local";
import { RACK_FIXTURE } from "./fixture-racks";
import { buildModel } from "./model";

describe("RACK_FIXTURE", () => {
  test("binds all 8 Servers entities with no diagnostics", () => {
    const { equips, diagnostics } = buildModel(RACK_FIXTURE);
    expect(equips).toHaveLength(8);
    expect(diagnostics).toEqual([]);
  });

  test("names the scene entities exactly", () => {
    expect(RACK_FIXTURE.equips.map((e) => e.entity)).toEqual([
      "Servers",
      "Servers#16F1",
      "Servers#234D",
      "Servers#2ED3",
      "Servers#4188",
      "Servers#52A9",
      "Servers#6A76",
      "Servers#C9CE",
    ]);
  });

  test("declares the 3F data hall", () => {
    expect(RACK_FIXTURE.halls.find((h) => h.id === "3F-DC-Room")?.floor).toBe(3);
  });
});

describe("createLocalConfigStore", () => {
  test("returns the fallback when storage is empty", async () => {
    const store = createLocalConfigStore(RACK_FIXTURE, "bms.test.empty");
    expect((await store.load()).equips).toHaveLength(8);
  });

  test("round-trips a saved config", async () => {
    const store = createLocalConfigStore(RACK_FIXTURE, "bms.test.roundtrip");
    const trimmed = { ...RACK_FIXTURE, equips: RACK_FIXTURE.equips.slice(0, 2) };
    await store.save(trimmed);
    expect((await store.load()).equips).toHaveLength(2);
    localStorage.removeItem("bms.test.roundtrip");
  });

  test("falls back when stored JSON is corrupt", async () => {
    localStorage.setItem("bms.test.corrupt", "{not json");
    const store = createLocalConfigStore(RACK_FIXTURE, "bms.test.corrupt");
    expect((await store.load()).equips).toHaveLength(8);
    localStorage.removeItem("bms.test.corrupt");
  });
});
