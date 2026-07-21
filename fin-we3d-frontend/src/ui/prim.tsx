// Shared layout primitives. Every module is built from these, which is what
// keeps ten screens looking like one product rather than ten.
import type { ReactNode } from "react";

import type { Status } from "../dc/status";
import { StatusGlyph, STATUS_LABEL } from "./StatusGlyph";

//! The frame every module renders into. `spatial` picks the substrate:
//! translucent chrome over the live 3D scene, or the opaque milled surface
//! for data-dense work.
export function Module({
  title,
  note,
  spatial = false,
  actions,
  children,
}: {
  title: string;
  note?: ReactNode;
  spatial?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={spatial ? "mod mod-spatial" : "mod mod-data"}>
      <header className="mod-head">
        <h1>{title}</h1>
        {actions}
        {note && <span className="mod-head-note">{note}</span>}
      </header>
      <div className="mod-body">{children}</div>
    </section>
  );
}

export function Panel({
  label,
  actions,
  flush = false,
  bezel = false,
  children,
  style,
}: {
  label?: string;
  actions?: ReactNode;
  flush?: boolean;
  bezel?: boolean;
  children: ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <section className={bezel ? "panel bezel" : "panel"} style={style}>
      {label && (
        <header className="panel-head">
          <span className="cap">{label}</span>
          {actions}
        </header>
      )}
      <div className={flush ? "panel-body panel-body-flush" : "panel-body"}>{children}</div>
    </section>
  );
}

export function Tile({
  label,
  value,
  unit,
  sub,
  status,
  children,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  sub?: ReactNode;
  status?: Status;
  children?: ReactNode;
}) {
  return (
    <article className={status ? `tile tile-accent-${status}` : "tile"}>
      <span className="tile-label">{label}</span>
      <div className="tile-value">
        <span
          style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
        >
          {value}
        </span>
        {unit && <span className="tile-unit">{unit}</span>}
      </div>
      {sub && <div className="tile-sub">{sub}</div>}
      {children}
    </article>
  );
}

//! Status pill — glyph plus word. Never colour alone.
export function StatusPill({ status, label }: { status: Status; label?: string }) {
  return (
    <span className={`pill pill-${status}`}>
      <StatusGlyph status={status} />
      {label ?? STATUS_LABEL[status]}
    </span>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

//! A filter chip with an optional count.
export function Chip({
  active,
  onClick,
  count,
  children,
}: {
  active?: boolean;
  onClick: () => void;
  count?: number;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={active ? "chip is-active" : "chip"}
      onClick={onClick}
      aria-pressed={active}
    >
      {children}
      {count !== undefined && <span className="chip-count">{count}</span>}
    </button>
  );
}

//! Relative age, worded. Ages are shown rather than raw timestamps because
//! "14 s ago" answers the operator's actual question — is this reading still
//! true — and an absolute clock time does not.
export function age(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export function clockTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(
    d.getSeconds(),
  ).padStart(2, "0")}`;
}

//! A meter bar with a status-derived fill. `value` is a 0–1 fraction.
export function Meter({ value, status }: { value: number; status?: "warn" | "alarm" }) {
  const cls = status === "alarm" ? "meter-fill meter-fill-alarm" : status === "warn" ? "meter-fill meter-fill-warn" : "meter-fill";
  return (
    <div className="meter">
      <div className={cls} style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} />
    </div>
  );
}
