// Config → runtime model. Every rejection produces a diagnostic rather than a
// throw: one bad entry must not blank the whole operator view, and the
// diagnostics are what the configurator will eventually surface.
import type { DcConfig, EquipBindingConfig } from "./config";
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
  | "duplicate-equip-id"
  | "unknown-kind"
  | "empty-entity"
  | "unknown-role"
  | "missing-required-role";

export type Diagnostic = { code: DiagnosticCode; equipId?: string; message: string };

function isEquipKind(k: string): k is EquipKind {
  return k in KIND_ROLES;
}

function isPointRole(r: string): r is PointRole {
  return r in ROLE_META;
}

//! Build the equipment model from configuration. Never throws.
export function buildModel(config: DcConfig): { equips: Equip[]; diagnostics: Diagnostic[] } {
  const equips: Equip[] = [];
  const diagnostics: Diagnostic[] = [];
  const seen = new Set<string>();

  for (const entry of config.equips) {
    if (seen.has(entry.equipId)) {
      diagnostics.push({
        code: "duplicate-equip-id",
        equipId: entry.equipId,
        message: `Duplicate equipId "${entry.equipId}" — keeping the first entry`,
      });
      continue;
    }
    if (!isEquipKind(entry.kind)) {
      diagnostics.push({
        code: "unknown-kind",
        equipId: entry.equipId,
        message: `Unknown kind "${entry.kind}" on "${entry.equipId}"`,
      });
      continue;
    }
    if (!entry.entity) {
      diagnostics.push({
        code: "empty-entity",
        equipId: entry.equipId,
        message: `"${entry.equipId}" has no scene entity`,
      });
      continue;
    }
    seen.add(entry.equipId);
    equips.push(toEquip(entry, entry.kind, diagnostics));
  }

  return { equips, diagnostics };
}

function toEquip(
  entry: EquipBindingConfig,
  kind: EquipKind,
  diagnostics: Diagnostic[],
): Equip {
  const points: EquipPoint[] = [];
  for (const p of entry.points ?? []) {
    if (!isPointRole(p.name)) {
      diagnostics.push({
        code: "unknown-role",
        equipId: entry.equipId,
        message: `Unknown role "${p.name}" on "${entry.equipId}"`,
      });
      continue;
    }
    points.push({ role: p.name, ref: p.ref, unit: p.unit ?? ROLE_META[p.name].unit });
  }

  for (const required of KIND_ROLES[kind].required) {
    if (!points.some((p) => p.role === required)) {
      diagnostics.push({
        code: "missing-required-role",
        equipId: entry.equipId,
        message: `"${entry.equipId}" has no ${required} binding`,
      });
    }
  }

  const thresholds: Partial<Record<PointRole, Thresholds>> = {};
  for (const p of points) {
    const override = entry.thresholds?.[p.role];
    const fallback = ROLE_META[p.role].thresholds;
    if (override) thresholds[p.role] = override;
    else if (fallback) thresholds[p.role] = fallback;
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

//! Every ref the model needs, deduplicated — the subscription set.
export function refsOf(equips: Equip[]): string[] {
  return [...new Set(equips.flatMap((e) => e.points.map((p) => p.ref)))];
}
