// Bridge to the We3D player.
//
// The player now runs as a canvas in THIS document (see we3d/player.ts and
// we3d/We3DCanvas.tsx), not in an iframe. Every export below keeps the
// signature it had in the iframe build, so callers did not change — but two
// things are materially better:
//
//   - `we3dCall` is a direct CAPI invocation, not a postMessage. The old path
//     was fire-and-forget across a frame boundary with no way to know whether
//     the call landed. This one still does not throw — see its docstring for
//     why a render-adjacent write must not — but it can at least tell a
//     dropped call from a delivered one, which the postMessage path could not.
//   - There is no `contentWindow` to reach through, so nothing here depends on
//     same-origin any more.
import { isPlayerReady, we3dCapi, type EntityProperty, type EntityRow } from "./player";

export type { EntityRow, EntityProperty };

//! Retained for the event page at `/`, which still embeds the player in an
//! iframe. The BMS shell no longer uses it.
export const WE3D_FRAME_ID = "we3d-frame";

//! Invoke a CAPI action by name. Unknown actions and a down bridge are both
//! no-ops rather than throws — this is called from render-adjacent code
//! (status tint writes) where a throw would take out a subtree over a scene
//! that simply is not up yet.
//!
//! A dropped call is logged at debug level, not warn: during the 60 s boot
//! every write legitimately lands here, and warning on each would bury the
//! real faults. Callers that need to know whether a write was delivered ask
//! `we3dBridgeReady()` first — that is exactly what `commitTintChanges` does.
export function we3dCall(action: string, ...params: unknown[]): void {
  const capi = we3dCapi() as unknown as Record<string, unknown> | null;
  if (!capi) {
    console.debug(`[we3d] ${action} dropped — bridge not up yet`);
    return;
  }
  const fn = capi[action];
  if (typeof fn !== "function") {
    console.warn(`[we3d] unknown CAPI action: ${action}`);
    return;
  }
  try {
    (fn as (...a: unknown[]) => unknown).apply(capi, params);
  } catch (err) {
    console.error(`[we3d] CAPI ${action} threw:`, err);
  }
}

//! Whether the CAPI bridge is actually reachable right now. False until the
//! engine has rendered its first frame and `Initialize()` has cwrap'd the
//! entity calls, even though the CAPI object itself may already exist.
//! Callers that write to the scene use this to tell a genuinely-delivered
//! write from one the bridge silently swallowed.
export function we3dBridgeReady(): boolean {
  return isPlayerReady();
}

//! One level of the entity tree: root entities for no/empty name, direct
//! children for a named entity. null while the bridge is not up yet or for
//! an unknown name.
export function we3dEntityChildren(name?: string): EntityRow[] | null {
  const rows = we3dCapi()?.EntityChildren(name) ?? null;
  return Array.isArray(rows) ? rows : null;
}

//! An entity's property table: [{name, value}] with stringified values.
export function we3dEntityProperties(name: string): EntityProperty[] | null {
  const rows = we3dCapi()?.EntityProperties(name) ?? null;
  return Array.isArray(rows) ? rows : null;
}

//! Enable/disable an entity (and with it its subtree's activity).
export function we3dSetEntityEnabled(name: string, enabled: boolean): void {
  we3dCapi()?.EntitySetEnabled(name, enabled ? 1 : 0);
}

//! Write a single property; values use the engine's stringified forms
//! ("Vec3(0,10,0)", "42", entity names for string properties).
export function we3dSetEntityProperty(name: string, key: string, value: string): void {
  we3dCapi()?.EntitySetProperty(name, key, value);
}

//! Send an authored message (MSG.Custom0…7 etc.) to an entity — triggers
//! the level's MessageReceived* timelines on it.
export function we3dSendEntityMessage(msg: string, name: string, varA = "", varB = ""): void {
  const capi = we3dCapi();
  if (capi && msg in capi.MSG) capi.EntitySendMessage(capi.MSG[msg]!, name, varA, varB);
}
