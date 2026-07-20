// Pure status derivation. The rule that shapes everything here: missing data
// must never look like good data — a dead point is `stale` (with its age
// shown), an unbound role is `unknown`, and neither is ever rendered as 0.
import type { PointRole, Thresholds } from "./contract";
import { ROLE_META } from "./contract";
import type { Sample } from "./source";

export type Status = "ok" | "warn" | "alarm" | "stale" | "unknown";

//! Five missed samples at the 1 Hz cadence.
export const DEFAULT_STALE_AFTER_MS = 5_000;

// Badge ranking only. The detail drawer shows every role's own state and the
// roll-up counts stale/unknown separately, so neither hides behind a warn.
export const STATUS_SEVERITY: Record<Status, number> = {
  alarm: 4,
  warn: 3,
  stale: 2,
  unknown: 1,
  ok: 0,
};

//! Staleness is checked before the value: a reading we can no longer trust
//! must not be reported as an alarm we would act on.
export function statusForSample(
  sample: Sample | undefined,
  thresholds: Thresholds | undefined,
  now: number,
  staleAfterMs: number = DEFAULT_STALE_AFTER_MS,
): Status {
  if (!sample || sample.value === null) return "unknown";
  if (!sample.ok) return "stale";
  if (now - sample.ts >= staleAfterMs) return "stale";
  if (typeof sample.value !== "number" || !thresholds) return "ok";

  const v = sample.value;
  const { alarmLo, warnLo, warnHi, alarmHi } = thresholds;
  if (alarmLo !== undefined && v < alarmLo) return "alarm";
  if (alarmHi !== undefined && v > alarmHi) return "alarm";
  if (warnLo !== undefined && v < warnLo) return "warn";
  if (warnHi !== undefined && v > warnHi) return "warn";
  return "ok";
}

//! Worst of a set, for an equip's single badge. Empty means nothing is bound.
export function worstStatus(list: Status[]): Status {
  if (list.length === 0) return "unknown";
  return list.reduce((a, b) => (STATUS_SEVERITY[b] > STATUS_SEVERITY[a] ? b : a));
}

//! Why this status, in words. A red dot does not tell an operator what to do.
//! `now` is a parameter rather than a Date.now() call so the sentence is
//! deterministic and testable.
export function explainStatus(
  role: PointRole,
  sample: Sample | undefined,
  thresholds: Thresholds | undefined,
  status: Status,
  now: number,
): string {
  const meta = ROLE_META[role];
  const unit = meta.unit ? ` ${meta.unit}` : "";

  if (status === "unknown") return `${meta.label} is not bound to a point`;
  if (status === "stale") {
    const age = sample ? Math.round((now - sample.ts) / 1000) : 0;
    return `${meta.label} last updated ${age} s ago`;
  }

  const v = sample?.value;
  if (status === "alarm" && typeof v === "number" && thresholds) {
    if (thresholds.alarmHi !== undefined && v > thresholds.alarmHi) {
      return `${meta.label} ${v}${unit} above ${thresholds.alarmHi}${unit} alarm limit`;
    }
    return `${meta.label} ${v}${unit} below ${thresholds.alarmLo}${unit} alarm limit`;
  }
  if (status === "warn" && typeof v === "number" && thresholds) {
    if (thresholds.warnHi !== undefined && v > thresholds.warnHi) {
      return `${meta.label} ${v}${unit} above ${thresholds.warnHi}${unit} recommended limit`;
    }
    return `${meta.label} ${v}${unit} below ${thresholds.warnLo}${unit} recommended limit`;
  }
  if (thresholds?.warnLo !== undefined && thresholds.warnHi !== undefined) {
    return `${meta.label} ${v}${unit} within ${thresholds.warnLo}–${thresholds.warnHi}${unit}`;
  }
  return `${meta.label} ${v}${unit}`;
}
