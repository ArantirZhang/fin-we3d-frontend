// Trends — compare the history of a few points against each other and against
// their limits.
//
// The whole shape of this screen follows from one constraint: the categorical
// palette is three colours, validated all-pairs for the common colour-vision
// deficiencies against this substrate, and the status palette is off-limits
// because a trend line must never be readable as a plant state. So there is no
// fourth colour to give a fourth series. Rather than degrade — recycling hues,
// dashing lines, borrowing --st-warn — the view changes form: past three
// points, or across mixed units, the overlay becomes small multiples on a
// shared y-scale. That is a deliberate design decision and the UI says so out
// loud rather than quietly dropping the operator's fourth selection.
import { useMemo, useState } from "react";

import { KIND_META, ROLE_META } from "../dc/contract";
import type { EquipKind, PointRole } from "../dc/contract";
import { equipStatus } from "../dc/equip-status";
import { downsample, summarise } from "../dc/history";
import type { HistoryPoint } from "../dc/history";
import type { Equip } from "../dc/model";
import { usePlant } from "../dc/plant";
import { LineChart, MAX_SERIES, SERIES_VARS, SmallMultiples } from "../ui/charts";
import type { Series } from "../ui/charts";
import { Chip, Empty, Module, Panel, clockTime } from "../ui/prim";
import { StatusGlyph } from "../ui/StatusGlyph";

// The ring buffer is 900 points at 1 Hz. Offering an hour would show fifteen
// minutes of data under an hour's axis, which is a chart that lies about what
// it knows — so the longest range offered is the longest range held.
const RANGES = [
  { ms: 60_000, label: "1 min" },
  { ms: 300_000, label: "5 min" },
  { ms: 900_000, label: "15 min" },
] as const;

// Render buckets. Min/max per bucket (see downsample) so excursions survive
// the reduction; ~2 points per bucket is still far below the pixel budget.
const BUCKETS = 220;

const KINDS = Object.keys(KIND_META) as EquipKind[];

const key = (equipId: string, role: PointRole) => `${equipId}::${role}`;

type Row = {
  key: string;
  equip: Equip;
  role: PointRole;
  unit: string;
  label: string;
  raw: HistoryPoint[];
  drawn: HistoryPoint[];
  stats: ReturnType<typeof summarise>;
};

// Precision is per role; a group spanning roles takes the finest of them so no
// member is rendered coarser than its contract declares.
function precisionOf(roles: PointRole[]): number {
  return Math.max(1, ...roles.map((r) => ROLE_META[r].precision ?? 1));
}

function uniqueRoles(rows: Row[]): PointRole[] {
  return [...new Set(rows.map((r) => r.role))];
}

// Bands and dashed limit lines only when every series in the frame shares one
// role. Drawing rack-01's inlet envelope behind a chiller's valve position
// would be a limit line that belongs to none of the data under it.
function thresholdsFor(rows: Row[]) {
  const roles = uniqueRoles(rows);
  return roles.length === 1 ? ROLE_META[roles[0]!].thresholds : undefined;
}

