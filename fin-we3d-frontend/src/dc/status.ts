// Pure status derivation. The rule that shapes everything here: missing data
// must never look like good data — a dead point is `stale` (with its age
// shown), an unbound role is `unknown`, and neither is ever rendered as 0.
import type { PointRole, Thresholds } from "./contract";
import { ROLE_META } from "./contract";
import type { Sample } from "./source";

export type Status = "ok" | "warn" | "alarm" | "stale" | "unknown";

//! Five missed samples at the 1 Hz cadence.
export const DEFAULT_STALE_AFTER_MS = 5_000;

//! Badge ranking only. The detail drawer shows every role's own state and the
//! roll-up counts stale/unknown separately, so neither hides behind a warn.
export const STATUS_SEVERITY: Record<Status, number> = {
  alarm: 4,
  warn: 3,
  stale: 2,
  unknown: 1,
  ok: 0,
};

//! Staleness is checked before the value: a reading we can no longer trust
//! must not be reported as an alarm we would act on.
//! Deliberate: a non-numeric value (boolean/string) with no applicable
//! thresholds always reads `ok` once fresh — e.g. a `bool` role like
//! `runState` cannot presently alarm. That is known, not accidental.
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
  const isAlarmOrWarn = status === "alarm" || status === "warn";

  if (status === "unknown") return `${meta.label} is not bound to a point`;

  // No usable value, full stop — nothing was ever read, or the point read a
  // null value. Handled once, before any branch below tries to interpolate
  // a value: an alarm/warn must still read as one (never indistinguishable
  // from a healthy point), everything else just says there's no reading.
  if (!sample || sample.value === null) {
    return isAlarmOrWarn ? `${meta.label} — ${status}` : `${meta.label} has no reading`;
  }

  // The last read failed — whatever value is on record can't be trusted, so
  // no branch below may do a confident threshold comparison against it.
  if (!sample.ok) {
    return isAlarmOrWarn
      ? `${meta.label} last read failed — ${status}`
      : `${meta.label} last read failed`;
  }

  // From here on, a usable value is guaranteed: sample exists, sample.value
  // is non-null, and the read succeeded.
  if (status === "stale") {
    const age = Math.round((now - sample.ts) / 1000);
    return `${meta.label} last updated ${age} s ago`;
  }

  const v = sample.value;
  if (isAlarmOrWarn) {
    const isAlarm = status === "alarm";
    const limitLabel = isAlarm ? "alarm limit" : "recommended limit";
    const hi = isAlarm ? thresholds?.alarmHi : thresholds?.warnHi;
    const lo = isAlarm ? thresholds?.alarmLo : thresholds?.warnLo;
    if (typeof v === "number") {
      if (hi !== undefined && v > hi) {
        return `${meta.label} ${v}${unit} above ${hi}${unit} ${limitLabel}`;
      }
      if (lo !== undefined && v < lo) {
        return `${meta.label} ${v}${unit} below ${lo}${unit} ${limitLabel}`;
      }
    }
    // No specific bound can be named — the bound that would explain it is
    // missing, thresholds are absent, or the value isn't numeric. Still say
    // the value and the severity: an alarm must never read as ok.
    const parts: string[] = [meta.label, typeof v === "number" ? `${v}${unit}` : String(v)];
    parts.push(`— ${status}`);
    return parts.join(" ");
  }

  if (thresholds?.warnLo !== undefined && thresholds.warnHi !== undefined) {
    return `${meta.label} ${v}${unit} within ${thresholds.warnLo}–${thresholds.warnHi}${unit}`;
  }
  return `${meta.label} ${v}${unit}`;
}
