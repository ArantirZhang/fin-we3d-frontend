// Plant-wide mock source. Drives every point role the contract declares, at
// values that sit where a real datacenter's would, with scripted excursions so
// the warn and alarm paths are reachable on a schedule instead of by luck.
//
// Refs carry their own meaning: `@mock:<equipId>:<role>`. Parsing the ref
// rather than threading the model through here keeps this a pure function of
// (ref, elapsed, seed) — which is what makes the whole plant reproducible in
// tests and identical across reloads during a demo.
import type { PointRole } from "./contract";
import { ROLE_META } from "./contract";
import type { PointSource, Sample } from "./source";

const DEFAULT_INTERVAL_MS = 1_000;

// mulberry32: small, fast, fully determined by its seed.
function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Stable per-ref hash, so a ref's baseline doesn't shift between runs or
// depend on its position in the subscription list.
function hashRef(ref: string): number {
  let h = 2166136261;
  for (let i = 0; i < ref.length; i++) {
    h ^= ref.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 100000;
}

export type ParsedRef = { equipId: string; role: PointRole };

//! Split a mock ref into its equip and role. Returns `undefined` for anything
//! that is not a mock ref — the source emits nothing for those rather than
//! guessing a value, so an unrecognised ref shows as `unknown` in the UI
//! instead of silently becoming plausible data.
export function parseRef(ref: string): ParsedRef | undefined {
  const parts = ref.split(":");
  if (parts.length !== 3 || parts[0] !== "@mock") return undefined;
  const role = parts[2] as PointRole;
  if (!Object.hasOwn(ROLE_META, role)) return undefined;
  return { equipId: parts[1]!, role };
}

// Resting band per role: [centre, ±spread]. Chosen so that the contract's
// default thresholds sit outside normal operation — a plant that alarms on
// its own baseline teaches operators to ignore alarms.
const BANDS: Record<PointRole, { centre: number; spread: number }> = {
  inletTemp: { centre: 22.5, spread: 2.2 },
  outletTemp: { centre: 34, spread: 3 },
  power: { centre: 6.4, spread: 1.8 },
  runState: { centre: 1, spread: 0 },
  energy: { centre: 48_000, spread: 12_000 },
  setpoint: { centre: 22, spread: 1 },
  valvePos: { centre: 58, spread: 22 },
  humidity: { centre: 44, spread: 8 },
  airflow: { centre: 3_200, spread: 900 },
  pressure: { centre: 26, spread: 8 },
  current: { centre: 88, spread: 26 },
  voltage: { centre: 402, spread: 6 },
  loadPct: { centre: 62, spread: 18 },
  runHours: { centre: 21_400, spread: 9_000 },
  filterDp: { centre: 96, spread: 44 },
};

//! A scripted excursion: which ref, which band it climbs into, and when.
export type Excursion = { ref: string; warnAtMs: number; alarmAtMs: number; delta: number };

//! The default demo script. Three independent excursions on three different
//! kinds, staggered so the alarm console fills over the first minute rather
//! than all at once — which is what makes the console's sort order and
//! recurrence counting visible in a demo.
export const DEFAULT_EXCURSIONS: Excursion[] = [
  { ref: "@mock:rack-01:inletTemp", warnAtMs: 20_000, alarmAtMs: 40_000, delta: 12 },
  // delta 45, not 34. loadPct rests near 62 and warns at 80 / alarms at 92,
  // and the warn step applies only 55 % of delta — at 34 the warn step landed
  // around 80.7 (inside the drift band, so often below the limit) and the
  // alarm step topped out near 92, meaning this excursion could sit in its
  // warn window without ever registering as warn. A scripted excursion that
  // does not reliably cross its own thresholds is worse than no excursion:
  // the demo silently loses a third of its alarm traffic.
  { ref: "@mock:chiller-02:loadPct", warnAtMs: 35_000, alarmAtMs: 65_000, delta: 45 },
  { ref: "@mock:swgr-07:voltage", warnAtMs: 50_000, alarmAtMs: 80_000, delta: 42 },
];

//! Value for `ref` at `elapsedMs`. Pure — same inputs always give the same
//! value, so the whole plant's schedule is testable without timers.
export function plantValueAt(
  ref: string,
  elapsedMs: number,
  seed: number,
  excursions: Excursion[] = DEFAULT_EXCURSIONS,
): number | boolean | null {
  const parsed = parseRef(ref);
  if (!parsed) return null;
  const { role } = parsed;

  if (ROLE_META[role].type === "bool") {
    // Run states are stable, not random — a chiller that flickers on and off
    // every second is not a plant, it's noise. Derive from the ref hash so a
    // deterministic minority sit stopped.
    return hashRef(ref) % 11 !== 0;
  }

  const band = BANDS[role];
  const h = hashRef(ref);
  // Per-ref baseline offset, stable for the life of the ref.
  const offset = ((h % 1000) / 1000 - 0.5) * band.spread;
  const second = Math.floor(elapsedMs / 1000);
  // Drift re-rolls once a second, deliberately narrower than the margin to
  // the nearest threshold so a resting point never straddles a band edge.
  const drift = (mulberry32(seed + h + second)() - 0.5) * band.spread * 0.35;

  // Monotonic roles accumulate rather than oscillate — an energy meter that
  // goes down is a broken energy meter.
  if (role === "energy" || role === "runHours") {
    const rate = role === "energy" ? 0.0009 : 0.00000028;
    return round(band.centre + offset + elapsedMs * rate * (1 + (h % 100) / 400), role);
  }

  let value = band.centre + offset + drift;

  for (const ex of excursions) {
    if (ex.ref !== ref) continue;
    if (elapsedMs >= ex.alarmAtMs) value += ex.delta;
    else if (elapsedMs >= ex.warnAtMs) value += ex.delta * 0.55;
  }

  return round(value, role);
}

function round(value: number, role: PointRole): number {
  const digits = ROLE_META[role].precision ?? 1;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

//! A PointSource covering the whole plant. Ref order is irrelevant here —
//! unlike the rack-only mock, excursions are keyed by ref name, so adding or
//! reordering equipment cannot move the scripted alarm onto a different unit.
export function createPlantSource(
  opts: { seed?: number; intervalMs?: number; excursions?: Excursion[] } = {},
): PointSource {
  const seed = opts.seed ?? 1;
  const intervalMs = opts.intervalMs ?? DEFAULT_INTERVAL_MS;
  const excursions = opts.excursions ?? DEFAULT_EXCURSIONS;

  return {
    subscribe(refs, cb) {
      const started = Date.now();
      const tick = () => {
        const now = Date.now();
        const updates = new Map<string, Sample>();
        for (const ref of refs) {
          const value = plantValueAt(ref, now - started, seed, excursions);
          // An unparseable ref yields no sample at all rather than a null
          // one — `unknown` (nothing ever arrived) is the honest status for
          // a ref this source does not serve, and is distinct from `stale`.
          if (value === null) continue;
          updates.set(ref, { value, ts: now, ok: true });
        }
        if (updates.size > 0) cb(updates);
      };
      tick();
      const timer = setInterval(tick, intervalMs);
      return () => clearInterval(timer);
    },
  };
}
