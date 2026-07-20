// Pins the list row's two safety-relevant rules: status is never colour-only
// (every state carries a distinct accessible label alongside its glyph), and
// missing data must never look like good data — nor the reverse, a healthy
// non-numeric reading must never collapse to the same dash used for "no
// data". See src/dc/status.ts and src/ui/StatusGlyph.tsx for the rules these
// tests hold in place.
import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";

import type { Equip } from "../dc/model";
import type { Sample } from "../dc/source";
import { EquipList } from "./EquipList";

// @testing-library/react's own auto-cleanup only wires up when it finds a
// bare global `afterEach`; Bun's test runner doesn't install one (its hooks
// are only reachable via `import ... from "bun:test"`), so without this each
// test after the first would render into a `document.body` still holding
// the previous test's markup.
afterEach(() => {
  cleanup();
});

const NOW = 1_000_000;
const TH = { alarmLo: 15, warnLo: 18, warnHi: 27, alarmHi: 32 };

const equip = (equipId: string, ref: string): Equip => ({
  equipId,
  kind: "rack",
  entity: `E-${equipId}`,
  points: [{ role: "inletTemp", ref, unit: "°C" }],
  thresholds: { inletTemp: TH },
});

describe("EquipList", () => {
  test("gives each status a distinct accessible label, not just a colour", () => {
    const equips = [
      equip("rack-ok", "@ok"),
      equip("rack-warn", "@warn"),
      equip("rack-alarm", "@alarm"),
      equip("rack-stale", "@stale"),
    ];
    const samples = new Map<string, Sample>([
      ["@ok", { value: 22, ts: NOW, ok: true }],
      ["@warn", { value: 29, ts: NOW, ok: true }],
      ["@alarm", { value: 40, ts: NOW, ok: true }],
      ["@stale", { value: 22, ts: NOW - 9_000, ok: true }],
    ]);

    render(
      <EquipList equips={equips} samples={samples} now={NOW} selected={null} onSelect={() => {}} />,
    );

    expect(screen.getByLabelText("OK")).toBeDefined();
    expect(screen.getByLabelText("Warning")).toBeDefined();
    expect(screen.getByLabelText("Alarm")).toBeDefined();
    expect(screen.getByLabelText("Stale")).toBeDefined();
  });

  test("shows a dash rather than a number for unbound equipment", () => {
    const unbound: Equip[] = [
      { equipId: "rack-09", kind: "rack", entity: "Servers", points: [], thresholds: {} },
    ];
    render(
      <EquipList equips={unbound} samples={new Map()} now={NOW} selected={null} onSelect={() => {}} />,
    );
    expect(screen.getByText("—")).toBeDefined();
    expect(screen.getByLabelText("Unbound")).toBeDefined();
  });

  test("renders a healthy boolean reading as On, never as the missing-data dash", () => {
    // runState is a `bool`-typed role with no thresholds (see contract.ts):
    // a fresh, ok=true sample for it is genuinely healthy data, not absent
    // data — formatReading must word it, not blank it.
    const runStateEquip: Equip = {
      equipId: "rack-run",
      kind: "rack",
      entity: "E-run",
      points: [{ role: "runState", ref: "@run", unit: "" }],
      thresholds: {},
    };
    const samples = new Map<string, Sample>([["@run", { value: true, ts: NOW, ok: true }]]);

    render(
      <EquipList
        equips={[runStateEquip]}
        samples={samples}
        now={NOW}
        selected={null}
        onSelect={() => {}}
      />,
    );

    expect(screen.getByText("On")).toBeDefined();
    expect(screen.queryByText("—")).toBeNull();
    // A healthy bool with no thresholds reads "ok" (see the documented,
    // deliberate special case in statusForSample) — the glyph must agree
    // with the wording, not show it as unbound or alarmed.
    expect(screen.getByLabelText("OK")).toBeDefined();
  });

  test("headlines the primary role's own reading even when another bound role drags the aggregate status down", () => {
    // rack's required role is inletTemp (see KIND_ROLES), so it is the
    // primary even when a second point is also bound. That second point
    // (outletTemp) has no sample at all here, so its own status is
    // "unknown" and the equip's worst-of badge follows it down — but the
    // list's reading text is documented to gate on the *primary's* status,
    // not the aggregate: a fine, fresh primary reading must still show as
    // a number, not blank out because a sibling role is unbound.
    const mixed: Equip = {
      equipId: "rack-mixed",
      kind: "rack",
      entity: "E-mixed",
      points: [
        { role: "inletTemp", ref: "@primary", unit: "°C" },
        { role: "outletTemp", ref: "@no-sample", unit: "°C" },
      ],
      thresholds: { inletTemp: TH },
    };
    const samples = new Map<string, Sample>([["@primary", { value: 22, ts: NOW, ok: true }]]);

    render(
      <EquipList equips={[mixed]} samples={samples} now={NOW} selected={null} onSelect={() => {}} />,
    );

    // Aggregate badge reflects the worse of the two roles (unknown beats ok).
    expect(screen.getByLabelText("Unbound")).toBeDefined();
    // But the headline reading is still the primary's own healthy value.
    expect(screen.getByText("22 °C")).toBeDefined();
  });
});
