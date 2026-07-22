// TagOverlay's page-side gating: the `hidden` prop must collapse the whole
// overlay (the component stays MOUNTED so engine-pushed positions survive a
// storey switch — the engine only re-pushes when the camera or tag list
// changes, so an unmount would blank every pin until the next camera move),
// and `filterNode` must prune pins by node name at render time.
//
// The bridge is stubbed at the `player` module, same idiom as
// useEntityStatusTint.test.ts: we3d/capi.ts is NOT mocked, so the real
// readTags / names-by-class composition runs over the stub.
import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

const RACK_NODE = "数据设备_服务器机柜_服务器_334851";
const RETURN_NODE = "风口_风口_回风口_335829";

const TAGS_JSON = JSON.stringify({
  tags: [
    { node: RACK_NODE, text: "RACK 01", color: "#EAF4F4FF", visible: 1, offset: [0, 1.2, 0], center: [0, 1, 0] },
    { node: RETURN_NODE, text: "RETURN 335829", color: "#FFB020FF", visible: 1, offset: [0, 0.6, 0], center: [1, 1, 0] },
  ],
});

type Stub = {
  EntityGetChildren: (name: string) => unknown;
  EntityTree: (name: string) => unknown;
  EntityGetProperty: (name: string, key: string) => string;
  EntityAbsoluteEnabled: (name: string) => number;
  EntitySetProperty: (name: string, key: string, value: unknown) => void;
};

let bridge: Stub | null = {
  EntityGetChildren: () => [],
  EntityTree: () => [{ name: "bim_inf", class: "BimPrimitive", children: [] }],
  EntityGetProperty: (_name, key) => (key === "tags_json" ? TAGS_JSON : ""),
  EntityAbsoluteEnabled: () => 1,
  EntitySetProperty: () => {},
};

mock.module("../we3d/player", () => ({
  we3dCapi: () => bridge,
  isPlayerReady: () => bridge !== null,
  onWe3dTagPositions: (_fn: (p: unknown) => void) => () => {},
  onWe3dReady: (_fn: () => void) => () => {},
  bootPlayer: () => Promise.resolve(),
  resizePlayer: () => {},
}));

const { TagOverlay } = await import("./TagOverlay");

afterEach(() => {
  cleanup();
});

describe("TagOverlay gating", () => {
  test("renders one pin per visible tag by default", async () => {
    const { container } = render(<TagOverlay />);
    await waitFor(() => {
      expect(container.textContent).toContain("RACK 01");
      expect(container.textContent).toContain("RETURN 335829");
    });
  });

  test("filterNode prunes pins by node name at render time", async () => {
    const { container } = render(
      <TagOverlay filterNode={(node) => node === RACK_NODE} />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("RACK 01");
    });
    expect(container.textContent).not.toContain("RETURN 335829");
  });

  test("hidden collapses the overlay root but keeps it mounted", async () => {
    const { container } = render(<TagOverlay hidden />);
    await waitFor(() => {
      // Rows still build while hidden — the overlay is display:none, not gone.
      const root = container.firstElementChild as HTMLElement;
      expect(root).not.toBeNull();
      expect(root.style.display).toBe("none");
      expect(container.textContent).toContain("RACK 01");
    });
  });

  test("clicks fire only for nodes the clickable predicate admits", async () => {
    const clicks: string[] = [];
    const { getByText } = render(
      <TagOverlay
        onTagClick={(node) => clicks.push(node)}
        clickableNode={(node) => node === RACK_NODE}
      />,
    );
    await waitFor(() => {
      expect(getByText("RACK 01")).not.toBeNull();
    });
    // The label chip bubbles to the pin container's handler.
    fireEvent.click(getByText("RACK 01"));
    expect(clicks).toEqual([RACK_NODE]);
    fireEvent.click(getByText("RETURN 335829"));
    expect(clicks).toEqual([RACK_NODE]);
    // Only the clickable pin opts back into pointer events over the scene.
    const pin = getByText("RACK 01").parentElement as HTMLElement;
    const inert = getByText("RETURN 335829").parentElement as HTMLElement;
    expect(pin.style.pointerEvents).toBe("auto");
    expect(inert.style.pointerEvents).toBe("");
  });

  test("without a clickable predicate every pin takes clicks", async () => {
    const clicks: string[] = [];
    const { getByText } = render(<TagOverlay onTagClick={(node) => clicks.push(node)} />);
    await waitFor(() => {
      expect(getByText("RETURN 335829")).not.toBeNull();
    });
    fireEvent.click(getByText("RETURN 335829"));
    expect(clicks).toEqual([RETURN_NODE]);
  });

  test("selectedNode marks exactly its pin", async () => {
    const { getByText } = render(<TagOverlay selectedNode={RACK_NODE} />);
    await waitFor(() => {
      expect(getByText("RACK 01")).not.toBeNull();
    });
    const pin = getByText("RACK 01").parentElement as HTMLElement;
    const other = getByText("RETURN 335829").parentElement as HTMLElement;
    expect(pin.dataset.selected).toBe("true");
    expect(other.dataset.selected).toBeUndefined();
    // Raised above overlapping neighbours so the marker cannot drown.
    expect(pin.style.zIndex).toBe("1");
  });
});
