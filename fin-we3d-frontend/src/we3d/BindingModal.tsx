import { useCallback, useEffect, useState } from "react";

import { Modal } from "../ui/prim";
import type { DataBinding } from "./dataBinding";
import { formatValue } from "./dataBinding";
import { VlkPropertyPicker } from "./VlkPropertyPicker";
import { wsChildren, wsRoots, wsValue, type WsRow } from "./westack";

// One authoring session: pick a westack value (left), a vlk entity+property
// (right), optionally a round/scale/offset, preview the result, and Bind. The
// existing bindings are listed below with enable/remove. Persistence + the live
// engine live in useSceneBindings (passed via `bindings`/`onSave`), so this
// component is pure UI and unit-testable against stubbed westack + picker.
export function BindingModal({
  bindings,
  onClose,
  onSave,
}: {
  bindings: DataBinding[];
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
    <Modal title="Scene Bindings" onClose={onClose}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--s-3)" }}>
        <WestackTree onPick={pickSrc} selectedId={src?.entityId ?? null} />
        <VlkPropertyPicker onPick={(entity, property) => setTarget({ entity, property })} />
      </div>

      <div
        className="row"
        style={{ gap: "var(--s-3)", marginTop: "var(--s-3)", paddingTop: "var(--s-3)", borderTop: "1px solid var(--line-1)", flexWrap: "wrap" }}
      >
        <span className="cap-2">{src ? src.label : "— source —"}</span>
        <span aria-hidden>→</span>
        <span className="cap-2">{target ? `${target.entity}.${target.property}` : "— target —"}</span>
        <label className="row cap-2" style={{ gap: "var(--s-1)" }}>
          round
          <input
            value={round}
            onChange={(e) => setRound(e.target.value.replace(/[^\d]/g, ""))}
            style={{ width: 40 }}
            aria-label="round"
          />
        </label>
        <span className="mono cap-2" style={{ color: "var(--ink-3)" }}>
          {preview != null ? `= ${preview}` : ""}
        </span>
        <button type="button" onClick={bind} disabled={!canBind}>Bind</button>
        {saveError && (
          <span className="cap-2" style={{ color: "var(--ink-3)" }}>save failed — {saveError}</span>
        )}
      </div>

      <div className="stack" style={{ gap: "var(--s-1)", marginTop: "var(--s-3)" }}>
        {bindings.length === 0 ? (
          <div className="cap-2" style={{ color: "var(--ink-3)" }}>No bindings yet.</div>
        ) : (
          bindings.map((b) => (
            <div key={b.id} className="row" style={{ gap: "var(--s-2)", justifyContent: "space-between" }}>
              <span className="cap-2">
                {b.src.label} → {b.target.entity}.{b.target.property}
              </span>
              <span className="row" style={{ gap: "var(--s-2)" }}>
                <label className="row cap-2" style={{ gap: 4 }}>
                  <input
                    type="checkbox"
                    checked={b.enabled}
                    onChange={(e) => setEnabled(b.id, e.target.checked)}
                    aria-label={`enable ${b.id}`}
                  />
                  on
                </label>
                <button type="button" onClick={() => remove(b.id)} aria-label={`remove ${b.id}`}>✕</button>
              </span>
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}

// Lazy westack tree, inline (small enough not to be its own file). A row with
// `hasValue` is a selectable source; others expand.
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
    list.map((r) => (
      <div key={r.id}>
        <div className="row" style={{ paddingLeft: 8 + depth * 14, gap: "var(--s-1)" }}>
          {r.hasValue ? (
            <span style={{ width: 16, display: "inline-block" }} />
          ) : (
            <button type="button" onClick={() => toggle(r.id)}>{expanded.has(r.id) ? "▾" : "▸"}</button>
          )}
          <button
            type="button"
            className={selectedId === r.id ? "is-selected" : ""}
            onClick={() => r.hasValue && onPick(r)}
            style={{ flex: 1, textAlign: "left", opacity: r.hasValue ? 1 : 0.8 }}
          >
            {r.name}
          </button>
        </div>
        {expanded.has(r.id) && kids[r.id] && render(kids[r.id], depth + 1)}
      </div>
    ));

  return (
    <div className="stack" style={{ gap: "var(--s-2)" }}>
      <div className="cap-2" style={{ color: "var(--ink-3)" }}>westack value</div>
      <div style={{ maxHeight: "40vh", overflow: "auto", border: "1px solid var(--line-1)", borderRadius: 6 }}>
        {error ? (
          <div className="cap-2" style={{ padding: "var(--s-2)", color: "var(--ink-3)" }}>westack unavailable — {error}</div>
        ) : roots ? (
          render(roots, 0)
        ) : (
          <div className="cap-2" style={{ padding: "var(--s-2)" }}>Loading…</div>
        )}
      </div>
    </div>
  );
}
