import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, renderHook } from "@testing-library/react";

import type { Equip } from "../dc/model";
import { WE3D_FRAME_ID } from "../we3d/capi";
import { entityForEquipId, equipIdForEntity, useSceneSelection } from "./useSceneSelection";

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

// Mocks the message event rather than requiring a live player: mounts a real
// <iframe id={WE3D_FRAME_ID}> so its `contentWindow` is available to compare
// against, then dispatches MessageEvents on `window` with that contentWindow
// as `source` (or another frame's, to exercise the source-mismatch guard).
describe("useSceneSelection", () => {
  afterEach(() => {
    cleanup();
    document.getElementById(WE3D_FRAME_ID)?.remove();
    document.getElementById("other-frame")?.remove();
  });

  function mountSceneFrame(): HTMLIFrameElement {
    const frame = document.createElement("iframe");
    frame.id = WE3D_FRAME_ID;
    document.body.appendChild(frame);
    return frame;
  }

  test("maps a well-formed equip_click from the scene frame to the right equipId", () => {
    const frame = mountSceneFrame();
    const onSelect = mock((_id: string) => {});
    renderHook(() => useSceneSelection({ equips, onSelect }));

    window.dispatchEvent(
      new MessageEvent("message", {
        data: { cmd: "equip_click", data: { entity: "Servers#16F1" } },
        source: frame.contentWindow,
      }),
    );

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("rack-02");
  });

  test("ignores a message whose source is not the scene frame", () => {
    mountSceneFrame();
    const other = document.createElement("iframe");
    other.id = "other-frame";
    document.body.appendChild(other);

    const onSelect = mock((_id: string) => {});
    renderHook(() => useSceneSelection({ equips, onSelect }));

    window.dispatchEvent(
      new MessageEvent("message", {
        data: { cmd: "equip_click", data: { entity: "Servers#16F1" } },
        source: other.contentWindow,
      }),
    );

    expect(onSelect).not.toHaveBeenCalled();
  });

  test("does not throw and does not select on a malformed payload", () => {
    const frame = mountSceneFrame();
    const onSelect = mock((_id: string) => {});
    renderHook(() => useSceneSelection({ equips, onSelect }));

    // A payload shaped so reading it throws — e.g. from a script that posts
    // a Proxy or a getter-backed object — must be caught, not propagated.
    const throwingData = {
      get cmd(): string {
        throw new Error("boom");
      },
    };

    expect(() => {
      window.dispatchEvent(new MessageEvent("message", { data: throwingData, source: frame.contentWindow }));
      window.dispatchEvent(new MessageEvent("message", { data: null, source: frame.contentWindow }));
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { cmd: "equip_click", data: "not-an-object" },
          source: frame.contentWindow,
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { cmd: "equip_click", data: { entity: 42 } },
          source: frame.contentWindow,
        }),
      );
    }).not.toThrow();

    expect(onSelect).not.toHaveBeenCalled();
  });
});
