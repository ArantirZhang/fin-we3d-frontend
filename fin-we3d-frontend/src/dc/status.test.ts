import { describe, expect, test } from "bun:test";

import { ROLE_META } from "./contract";
import type { Sample } from "./source";
import { explainStatus, formatReading, statusForSample, worstStatus } from "./status";

const TH = ROLE_META.inletTemp.thresholds!;
const NOW = 1_000_000;
const at = (value: number | null, ageMs = 0, ok = true): Sample => ({
  value,
  ts: NOW - ageMs,
  ok,
});

describe("statusForSample — ASHRAE bands", () => {
  test("inside the recommended envelope is ok, inclusive at both ends", () => {
    expect(statusForSample(at(18), TH, NOW)).toBe("ok");
    expect(statusForSample(at(22.5), TH, NOW)).toBe("ok");
    expect(statusForSample(at(27), TH, NOW)).toBe("ok");
  });

  test("the allowable margins are warn, inclusive at the outer edges", () => {
    expect(statusForSample(at(15), TH, NOW)).toBe("warn");
    expect(statusForSample(at(17.9), TH, NOW)).toBe("warn");
    expect(statusForSample(at(27.1), TH, NOW)).toBe("warn");
    expect(statusForSample(at(32), TH, NOW)).toBe("warn");
  });

  test("outside allowable is alarm", () => {
    expect(statusForSample(at(14.9), TH, NOW)).toBe("alarm");
    expect(statusForSample(at(32.1), TH, NOW)).toBe("alarm");
  });
});

describe("statusForSample — non-value states", () => {
  test("no sample at all is unknown", () => {
    expect(statusForSample(undefined, TH, NOW)).toBe("unknown");
  });

  // CHANGED: previously asserted "unknown". A null value on a *successful*
  // read (`ok: true`, the default `at()` gives here) is routine for a bound
  // Haystack point with no current `curVal` — the binding is fine, there's
  // just no reading. That is a `stale`-shaped gap, not a configuration gap,
  // so it must not read as "unbound". This test pinned the bug described in
  // finding 1: statusForSample checked `value === null` before `ok`, which
  // also meant a *failed* read carrying a null value (source.ts's own
  // documented encoding of a read error) was misclassified as `unknown`,
  // silencing the outage banner. See "a read error with a null value" below.
  test("a null value with a successful read is stale, not unknown", () => {
    expect(statusForSample(at(null), TH, NOW)).toBe("stale");
  });

  test("a read error is stale, never a value", () => {
    expect(statusForSample(at(22, 0, false), TH, NOW)).toBe("stale");
  });

  // This is the exact shape source.ts documents for a read error
  // (`ok: false` with a null value) and the crux of finding 1: a failed
  // read must be classified by its failure, not by the null value it
  // happens to carry.
  test("a read error with a null value is stale, not unknown", () => {
    expect(statusForSample(at(null, 0, false), TH, NOW)).toBe("stale");
  });

  test("stale exactly at the boundary, fresh just inside it", () => {
    expect(statusForSample(at(22, 4_999), TH, NOW)).toBe("ok");
    expect(statusForSample(at(22, 5_000), TH, NOW)).toBe("stale");
  });

  test("staleness outranks the value — a stale alarm reads stale", () => {
    expect(statusForSample(at(40, 9_000), TH, NOW)).toBe("stale");
  });

  test("with no thresholds a fresh value is ok", () => {
    expect(statusForSample(at(999), undefined, NOW)).toBe("ok");
  });

  test("a partial Thresholds (high side only) leaves the low side disabled", () => {
    const hiOnly = { warnHi: 27, alarmHi: 32 };
    // No matter how low the value, there's no alarmLo/warnLo to trip.
    expect(statusForSample(at(-40), hiOnly, NOW)).toBe("ok");
    // The defined high side still works normally.
    expect(statusForSample(at(33), hiOnly, NOW)).toBe("alarm");
    expect(statusForSample(at(29), hiOnly, NOW)).toBe("warn");
  });
});

