// Dashboard — the plant at a glance, answering three questions in order:
// is anything wrong, how hard is the plant working, and what changed.
//
// Ordering is deliberate and is the whole design of this screen. Alarms come
// first because an operator opening the app after a break needs to know about
// them before anything else. Efficiency (PUE) comes second because it is the
// number the facility is judged on. Everything else is context.
import { useMemo } from "react";

import { KIND_META } from "../dc/contract";
import { equipStatus } from "../dc/equip-status";
import { powerByKind, pueBand } from "../dc/energy";
import { usePlant } from "../dc/plant";
import type { Status } from "../dc/status";
import { BarChart, Gauge, LineChart, SERIES_VARS } from "../ui/charts";
import { Chip, Empty, Module, Panel, StatusPill, Tile, age, clockTime } from "../ui/prim";
import { StatusGlyph } from "../ui/StatusGlyph";

const PUE_BAND_LABEL: Record<ReturnType<typeof pueBand>, string> = {
  excellent: "Best-in-class",
  good: "Efficient",
  fair: "Typical",
  poor: "Overhead exceeds target",
  unknown: "Not derivable",
};

export function DashboardModule() {
  const plant = usePlant();
  const { equips, samples, now, counts, energy, alarms, history } = plant;

  const openAlarms = useMemo(
    () =>
      alarms
        .filter((a) => a.state === "active" || a.state === "cleared")
        .sort((a, b) => b.raisedAt - a.raisedAt)
        .slice(0, 6),
    [alarms],
  );

  const byKind = useMemo(() => powerByKind(equips, samples), [equips, samples]);

  // Hottest racks — the thermal question a data hall operator actually asks.
  const hottest = useMemo(() => {
    return equips
      .filter((e) => e.kind === "rack")
      .map((e) => {
        const st = equipStatus(e, samples, now);
        const inlet = st.roles.find((r) => r.role === "inletTemp");
        return { equip: e, status: st.status, value: typeof inlet?.sample?.value === "number" ? inlet.sample.value : null };
      })
      .filter((r) => r.value !== null)
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
      .slice(0, 8);
  }, [equips, samples, now]);

  // Total load trend, assembled from the hall's rack power history. One
  // series — the plant total — because a dashboard is a summary, and the
  // per-unit breakdown is what Trends is for.
  const loadSeries = useMemo(() => {
    const refs = equips
      .filter((e) => e.kind === "rack")
      .map((e) => e.points.find((p) => p.role === "power")?.ref)
      .filter((r): r is string => Boolean(r));
    if (refs.length === 0) return [];
    // Sum across refs per one-second bucket. Each ref contributes AT MOST ONE
    // value per bucket (its last), rather than every point it happens to have
    // in that second. Summing raw points looks equivalent at a steady 1 Hz
    // but is not: if a ref ever lands two samples in the same second — a
    // source restart, a StrictMode double-mount, a backend that briefly
    // double-delivers — that second silently doubles and the chart shows a
    // load spike the plant never had. Collapsing per ref first makes the
    // series a function of the plant, not of delivery timing.
    const perRef = new Map<number, Map<string, number>>();
    for (const ref of refs) {
      for (const p of history.series(ref, 300_000, now)) {
        const key = Math.floor(p.t / 1000);
        let bucket = perRef.get(key);
        if (!bucket) {
          bucket = new Map();
          perRef.set(key, bucket);
        }
        bucket.set(ref, p.v);
      }
    }
    return [...perRef.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([sec, bucket]) => {
        let sum = 0;
        for (const v of bucket.values()) sum += v;
        return { t: sec * 1000, v: sum };
      });
  }, [equips, history, now]);

  const band = pueBand(energy.pue);
  const alarmStatus: Status = counts.alarm > 0 ? "alarm" : counts.warn > 0 ? "warn" : "ok";

  return (
    <Module
      title="Dashboard"
      note={<span className="num">{clockTime(now)}</span>}
    >
      <div className="stack stagger" style={{ gap: "var(--s-4)" }}>
        {/* ---- headline tiles ---- */}
        <div className="tiles">
          <Tile
            label="Open alarms"
            value={plant.alarmTally.active}
            status={alarmStatus}
            sub={
              <>
                {plant.alarmTally.acked} acknowledged · {plant.alarmTally.cleared} cleared unseen
                {plant.alarmTally.shelved > 0 && ` · ${plant.alarmTally.shelved} shelved`}
              </>
            }
          />

          <Tile
            label="PUE"
            value={energy.pue === undefined ? "—" : energy.pue.toFixed(2)}
            status={band === "poor" ? "warn" : band === "unknown" ? "unknown" : "ok"}
            sub={
              energy.pue === undefined
                ? "No IT load reported — cannot derive"
                : `${PUE_BAND_LABEL[band]} · ${energy.contributing}/${energy.expected} units reporting`
            }
          />

          <Tile
            label="Total load"
            value={energy.totalKw.toFixed(1)}
            unit="kW"
            sub={`IT ${energy.itKw.toFixed(1)} kW · overhead ${energy.overheadKw.toFixed(1)} kW`}
          />

          <Tile
            label="Equipment"
            value={equips.length}
            sub={
              <span className="row" style={{ gap: "var(--s-2)", flexWrap: "wrap" }}>
                <span><StatusGlyph status="ok" /> {counts.ok}</span>
                <span><StatusGlyph status="warn" /> {counts.warn}</span>
                <span><StatusGlyph status="alarm" /> {counts.alarm}</span>
                <span><StatusGlyph status="stale" /> {counts.stale}</span>
                <span><StatusGlyph status="unknown" /> {counts.unknown}</span>
              </span>
            }
          />
        </div>

        {plant.sourceDown && (
          <div className="banner" role="alert">
            <StatusGlyph status="alarm" />
            Data source unavailable — every reading on this screen is stale.
          </div>
        )}

        {/* ---- load trend + efficiency ---- */}
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 2.2fr) minmax(0, 1fr)", gap: "var(--s-3)" }}>
          <Panel label="IT load — last 5 minutes" bezel>
            <LineChart
              series={[{ id: "load", label: "IT load", points: loadSeries, color: SERIES_VARS[0] }]}
              height={200}
              unit="kW"
              precision={1}
              ariaLabel="Total IT load over the last five minutes"
            />
          </Panel>

          <Panel label="Efficiency">
            <div className="stack" style={{ alignItems: "center", gap: "var(--s-4)" }}>
              <Gauge
                value={energy.pue}
                min={1}
                max={2.5}
                label="Power usage effectiveness"
                unit="PUE"
                precision={2}
                bands={[
                  { upTo: 1.2, color: "var(--st-ok)" },
                  { upTo: 1.5, color: "var(--st-ok)" },
                  { upTo: 2.0, color: "var(--st-warn)" },
                  { upTo: 2.5, color: "var(--st-alarm)" },
                ]}
              />
              <dl className="kv" style={{ width: "100%" }}>
                <dt>IT</dt>
                <dd>{energy.itKw.toFixed(1)} kW</dd>
                <dt>Overhead</dt>
                <dd>{energy.overheadKw.toFixed(1)} kW</dd>
                <dt>Reporting</dt>
                <dd>
                  {energy.contributing}/{energy.expected}
                </dd>
              </dl>
            </div>
          </Panel>
        </div>

        {/* ---- alarms + thermal + power mix ---- */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: "var(--s-3)" }}>
          <Panel
            label="Most recent alarms"
            actions={
              <Chip onClick={() => (window.location.hash = "#/alarms")}>Open console</Chip>
            }
            flush
          >
            {openAlarms.length === 0 ? (
              <Empty>No open alarms. The plant is within its envelope.</Empty>
            ) : (
              <div className="tbl-wrap" style={{ border: 0, maxHeight: 260 }}>
                <table className="tbl">
                  <thead>
                    <tr>
                      <th style={{ width: 24 }}>
                        <span className="sr">Severity</span>
                      </th>
                      <th>Equipment</th>
                      <th>Condition</th>
                      <th className="is-num">Raised</th>
                    </tr>
                  </thead>
                  <tbody>
                    {openAlarms.map((a) => (
                      <tr key={a.id}>
                        <td>
                          <StatusGlyph status={a.severity} />
                        </td>
                        <td className="is-strong">{a.equipId}</td>
                        <td style={{ whiteSpace: "normal" }}>{a.message}</td>
                        <td className="is-num">{age(now - a.raisedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel label="Hottest racks — inlet">
            {hottest.length === 0 ? (
              <Empty>No rack inlet readings yet.</Empty>
            ) : (
              <BarChart
                bars={hottest.map((r) => ({
                  id: r.equip.equipId,
                  label: r.equip.equipId,
                  value: r.value ?? 0,
                  color:
                    r.status === "alarm"
                      ? "var(--st-alarm)"
                      : r.status === "warn"
                        ? "var(--st-warn)"
                        : "var(--st-ok)",
                }))}
                unit="°C"
                precision={1}
                max={36}
              />
            )}
          </Panel>

          <Panel label="Power by equipment kind">
            {byKind.length === 0 ? (
              <Empty>No power readings.</Empty>
            ) : (
              <BarChart
                bars={byKind.map((k, i) => ({
                  id: k.kind,
                  label: `${KIND_META[k.kind].plural} (${k.count})`,
                  value: k.kw,
                  color: SERIES_VARS[i % SERIES_VARS.length],
                }))}
                unit="kW"
                precision={1}
              />
            )}
          </Panel>
        </div>

        {/* ---- data integrity ---- */}
        {(counts.unknown > 0 || counts.stale > 0 || plant.diagnostics.length > 0) && (
          <Panel label="Data integrity">
            <div className="row" style={{ gap: "var(--s-4)", flexWrap: "wrap" }}>
              {counts.stale > 0 && (
                <StatusPill status="stale" label={`${counts.stale} stale`} />
              )}
              {counts.unknown > 0 && (
                <StatusPill status="unknown" label={`${counts.unknown} unbound`} />
              )}
              {plant.diagnostics.length > 0 && (
                <span className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                  {plant.diagnostics.length} configuration diagnostic
                  {plant.diagnostics.length === 1 ? "" : "s"} — see Settings
                </span>
              )}
            </div>
          </Panel>
        )}
      </div>
    </Module>
  );
}
