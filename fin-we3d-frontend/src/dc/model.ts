// Config → runtime model. Every rejection produces a diagnostic rather than a
// throw: one bad entry must not blank the whole operator view, and the
// diagnostics are what the configurator will eventually surface. This config
// is a hand-edited FIN record in production, so malformed input (wrong
// shapes, prototype-pollution-flavoured strings, nulls in arrays) is expected
// input, not an exotic edge case — buildModel must survive all of it.
import type { DcConfig, EquipBindingConfig, PointBindingConfig } from "./config";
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

export type DiagnosticCode =
  | "malformed-config"
  | "malformed-entry"
  | "malformed-points"
  | "empty-equip-id"
  | "duplicate-equip-id"
  | "unknown-kind"
  | "empty-entity"
  | "unknown-role"
  | "missing-required-role"
  | "disabled-bounds";

export type Diagnostic = {
  code: DiagnosticCode;
  equipId?: string;
  // Index of the offending element within `config.equips`, so a human can
  // find it in a raw hand-edited record.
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

//! Build the equipment model from configuration. Never throws: every shape
//! problem — from the whole config down to a single point entry — becomes a
//! Diagnostic and processing continues with whatever is left.
export function buildModel(config: DcConfig): { equips: Equip[]; diagnostics: Diagnostic[] } {
  const equips: Equip[] = [];
  const diagnostics: Diagnostic[] = [];

  const cfg: unknown = config;
  if (!isObject(cfg) || !Array.isArray(cfg.equips)) {
    diagnostics.push({
      code: "malformed-config",
      message: "Config is missing a usable `equips` array — no equipment loaded",
    });
    return { equips, diagnostics };
  }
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
    if (!entry.entity) {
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

  return { equips, diagnostics };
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
      points.push({ role: p.name, ref: p.ref, unit: p.unit ?? ROLE_META[p.name].unit });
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

  return {
    equipId: entry.equipId,
    kind,
    entity: entry.entity,
    hall: entry.hall,
    points,
    thresholds,
  };
}

//! Every ref the model needs, deduplicated (first-seen order preserved) — the
//! subscription set.
export function refsOf(equips: Equip[]): string[] {
  return [...new Set(equips.flatMap((e) => e.points.map((p) => p.ref)))];
}
