// Chart primitives. Hand-built SVG rather than a charting library: the mark
// specs here (2px lines, threshold bands, tabular tooltips, a three-series
// cap) are specific enough that configuring a general-purpose library to obey
// them costs more than drawing them.
//
// Rules these components enforce, from the project's visualization standard:
//   - Never a dual y-axis. Two measures of different scale get two charts.
//   - Series colours come from --series-1..3 and are assigned in fixed order.
//     They are validated all-pairs for protanopia/deuteranopia/tritanopia and
//     are deliberately disjoint from the status palette, so a trend line can
//     never be read as a plant state.
//   - Three series maximum. Past three, use small multiples.
//   - Every chart with >=2 series carries a legend; identity is never colour
//     alone.
//   - Line and area charts ship a crosshair + tooltip by default.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { HistoryPoint } from "../dc/history";
import type { Thresholds } from "../dc/contract";

export const SERIES_VARS = ["var(--series-1)", "var(--series-2)", "var(--series-3)"] as const;
export const MAX_SERIES = SERIES_VARS.length;

//! Measure a container so the SVG can use real pixel coordinates. Drawing
//! into a fixed viewBox and stretching it would distort text and mark
//! geometry; measuring keeps 2px meaning 2px at every container width.
export function useSize<T extends HTMLElement>(): [React.RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setSize((prev) =>
        Math.abs(prev.w - width) < 1 && Math.abs(prev.h - height) < 1
          ? prev
          : { w: width, h: height },
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return [ref, size];
}

export type Series = {
  id: string;
  label: string;
  points: HistoryPoint[];
  //! Overrides the fixed slot colour. Use only for single-series charts that
  //! want the accent; never to hand-pick colours for a multi-series chart,
  //! which is how a validated palette stops being validated.
  color?: string;
};

type Scale = { min: number; max: number };

function niceScale(min: number, max: number): Scale {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1 };
  if (min === max) return { min: min - 1, max: max + 1 };
  const pad = (max - min) * 0.12;
  return { min: min - pad, max: max + pad };
}

function fmt(n: number, digits = 1): string {
  return n.toFixed(digits);
}

