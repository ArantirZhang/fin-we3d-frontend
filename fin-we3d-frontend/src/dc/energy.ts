// Energy roll-ups and PUE. Pure — derives from the live sample map, holds no
// state of its own.
//
// PUE (Power Usage Effectiveness) = total facility power ÷ IT power. It is the
// headline number of datacenter operations, and it is also the number most
// often quoted wrongly, so the derivation here is explicit about what goes in
// which bucket.
import type { EquipKind } from "./contract";
import type { Equip } from "./model";
import type { SampleMap } from "./store";

//! Which kinds count as IT load versus facility overhead. Racks are the only
//! IT load; everything else — cooling, air movement, distribution losses —
//! is overhead. Switchgear is deliberately EXCLUDED from both sums: it
//! *measures* the power that the other equipment *consumes*, so counting it
//! would double-count the entire plant.
const IT_KINDS: readonly EquipKind[] = ["rack"];
const OVERHEAD_KINDS: readonly EquipKind[] = ["crac", "chiller", "vent"];

export type EnergyRollup = {
  itKw: number;
  overheadKw: number;
  totalKw: number;
  //! `undefined` when IT load is zero or unknown — a PUE of Infinity or 0 is
  //! not a number an operator should ever be shown, and a fabricated 1.0 is
  //! worse. The UI renders "—" and says why.
  pue: number | undefined;
  //! How many equips actually contributed a power reading, versus how many
  //! were expected to. A PUE derived from 3 of 30 units is not a plant PUE,
  //! and the UI must be able to say so.
  contributing: number;
  expected: number;
};

function powerOf(equip: Equip, samples: SampleMap): number | undefined {
  const point = equip.points.find((p) => p.role === "power");
  if (!point) return undefined;
  const sample = samples.get(point.ref);
  if (!sample || !sample.ok || typeof sample.value !== "number") return undefined;
  if (!Number.isFinite(sample.value)) return undefined;
  return sample.value;
}

//! Roll live power readings up to IT / overhead / total and derive PUE.
export function energyRollup(equips: Equip[], samples: SampleMap): EnergyRollup {
  let itKw = 0;
  let overheadKw = 0;
  let contributing = 0;
  let expected = 0;

  for (const equip of equips) {
    const isIt = IT_KINDS.includes(equip.kind);
    const isOverhead = OVERHEAD_KINDS.includes(equip.kind);
    if (!isIt && !isOverhead) continue;
    if (!equip.points.some((p) => p.role === "power")) continue;

    expected += 1;
    const kw = powerOf(equip, samples);
    if (kw === undefined) continue;
    contributing += 1;
    if (isIt) itKw += kw;
    else overheadKw += kw;
  }

  const totalKw = itKw + overheadKw;
  const pue = itKw > 0 ? totalKw / itKw : undefined;

  return { itKw, overheadKw, totalKw, pue, contributing, expected };
}

//! Per-kind power breakdown, largest first — the Energy module's composition
//! chart. Kinds with no power binding at all are omitted rather than shown
//! as a zero slice.
export function powerByKind(
  equips: Equip[],
  samples: SampleMap,
): { kind: EquipKind; kw: number; count: number }[] {
  const byKind = new Map<EquipKind, { kw: number; count: number }>();
  for (const equip of equips) {
    const kw = powerOf(equip, samples);
    if (kw === undefined) continue;
    const entry = byKind.get(equip.kind) ?? { kw: 0, count: 0 };
    entry.kw += kw;
    entry.count += 1;
    byKind.set(equip.kind, entry);
  }
  return [...byKind.entries()]
    .map(([kind, v]) => ({ kind, ...v }))
    .sort((a, b) => b.kw - a.kw);
}

//! A PUE band for display. Industry reference points: ~1.0 is theoretically
//! perfect, ≤1.2 is best-in-class, ~1.5 is typical for a modern facility,
//! >2.0 means overhead exceeds the IT load it exists to serve.
export function pueBand(pue: number | undefined): "excellent" | "good" | "fair" | "poor" | "unknown" {
  if (pue === undefined || !Number.isFinite(pue)) return "unknown";
  if (pue <= 1.2) return "excellent";
  if (pue <= 1.5) return "good";
  if (pue <= 2.0) return "fair";
  return "poor";
}

//! Cost and carbon for a given energy figure. Rates are parameters, not
//! constants, because they are commercial facts that vary by site and
//! contract — burying a tariff in code would make every figure downstream
//! quietly wrong for anyone else's facility.
export type Tariff = { pricePerKwh: number; currency: string; gramsCo2PerKwh: number };

export const DEFAULT_TARIFF: Tariff = {
  pricePerKwh: 0.72,
  currency: "CNY",
  // China grid average carbon intensity, ~2024. A site with a PPA or on-site
  // generation will differ substantially.
  gramsCo2PerKwh: 581,
};

export function costOf(kwh: number, tariff: Tariff = DEFAULT_TARIFF): number {
  return kwh * tariff.pricePerKwh;
}

export function co2Of(kwh: number, tariff: Tariff = DEFAULT_TARIFF): number {
  return (kwh * tariff.gramsCo2PerKwh) / 1000;
}
