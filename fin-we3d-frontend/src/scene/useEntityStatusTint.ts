// Drives entity appearance from status. The mechanism is whatever the scene
// actually supports; `none` is a valid outcome and leaves the app working
// with UI-only status.
import { useEffect, useRef } from "react";

import { equipStatus } from "../dc/equip-status";
import type { Equip } from "../dc/model";
import type { SampleMap } from "../dc/store";
import type { SceneCommand } from "./commands";
import { runSceneCommands } from "./commands";

export type TintMechanism =
  | { kind: "style" }
  | { kind: "message"; msg: string }
  | { kind: "none" };

// A 2026-07-20 browser probe (docs/superpowers/notes/2026-07-20-scene-tint-probe.md)
// established there is currently no way to change a rack's appearance in the
// 3D view: the 8 rack entities are transform-only logical markers with no
// mesh of their own — the visible rack geometry is baked into the room's
// single `3F-DC-Room` mesh. `EntitySetEnabled` on a rack correctly flipped
// its internal `enabled` flag (confirmed via `EntityChildren`) yet changed
// nothing on screen, while disabling `3F-DC-Room` visibly hid the whole
// room. Neither `style` (tried "alarm"/"warn"/"ok"/"1"/"0"/a Vec4 colour)
// nor `EntitySendMessage(MSG.CustomN, …)` for N = 0…7 produced any visible
// change, and no console errors were raised. `none` below is therefore a
// probed finding, not a placeholder awaiting implementation. Fixing it is
// Vlk scene authoring (splitting the baked room mesh into per-rack
// geometry), not frontend work — once that exists, switching this constant
// to `{ kind: "style" }` or `{ kind: "message", msg: "CustomN" }` is the
// only change needed to light this layer up.
export const MECHANISM: TintMechanism = { kind: "none" };

//! One command per equip. Pure, so the tint protocol is testable without a
//! running player.
export function tintCommands(
  equips: Equip[],
  samples: SampleMap,
  now: number,
  mechanism: TintMechanism,
): SceneCommand[] {
  if (mechanism.kind === "none") return [];
  return equips.map((e) => {
    const { status } = equipStatus(e, samples, now);
    return mechanism.kind === "style"
      ? { kind: "property", entity: e.entity, key: "style", value: status }
      : { kind: "message", entity: e.entity, msg: mechanism.msg, varA: status };
  });
}

//! Push tints only when an entity's status actually changes — the scene does
//! not need a write per second per rack.
export function useEntityStatusTint({
  equips,
  samples,
  now,
  live,
}: {
  equips: Equip[];
  samples: SampleMap;
  now: number;
  live: boolean;
}): void {
  const lastSent = useRef(new Map<string, string>());

  useEffect(() => {
    if (!live) return;
    const changed = tintCommands(equips, samples, now, MECHANISM).filter((c) => {
      const value = c.kind === "property" ? c.value : c.varA;
      if (lastSent.current.get(c.entity) === value) return false;
      lastSent.current.set(c.entity, value);
      return true;
    });
    if (changed.length) runSceneCommands(changed);
  }, [equips, samples, now, live]);
}
