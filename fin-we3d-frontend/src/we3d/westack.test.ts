import { afterEach, describe, expect, test } from "bun:test";

import { wsChildren, wsRoots, wsValue, loadBindingsRaw, saveBindingsRaw } from "./westack";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function stub(routes: Record<string, unknown>) {
  const calls: { url: string; method: string; body?: string }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? String(init.body) : undefined });
    const key = `${method} ${new URL(url, "http://x").pathname}${new URL(url, "http://x").search}`;
    const body = routes[key] ?? routes[`${method} ${new URL(url, "http://x").pathname}`];
    if (body === undefined) return new Response("not stubbed: " + key, { status: 404 });
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

describe("westack client", () => {
  test("wsRoots returns children of the entities system root", async () => {
    stub({
      "GET /westack/api/entities?marker=systemRoot&limit=10": {
        items: [{ id: "root-e", name: "entities", markers: ["systemRoot"] }],
      },
      "GET /westack/api/entities/root-e/children": {
        items: [{ id: "dc", name: "dc", properties: { dis: "DataCenter" }, markers: ["site"] }],
      },
    });
    const rows = await wsRoots();
    expect(rows).toEqual([{ id: "dc", name: "DataCenter", markers: ["site"], hasValue: false }]);
  });

  test("wsChildren maps dis→name and flags value nodes", async () => {
    stub({
      "GET /westack/api/entities/dc/children": {
        items: [
          { id: "p1", name: "p1", properties: { dis: "Return Air Temp", value: 36.7 }, markers: ["point"] },
          { id: "f1", name: "f1", properties: { dis: "Floor3" }, markers: ["floor"] },
        ],
      },
    });
    expect(await wsChildren("dc")).toEqual([
      { id: "p1", name: "Return Air Temp", markers: ["point"], hasValue: true },
      { id: "f1", name: "Floor3", markers: ["floor"], hasValue: false },
    ]);
  });

  test("wsChildren hides the we3dBindings config entity from the tree", async () => {
    stub({
      "GET /westack/api/entities/dc/children": {
        items: [
          { id: "f1", name: "f1", properties: { dis: "Floor3" }, markers: ["floor"] },
          { id: "cfg", name: "we3d-scene-bindings", properties: {}, markers: ["we3dBindings"] },
        ],
      },
    });
    expect(await wsChildren("dc")).toEqual([
      { id: "f1", name: "Floor3", markers: ["floor"], hasValue: false },
    ]);
  });

  test("wsValue reads the decoded value", async () => {
    stub({ "GET /westack/api/entities/p1/value": { id: "p1", property: "value", value: 36.7 } });
    expect(await wsValue("p1")).toBe(36.7);
  });

  test("loadBindingsRaw finds the existing config entity", async () => {
    stub({
      "GET /westack/api/entities?marker=we3dBindings&limit=1": {
        items: [{ id: "cfg", name: "we3d-scene-bindings", markers: ["we3dBindings"], properties: { bindings: "[1]" } }],
      },
    });
    expect(await loadBindingsRaw()).toEqual({ entityId: "cfg", json: "[1]" });
  });

  test("loadBindingsRaw creates the config entity when none exists", async () => {
    const calls = stub({
      "GET /westack/api/entities?marker=we3dBindings&limit=1": { items: [] },
      "POST /westack/api/entities": { id: "cfg-new", properties: { bindings: "[]" } },
    });
    expect(await loadBindingsRaw()).toEqual({ entityId: "cfg-new", json: "[]" });
    const post = calls.find((c) => c.method === "POST");
    expect(JSON.parse(post!.body!)).toEqual({
      name: "we3d-scene-bindings",
      markers: ["we3dBindings"],
      properties: { bindings: "[]" },
    });
  });

  test("saveBindingsRaw read-merges current properties and PUTs the whole bag", async () => {
    const calls = stub({
      "GET /westack/api/entities/cfg": { id: "cfg", properties: { bindings: "[]", keepMe: "x" } },
      "PUT /westack/api/entities/cfg": { id: "cfg" },
    });
    await saveBindingsRaw("cfg", "[7]");
    const put = calls.find((c) => c.method === "PUT" && c.url.includes("/westack/api/entities/cfg"));
    expect(put).toBeDefined();
    expect(JSON.parse(put!.body!)).toEqual({ properties: { bindings: "[7]", keepMe: "x" } });
  });
});