describe("statusForSample — non-finite numbers", () => {
  // NaN does not survive JSON.parse, but it's the ordinary result of
  // Number(badString), a unit conversion, or a Haystack `na` coerced
  // numerically — all on the path a FIN-backed source will take. Every
  // threshold comparison against NaN/Infinity is `false`, so left unguarded
  // it falls through all four bounds to `ok` — a petrol "ok" dot for a
  // reading that isn't one.
  test("NaN is stale, not ok", () => {
    expect(statusForSample(at(NaN), TH, NOW)).toBe("stale");
  });

  test("+Infinity is stale, not an alarm or ok", () => {
    expect(statusForSample(at(Infinity), TH, NOW)).toBe("stale");
  });

  test("-Infinity is stale, not an alarm or ok", () => {
    expect(statusForSample(at(-Infinity), TH, NOW)).toBe("stale");
  });

  test("a finite value right at a threshold is unaffected by the guard", () => {
    expect(statusForSample(at(22), TH, NOW)).toBe("ok");
  });
});

describe("worstStatus", () => {
  test("ranks alarm > warn > stale > unknown > ok", () => {
    expect(worstStatus(["ok", "warn", "alarm", "stale"])).toBe("alarm");
    expect(worstStatus(["ok", "stale", "warn"])).toBe("warn");
    expect(worstStatus(["ok", "unknown", "stale"])).toBe("stale");
    expect(worstStatus(["ok", "unknown"])).toBe("unknown");
    expect(worstStatus(["ok", "ok"])).toBe("ok");
  });

  test("an empty list is unknown — nothing bound means nothing known", () => {
    expect(worstStatus([])).toBe("unknown");
  });
});

describe("explainStatus", () => {
  test("names the breached bound for an alarm", () => {
    expect(explainStatus("inletTemp", at(33.4), TH, "alarm", NOW)).toBe(
      "Inlet temp 33.4 °C above 32 °C alarm limit",
    );
  });

  test("names the breached bound for a low alarm", () => {
    expect(explainStatus("inletTemp", at(12), TH, "alarm", NOW)).toBe(
      "Inlet temp 12 °C below 15 °C alarm limit",
    );
  });

  test("names the breached bound for a warning", () => {
    expect(explainStatus("inletTemp", at(29), TH, "warn", NOW)).toBe(
      "Inlet temp 29 °C above 27 °C recommended limit",
    );
  });

  test("reports the age of a stale reading", () => {
    expect(explainStatus("inletTemp", at(22, 12_000), TH, "stale", NOW)).toBe(
      "Inlet temp last updated 12 s ago",
    );
  });

  test("says unbound rather than anything about a value", () => {
    expect(explainStatus("inletTemp", undefined, TH, "unknown", NOW)).toBe(
      "Inlet temp is not bound to a point",
    );
  });

  test("states the healthy value when ok", () => {
    expect(explainStatus("inletTemp", at(22.5), TH, "ok", NOW)).toBe(
      "Inlet temp 22.5 °C within 18–27 °C",
    );
  });
});

describe("explainStatus — stale, distinguishing why", () => {
  test("a read error explains the failure, not a fabricated age", () => {
    const failed = explainStatus("inletTemp", at(22, 0, false), TH, "stale", NOW);
    expect(failed).toBe("Inlet temp last read failed");
    expect(failed).not.toContain("ago");
    expect(failed).not.toContain("0 s");
  });

  test("no sample at all is not rendered as a 0 s old reading", () => {
    const noSample = explainStatus("inletTemp", undefined, TH, "stale", NOW);
    expect(noSample).toBe("Inlet temp has no reading");
    expect(noSample).not.toContain("0");
    expect(noSample).not.toContain("ago");
  });

  test("genuine ageing still reports the age (pins existing behaviour)", () => {
    expect(explainStatus("inletTemp", at(22, 12_000), TH, "stale", NOW)).toBe(
      "Inlet temp last updated 12 s ago",
    );
  });

  // The exact shape source.ts documents for a read error: `ok: false` with
  // a null value. The failed-read branch must be reached before the
  // null-value branch, so this says the read failed rather than a
  // generic "no reading" — the same ordering bug as statusForSample, and
  // the sentence this finding is really about.
  test("a failed read with a null value explains the failure, not a generic 'no reading'", () => {
    const out = explainStatus("inletTemp", at(null, 0, false), TH, "stale", NOW);
    expect(out).toBe("Inlet temp last read failed");
    expect(out).not.toBe("Inlet temp has no reading");
  });
});

