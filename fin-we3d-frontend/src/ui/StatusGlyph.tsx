// Status is NEVER colour-only: each state carries a distinct shape. Control
// rooms have colour-vision-deficient operators and red-vs-amber is exactly
// the confusion that costs someone a data hall.
import type { Status } from "../dc/status";

const GLYPH: Record<Status, string> = {
  ok: "●",
  warn: "◆",
  alarm: "▲",
  stale: "◌",
  unknown: "○",
};

const LABEL: Record<Status, string> = {
  ok: "OK",
  warn: "Warning",
  alarm: "Alarm",
  stale: "Stale",
  unknown: "Unbound",
};

//! Colour-plus-shape status indicator: the glyph and its accessible label are
//! the same lookup, so a screen reader and a sighted operator never disagree.
export function StatusGlyph({ status }: { status: Status }) {
  return (
    <span className={`sg sg-${status}`} role="img" aria-label={LABEL[status]} title={LABEL[status]}>
      {GLYPH[status]}
    </span>
  );
}

export { LABEL as STATUS_LABEL };
