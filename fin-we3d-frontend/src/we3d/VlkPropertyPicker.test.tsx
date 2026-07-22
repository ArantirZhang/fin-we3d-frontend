import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

afterEach(cleanup);

// Stub the capi bridge the picker reads from. Roots are AirVent-1 (a flat
// leaf, childCount: 0) and Rack-1 (an expandable root, childCount: 1) whose
// one child is Fan-1 — kept a distinct name from AirVent-1 so the expand
// test's findByText can't match two rows at once.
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
}));

const { VlkPropertyPicker } = await import("./VlkPropertyPicker");

describe("VlkPropertyPicker", () => {
  test("picks an entity+property and reports it", async () => {
    const picked: string[] = [];
    render(<VlkPropertyPicker onPick={(e, p) => picked.push(`${e}.${p}`)} />);

    fireEvent.click(await screen.findByText("AirVent-1"));
    fireEvent.click(await screen.findByText("temperature"));

    expect(picked).toEqual(["AirVent-1.temperature"]);
  });

  test("expands a root to reveal its child", async () => {
    render(<VlkPropertyPicker onPick={() => {}} />);

    const rootRow = await screen.findByText("Rack-1");
    const expandBtn = rootRow.parentElement?.querySelector("button.btn-ghost");
    expect(expandBtn).toBeTruthy();
    fireEvent.click(expandBtn as HTMLElement);

    expect(await screen.findByText("Fan-1")).toBeDefined();
  });
});
