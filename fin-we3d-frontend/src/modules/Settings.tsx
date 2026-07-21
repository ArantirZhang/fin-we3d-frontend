// Settings & Integrations — where the plant's data supply is audited, not
// where preferences live.
//
// The ordering is the argument of this screen. Connector health comes first
// because every number on every other module is downstream of it; a hall that
// looks calm because a connector stopped delivering is indistinguishable from
// a hall that is calm. Configuration diagnostics come second, because they
// explain the equipment the operator can see is missing. System facts come
// last, and they exist mainly to state — plainly, where nobody can miss it —
// that this build reads a mock source and not a data hall.
import { useMemo, useState } from "react";

import { DEFAULT_TARIFF } from "../dc/energy";
import { DEFAULT_CAPACITY } from "../dc/history";
import {
  CONNECTOR_FIXTURE,
  PROTOCOL_META,
  STATE_META,
  deliveryRatio,
  derivedState,
} from "../dc/integrations";
import type { Connector, ConnectorState } from "../dc/integrations";
import type { Diagnostic, DiagnosticCode } from "../dc/model";
import { usePlant } from "../dc/plant";
import { StackedBar } from "../ui/charts";
import { Chip, Empty, Meter, Module, Panel, StatusPill, Tile, age } from "../ui/prim";
import { StatusGlyph } from "../ui/StatusGlyph";

// The mock source's tick. Not imported: source-plant keeps its interval
// private, so this is stated as the documented cadence rather than read from
// the running source. If the two ever diverge, the source wins.
const SAMPLE_HZ = 1;

// Read off App.tsx's scene URL. The scene is loaded by the shell, not by this
// module, so there is nothing live to query for it here.
const SCENE_PACKAGE = "Siemens_138.vpk";

const STATE_ORDER: ConnectorState[] = ["connected", "degraded", "down", "disabled"];

const DIAGNOSTIC_TITLE: Record<DiagnosticCode, string> = {
  "malformed-config": "Config not a usable object",
  "malformed-entry": "Equipment entry not an object",
  "malformed-points": "Point list not an array",
  "empty-equip-id": "Equipment id missing",
  "duplicate-equip-id": "Equipment id used twice",
  "unknown-kind": "Equipment kind not in the contract",
  "empty-entity": "Scene entity name missing",
  "unknown-role": "Point role not in the contract",
  "invalid-ref": "Point reference unusable",
  "invalid-unit": "Unit override unusable",
  "invalid-hall": "Hall reference unusable",
  "missing-required-role": "Required role not bound",
  "disabled-bounds": "Threshold override unusable",
  "empty-hall-id": "Hall id missing",
  "duplicate-hall-id": "Hall id used twice",
  "invalid-hall-label": "Hall label unusable",
  "invalid-hall-floor": "Hall floor unusable",
  "invalid-look-entity": "Hall camera target unusable",
};

//! Delivery shortfall, worded. `undefined` from `deliveryRatio` is NOT zero —
//! a connector with nothing bound is idle, not failed, and rounding those
//! together is how a healthy model-sync link gets reported as a total outage.
function deliveryWords(c: Connector): string {
  const ratio = deliveryRatio(c);
  if (ratio === undefined) return "no points bound";
  return `delivering ${Math.round(ratio * 100)} %`;
}

//! The meter's severity, from the arithmetic alone. Mirrors `derivedState`'s
//! thresholds so the bar and the pill can never tell different stories.
function meterStatus(ratio: number): "warn" | "alarm" | undefined {
  if (ratio === 0) return "alarm";
  if (ratio < 0.95) return "warn";
  return undefined;
}

//! The sentence a disagreement deserves. A connector's self-reported state and
//! the state its own delivered-point counts imply are two independent claims,
//! and when they differ neither is quietly preferred — the conflict itself is
//! the finding, because a link that claims health while dropping 40 % of its
//! points poisons a BMS silently: every surviving reading still looks
//! plausible, so nothing downstream ever looks wrong.
function conflictWords(c: Connector): string | null {
  const derived = derivedState(c);
  if (derived === c.state) return null;
  return `${c.name} reports ${STATE_META[c.state].label.toLowerCase()}, ${deliveryWords(c)} — reads as ${STATE_META[derived].label.toLowerCase()}`;
}

