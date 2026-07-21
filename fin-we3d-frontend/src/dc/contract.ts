// The datacenter domain contract. Pure declarations — this module is what the
// FIN model must eventually be built to satisfy, and what the app binds by
// role name. It never parses Haystack tags at runtime.

//! Equipment kind enum for datacenter equipment.
export type EquipKind = "rack" | "crac" | "chiller" | "switchgear" | "vent";

//! Point role enum for measurement points across equipment.
export type PointRole =
  | "inletTemp"
  | "outletTemp"
  | "power"
  | "runState"
  | "energy"
  | "setpoint"
  | "valvePos"
  | "humidity"
  | "airflow"
  | "pressure"
  | "current"
  | "voltage"
  | "loadPct"
  | "runHours"
  | "filterDp";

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
  //! Fraction digits for display. Power in kW wants 1; a humidity percent
  //! wants 0. Without this every reading renders at the same precision and
  //! either lies about resolution or churns digits an operator can't use.
  precision?: number;
};

// Rack inlet temperature follows the ASHRAE thermal guidelines: recommended
// envelope 18–27 °C, A1 allowable 15–32 °C. Outside allowable is an alarm;
// the margins between recommended and allowable are warnings. Humidity bounds
// follow the same guidelines' recommended 8–60 %RH range, with the allowable
// edges as the alarm bounds.
//! Metadata for every point role in the domain.
export const ROLE_META: Record<PointRole, RoleMeta> = {
  inletTemp: {
    label: "Inlet temp",
    unit: "°C",
    type: "number",
    thresholds: { alarmLo: 15, warnLo: 18, warnHi: 27, alarmHi: 32 },
    precision: 1,
  },
  outletTemp: { label: "Outlet temp", unit: "°C", type: "number", precision: 1 },
  power: { label: "Power", unit: "kW", type: "number", precision: 1 },
  runState: { label: "Run state", unit: "", type: "bool" },
  energy: { label: "Energy", unit: "kWh", type: "number", precision: 0 },
  setpoint: { label: "Setpoint", unit: "°C", type: "number", precision: 1 },
  valvePos: {
    label: "Valve position",
    unit: "%",
    type: "number",
    thresholds: { warnHi: 95 },
    precision: 0,
  },
  humidity: {
    label: "Humidity",
    unit: "%RH",
    type: "number",
    thresholds: { alarmLo: 8, warnLo: 20, warnHi: 60, alarmHi: 80 },
    precision: 0,
  },
  airflow: { label: "Airflow", unit: "m³/h", type: "number", precision: 0 },
  pressure: { label: "Pressure", unit: "Pa", type: "number", precision: 0 },
  current: { label: "Current", unit: "A", type: "number", precision: 1 },
  voltage: {
    label: "Voltage",
    unit: "V",
    type: "number",
    thresholds: { alarmLo: 370, warnLo: 395, warnHi: 415, alarmHi: 440 },
    precision: 0,
  },
  loadPct: {
    label: "Load",
    unit: "%",
    type: "number",
    thresholds: { warnHi: 80, alarmHi: 92 },
    precision: 0,
  },
  runHours: { label: "Run hours", unit: "h", type: "number", precision: 0 },
  filterDp: {
    label: "Filter ΔP",
    unit: "Pa",
    type: "number",
    thresholds: { warnHi: 180, alarmHi: 250 },
    precision: 0,
  },
};

//! Role inventory for each equipment kind. Readonly because every layer
//! imports this module — a mutable shared array would let one consumer
//! corrupt the contract for all the others.
//!
//! `required` drives two things: the `missing-required-role` diagnostic, and
//! which reading a list row headlines. Order matters — the first required
//! role that is bound becomes the row's primary metric, so it must be the
//! number an operator scanning that kind actually wants.
export const KIND_ROLES: Record<
  EquipKind,
  { readonly required: readonly PointRole[]; readonly optional: readonly PointRole[] }
> = {
  rack: {
    required: ["inletTemp"],
    optional: ["outletTemp", "power", "energy"],
  },
  crac: {
    required: ["setpoint", "runState"],
    optional: ["outletTemp", "humidity", "airflow", "power", "filterDp", "valvePos"],
  },
  chiller: {
    required: ["power", "runState"],
    optional: ["setpoint", "inletTemp", "outletTemp", "valvePos", "loadPct", "runHours"],
  },
  switchgear: {
    required: ["power"],
    optional: ["voltage", "current", "energy", "loadPct", "runState"],
  },
  vent: {
    required: ["airflow"],
    optional: ["valvePos", "pressure"],
  },
};

//! Display label per kind, singular and plural — the Assets tree and the
//! filter chips both need these, and deriving them by capitalising the enum
//! gives "Cracs" and "Switchgears".
export const KIND_META: Record<EquipKind, { label: string; plural: string; glyph: string }> = {
  rack: { label: "Rack", plural: "Racks", glyph: "▤" },
  crac: { label: "CRAC", plural: "CRAC units", glyph: "❄" },
  chiller: { label: "Chiller", plural: "Chillers", glyph: "◍" },
  switchgear: { label: "Switchgear", plural: "Switchgear", glyph: "⚡" },
  vent: { label: "Vent", plural: "Vents", glyph: "≋" },
};

//! Format a reading for display at its role's declared precision, with the
//! unit. Non-numeric values are worded, never coerced — a boolean run state
//! must read "Running", not "1", and a missing value must read "—", not "0".
export function formatReading(role: PointRole, value: number | boolean | string | null): string {
  const meta = ROLE_META[role];
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Running" : "Stopped";
  if (typeof value === "string") return value;
  const digits = meta.precision ?? 1;
  const text = value.toFixed(digits);
  return meta.unit ? `${text} ${meta.unit}` : text;
}
