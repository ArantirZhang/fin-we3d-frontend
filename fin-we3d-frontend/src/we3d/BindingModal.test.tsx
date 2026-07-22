import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

afterEach(cleanup);

mock.module("./westack", () => ({
  wsRoots: async () => [{ id: "p1", name: "Return Air Temp", markers: ["point"], hasValue: true }],
  wsChildren: async () => [],
  wsValue: async () => 36.7,
}));
mock.module("./EntityTreePanel", () => ({
  // A stub target pane: one button that reports a fixed entity+property, standing
  // in for the embedded EntityTreePanel's onPickProperty callback.
  EntityTreePanel: ({ onPickProperty }: { onPickProperty?: (e: string, p: string) => void }) => (
    <button type="button" onClick={() => onPickProperty?.("AirVent-1", "temperature")}>pick-target</button>
  ),
}));

const { BindingModal } = await import("./BindingModal");

describe("BindingModal", () => {
  test("authors a binding from a westack source + a vlk target and saves it", async () => {
    let saved: unknown = null;
    render(<BindingModal bindings={[]} onClose={() => {}} onSave={async (n) => { saved = n; }} />);

    // pick the source (a value node in the westack tree)
    fireEvent.click(await screen.findByText("Return Air Temp"));
    // pick the target via the stub picker
    fireEvent.click(screen.getByText("pick-target"));
    // bind
    fireEvent.click(screen.getByRole("button", { name: /^Bind$/ }));

    await waitFor(() => expect(saved).not.toBeNull());
    const list = saved as any[];
    expect(list).toHaveLength(1);
    expect(list[0].src.entityId).toBe("p1");
    expect(list[0].target).toEqual({ entity: "AirVent-1", property: "temperature" });
    expect(list[0].enabled).toBe(true);
  });

  test("shows a save error and does not clear the compose form when onSave rejects", async () => {
    const onSave = mock(async () => {
      throw new Error("network down");
    });
    render(<BindingModal bindings={[]} onClose={() => {}} onSave={onSave} />);

    fireEvent.click(await screen.findByText("Return Air Temp"));
    fireEvent.click(screen.getByText("pick-target"));
    fireEvent.click(screen.getByRole("button", { name: /^Bind$/ }));

    await screen.findByText(/failed|error/i);

    // onSave was attempted exactly once and the compose form was NOT reset —
    // the target is still shown (not the "— target —" placeholder) and no
    // new binding row was added, so a second Bind click wouldn't silently
    // no-op or duplicate the binding.
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(screen.getByText("AirVent-1.temperature")).toBeDefined();
    expect(screen.getByText("No bindings yet.")).toBeDefined();
  });
});
