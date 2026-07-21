// Energy — what the plant costs to run, and how much of that cost does work.
//
// Dashboard already answers "how efficient is the plant right now". This
// screen answers the questions that follow, in order: what is that efficiency
// costing in money and carbon, how has it moved, and which units are
// responsible for it.
//
// Every derived figure here is shown with its derivation attached. A cost
// whose tariff is invisible and a PUE whose coverage is invisible are both
// numbers an operator has no way to check, and an unverifiable number on a
// control-room screen is worse than no number at all.
import { useMemo, useState } from "react";

import { KIND_META, ROLE_META, formatReading } from "../dc/contract";
import type { EquipKind, PointRole } from "../dc/contract";
import { DEFAULT_TARIFF, co2Of, costOf, powerByKind, pueBand } from "../dc/energy";
import { equipStatus } from "../dc/equip-status";
import { downsample, type HistoryPoint } from "../dc/history";
import type { Equip } from "../dc/model";
import { usePlant } from "../dc/plant";
import type { Status } from "../dc/status";
import type { SampleMap } from "../dc/store";
import { BarChart, LineChart, SERIES_VARS, Sparkline, StackedBar } from "../ui/charts";
import { Chip, Empty, Meter, Module, Panel, StatusPill, Tile, clockTime } from "../ui/prim";
import { StatusGlyph } from "../ui/StatusGlyph";

const PUE_BAND_LABEL: Record<ReturnType<typeof pueBand>, string> = {
  excellent: "Best-in-class",
  good: "Efficient",
  fair: "Typical",
  poor: "Overhead exceeds target",
  unknown: "Not derivable",
};

// Mirrors IT_KINDS / OVERHEAD_KINDS in dc/energy.ts, which does not export
// them. If that classification ever changes, this must change with it: the
// trend line and the headline PUE must never disagree about what counts as IT
// load. Switchgear is absent from both lists on purpose — see SWITCHGEAR_NOTE.
const IT_KINDS: readonly EquipKind[] = ["rack"];
const OVERHEAD_KINDS: readonly EquipKind[] = ["crac", "chiller", "vent"];

const SWITCHGEAR_NOTE =
  "Switchgear is excluded from the IT, overhead and PUE sums. It measures the power the " +
  "other equipment consumes, so adding it would count the whole plant twice.";

// 5 minutes at the source's 1 Hz cadence, matching Dashboard's trend window.
const WINDOW_MS = 300_000;
// Below this a PUE line is a rumour, not a trend — two points drawn across a
// panel look like a flat, settled ratio when they are nothing of the kind.
const MIN_TREND_POINTS = 8;
// A sparkline is 72px wide. More points than this buy no pixels and cost a
// path node each, once per equip, once per second.
const SPARK_BUCKETS = 40;

function refOf(equip: Equip, role: PointRole): string | undefined {
  return equip.points.find((p) => p.role === role)?.ref;
}

// A live numeric reading, or `undefined`. Failed reads, null values and
// non-finite numbers are all "no reading" — never 0, which would render as a
// real measurement of an idle machine.
function readingOf(equip: Equip, role: PointRole, samples: SampleMap): number | undefined {
  const ref = refOf(equip, role);
  if (!ref) return undefined;
  const sample = samples.get(ref);
  if (!sample || !sample.ok || typeof sample.value !== "number") return undefined;
  return Number.isFinite(sample.value) ? sample.value : undefined;
}

type SortKey = "equip" | "kind" | "kw" | "kwh";
type SortDir = "asc" | "desc";

type MeterRow = {
  equip: Equip;
  status: Status;
  kw: number | undefined;
  kwh: number | undefined;
  spark: HistoryPoint[];
  //! Whether this row's power feeds the PUE derivation above. False for
  //! switchgear, and the table says so rather than leaving the operator to
  //! wonder why the column does not add up to the headline.
  inPue: boolean;
};