function timeLabel(t: number): string {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

// ===========================================================================
// LineChart
// ===========================================================================

export type LineChartProps = {
  series: Series[];
  height?: number;
  unit?: string;
  //! Draws warn/alarm bands and dashed limit lines behind the data. This is
  //! what turns a generic trend into a BMS trend: the operator sees not just
  //! the value but how close it is to the edge of its envelope.
  thresholds?: Thresholds;
  precision?: number;
  //! Force the y-domain. Without it the domain follows the data, which is
  //! usually right for trends and wrong for small multiples that must share
  //! a scale to be comparable.
  domain?: Scale;
  ariaLabel?: string;
};

export function LineChart({
  series,
  height = 220,
  unit = "",
  thresholds,
  precision = 1,
  domain,
  ariaLabel,
}: LineChartProps) {
  const [ref, size] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<{ x: number; i: number } | null>(null);

  const shown = series.slice(0, MAX_SERIES);
  const dropped = series.length - shown.length;

  const pad = { top: 12, right: 14, bottom: 22, left: 46 };
  const w = Math.max(0, size.w - pad.left - pad.right);
  const h = Math.max(0, height - pad.top - pad.bottom);

  const { xs, ys } = useMemo(() => {
    let tMin = Infinity;
    let tMax = -Infinity;
    let vMin = Infinity;
    let vMax = -Infinity;
    for (const s of shown) {
      for (const p of s.points) {
        if (p.t < tMin) tMin = p.t;
        if (p.t > tMax) tMax = p.t;
        if (p.v < vMin) vMin = p.v;
        if (p.v > vMax) vMax = p.v;
      }
    }
    // Threshold lines must be inside the visible domain, or a chart whose
    // data never approaches its limit shows no limit at all and the operator
    // loses the context the bands exist to give.
    if (thresholds) {
      for (const b of [thresholds.alarmLo, thresholds.warnLo, thresholds.warnHi, thresholds.alarmHi]) {
        if (b === undefined) continue;
        if (b < vMin) vMin = b;
        if (b > vMax) vMax = b;
      }
    }
    return {
      xs: { min: tMin, max: tMax },
      ys: domain ?? niceScale(vMin, vMax),
    };
  }, [shown, thresholds, domain]);

  const hasData = Number.isFinite(xs.min) && Number.isFinite(xs.max) && w > 0;

  const sx = useCallback(
    (t: number) => (xs.max === xs.min ? 0 : ((t - xs.min) / (xs.max - xs.min)) * w),
    [xs, w],
  );
  const sy = useCallback(
    (v: number) => (ys.max === ys.min ? h / 2 : h - ((v - ys.min) / (ys.max - ys.min)) * h),
    [ys, h],
  );

  const ticks = useMemo(() => {
    const n = 4;
    return Array.from({ length: n + 1 }, (_, i) => ys.min + ((ys.max - ys.min) * i) / n);
  }, [ys]);

  const bandRect = (lo: number | undefined, hi: number | undefined) => {
    if (lo === undefined && hi === undefined) return null;
    const top = hi !== undefined ? sy(hi) : 0;
    const bottom = lo !== undefined ? sy(lo) : h;
    return { y: Math.min(top, bottom), height: Math.abs(bottom - top) };
  };

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!hasData || shown.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left - pad.left;
    if (x < 0 || x > w) {
      setHover(null);
      return;
    }
    const t = xs.min + (x / w) * (xs.max - xs.min);
    const pts = shown[0]!.points;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.abs(pts[i]!.t - t);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    setHover({ x, i: best });
  };

  const hoverPoint = hover && shown[0]?.points[hover.i];

  return (
    <div ref={ref} style={{ position: "relative", width: "100%" }}>
      <svg
        className="chart"
        width="100%"
        height={height}
        role="img"
        aria-label={ariaLabel ?? `Trend chart, ${shown.map((s) => s.label).join(", ")}`}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        <g transform={`translate(${pad.left},${pad.top})`}>
          {/* threshold bands, behind everything */}
          {thresholds &&
            (() => {
              const hiBand = bandRect(thresholds.warnHi, thresholds.alarmHi);
              const loBand = bandRect(thresholds.alarmLo, thresholds.warnLo);
              const hiAlarm = thresholds.alarmHi !== undefined ? { y: 0, height: sy(thresholds.alarmHi) } : null;
              const loAlarm =
                thresholds.alarmLo !== undefined
                  ? { y: sy(thresholds.alarmLo), height: h - sy(thresholds.alarmLo) }
                  : null;
              return (
                <>
                  {hiAlarm && hiAlarm.height > 0 && (
                    <rect className="chart-band-alarm" x={0} y={hiAlarm.y} width={w} height={hiAlarm.height} />
                  )}
                  {loAlarm && loAlarm.height > 0 && (
                    <rect className="chart-band-alarm" x={0} y={loAlarm.y} width={w} height={loAlarm.height} />
                  )}
                  {hiBand && hiBand.height > 0 && (
                    <rect className="chart-band-warn" x={0} y={hiBand.y} width={w} height={hiBand.height} />
                  )}
                  {loBand && loBand.height > 0 && (
                    <rect className="chart-band-warn" x={0} y={loBand.y} width={w} height={loBand.height} />
                  )}
                </>
              );
            })()}

          {/* y grid + labels */}
          {ticks.map((t, i) => (
            <g key={i}>
              <line className="chart-grid" x1={0} y1={sy(t)} x2={w} y2={sy(t)} />
              <text className="chart-label" x={-8} y={sy(t)} textAnchor="end" dominantBaseline="middle">
                {fmt(t, precision)}
              </text>
            </g>
          ))}

          {/* dashed limit lines */}
          {thresholds &&
            (["alarmLo", "warnLo", "warnHi", "alarmHi"] as const).map((k) => {
              const v = thresholds[k];
              if (v === undefined) return null;
              const alarm = k === "alarmLo" || k === "alarmHi";
              return (
                <line
                  key={k}
                  className={`chart-limit ${alarm ? "chart-limit-alarm" : "chart-limit-warn"}`}
                  x1={0}
                  y1={sy(v)}
                  x2={w}
                  y2={sy(v)}
                />
              );
            })}

          {/* x axis */}
          <line className="chart-axis" x1={0} y1={h} x2={w} y2={h} />

          {hasData &&
            shown.map((s, si) => {
              if (s.points.length === 0) return null;
              const color = s.color ?? SERIES_VARS[si]!;
              const d = s.points
                .map((p, i) => `${i === 0 ? "M" : "L"}${sx(p.t).toFixed(1)},${sy(p.v).toFixed(1)}`)
                .join(" ");
              const area =
                shown.length === 1
                  ? `${d} L${sx(s.points[s.points.length - 1]!.t).toFixed(1)},${h} L${sx(s.points[0]!.t).toFixed(1)},${h} Z`
                  : null;
              return (
                <g key={s.id}>
                  {area && <path className="chart-area" d={area} fill={color} />}
                  <path className="chart-line" d={d} stroke={color} />
                </g>
              );
            })}

          {/* crosshair */}
          {hover && hoverPoint && (
            <>
              <line className="chart-crosshair" x1={sx(hoverPoint.t)} y1={0} x2={sx(hoverPoint.t)} y2={h} />
              {shown.map((s, si) => {
                const p = s.points[hover.i];
                if (!p) return null;
                return (
                  <circle
                    key={s.id}
                    className="chart-dot"
                    cx={sx(p.t)}
                    cy={sy(p.v)}
                    r={3.5}
                    fill={s.color ?? SERIES_VARS[si]!}
                  />
                );
              })}
            </>
          )}

          {/* x labels: first and last only — a dense time axis is noise */}
          {hasData && (
            <>
              <text className="chart-label" x={0} y={h + 14}>
                {timeLabel(xs.min)}
              </text>
              <text className="chart-label" x={w} y={h + 14} textAnchor="end">
                {timeLabel(xs.max)}
              </text>
            </>
          )}
        </g>
      </svg>

      {hover && hoverPoint && (
        <div
          className="tip"
          style={{
            left: Math.min(Math.max(hover.x + pad.left + 12, 0), Math.max(size.w - 150, 0)),
            top: 8,
          }}
        >
          <div className="tip-row tip-label">{timeLabel(hoverPoint.t)}</div>
          {shown.map((s, si) => {
            const p = s.points[hover.i];
            if (!p) return null;
            return (
              <div className="tip-row" key={s.id}>
                <span
                  className="legend-swatch"
                  style={{ background: s.color ?? SERIES_VARS[si]! }}
                  aria-hidden="true"
                />
                <span className="tip-label">{s.label}</span>
                <span>
                  {fmt(p.v, precision)} {unit}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {shown.length >= 2 && (
        <div className="legend" style={{ marginTop: 8 }}>
          {shown.map((s, si) => (
            <span className="legend-item" key={s.id}>
              <span
                className="legend-swatch"
                style={{ background: s.color ?? SERIES_VARS[si]! }}
                aria-hidden="true"
              />
              {s.label}
            </span>
          ))}
          {dropped > 0 && <span style={{ color: "var(--ink-3)" }}>+{dropped} not shown</span>}
        </div>
      )}

      {!hasData && (
        <div className="empty" style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
          Waiting for data
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// Sparkline — inline, no axes, for table cells and the spine
// ===========================================================================

export function Sparkline({
  points,
  width = 72,
  height = 20,
  color = "var(--accent)",
  ariaLabel,
}: {
  points: HistoryPoint[];
  width?: number;
  height?: number;
  color?: string;
  ariaLabel?: string;
}) {
  if (points.length < 2) {
    return <svg className="spark" width={width} height={height} aria-hidden="true" />;
  }
  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    if (p.v < min) min = p.v;
    if (p.v > max) max = p.v;
  }
  const span = max - min || 1;
  const d = points
    .map((p, i) => {
      const x = (i / (points.length - 1)) * width;
      const y = height - ((p.v - min) / span) * height;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      className="spark"
      width={width}
      height={height}
      role={ariaLabel ? "img" : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : "true"}
    >
      <path className="spark-line" d={d} stroke={color} />
    </svg>
  );
}

// ===========================================================================
// BarChart — horizontal, categorical magnitude
// ===========================================================================

export type Bar = { id: string; label: string; value: number; color?: string; status?: string };

export function BarChart({
  bars,
  unit = "",
  precision = 1,
  max,
}: {
  bars: Bar[];
  unit?: string;
  precision?: number;
  max?: number;
}) {
  const peak = max ?? Math.max(1, ...bars.map((b) => b.value));
  return (
    <div className="stack" style={{ gap: "var(--s-2)" }}>
      {bars.map((b) => (
        <div key={b.id} style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 4 }}>
          <div className="row" style={{ gap: "var(--s-2)", minWidth: 0 }}>
            <span
              className="mono"
              style={{
                fontSize: "var(--t-tiny)",
                color: "var(--ink-2)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                flex: 1,
              }}
            >
              {b.label}
            </span>
            <span className="num" style={{ fontSize: "var(--t-small)", color: "var(--ink-1)" }}>
              {b.value.toFixed(precision)}
              <span style={{ color: "var(--ink-3)", marginLeft: 4 }}>{unit}</span>
            </span>
          </div>
          <div style={{ gridColumn: "1 / -1" }}>
            {/* 4px rounded data-end anchored to the baseline, per the mark spec */}
            <div className="meter" style={{ height: 6 }}>
              <div
                className="meter-fill"
                style={{
                  width: `${Math.min(100, (b.value / peak) * 100)}%`,
                  background: b.color ?? "var(--accent)",
                  borderRadius: "0 2px 2px 0",
                }}
              />
            </div>
          </div>
        </div>
      ))}
      {bars.length === 0 && <div className="empty">No contributing equipment</div>}
    </div>
  );
}

// ===========================================================================
// StackedBar — one-row composition (power mix, alarm mix)
// ===========================================================================

export function StackedBar({
  segments,
  height = 8,
}: {
  segments: { id: string; label: string; value: number; color: string }[];
  height?: number;
}) {
  const total = segments.reduce((a, s) => a + s.value, 0);
  if (total <= 0) return <div className="meter" style={{ height }} />;
  return (
    <div style={{ display: "flex", height, width: "100%", overflow: "hidden", gap: 2 }}>
      {segments.map((s) =>
        s.value <= 0 ? null : (
          <div
            key={s.id}
            style={{ width: `${(s.value / total) * 100}%`, background: s.color }}
            title={`${s.label}: ${s.value.toFixed(1)}`}
          />
        ),
      )}
    </div>
  );
}

// ===========================================================================
// Gauge — a single bounded reading (PUE, load %)
// ===========================================================================

export function Gauge({
  value,
  min,
  max,
  label,
  unit = "",
  precision = 2,
  bands,
}: {
  value: number | undefined;
  min: number;
  max: number;
  label: string;
  unit?: string;
  precision?: number;
  bands?: { upTo: number; color: string }[];
}) {
  const size = 120;
  const stroke = 8;
  const r = (size - stroke) / 2;
  const cx = size / 2;
  const cy = size / 2;
  // 240° sweep starting at 150° — an open-bottom dial, the instrument idiom.
  const start = 150;
  const sweep = 240;

  const polar = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  };
  const arc = (from: number, to: number) => {
    const a = polar(from);
    const b = polar(to);
    const large = to - from > 180 ? 1 : 0;
    return `M${a.x.toFixed(2)},${a.y.toFixed(2)} A${r},${r} 0 ${large} 1 ${b.x.toFixed(2)},${b.y.toFixed(2)}`;
  };

  const clamped = value === undefined ? undefined : Math.min(max, Math.max(min, value));
  const frac = clamped === undefined ? 0 : (clamped - min) / (max - min || 1);

  return (
    <div style={{ display: "grid", placeItems: "center", gap: 4 }}>
      <svg width={size} height={size * 0.78} viewBox={`0 0 ${size} ${size * 0.78}`} role="img" aria-label={`${label}: ${value === undefined ? "unavailable" : value.toFixed(precision)}`}>
        <path d={arc(start, start + sweep)} stroke="var(--line-1)" strokeWidth={stroke} fill="none" strokeLinecap="butt" />
        {bands?.map((b, i) => {
          const from = start + ((Math.max(min, bands[i - 1]?.upTo ?? min) - min) / (max - min)) * sweep;
          const to = start + ((Math.min(max, b.upTo) - min) / (max - min)) * sweep;
          if (to <= from) return null;
          return <path key={i} d={arc(from, to)} stroke={b.color} strokeWidth={2} fill="none" opacity={0.5} />;
        })}
        {clamped !== undefined && (
          <path
            d={arc(start, start + sweep * frac)}
            stroke="var(--accent)"
            strokeWidth={stroke}
            fill="none"
            strokeLinecap="butt"
          />
        )}
        <text
          x={cx}
          y={cy + 4}
          textAnchor="middle"
          className="num"
          style={{ fontSize: 22, fill: "var(--ink-1)" }}
        >
          {value === undefined ? "—" : value.toFixed(precision)}
        </text>
        <text x={cx} y={cy + 20} textAnchor="middle" className="chart-label">
          {unit}
        </text>
      </svg>
      <span className="cap">{label}</span>
    </div>
  );
}

//! Small multiples: a grid of one-series charts sharing a y-domain so they
//! are actually comparable. This is the answer to "plot 30 racks", not a
//! 30-colour line chart — which no palette can make readable.
export function SmallMultiples({
  series,
  unit = "",
  precision = 1,
  thresholds,
  columns = 4,
  onSelect,
}: {
  series: Series[];
  unit?: string;
  precision?: number;
  thresholds?: Thresholds;
  columns?: number;
  onSelect?: (id: string) => void;
}) {
  const domain = useMemo(() => {
    let min = Infinity;
    let max = -Infinity;
    for (const s of series) {
      for (const p of s.points) {
        if (p.v < min) min = p.v;
        if (p.v > max) max = p.v;
      }
    }
    if (thresholds) {
      for (const b of [thresholds.warnLo, thresholds.warnHi]) {
        if (b === undefined) continue;
        if (b < min) min = b;
        if (b > max) max = b;
      }
    }
    return niceScale(min, max);
  }, [series, thresholds]);

  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: "var(--s-3)" }}>
      {series.map((s) => {
        const last = s.points[s.points.length - 1];
        const body = (
          <>
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 2 }}>
              <span className="cap" style={{ letterSpacing: "0.16em" }}>{s.label}</span>
              <span className="num" style={{ fontSize: "var(--t-small)", color: "var(--ink-1)" }}>
                {last ? last.v.toFixed(precision) : "—"}
                <span style={{ color: "var(--ink-3)", marginLeft: 3 }}>{unit}</span>
              </span>
            </div>
            <LineChart
              series={[s]}
              height={70}
              unit={unit}
              precision={precision}
              domain={domain}
              ariaLabel={`${s.label} trend`}
            />
          </>
        );
        return onSelect ? (
          <button
            key={s.id}
            onClick={() => onSelect(s.id)}
            className="panel"
            style={{ padding: "var(--s-2)", textAlign: "left", cursor: "pointer", color: "inherit" }}
          >
            {body}
          </button>
        ) : (
          <div key={s.id} className="panel" style={{ padding: "var(--s-2)" }}>
            {body}
          </div>
        );
      })}
    </div>
  );
}