export function SettingsModule() {
  const plant = usePlant();
  const { diagnostics, counts, now } = plant;

  const [selectedId, setSelectedId] = useState<string | null>(null);

  const connectors = CONNECTOR_FIXTURE;
  const selected = useMemo(
    () => connectors.find((c) => c.id === selectedId) ?? null,
    [connectors, selectedId],
  );

  // Both tallies, kept side by side on purpose. The tiles lead with the
  // derived count because it is the one the arithmetic supports, and carry the
  // self-reported count underneath so the operator can see both claims rather
  // than being handed a verdict.
  const tally = useMemo(() => {
    const zero = (): Record<ConnectorState, number> => ({
      connected: 0,
      degraded: 0,
      down: 0,
      disabled: 0,
    });
    const reported = zero();
    const derived = zero();
    for (const c of connectors) {
      reported[c.state] += 1;
      derived[derivedState(c)] += 1;
    }
    return { reported, derived };
  }, [connectors]);

  const points = useMemo(() => {
    let live = 0;
    let expected = 0;
    let unbound = 0;
    for (const c of connectors) {
      live += c.liveCount;
      expected += c.pointCount;
      if (c.pointCount <= 0) unbound += 1;
    }
    return { live, expected, unbound, ratio: expected > 0 ? live / expected : undefined };
  }, [connectors]);

  const conflicts = useMemo(
    () => connectors.filter((c) => derivedState(c) !== c.state),
    [connectors],
  );

  // Grouped by code rather than listed flat: diagnostics repeat, and eighteen
  // lines of "missing-required-role" is one problem, not eighteen.
  const byCode = useMemo(() => {
    const map = new Map<DiagnosticCode, Diagnostic[]>();
    for (const d of diagnostics) {
      const list = map.get(d.code);
      if (list) list.push(d);
      else map.set(d.code, [d]);
    }
    return [...map.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [diagnostics]);

  return (
    <Module title="Settings & Integrations" note={<span>Mock source</span>}>
      <div className="stack stagger" style={{ gap: "var(--s-4)" }}>
        {/* ---- headline tiles ---- */}
        <div className="tiles">
          <Tile
            label="Connectors"
            value={connectors.length}
            sub={`${points.unbound} with no points bound · ${conflicts.length} self-report disputed`}
          >
            <StackedBar
              segments={STATE_ORDER.map((s) => ({
                id: s,
                label: STATE_META[s].label,
                value: tally.derived[s],
                color: `var(--st-${STATE_META[s].status})`,
              }))}
            />
          </Tile>

          <Tile
            label="Connected"
            value={tally.derived.connected}
            status="ok"
            sub={`${tally.reported.connected} self-report connected`}
          />

          <Tile
            label="Degraded"
            value={tally.derived.degraded}
            status={tally.derived.degraded > 0 ? "warn" : undefined}
            sub={`${tally.reported.degraded} self-report degraded`}
          />

          <Tile
            label="Down"
            value={tally.derived.down}
            status={tally.derived.down > 0 ? "alarm" : undefined}
            sub={`${tally.reported.down} self-report down · ${tally.derived.disabled} disabled`}
          />

          <Tile
            label="Points delivered"
            value={
              <>
                <span className="num">{points.live}</span>
                <span style={{ color: "var(--ink-3)" }}>/</span>
                <span className="num">{points.expected}</span>
              </>
            }
            sub={
              points.ratio === undefined
                ? "— no connector claims any points"
                : `${Math.round(points.ratio * 100)} % of the points this plant expects`
            }
          >
            {points.ratio !== undefined && (
              <Meter value={points.ratio} status={meterStatus(points.ratio)} />
            )}
          </Tile>
        </div>

        {/* ---- connector health ---------------------------------------- */}
        <Panel
          label="Field connectors"
          actions={
            selectedId !== null ? (
              <Chip onClick={() => setSelectedId(null)}>Clear selection</Chip>
            ) : undefined
          }
        >
          <div className="stack">
            {/* The disagreement banner. Surfaced above the table rather than
                buried in a column, because a connector lying about its own
                health is the one finding on this screen that cannot afford to
                be scrolled past. */}
            {conflicts.length > 0 ? (
              <div className="banner banner-warn" role="status">
                <StatusGlyph status="warn" />
                <span>
                  <span className="num">{conflicts.length}</span> connector
                  {conflicts.length === 1 ? "" : "s"} report a state their own delivered-point
                  counts do not support:
                  {conflicts.map((c) => (
                    <span key={c.id} style={{ display: "block" }}>
                      {conflictWords(c)}
                    </span>
                  ))}
                </span>
              </div>
            ) : (
              <p className="mono" style={{ margin: 0, fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                Every connector's self-reported state matches the state its delivered-point counts
                imply. Both are checked on every render; neither is trusted on its own.
              </p>
            )}

            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Connector</th>
                    <th>Protocol</th>
                    <th>Endpoint</th>
                    <th>State</th>
                    <th style={{ minWidth: 140 }}>Delivered</th>
                    <th className="is-num">Latency</th>
                    <th className="is-num">Last sync</th>
                    <th style={{ minWidth: 220 }}>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {connectors.map((c) => {
                    const proto = PROTOCOL_META[c.protocol];
                    const derived = derivedState(c);
                    const conflict = conflictWords(c);
                    const ratio = deliveryRatio(c);
                    const isSelected = c.id === selectedId;
                    return (
                      <tr key={c.id} className={isSelected ? "is-selected" : undefined}>
                        <td className="is-strong">
                          {/* A row that opens a detail panel is a control, so
                              it is a real button — reachable by keyboard, not
                              a click handler bolted onto a cell. */}
                          <button
                            type="button"
                            className="tbl-sort"
                            aria-pressed={isSelected}
                            onClick={() => setSelectedId(isSelected ? null : c.id)}
                          >
                            {c.name}
                          </button>
                        </td>
                        <td>
                          {proto.label}
                          <span style={{ color: "var(--ink-3)" }}> · {proto.transport}</span>
                        </td>
                        <td className="mono">{c.endpoint}</td>
                        <td>
                          <span className="row" style={{ gap: "var(--s-2)", flexWrap: "wrap" }}>
                            <StatusPill
                              status={STATE_META[c.state].status}
                              label={STATE_META[c.state].label}
                            />
                            {/* Both claims, side by side, only when they
                                differ — showing one alone would be picking a
                                winner the data does not support. */}
                            {conflict && (
                              <>
                                <span style={{ color: "var(--ink-3)" }}>vs</span>
                                <StatusPill
                                  status={STATE_META[derived].status}
                                  label={`${STATE_META[derived].label} by count`}
                                />
                              </>
                            )}
                          </span>
                        </td>
                        <td>
                          {ratio === undefined ? (
                            <span>
                              <span className="num">—</span>{" "}
                              <span style={{ color: "var(--ink-3)" }}>no points bound</span>
                            </span>
                          ) : (
                            <>
                              <span className="num">{c.liveCount}</span>
                              <span style={{ color: "var(--ink-3)" }}> / </span>
                              <span className="num">{c.pointCount}</span>
                              <span style={{ color: "var(--ink-3)" }}>
                                {" "}
                                (<span className="num">{Math.round(ratio * 100)}</span> %)
                              </span>
                              <Meter value={ratio} status={meterStatus(ratio)} />
                            </>
                          )}
                        </td>
                        <td className="is-num">
                          {c.latencyMs === undefined ? (
                            <span className="num" title="This connector reports no latency figure">
                              —
                            </span>
                          ) : (
                            <>
                              <span className="num">{c.latencyMs}</span>
                              <span style={{ color: "var(--ink-3)" }}> ms</span>
                            </>
                          )}
                        </td>
                        <td className="is-num">
                          {c.lastSyncAt === undefined ? (
                            <span className="num" title="This connector has never completed a sync">
                              —
                            </span>
                          ) : (
                            <span className="num">{age(now - c.lastSyncAt)}</span>
                          )}
                        </td>
                        <td style={{ whiteSpace: "normal" }}>
                          {conflict && <span style={{ display: "block" }}>{conflict}</span>}
                          {c.message ? (
                            <span style={{ color: "var(--ink-3)" }}>{c.message}</span>
                          ) : (
                            !conflict && (
                              <span style={{ color: "var(--ink-3)" }}>
                                <span className="num">—</span> connector reported no message
                              </span>
                            )
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </Panel>

        {/* ---- selected connector -------------------------------------- */}
        {selected && (
          <Panel label={`Connector — ${selected.name}`} bezel>
            <div className="grid-2">
              <dl className="kv">
                <dt>Id</dt>
                <dd className="mono">{selected.id}</dd>
                <dt>Protocol</dt>
                <dd>{PROTOCOL_META[selected.protocol].label}</dd>
                <dt>Transport</dt>
                <dd>{PROTOCOL_META[selected.protocol].transport}</dd>
                <dt>Endpoint</dt>
                <dd className="mono">{selected.endpoint}</dd>
                <dt>Reports</dt>
                <dd>
                  <StatusPill
                    status={STATE_META[selected.state].status}
                    label={STATE_META[selected.state].label}
                  />
                </dd>
                <dt>By count</dt>
                <dd>
                  <StatusPill
                    status={STATE_META[derivedState(selected)].status}
                    label={STATE_META[derivedState(selected)].label}
                  />
                </dd>
              </dl>

              <dl className="kv">
                <dt>Points bound</dt>
                <dd>{selected.pointCount}</dd>
                <dt>Delivering</dt>
                <dd>
                  {deliveryRatio(selected) === undefined ? (
                    <>— no points bound, so no ratio exists</>
                  ) : (
                    <>
                      {selected.liveCount} of {selected.pointCount}
                    </>
                  )}
                </dd>
                <dt>Latency</dt>
                <dd>
                  {selected.latencyMs === undefined
                    ? "— not reported by this connector"
                    : `${selected.latencyMs} ms`}
                </dd>
                <dt>Last sync</dt>
                <dd>
                  {selected.lastSyncAt === undefined
                    ? "— never completed a sync"
                    : age(now - selected.lastSyncAt)}
                </dd>
                <dt>Message</dt>
                <dd style={{ whiteSpace: "normal" }}>
                  {selected.message ?? "— none reported"}
                </dd>
              </dl>
            </div>

            {conflictWords(selected) && (
              <div className="banner banner-warn" role="status" style={{ marginTop: "var(--s-4)" }}>
                <StatusGlyph status="warn" />
                {conflictWords(selected)}
              </div>
            )}

            {/* Controls are present so the shape of the eventual screen is
                honest, and inert so nothing here can be mistaken for a
                command that reached the field. They stay focusable — a
                keyboard user must be able to land on one and be told why it
                does nothing, which `disabled` would deny them. */}
            <div className="stack" style={{ marginTop: "var(--s-4)", gap: "var(--s-2)" }}>
              <span className="cap">Controls</span>
              <div className="bar">
                <button
                  type="button"
                  className="btn"
                  aria-disabled="true"
                  aria-describedby="con-controls-note"
                  style={{ opacity: 0.4, cursor: "not-allowed" }}
                  onClick={(e) => e.preventDefault()}
                >
                  {selected.state === "disabled" ? "Enable connector" : "Disable connector"}
                </button>
                <button
                  type="button"
                  className="btn"
                  aria-disabled="true"
                  aria-describedby="con-controls-note"
                  style={{ opacity: 0.4, cursor: "not-allowed" }}
                  onClick={(e) => e.preventDefault()}
                >
                  Test connection
                </button>
                <button
                  type="button"
                  className="btn"
                  aria-disabled="true"
                  aria-describedby="con-controls-note"
                  style={{ opacity: 0.4, cursor: "not-allowed" }}
                  onClick={(e) => e.preventDefault()}
                >
                  Re-sync point list
                </button>
              </div>
              <p
                id="con-controls-note"
                className="mono"
                style={{ margin: 0, fontSize: "var(--t-tiny)", color: "var(--ink-3)", lineHeight: 1.6 }}
              >
                Unavailable in this build. Connectors are a checked-in fixture with no write path,
                so these controls are inert rather than faked — a "test succeeded" this app cannot
                actually have obtained is worse than no answer at all.
              </p>
            </div>
          </Panel>
        )}

        {/* ---- configuration diagnostics ------------------------------- */}
        <Panel label="Configuration diagnostics">
          <div className="stack">
            <p
              className="mono"
              style={{ margin: 0, fontSize: "var(--t-tiny)", color: "var(--ink-3)", lineHeight: 1.7 }}
            >
              Each diagnostic is one entry the model builder rejected. A bad record drops that
              record and nothing else — the rest of the config still loads — so the plant is never
              blank because one line was wrong, and every rejection is listed here instead of being
              swallowed. The equipment named below is absent from every other module.
            </p>

            {byCode.length === 0 ? (
              <Empty>
                No configuration diagnostics. Every equipment and hall entry built cleanly.
              </Empty>
            ) : (
              byCode.map(([code, list]) => (
                <div key={code} className="stack" style={{ gap: "var(--s-2)" }}>
                  <div className="row" style={{ gap: "var(--s-2)" }}>
                    <StatusGlyph status="unknown" />
                    <span className="cap-2">{code}</span>
                    <span className="num" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                      {list.length}
                    </span>
                    <span style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                      {DIAGNOSTIC_TITLE[code]}
                    </span>
                  </div>
                  <div className="tbl-wrap">
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>Equipment</th>
                          <th>Hall</th>
                          <th className="is-num">Index</th>
                          <th style={{ minWidth: 320 }}>Message</th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((d, i) => (
                          <tr key={`${code}-${d.equipId ?? d.hallId ?? "?"}-${d.index ?? i}`}>
                            <td className="is-strong">
                              {d.equipId ?? <span className="num">—</span>}
                            </td>
                            <td>{d.hallId ?? <span className="num">—</span>}</td>
                            <td className="is-num">
                              {d.index === undefined ? (
                                <span className="num" title="Not tied to a single config entry">
                                  —
                                </span>
                              ) : (
                                <span className="num">{d.index}</span>
                              )}
                            </td>
                            <td style={{ whiteSpace: "normal" }}>{d.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))
            )}

            {/* Corroboration from the live model: an equip whose roles never
                bound reads `unknown`, which is the same gap the diagnostics
                above describe, counted from the other end. */}
            <div className="row" style={{ gap: "var(--s-3)", flexWrap: "wrap" }}>
              <StatusPill status="unknown" label={`${counts.unknown} equips unbound`} />
              <StatusPill status="stale" label={`${counts.stale} equips stale`} />
              <span className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                Unbound equipment has no point delivering it a value; stale equipment has one that
                stopped.
              </span>
            </div>
          </div>
        </Panel>

        {/* ---- system ------------------------------------------------- */}
        <Panel label="System">
          <div className="stack">
            {/* Stated as a banner, not a footnote. Every reading in this
                application is synthesised, and an operator who mistakes this
                build for one wired to a data hall would act on numbers no
                sensor ever produced. */}
            <div className="banner banner-warn" role="status">
              <StatusGlyph status="warn" />
              Point source: MOCK. Every value in this application is generated locally by a
              synthetic plant source. Nothing here is read from real hardware, and no control on
              any screen writes to any.
            </div>

            <div className="grid-2">
              <dl className="kv">
                <dt>Application</dt>
                <dd>siemens-event</dd>
                <dt>Build</dt>
                <dd>— no build identifier is stamped into this bundle</dd>
                <dt>Scene package</dt>
                <dd className="mono">{SCENE_PACKAGE}</dd>
                <dt>Source mode</dt>
                <dd>Mock — synthetic plant source, seeded</dd>
                <dt>Cadence</dt>
                <dd>
                  <span className="num">{SAMPLE_HZ}</span> Hz — one sample per point per second
                </dd>
                <dt>History</dt>
                <dd>
                  <span className="num">{DEFAULT_CAPACITY}</span> points per ref ≈{" "}
                  <span className="num">{Math.round(DEFAULT_CAPACITY / SAMPLE_HZ / 60)}</span> min
                </dd>
              </dl>

              <dl className="kv">
                <dt>Tariff</dt>
                <dd>
                  <span className="num">{DEFAULT_TARIFF.pricePerKwh.toFixed(2)}</span>{" "}
                  {DEFAULT_TARIFF.currency} / kWh
                </dd>
                <dt>Carbon</dt>
                <dd>
                  <span className="num">{DEFAULT_TARIFF.gramsCo2PerKwh}</span> g CO₂e / kWh
                </dd>
                <dt>Basis</dt>
                <dd style={{ whiteSpace: "normal" }}>
                  Grid average, ~2024. A site on a PPA or with on-site generation will differ
                  substantially, and every cost and carbon figure downstream moves with it.
                </dd>
                <dt>Equipment</dt>
                <dd>
                  <span className="num">{plant.equips.length}</span> built ·{" "}
                  <span className="num">{plant.halls.length}</span> halls
                </dd>
              </dl>
            </div>

            <p
              className="mono"
              style={{ margin: 0, fontSize: "var(--t-tiny)", color: "var(--ink-3)", lineHeight: 1.7 }}
            >
              History depth is per point reference, so a trend can only ever look back as far as
              the buffer holds. Tariff figures are assumptions, not billed rates — they are shown
              here so the number every energy figure is derived from is visible in one place rather
              than implied.
            </p>
          </div>
        </Panel>
      </div>
    </Module>
  );
}
