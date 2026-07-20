import { describe, expect, test } from "bun:test";

import type { Equip } from "../dc/model";
import { entityForEquipId, equipIdForEntity } from "./useSceneSelection";

const equips: Equip[] = [
  { equipId: "rack-01", kind: "rack", entity: "Servers", points: [], thresholds: {} },
  { equipId: "rack-02", kind: "rack", entity: "Servers#16F1", points: [], thresholds: {} },
];

describe("equipIdForEntity", () => {
  test("maps a scene entity to its equip", () => {
    expect(equipIdForEntity(equips, "Servers#16F1")).toBe("rack-02");
  });

  test("returns null for an entity that is bound to nothing", () => {
    expect(equipIdForEntity(equips, "Chiller#188E")).toBeNull();
  });
});

describe("entityForEquipId", () => {
  test("maps an equip back to its scene entity", () => {
    expect(entityForEquipId(equips, "rack-01")).toBe("Servers");
  });

  test("returns null for an unknown equipId", () => {
    expect(entityForEquipId(equips, "rack-99")).toBeNull();
  });
});
