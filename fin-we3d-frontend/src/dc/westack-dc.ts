// The westack datacenter dataset. Requests go through the shared wsFetch
// transport (../we3d/westackTransport.ts): the /westack/api dev proxy when
// standalone, /api + the user's session auth when hosted under a westack mount.
//
// The FIN-haystack import carries the authoritative BIM mapping: every
// datacenter equip (32 racks + 36 vents) has `properties.dcKind`,
// `properties.bimElementId` — the Revit element id that also terminates the
// BIM node names the tag overlay pins — and `properties.dis`, the human
// name. Entity `name` is the opaque haystack id; never match on it. Points
// hang under an equip as its CHILDREN (`GET /api/entities/:id/children`),
// not via an equipRef property.
//
// This module deliberately does NOT feed the plant model (usePlant stays on
// the checked-in fixture); it backs the tag-selection detail panel only.
// Folding westack into the full ConfigStore/PointSource swap is the planned
// follow-up (config-local.ts: "FinRecordConfigStore arrives later").

import { wsFetch, type FetchFn } from "../we3d/westackTransport";

export type WestackDcEquip = {
  id: string;
  dis: string;
  dcKind: "rack" | "vent";
  bimElementId: number;
  we3dEntity: string | null;
};

export type WestackPoint = {
  id: string;
  dis: string;
  value: number | string | null;
  unit: string | null;
  //! True when the FIN import marked the point writable — the link relays a
  //! westack value write to FIN's pointWrite (level 16).
  writable: boolean;
};

type WestackEntity = {
  id?: unknown;
  markers?: unknown;
  properties?: Record<string, unknown>;
};

//! Trailing `_<digits>` of a BIM node name → element id, or null. This is
//! the join key between a tag pin and its westack equip.
export function bimElementIdOfNode(node: string): number | null {
  const m = /_(\d+)$/.exec(node);
  return m ? Number(m[1]) : null;
}

//! Entities payload → the datacenter equips, keyed for tag resolution.
export function mapDcEquips(items: unknown): WestackDcEquip[] {
  if (!Array.isArray(items)) return [];
  const out: WestackDcEquip[] = [];
  for (const raw of items as WestackEntity[]) {
    const p = raw?.properties ?? {};
    const dcKind = p["dcKind"];
    const bim = p["bimElementId"];
    if (dcKind !== "rack" && dcKind !== "vent") continue;
    if (typeof raw.id !== "string" || typeof bim !== "number") continue;
    out.push({
      id: raw.id,
      dis: typeof p["dis"] === "string" ? p["dis"] : raw.id,
      dcKind,
      bimElementId: bim,
      we3dEntity: typeof p["we3dEntity"] === "string" ? p["we3dEntity"] : null,
    });
  }
  return out;
}

//! Children payload → the equip's points (entities carrying the `point`
//! marker), in listing order.
export function mapEquipPoints(items: unknown): WestackPoint[] {
  if (!Array.isArray(items)) return [];
  const out: WestackPoint[] = [];
  for (const raw of items as WestackEntity[]) {
    const markers = Array.isArray(raw?.markers) ? raw.markers : [];
    if (!markers.includes("point")) continue;
    if (typeof raw.id !== "string") continue;
    const p = raw?.properties ?? {};
    const value = p["value"];
    out.push({
      id: raw.id,
      dis: typeof p["dis"] === "string" ? p["dis"] : "point",
      value: typeof value === "number" || typeof value === "string" ? value : null,
      unit: typeof p["unit"] === "string" ? p["unit"] : null,
      writable: p["writable"] === true,
    });
  }
  return out;
}

//! Set a point's value — westack updates the entity immediately (the next
//! poll reads it back) and, for fin-haystack-linked writable points, relays
//! the write to FIN as a level-16 pointWrite.
export async function writeWestackPointValue(
  pointId: string,
  value: number | string | boolean,
  fetchImpl: FetchFn = fetch,
): Promise<void> {
  const res = await wsFetch(`/entities/${encodeURIComponent(pointId)}/value`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ value }),
  }, fetchImpl);
  if (!res.ok) throw new Error(`westack write ${res.status}`);
}

async function getItems(path: string, fetchImpl: FetchFn): Promise<unknown> {
  const res = await wsFetch(path, {}, fetchImpl);
  if (!res.ok) throw new Error(`westack ${res.status}`);
  const body = (await res.json()) as { items?: unknown };
  return body?.items ?? [];
}

export async function fetchWestackDcEquips(fetchImpl: FetchFn = fetch): Promise<WestackDcEquip[]> {
  return mapDcEquips(await getItems("/entities?limit=500", fetchImpl));
}

export async function fetchWestackEquipPoints(
  equipId: string,
  fetchImpl: FetchFn = fetch,
): Promise<WestackPoint[]> {
  return mapEquipPoints(
    await getItems(`/entities/${encodeURIComponent(equipId)}/children`, fetchImpl),
  );
}
