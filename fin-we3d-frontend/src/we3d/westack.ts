// Browser client for westack's entity API — the binding engine + the modal.
// The standalone-vs-hosted transport (the /westack/api proxy vs /api + session
// auth) lives in westackTransport.ts and is shared with dc/westack-dc.ts. Kept
// dependency-free/framework-free and unit-testable with a stubbed `fetch`.
import { wsFetch } from "./westackTransport";

export type WsRow = { id: string; name: string; markers: string[]; hasValue: boolean };

type RawEntity = { id: string; name: string; markers?: string[]; properties?: Record<string, unknown> };

async function getJson(path: string): Promise<any> {
  const res = await wsFetch(path);
  if (!res.ok) throw new Error(`westack ${path} → ${res.status}`);
  return res.json();
}

function toRow(e: RawEntity): WsRow {
  const props = e.properties ?? {};
  const dis = typeof props.dis === "string" ? props.dis : undefined;
  return {
    id: e.id,
    name: dis || e.name,
    markers: e.markers ?? [],
    hasValue: props.value !== undefined,
  };
}

export async function wsRoots(): Promise<WsRow[]> {
  const { items } = (await getJson(`/entities?marker=systemRoot&limit=10`)) as { items: RawEntity[] };
  const entitiesRoot = items.find((e) => e.name === "entities");
  if (!entitiesRoot) return [];
  return wsChildren(entitiesRoot.id);
}

export async function wsChildren(id: string): Promise<WsRow[]> {
  const { items } = (await getJson(`/entities/${encodeURIComponent(id)}/children`)) as { items: RawEntity[] };
  return items.filter((e) => !(e.markers ?? []).includes("we3dBindings")).map(toRow);
}

export async function wsValue(id: string): Promise<number | string | boolean | null> {
  const r = (await getJson(`/entities/${encodeURIComponent(id)}/value`)) as { value: unknown };
  const v = r.value;
  if (v == null || typeof v === "number" || typeof v === "string" || typeof v === "boolean") {
    return v ?? null;
  }
  return null;
}

const CONFIG_NAME = "we3d-scene-bindings";
const CONFIG_MARKER = "we3dBindings";

export async function loadBindingsRaw(): Promise<{ entityId: string; json: string }> {
  const { items } = (await getJson(`/entities?marker=${CONFIG_MARKER}&limit=1`)) as { items: RawEntity[] };
  const existing = items[0];
  if (existing) {
    const json = typeof existing.properties?.bindings === "string" ? (existing.properties.bindings as string) : "[]";
    return { entityId: existing.id, json };
  }
  const res = await wsFetch(`/entities`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: CONFIG_NAME, markers: [CONFIG_MARKER], properties: { bindings: "[]" } }),
  });
  if (!res.ok) throw new Error(`westack create config entity → ${res.status}`);
  const created = (await res.json()) as RawEntity;
  return { entityId: created.id, json: "[]" };
}

export async function saveBindingsRaw(entityId: string, json: string): Promise<void> {
  // westack's PUT /:id REPLACES the property bag (there is no merge-PATCH route),
  // so read the current props, set `bindings`, and PUT the whole bag back —
  // preserving anything else on the config entity.
  const current = (await getJson(`/entities/${encodeURIComponent(entityId)}`)) as {
    properties?: Record<string, unknown>;
  };
  const properties = { ...(current.properties ?? {}), bindings: json };
  const res = await wsFetch(`/entities/${encodeURIComponent(entityId)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ properties }),
  });
  if (!res.ok) throw new Error(`westack save bindings → ${res.status}`);
}
