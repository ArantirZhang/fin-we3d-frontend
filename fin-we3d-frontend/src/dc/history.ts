// Bounded in-memory history per point ref. Pure data structure — no React, no
// timers. Trends read from this; nothing else may.
//
// A ring buffer rather than an array because this fills at 1 Hz per ref across
// ~200 refs and runs for the length of a demo or a shift. An unbounded array
// is a memory leak with a chart attached to it.
import type { Sample } from "./source";

export type HistoryPoint = { t: number; v: number };

//! Capacity is per-ref. 900 points at 1 Hz is 15 minutes of history, which
//! covers every range the Trends module offers without re-fetching.
export const DEFAULT_CAPACITY = 900;

export type History = {
  push(ref: string, sample: Sample): void;
  //! Points for one ref, oldest-first, optionally windowed to the last
  //! `sinceMs`. Returns a fresh array — callers may sort or slice it freely.
  series(ref: string, sinceMs?: number, now?: number): HistoryPoint[];
  //! Newest value per ref without materialising the whole series.
  latest(ref: string): HistoryPoint | undefined;
  refs(): string[];
  clear(): void;
};

type Ring = {
  t: Float64Array;
  v: Float64Array;
  //! Index of the next write. The buffer is full once `count === capacity`,
  //! after which `head` wraps and the oldest point is overwritten.
  head: number;
  count: number;
};

function makeRing(capacity: number): Ring {
  return { t: new Float64Array(capacity), v: new Float64Array(capacity), head: 0, count: 0 };
}

export function createHistory(capacity: number = DEFAULT_CAPACITY): History {
  const rings = new Map<string, Ring>();

  return {
    push(ref, sample) {
      // Only numeric, successful reads enter history. A failed read is not a
      // value and must never become a point on a chart — an operator reading
      // a trend line has no way to tell a real 0 from a dead sensor, so the
      // dead sensor simply leaves a gap.
      if (!sample.ok || typeof sample.value !== "number" || !Number.isFinite(sample.value)) return;
      let ring = rings.get(ref);
      if (!ring) {
        ring = makeRing(capacity);
        rings.set(ref, ring);
      }
      ring.t[ring.head] = sample.ts;
      ring.v[ring.head] = sample.value;
      ring.head = (ring.head + 1) % capacity;
      if (ring.count < capacity) ring.count += 1;
    },

    series(ref, sinceMs, now) {
      const ring = rings.get(ref);
      if (!ring || ring.count === 0) return [];
      const cutoff = sinceMs === undefined ? -Infinity : (now ?? Date.now()) - sinceMs;
      const out: HistoryPoint[] = [];
      // Walk oldest → newest. When full, the oldest sits at `head`.
      const start = ring.count === capacity ? ring.head : 0;
      for (let i = 0; i < ring.count; i++) {
        const idx = (start + i) % capacity;
        const t = ring.t[idx]!;
        if (t >= cutoff) out.push({ t, v: ring.v[idx]! });
      }
      return out;
    },

    latest(ref) {
      const ring = rings.get(ref);
      if (!ring || ring.count === 0) return undefined;
      const idx = (ring.head - 1 + capacity) % capacity;
      return { t: ring.t[idx]!, v: ring.v[idx]! };
    },

    refs() {
      return [...rings.keys()];
    },

    clear() {
      rings.clear();
    },
  };
}

//! Reduce a series to `buckets` time buckets for rendering, preserving the
//! extremes of each bucket rather than averaging them.
//!
//! Output length is between `buckets` and `2 × buckets` — a bucket emits both
//! its min and its max when they differ. That is the reduction working, not a
//! leak: "at most `buckets` points" would require discarding one extreme per
//! bucket, which is exactly the information this function exists to keep.
//!
//! Averaging is the wrong reduction for a BMS trend: a 200 ms spike to 40 °C
//! inside a 10 s bucket averages away to nothing, and the one event the
//! operator needed to see is the one the chart deletes. Min/max per bucket
//! keeps every excursion visible at any zoom level.
export function downsample(points: HistoryPoint[], buckets: number): HistoryPoint[] {
  if (buckets <= 0) return [];
  if (points.length <= buckets) return points;

  const out: HistoryPoint[] = [];
  const size = points.length / buckets;

  for (let b = 0; b < buckets; b++) {
    const lo = Math.floor(b * size);
    const hi = Math.min(points.length, Math.floor((b + 1) * size));
    if (hi <= lo) continue;

    let min = points[lo]!;
    let max = points[lo]!;
    for (let i = lo + 1; i < hi; i++) {
      const p = points[i]!;
      if (p.v < min.v) min = p;
      if (p.v > max.v) max = p;
    }
    // Emit in time order so the polyline never doubles back on itself.
    if (min.t <= max.t) {
      out.push(min);
      if (max !== min) out.push(max);
    } else {
      out.push(max);
      out.push(min);
    }
  }
  return out;
}

//! Min / max / mean / last over a series. `undefined` for an empty series —
//! never 0, which would render as a real reading.
export function summarise(
  points: HistoryPoint[],
): { min: number; max: number; mean: number; last: number } | undefined {
  if (points.length === 0) return undefined;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const p of points) {
    if (p.v < min) min = p.v;
    if (p.v > max) max = p.v;
    sum += p.v;
  }
  return { min, max, mean: sum / points.length, last: points[points.length - 1]!.v };
}
