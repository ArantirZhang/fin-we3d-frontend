// Live Monitoring — the operator's resting screen, and the only place the
// data hall is drawn.
//
// This module is deliberately sparse. It is the only screen an operator may
// leave up for eight hours, so it shows the plant and the exceptions, and
// nothing that would reward staring at it. Dense analysis belongs in Trends
// and Assets; this is situational awareness.
//
// It offers the hall two ways. 3D SCENE is the live render, chrome laid over
// it. 2D PLAN is the derived hot-aisle schematic (formerly the Graphics /
// Floorplan module, folded in here so there is one answer to "show me the
// hall"). Both drive the same selection, the same exception list, and the
// same status roll-up — the toggle changes the drawing, not the screen.
import { useEffect, useMemo, useState } from "react";

import { KIND_META, formatReading } from "../dc/contract";
import { equipStatus } from "../dc/equip-status";
import type { EquipKind } from "../dc/contract";
import type { Equip } from "../dc/model";
import { usePlant } from "../dc/plant";
import type { Status } from "../dc/status";
import { hallCommands, runSceneCommands } from "../scene/commands";
import { TagOverlay } from "../scene/TagOverlay";
import { bimElementIdOfNode, type WestackPoint } from "../dc/westack-dc";
import { useWestackDcEquips, useWestackEquipPoints } from "../dc/useWestackDc";
import { AirflowPanel } from "./AirflowPanel";
import { PointWriteModal } from "./PointWriteModal";
import { TAG_SEEDS, tagCategory, tagEquipIds, type TagCategory } from "../scene/tagSeeds";
import { focusEntity, useSceneSelection } from "../scene/useSceneSelection";
import { useSceneSlot } from "../shell/sceneSlot";
import { FloorPlan, PLAN_HALL_ID } from "../ui/FloorPlan";
import { Chip, Empty, Module, Panel, age } from "../ui/prim";
import { StatusGlyph, STATUS_LABEL } from "../ui/StatusGlyph";
import { useSceneBindings } from "../we3d/useSceneBindings";
import { BindingModal } from "../we3d/BindingModal";

const STATUS_ORDER: Status[] = ["alarm", "warn", "stale", "unknown", "ok"];

function formatPointValue(value: number | string | null, unit: string | null): string {
  if (value === null) return "—";
  if (typeof value === "number") return `${Math.round(value * 10) / 10}${unit ? ` ${unit}` : ""}`;
  return value;
}

// The roll-up is absolutely positioned over the top of the centre column. Over
// the 3D scene that is the whole point — the render keeps its full height. In
// 2D it would sit on the plan's own panel header, so the plan starts below it.
const STATUSBAR_CLEARANCE = 52;

