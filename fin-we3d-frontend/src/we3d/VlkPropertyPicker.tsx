import { useEffect, useState } from "react";

import { we3dEntityChildren, we3dEntityProperties } from "./capi";
import type { EntityProperty, EntityRow } from "./capi";

// A lean scene-entity → property picker for the binding modal. Reuses the same
// lazy capi tree EntityTreePanel does, but its leaf action is "pick this
// property" rather than "show it read-only".
export function VlkPropertyPicker({ onPick }: { onPick: (entity: string, property: string) => void }) {
  const [roots, setRoots] = useState<EntityRow[] | null>(null);
  const [kids, setKids] = useState<Record<string, EntityRow[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [props, setProps] = useState<EntityProperty[] | null>(null);

  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pull = () => {
      const rows = we3dEntityChildren();
      if (rows) setRoots(rows);
      else if (++tries < 10) timer = setTimeout(pull, 500);
    };
    pull();
    return () => clearTimeout(timer);
  }, []);

  const toggle = (name: string) => {
    const willOpen = !expanded.has(name);
    setExpanded((prev) => {
      const next = new Set(prev);
      if (willOpen) next.add(name); else next.delete(name);
      return next;
    });
    if (willOpen && !kids[name]) {
      setKids((c) => (c[name] ? c : { ...c, [name]: we3dEntityChildren(name) ?? [] }));
    }
  };

  const select = (name: string) => {
    setSelected(name);
    setProps(we3dEntityProperties(name));
  };

  const rows = (list: EntityRow[], depth: number): React.ReactNode =>
    list.map((r, i) => {
      const expandable = r.childCount > 0 && r.name !== "";
      const isOpen = expandable && expanded.has(r.name);
      return (
        <div key={`${r.name}#${i}`}>
          <div className="row" style={{ paddingLeft: 8 + depth * 14, gap: "var(--s-1)" }}>
            {expandable ? (
              <button type="button" className="btn-ghost" onClick={() => toggle(r.name)}>
                {isOpen ? "▾" : "▸"}
              </button>
            ) : (
              <span style={{ width: 16, display: "inline-block" }} />
            )}
            <button
              type="button"
              className={"btn-ghost" + (selected === r.name ? " is-selected" : "")}
              onClick={() => r.name && select(r.name)}
              style={{ flex: 1, textAlign: "left" }}
            >
              {r.name || "(unnamed)"} <span className="cap-2" style={{ color: "var(--ink-3)" }}>{r.class}</span>
            </button>
          </div>
          {isOpen && kids[r.name] && rows(kids[r.name], depth + 1)}
        </div>
      );
    });

  return (
    <div className="stack" style={{ gap: "var(--s-2)" }}>
      <div className="cap-2" style={{ color: "var(--ink-3)" }}>Scene entity</div>
      <div style={{ maxHeight: "34vh", overflow: "auto", border: "1px solid var(--line-1)", borderRadius: 6 }}>
        {roots ? rows(roots, 0) : <div className="cap-2" style={{ padding: "var(--s-2)" }}>Waiting for scene…</div>}
      </div>
      {selected && (
        <>
          <div className="cap-2" style={{ color: "var(--ink-3)" }}>{selected} · property</div>
          <div style={{ maxHeight: "22vh", overflow: "auto", border: "1px solid var(--line-1)", borderRadius: 6 }}>
            {props?.length ? (
              props.map((p, i) => (
                <button
                  key={`${p.name}#${i}`}
                  type="button"
                  className="row btn-ghost"
                  style={{ width: "100%", justifyContent: "space-between", gap: "var(--s-2)" }}
                  onClick={() => onPick(selected, p.name)}
                >
                  <span>{p.name}</span>
                  <span className="mono cap-2" style={{ color: "var(--ink-3)" }}>{p.value}</span>
                </button>
              ))
            ) : (
              <div className="cap-2" style={{ padding: "var(--s-2)" }}>No properties</div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
