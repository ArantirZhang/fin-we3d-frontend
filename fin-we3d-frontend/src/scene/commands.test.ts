import { describe, expect, test } from "bun:test";

import { hallCommands } from "./commands";

const hall = { id: "3F-DC-Room", label: "Data Hall 3F", floor: 3, lookEntity: "3F_POS_LOOK" };

describe("hallCommands", () => {
  test("selecting a hall sets the floor and retargets the camera", () => {
    expect(hallCommands(hall)).toEqual([
      { kind: "property", entity: "FloorManager", key: "floor", value: "3" },
      { kind: "property", entity: "cam_ob", key: "look", value: "3F_POS_LOOK" },
    ]);
  });

  test("deselecting collapses to floor 0 and resets the rig", () => {
    expect(hallCommands(null)).toEqual([
      { kind: "property", entity: "FloorManager", key: "floor", value: "0" },
      { kind: "property", entity: "cam_ob", key: "look", value: "0" },
      { kind: "message", entity: "cam_ob_default", msg: "Custom7", varA: "reset" },
    ]);
  });

  test("a hall with no camera target only moves the floor", () => {
    expect(hallCommands({ id: "2F", label: "Level 2", floor: 2 })).toEqual([
      { kind: "property", entity: "FloorManager", key: "floor", value: "2" },
    ]);
  });
});
