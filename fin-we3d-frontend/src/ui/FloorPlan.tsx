// The 2D data-hall schematic, as a component rather than a screen.
//
// This was the body of the old Graphics / Floorplan module. Live Monitoring
// now offers it as an alternate view of the same selection, so it takes its
// equipment, its status lookup and its selection as props: no plant
// subscription, no view state, no <Module> wrapper. Whoever renders it owns
// the chrome and decides what "selected" means.
//
// ⚠️ COORDINATE PROVENANCE. The positions below are DERIVED, not surveyed.
// The scene's rack entities are transform-only markers whose world
// coordinates this app cannot read, and no floor plan of the facility exists
// in this repo. So `layoutFor` computes a conventional hot-aisle/cold-aisle
// arrangement from the equipment list: two rack rows facing a shared hot
// aisle, CRACs on the end walls, vents on the perimeter grid.
//
// This is honest as a schematic — the topology (which racks are adjacent,
// which CRAC serves which row) is real inference from the model, and the
// caller states so on screen. It is NOT a survey drawing and must not be used
// to send an engineer to a physical location. Replace `layoutFor` with real
// coordinates as soon as the facility provides them; nothing else changes.
import { useMemo } from "react";

import type { Equip } from "../dc/model";
import type { Status } from "../dc/status";
import { STATUS_LABEL } from "./StatusGlyph";

//! The hall this schematic depicts. The arrangement below — two rack rows, a
//! shared hot aisle, CRACs on the end walls — is the data hall's convention
//! and describes no other storey, so the filter lives here rather than being
//! a prop a caller could point at the power floor and get a fiction.
export const PLAN_HALL_ID = "3F-DC-Room";

const STATUS_FILL: Record<Status, string> = {
  ok: "var(--st-ok)",
  warn: "var(--st-warn)",
  alarm: "var(--st-alarm)",
  stale: "var(--st-stale)",
  unknown: "transparent",
};

type Placed = { equip: Equip; x: number; y: number; w: number; h: number; status: Status };

const PLAN_W = 900;
const PLAN_H = 520;

//! Derive a hot-aisle/cold-aisle schematic from the equipment list. Pure and
//! deterministic: the same model always produces the same plan, so an
//! operator's spatial memory of this screen stays valid between sessions.
function layoutFor(
  equips: Equip[],
  statusOf: (e: Equip) => Status,
): { racks: Placed[]; cracs: Placed[]; vents: Placed[]; ventTotal: number } {
  const inHall = (e: Equip) => e.hall === PLAN_HALL_ID;
  const racks = equips.filter((e) => e.kind === "rack" && inHall(e));
  const cracs = equips.filter((e) => e.kind === "crac" && inHall(e));
  const vents = equips.filter((e) => e.kind === "vent" && inHall(e));

  const rackW = 46;
  const rackH = 92;
  const gap = 10;
  const perRow = Math.ceil(racks.length / 2);
  const rowWidth = perRow * (rackW + gap) - gap;
  const startX = (PLAN_W - rowWidth) / 2;

  const placedRacks: Placed[] = racks.map((equip, i) => {
    const row = i < perRow ? 0 : 1;
    const col = i % perRow;
    return {
      equip,
      x: startX + col * (rackW + gap),
      // Two rows facing a 70px hot aisle down the middle.
      y: row === 0 ? PLAN_H / 2 - rackH - 35 : PLAN_H / 2 + 35,
      w: rackW,
      h: rackH,
      status: statusOf(equip),
    };
  });

  const placedCracs: Placed[] = cracs.map((equip, i) => ({
    equip,
    x: i % 2 === 0 ? 30 : PLAN_W - 30 - 54,
    y: i < 2 ? PLAN_H / 2 - 130 : PLAN_H / 2 + 40,
    w: 54,
    h: 90,
    status: statusOf(equip),
  }));

  // Vents ring the perimeter. Capped at 16 so the plan stays readable — the
  // full 30 would turn the floor into a dotted border and hide the racks,
  // which are what the screen is for.
  const shown = vents.slice(0, 16);
  const placedVents: Placed[] = shown.map((equip, i) => {
    const half = Math.ceil(shown.length / 2);
    const top = i < half;
    const idx = top ? i : i - half;
    const span = PLAN_W - 200;
    return {
      equip,
      x: 100 + (idx / Math.max(1, half - 1)) * span - 7,
      y: top ? 24 : PLAN_H - 38,
      w: 14,
      h: 14,
      status: statusOf(equip),
    };
  });

  return {
    racks: placedRacks,
    cracs: placedCracs,
    vents: placedVents,
    ventTotal: vents.length,
  };
}

