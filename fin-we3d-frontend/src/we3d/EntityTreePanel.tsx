import { useCallback, useEffect, useState } from "react";

import "./entity-panel.css";

import {
  we3dEntityChildren,
  we3dEntityProperties,
  we3dSetEntityEnabled,
  type EntityProperty,
  type EntityRow,
} from "./capi";

// Lazy explorer: only the visible levels are ever fetched — roots when the
// scene goes live, each node's children on first expand. Entity names are
// globally unique in the engine, so the name doubles as the cache key.
// Row interactions: chevron = expand/collapse, body = select (shows the
// property view below the tree), dot = enable/disable the entity.
export function EntityTreePanel({ live }: { live: boolean }) {
  const [open, setOpen] = useState(true);
  const [roots, setRoots] = useState<EntityRow[] | null>(null);
  const [kids, setKids] = useState<Record<string, EntityRow[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [props, setProps] = useState<EntityProperty[] | null>(null);

  useEffect(() => {
    if (!live || roots) return;
    // the bridge comes up just before onstartup; retry briefly in case the
    // first pull races it
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pull = () => {
      const rows = we3dEntityChildren();
      if (rows) {
        setRoots(rows);
        // a single root (the level) starts opened so its contents show
        if (rows.length === 1 && rows[0].childCount > 0 && rows[0].name) {
          const root = rows[0].name;
          setKids((cache) =>
            cache[root] ? cache : { ...cache, [root]: we3dEntityChildren(root) ?? [] },
          );
          setExpanded(new Set([root]));
        }
      } else if (++tries < 10) {
        timer = setTimeout(pull, 500);
      }
    };
    pull();
    return () => clearTimeout(timer);
  }, [live, roots]);

  const toggleExpand = useCallback((name: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
        setKids((cache) =>
          cache[name] ? cache : { ...cache, [name]: we3dEntityChildren(name) ?? [] },
        );
      }
      return next;
    });
  }, []);

  const select = useCallback((name: string) => {
    setSelected((prev) => {
      const next = prev === name ? null : name;
      setProps(next ? we3dEntityProperties(next) : null);
      return next;
    });
  }, []);

  const toggleEnabled = useCallback((row: EntityRow) => {
    const enabled = !row.enabled;
    we3dSetEntityEnabled(row.name, enabled);
    const patch = (rows: EntityRow[]) =>
      rows.map((r) => (r.name === row.name ? { ...r, enabled } : r));
    setRoots((r) => (r ? patch(r) : r));
    setKids((cache) =>
      Object.fromEntries(Object.entries(cache).map(([k, v]) => [k, patch(v)])),
    );
  }, []);

  const refresh = useCallback(() => {
    setRoots(we3dEntityChildren());
    setKids({});
    setExpanded(new Set());
    setSelected(null);
    setProps(null);
  }, []);

  const renderRows = (rows: EntityRow[], depth: number): React.ReactNode =>
    rows.map((row, i) => {
      const expandable = row.childCount > 0 && row.name !== "";
      const isOpen = expandable && expanded.has(row.name);
      const isSelected = selected === row.name;
      return (
        <div key={`${row.name}#${i}`}>
          <div
            className={
              "etp-row" +
              (isOpen ? " is-open" : "") +
              (isSelected ? " is-selected" : "") +
              (row.enabled ? "" : " is-disabled")
            }
            style={{ paddingLeft: 12 + depth * 14 }}
          >
            <button
              type="button"
              className="etp-expand"
              onClick={() => expandable && toggleExpand(row.name)}
              aria-label={expandable ? "Expand" : undefined}
            >
              <span className={"etp-chev" + (expandable ? "" : " etp-chev-none")} />
            </button>
            <button
              type="button"
              className="etp-body"
              onClick={() => row.name && select(row.name)}
            >
              <span className="etp-name">{row.name || "(unnamed)"}</span>
              <span className="etp-class">{row.class}</span>
            </button>
            {expandable && !isOpen && <span className="etp-count">{row.childCount}</span>}
            <button
              type="button"
              className={"etp-power" + (row.enabled ? " is-on" : "")}
              onClick={() => row.name && toggleEnabled(row)}
              title={row.enabled ? "Disable" : "Enable"}
            />
          </div>
          {isOpen && kids[row.name] && renderRows(kids[row.name], depth + 1)}
        </div>
      );
    });

  return (
    <aside className={"etp" + (open ? " is-open" : "") + (live ? " is-live" : "")}>
      <button
        type="button"
        className="etp-tab"
        onClick={() => setOpen(!open)}
        aria-label="Toggle entity panel"
      >
        Entities
      </button>
      <div className="etp-body-pane">
        <header className="etp-head">
          <span className="etp-title">Entities</span>
          <button type="button" className="etp-refresh" onClick={refresh} title="Refresh">
            ⟳
          </button>
        </header>
        <div className="etp-scroll">
          {roots ? renderRows(roots, 0) : <div className="etp-empty">Waiting for scene…</div>}
        </div>
        {selected && (
          <div className="etp-props">
            <header className="etp-head">
              <span className="etp-title">{selected}</span>
              <button
                type="button"
                className="etp-refresh"
                onClick={() => select(selected)}
                title="Close"
              >
                ✕
              </button>
            </header>
            <div className="etp-props-scroll">
              {props?.length ? (
                props.map((p, i) => (
                  <div key={`${p.name}#${i}`} className="etp-prop">
                    <span className="etp-prop-name">{p.name}</span>
                    <span className="etp-prop-value" title={p.value}>
                      {p.value}
                    </span>
                  </div>
                ))
              ) : (
                <div className="etp-empty">No properties</div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
