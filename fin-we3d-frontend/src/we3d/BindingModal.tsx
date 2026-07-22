import { useCallback, useEffect, useState } from "react";

import "./entity-panel.css";

import { Modal } from "../ui/prim";
import type { DataBinding } from "./dataBinding";
import { formatValue } from "./dataBinding";
import { EntityTreePanel } from "./EntityTreePanel";
import { wsChildren, wsRoots, wsValue, type WsRow } from "./westack";

// One authoring session, three regions the operator already knows from the
// root-page Entities panel:
//   ① SOURCE — the westack entity tree; pick a live value node.
//   ② TARGET — the vlk scene tree + properties; pick a property to drive.
//   ③ BINDINGS — the list of what's already wired, with each one's live value.
// Both trees render with the same `.etp` treatment as EntityTreePanel so this
// modal reads as part of the same product. Persistence + the live engine live
// in useSceneBindings (passed via `bindings`/`onSave`/`lastWrites`), so this
// component is pure UI and unit-testable against stubbed westack + picker.
export function BindingModal({
  bindings,
  lastWrites = {},
  onClose,
  onSave,
}: {
  bindings: DataBinding[];
  lastWrites?: Record<string, string | null>;
  onClose: () => void;
  onSave: (next: DataBinding[]) => Promise<void>;
}) {
  const [src, setSrc] = useState<{ entityId: string; label: string } | null>(null);
  const [srcValue, setSrcValue] = useState<unknown>(null);
  const [target, setTarget] = useState<{ entity: string; property: string } | null>(null);
  const [round, setRound] = useState<string>("");
  const [saveError, setSaveError] = useState<string | null>(null);

  const pickSrc = useCallback(async (row: WsRow) => {
    setSrc({ entityId: row.id, label: row.name });
    try { setSrcValue(await wsValue(row.id)); } catch { setSrcValue(null); }
  }, []);

  const fmt = round === "" ? undefined : { round: Number(round) };
  const preview = src && target ? formatValue(srcValue, fmt) : null;

  // onSave (the hook's saveAll) does a network write and can reject — route
  // every write through here so a failure surfaces instead of producing an
  // unhandled rejection + a silently-not-saved binding. Returns whether the
  // save succeeded so callers (bind) can decide what to reset.
  const persist = async (next: DataBinding[]): Promise<boolean> => {
    try {
      await onSave(next);
      setSaveError(null);
      return true;
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
      return false;
    }
  };

  const canBind = !!src && !!target;
  const bind = async () => {
    if (!src || !target) return;
    const next: DataBinding[] = [
      ...bindings,
      { id: crypto.randomUUID(), src, target, format: fmt, enabled: true },
    ];
    const ok = await persist(next);
    if (ok) {
      setSrc(null); setTarget(null); setSrcValue(null); setRound("");
    }
  };

  const setEnabled = (id: string, enabled: boolean) =>
    persist(bindings.map((b) => (b.id === id ? { ...b, enabled } : b)));
  const remove = (id: string) => persist(bindings.filter((b) => b.id !== id));

  return (
    <Modal title="Scene Bindings" onClose={onClose} height="80vh" width="min(1180px, 94vw)">
      <p className="cap-2" style={{ flex: "none", margin: "0 0 var(--s-3)", color: "var(--ink-3)", letterSpacing: "0.12em", lineHeight: 1.6 }}>
        Bind a live westack value to a scene property — the value is written into the property on every poll.
      </p>

      {/* Pickers flank the ledger: pick a source (left) and a target (right),
          Bind (below), and the wiring lands in the centre. */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr 1fr",
          gap: "var(--s-4)",
          flex: 1,
          minHeight: 0,
        }}
      >
        {/* ---- source (westack value), left ---- */}
        <section className="stack" style={{ gap: "var(--s-2)", minHeight: 0 }}>
          <span className="cap">Source · westack value</span>
          <WestackTree onPick={pickSrc} selectedId={src?.entityId ?? null} />
        </section>

        {/* ---- bindings ledger, centre ---- */}
        <section className="stack" style={{ gap: "var(--s-2)", minHeight: 0 }}>
          <header className="row" style={{ justifyContent: "space-between" }}>
            <span className="cap">Active bindings</span>
            <span className="cap-2" style={{ color: "var(--ink-3)" }}>{bindings.length}</span>
          </header>
          <div className="etp-well bind-list">
            {bindings.length === 0 ? (
              <div className="cap-2" style={{ padding: "var(--s-3)", color: "var(--ink-3)" }}>No bindings yet.</div>
            ) : (
              bindings.map((b) => {
                const live = lastWrites[b.id];
                return (
                  <div
                    key={b.id}
                    className="row"
                    style={{ gap: "var(--s-2)", padding: "var(--s-2) var(--s-3)", borderTop: "1px solid var(--line-3)" }}
                  >
                    <button
                      type="button"
                      className={"etp-power" + (b.enabled ? " is-on" : "")}
                      onClick={() => setEnabled(b.id, !b.enabled)}
                      title={b.enabled ? "Bound — click to pause" : "Paused — click to resume"}
                      aria-label={`enable ${b.id}`}
                    />
                    <span className="mono" style={{ flex: 1, minWidth: 0, fontSize: "var(--t-tiny)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", opacity: b.enabled ? 1 : 0.5 }}>
                      {b.src.label} <span aria-hidden style={{ color: "var(--ink-3)" }}>→</span> {b.target.entity}.{b.target.property}
                    </span>
                    <span className="num" style={{ fontSize: "var(--t-tiny)", color: b.enabled ? "var(--ink-2)" : "var(--ink-3)" }}>
                      {live != null ? live : "—"}
                    </span>
                    <button
                      type="button"
                      className="btn btn-danger"
                      style={{ padding: "2px 6px" }}
                      onClick={() => remove(b.id)}
                      aria-label={`remove ${b.id}`}
                    >
                      ✕
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* ---- target (vlk scene property), right ---- */}
        <section className="stack" style={{ gap: "var(--s-2)", minHeight: 0 }}>
          <span className="cap">Target · scene property</span>
          <EntityTreePanel
            live
            embedded
            onPickProperty={(entity, property) => setTarget({ entity, property })}
          />
        </section>
      </div>

      {/* ---- compose row: source · target · optional round · preview · Bind ---- */}
      <div
        style={{
          flex: "none",
          marginTop: "var(--s-4)",
          padding: "var(--s-3)",
          border: "1px solid var(--line-1)",
          borderRadius: 6,
          background: "var(--bg-data-sunken, transparent)",
        }}
      >
        <div className="row" style={{ gap: "var(--s-3)", flexWrap: "wrap" }}>
          <span className="cap">Source</span>
          <span className="mono" style={{ fontSize: "var(--t-small)", color: src ? "var(--ink-1)" : "var(--ink-3)" }}>
            {src ? (srcValue != null ? `${src.label} = ${String(srcValue)}` : src.label) : "— pick a value —"}
          </span>
          <span aria-hidden style={{ color: "var(--ink-3)" }}>→</span>
          <span className="cap">Target</span>
          <span className="mono" style={{ fontSize: "var(--t-small)", color: target ? "var(--ink-1)" : "var(--ink-3)" }}>
            {target ? `${target.entity}.${target.property}` : "— pick a property —"}
          </span>
        </div>
        <div className="row" style={{ gap: "var(--s-3)", flexWrap: "wrap", marginTop: "var(--s-3)" }}>
          <label className="row cap-2" style={{ gap: "var(--s-2)" }}>
            round
            <input
              className="input"
              value={round}
              onChange={(e) => setRound(e.target.value.replace(/[^\d]/g, ""))}
              style={{ width: 52 }}
              placeholder="—"
              aria-label="round"
            />
          </label>
          <span className="mono" style={{ fontSize: "var(--t-small)", color: "var(--accent)", flex: 1 }}>
            {preview != null ? `writes  →  "${preview}"` : ""}
          </span>
          {saveError && (
            <span className="cap-2" style={{ color: "var(--st-alarm)" }}>save failed — {saveError}</span>
          )}
          <button type="button" className="btn btn-primary" onClick={bind} disabled={!canBind}>
            Bind
          </button>
        </div>
      </div>
    </Modal>
  );
}

// Lazy westack tree, inline (small enough not to be its own file). Renders with
// the same `.etp` treatment as the vlk tree so the two panes read as one: a row
// with `hasValue` is a selectable source leaf; every other row expands.
function WestackTree({ onPick, selectedId }: { onPick: (row: WsRow) => void; selectedId: string | null }) {
  const [roots, setRoots] = useState<WsRow[] | null>(null);
  const [kids, setKids] = useState<Record<string, WsRow[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    wsRoots().then(setRoots).catch((e) => setError(String(e)));
  }, []);

  const toggle = async (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
    if (!kids[id]) {
      try { setKids((c) => ({ ...c, [id]: [] })); const rows = await wsChildren(id); setKids((c) => ({ ...c, [id]: rows })); }
      catch (e) { setError(String(e)); }
    }
  };

  const render = (list: WsRow[], depth: number): React.ReactNode =>
    list.map((r) => {
      const isOpen = expanded.has(r.id);
      const isSelected = selectedId === r.id;
      // Value nodes are leaves the operator binds from; everything else is a
      // container that expands. A container's body-click also expands (there's
      // nothing to select on it), matching how a leaf's body-click picks.
      return (
        <div key={r.id}>
          <div
            className={"etp-row" + (isOpen ? " is-open" : "") + (isSelected ? " is-selected" : "")}
            style={{ paddingLeft: 12 + depth * 14 }}
          >
            <button
              type="button"
              className="etp-expand"
              onClick={() => !r.hasValue && toggle(r.id)}
              aria-label={r.hasValue ? undefined : "Expand"}
            >
              <span className={"etp-chev" + (r.hasValue ? " etp-chev-none" : "")} />
            </button>
            <button
              type="button"
              className="etp-body"
              onClick={() => (r.hasValue ? onPick(r) : toggle(r.id))}
            >
              <span className="etp-name">{r.name}</span>
              <span className="etp-class">{r.hasValue ? "value" : (r.markers[0] ?? "")}</span>
            </button>
          </div>
          {isOpen && kids[r.id] && render(kids[r.id], depth + 1)}
        </div>
      );
    });

  return (
    <div className="etp-well">
      {error ? (
        <div className="etp-empty">westack unavailable — {error}</div>
      ) : roots ? (
        <div className="etp-scroll">{render(roots, 0)}</div>
      ) : (
        <div className="etp-empty">Loading…</div>
      )}
    </div>
  );
}
