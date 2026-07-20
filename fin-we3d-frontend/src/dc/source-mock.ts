// Seeded mock source: reproducible in tests, and scripted so the warn and
// alarm paths are reachable on a fixed schedule instead of by luck.
import type { PointSource, Sample } from "./source";

const EXCURSION_WARN_MS = 20_000;
const EXCURSION_ALARM_MS = 40_000;
const DEFAULT_INTERVAL_MS = 1_000; // 1 Hz — the cadence FIN will provide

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

//! Inlet temperature for rack `refIndex` at `elapsedMs` since the source
//! started. Pure: same inputs always give the same value, so the whole
//! schedule is testable without timers.
//!
//! Base 20.0–24.9 °C spread across racks, ±0.8 °C drift that re-rolls once a
//! second, plus a scripted excursion on rack 0 only: +9 °C at 20 s (into the
//! warn band) and +14 °C at 40 s (into alarm). The drift is deliberately
//! narrower than each band's margin, so a band is never straddled.
export function mockValueAt(refIndex: number, elapsedMs: number, seed: number): number {
  const base = 20 + refIndex * 0.7;
  const second = Math.floor(elapsedMs / 1000);
  const drift = (mulberry32(seed + refIndex * 1_000_003 + second)() - 0.5) * 1.6;
  let excursion = 0;
  if (refIndex === 0) {
    if (elapsedMs >= EXCURSION_ALARM_MS) excursion = 14;
    else if (elapsedMs >= EXCURSION_WARN_MS) excursion = 9;
  }
  return Math.round((base + drift + excursion) * 10) / 10;
}

//! A PointSource that ticks `mockValueAt` for each subscribed ref. Ref order
//! determines rack index, so the excursion always lands on the first ref.
export function createMockSource(opts: { seed?: number; intervalMs?: number } = {}): PointSource {
  const seed = opts.seed ?? 1;
  const intervalMs = opts.intervalMs ?? DEFAULT_INTERVAL_MS;
  // One epoch per source, not per subscription: a resubscribe (StrictMode's
  // double-invoked effects, HMR, remount) must not restart the schedule.
  const started = Date.now();
  return {
    subscribe(refs, cb) {
      const tick = () => {
        const now = Date.now();
        const updates = new Map<string, Sample>();
        refs.forEach((ref, i) => {
          updates.set(ref, { value: mockValueAt(i, now - started, seed), ts: now, ok: true });
        });
        cb(updates);
      };
      tick(); // emit immediately so the UI is never blank for a whole interval
      const timer = setInterval(tick, intervalMs);
      return () => clearInterval(timer);
    },
  };
}
