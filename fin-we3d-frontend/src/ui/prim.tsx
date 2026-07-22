// Shared layout primitives. Every module is built from these, which is what
// keeps ten screens looking like one product rather than ten.
import { type ReactNode, useEffect, useRef } from "react";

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

//! A centered overlay dialog. Click on the scrim (or the close button) fires
//! `onClose`; clicks inside the panel are stopped from bubbling to the scrim.
//! `height` fixes the panel height (e.g. "80vh") so its frame is stable
//! regardless of content — the body scrolls internally; omit it to size to
//! content (capped at 88vh).
export function Modal({
  title,
  onClose,
  children,
  height,
  width,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  height?: string;
  width?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    // Respect a child that claimed focus during mount (an input's autoFocus
    // commits before this effect runs) — stealing it back to the panel left
    // dialogs keyboard-dead until an extra click.
    if (!panelRef.current?.contains(document.activeElement)) {
      panelRef.current?.focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "Tab" && panelRef.current) {
        const focusable = panelRef.current.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      prev?.focus?.();
    };
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.55)",
        display: "grid",
        placeItems: "center",
        zIndex: 1000,
        // Explicit, not inherited: inside a spatial module the whole
        // scaffolding is pointer-events:none (system.css) and only listed
        // chrome opts back in — without this the backdrop and panel are
        // click-through, so "modal" clicks orbit the camera and hand focus
        // (and with it the keyboard) to the scene canvas.
        pointerEvents: "auto",
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: width ?? "min(920px, 92vw)",
          height,
          maxHeight: "88vh",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          background: "var(--bg-data-raised, #14171c)",
          border: "1px solid var(--line-1)",
          borderRadius: 8,
        }}
      >
        <header
          className="row"
          style={{
            justifyContent: "space-between",
            padding: "var(--s-3)",
            borderBottom: "1px solid var(--line-1)",
          }}
        >
          <span className="cap" style={{ letterSpacing: "0.14em" }}>{title}</span>
          <button type="button" className="btn-ghost" onClick={onClose} aria-label="Close">✕</button>
        </header>
        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", padding: "var(--s-3)", overflow: "auto" }}>{children}</div>
      </div>
    </div>
  );
}
