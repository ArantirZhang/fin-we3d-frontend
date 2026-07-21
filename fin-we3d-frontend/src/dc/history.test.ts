import { describe, expect, test } from "bun:test";

import { createHistory, downsample, summarise } from "./history";
import type { HistoryPoint } from "./history";
import type { Sample } from "./source";

const T0 = 1_000_000;

const at = (value: Sample["value"], ts: number, ok = true): Sample => ({ value, ts, ok });

// A run of `n` samples one second apart, starting at T0.
const fill = (history: ReturnType<typeof createHistory>, ref: string, n: number, from = 0) => {
  for (let i = from; i < from + n; i++) history.push(ref, at(i, T0 + i * 1_000));
};

describe("push / series — the basics", () => {
  test("an unknown ref has an empty series and no latest, not a zero", () => {
    const h = createHistory(10);
    expect(h.series("nope")).toEqual([]);
    expect(h.latest("nope")).toBeUndefined();
  });

  test("points come back oldest-first, carrying their own timestamps", () => {
    const h = createHistory(10);
    fill(h, "a", 3);
    expect(h.series("a")).toEqual([
      { t: T0, v: 0 },
      { t: T0 + 1_000, v: 1 },
      { t: T0 + 2_000, v: 2 },
    ]);
  });

  test("refs are independent — one ref's points never appear in another's series", () => {
    const h = createHistory(10);
    h.push("a", at(1, T0));
    h.push("b", at(2, T0));
    expect(h.series("a")).toEqual([{ t: T0, v: 1 }]);
    expect(h.series("b")).toEqual([{ t: T0, v: 2 }]);
    expect(new Set(h.refs())).toEqual(new Set(["a", "b"]));
  });

  test("series hands back a fresh array each call — callers may sort or slice it", () => {
    const h = createHistory(10);
    fill(h, "a", 3);
    const first = h.series("a");
    expect(h.series("a")).not.toBe(first);
    first.length = 0;
    expect(h.series("a")).toHaveLength(3);
  });

  test("clear drops every ref", () => {
    const h = createHistory(10);
    fill(h, "a", 3);
    h.clear();
    expect(h.refs()).toEqual([]);
    expect(h.series("a")).toEqual([]);
    expect(h.latest("a")).toBeUndefined();
  });
});

describe("the ring wraps rather than growing", () => {
  test("at capacity the buffer holds the newest points and drops the oldest", () => {
    const h = createHistory(3);
    fill(h, "a", 5); // values 0..4
    expect(h.series("a").map((p) => p.v)).toEqual([2, 3, 4]);
  });

  test("exactly at capacity nothing has been dropped yet", () => {
    const h = createHistory(3);
    fill(h, "a", 3);
    expect(h.series("a").map((p) => p.v)).toEqual([0, 1, 2]);
  });

  test("one past capacity drops exactly one point, the oldest", () => {
    const h = createHistory(3);
    fill(h, "a", 4);
    expect(h.series("a").map((p) => p.v)).toEqual([1, 2, 3]);
  });

  test("the series stays oldest-first after wrapping, however many times it wraps", () => {
    const h = createHistory(4);
    fill(h, "a", 27);
    const s = h.series("a");
    expect(s.map((p) => p.v)).toEqual([23, 24, 25, 26]);
    for (let i = 1; i < s.length; i++) expect(s[i]!.t).toBeGreaterThan(s[i - 1]!.t);
  });

  test("the series never exceeds capacity no matter how long the shift runs", () => {
    const h = createHistory(5);
    fill(h, "a", 500);
    expect(h.series("a")).toHaveLength(5);
  });

  test("latest is the newest point, before and after a wrap", () => {
    const h = createHistory(3);
    fill(h, "a", 2);
    expect(h.latest("a")).toEqual({ t: T0 + 1_000, v: 1 });
    fill(h, "a", 5, 2); // values 2..6, wrapping twice
    expect(h.latest("a")).toEqual({ t: T0 + 6_000, v: 6 });
  });
});

