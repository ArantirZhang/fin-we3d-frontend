// The full plant fixture: every equipment kind the contract declares, bound to
// the scene's entities and to mock point refs.
//
// ⚠️ ENTITY NAME PROVENANCE — read before trusting these strings.
//
// Only the 8 `Servers*` rack names are VERIFIED against the live scene (they
// were probed in `docs/superpowers/notes/2026-07-20-scene-tint-probe.md`).
// The switchgear / chiller / vent names below follow the counts recorded in
// the foundation spec (21 switchgear, 4 chillers + Water-Controller, 30
// AirVent-*) but their exact suffixes are UNVERIFIED — the scene uses opaque
// hash suffixes (`Servers#16F1`) that cannot be derived, only read off the
// entity tree.
//
// The blast radius of a wrong name is bounded and non-silent: `entity` is used
// only for camera focus, so a wrong name makes `focusEntity` no-op for that
// equip. It does not affect status, alarms, trends or energy. Verify with
// `WE3D_CAPI.EntityChildren("3F-DC-Room")` and correct in place.
//
// CRAC units have NO scene counterpart at all — the scene models air handling
// as `AirVent-*` outlets, not as room units. They are declared here because a
// datacenter BMS without CRACs is not a datacenter BMS, and are deliberately
// given `entity: ""` so `buildModel` drops them with an `empty-entity`
// diagnostic rather than binding them to a lie. See `CRAC_ENTITIES` below.
import type { DcConfig, EquipBindingConfig, PointBindingConfig } from "./config";
import type { EquipKind, PointRole } from "./contract";

const HALL_3F = "3F-DC-Room";
const HALL_2F = "2F-Plant";
const HALL_1F = "1F-Power";

//! Verified against the live scene.
export const RACK_ENTITIES = [
  "Servers",
  "Servers#16F1",
  "Servers#234D",
  "Servers#2ED3",
  "Servers#4188",
  "Servers#52A9",
  "Servers#6A76",
  "Servers#C9CE",
] as const;

// Unverified — see the provenance note above.
const CHILLER_ENTITIES = ["Chiller#01", "Chiller#02", "Chiller#03", "Chiller#04"] as const;
const WATER_CONTROLLER = "Water-Controller";

const VENT_ZONES = ["A", "B", "C", "D", "E"] as const;
const VENT_SIDES = ["East", "West"] as const;

//! CRACs have no scene entity. Empty string is deliberate — `buildModel`
//! diagnoses it as `empty-entity` and drops them, which is the honest
//! outcome. To bring CRACs online, author them in Vlk and fill these in.
const CRAC_ENTITIES = ["", "", "", ""] as const;

function point(role: PointRole, equipId: string): PointBindingConfig {
  return { name: role, ref: `@mock:${equipId}:${role}` };
}

function points(equipId: string, roles: PointRole[]): PointBindingConfig[] {
  return roles.map((r) => point(r, equipId));
}

function equip(
  equipId: string,
  kind: EquipKind,
  entity: string,
  hall: string,
  roles: PointRole[],
): EquipBindingConfig {
  return { equipId, kind, entity, hall, points: points(equipId, roles) };
}

const racks: EquipBindingConfig[] = RACK_ENTITIES.map((entity, i) =>
  equip(`rack-${String(i + 1).padStart(2, "0")}`, "rack", entity, HALL_3F, [
    "inletTemp",
    "outletTemp",
    "power",
    "energy",
  ]),
);

const cracs: EquipBindingConfig[] = CRAC_ENTITIES.map((entity, i) =>
  equip(`crac-${String(i + 1).padStart(2, "0")}`, "crac", entity, HALL_3F, [
    "setpoint",
    "runState",
    "outletTemp",
    "humidity",
    "airflow",
    "power",
    "filterDp",
  ]),
);

const chillers: EquipBindingConfig[] = CHILLER_ENTITIES.map((entity, i) =>
  equip(`chiller-${String(i + 1).padStart(2, "0")}`, "chiller", entity, HALL_2F, [
    "power",
    "runState",
    "setpoint",
    "inletTemp",
    "outletTemp",
    "valvePos",
    "loadPct",
    "runHours",
  ]),
);

// The water controller is modelled as a chiller-kind equip: it carries the
// same loop points and belongs in the same plant group, and inventing a
// sixth kind for one device would not earn its keep.
const waterController: EquipBindingConfig = equip(
  "chiller-wc",
  "chiller",
  WATER_CONTROLLER,
  HALL_2F,
  ["power", "runState", "setpoint", "valvePos", "loadPct"],
);

const switchgear: EquipBindingConfig[] = Array.from({ length: 21 }, (_, i) => {
  const n = String(i + 1).padStart(2, "0");
  return equip(`swgr-${n}`, "switchgear", `Switchgear#${n}`, HALL_1F, [
    "power",
    "voltage",
    "current",
    "energy",
    "loadPct",
    "runState",
  ]);
});

// 30 vents: 5 zones × 2 sides supply (10), 3 heat returns, 2 returns, and the
// remaining 15 as secondary supply outlets on the same zone grid.
const vents: EquipBindingConfig[] = [
  ...VENT_ZONES.flatMap((zone) =>
    VENT_SIDES.map((side) => ({
      id: `vent-supply-${zone.toLowerCase()}-${side.toLowerCase()}`,
      entity: `AirVent-Supply${zone}-${side}`,
    })),
  ),
  ...VENT_ZONES.flatMap((zone) =>
    VENT_SIDES.map((side) => ({
      id: `vent-sec-${zone.toLowerCase()}-${side.toLowerCase()}`,
      entity: `AirVent-Supply${zone}-${side}-B`,
    })),
  ),
  ...[1, 2, 3].map((n) => ({ id: `vent-heat-${n}`, entity: `AirVent-Heat${n}` })),
  ...[1, 2].map((n) => ({ id: `vent-return-${n}`, entity: `AirVent-Return${n}` })),
  ...[1, 2, 3, 4, 5].map((n) => ({ id: `vent-aux-${n}`, entity: `AirVent-Aux${n}` })),
].map(({ id, entity }) =>
  equip(id, "vent", entity, HALL_3F, ["airflow", "valvePos", "pressure"]),
);

//! The full plant — 8 racks, 4 CRACs (unbound by design), 5 chiller-loop
//! devices, 21 switchgear, 30 vents.
export const PLANT_FIXTURE: DcConfig = {
  version: 1,
  equips: [...racks, ...cracs, ...chillers, waterController, ...switchgear, ...vents],
  halls: [
    { id: HALL_1F, label: "Power — 1F", floor: 1, lookEntity: "1F_POS_LOOK" },
    { id: HALL_2F, label: "Plant — 2F", floor: 2, lookEntity: "2F_POS_LOOK" },
    { id: HALL_3F, label: "Data Hall — 3F", floor: 3, lookEntity: "3F_POS_LOOK" },
    { id: "4F", label: "Level 4", floor: 4, lookEntity: "4F_POS_LOOK" },
  ],
};
