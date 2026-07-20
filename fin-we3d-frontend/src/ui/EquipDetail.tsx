import { ROLE_META } from "../dc/contract";
import { equipStatus } from "../dc/equip-status";
import type { Equip } from "../dc/model";
import { explainStatus } from "../dc/status";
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

  return (
    <aside className="eqdetail">
      <header className="eqdetail-head">
        <StatusGlyph status={status} />
        <span className="eqdetail-id">{equip.equipId}</span>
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
                  {typeof r.sample?.value === "number" && r.status !== "unknown"
                    ? `${r.sample.value} ${r.unit}`
                    : "—"}
                </span>
              </div>
              {/* Why, not just what — a red dot doesn't tell an operator what to do. */}
              <p className="eqdetail-why">
                {explainStatus(r.role, r.sample, equip.thresholds[r.role], r.status, now)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