export function LiveModule() {
  const plant = usePlant();
  const { equips, samples, now, halls, counts, selected, setSelected } = plant;

  const [hall, setHall] = useState<string | null>(null);
  const [kind, setKind] = useState<EquipKind | null>(null);
  const [exceptionsOnly, setExceptionsOnly] = useState(true);
  const [view, setView] = useState<"plan" | "scene">("scene");
  // Registered only while the 3D view is active. `useSceneSlot` returns a
  // CALLBACK ref for exactly this reason: rendering the slot element only in
  // the 3D branch is what makes attachment and detachment observable, so
  // switching to 2D runs the hook's cleanup, publishes a null rect, and hands
  // the scene back to its default geometry instead of stranding it over the
  // plan. Do not hoist this div out of the conditional.
  const sceneSlot = useSceneSlot<HTMLDivElement>();
  const { bindings, saveAll, loadError, lastWrites } = useSceneBindings();
  const [bindingsOpen, setBindingsOpen] = useState(false);

  // BIM tag pins live on the 3F data hall's BIM model, so they only make
  // sense while that storey is the one on screen — every other storey (and
  // the whole-building view) hides them. Categories toggle independently.
  const [tagCats, setTagCats] = useState<Set<TagCategory>>(
    () => new Set<TagCategory>(["rack", "return", "supply"]),
  );
  const toggleTagCat = (c: TagCategory) =>
    setTagCats((prev) => {
      const next = new Set(prev);
      if (next.has(c)) next.delete(c);
      else next.add(c);
      return next;
    });
  const tagsOn3F = hall === PLAN_HALL_ID;
  const tagFilter = useMemo(
    () => (node: string) => {
      const cat = tagCategory(node);
      return cat === null || tagCats.has(cat);
    },
    [tagCats],
  );
  //! node → equipId, from the seed table (the engine never carries equipId).
  const tagEquips = useMemo(() => tagEquipIds(), []);
  //! The pin carrying the selected marker. Tag-first: every pin is
  //! selectable; a pin with an equip binding also drives the equip
  //! selection, an unbound one gets the minimal tag panel instead.
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const selectTag = (node: string) => {
    // Select-only on purpose: no focusEntity — the pin was clicked in the
    // viewport, the camera is already looking at it. The tag panel resolves
    // against westack's datacenter equips (below), so the local equip
    // selection is cleared rather than second-guessed.
    setSelectedTag(selectedTag === node ? null : node);
    setSelected(null);
  };

  // Westack's FIN-imported datacenter: every tag's BIM node ends in the
  // Revit element id that keys `bimElementId` on a westack equip, so all 68
  // pins resolve — 32 racks + 36 vents.
  const westackDc = useWestackDcEquips();
  const selectedWestackEquip = selectedTag
    ? (westackDc.byElementId.get(bimElementIdOfNode(selectedTag) ?? -1) ?? null)
    : null;
  const westackPoints = useWestackEquipPoints(selectedWestackEquip?.id ?? null);

  //! Point being edited in the write modal.
  const [writeTarget, setWriteTarget] = useState<WestackPoint | null>(null);
  //! Written values held over the stale poll, per point: shown instead of
  //! the polled reading while that reading still equals what it was when the
  //! write happened; pruned as soon as the poll moves.
  const [heldWrites, setHeldWrites] = useState<
    Map<string, { written: number; baseline: number | string | null }>
  >(() => new Map());
  useEffect(() => {
    const points = westackPoints.points;
    if (!points) return;
    setHeldWrites((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Map(prev);
      for (const p of points) {
        const h = next.get(p.id);
        if (h && p.value !== h.baseline) {
          next.delete(p.id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [westackPoints.points]);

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

  // One status lookup, shared by the list and the plan, so the two can never
  // disagree about what a rack is doing.
  const statusOf = useMemo(
    () => (e: Equip) => equipStatus(e, samples, now).status,
    [samples, now],
  );

  const selectHall = (id: string | null) => {
    setHall(id);
    const target = id ? (halls.find((h) => h.id === id) ?? null) : null;
    // Writing FloorManager.floor explodes the storey in the scene. `null`
    // means "all floors", which the command layer maps to its own reset.
    // Driven even from the 2D view so the scene is already framed on the
    // right storey the moment the operator toggles back.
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
    // Keep the pin marker coherent with list-driven selection: light the
    // bound tag when there is one, clear it otherwise.
    let node: string | null = null;
    if (next) {
      for (const [n, id] of tagEquips) {
        if (id === next) {
          node = n;
          break;
        }
      }
    }
    setSelectedTag(node);
  };

  const detail = selected ? equips.find((e) => e.equipId === selected) : undefined;
  const detailStatus = detail ? equipStatus(detail, samples, now) : undefined;

  //! Seed record behind the selected pin — the label the pin shows.
  const selectedTagSeed = useMemo(() => {
    if (!selectedTag) return null;
    for (const seeds of Object.values(TAG_SEEDS)) {
      const s = seeds.find((x) => x.node === selectedTag);
      if (s) return s;
    }
    return null;
  }, [selectedTag]);

  const planHall = halls.find((h) => h.id === PLAN_HALL_ID);
  const planLabel = planHall?.label ?? "Data hall";

  return (
    <Module
      title="Live Monitoring"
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
          <Chip active={bindingsOpen} onClick={() => setBindingsOpen(true)}>
            {loadError ? "⚠ Bindings" : "⚙ Bindings"}
          </Chip>
        </div>
      }
    >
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
        <div className="stack" style={{ gap: "var(--s-3)", alignSelf: "start" }}>
          <Panel label="Storey" style={{ width: 92 }}>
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

          {/* CFD display controls — 3D view only; the volume lives in the
              scene regardless of storey, so no 3F gate. */}
          {view === "scene" && <AirflowPanel />}

          {/* Tag category toggles — only offered where the pins can exist:
              the 3D view with the 3F data hall storey active. */}
          {view === "scene" && tagsOn3F && (
            <Panel label="Tags" style={{ width: 92 }}>
              <div className="stack" style={{ gap: "var(--s-1)" }}>
                <Chip active={tagCats.has("rack")} onClick={() => toggleTagCat("rack")}>
                  Racks
                </Chip>
                <Chip active={tagCats.has("return")} onClick={() => toggleTagCat("return")}>
                  Return
                </Chip>
                <Chip active={tagCats.has("supply")} onClick={() => toggleTagCat("supply")}>
                  Supply
                </Chip>
              </div>
            </Panel>
          )}
        </div>

        {/* ---- centre column: the hall, full height, with the plant roll-up
             laid over it as a status bar in BOTH views.
             In 3D, `sceneSlot` is an empty box and the shell positions the 3D
             viewport over it (see shell/sceneSlot.tsx). It cannot render the
             iframe itself — moving that element in the DOM reloads the scene.
             The overlay is `pointer-events: none` so an operator can start a
             camera drag anywhere over the viewport, including on the bar. */}
        <div style={{ position: "relative", height: "100%", minHeight: 0 }}>
          {view === "scene" ? (
            <>
              <div ref={sceneSlot} className="scene-slot" style={{ height: "100%" }} />
              {/* BIM tag pins, projected over the viewport each frame. Sits
                  under the status roll-up; the overlay root never eats input
                  (pointer-events: none), only equip-bound pins opt back in.
                  Kept MOUNTED while hidden — engine pushes only fire on
                  camera/tag changes, so an unmount would blank the pins until
                  the next camera move after re-showing. */}
              <TagOverlay
                hidden={!tagsOn3F}
                filterNode={tagFilter}
                onTagClick={selectTag}
                selectedNode={selectedTag}
              />
            </>
          ) : (
            <div style={{ paddingTop: STATUSBAR_CLEARANCE }}>
              <Panel
                label={planLabel}
                bezel
                flush
                actions={
                  // The storey nav filters the exception list across every
                  // floor, but the schematic only describes the data hall.
                  // Say so rather than letting the two quietly disagree.
                  hall !== null && hall !== PLAN_HALL_ID ? (
                    <span className="cap-2">Plan covers {planLabel} only</span>
                  ) : undefined
                }
              >
                <FloorPlan
                  equips={equips}
                  statusOf={statusOf}
                  selected={selected}
                  onSelect={selectEquip}
                />
              </Panel>
            </div>
          )}

          {/* The roll-up doubles as the plan's colour key: the same glyphs, in
              the same hues the plan fills its cells with. One legend, not two. */}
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
              <Chip onClick={() => (window.location.hash = "#/assets")}>Full detail</Chip>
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
              <div className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                {detail.entity
                  ? `Entity ${detail.entity}`
                  : "No scene entity bound — this unit cannot be located in the 3D view."}
              </div>
            </div>
          </Panel>
        )}

        {/* ---- selected tag: westack-backed equip detail. The list-driven
             equip panel above renders instead when a list row is selected. ---- */}
        {selectedTag && !detail && (
          <Panel
            label={
              selectedWestackEquip
                ? `${selectedWestackEquip.dcKind} · ${selectedWestackEquip.dis}`
                : `Tag · ${selectedTagSeed?.text ?? selectedTag}`
            }
            style={{ flex: "none" }}
          >
            <div className="stack" style={{ gap: "var(--s-2)" }}>
              {selectedWestackEquip ? (
                westackPoints.points === null ? (
                  <Empty>{westackPoints.error ? "westack unreachable." : "Reading points…"}</Empty>
                ) : westackPoints.points.length === 0 ? (
                  <Empty>No points under this equipment.</Empty>
                ) : (
                  westackPoints.points.map((p) => {
                    const held = heldWrites.get(p.id);
                    const shown = held && p.value === held.baseline ? held.written : p.value;
                    const writable =
                      p.writable && (p.value === null || typeof p.value === "number");
                    return (
                      <div key={p.id} className="row" style={{ gap: "var(--s-2)" }}>
                        <span className="cap-2" style={{ flex: 1 }}>
                          {p.dis}
                        </span>
                        {writable ? (
                          <button
                            type="button"
                            className="num"
                            title="Writable — click to set (relayed to FIN)"
                            onClick={() => setWriteTarget(p)}
                            style={{
                              border: 0,
                              background: "none",
                              color: "inherit",
                              font: "inherit",
                              fontSize: "var(--t-small)",
                              padding: 0,
                              cursor: "pointer",
                              borderBottom: "1px dotted var(--ink-3)",
                            }}
                          >
                            {formatPointValue(shown, p.unit)}
                          </button>
                        ) : (
                          <span className="num" style={{ fontSize: "var(--t-small)" }}>
                            {formatPointValue(shown, p.unit)}
                          </span>
                        )}
                      </div>
                    );
                  })
                )
              ) : (
                <Empty>
                  {westackDc.error
                    ? "westack unreachable — no equipment data for this tag."
                    : "No westack equipment matches this tag."}
                </Empty>
              )}
              {selectedWestackEquip && westackPoints.error && westackPoints.points !== null && (
                <div className="banner" role="alert">
                  Last poll failed — values may be stale.
                </div>
              )}
              <div className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                {tagCategory(selectedTag) ?? "tag"} · BIM node {selectedTag}
              </div>
            </div>
          </Panel>
        )}

        {/* ---- provenance, 2D only. The 3D scene is the surveyed article;
             only the schematic needs this caveat, and repeating it over the
             scene would be a claim about the scene. ---- */}
        {view === "plan" && (
          <Panel label="About this plan" style={{ flex: "none" }}>
            <div className="mono" style={{ fontSize: "var(--t-micro)", color: "var(--ink-3)", lineHeight: 1.7 }}>
              Positions are derived from the equipment model as a conventional
              hot-aisle/cold-aisle schematic. Adjacency and grouping are real; distances and
              orientation are not surveyed. Do not use this to navigate the physical hall.
            </div>
          </Panel>
        )}
        </div>
      </div>

      {bindingsOpen && (
        <BindingModal
          bindings={bindings}
          lastWrites={lastWrites}
          onClose={() => setBindingsOpen(false)}
          onSave={saveAll}
        />
      )}

      {writeTarget && selectedWestackEquip && (
        <PointWriteModal
          point={writeTarget}
          equipLabel={`${selectedWestackEquip.dcKind} · ${selectedWestackEquip.dis}`}
          onClose={() => setWriteTarget(null)}
          onWritten={(pointId, value) =>
            setHeldWrites((prev) =>
              new Map(prev).set(pointId, { written: value, baseline: writeTarget.value }),
            )
          }
        />
      )}
    </Module>
  );
}
