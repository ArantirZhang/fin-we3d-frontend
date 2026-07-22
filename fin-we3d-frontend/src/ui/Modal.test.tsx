// Pins the Modal's two interaction contracts: it closes on Escape and on a
// backdrop click, but never on a click that lands inside the panel itself.
import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { Modal } from "./prim";

afterEach(cleanup);

describe("Modal", () => {
  test("pressing Escape calls onClose", () => {
    const onClose = mock(() => {});
    render(
      <Modal title="Bind property" onClose={onClose}>
        <div>body</div>
      </Modal>,
    );

    fireEvent.keyDown(document, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("clicking the backdrop calls onClose", async () => {
    const onClose = mock(() => {});
    render(
      <Modal title="Bind property" onClose={onClose}>
        <div>body</div>
      </Modal>,
    );

    fireEvent.click(await screen.findByRole("dialog"));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("clicking inside the panel does not call onClose", async () => {
    const onClose = mock(() => {});
    render(
      <Modal title="Bind property" onClose={onClose}>
        <div>body</div>
      </Modal>,
    );

    fireEvent.click(await screen.findByText("Bind property"));

    expect(onClose).not.toHaveBeenCalled();
  });
});
