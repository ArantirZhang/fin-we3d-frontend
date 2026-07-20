// The binding configuration. `entity` is why this is configuration and not
// code: "Servers#16F1" belongs to one scene, and the domain must not know it.
import type { EquipKind, PointRole, Thresholds } from "./contract";

export type PointBindingConfig = {
  name: PointRole;
  ref: string;
  unit?: string;
};

export type EquipBindingConfig = {
  equipId: string; // stable app id, e.g. "rack-03"
  kind: EquipKind;
  entity: string; // scene entity name, e.g. "Servers#16F1"
  equipRef?: string; // FIN equip @ref — unused until the FIN spec
  hall?: string; // e.g. "3F-DC-Room"
  points: PointBindingConfig[];
  thresholds?: Partial<Record<PointRole, Thresholds>>;
};

export type HallConfig = {
  id: string; // e.g. "3F-DC-Room"
  label: string; // e.g. "Data Hall 3F"
  floor: number; // FloorManager.floor value
  lookEntity?: string; // camera target, e.g. "3F_POS_LOOK"
};

export type DcConfig = {
  version: 1;
  equips: EquipBindingConfig[];
  halls: HallConfig[];
};

export interface ConfigStore {
  load(): Promise<DcConfig>;
  save(config: DcConfig): Promise<void>;
}
