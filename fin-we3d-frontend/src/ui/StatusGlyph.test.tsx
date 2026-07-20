// Pins the visual half of "status is never colour-only" (see
// StatusGlyph.tsx's own comment). Every other component test in this suite
// only asserts `getByLabelText(...)` — that pins the accessible-label half,
// which only assistive tech reads. A sighted colour-vision-deficient
// operator — the exact person the rule exists for — reads the *glyph*.
// Mutation-tested: collapsing StatusGlyph's GLYPH map to five identical `●`
// characters left every existing test green (they only ever check labels);
// the tests below are the ones that must fail for that mutation.
import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";

import type { Status } from "../dc/status";
import { STATUS_LABEL, StatusGlyph } from "./StatusGlyph";

// @testing-library/react's own auto-cleanup only wires up when it finds a
// bare global `afterEach`; Bun's test runner doesn't install one (its hooks
// are only reachable via `import ... from "bun:test"`), so without this each
// test after the first would render into a `document.body` still holding
// the previous test's markup.
afterEach(() => {
  cleanup();
});

const STATUSES: Status[] = ["ok", "warn", "alarm", "stale", "unknown"];

// The current, correct glyph for each status, hand-verified against
// StatusGlyph.tsx's own GLYPH map. Deliberately hardcoded here rather than
// imported: StatusGlyph.tsx doesn't export its glyph characters (only the
// LABEL map, as STATUS_LABEL), and pinning the literal is exactly what
// makes a mutation that collapses or shuffles that map fail this test.
const EXPECTED_GLYPH: Record<Status, string> = {
  ok: "●",
  warn: "◆",
  alarm: "▲",
  stale: "◌",
  unknown: "○",
};

describe("StatusGlyph", () => {
  test("every status renders a pairwise-distinct glyph, not just a distinct label", () => {
    render(
      <>
        {STATUSES.map((status) => (
          <StatusGlyph key={status} status={status} />
        ))}
      </>,
    );

    const glyphs = screen.getAllByRole("img").map((el) => el.textContent);
    // The test that must fail if all five glyphs collapse to the same
    // character: five renders, five distinct glyphs.
    expect(new Set(glyphs).size).toBe(STATUSES.length);
  });

  test("every status still exposes its own distinct accessible label", () => {
    render(
      <>
        {STATUSES.map((status) => (
          <StatusGlyph key={status} status={status} />
        ))}
      </>,
    );

    const labels = screen.getAllByRole("img").map((el) => el.getAttribute("aria-label"));
    expect(new Set(labels).size).toBe(STATUSES.length);
  });

  test("each status renders its own specific glyph paired with its own specific label", () => {
    // Rendered one at a time (rather than all at once, as above) so each
    // assertion is unambiguously about a single status's own element — this
    // is what catches a *shuffle* of GLYPH against LABEL (e.g. warn's glyph
    // swapped with alarm's while both maps individually stay distinct),
    // which the pairwise-distinctness checks above would not catch.
    for (const status of STATUSES) {
      const { unmount } = render(<StatusGlyph status={status} />);
      const el = screen.getByRole("img");
      expect(el.textContent).toBe(EXPECTED_GLYPH[status]);
      expect(el.getAttribute("aria-label")).toBe(STATUS_LABEL[status]);
      unmount();
    }
  });
});
