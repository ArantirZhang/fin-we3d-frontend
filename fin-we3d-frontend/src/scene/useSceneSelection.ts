// Two-way selection. 3D → UI depends on the scene emitting `equip_click`
// through NotifyHostWindow, which is unverified for this scene; if it never
// fires, UI → 3D camera focus still works and the app is not blocked.
import { useEffect } from "react";

import type { Equip } from "../dc/model";
import { we3dSetEntityProperty } from "../we3d/capi";
import { onWe3dNotify } from "../we3d/player";

//! Look up the equipId bound to a scene entity name, or null if nothing is
//! bound to it.
export function equipIdForEntity(equips: Equip[], entity: string): string | null {
  return equips.find((e) => e.entity === entity)?.equipId ?? null;
}

//! Look up the scene entity name bound to an equipId, or null if the
//! equipId is unknown.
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
    // Engine → app payloads arrive as a direct callback now that the player
    // runs in this document. The old window-message path also had to verify
    // `e.source` against the iframe, because any page or extension could post
    // a forged `equip_click`; with a direct callback the payload can only
    // have come from the engine, so that check is gone rather than merely
    // reimplemented.
    return onWe3dNotify((payload) => {
      try {
        const msg = payload as { cmd?: unknown; data?: { entity?: unknown; name?: unknown } };
        if (msg?.cmd !== "equip_click") return;
        const entity = msg.data?.entity ?? msg.data?.name;
        if (typeof entity !== "string") return;
        const equipId = equipIdForEntity(equips, entity);
        if (equipId) onSelect(equipId);
      } catch (error) {
        console.error("[useSceneSelection] scene notify handling failed:", error);
      }
    });
  }, [equips, onSelect]);
}
