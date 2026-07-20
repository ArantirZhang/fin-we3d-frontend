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
//! Three distinct "no usable value" cases, checked in this order, and never
//! collapsed into one another:
//!   - no sample at all -> `unknown`. Nothing has ever arrived: either
//!     unbound, or not yet polled. This is the configuration state.
//!   - the read failed (`ok === false`) -> `stale`, checked before the value
//!     is even looked at. A failed read is classified by its failure, not by
//!     whatever value it happens to carry (typically `null`, per source.ts).
//!     Getting this backwards is exactly what disables the outage banner:
//!     a total telemetry outage would misreport as "unbound", not "stale".
//!   - the read succeeded but carries no value (`ok === true`, `value ===
//!     null`) -> `stale`. A bound Haystack point with a null `curVal` is
//!     routine; the binding is fine, there is simply no current reading —
//!     not a configuration gap.
//! Deliberate: a non-numeric value (boolean/string) with no applicable
//! thresholds always reads `ok` once fresh — e.g. a `bool` role like
//! `runState` cannot presently alarm. That is known, not accidental.
export function statusForSample(
  sample: Sample | undefined,
  thresholds: Thresholds | undefined,
  now: number,
  staleAfterMs: number = DEFAULT_STALE_AFTER_MS,
): Status {
  if (!sample) return "unknown";
  if (!sample.ok) return "stale";
  if (sample.value === null) return "stale";
  if (now - sample.ts >= staleAfterMs) return "stale";
  // A non-finite number (NaN/Infinity) is not a reading — every threshold
  // comparison against it is `false`, so left unguarded it would fall
  // through to `ok`. Treat it the same as a null value: stale, not healthy.
  if (typeof sample.value === "number" && !Number.isFinite(sample.value)) return "stale";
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

//! Formats a bound point's raw reading for a value cell — the short text
//! beside a status glyph, not the explanatory sentence. Honest for
//! non-numeric values: a `bool`-typed role reads as On/Off, any other
//! non-numeric value (a string/enum point) renders as-is. "—" is reserved
//! for genuinely absent data — no sample, a `null` value, or
//! `status === "unknown"` — never for a value that merely isn't a number, or
//! this project's governing rule (missing data must never look like good
//! data) inverts itself.
export function formatReading(
  role: PointRole,
  sample: Sample | undefined,
  status: Status,
  unit: string,
): string {
  if (!sample || sample.value === null || status === "unknown") return "—";
  const v = sample.value;
  if (typeof v === "number") return Number.isFinite(v) ? `${v} ${unit}` : "—";
  return wordNonNumeric(role, v);
}

//! Words a non-numeric reading — a `bool` role as On/Off, anything else
//! (a string/enum point) as-is. Shared by `formatReading` and `explainStatus`
//! so the value cell and the explanatory sentence beneath it never disagree
//! about the same reading (a `bool` must not read "On" in one and "true" in
//! the other). Numeric formatting is each caller's own concern — they differ
//! in unit placement — so this only ever sees the non-numeric branch.
function wordNonNumeric(role: PointRole, value: boolean | string): string {
  if (ROLE_META[role].type === "bool") return value ? "On" : "Off";
  return String(value);
}

//! Why this status, in words. A red dot does not tell an operator what to do.
//! `now` is a parameter rather than a Date.now() call so the sentence is
//! deterministic and testable. `unit`, when supplied, overrides the role's
//! default unit — a point's unit can be overridden per-binding in config
//! (see model.ts), and the sentence must not disagree with whatever unit the
//! caller is already showing next to the value.
export function explainStatus(
  role: PointRole,
  sample: Sample | undefined,
  thresholds: Thresholds | undefined,
  status: Status,
  now: number,
  unitOverride?: string,
): string {
  const meta = ROLE_META[role];
  const roleUnit = unitOverride ?? meta.unit;
  const unit = roleUnit ? ` ${roleUnit}` : "";
  const isAlarmOrWarn = status === "alarm" || status === "warn";

  if (status === "unknown") return `${meta.label} is not bound to a point`;

  // The last read failed — whatever value is on record can't be trusted, so
  // no branch below may do a confident threshold comparison against it.
  // Checked before the "no usable value" branch below: a failed read is
  // classified by its failure, not by whatever value (typically `null`, per
  // source.ts) it happens to carry.
  if (sample && !sample.ok) {
    return isAlarmOrWarn
      ? `${meta.label} last read failed — ${status}`
      : `${meta.label} last read failed`;
  }

  // No usable value, full stop — nothing was ever read, the read succeeded
  // but returned a null value, or it returned a number that isn't finite
  // (NaN/Infinity is not a reading — every threshold comparison against it
  // is false, so left unguarded it would silently read as healthy). Handled
  // once, before any branch below tries to interpolate a value: an
  // alarm/warn must still read as one (never indistinguishable from a
  // healthy point), everything else just says there's no reading.
  if (
    !sample ||
    sample.value === null ||
    (typeof sample.value === "number" && !Number.isFinite(sample.value))
  ) {
    return isAlarmOrWarn ? `${meta.label} — ${status}` : `${meta.label} has no reading`;
  }

  // From here on, a usable value is guaranteed: sample exists, the read
  // succeeded, sample.value is non-null, and if it's a number it's finite.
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
    const worded = typeof v === "number" ? `${v}${unit}` : `${wordNonNumeric(role, v)}${unit}`;
    const parts: string[] = [meta.label, worded];
    parts.push(`— ${status}`);
    return parts.join(" ");
  }

  const worded = typeof v === "number" ? `${v}${unit}` : `${wordNonNumeric(role, v)}${unit}`;
  if (typeof v === "number" && thresholds?.warnLo !== undefined && thresholds.warnHi !== undefined) {
    return `${meta.label} ${worded} within ${thresholds.warnLo}–${thresholds.warnHi}${unit}`;
  }
  return `${meta.label} ${worded}`;
}
