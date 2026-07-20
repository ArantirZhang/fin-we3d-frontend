// Scene writes as pure data. The level owns the exploded view: FloorManager's
// Int `floor` dtproperty has a PropertyChanged timeline that broadcasts the
// storey move, so selecting a hall is just writing its floor number. The
// camera rig follows by writing the hall's `lookEntity` into cam_ob's `look`
// dtproperty. Deselecting collapses to 0, restores the authored "0"
// placeholder (so re-selecting the same hall is a fresh property change), and
// snaps the rig back via the authored Custom7 "reset" handler on
// cam_ob_default.
import type { HallConfig } from "../dc/config";
import { we3dSendEntityMessage, we3dSetEntityProperty } from "../we3d/capi";

export type SceneCommand =
  | { kind: "property"; entity: string; key: string; value: string }
  | { kind: "message"; entity: string; msg: string; varA: string };

//! The scene writes for selecting a hall, or null to collapse.
export function hallCommands(hall: HallConfig | null): SceneCommand[] {
  if (!hall) {
    return [
      { kind: "property", entity: "FloorManager", key: "floor", value: "0" },
      { kind: "property", entity: "cam_ob", key: "look", value: "0" },
      { kind: "message", entity: "cam_ob_default", msg: "Custom7", varA: "reset" },
    ];
  }
  const cmds: SceneCommand[] = [
    { kind: "property", entity: "FloorManager", key: "floor", value: String(hall.floor) },
  ];
  if (hall.lookEntity) {
    cmds.push({ kind: "property", entity: "cam_ob", key: "look", value: hall.lookEntity });
  }
  return cmds;
}

//! The only place commands reach the player.
export function runSceneCommands(cmds: SceneCommand[]): void {
  for (const c of cmds) {
    if (c.kind === "property") we3dSetEntityProperty(c.entity, c.key, c.value);
    else we3dSendEntityMessage(c.msg, c.entity, c.varA);
  }
}