export function EnergyModule() {
  const plant = usePlant();
  const { equips, samples, history, now, energy } = plant;

  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: "kw", dir: "desc" });

  const band = pueBand(energy.pue);
  const partial = energy.contributing < energy.expected;
  const coverage = energy.expected > 0 ? energy.contributing / energy.expected : 0;
  const itShare = energy.totalKw > 0 ? energy.itKw / energy.totalKw : undefined;

  // Run-rate, not a meter reading: the instantaneous draw held for an hour.
  // kW × 1 h = kWh, so the current total load is also the hourly consumption
  // if nothing changes — and something always changes, which is why these are
  // labelled as a rate and never as a total.
  const kwhPerHour = energy.totalKw;
  const costPerHour = costOf(kwhPerHour, DEFAULT_TARIFF);
  const co2PerHour = co2Of(kwhPerHour, DEFAULT_TARIFF);

  // ---- PUE over time -----------------------------------------------------
  // Sum IT and overhead power into one-second buckets (the source runs at
  // 1 Hz, so bucketing by second is exact) and plot the ratio.
  //
  // A bucket is only used when every contributing ref landed in it. A ratio
  // computed from a partial sample set is not a worse PUE, it is a different
  // measurement, and mixing the two produces a line that jumps for reasons
  // that have nothing to do with the plant.
  const pueSeries = useMemo(() => {
    const itRefs: string[] = [];
    const ovRefs: string[] = [];
    for (const e of equips) {
      const ref = refOf(e, "power");
      if (!ref) continue;
      if (IT_KINDS.includes(e.kind)) itRefs.push(ref);
      else if (OVERHEAD_KINDS.includes(e.kind)) ovRefs.push(ref);
    }
    if (itRefs.length === 0) return [];

    // Each ref contributes AT MOST ONE value per one-second bucket (its last),
    // keyed by ref rather than accumulated. Summing raw points would let a ref
    // that delivered twice in one second count twice — inflating that second's
    // load and bending the ratio. The `n === need` filter below then means
    // "every meter reported", which is only true if `n` counts distinct refs;
    // accumulating a raw point count made it merely "enough points arrived",
    // which a single double-delivery satisfies while a meter is missing.
    const buckets = new Map<number, { it: Map<string, number>; ov: Map<string, number> }>();
    const add = (ref: string, isIt: boolean) => {
      for (const p of history.series(ref, WINDOW_MS, now)) {
        const key = Math.floor(p.t / 1000);
        let b = buckets.get(key);
        if (!b) {
          b = { it: new Map(), ov: new Map() };
          buckets.set(key, b);
        }
        (isIt ? b.it : b.ov).set(ref, p.v);
      }
    };
    for (const ref of itRefs) add(ref, true);
    for (const ref of ovRefs) add(ref, false);

    const need = itRefs.length + ovRefs.length;
    const total = (m: Map<string, number>) => {
      let sum = 0;
      for (const v of m.values()) sum += v;
      return sum;
    };
    return [...buckets.entries()]
      .filter(([, b]) => b.it.size + b.ov.size === need && total(b.it) > 0)
      .sort((a, b) => a[0] - b[0])
      .map(([sec, b]) => {
        const it = total(b.it);
        return { t: sec * 1000, v: (it + total(b.ov)) / it };
      });
  }, [equips, history, now]);

  // ---- load composition --------------------------------------------------
  // Consumers only. powerByKind() reports switchgear too, and a composition
  // chart that includes it would show the plant at roughly twice its size.
  const composition = useMemo(() => {
    const consumers = powerByKind(equips, samples).filter((k) => k.kind !== "switchgear");
    const top = consumers.slice(0, SERIES_VARS.length);
    const rest = consumers.slice(SERIES_VARS.length);
    const segments: { id: string; label: string; value: number; color: string }[] = top.map(
      (k, i) => ({
        id: k.kind,
        label: `${KIND_META[k.kind].plural} (${k.count})`,
        value: k.kw,
        color: SERIES_VARS[i],
      }),
    );
    if (rest.length > 0) {
      // Beyond three the palette is out of validated hues, so the remainder
      // becomes one neutral segment rather than a fourth colour nobody
      // checked against the status palette.
      segments.push({
        id: "other",
        label: `Other kinds (${rest.reduce((a, k) => a + k.count, 0)})`,
        value: rest.reduce((a, k) => a + k.kw, 0),
        color: "var(--ink-4)",
      });
    }
    return segments;
  }, [equips, samples]);

  const compositionTotal = composition.reduce((a, s) => a + s.value, 0);

  // ---- switchgear, measured separately ------------------------------------
  const switchgear = useMemo(() => {
    let kw = 0;
    let reporting = 0;
    let total = 0;
    for (const e of equips) {
      if (e.kind !== "switchgear" || !refOf(e, "power")) continue;
      total += 1;
      const v = readingOf(e, "power", samples);
      if (v === undefined) continue;
      reporting += 1;
      kw += v;
    }
    return { kw, reporting, total };
  }, [equips, samples]);

  // ---- metering table -----------------------------------------------------
  const rows = useMemo<MeterRow[]>(() => {
    return equips
      .filter((e) => refOf(e, "power") !== undefined || refOf(e, "energy") !== undefined)
      .map((e) => {
        const powerRef = refOf(e, "power");
        const raw = powerRef ? history.series(powerRef, WINDOW_MS, now) : [];
        return {
          equip: e,
          status: equipStatus(e, samples, now).status,
          kw: readingOf(e, "power", samples),
          kwh: readingOf(e, "energy", samples),
          spark: downsample(raw, SPARK_BUCKETS),
          inPue: IT_KINDS.includes(e.kind) || OVERHEAD_KINDS.includes(e.kind),
        };
      });
  }, [equips, samples, history, now]);

  const sorted = useMemo(() => {
    const dir = sort.dir === "asc" ? 1 : -1;
    // Missing readings sort last in both directions. A "—" is not a small
    // number and must not drift to the top of an ascending kW column as
    // though the unit were idle.
    const num = (a: number | undefined, b: number | undefined) => {
      if (a === undefined && b === undefined) return 0;
      if (a === undefined) return 1;
      if (b === undefined) return -1;
      return (a - b) * dir;
    };
    return [...rows].sort((a, b) => {
      switch (sort.key) {
        case "equip":
          return a.equip.equipId.localeCompare(b.equip.equipId) * dir;
        case "kind":
          return (
            KIND_META[a.equip.kind].label.localeCompare(KIND_META[b.equip.kind].label) * dir ||
            a.equip.equipId.localeCompare(b.equip.equipId)
          );
        case "kw":
          return num(a.kw, b.kw) || a.equip.equipId.localeCompare(b.equip.equipId);
        case "kwh":
          return num(a.kwh, b.kwh) || a.equip.equipId.localeCompare(b.equip.equipId);
      }
    });
  }, [rows, sort]);

  const toggleSort = (key: SortKey) =>
    setSort((s) =>
      s.key === key
        ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "equip" || key === "kind" ? "asc" : "desc" },
    );

  // Rendered as a plain function rather than a nested component: a component
  // declared inside render gets a new identity every pass, which remounts the
  // header button and drops keyboard focus on every 1 Hz tick.
  const sortHead = (key: SortKey, label: string, numeric = false) => {
    const active = sort.key === key;
    return (
      <th
        className={numeric ? "is-num" : undefined}
        aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
      >
        <button type="button" className="tbl-sort" onClick={() => toggleSort(key)}>
          {label}
          {active && (
            <span className="tbl-sort-arrow" aria-hidden="true">
              {sort.dir === "asc" ? "▲" : "▼"}
            </span>
          )}
        </button>
      </th>
    );
  };

  const note = { fontSize: "var(--t-tiny)", color: "var(--ink-3)", lineHeight: 1.6 } as const;

  return (
    <Module title="Energy" note={<span className="num">{clockTime(now)}</span>}>
      <div className="stack stagger" style={{ gap: "var(--s-4)" }}>
        {/* ---- headline tiles ---- */}
        <div className="tiles">
          <Tile
            label="Total load"
            value={<span className="num">{energy.totalKw.toFixed(1)}</span>}
            unit="kW"
            sub={
              <>
                Consumers only ·{" "}
                <span className="num">
                  {energy.contributing}/{energy.expected}
                </span>{" "}
                units reporting
              </>
            }
          />

          <Tile
            label="IT share of load"
            value={itShare === undefined ? "—" : <span className="num">{(itShare * 100).toFixed(0)}</span>}
            unit={itShare === undefined ? undefined : "%"}
            sub={
              itShare === undefined ? (
                "No power reported — split not derivable"
              ) : (
                <>
                  IT <span className="num">{energy.itKw.toFixed(1)}</span> kW · overhead{" "}
                  <span className="num">{energy.overheadKw.toFixed(1)}</span> kW
                </>
              )
            }
          >
            {itShare !== undefined && <Meter value={itShare} />}
          </Tile>

          <Tile
            label="PUE"
            value={energy.pue === undefined ? "—" : <span className="num">{energy.pue.toFixed(2)}</span>}
            status={band === "poor" ? "warn" : band === "unknown" ? "unknown" : partial ? "stale" : "ok"}
            sub={
              energy.pue === undefined ? (
                "IT load is zero or unreported — a PUE cannot be derived from it"
              ) : (
                <>
                  {PUE_BAND_LABEL[band]} · from{" "}
                  <span className="num">
                    {energy.contributing}/{energy.expected}
                  </span>{" "}
                  units
                  {partial && " — partial, not a plant PUE"}
                </>
              )
            }
          />

          <Tile
            label="Cost — run rate"
            value={<span className="num">{costPerHour.toFixed(2)}</span>}
            unit={`${DEFAULT_TARIFF.currency}/h`}
            sub={
              <>
                <span className="num">{(costPerHour * 24).toFixed(0)}</span> {DEFAULT_TARIFF.currency}/day at
                this draw · assumed tariff, not a bill
              </>
            }
          />

          <Tile
            label="Carbon — run rate"
            value={<span className="num">{co2PerHour.toFixed(1)}</span>}
            unit="kg CO₂e/h"
            sub={
              <>
                <span className="num">{((co2PerHour * 24) / 1000).toFixed(2)}</span> t/day at this draw ·
                assumed grid factor
              </>
            }
          />
        </div>

        {/* ---- what these numbers are, and are not ---- */}
        <div className="stack">
          {plant.sourceDown && (
            <div className="banner" role="alert">
              <StatusGlyph status="alarm" />
              Data source unavailable — every figure on this screen is stale, including the derived cost
              and carbon.
            </div>
          )}

          {partial && (
            <div className="banner banner-warn" role="status">
              <StatusGlyph status="warn" />
              <span>
                PUE and load cover <span className="num">{energy.contributing}</span> of{" "}
                <span className="num">{energy.expected}</span> metered units (
                <span className="num">{(coverage * 100).toFixed(0)}</span>%). The figures above describe
                the units that reported, not the plant — the missing units may draw any amount.
              </span>
            </div>
          )}

          {energy.expected === 0 && (
            <div className="banner banner-warn" role="status">
              <StatusGlyph status="unknown" />
              No equipment carries a power binding in the IT or overhead classes, so nothing on this
              screen can be derived. This is a configuration gap, not a quiet plant.
            </div>
          )}
        </div>

        {/* ---- efficiency over time + the assumptions behind the money ---- */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 2.2fr) minmax(0, 1fr)",
            gap: "var(--s-3)",
          }}
        >
          <Panel
            label="PUE — last 5 minutes"
            bezel
            actions={
              <span className="mono" style={note}>
                complete samples only
              </span>
            }
          >
            {pueSeries.length < MIN_TREND_POINTS ? (
              <Empty>
                Collecting — <span className="num">{pueSeries.length}</span> of{" "}
                <span className="num">{MIN_TREND_POINTS}</span> complete samples so far. A trend is drawn
                once every contributing meter has reported together often enough to mean something; until
                then a line here would be an invention.
              </Empty>
            ) : (
              <>
                <LineChart
                  series={[
                    { id: "pue", label: "PUE", points: pueSeries, color: SERIES_VARS[0] },
                  ]}
                  height={200}
                  unit="PUE"
                  precision={2}
                  ariaLabel="Power usage effectiveness over the last five minutes"
                />
                <div className="mono" style={{ ...note, marginTop: "var(--s-2)" }}>
                  Ratio of (IT + overhead) to IT, recomputed per second. Buckets missing any contributing
                  meter are dropped rather than plotted low.
                </div>
              </>
            )}
          </Panel>

          <Panel label="Tariff — assumptions">
            <div className="stack">
              <StatusPill status="unknown" label="Assumed, not measured" />
              <dl className="kv">
                <dt>Price</dt>
                <dd>
                  <span className="num">{DEFAULT_TARIFF.pricePerKwh.toFixed(2)}</span>{" "}
                  {DEFAULT_TARIFF.currency}/kWh
                </dd>
                <dt>Currency</dt>
                <dd>{DEFAULT_TARIFF.currency}</dd>
                <dt>Carbon</dt>
                <dd>
                  <span className="num">{DEFAULT_TARIFF.gramsCo2PerKwh}</span> gCO₂e/kWh
                </dd>
                <dt>Basis</dt>
                <dd>
                  <span className="num">{kwhPerHour.toFixed(1)}</span> kWh/h
                </dd>
              </dl>
              <div className="mono" style={note}>
                These three rates are site defaults, not readings from a meter or an invoice. Every cost
                and carbon figure on this screen is the load above multiplied by them, so a site with a
                different contract, a PPA or on-site generation will get different answers from the same
                plant.
              </div>
            </div>
          </Panel>
        </div>

        {/* ---- composition ---- */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "var(--s-3)" }}>
          <Panel label="Load composition — consumers">
            {composition.length === 0 ? (
              <Empty>
                No consumer is reporting power. Nothing here is zero — it is unmeasured, and the
                composition cannot be drawn from it.
              </Empty>
            ) : (
              <div className="stack">
                <StackedBar segments={composition} height={10} />
                <BarChart
                  bars={composition.map((s) => ({
                    id: s.id,
                    label: s.label,
                    value: s.value,
                    color: s.color,
                  }))}
                  unit="kW"
                  precision={1}
                />
                <div className="mono" style={note}>
                  <span className="num">{compositionTotal.toFixed(1)}</span> kW across{" "}
                  <span className="num">{composition.length}</span> kind
                  {composition.length === 1 ? "" : "s"}. {SWITCHGEAR_NOTE}
                </div>
              </div>
            )}
          </Panel>

          <Panel label="Distribution — measured, not summed">
            {switchgear.total === 0 ? (
              <Empty>No switchgear carries a power binding.</Empty>
            ) : (
              <div className="stack">
                <dl className="kv">
                  <dt>Measured</dt>
                  <dd>
                    <span className="num">{switchgear.reporting > 0 ? switchgear.kw.toFixed(1) : "—"}</span>
                    {switchgear.reporting > 0 && " kW"}
                  </dd>
                  <dt>Reporting</dt>
                  <dd>
                    <span className="num">
                      {switchgear.reporting}/{switchgear.total}
                    </span>{" "}
                    {KIND_META.switchgear.plural.toLowerCase()}
                  </dd>
                  <dt>Consumers</dt>
                  <dd>
                    <span className="num">{energy.totalKw.toFixed(1)}</span> kW
                  </dd>
                </dl>
                <div className="mono" style={note}>
                  {SWITCHGEAR_NOTE} It is shown here as an independent measurement of the same power: the
                  two figures above should track each other, and a persistent gap between them is a
                  metering fault worth chasing rather than a load that appeared from nowhere.
                </div>
              </div>
            )}
          </Panel>
        </div>

        {/* ---- per-unit metering ---- */}
        <Panel
          label="Per-unit metering"
          actions={
            <Chip active onClick={() => toggleSort(sort.key)}>
              {sort.dir === "asc" ? "Ascending" : "Descending"}
            </Chip>
          }
          flush
        >
          {sorted.length === 0 ? (
            <Empty>No equipment carries a power or energy binding.</Empty>
          ) : (
            <div className="tbl-wrap" style={{ border: 0, maxHeight: 420 }}>
              <table className="tbl">
                <thead>
                  <tr>
                    <th style={{ width: 24 }}>
                      <span className="sr">Status</span>
                    </th>
                    {sortHead("equip", "Equipment")}
                    {sortHead("kind", "Kind")}
                    {sortHead("kw", "Power now", true)}
                    {sortHead("kwh", "Energy total", true)}
                    <th>Power, 5 min</th>
                    <th style={{ minWidth: 110 }}>Share of load</th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((r) => {
                    // One denominator for every row: the consumer load derived
                    // above. Switchgear rows measure that same power, so this
                    // column deliberately does not sum to 100 %.
                    const share =
                      r.kw !== undefined && energy.totalKw > 0 ? r.kw / energy.totalKw : undefined;
                    return (
                      <tr key={r.equip.equipId}>
                        <td>
                          <StatusGlyph status={r.status} />
                        </td>
                        <td className="is-strong">{r.equip.equipId}</td>
                        <td>
                          {KIND_META[r.equip.kind].label}
                          {!r.inPue && (
                            <span style={{ color: "var(--ink-3)" }}> · outside PUE</span>
                          )}
                        </td>
                        <td className="is-num num">{formatReading("power", r.kw ?? null)}</td>
                        <td className="is-num num">{formatReading("energy", r.kwh ?? null)}</td>
                        <td>
                          {r.spark.length < 2 ? (
                            <span style={{ color: "var(--ink-3)" }}>collecting</span>
                          ) : (
                            <Sparkline
                              points={r.spark}
                              color={SERIES_VARS[0]}
                              ariaLabel={`${r.equip.equipId} power over the last five minutes`}
                            />
                          )}
                        </td>
                        <td>
                          {share === undefined ? (
                            <span style={{ color: "var(--ink-3)" }}>—</span>
                          ) : (
                            <span className="row" style={{ gap: "var(--s-2)" }}>
                              <span className="num" style={{ minWidth: 34, textAlign: "right" }}>
                                {(share * 100).toFixed(1)}%
                              </span>
                              <span style={{ flex: 1 }}>
                                <Meter value={share} />
                              </span>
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
          <div className="mono" style={{ ...note, padding: "var(--s-3) var(--s-4)" }}>
            {ROLE_META.power.label} in {ROLE_META.power.unit}, {ROLE_META.energy.label.toLowerCase()} in{" "}
            {ROLE_META.energy.unit}. A dash is an absent reading, never an idle machine. Share is against
            the <span className="num">{energy.totalKw.toFixed(1)}</span> kW consumer load, so rows marked
            "outside PUE" are measuring that same power from the supply side and the column will exceed
            100 %.
          </div>
        </Panel>
      </div>
    </Module>
  );
}
