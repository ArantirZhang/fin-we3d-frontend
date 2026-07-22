// The FIN-haystack import's shape IS the contract these helpers pin: dcKind
// + numeric bimElementId select an equip, `dis` is the display name (entity
// `name` is an opaque haystack id and must never be used), and points are
// `point`-marked CHILDREN of the equip.
import { describe, expect, test } from "bun:test";

import {
  bimElementIdOfNode,
  fetchWestackDcEquips,
  fetchWestackEquipPoints,
  mapDcEquips,
  mapEquipPoints,
} from "./westack-dc";

const rack = (over: Record<string, unknown> = {}) => ({
  id: "w-1",
  name: "p-test-r-31f2f520-73ca4aba",
  markers: ["equip"],
  properties: {
    dis: "Rack 16",
    dcKind: "rack",
    bimElementId: 335774,
    we3dEntity: "AirVent-Heat-335774",
    ...over,
  },
});

describe("bimElementIdOfNode", () => {
  test("parses the trailing element id off a BIM node name", () => {
    expect(bimElementIdOfNode("数据设备_服务器机柜_服务器_335774")).toBe(335774);
    expect(bimElementIdOfNode("风口_风口_回风口_335829")).toBe(335829);
  });

  test("returns null when no trailing id exists", () => {
    expect(bimElementIdOfNode("no-id-here")).toBeNull();
  });
});

describe("mapDcEquips", () => {
  test("keeps rack/vent dcKinds and reads dis, not the haystack name", () => {
    const out = mapDcEquips([rack()]);
    expect(out).toEqual([
      {
        id: "w-1",
        dis: "Rack 16",
        dcKind: "rack",
        bimElementId: 335774,
        we3dEntity: "AirVent-Heat-335774",
      },
    ]);
  });

  test("drops entities without dcKind or a numeric bimElementId", () => {
    expect(mapDcEquips([rack({ dcKind: undefined })])).toEqual([]);
    expect(mapDcEquips([rack({ bimElementId: "335774" })])).toEqual([]);
    expect(mapDcEquips([{ id: "x", properties: { dis: "CPU Load" } }])).toEqual([]);
    expect(mapDcEquips("not-an-array")).toEqual([]);
  });
});

describe("mapEquipPoints", () => {
  test("keeps point-marked children with value and unit", () => {
    const out = mapEquipPoints([
      { id: "p1", markers: ["point", "cpu"], properties: { dis: "CPU Load", value: 45.8, unit: "%" } },
      { id: "n1", markers: ["equip"], properties: { dis: "not a point" } },
      { id: "p2", markers: ["point"], properties: { dis: "Power" } },
    ]);
    expect(out).toEqual([
      { dis: "CPU Load", value: 45.8, unit: "%" },
      { dis: "Power", value: null, unit: null },
    ]);
  });
});

describe("fetchers", () => {
  test("fetch through the westack proxy and unwrap items", async () => {
    const calls: string[] = [];
    const stub = (url: string) => {
      calls.push(url);
      return Promise.resolve(
        new Response(JSON.stringify({ items: [rack()] }), { status: 200 }),
      );
    };
    const equips = await fetchWestackDcEquips(stub);
    expect(equips).toHaveLength(1);
    const points = await fetchWestackEquipPoints("w-1", stub);
    expect(points).toEqual([]);
    expect(calls).toEqual([
      "/westack/api/entities?limit=500",
      "/westack/api/entities/w-1/children",
    ]);
  });

  test("non-OK responses reject rather than returning empties", async () => {
    const stub = () => Promise.resolve(new Response("nope", { status: 503 }));
    await expect(fetchWestackDcEquips(stub)).rejects.toThrow("westack 503");
  });
});
