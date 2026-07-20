import { equipStatus } from "../dc/equip-status";
import type { Equip } from "../dc/model";
import type { SampleMap } from "../dc/store";
import { StatusGlyph } from "./StatusGlyph";

//! The operator-facing equipment list: one row per equip, each with a status
//! glyph, its id, and its primary reading. Selecting a row is the hook for
//! the detail drawer that arrives in a later task.
export function EquipList({
  equips,
  samples,
  now,
  selected,
  onSelect,
}: {
  equips: Equip[];
  samples: SampleMap;
  now: number;
  selected: string | null;
  onSelect: (equipId: string) => void;
}) {
  return (
    <div className="eqlist">
      <span className="eqlist-label">Equipment</span>
      <ul className="eqlist-rows">
        {equips.map((e) => {
          const { status, roles } = equipStatus(e, samples, now);
          const primary = roles[0];
          const reading =
            primary?.sample && typeof primary.sample.value === "number" && status !== "unknown"
              ? `${primary.sample.value} ${primary.unit}`
              : "—";
          return (
            <li key={e.equipId}>
              <button
                type="button"
                className={"eqrow" + (selected === e.equipId ? " is-selected" : "")}
                onClick={() => onSelect(e.equipId)}
              >
                <StatusGlyph status={status} />
                <span className="eqrow-name">{e.equipId}</span>
                <span className="eqrow-value">{reading}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
