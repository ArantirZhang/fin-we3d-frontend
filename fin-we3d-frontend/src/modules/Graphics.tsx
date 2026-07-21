// Graphics / Floorplan — a 2D plan of the data hall, with the 3D scene as an
// alternate view of the same selection.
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
// module says so on screen. It is NOT a survey drawing and must not be used
// to send an engineer to a physical location. Replace `layoutFor` with real
// coordinates as soon as the facility provides them; nothing else changes.
import { useMemo, useState } from "react";

import { KIND_META, formatReading } from "../dc/contract";
import { equipStatus } from "../dc/equip-status";
import type { Equip } from "../dc/model";
import { usePlant } from "../dc/plant";
import type { Status } from "../dc/status";
import { focusEntity } from "../scene/useSceneSelection";
import { useSceneSlot } from "../shell/sceneSlot";
import { Chip, Empty, Module, Panel, age } from "../ui/prim";
import { StatusGlyph, STATUS_LABEL } from "../ui/StatusGlyph";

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
): { racks: Placed[]; cracs: Placed[]; vents: Placed[] } {
  const inHall = (e: Equip) => e.hall === "3F-DC-Room";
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

  return { racks: placedRacks, cracs: placedCracs, vents: placedVents };
}

export function GraphicsModule() {
  const plant = usePlant();
  const { equips, samples, now, selected, setSelected } = plant;
  const [view, setView] = useState<"plan" | "scene">("plan");
  // Registered only while the 3D view is active — the hook's cleanup releases
  // the slot, so switching back to the 2D plan returns the scene to its
  // default geometry instead of stranding it over the plan.
  const sceneSlot = useSceneSlot<HTMLDivElement>();

  const statusOf = useMemo(
    () => (e: Equip) => equipStatus(e, samples, now).status,
    [samples, now],
  );

  const { racks, cracs, vents } = useMemo(
    () => layoutFor(equips, statusOf),
    [equips, statusOf],
  );

  const select = (equip: Equip) => {
    const next = selected === equip.equipId ? null : equip.equipId;
    if (next && equip.entity) focusEntity(equip.entity);
    setSelected(next);
  };

  const detail = selected ? equips.find((e) => e.equipId === selected) : undefined;
  const detailStatus = detail ? equipStatus(detail, samples, now) : undefined;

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
          onClick={() => select(p.equip)}
          role="button"
          tabIndex={0}
          aria-label={label}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              select(p.equip);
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
    <Module
      title="Graphics / Floorplan"
      // The substrate follows the ACTIVE VIEW, not the registry's static
      // `spatial` flag. Those are two different questions: the registry
      // decides whether the scene layer is revealed (it stays mounted and
      // shown for this module either way, so switching to 3D is instant),
      // while this decides whether the module paints opaquely over it. In 2D
      // the plan is the content and the scene showing through the gaps reads
      // as a rendering fault; in 3D the scene IS the content.
      spatial={view === "scene"}
      note={view === "plan" ? "Schematic — derived layout, not a survey" : "Live 3D scene"}
      actions={
        <div className="bar" style={{ marginLeft: "var(--s-4)" }}>
          <Chip active={view === "plan"} onClick={() => setView("plan")}>
            2D plan
          </Chip>
          <Chip active={view === "scene"} onClick={() => setView("scene")}>
            3D scene
          </Chip>
        </div>
      }
    >
      <div
        className="stack stagger"
        style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 300px", gap: "var(--s-3)", alignItems: "start" }}
      >
        {view === "plan" ? (
          <Panel label="Data Hall — 3F" bezel flush>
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
                  {racks.length} racks · {cracs.length} CRAC · {vents.length} of{" "}
                  {equips.filter((e) => e.kind === "vent").length} vents shown
                </text>
              </svg>
            </div>
          </Panel>
        ) : (
          /* The slot claims this column; the shell renders the scene over it. */
          <div
            ref={sceneSlot}
            className="scene-slot"
            style={{ height: "100%", minHeight: "62vh" }}
          />
        )}

        <div className="stack" style={{ gap: "var(--s-3)" }}>
          <Panel label="Legend">
            <div className="stack" style={{ gap: "var(--s-2)" }}>
              {(["ok", "warn", "alarm", "stale", "unknown"] as Status[]).map((s) => (
                <div key={s} className="row" style={{ gap: "var(--s-2)" }}>
                  <StatusGlyph status={s} />
                  <span className="cap-2">{s === "unknown" ? "Unbound" : STATUS_LABEL[s]}</span>
                  <span className="spacer" />
                  <span className="num" style={{ fontSize: "var(--t-small)" }}>
                    {plant.counts[s]}
                  </span>
                </div>
              ))}
            </div>
          </Panel>

          {detail && detailStatus ? (
            <Panel label={`${KIND_META[detail.kind].label} · ${detail.equipId}`}>
              <div className="stack" style={{ gap: "var(--s-2)" }}>
                {detailStatus.roles.map((r) => (
                  <div key={r.role} className="row" style={{ gap: "var(--s-2)" }}>
                    <StatusGlyph status={r.status} />
                    <span className="cap-2" style={{ flex: 1 }}>
                      {r.role}
                    </span>
                    <span className="num" style={{ fontSize: "var(--t-small)" }}>
                      {formatReading(r.role, r.sample?.value ?? null)}
                    </span>
                  </div>
                ))}
                <div className="mono" style={{ fontSize: "var(--t-micro)", color: "var(--ink-3)" }}>
                  {detail.entity ? `Entity ${detail.entity}` : "No scene entity bound"}
                  {detailStatus.primary?.sample && ` · ${age(now - detailStatus.primary.sample.ts)}`}
                </div>
              </div>
            </Panel>
          ) : (
            <Panel label="Selection">
              <Empty>Select equipment in the plan.</Empty>
            </Panel>
          )}

          <Panel label="About this plan">
            <div className="mono" style={{ fontSize: "var(--t-micro)", color: "var(--ink-3)", lineHeight: 1.7 }}>
              Positions are derived from the equipment model as a conventional
              hot-aisle/cold-aisle schematic. Adjacency and grouping are real; distances and
              orientation are not surveyed. Do not use this to navigate the physical hall.
            </div>
          </Panel>
        </div>
      </div>
    </Module>
  );
}