describe("explainStatus — alarm/warn never lose severity", () => {
  test("only a specific bound that is defined AND breached is named", () => {
    // alarmHi only — a physically reasonable shape for a role like `power`.
    // The value is "low" but there is no alarmLo to check it against, so no
    // bound can honestly be named.
    const hiOnly = { alarmHi: 32 };
    const out = explainStatus("inletTemp", at(5), hiOnly, "alarm", NOW);
    expect(out).not.toContain("undefined");
    expect(out).toContain("alarm");
    expect(out).toBe("Inlet temp 5 °C — alarm");
  });

  test("alarm with no thresholds at all still conveys alarm, not ok", () => {
    const out = explainStatus("inletTemp", at(33.4), undefined, "alarm", NOW);
    expect(out).not.toContain("undefined");
    expect(out).not.toContain("within");
    expect(out).toContain("alarm");
    expect(out).toBe("Inlet temp 33.4 °C — alarm");
  });

  test("a non-numeric value in alarm still conveys severity, worded like formatReading", () => {
    // Matches formatReading's On/Off wording — the drawer must not show "On"
    // in the value cell and "true"/"false" in the sentence beneath it.
    const runStateSample: Sample = { value: false, ts: NOW, ok: true };
    const out = explainStatus("runState", runStateSample, undefined, "alarm", NOW);
    expect(out).toBe("Run state Off — alarm");
    expect(out).toContain("alarm");
  });

  test("a non-numeric value in warn still conveys severity, worded like formatReading", () => {
    const runStateSample: Sample = { value: true, ts: NOW, ok: true };
    const out = explainStatus("runState", runStateSample, undefined, "warn", NOW);
    expect(out).toBe("Run state On — warn");
    expect(out).toContain("warn");
  });

  test("an empty-unit role renders value and severity with a single space, never a stray double space", () => {
    // Unit absent (runState), value rendered (Off), severity rendered
    // (alarm) — the exact shape a regressed unit/space join would break.
    const runStateSample: Sample = { value: false, ts: NOW, ok: true };
    const out = explainStatus("runState", runStateSample, undefined, "alarm", NOW);
    expect(out).toBe("Run state Off — alarm");
    expect(out).not.toContain("  ");
  });

  test("an empty-unit role with no value at all does not leave a dangling separator", () => {
    // sample is undefined, so there is no value to state — only the severity.
    const out = explainStatus("runState", undefined, undefined, "alarm", NOW);
    expect(out).toBe("Run state — alarm");
    expect(out).not.toContain("  ");
    expect(out).not.toMatch(/—\s*$/);
  });
});

describe("explainStatus — bool wording matches formatReading", () => {
  test("ok words a bool as On, not the raw value, agreeing with formatReading", () => {
    const runStateSample: Sample = { value: true, ts: NOW, ok: true };
    const out = explainStatus("runState", runStateSample, undefined, "ok", NOW);
    expect(out).toBe("Run state On");
    expect(out).not.toContain("true");
    expect(out).toContain(formatReading("runState", runStateSample, "ok", ""));
  });

  test("alarm words a bool as Off, not the raw value, agreeing with formatReading", () => {
    const runStateSample: Sample = { value: false, ts: NOW, ok: true };
    const out = explainStatus("runState", runStateSample, undefined, "alarm", NOW);
    expect(out).toBe("Run state Off — alarm");
    expect(out).not.toContain("false");
    expect(out).toContain(formatReading("runState", runStateSample, "alarm", ""));
  });
});

describe("explainStatus — unit override", () => {
  test("an overriding unit is used in the sentence instead of the role default", () => {
    const out = explainStatus("inletTemp", at(22.5), TH, "ok", NOW, "K");
    expect(out).toBe("Inlet temp 22.5 K within 18–27 K");
  });

  test("without an override the role's default unit is used, unchanged", () => {
    const out = explainStatus("inletTemp", at(22.5), TH, "ok", NOW);
    expect(out).toBe("Inlet temp 22.5 °C within 18–27 °C");
  });
});

