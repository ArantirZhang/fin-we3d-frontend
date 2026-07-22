// The seed table is the app's durable tag home, so its shape IS the
// contract: every seeded node must classify into a filterable category, and
// the equip bindings the Live page resolves clicks against must point at the
// plant fixture's real rack ids.
import { describe, expect, test } from "bun:test";

import { TAG_SEEDS, tagCategory, tagEquipIds } from "./tagSeeds";

describe("tagCategory", () => {
  test("classifies the three BIM node families", () => {
    expect(tagCategory("数据设备_服务器机柜_服务器_334851")).toBe("rack");
    expect(tagCategory("风口_风口_回风口_335829")).toBe("return");
    expect(tagCategory("风口_风口_送风口_336776")).toBe("supply");
  });

  test("returns null outside the known families", () => {
    expect(tagCategory("something_else_42")).toBeNull();
  });

  test("every seeded node classifies — none silently unfilterable", () => {
    for (const seeds of Object.values(TAG_SEEDS)) {
      for (const s of seeds) {
        expect(tagCategory(s.node)).not.toBeNull();
      }
    }
  });
});

describe("tagEquipIds", () => {
  test("binds exactly the eight plant-fixture racks", () => {
    const map = tagEquipIds();
    expect(map.size).toBe(8);
    expect(map.get("数据设备_服务器机柜_服务器_334851")).toBe("rack-01");
    expect(map.get("数据设备_服务器机柜_服务器_335743")).toBe("rack-08");
    expect([...map.values()].every((id) => /^rack-0[1-8]$/.test(id))).toBe(true);
  });
});
