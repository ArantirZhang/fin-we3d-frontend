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

  test("falls back when version is not 1", async () => {
    localStorage.setItem(
      "bms.test.version-wrong",
      JSON.stringify({ version: 2, equips: [], halls: [] }),
    );
    const store = createLocalConfigStore(RACK_FIXTURE, "bms.test.version-wrong");
    expect((await store.load()).equips).toHaveLength(8);
    localStorage.removeItem("bms.test.version-wrong");
  });

  test("falls back when version is missing entirely", async () => {
    localStorage.setItem("bms.test.version-missing", JSON.stringify({ equips: [], halls: [] }));
    const store = createLocalConfigStore(RACK_FIXTURE, "bms.test.version-missing");
    expect((await store.load()).equips).toHaveLength(8);
    localStorage.removeItem("bms.test.version-missing");
  });

  test("falls back when equips is not an array (a number)", async () => {
    localStorage.setItem(
      "bms.test.equips-number",
      JSON.stringify({ version: 1, equips: 5, halls: [] }),
    );
    const store = createLocalConfigStore(RACK_FIXTURE, "bms.test.equips-number");
    expect((await store.load()).equips).toHaveLength(8);
    localStorage.removeItem("bms.test.equips-number");
  });

  test("falls back when equips is not an array (an object)", async () => {
    localStorage.setItem(
      "bms.test.equips-object",
      JSON.stringify({ version: 1, equips: { foo: 1 }, halls: [] }),
    );
    const store = createLocalConfigStore(RACK_FIXTURE, "bms.test.equips-object");
    expect((await store.load()).equips).toHaveLength(8);
    localStorage.removeItem("bms.test.equips-object");
  });

  test("falls back when halls is missing", async () => {
    localStorage.setItem("bms.test.halls-missing", JSON.stringify({ version: 1, equips: [] }));
    const store = createLocalConfigStore(RACK_FIXTURE, "bms.test.halls-missing");
    expect((await store.load()).equips).toHaveLength(8);
    localStorage.removeItem("bms.test.halls-missing");
  });

  test("falls back when halls is null", async () => {
    localStorage.setItem(
      "bms.test.halls-null",
      JSON.stringify({ version: 1, equips: [], halls: null }),
    );
    const store = createLocalConfigStore(RACK_FIXTURE, "bms.test.halls-null");
    expect((await store.load()).equips).toHaveLength(8);
    localStorage.removeItem("bms.test.halls-null");
  });

  test("falls back when halls is not an array", async () => {
    localStorage.setItem(
      "bms.test.halls-number",
      JSON.stringify({ version: 1, equips: [], halls: 42 }),
    );
    const store = createLocalConfigStore(RACK_FIXTURE, "bms.test.halls-number");
    expect((await store.load()).equips).toHaveLength(8);
    localStorage.removeItem("bms.test.halls-number");
  });
});
