// Config → runtime model. Every rejection produces a diagnostic rather than a
// throw: one bad entry must not blank the whole operator view, and the
// diagnostics are what the configurator will eventually surface. This config
// is a hand-edited FIN record in production, so malformed input (wrong
// shapes, prototype-pollution-flavoured strings, nulls in arrays) is expected
// input, not an exotic edge case — buildModel must survive all of it.
import type { DcConfig, EquipBindingConfig, HallConfig, PointBindingConfig } from "./config";
import type { EquipKind, PointRole, Thresholds } from "./contract";
import { KIND_ROLES, ROLE_META } from "./contract";

export type EquipPoint = { role: PointRole; ref: string; unit: string };

export type Equip = {
  equipId: string;
  kind: EquipKind;
  entity: string;
  hall?: string;
  points: EquipPoint[];
  thresholds: Partial<Record<PointRole, Thresholds>>;
};

// A validated hall, same shape as `HallConfig` but with every guarantee
// `buildModel` makes explicit: `label` is always a non-empty string,
// `floor` is always a finite number (it drives a raw scene-property write,
// so "undefined"/NaN reaching there must be impossible), and `lookEntity`,
// if present, is always a non-empty string.
export type Hall = {
  id: string;
  label: string;
  floor: number;
  lookEntity?: string;
};

export type DiagnosticCode =
  | "malformed-config"
  | "malformed-entry"
  | "malformed-points"
  | "empty-equip-id"
  | "duplicate-equip-id"
  | "unknown-kind"
  | "empty-entity"
  | "unknown-role"
  | "invalid-ref"
  | "invalid-unit"
  | "invalid-hall"
  | "missing-required-role"
  | "disabled-bounds"
  | "empty-hall-id"
  | "duplicate-hall-id"
  | "invalid-hall-label"
  | "invalid-hall-floor"
  | "invalid-look-entity";

export type Diagnostic = {
  code: DiagnosticCode;
  equipId?: string;
  hallId?: string;
  // Index of the offending element within `config.equips` (or `config.halls`
  // for hall diagnostics), so a human can find it in a raw hand-edited
  // record.
  index?: number;
  message: string;
};

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null;
}

// `in` walks the prototype chain, so `"constructor" in KIND_ROLES` is true —
// Object.hasOwn checks only the object's own keys.
function isEquipKind(k: string): k is EquipKind {
  return Object.hasOwn(KIND_ROLES, k);
}

function isPointRole(r: string): r is PointRole {
  return Object.hasOwn(ROLE_META, r);
}

// Ascending order, matching the contract's documented bound ordering.
const BOUND_ORDER: readonly (keyof Thresholds)[] = ["alarmLo", "warnLo", "warnHi", "alarmHi"];

function definedBounds(t: Thresholds): (keyof Thresholds)[] {
  return BOUND_ORDER.filter((k) => t[k] !== undefined);
}

