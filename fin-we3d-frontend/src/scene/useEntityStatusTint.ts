// Drives entity appearance from status. The mechanism is whatever the scene
// actually supports; `none` is a valid outcome and leaves the app working
// with UI-only status.
import { useEffect, useRef } from "react";

import { equipStatus } from "../dc/equip-status";
import type { Equip } from "../dc/model";
import type { SampleMap } from "../dc/store";
import { we3dBridgeReady } from "../we3d/capi";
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

//! A command's own delivered value — the same "what did we actually tell the
//! scene" projection the diff and the cache write must agree on.
function commandValue(c: SceneCommand): string {
  return c.kind === "property" ? c.value : c.varA;
}

//! Only the commands whose cached value actually differs from the newly
//! computed one — an unchanged status is not a "change" and must not be
//! resent every tick. Read-only: never mutates `cache`, so it is safe to
//! call again against the same commands to check whether a prior send
//! actually landed (see commitTintChanges).
export function diffTint(commands: SceneCommand[], cache: ReadonlyMap<string, string>): SceneCommand[] {
  return commands.filter((c) => cache.get(c.entity) !== commandValue(c));
}

//! Delivers an already-diffed batch, and marks it as sent, only once the
//! bridge has actually accepted it. `we3dSetEntityProperty` /
//! `we3dSendEntityMessage` silently no-op while the CAPI bridge isn't up yet
//! (we3d/capi.ts — the same startup race EntityTreePanel.tsx retries
//! 10×500ms for). Caching a write as delivered before confirming that would
//! drop an entity's first paint for good, since this hook only emits on
//! change: leaving the cache untouched here is what makes the next tick
//! retry. `bridgeReady` and `send` are parameters rather than direct module
//! calls so this is unit-testable without a live player or an active
//! MECHANISM.
export function commitTintChanges(
  changed: SceneCommand[],
  cache: Map<string, string>,
  bridgeReady: () => boolean,
  send: (cmds: SceneCommand[]) => void,
): void {
  if (changed.length === 0 || !bridgeReady()) return;
  for (const c of changed) cache.set(c.entity, commandValue(c));
  send(changed);
}

//! Drops cache entries for entities no longer present in `equips`. Config
//! loads once today so this is currently unreachable, but the configurator
//! will reload config and re-bind entity names — a stale entry surviving
//! that would wrongly suppress the genuinely-needed first send for a
//! re-bound entity.
export function pruneStaleCache(cache: Map<string, string>, equips: Equip[]): void {
  const entities = new Set(equips.map((e) => e.entity));
  for (const key of cache.keys()) {
    if (!entities.has(key)) cache.delete(key);
  }
}

//! Push tints only when an entity's status actually changes — the scene does
//! not need a write per second per rack.
export function useEntityStatusTint({
  equips,
  samples,
  now,
  live,
  // Defaults to the module constant, so production callers (who pass
  // nothing) are unaffected. This is a real seam, not a testability hack:
  // it lets tests drive the actual diff/cache/dispatch composition with an
  // active mechanism, something MECHANISM being `none` otherwise makes
  // unreachable through the hook's public surface. Nothing about production
  // behaviour changes — the default is still the same probed `none`.
  mechanism = MECHANISM,
}: {
  equips: Equip[];
  samples: SampleMap;
  now: number;
  live: boolean;
  mechanism?: TintMechanism;
}): void {
  const lastSent = useRef(new Map<string, string>());

  useEffect(() => {
    const cache = lastSent.current;
    pruneStaleCache(cache, equips);
    if (!live) {
      // Nothing sent while not live is actually painted in the scene — the
      // engine resets entities to their defaults across a reboot. Without
      // this, a later live=true would see stale cache entries and wrongly
      // suppress the first (and only real) send for entities whose status
      // happens not to have changed since the last live session.
      cache.clear();
      return;
    }
    const changed = diffTint(tintCommands(equips, samples, now, mechanism), cache);
    commitTintChanges(changed, cache, we3dBridgeReady, runSceneCommands);
  }, [equips, samples, now, live, mechanism]);
}
