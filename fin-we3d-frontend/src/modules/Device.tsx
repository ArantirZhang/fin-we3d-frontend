// Device Detail — everything known about one piece of equipment.
//
// The screen answers, in order: what is this, what is it doing, why is it in
// the state it is in, and what has it been doing recently. The "why" is the
// part most BMS screens omit — a red dot tells an operator something is
// wrong but not what to do about it, so every role here carries its
// derivation in words alongside the number.
import { useEffect, useMemo } from "react";

import { KIND_META, ROLE_META, formatReading } from "../dc/contract";
import { equipStatus } from "../dc/equip-status";
import { summarise } from "../dc/history";
import { usePlant } from "../dc/plant";
import { explainStatus } from "../dc/status";
import { focusEntity } from "../scene/useSceneSelection";
import { LineChart, SERIES_VARS, Sparkline } from "../ui/charts";
import { Chip, Empty, Module, Panel, StatusPill, Tile, age, clockTime } from "../ui/prim";
import { StatusGlyph } from "../ui/StatusGlyph";

const WINDOW_MS = 300_000; // 5 minutes

export function DeviceModule() {
  const plant = usePlant();
  const { equips, samples, now, selected, setSelected, history, alarms } = plant;

  // Falling back to the first equipment keeps the module from being a dead
  // end when reached directly by URL with nothing selected.
  const equip = useMemo(
    () => equips.find((e) => e.equipId === selected) ?? equips[0],
    [equips, selected],
  );

  // Fly the camera on arrival. Guarded on a non-empty entity — unbound
  // equipment (the CRACs) would otherwise write "" into the camera target.
  useEffect(() => {
    if (equip?.entity) focusEntity(equip.entity);
  }, [equip?.entity]);

  const st = useMemo(
    () => (equip ? equipStatus(equip, samples, now) : undefined),
    [equip, samples, now],
  );

  const deviceAlarms = useMemo(
    () =>
      equip
        ? alarms
            .filter((a) => a.equipId === equip.equipId && a.state !== "closed")
            .sort((a, b) => b.raisedAt - a.raisedAt)
        : [],
    [alarms, equip],
  );

  if (!equip || !st) {
    return (
      <Module title="Device Detail">
        <Empty>No equipment in the model.</Empty>
      </Module>
    );
  }

  const primary = st.primary;
  const primarySeries = primary ? history.series(primary.ref, WINDOW_MS, now) : [];

  return (
    <Module
      title={equip.equipId}
      note={`${KIND_META[equip.kind].label} · ${equip.hall ?? "unassigned"}`}
      actions={
        <div className="bar" style={{ marginLeft: "var(--s-4)" }}>
          <Chip onClick={() => (window.location.hash = "#/assets")}>Back to assets</Chip>
          {equips.length > 1 && (
            <>
              <Chip
                onClick={() => {
                  const i = equips.findIndex((e) => e.equipId === equip.equipId);
                  setSelected(equips[(i - 1 + equips.length) % equips.length]!.equipId);
                }}
              >
                ‹ Prev
              </Chip>
              <Chip
                onClick={() => {
                  const i = equips.findIndex((e) => e.equipId === equip.equipId);
                  setSelected(equips[(i + 1) % equips.length]!.equipId);
                }}
              >
                Next ›
              </Chip>
            </>
          )}
        </div>
      }
    >
      <div className="stack stagger" style={{ gap: "var(--s-3)" }}>
        {/* ---- identity + headline ---- */}
        <div className="tiles">
          <Tile
            label="Status"
            value={<StatusPill status={st.status} />}
            sub={`${st.roles.length} point${st.roles.length === 1 ? "" : "s"} bound`}
            status={st.status}
          />
          <Tile
            label={primary ? ROLE_META[primary.role].label : "Primary reading"}
            value={primary ? formatReading(primary.role, primary.sample?.value ?? null) : "—"}
            sub={
              primary?.sample
                ? `updated ${age(now - primary.sample.ts)}`
                : "no sample has ever arrived"
            }
          />
          <Tile
            label="Open alarms"
            value={deviceAlarms.length}
            status={deviceAlarms.some((a) => a.severity === "alarm") ? "alarm" : undefined}
            sub={deviceAlarms.length === 0 ? "none" : deviceAlarms[0]!.message}
          />
          <Tile
            label="Scene entity"
            value={
              <span style={{ fontSize: "var(--t-mid)" }}>{equip.entity || "—"}</span>
            }
            sub={
              equip.entity
                ? "camera focus available"
                : "not bound — cannot be located in the 3D view"
            }
            status={equip.entity ? undefined : "unknown"}
          />
        </div>

        {/* ---- primary trend ---- */}
        {primary && (
          <Panel label={`${ROLE_META[primary.role].label} — last 5 minutes`} bezel>
            {primarySeries.length < 2 ? (
              <Empty>Collecting — a trend needs at least two samples.</Empty>
            ) : (
              <>
                <LineChart
                  series={[
                    {
                      id: primary.ref,
                      label: ROLE_META[primary.role].label,
                      points: primarySeries,
                      color: SERIES_VARS[0],
                    },
                  ]}
                  height={200}
                  unit={ROLE_META[primary.role].unit}
                  precision={ROLE_META[primary.role].precision ?? 1}
                  thresholds={equip.thresholds[primary.role]}
                  ariaLabel={`${equip.equipId} ${ROLE_META[primary.role].label} trend`}
                />
                {(() => {
                  const s = summarise(primarySeries);
                  if (!s) return null;
                  const d = ROLE_META[primary.role].precision ?? 1;
                  const u = ROLE_META[primary.role].unit;
                  return (
                    <div className="row" style={{ gap: "var(--s-5)", marginTop: "var(--s-3)" }}>
                      {(
                        [
                          ["Min", s.min],
                          ["Mean", s.mean],
                          ["Max", s.max],
                          ["Last", s.last],
                        ] as const
                      ).map(([label, v]) => (
                        <div key={label} className="stack" style={{ gap: 2 }}>
                          <span className="cap">{label}</span>
                          <span className="num" style={{ fontSize: "var(--t-mid)" }}>
                            {v.toFixed(d)} <span style={{ color: "var(--ink-3)" }}>{u}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </>
            )}
          </Panel>
        )}

        {/* ---- every bound role, with its reasoning ---- */}
        <Panel label="Points" flush>
          {st.roles.length === 0 ? (
            <Empty>
              No points are bound to this equipment. It appears in the model but reports
              nothing — a configuration gap, not a plant fault.
            </Empty>
          ) : (
            <div className="tbl-wrap" style={{ border: 0 }}>
              <table className="tbl">
                <thead>
                  <tr>
                    <th style={{ width: 24 }}>
                      <span className="sr">Status</span>
                    </th>
                    <th>Role</th>
                    <th className="is-num">Reading</th>
                    <th style={{ width: 90 }}>Trend</th>
                    <th className="is-num">Age</th>
                    <th>Why</th>
                  </tr>
                </thead>
                <tbody>
                  {st.roles.map((r) => {
                    const meta = ROLE_META[r.role];
                    const series = history.series(r.ref, WINDOW_MS, now);
                    return (
                      <tr key={r.role}>
                        <td>
                          <StatusGlyph status={r.status} />
                        </td>
                        <td className="is-strong">{meta.label}</td>
                        <td className="is-num">{formatReading(r.role, r.sample?.value ?? null)}</td>
                        <td>
                          <Sparkline
                            points={series}
                            width={80}
                            height={18}
                            color={
                              r.status === "alarm"
                                ? "var(--st-alarm)"
                                : r.status === "warn"
                                  ? "var(--st-warn)"
                                  : "var(--accent)"
                            }
                          />
                        </td>
                        <td className="is-num">{r.sample ? age(now - r.sample.ts) : "never"}</td>
                        <td style={{ whiteSpace: "normal", color: "var(--ink-2)" }}>
                          {explainStatus(r.role, r.sample, equip.thresholds[r.role], r.status, now)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {/* ---- alarms + binding metadata ---- */}
        <div className="grid-2">
          <Panel label="Alarm history" flush>
            {deviceAlarms.length === 0 ? (
              <Empty>No open alarms for this equipment.</Empty>
            ) : (
              <div className="tbl-wrap" style={{ border: 0, maxHeight: 220 }}>
                <table className="tbl">
                  <tbody>
                    {deviceAlarms.map((a) => (
                      <tr key={a.id}>
                        <td style={{ width: 20 }}>
                          <StatusGlyph status={a.severity} />
                        </td>
                        <td style={{ whiteSpace: "normal" }}>{a.message}</td>
                        <td className="is-num">{clockTime(a.raisedAt)}</td>
                        <td>{a.count > 1 ? `×${a.count}` : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel label="Binding">
            <dl className="kv">
              <dt>Equip id</dt>
              <dd>{equip.equipId}</dd>
              <dt>Kind</dt>
              <dd>
                {KIND_META[equip.kind].glyph} {KIND_META[equip.kind].label}
              </dd>
              <dt>Hall</dt>
              <dd>{equip.hall ?? "—"}</dd>
              <dt>Entity</dt>
              <dd>{equip.entity || "not bound"}</dd>
              <dt>Points</dt>
              <dd>{equip.points.length}</dd>
              {st.roles.map((r) => (
                <div key={r.ref} style={{ display: "contents" }}>
                  <dt style={{ paddingLeft: "var(--s-3)" }}>{r.role}</dt>
                  <dd style={{ color: "var(--ink-3)", fontSize: "var(--t-tiny)" }}>{r.ref}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        </div>
      </div>
    </Module>
  );
}
