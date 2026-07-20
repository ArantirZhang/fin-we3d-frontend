import type { Status } from "../dc/status";
import { StatusGlyph } from "./StatusGlyph";

// `unbound` is the operator-facing label for the `unknown` status.
const ORDER: { status: Status; label: string }[] = [
  { status: "alarm", label: "Alarm" },
  { status: "warn", label: "Warn" },
  { status: "stale", label: "Stale" },
  { status: "unknown", label: "Unbound" },
  { status: "ok", label: "OK" },
];

//! The floor-wide roll-up: a count per status, always in worst-first order so
//! the number an operator needs most is read first.
export function Rollup({ counts }: { counts: Record<Status, number> }) {
  return (
    <div className="rollup">
      {ORDER.map(({ status, label }) => (
        <span key={status} className="rollup-item">
          <StatusGlyph status={status} />
          <span className="rollup-n">{counts[status]}</span>
          <span className="rollup-label">{label}</span>
        </span>
      ))}
    </div>
  );
}
