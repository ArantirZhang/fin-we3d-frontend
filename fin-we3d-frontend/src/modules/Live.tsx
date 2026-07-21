// Live Monitoring — the operator's resting screen, rendered over the 3D
// scene rather than on the data substrate.
//
// This module is deliberately sparse. It is the only screen an operator may
// leave up for eight hours, so it shows the plant and the exceptions, and
// nothing that would reward staring at it. Dense analysis belongs in Trends
// and Assets; this is situational awareness.
import { useMemo, useState } from "react";

import { KIND_META, formatReading } from "../dc/contract";
import { equipStatus } from "../dc/equip-status";
import type { EquipKind } from "../dc/contract";
import { usePlant } from "../dc/plant";
import type { Status } from "../dc/status";
import { hallCommands, runSceneCommands } from "../scene/commands";
import { focusEntity, useSceneSelection } from "../scene/useSceneSelection";
import { useSceneSlot } from "../shell/sceneSlot";
import { Chip, Empty, Module, Panel, age } from "../ui/prim";
import { StatusGlyph, STATUS_LABEL } from "../ui/StatusGlyph";

const STATUS_ORDER: Status[] = ["alarm", "warn", "stale", "unknown", "ok"];

export function LiveModule() {
  const plant = usePlant();
  const { equips, samples, now, halls, counts, selected, setSelected } = plant;

  const [hall, setHall] = useState<string | null>(null);
  const [kind, setKind] = useState<EquipKind | null>(null);
  const [exceptionsOnly, setExceptionsOnly] = useState(true);
  const sceneSlot = useSceneSlot<HTMLDivElement>();

  // 3D → UI selection. The probe on 2026-07-20 established that this scene
  // does not emit equip_click for rack entities (the rack geometry is baked
  // into the room mesh, so there is nothing under the pointer to hit), but
  // the hook is harmless and correct the moment the scene is re-authored.
  useSceneSelection({ equips, onSelect: setSelected });

  const rows = useMemo(() => {
    return equips
      .map((e) => ({ equip: e, st: equipStatus(e, samples, now) }))
      .filter((r) => (hall ? r.equip.hall === hall : true))
      .filter((r) => (kind ? r.equip.kind === kind : true))
      .filter((r) => (exceptionsOnly ? r.st.status !== "ok" : true))
      .sort(
        (a, b) =>
          STATUS_ORDER.indexOf(a.st.status) - STATUS_ORDER.indexOf(b.st.status) ||
          a.equip.equipId.localeCompare(b.equip.equipId),
      );
  }, [equips, samples, now, hall, kind, exceptionsOnly]);

  const kinds = useMemo(() => {
    const set = new Set<EquipKind>();
    for (const e of equips) set.add(e.kind);
    return [...set];
  }, [equips]);

  const selectHall = (id: string | null) => {
    setHall(id);
    const target = id ? (halls.find((h) => h.id === id) ?? null) : null;
    // Writing FloorManager.floor explodes the storey in the scene. `null`
    // means "all floors", which the command layer maps to its own reset.
    runSceneCommands(hallCommands(target));
  };

  const selectEquip = (equipId: string) => {
    const next = selected === equipId ? null : equipId;
    if (next) {
      const entity = equips.find((e) => e.equipId === next)?.entity;
      // An empty entity is a real state in this fixture (the CRACs have no
      // scene counterpart), so guard rather than writing "" to the camera.
      if (entity) focusEntity(entity);
    }
    setSelected(next);
  };

  const detail = selected ? equips.find((e) => e.equipId === selected) : undefined;
  const detailStatus = detail ? equipStatus(detail, samples, now) : undefined;

  return (
    <Module title="Live Monitoring" spatial>
      <div
        className="stack stagger"
        style={{
          display: "grid",
          gridTemplateColumns: "auto minmax(0, 1fr) 320px",
          gap: "var(--s-3)",
          height: "100%",
          // Stretch, so the centre column can hand its leftover height to the
          // scene slot. The side panels opt out with `alignSelf: start` —
          // they should hug their content, not run the full height.
          alignItems: "stretch",
        }}
      >
        {/* ---- hall navigator, left ---- */}
        <Panel label="Storey" style={{ width: 92, alignSelf: "start" }}>
          <div className="stack" style={{ gap: "var(--s-1)" }}>
            {halls.map((h) => (
              <Chip key={h.id} active={hall === h.id} onClick={() => selectHall(h.id)}>
                {h.label}
              </Chip>
            ))}
            <Chip active={hall === null} onClick={() => selectHall(null)}>
              All
            </Chip>
          </div>
        </Panel>

        {/* ---- centre column: the scene, full height, with the plant
             roll-up laid over it as a status bar.
             `sceneSlot` is an empty box; the shell positions the 3D viewport
             over it (see shell/sceneSlot.tsx). It cannot render the iframe
             itself — moving that element in the DOM reloads the scene.
             The overlay is `pointer-events: none` so an operator can start a
             camera drag anywhere over the viewport, including on the bar. */}
        <div style={{ position: "relative", height: "100%", minHeight: 0 }}>
          <div ref={sceneSlot} className="scene-slot" style={{ height: "100%" }} />

          <div className="scene-overlay">
            <div className="scene-statusbar">
              {STATUS_ORDER.map((s) => (
                <div key={s} className="row" style={{ gap: "var(--s-2)" }}>
                  <StatusGlyph status={s} />
                  <span className="num" style={{ fontSize: "var(--t-large)" }}>
                    {counts[s]}
                  </span>
                  <span className="cap" style={{ letterSpacing: "0.16em" }}>
                    {s === "unknown" ? "Unbound" : STATUS_LABEL[s]}
                  </span>
                </div>
              ))}
            </div>

            {plant.sourceDown && (
              <div className="banner" role="alert" style={{ margin: "0 var(--s-3) var(--s-3)" }}>
                <StatusGlyph status="alarm" />
                Data source unavailable — every reading is stale.
              </div>
            )}
          </div>
        </div>

        {/* ---- right column: exception list, then selection detail ----
             Both live in ONE grid item on purpose. As separate items the
             detail panel opened a second grid row, and the scene slot — which
             only spans row one — stopped short of the module's full height,
             leaving dead space under the 3D view. One column, one row. */}
        <div className="stack" style={{ gap: "var(--s-3)", minHeight: 0 }}>
        <Panel
          label={exceptionsOnly ? "Exceptions" : "All equipment"}
          actions={
            <Chip active={exceptionsOnly} onClick={() => setExceptionsOnly((v) => !v)}>
              {exceptionsOnly ? "Exceptions" : "All"}
            </Chip>
          }
          flush
          style={{ flex: "none" }}
        >
          <div className="bar" style={{ padding: "var(--s-2) var(--s-3)", borderBottom: "1px solid var(--line-1)" }}>
            <Chip active={kind === null} onClick={() => setKind(null)}>
              All
            </Chip>
            {kinds.map((k) => (
              <Chip key={k} active={kind === k} onClick={() => setKind(kind === k ? null : k)}>
                {KIND_META[k].glyph} {KIND_META[k].label}
              </Chip>
            ))}
          </div>

          {rows.length === 0 ? (
            <Empty>
              {exceptionsOnly
                ? "Nothing outside its envelope. The plant is nominal."
                : "No equipment matches this filter."}
            </Empty>
          ) : (
            <div className="tbl-wrap" style={{ border: 0, maxHeight: "52vh" }}>
              <table className="tbl">
                <tbody>
                  {rows.map(({ equip, st }) => (
                    <tr
                      key={equip.equipId}
                      className={
                        selected === equip.equipId ? "is-clickable is-selected" : "is-clickable"
                      }
                    >
                      <td style={{ width: 20 }}>
                        <StatusGlyph status={st.status} />
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => selectEquip(equip.equipId)}
                          style={{
                            border: 0,
                            background: "none",
                            color: "inherit",
                            font: "inherit",
                            cursor: "pointer",
                            padding: 0,
                            textAlign: "left",
                          }}
                        >
                          {equip.equipId}
                        </button>
                      </td>
                      <td className="is-num">
                        {st.primary
                          ? formatReading(st.primary.role, st.primary.sample?.value ?? null)
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {/* ---- selection detail, under the list in the same column ---- */}
        {detail && detailStatus && (
          <Panel
            label={`${KIND_META[detail.kind].label} · ${detail.equipId}`}
            style={{ flex: "none" }}
            actions={
              <Chip onClick={() => (window.location.hash = "#/device")}>Full detail</Chip>
            }
          >
            <div className="stack" style={{ gap: "var(--s-2)" }}>
              {detailStatus.roles.length === 0 ? (
                <Empty>No points bound to this equipment.</Empty>
              ) : (
                detailStatus.roles.map((r) => (
                  <div key={r.role} className="row" style={{ gap: "var(--s-2)" }}>
                    <StatusGlyph status={r.status} />
                    <span className="cap-2" style={{ flex: 1 }}>
                      {r.role}
                    </span>
                    <span className="num" style={{ fontSize: "var(--t-small)" }}>
                      {formatReading(r.role, r.sample?.value ?? null)}
                    </span>
                    <span className="mono" style={{ fontSize: "var(--t-micro)", color: "var(--ink-3)" }}>
                      {r.sample ? age(now - r.sample.ts) : "never"}
                    </span>
                  </div>
                ))
              )}
              {!detail.entity && (
                <div className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                  No scene entity bound — this unit cannot be located in the 3D view.
                </div>
              )}
            </div>
          </Panel>
        )}
        </div>
      </div>
    </Module>
  );
}
