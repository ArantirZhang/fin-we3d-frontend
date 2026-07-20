// The datacenter domain contract. Pure declarations — this module is what the
// FIN model must eventually be built to satisfy, and what the app binds by
// role name. It never parses Haystack tags at runtime.

//! Equipment kind enum for datacenter equipment.
export type EquipKind = "rack" | "crac" | "chiller" | "switchgear" | "vent";

//! Point role enum for measurement points across equipment.
export type PointRole = "inletTemp" | "outletTemp" | "power" | "runState";

//! Ascending bounds. Omit a pair to disable that side of the band.
export type Thresholds = {
  alarmLo?: number;
  warnLo?: number;
  warnHi?: number;
  alarmHi?: number;
};

//! Metadata for a point role.
export type RoleMeta = {
  label: string;
  unit: string;
  type: "number" | "bool" | "enum";
  thresholds?: Thresholds;
};

// Rack inlet temperature follows the ASHRAE thermal guidelines: recommended
// envelope 18–27 °C, A1 allowable 15–32 °C. Outside allowable is an alarm;
// the margins between recommended and allowable are warnings.
//! Metadata for every point role in the domain.
export const ROLE_META: Record<PointRole, RoleMeta> = {
  inletTemp: {
    label: "Inlet temp",
    unit: "°C",
    type: "number",
    thresholds: { alarmLo: 15, warnLo: 18, warnHi: 27, alarmHi: 32 },
  },
  outletTemp: { label: "Outlet temp", unit: "°C", type: "number" },
  power: { label: "Power", unit: "kW", type: "number" },
  runState: { label: "Run state", unit: "", type: "bool" },
};

// All five kinds are declared so the record is total, but only `rack` is
// populated in this spec — the other verticals fill in their own.
//! Role inventory for each equipment kind. Readonly because every layer
//! imports this module — a mutable shared array would let one consumer
//! corrupt the contract for all the others.
export const KIND_ROLES: Record<
  EquipKind,
  { readonly required: readonly PointRole[]; readonly optional: readonly PointRole[] }
> = {
  rack: { required: ["inletTemp"], optional: ["outletTemp", "power"] },
  crac: { required: [], optional: [] },
  chiller: { required: [], optional: [] },
  switchgear: { required: [], optional: [] },
  vent: { required: [], optional: [] },
};
