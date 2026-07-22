import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

afterEach(cleanup);

// Records enable/disable writes so the power-dot test can assert the exact
// call, not just that nothing threw. Roots are AirVent-1 (a flat leaf) and
// Rack-1 (expandable, one child Fan-1 — a distinct name so findByText can't
// match two rows at once).
const enableCalls: Array<[string, boolean]> = [];
mock.module("./capi", () => ({
  we3dEntityChildren: (name?: string) => {
    if (name === undefined)
      return [
        { name: "Rack-1", class: "Rack", childCount: 1, enabled: true },
        { name: "AirVent-1", class: "AirVent", childCount: 0, enabled: true },
      ];
    if (name === "Rack-1") return [{ name: "Fan-1", class: "Fan", childCount: 0, enabled: true }];
    return [];
  },
  we3dEntityProperties: (name: string) =>
    name === "AirVent-1" ? [{ name: "temperature", value: "18" }, { name: "speed", value: "0" }] : [],
  we3dSetEntityEnabled: (name: string, enabled: boolean) => {
    enableCalls.push([name, enabled]);
  },
}));

const { EntityTreePanel } = await import("./EntityTreePanel");

describe("EntityTreePanel — embedded target pane", () => {
  test("picks an entity+property and reports it via onPickProperty", async () => {
    const picked: string[] = [];
    render(<EntityTreePanel live embedded onPickProperty={(e, p) => picked.push(`${e}.${p}`)} />);

    fireEvent.click(await screen.findByText("AirVent-1"));
    fireEvent.click(await screen.findByText("temperature"));

    expect(picked).toEqual(["AirVent-1.temperature"]);
  });

  test("expands a root to reveal its child", async () => {
    render(<EntityTreePanel live embedded onPickProperty={() => {}} />);

    const rootRow = await screen.findByText("Rack-1");
    const expandBtn = rootRow.closest(".etp-row")?.querySelector("button.etp-expand");
    expect(expandBtn).toBeTruthy();
    fireEvent.click(expandBtn as HTMLElement);

    expect(await screen.findByText("Fan-1")).toBeDefined();
  });

  test("the power dot enables/disables the entity", async () => {
    enableCalls.length = 0;
    render(<EntityTreePanel live embedded onPickProperty={() => {}} />);

    const row = (await screen.findByText("AirVent-1")).closest(".etp-row");
    const dot = row?.querySelector("button.etp-power");
    fireEvent.click(dot as HTMLElement);

    // enabled: true → click writes disabled, and the row picks up is-disabled.
    expect(enableCalls).toEqual([["AirVent-1", false]]);
    expect(row?.className).toContain("is-disabled");
  });
});
