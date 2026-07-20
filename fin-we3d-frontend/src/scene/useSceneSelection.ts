// Two-way selection. 3D → UI depends on the scene emitting `equip_click`
// through NotifyHostWindow, which is unverified for this scene; if it never
// fires, UI → 3D camera focus still works and the app is not blocked.
import { useEffect } from "react";

import type { Equip } from "../dc/model";
import { we3dSetEntityProperty } from "../we3d/capi";

export function equipIdForEntity(equips: Equip[], entity: string): string | null {
  return equips.find((e) => e.entity === entity)?.equipId ?? null;
}

export function entityForEquipId(equips: Equip[], equipId: string): string | null {
  return equips.find((e) => e.equipId === equipId)?.entity ?? null;
}

//! Point the orbit rig at an entity, reusing the `look` dtproperty the hall
//! navigator drives. Writing "0" first makes re-selecting the same entity a
//! fresh property change, which is what triggers the PropertyChanged timeline.
export function focusEntity(entity: string): void {
  we3dSetEntityProperty("cam_ob", "look", "0");
  we3dSetEntityProperty("cam_ob", "look", entity);
}

//! Subscribe to the player's equip_click events and translate them to equipIds.
export function useSceneSelection({
  equips,
  onSelect,
}: {
  equips: Equip[];
  onSelect: (equipId: string) => void;
}): void {
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.cmd !== "equip_click") return;
      const entity = e.data?.data?.entity ?? e.data?.data?.name;
      if (typeof entity !== "string") return;
      const equipId = equipIdForEntity(equips, entity);
      if (equipId) onSelect(equipId);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [equips, onSelect]);
}