describe("explainStatus — no usable value handled once, up front", () => {
  test("ok with no sample states there is no reading, never a fabricated value", () => {
    const out = explainStatus("inletTemp", undefined, TH, "ok", NOW);
    expect(out).not.toContain("undefined");
    expect(out).not.toContain("null");
    expect(out).toBe("Inlet temp has no reading");
  });

  test("ok with a null value states there is no reading, never a fabricated value", () => {
    const nullSample: Sample = { value: null, ts: NOW, ok: true };
    const out = explainStatus("inletTemp", nullSample, TH, "ok", NOW);
    expect(out).not.toContain("undefined");
    expect(out).not.toContain("null");
    expect(out).toBe("Inlet temp has no reading");
  });

  test("ok with an empty-unit role and no sample states there is no reading", () => {
    const out = explainStatus("runState", undefined, undefined, "ok", NOW);
    expect(out).not.toContain("undefined");
    expect(out).not.toContain("null");
    expect(out).toBe("Run state has no reading");
  });

  test("alarm with no sample still conveys alarm severity, never a fabricated value", () => {
    const out = explainStatus("inletTemp", undefined, TH, "alarm", NOW);
    expect(out).not.toContain("undefined");
    expect(out).not.toContain("null");
    expect(out).toContain("alarm");
    expect(out).toBe("Inlet temp — alarm");
  });

  test("alarm with a failed read says the read failed, not a confident threshold breach", () => {
    const out = explainStatus("inletTemp", at(40, 0, false), TH, "alarm", NOW);
    expect(out).not.toContain("undefined");
    expect(out).not.toContain("null");
    expect(out).not.toContain("alarm limit");
    expect(out).toContain("alarm");
    expect(out).toBe("Inlet temp last read failed — alarm");
  });

  test("warn with a failed read says the read failed, not a confident threshold breach", () => {
    const out = explainStatus("inletTemp", at(29, 0, false), TH, "warn", NOW);
    expect(out).not.toContain("undefined");
    expect(out).not.toContain("null");
    expect(out).not.toContain("recommended limit");
    expect(out).toContain("warn");
    expect(out).toBe("Inlet temp last read failed — warn");
  });
});

describe("explainStatus — non-finite numbers never render as a value", () => {
  // NaN/Infinity are folded into the same "no usable value" case as a null
  // value: the binding is fine, there just isn't a trustworthy reading.
  test("NaN reads as no reading, not as a fabricated 'within' sentence", () => {
    const out = explainStatus("inletTemp", at(NaN), TH, "ok", NOW);
    expect(out).toBe("Inlet temp has no reading");
    expect(out).not.toContain("NaN");
    expect(out).not.toContain("within");
  });

  test("+Infinity reads as no reading, never as a bound breach or a value", () => {
    const out = explainStatus("inletTemp", at(Infinity), TH, "alarm", NOW);
    expect(out).toBe("Inlet temp — alarm");
    expect(out).not.toContain("Infinity");
  });

  test("-Infinity reads as no reading, never as a bound breach or a value", () => {
    const out = explainStatus("inletTemp", at(-Infinity), TH, "warn", NOW);
    expect(out).toBe("Inlet temp — warn");
    expect(out).not.toContain("Infinity");
  });
});

describe("formatReading — non-finite numbers never render as a value", () => {
  test("NaN renders as the absent-data dash, not the literal string 'NaN'", () => {
    const nanSample: Sample = { value: NaN, ts: NOW, ok: true };
    const out = formatReading("inletTemp", nanSample, "ok", "°C");
    expect(out).toBe("—");
    expect(out).not.toContain("NaN");
  });

  test("Infinity renders as the absent-data dash, not the literal string 'Infinity'", () => {
    const infSample: Sample = { value: Infinity, ts: NOW, ok: true };
    const out = formatReading("inletTemp", infSample, "ok", "°C");
    expect(out).toBe("—");
    expect(out).not.toContain("Infinity");
  });

  test("-Infinity renders as the absent-data dash, not the literal string '-Infinity'", () => {
    const negInfSample: Sample = { value: -Infinity, ts: NOW, ok: true };
    const out = formatReading("inletTemp", negInfSample, "ok", "°C");
    expect(out).toBe("—");
    expect(out).not.toContain("Infinity");
  });
});