//! Build the equipment (and hall) model from configuration. Never throws for
//! any configuration obtained by parsing JSON — any shape, any nesting, any
//! malformed field (missing, wrong-typed, or structurally broken) becomes a
//! Diagnostic and processing continues with whatever is left. This does not
//! cover configs with throwing property accessors or exotic
//! Symbol.toPrimitive/toString coercion on their fields — those cannot arise
//! from JSON.parse and are out of scope.
export function buildModel(
  config: DcConfig,
): { equips: Equip[]; halls: Hall[]; diagnostics: Diagnostic[] } {
  const equips: Equip[] = [];
  const halls: Hall[] = [];
  const diagnostics: Diagnostic[] = [];

  const cfg: unknown = config;
  if (!isObject(cfg)) {
    diagnostics.push({
      code: "malformed-config",
      message: "Config is not a usable object — no equipment or halls loaded",
    });
    return { equips, halls, diagnostics };
  }

  if (!Array.isArray(cfg.equips)) {
    diagnostics.push({
      code: "malformed-config",
      message: "Config is missing a usable `equips` array — no equipment loaded",
    });
  } else {
    const rawEquips: unknown[] = cfg.equips;
    const seen = new Set<string>();

    rawEquips.forEach((rawEntry, index) => {
      if (!isObject(rawEntry)) {
        diagnostics.push({
          code: "malformed-entry",
          index,
          message: `Entry at index ${index} is not an object — skipped`,
        });
        return;
      }
      const entry = rawEntry as EquipBindingConfig;

      if (typeof entry.equipId !== "string" || entry.equipId.length === 0) {
        diagnostics.push({
          code: "empty-equip-id",
          index,
          message: `Entry at index ${index} has no equipId — skipped`,
        });
        return;
      }

      if (seen.has(entry.equipId)) {
        diagnostics.push({
          code: "duplicate-equip-id",
          equipId: entry.equipId,
          index,
          message: `Duplicate equipId "${entry.equipId}" — keeping the first entry`,
        });
        return;
      }
      if (typeof entry.kind !== "string" || !isEquipKind(entry.kind)) {
        diagnostics.push({
          code: "unknown-kind",
          equipId: entry.equipId,
          index,
          message: `Unknown kind "${String(entry.kind)}" on "${entry.equipId}"`,
        });
        return;
      }
      if (typeof entry.entity !== "string" || entry.entity.length === 0) {
        diagnostics.push({
          code: "empty-entity",
          equipId: entry.equipId,
          index,
          message: `"${entry.equipId}" has no scene entity`,
        });
        return;
      }
      seen.add(entry.equipId);
      equips.push(toEquip(entry, entry.kind, index, diagnostics));
    });
  }

  if (!Array.isArray(cfg.halls)) {
    diagnostics.push({
      code: "malformed-config",
      message: "Config is missing a usable `halls` array — no halls loaded",
    });
  } else {
    const rawHalls: unknown[] = cfg.halls;
    const seenHalls = new Set<string>();

    rawHalls.forEach((rawEntry, index) => {
      if (!isObject(rawEntry)) {
        diagnostics.push({
          code: "malformed-entry",
          index,
          message: `Hall entry at index ${index} is not an object — skipped`,
        });
        return;
      }
      const entry = rawEntry as Partial<HallConfig>;

      if (typeof entry.id !== "string" || entry.id.length === 0) {
        diagnostics.push({
          code: "empty-hall-id",
          index,
          message: `Hall entry at index ${index} has no usable id — skipped`,
        });
        return;
      }

      if (seenHalls.has(entry.id)) {
        diagnostics.push({
          code: "duplicate-hall-id",
          hallId: entry.id,
          index,
          message: `Duplicate hall id "${entry.id}" — keeping the first entry`,
        });
        return;
      }

      // `floor` drives a raw FloorManager.floor scene-property write — a
      // non-finite value here (missing, wrong-typed, NaN, Infinity) must
      // drop the hall outright rather than let `String(floor)` write
      // "undefined"/"NaN" into the live scene.
      if (typeof entry.floor !== "number" || !Number.isFinite(entry.floor)) {
        diagnostics.push({
          code: "invalid-hall-floor",
          hallId: entry.id,
          index,
          message: `Hall "${entry.id}" has a non-finite floor — skipped (floor drives a live scene write)`,
        });
        return;
      }

      seenHalls.add(entry.id);
      halls.push(toHall(entry.id, entry.floor, entry, index, diagnostics));
    });
  }

  return { equips, halls, diagnostics };
}

