// Bridge to the We3D player iframe. The player page (player/VlkPlayerSA_ra.html)
// listens for window messages of the shape { action, params } and invokes
// WE3D_CAPI[action](...params) — see its `window.onmessage` handler. It posts
// { cmd: "onstartup" } to its parent after the first rendered frame, and
// forwards engine NotifyHostWindow payloads as parsed JSON.
export const WE3D_FRAME_ID = "we3d-frame";

export function we3dCall(action: string, ...params: unknown[]): void {
  const frame = document.getElementById(WE3D_FRAME_ID) as HTMLIFrameElement | null;
  frame?.contentWindow?.postMessage({ action, params }, "*");
}

// Same-origin, the CAPI is also directly reachable on the iframe's window —
// used for calls with return values, which postMessage can't do.
// The explorer is LAZY: it never pulls the whole tree, only one level at a
// time via EntityChildren (roots for '', direct children for a name).
export type EntityRow = {
  name: string;
  class: string;
  childCount: number;
  enabled: boolean;
};
export type EntityProperty = { name: string; value: string };

type We3DCapi = {
  EntityChildren: (name?: string) => EntityRow[] | null;
  EntityProperties: (name: string) => EntityProperty[] | null;
  EntitySetEnabled: (name: string, enabled: number) => void;
  EntitySetProperty: (name: string, key: string, value: string) => void;
  EntitySendMessage: (msg: number, name: string, varA?: unknown, varB?: unknown) => void;
  MSG: Record<string, number>;
  EntityGetChildren?: (name: string) => string;
};

function we3dCapi(): We3DCapi | null {
  const frame = document.getElementById(WE3D_FRAME_ID) as HTMLIFrameElement | null;
  const w = frame?.contentWindow as (Window & { WE3D_CAPI?: We3DCapi }) | null;
  const capi = w?.WE3D_CAPI;
  // EntityGetChildren is cwrap'd by Initialize(); before that the bridge is
  // not ready even though the WE3D_CAPI object exists.
  return capi && typeof capi.EntityGetChildren === "function" ? capi : null;
}

//! Whether the CAPI bridge is actually reachable right now — false until
//! EntityGetChildren has been cwrap'd (see we3dCapi above), even though the
//! WE3D_CAPI object itself may already exist on the frame's window. Callers
//! that write to the scene (e.g. useEntityStatusTint) use this to tell a
//! genuinely-delivered write from one the bridge silently swallowed.
export function we3dBridgeReady(): boolean {
  return we3dCapi() !== null;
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
  if (capi && msg in capi.MSG) capi.EntitySendMessage(capi.MSG[msg], name, varA, varB);
}
