// Write a westack point value from the Live tag panel — a deliberate modal,
// not an inline edit: a commit here goes to the REAL plant path (westack sets
// the entity value and the fin-haystack link relays it to FIN as a level-16
// pointWrite), so the operator gets a confirm step with the current reading
// beside the new one.
//
// Pure UI: the write function is injectable (defaults to the real proxy
// call), success is reported through onWritten so the caller can hold the
// written value over the next stale poll.
import { useState } from "react";

import { writeWestackPointValue, type WestackPoint } from "../dc/westack-dc";
import { Modal } from "../ui/prim";

export function PointWriteModal({
  point,
  equipLabel,
  onClose,
  onWritten,
  write = writeWestackPointValue,
}: {
  point: WestackPoint;
  equipLabel: string;
  onClose: () => void;
  onWritten: (pointId: string, value: number) => void;
  write?: (pointId: string, value: number) => Promise<void>;
}) {
  const [draft, setDraft] = useState(typeof point.value === "number" ? String(point.value) : "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsed = Number(draft);
  const valid = draft.trim() !== "" && Number.isFinite(parsed);

  const commit = () => {
    if (!valid || pending) return;
    setPending(true);
    setError(null);
    write(point.id, parsed)
      .then(() => {
        onWritten(point.id, parsed);
        onClose();
      })
      .catch((e) => {
        setPending(false);
        setError(e instanceof Error ? e.message : String(e));
      });
  };

  return (
    <Modal title={`Write · ${point.dis}`} onClose={onClose} width="min(420px, 92vw)">
      <div className="stack" style={{ gap: "var(--s-3)" }}>
        <div className="cap-2" style={{ color: "var(--ink-3)", letterSpacing: "0.12em" }}>
          {equipLabel}
        </div>

        <div className="row" style={{ gap: "var(--s-2)" }}>
          <span className="cap-2" style={{ flex: 1 }}>
            Current
          </span>
          <span className="num" style={{ fontSize: "var(--t-small)" }}>
            {point.value === null ? "—" : String(point.value)}
            {point.unit ? ` ${point.unit}` : ""}
          </span>
        </div>

        <label className="row" style={{ gap: "var(--s-2)" }}>
          <span className="cap-2" style={{ flex: 1 }}>
            New value
          </span>
          <input
            autoFocus
            type="number"
            step="any"
            className="input num"
            aria-label="New value"
            value={draft}
            disabled={pending}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
            }}
            style={{ width: 110 }}
          />
          {point.unit && (
            <span className="cap-2" style={{ color: "var(--ink-3)" }}>
              {point.unit}
            </span>
          )}
        </label>

        <div className="cap-2" style={{ color: "var(--ink-3)", lineHeight: 1.6 }}>
          Relayed to FIN as a level-16 pointWrite via the fin-haystack link.
        </div>

        {error && (
          <div className="banner" role="alert">
            Write failed — {error}
          </div>
        )}

        <div className="row" style={{ gap: "var(--s-2)", justifyContent: "flex-end" }}>
          <button type="button" className="btn" onClick={onClose} disabled={pending}>
            Cancel
          </button>
          <button type="button" className="btn" onClick={commit} disabled={!valid || pending}>
            {pending ? "Writing…" : "Write"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
