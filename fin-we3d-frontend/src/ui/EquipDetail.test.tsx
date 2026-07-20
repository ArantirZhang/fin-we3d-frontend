// Pins the drawer's explanatory text: an alarm must name the breached limit
// in words (not just glow red), staleness must read as an age rather than
// be mistaken for a live reading, and an equip with nothing bound must say
// so plainly instead of rendering an empty/misleading role list. See
// src/dc/status.ts's explainStatus for the rules these tests hold in place.
import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";

import type { Equip } from "../dc/model";
import type { Sample } from "../dc/source";
import { EquipDetail } from "./EquipDetail";

// See the matching comment in EquipList.test.tsx: Bun's test runner has no
// bare global `afterEach`, so @testing-library/react's auto-cleanup never
// wires itself up on import. Without this, later tests would query into a
// document.body still holding the earlier drawer's markup.
afterEach(() => {
  cleanup();
});

const NOW = 1_000_000;
const equip: Equip = {
  equipId: "rack-01",
  kind: "rack",
  entity: "Servers",
  hall: "3F-DC-Room",
  points: [{ role: "inletTemp", ref: "@a", unit: "°C" }],
  thresholds: { inletTemp: { alarmLo: 15, warnLo: 18, warnHi: 27, alarmHi: 32 } },
};

describe("EquipDetail", () => {
  test("explains an alarm in words, naming the breached limit", () => {
    const samples = new Map<string, Sample>([["@a", { value: 33.4, ts: NOW, ok: true }]]);
    render(<EquipDetail equip={equip} samples={samples} now={NOW} onClose={() => {}} />);
    expect(screen.getByText("Inlet temp 33.4 °C above 32 °C alarm limit")).toBeDefined();
  });

  test("reports staleness as an age, never as a reading", () => {
    const samples = new Map<string, Sample>([["@a", { value: 22, ts: NOW - 12_000, ok: true }]]);
    render(<EquipDetail equip={equip} samples={samples} now={NOW} onClose={() => {}} />);
    expect(screen.getByText("Inlet temp last updated 12 s ago")).toBeDefined();
    // A stale reading must not be reported as a plain value ("22 °C") in the
    // explanatory sentence — the age, not the number, is what the operator
    // needs to trust or distrust the reading.
    expect(screen.queryByText("Inlet temp 22 °C")).toBeNull();
  });

  test("says a point is unbound rather than showing a value", () => {
    const bare: Equip = { ...equip, points: [] };
    render(<EquipDetail equip={bare} samples={new Map()} now={NOW} onClose={() => {}} />);
    expect(screen.getByText("No points bound to this equipment.")).toBeDefined();
  });
});
