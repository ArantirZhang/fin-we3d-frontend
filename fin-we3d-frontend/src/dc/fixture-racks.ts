// The rack thermal slice: the 8 `Servers` entities of 3F-DC-Room bound to
// mock refs. Ref order is load-bearing for the mock source — the first ref
// carries the scripted warn/alarm excursion.
import type { DcConfig, EquipBindingConfig } from "./config";

const ENTITIES = [
  "Servers",
  "Servers#16F1",
  "Servers#234D",
  "Servers#2ED3",
  "Servers#4188",
  "Servers#52A9",
  "Servers#6A76",
  "Servers#C9CE",
] as const;

const equips: EquipBindingConfig[] = ENTITIES.map((entity, i) => {
  const equipId = `rack-${String(i + 1).padStart(2, "0")}`;
  return {
    equipId,
    kind: "rack",
    entity,
    hall: "3F-DC-Room",
    points: [{ name: "inletTemp", ref: `@mock:${equipId}:inletTemp` }],
  };
});

//! The checked-in fixture: 8 racks in 3F-DC-Room plus the 4-floor hall list.
//! Ref order is load-bearing — the mock source's scripted warn/alarm
//! excursion targets the first subscribed ref, so `Servers`/`rack-01` must
//! stay first in `equips`.
export const RACK_FIXTURE: DcConfig = {
  version: 1,
  equips,
  halls: [
    { id: "1F", label: "Level 1", floor: 1, lookEntity: "1F_POS_LOOK" },
    { id: "2F", label: "Level 2", floor: 2, lookEntity: "2F_POS_LOOK" },
    { id: "3F-DC-Room", label: "Data Hall 3F", floor: 3, lookEntity: "3F_POS_LOOK" },
    { id: "4F", label: "Level 4", floor: 4, lookEntity: "4F_POS_LOOK" },
  ],
};
