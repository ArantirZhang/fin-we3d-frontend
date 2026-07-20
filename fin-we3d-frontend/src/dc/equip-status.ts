// Rolls per-point status up to an equip: the per-role breakdown the drawer
// shows, plus the single worst status used for the badge. Pure — no React.
import { KIND_ROLES } from "./contract";
import type { PointRole } from "./contract";
import type { Equip } from "./model";
import type { Sample } from "./source";
import type { SampleMap } from "./store";
import type { Status } from "./status";
import { statusForSample, worstStatus } from "./status";

export type RoleStatus = {
  role: PointRole;
  ref: string;
  unit: string;
  sample: Sample | undefined;
  status: Status;
};

export type EquipStatus = { status: Status; roles: RoleStatus[]; primary: RoleStatus | undefined };

// The row's headline reading is the kind's first required role, if bound —
// that's the number the kind's own contract says matters most, not whichever
// point the integrator happened to list first in config. If the kind has no
// required roles bound (or declares none, e.g. `chiller`), fall back to the
// first bound point. With nothing bound, there is no primary.
function choosePrimary(equip: Equip, roles: RoleStatus[]): RoleStatus | undefined {
  for (const required of KIND_ROLES[equip.kind].required) {
    const match = roles.find((r) => r.role === required);
    if (match) return match;
  }
  return roles[0];
}

//! Rolls an equip's bound points up to a single worst-of status, alongside
//! the per-role breakdown a detail drawer needs and the one role a list row
//! headlines: the kind's first required role that is actually bound, else
//! the first bound point, else `undefined`. An operator reading a row needs
//! to know which of several numbers they're looking at — "whichever the
//! integrator typed first" is not an answer.
export function equipStatus(equip: Equip, samples: SampleMap, now: number): EquipStatus {
  const roles: RoleStatus[] = equip.points.map((p) => {
    const sample = samples.get(p.ref);
    return {
      role: p.role,
      ref: p.ref,
      unit: p.unit,
      sample,
      status: statusForSample(sample, equip.thresholds[p.role], now),
    };
  });
  return { status: worstStatus(roles.map((r) => r.status)), roles, primary: choosePrimary(equip, roles) };
}

//! Tallies a list of statuses into a total-record count, including zeroes —
//! the roll-up must show "0 Alarm", not omit the row.
export function countByStatus(list: Status[]): Record<Status, number> {
  const counts: Record<Status, number> = { ok: 0, warn: 0, alarm: 0, stale: 0, unknown: 0 };
  for (const s of list) counts[s]++;
  return counts;
}

//! Every bound equip going stale at once means the source is gone, not that
//! each rack independently died — that distinction is worth a banner.
//! Unbound equipment is a config gap and doesn't count either way.
export function isSourceDown(counts: Record<Status, number>): boolean {
  const bound = counts.ok + counts.warn + counts.alarm + counts.stale;
  return bound > 0 && counts.stale === bound;
}
