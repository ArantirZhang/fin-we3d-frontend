import { useEffect } from "react";

import { ROLE_META } from "../dc/contract";
import { equipStatus } from "../dc/equip-status";
import type { Equip } from "../dc/model";
import { explainStatus, formatReading } from "../dc/status";
import type { SampleMap } from "../dc/store";
import { StatusGlyph, STATUS_LABEL } from "./StatusGlyph";

export function EquipDetail({
  equip,
  samples,
  now,
  onClose,
}: {
  equip: Equip;
  samples: SampleMap;
  now: number;
  onClose: () => void;
}) {
  const { status, roles } = equipStatus(equip, samples, now);
  const titleId = `eqdetail-title-${equip.equipId}`;

  // Escape-to-close alongside the existing Tab-reachable close button. This
  // is a non-modal panel beside a live 3D scene — no focus trap, no
  // autofocus, nothing that would steal focus from the operator. The
  // listener is scoped to this drawer's lifetime: removed on unmount so a
  // closed drawer never leaves a global key handler behind.
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <aside className="eqdetail" aria-labelledby={titleId}>
      <header className="eqdetail-head">
        <StatusGlyph status={status} />
        <span className="eqdetail-id" id={titleId}>
          {equip.equipId}
        </span>
        <button type="button" className="eqdetail-close" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </header>

      <dl className="eqdetail-meta">
        <dt>Kind</dt>
        <dd>{equip.kind}</dd>
        <dt>Entity</dt>
        <dd>{equip.entity}</dd>
        <dt>Hall</dt>
        <dd>{equip.hall ?? "—"}</dd>
        <dt>Status</dt>
        <dd>{STATUS_LABEL[status]}</dd>
      </dl>

      {roles.length === 0 ? (
        <p className="eqdetail-empty">No points bound to this equipment.</p>
      ) : (
        <ul className="eqdetail-roles">
          {roles.map((r) => (
            <li key={r.role} className="eqdetail-role">
              <div className="eqdetail-rolehead">
                <StatusGlyph status={r.status} />
                <span>{ROLE_META[r.role].label}</span>
                <span className="eqdetail-value">
                  {formatReading(r.role, r.sample, r.status, r.unit)}
                </span>
              </div>
              {/* Why, not just what — a red dot doesn't tell an operator what to do. */}
              <p className="eqdetail-why">
                {explainStatus(r.role, r.sample, equip.thresholds[r.role], r.status, now, r.unit)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
