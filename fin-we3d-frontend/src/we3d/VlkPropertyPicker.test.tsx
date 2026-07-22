import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

afterEach(cleanup);

// Stub the capi bridge the picker reads from.
mock.module("./capi", () => ({
  we3dEntityChildren: (name?: string) =>
    name === "AirVent-1"
      ? []
      : [{ name: "AirVent-1", class: "AirVent", childCount: 0, enabled: true }],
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
});
