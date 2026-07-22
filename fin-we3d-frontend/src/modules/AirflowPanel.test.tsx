// The panel's contract with the engine: initial state comes FROM the engine
// (discovered by class, rendered only after a successful read), every control
// writes the editor-style stringified property back, and the BIM debug toggle
// fans out to every BimPrimitive. Bridge stubbed at the player module — the
// real capi composition runs on top, same idiom as useEntityStatusTint.test.
import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

const props = new Map<string, string>([
  ["AirFlowVolume/streamlines", "1"],
  ["AirFlowVolume/slices", "0"],
  ["AirFlowVolume/slice_pos", "0.35"],
  ["bim_inf/debug", "0"],
]);
const writes: Array<[string, string, string]> = [];

const bridge = {
  EntityGetChildren: () => [],
  EntityTree: () => [
    { name: "AirFlowVolume", class: "AirFlowVolume", children: [] },
    { name: "bim_inf", class: "BimPrimitive", children: [] },
  ],
  EntityGetProperty: (name: string, key: string) => props.get(`${name}/${key}`) ?? "",
  EntitySetProperty: (name: string, key: string, value: string) => {
    writes.push([name, key, value]);
  },
};

mock.module("../we3d/player", () => ({
  we3dCapi: () => bridge,
  isPlayerReady: () => true,
  onWe3dReady: (_fn: () => void) => () => {},
  bootPlayer: () => Promise.resolve(),
  resizePlayer: () => {},
}));

const { AirflowPanel } = await import("./AirflowPanel");

afterEach(() => {
  cleanup();
  writes.length = 0;
});

describe("AirflowPanel", () => {
  test("initial state mirrors the engine's properties", async () => {
    const { getByText } = render(<AirflowPanel />);
    await waitFor(() => {
      expect(getByText("Pos 0.35")).not.toBeNull();
    });
    // Streams chip reads active (engine said "1"), Slice not — pinned via
    // the toggles below rather than inspecting Chip internals here.
  });

  test("toggles write stringified bools; slider writes slice_pos", async () => {
    const { getByText, getByLabelText } = render(<AirflowPanel />);
    await waitFor(() => expect(getByText("Streams")).not.toBeNull());

    fireEvent.click(getByText("Streams")); // was "1" → off
    expect(writes).toContainEqual(["AirFlowVolume", "streamlines", "0"]);

    fireEvent.click(getByText("Slice")); // was "0" → on
    expect(writes).toContainEqual(["AirFlowVolume", "slices", "1"]);

    fireEvent.change(getByLabelText("Slice position"), { target: { value: "0.8" } });
    expect(writes).toContainEqual(["AirFlowVolume", "slice_pos", "0.8"]);
    expect(getByText("Pos 0.80")).not.toBeNull();
  });

  test("BIM debug fans out to every BimPrimitive", async () => {
    const { getByText } = render(<AirflowPanel />);
    await waitFor(() => expect(getByText("BIM debug")).not.toBeNull());
    fireEvent.click(getByText("BIM debug")); // engine said "0" → on
    expect(writes).toContainEqual(["bim_inf", "debug", "1"]);
  });
});