export function TrendsModule() {
  const plant = usePlant();
  const { equips, samples, history, now } = plant;

  const [rangeMs, setRangeMs] = useState<number>(RANGES[1].ms);
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<EquipKind | null>(null);

  // Arrive with something on screen. An empty trend view teaches the operator
  // nothing about what the screen is for; three rack inlets is the comparison
  // this plant is most often opened to make.
  const [selected, setSelected] = useState<string[]>(() =>
    equips
      .filter((e) => e.kind === "rack" && e.points.some((p) => p.role === "inletTemp"))
      .slice(0, 3)
      .map((e) => key(e.equipId, "inletTemp")),
  );

  const toggle = (k: string) =>
    setSelected((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));

  // ---- the catalogue of trendable points --------------------------------
  // Only numeric roles. History rejects non-numeric samples by construction
  // (a run state is not a line), so offering runState here would offer a point
  // that can never draw.
  const catalogue = useMemo(() => {
    const q = query.trim().toLowerCase();
    return KINDS.map((kind) => ({
      kind,
      equips: equips
        .filter((e) => e.kind === kind)
        .filter((e) => q === "" || e.equipId.toLowerCase().includes(q))
        .map((e) => ({
          equip: e,
          roles: e.points.filter((p) => ROLE_META[p.role].type === "number"),
        }))
        .filter((e) => e.roles.length > 0),
    })).filter((g) => g.equips.length > 0 && (kindFilter === null || g.kind === kindFilter));
  }, [equips, query, kindFilter]);

  const totalPoints = useMemo(
    () =>
      equips.reduce(
        (n, e) => n + e.points.filter((p) => ROLE_META[p.role].type === "number").length,
        0,
      ),
    [equips],
  );

  // ---- resolve the selection to series ----------------------------------
  const rows = useMemo<Row[]>(() => {
    const index = new Map<string, { equip: Equip; role: PointRole; ref: string }>();
    for (const e of equips) {
      for (const p of e.points) index.set(key(e.equipId, p.role), { equip: e, role: p.role, ref: p.ref });
    }
    const out: Row[] = [];
    for (const k of selected) {
      const hit = index.get(k);
      if (!hit) continue; // config changed under a stale selection — drop it
      const raw = history.series(hit.ref, rangeMs, now);
      out.push({
        key: k,
        equip: hit.equip,
        role: hit.role,
        unit: ROLE_META[hit.role].unit,
        label: `${hit.equip.equipId} · ${ROLE_META[hit.role].label}`,
        raw,
        drawn: downsample(raw, BUCKETS),
        stats: summarise(raw),
      });
    }
    return out;
  }, [equips, selected, history, rangeMs, now]);

  // A single point is not a trend. Drawing one sample as a line would render a
  // flat segment across the whole window and assert fifteen minutes of
  // steadiness we have not observed.
  const ready = rows.filter((r) => r.raw.length >= 2);
  const collecting = rows.filter((r) => r.raw.length < 2);

  const units = [...new Set(rows.map((r) => r.unit))];
  const roles = uniqueRoles(rows);

  // The form decision, and the two independent reasons for it.
  const tooMany = rows.length > MAX_SERIES;
  const mixedUnits = units.length > 1;
  const overlay = !tooMany && !mixedUnits;

  const reason = tooMany
    ? `${rows.length} points selected — past ${MAX_SERIES} there is no fourth validated colour, so this is small multiples on one shared y-scale instead of a fourth series.`
    : mixedUnits
      ? `Selection mixes ${units.filter(Boolean).join(" and ")} — a dual-scale axis would misread both, so each unit gets its own panel set and its own shared scale.`
      : `${rows.length} of ${MAX_SERIES} series overlaid${roles.length === 1 ? ` — warn and alarm limits for ${ROLE_META[roles[0]!].label.toLowerCase()} drawn behind the data.` : "."}`;

  // Group by unit so a shared y-domain is only ever shared between comparable
  // quantities. One unit is the common case and collapses to a single grid.
  const unitGroups = useMemo(() => {
    const g = new Map<string, Row[]>();
    for (const r of ready) {
      const list = g.get(r.unit);
      if (list) list.push(r);
      else g.set(r.unit, [r]);
    }
    return [...g.entries()].map(([unit, list]) => ({ unit, rows: list }));
  }, [ready]);

  const overlaySeries: Series[] = ready.map((r, i) => ({
    id: r.key,
    label: roles.length === 1 ? r.equip.equipId : r.label,
    points: r.drawn,
    color: SERIES_VARS[i],
  }));

  const rangeLabel = RANGES.find((r) => r.ms === rangeMs)?.label ?? "";

  return (
    <Module title="Trends" note={<span className="num">{clockTime(now)}</span>}>
      <div className="stack stagger" style={{ gap: "var(--s-4)" }}>
        {/* ---- range + selection controls ---- */}
        <div className="bar">
          <span className="cap">Window</span>
          {RANGES.map((r) => (
            <Chip key={r.ms} active={rangeMs === r.ms} onClick={() => setRangeMs(r.ms)}>
              {r.label}
            </Chip>
          ))}
          <span className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
            Buffer holds <span className="num">15</span> min at <span className="num">1</span> Hz
          </span>
          <span className="spacer" />
          <span className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
            <span className="num">{rows.length}</span> of <span className="num">{totalPoints}</span> points selected
          </span>
          <button
            type="button"
            className="btn"
            onClick={() => setSelected([])}
            disabled={rows.length === 0}
          >
            Clear
          </button>
        </div>

        {plant.sourceDown && (
          <div className="banner" role="alert">
            <StatusGlyph status="alarm" />
            Data source unavailable — every trend below stops at its last good reading and is not advancing.
          </div>
        )}

        {/* ---- picker | chart ---- */}
        <div style={{ display: "grid", gridTemplateColumns: "minmax(240px, 320px) minmax(0, 1fr)", gap: "var(--s-3)", alignItems: "start" }}>
          <Panel label="Points" flush>
            <div style={{ padding: "var(--s-3)", borderBottom: "1px solid var(--line-1)" }}>
              <label className="sr" htmlFor="trend-search">
                Search equipment by id
              </label>
              <input
                id="trend-search"
                className="input"
                type="search"
                placeholder="Search equip id…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                style={{ width: "100%" }}
              />
              <div className="bar" style={{ marginTop: "var(--s-2)" }}>
                <Chip active={kindFilter === null} onClick={() => setKindFilter(null)}>
                  All
                </Chip>
                {KINDS.map((k) => (
                  <Chip
                    key={k}
                    active={kindFilter === k}
                    onClick={() => setKindFilter(kindFilter === k ? null : k)}
                  >
                    {KIND_META[k].label}
                  </Chip>
                ))}
              </div>
            </div>

            <div className="stack" style={{ maxHeight: 520, overflowY: "auto", padding: "var(--s-3)", gap: "var(--s-4)" }}>
              {catalogue.length === 0 ? (
                <Empty>
                  No trendable points match “{query}”. Only numeric points appear here — a run
                  state has no line to draw.
                </Empty>
              ) : (
                catalogue.map((group) => (
                  <div className="stack" key={group.kind} style={{ gap: "var(--s-2)" }}>
                    <span className="cap">
                      {KIND_META[group.kind].glyph} {KIND_META[group.kind].plural}
                    </span>
                    {group.equips.map(({ equip, roles: pts }) => (
                      <div className="stack" key={equip.equipId} style={{ gap: "var(--s-1)" }}>
                        <span className="row" style={{ gap: "var(--s-2)" }}>
                          <StatusGlyph status={equipStatus(equip, samples, now).status} />
                          <span className="mono" style={{ fontSize: "var(--t-small)", color: "var(--ink-1)" }}>
                            {equip.equipId}
                          </span>
                        </span>
                        <div className="bar" style={{ gap: "var(--s-1)" }}>
                          {pts.map((p) => {
                            const k = key(equip.equipId, p.role);
                            return (
                              <Chip key={k} active={selected.includes(k)} onClick={() => toggle(k)}>
                                {ROLE_META[p.role].label}
                              </Chip>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                ))
              )}
            </div>
          </Panel>

          <div className="stack">
            <Panel
              label={`${overlay ? "Overlay" : "Small multiples"} — last ${rangeLabel}`}
              bezel={overlay}
            >
              {rows.length === 0 ? (
                <Empty>
                  No points selected. Choose points on the left to compare their histories.
                </Empty>
              ) : (
                <div className="stack">
                  {/* The one line that explains the form of this view. */}
                  <span className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-2)", lineHeight: 1.6 }}>
                    {reason}
                  </span>

                  {ready.length === 0 ? (
                    <Empty>
                      Collecting — every selected point has fewer than <span className="num">2</span>{" "}
                      samples in this window. Nothing is drawn rather than a flat line that would
                      claim a steadiness we have not seen.
                    </Empty>
                  ) : overlay ? (
                    <LineChart
                      series={overlaySeries}
                      height={280}
                      unit={units[0] ?? ""}
                      precision={precisionOf(roles)}
                      thresholds={thresholdsFor(ready)}
                      ariaLabel={`Trend of ${overlaySeries.map((s) => s.label).join(", ")} over the last ${rangeLabel}`}
                    />
                  ) : (
                    <div className="stack" style={{ gap: "var(--s-4)" }}>
                      {unitGroups.map((g) => {
                        const groupRoles = uniqueRoles(g.rows);
                        return (
                          <div className="stack" key={g.unit || "unitless"} style={{ gap: "var(--s-2)" }}>
                            {unitGroups.length > 1 && (
                              <span className="cap-2">
                                {g.unit || "no unit"} — <span className="num">{g.rows.length}</span> panels, shared scale
                              </span>
                            )}
                            <SmallMultiples
                              series={g.rows.map((r) => ({
                                id: r.key,
                                label: groupRoles.length === 1 ? r.equip.equipId : r.label,
                                points: r.drawn,
                              }))}
                              unit={g.unit}
                              precision={precisionOf(groupRoles)}
                              thresholds={thresholdsFor(g.rows)}
                              columns={g.rows.length <= 2 ? 2 : g.rows.length <= 6 ? 3 : 4}
                              onSelect={toggle}
                            />
                          </div>
                        );
                      })}
                      <span className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                        Activate a panel to drop that point from the comparison.
                      </span>
                    </div>
                  )}

                  {collecting.length > 0 && ready.length > 0 && (
                    <span className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                      <span className="num">{collecting.length}</span> selected point
                      {collecting.length === 1 ? " is" : "s are"} collecting — fewer than{" "}
                      <span className="num">2</span> samples in this window, so not drawn:{" "}
                      {collecting.map((r) => r.label).join(", ")}.
                    </span>
                  )}
                </div>
              )}
            </Panel>

            {/* ---- statistics strip ---- */}
            <Panel label={`Statistics — last ${rangeLabel}`} flush>
              {rows.length === 0 ? (
                <Empty>Nothing selected to summarise.</Empty>
              ) : (
                <div className="tbl-wrap" style={{ border: 0 }}>
                  <table className="tbl">
                    <thead>
                      <tr>
                        {overlay && <th style={{ width: 24 }}><span className="sr">Series colour</span></th>}
                        <th>Point</th>
                        <th>Role</th>
                        <th className="is-num">Min</th>
                        <th className="is-num">Max</th>
                        <th className="is-num">Mean</th>
                        <th className="is-num">Last</th>
                        <th>Unit</th>
                        <th className="is-num">Samples</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => {
                        const digits = ROLE_META[r.role].precision ?? 1;
                        const i = ready.indexOf(r);
                        const s = r.stats;
                        return (
                          <tr key={r.key}>
                            {overlay && (
                              <td>
                                {i >= 0 && (
                                  <span
                                    className="legend-swatch"
                                    style={{ background: SERIES_VARS[i], display: "inline-block" }}
                                    aria-hidden="true"
                                  />
                                )}
                              </td>
                            )}
                            <td className="is-strong">{r.equip.equipId}</td>
                            <td>{ROLE_META[r.role].label}</td>
                            {/* summarise() returns undefined for an empty window — never 0,
                                which would render as a genuine reading. */}
                            <td className="is-num"><span className="num">{s ? s.min.toFixed(digits) : "—"}</span></td>
                            <td className="is-num"><span className="num">{s ? s.max.toFixed(digits) : "—"}</span></td>
                            <td className="is-num"><span className="num">{s ? s.mean.toFixed(digits) : "—"}</span></td>
                            <td className="is-num"><span className="num">{s ? s.last.toFixed(digits) : "—"}</span></td>
                            <td style={{ color: "var(--ink-3)" }}>{r.unit || "—"}</td>
                            <td className="is-num">
                              <span className="num">{r.raw.length}</span>
                              {r.raw.length < 2 && (
                                <span style={{ color: "var(--ink-3)" }}>
                                  {r.raw.length === 0 ? " · no data in window" : " · collecting"}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          </div>
        </div>
      </div>
    </Module>
  );
}