describe("only trustworthy readings become points", () => {
  // A dead sensor leaves a gap. An operator reading a trend line has no way
  // to tell a real 0 from a failed read, so a failed read must not be drawn.
  test("a failed read is rejected — the chart shows a gap, not a zero", () => {
    const h = createHistory(10);
    h.push("a", at(22, T0));
    h.push("a", at(0, T0 + 1_000, false));
    h.push("a", at(24, T0 + 2_000));
    const s = h.series("a");
    expect(s).toHaveLength(2);
    expect(s.map((p) => p.v)).toEqual([22, 24]);
    expect(s.some((p) => p.t === T0 + 1_000)).toBe(false);
  });

  test("a failed read carrying a plausible value is still rejected", () => {
    const h = createHistory(10);
    h.push("a", at(22, T0, false));
    expect(h.series("a")).toEqual([]);
    expect(h.latest("a")).toBeUndefined();
  });

  test("a null value is rejected, and does not read as 0", () => {
    const h = createHistory(10);
    h.push("a", at(22, T0));
    h.push("a", at(null, T0 + 1_000));
    expect(h.series("a").map((p) => p.v)).toEqual([22]);
  });

  test("a boolean value is rejected — a run state is not a chart point", () => {
    const h = createHistory(10);
    h.push("a", at(true, T0));
    h.push("a", at(false, T0 + 1_000));
    expect(h.series("a")).toEqual([]);
  });

  test("a string value is rejected rather than coerced", () => {
    const h = createHistory(10);
    h.push("a", at("22.5", T0));
    expect(h.series("a")).toEqual([]);
  });

  test("NaN and both infinities are rejected, leaving a gap between good points", () => {
    const h = createHistory(10);
    h.push("a", at(22, T0));
    h.push("a", at(NaN, T0 + 1_000));
    h.push("a", at(Infinity, T0 + 2_000));
    h.push("a", at(-Infinity, T0 + 3_000));
    h.push("a", at(24, T0 + 4_000));
    const s = h.series("a");
    expect(s).toEqual([
      { t: T0, v: 22 },
      { t: T0 + 4_000, v: 24 },
    ]);
    expect(s.some((p) => Number.isNaN(p.v) || !Number.isFinite(p.v))).toBe(false);
  });

  test("a genuine 0 is a reading and is kept", () => {
    const h = createHistory(10);
    h.push("a", at(0, T0));
    expect(h.series("a")).toEqual([{ t: T0, v: 0 }]);
  });

  test("a ref that has only ever failed is not listed as a ref with history", () => {
    const h = createHistory(10);
    h.push("dead", at(null, T0, false));
    h.push("dead", at(NaN, T0 + 1_000));
    expect(h.refs()).toEqual([]);
    expect(h.latest("dead")).toBeUndefined();
  });

  test("a rejected sample does not consume a slot in the ring", () => {
    const h = createHistory(3);
    h.push("a", at(1, T0));
    h.push("a", at(NaN, T0 + 1_000));
    h.push("a", at(2, T0 + 2_000));
    h.push("a", at(3, T0 + 3_000));
    expect(h.series("a").map((p) => p.v)).toEqual([1, 2, 3]);
  });
});

describe("series windowing", () => {
  test("sinceMs keeps only points at or after the cutoff, boundary included", () => {
    const h = createHistory(10);
    h.push("a", at(1, T0 - 6_000));
    h.push("a", at(2, T0 - 5_000)); // exactly on the cutoff
    h.push("a", at(3, T0 - 4_999));
    expect(h.series("a", 5_000, T0).map((p) => p.v)).toEqual([2, 3]);
  });

  test("a window that excludes everything returns an empty series, not the last point", () => {
    const h = createHistory(10);
    fill(h, "a", 3);
    expect(h.series("a", 1_000, T0 + 100_000)).toEqual([]);
  });

  test("omitting sinceMs returns the whole buffer regardless of age", () => {
    const h = createHistory(10);
    h.push("a", at(1, 0));
    h.push("a", at(2, T0));
    expect(h.series("a").map((p) => p.v)).toEqual([1, 2]);
  });

  test("windowing survives a wrap and still comes back oldest-first", () => {
    const h = createHistory(4);
    fill(h, "a", 10); // values 6..9 survive, at T0+6s..T0+9s
    expect(h.series("a", 2_500, T0 + 9_000).map((p) => p.v)).toEqual([7, 8, 9]);
  });

  test("without an explicit now the window is measured against the wall clock", () => {
    const h = createHistory(10);
    const now = Date.now();
    h.push("a", at(1, now - 60_000));
    h.push("a", at(2, now - 500));
    expect(h.series("a", 5_000).map((p) => p.v)).toEqual([2]);
  });
});

