// The modal is the ONLY write surface for plant values, so its contract is
// pinned: commit calls the injected write with the parsed number and reports
// through onWritten before closing; a rejected write keeps the modal open
// with the failure visible; cancel never writes.
import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

import type { WestackPoint } from "../dc/westack-dc";
import { PointWriteModal } from "./PointWriteModal";

const POINT: WestackPoint = {
  id: "p1",
  dis: "CPU Load",
  value: 45.8,
  unit: "%",
  writable: true,
};

afterEach(cleanup);

describe("PointWriteModal", () => {
  test("commit writes the parsed number, reports it, then closes", async () => {
    const writes: Array<[string, number]> = [];
    const written: Array<[string, number]> = [];
    let closed = 0;
    const { getByLabelText, getByText } = render(
      <PointWriteModal
        point={POINT}
        equipLabel="rack · Rack 16"
        onClose={() => closed++}
        onWritten={(id, v) => written.push([id, v])}
        write={(id, v) => {
          writes.push([id, v]);
          return Promise.resolve();
        }}
      />,
    );
    fireEvent.change(getByLabelText("New value"), { target: { value: "33.3" } });
    fireEvent.click(getByText("Write"));
    await waitFor(() => expect(closed).toBe(1));
    expect(writes).toEqual([["p1", 33.3]]);
    expect(written).toEqual([["p1", 33.3]]);
  });

  test("a rejected write keeps the modal open and shows the failure", async () => {
    let closed = 0;
    const { getByLabelText, getByText, queryByRole } = render(
      <PointWriteModal
        point={POINT}
        equipLabel="rack · Rack 16"
        onClose={() => closed++}
        onWritten={() => {}}
        write={() => Promise.reject(new Error("westack write 403"))}
      />,
    );
    fireEvent.change(getByLabelText("New value"), { target: { value: "12" } });
    fireEvent.click(getByText("Write"));
    await waitFor(() => expect(queryByRole("alert")?.textContent).toContain("westack write 403"));
    expect(closed).toBe(0);
  });

  test("cancel closes without writing", () => {
    let closed = 0;
    let wrote = 0;
    const { getByText } = render(
      <PointWriteModal
        point={POINT}
        equipLabel="rack · Rack 16"
        onClose={() => closed++}
        onWritten={() => {}}
        write={() => {
          wrote++;
          return Promise.resolve();
        }}
      />,
    );
    fireEvent.click(getByText("Cancel"));
    expect(closed).toBe(1);
    expect(wrote).toBe(0);
  });

  test("Write stays disabled for a non-numeric draft", () => {
    const { getByLabelText, getByText } = render(
      <PointWriteModal
        point={POINT}
        equipLabel="rack · Rack 16"
        onClose={() => {}}
        onWritten={() => {}}
        write={() => Promise.resolve()}
      />,
    );
    fireEvent.change(getByLabelText("New value"), { target: { value: "" } });
    expect((getByText("Write") as HTMLButtonElement).disabled).toBe(true);
  });
});