export type FloorPlanProps = {
  equips: Equip[];
  //! Status for one unit. Passed rather than computed so the plan and the
  //! caller's own lists can never disagree about what a rack is doing.
  statusOf: (equip: Equip) => Status;
  selected: string | null;
  onSelect: (equipId: string) => void;
};

//! The plan itself. Status reaches the reader as fill AND as the accessible
//! name on every cell; the colour key is the caller's status roll-up, whose
//! glyphs carry the same hues. Unbound units are drawn as a dashed outline
//! with no fill, so "we have no reading" never looks like a reading.
export function FloorPlan({ equips, statusOf, selected, onSelect }: FloorPlanProps) {
  const { racks, cracs, vents, ventTotal } = useMemo(
    () => layoutFor(equips, statusOf),
    [equips, statusOf],
  );

  const cell = (p: Placed, rx = 0) => {
    const isSel = selected === p.equip.equipId;
    const label = `${p.equip.equipId}, ${STATUS_LABEL[p.status]}`;
    return (
      <g key={p.equip.equipId}>
        <rect
          x={p.x}
          y={p.y}
          width={p.w}
          height={p.h}
          rx={rx}
          fill={p.status === "unknown" ? "transparent" : STATUS_FILL[p.status]}
          fillOpacity={p.status === "ok" ? 0.32 : 0.55}
          stroke={p.status === "unknown" ? "var(--st-unknown-line)" : STATUS_FILL[p.status]}
          strokeWidth={isSel ? 2 : 1}
          strokeDasharray={p.status === "unknown" ? "3 3" : undefined}
          style={{ cursor: "pointer" }}
          onClick={() => onSelect(p.equip.equipId)}
          role="button"
          tabIndex={0}
          aria-label={label}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onSelect(p.equip.equipId);
            }
          }}
        />
        {isSel && (
          <rect
            x={p.x - 3}
            y={p.y - 3}
            width={p.w + 6}
            height={p.h + 6}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={1}
          />
        )}
      </g>
    );
  };

  return (
    <div style={{ background: "var(--bg-data)", padding: "var(--s-3)" }}>
      <svg
        viewBox={`0 0 ${PLAN_W} ${PLAN_H}`}
        width="100%"
        style={{ display: "block", maxHeight: "62vh" }}
        role="img"
        aria-label="Data hall floor plan"
      >
        {/* hall envelope */}
        <rect
          x={12}
          y={12}
          width={PLAN_W - 24}
          height={PLAN_H - 24}
          fill="none"
          stroke="var(--line-2)"
          strokeWidth={1}
        />
        {/* hot aisle */}
        <rect
          x={60}
          y={PLAN_H / 2 - 34}
          width={PLAN_W - 120}
          height={68}
          fill="var(--st-warn)"
          fillOpacity={0.05}
          stroke="var(--line-1)"
          strokeDasharray="4 4"
        />
        <text
          x={PLAN_W / 2}
          y={PLAN_H / 2 + 4}
          textAnchor="middle"
          className="chart-label"
          style={{ letterSpacing: "0.3em" }}
        >
          HOT AISLE
        </text>

        {cracs.map((p) => cell(p))}
        {racks.map((p) => cell(p))}
        {vents.map((p) => cell(p, 7))}

        <text x={24} y={PLAN_H - 16} className="chart-label">
          {racks.length} racks · {cracs.length} CRAC · {vents.length} of {ventTotal} vents shown
        </text>
      </svg>
    </div>
  );
}