describe("downsample — extremes survive, averages would not", () => {
  const flat = (n: number, v = 20): HistoryPoint[] =>
    Array.from({ length: n }, (_, i) => ({ t: T0 + i * 1_000, v }));

  test("a one-sample spike survives a hard downsample", () => {
    const points = flat(100);
    points[50] = { t: T0 + 50_000, v: 40 };
    const out = downsample(points, 4);
    // Averaging a 25-point bucket would render this as 20.8 — the one event
    // the operator needed to see would be the one the chart deleted.
    expect(out).toContainEqual({ t: T0 + 50_000, v: 40 });
    expect(Math.max(...out.map((p) => p.v))).toBe(40);
  });

  test("a one-sample dip survives too", () => {
    const points = flat(100);
    points[13] = { t: T0 + 13_000, v: 5 };
    const out = downsample(points, 4);
    expect(out).toContainEqual({ t: T0 + 13_000, v: 5 });
    expect(Math.min(...out.map((p) => p.v))).toBe(5);
  });

  test("a spike and a dip in the same bucket both survive", () => {
    const points = flat(40);
    points[3] = { t: T0 + 3_000, v: 40 };
    points[7] = { t: T0 + 7_000, v: 5 };
    const out = downsample(points, 4);
    expect(out).toContainEqual({ t: T0 + 3_000, v: 40 });
    expect(out).toContainEqual({ t: T0 + 7_000, v: 5 });
  });

  test("the extremes of the whole series are always present in the output", () => {
    const points: HistoryPoint[] = Array.from({ length: 900 }, (_, i) => ({
      t: T0 + i * 1_000,
      v: 20 + Math.sin(i / 7) * 3,
    }));
    const out = downsample(points, 30);
    const all = points.map((p) => p.v);
    expect(Math.max(...out.map((p) => p.v))).toBe(Math.max(...all));
    expect(Math.min(...out.map((p) => p.v))).toBe(Math.min(...all));
  });

  test("output is in time order, so the polyline never doubles back", () => {
    const points: HistoryPoint[] = Array.from({ length: 200 }, (_, i) => ({
      t: T0 + i * 1_000,
      // Alternating saw so min and max land on both sides of each bucket.
      v: i % 2 === 0 ? 10 + (i % 17) : 30 - (i % 13),
    }));
    const out = downsample(points, 8);
    for (let i = 1; i < out.length; i++) {
      expect(out[i]!.t, `point ${i} goes backwards in time`).toBeGreaterThanOrEqual(out[i - 1]!.t);
    }
  });

  test("output is in time order even when every bucket's max precedes its min", () => {
    const points: HistoryPoint[] = Array.from({ length: 100 }, (_, i) => ({
      t: T0 + i * 1_000,
      v: 100 - i, // strictly falling: max is always first, min always last
    }));
    const out = downsample(points, 5);
    for (let i = 1; i < out.length; i++) {
      expect(out[i]!.t).toBeGreaterThan(out[i - 1]!.t);
    }
  });

  test("a series already short enough comes back unchanged", () => {
    const points = flat(5);
    expect(downsample(points, 5)).toEqual(points);
    expect(downsample(points, 50)).toEqual(points);
  });

  test("an empty series downsamples to nothing", () => {
    expect(downsample([], 10)).toEqual([]);
  });

  test("a non-positive bucket count yields nothing rather than dividing by zero", () => {
    expect(downsample(flat(100), 0)).toEqual([]);
    expect(downsample(flat(100), -3)).toEqual([]);
  });

  test("each bucket contributes its min and its max, so the output is bounded at 2x buckets", () => {
    // The doc line says "at most `buckets` points"; the min/max reduction it
    // then describes emits up to two per bucket. Two per bucket is the point
    // of the reduction — this pins the real bound.
    const out = downsample(flat(1_000, 20).map((p, i) => ({ ...p, v: i % 2 ? 20 : 24 })), 10);
    expect(out.length).toBeLessThanOrEqual(20);
    expect(out.length).toBeGreaterThanOrEqual(10);
  });

  test("a flat series collapses to one point per bucket, not two identical ones", () => {
    const out = downsample(flat(100), 10);
    expect(out).toHaveLength(10);
  });
});

describe("summarise", () => {
  test("an empty series has no summary at all — never a zero-filled object", () => {
    expect(summarise([])).toBeUndefined();
  });

  test("min, max, mean and last over a series", () => {
    const points: HistoryPoint[] = [
      { t: T0, v: 10 },
      { t: T0 + 1_000, v: 30 },
      { t: T0 + 2_000, v: 20 },
    ];
    expect(summarise(points)).toEqual({ min: 10, max: 30, mean: 20, last: 20 });
  });

  test("a single point summarises to itself", () => {
    expect(summarise([{ t: T0, v: 22.5 }])).toEqual({
      min: 22.5,
      max: 22.5,
      mean: 22.5,
      last: 22.5,
    });
  });

  test("a series entirely below zero reports its own bounds, never 0", () => {
    const points: HistoryPoint[] = [
      { t: T0, v: -5 },
      { t: T0 + 1_000, v: -15 },
    ];
    expect(summarise(points)).toEqual({ min: -15, max: -5, mean: -10, last: -15 });
  });

  test("last is the final point in the array, not the largest", () => {
    const points: HistoryPoint[] = [
      { t: T0, v: 90 },
      { t: T0 + 1_000, v: 1 },
    ];
    expect(summarise(points)!.last).toBe(1);
  });

  test("summarising a stored series agrees with the series itself", () => {
    const h = createHistory(10);
    h.push("a", at(18, T0));
    h.push("a", at(27, T0 + 1_000));
    h.push("a", at(null, T0 + 2_000)); // rejected, must not drag the mean
    h.push("a", at(21, T0 + 3_000));
    expect(summarise(h.series("a"))).toEqual({ min: 18, max: 27, mean: 22, last: 21 });
  });
});