function toEquip(
  entry: EquipBindingConfig,
  kind: EquipKind,
  index: number,
  diagnostics: Diagnostic[],
): Equip {
  const points: EquipPoint[] = [];
  const rawPoints: unknown = entry.points;

  if (rawPoints === undefined) {
    // Omitted entirely — treated as no points below, no diagnostic.
  } else if (!Array.isArray(rawPoints)) {
    diagnostics.push({
      code: "malformed-points",
      equipId: entry.equipId,
      index,
      message: `"${entry.equipId}" has a non-array \`points\` — treated as no points`,
    });
  } else {
    rawPoints.forEach((rawPoint: unknown, pointIndex: number) => {
      if (!isObject(rawPoint)) {
        diagnostics.push({
          code: "malformed-entry",
          equipId: entry.equipId,
          index,
          message: `"${entry.equipId}" point at index ${pointIndex} is not an object — skipped`,
        });
        return;
      }
      const p = rawPoint as PointBindingConfig;
      if (typeof p.name !== "string" || !isPointRole(p.name)) {
        diagnostics.push({
          code: "unknown-role",
          equipId: entry.equipId,
          index,
          message: `Unknown role "${String(p.name)}" on "${entry.equipId}"`,
        });
        return;
      }
      if (typeof p.ref !== "string" || p.ref.length === 0) {
        diagnostics.push({
          code: "invalid-ref",
          equipId: entry.equipId,
          index,
          message: `"${entry.equipId}" point "${p.name}" has a non-string ref — point skipped`,
        });
        return;
      }
      let unit: string;
      if (p.unit === undefined) {
        unit = ROLE_META[p.name].unit;
      } else if (typeof p.unit !== "string") {
        diagnostics.push({
          code: "invalid-unit",
          equipId: entry.equipId,
          index,
          message: `"${entry.equipId}" point "${p.name}" has a non-string unit — using the role default "${ROLE_META[p.name].unit}"`,
        });
        unit = ROLE_META[p.name].unit;
      } else {
        unit = p.unit;
      }
      points.push({ role: p.name, ref: p.ref, unit });
    });
  }

  for (const required of KIND_ROLES[kind].required) {
    if (!points.some((p) => p.role === required)) {
      diagnostics.push({
        code: "missing-required-role",
        equipId: entry.equipId,
        index,
        message: `"${entry.equipId}" has no ${required} binding`,
      });
    }
  }

  const thresholds: Partial<Record<PointRole, Thresholds>> = {};
  for (const p of points) {
    const override = entry.thresholds?.[p.role];
    const fallback = ROLE_META[p.role].thresholds;
    if (override) {
      thresholds[p.role] = override;
      // Replace semantics are intentional (Thresholds' own contract: "omit a
      // pair to disable that side"), but silently dropping bounds the
      // contract default set is a footgun in a BMS — say so.
      if (fallback) {
        const defaultBounds = definedBounds(fallback);
        const overrideBounds = definedBounds(override);
        if (overrideBounds.length < defaultBounds.length) {
          const disabled = defaultBounds.filter((b) => !overrideBounds.includes(b));
          diagnostics.push({
            code: "disabled-bounds",
            equipId: entry.equipId,
            index,
            message: `${entry.equipId} ${p.role} override disables: ${disabled.join(", ")}`,
          });
        }
      }
    } else if (fallback) {
      thresholds[p.role] = fallback;
    }
  }

  let hall: string | undefined;
  if (entry.hall === undefined) {
    hall = undefined;
  } else if (typeof entry.hall !== "string") {
    diagnostics.push({
      code: "invalid-hall",
      equipId: entry.equipId,
      index,
      message: `"${entry.equipId}" has a non-string hall — dropped`,
    });
    hall = undefined;
  } else {
    hall = entry.hall;
  }

  return {
    equipId: entry.equipId,
    kind,
    entity: entry.entity,
    hall,
    points,
    thresholds,
  };
}

// Called only once `id` and `floor` are already known-valid (checked by the
// caller, since an invalid floor drops the whole hall before this runs).
// `label` and `lookEntity` are soft fields: an invalid one is diagnosed and
// repaired/dropped in place, never taking the whole hall down with it.
function toHall(
  id: string,
  floor: number,
  entry: Partial<HallConfig>,
  index: number,
  diagnostics: Diagnostic[],
): Hall {
  let label: string;
  if (typeof entry.label === "string" && entry.label.length > 0) {
    label = entry.label;
  } else {
    diagnostics.push({
      code: "invalid-hall-label",
      hallId: id,
      index,
      message: `Hall "${id}" has no usable label — falling back to its id`,
    });
    label = id;
  }

  let lookEntity: string | undefined;
  if (entry.lookEntity === undefined) {
    lookEntity = undefined;
  } else if (typeof entry.lookEntity !== "string" || entry.lookEntity.length === 0) {
    diagnostics.push({
      code: "invalid-look-entity",
      hallId: id,
      index,
      message: `Hall "${id}" has a non-string lookEntity — dropped`,
    });
    lookEntity = undefined;
  } else {
    lookEntity = entry.lookEntity;
  }

  return { id, label, floor, lookEntity };
}

//! Every ref the model needs, deduplicated (first-seen order preserved) — the
//! subscription set.
export function refsOf(equips: Equip[]): string[] {
  return [...new Set(equips.flatMap((e) => e.points.map((p) => p.ref)))];
}
