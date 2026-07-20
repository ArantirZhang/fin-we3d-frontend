import { useCallback, useEffect, useState } from "react";

import {
  we3dEntityChildren,
  we3dSendEntityMessage,
  we3dSetEntityProperty,
} from "./we3d/capi";

// Floor navigator (left edge). The level owns the exploded view now: the
// FloorManager DataTable has an Int `floor` dtproperty whose PropertyChanged
// timeline broadcasts the storey move, so selecting floor n is just writing
// n into it. Its `<n>F_POS` Dummy children mark each storey; the paired
// `<n>F_POS_LOOK` sibling is the camera target — pointing the cam_ob orbit
// rig is writing that name into cam_ob's `look` dtproperty (a
// PropertyChanged timeline spring-moves cam_ob_yaw, the orbit pivot, to the
// named entity). Deselecting writes floor 0 (collapsed),
// restores `look` to its authored "0" placeholder (so re-selecting the same
// floor is a fresh property change), and snaps the rig back via the authored
// Custom7 "reset" handler on cam_ob_default.
const POS_RE = /^(\d+)F_POS$/;

type Floor = { num: number; pos: string; label: string };

export function FloorPanel({ live }: { live: boolean }) {
  const [floors, setFloors] = useState<Floor[]>([]);
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => {
    if (!live || floors.length) return;
    // same bridge-race retry as the entity tree
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pull = () => {
      const rows = we3dEntityChildren("FloorManager");
      if (rows) {
        setFloors(
          rows
            .map((r) => POS_RE.exec(r.name))
            .filter((m): m is RegExpExecArray => m !== null)
            .sort((a, b) => Number(a[1]) - Number(b[1]))
            .map((m) => ({ num: Number(m[1]), pos: m[0], label: `${m[1]}F` })),
        );
      } else if (++tries < 10) {
        timer = setTimeout(pull, 500);
      }
    };
    pull();
    return () => clearTimeout(timer);
  }, [live, floors.length]);

  const select = useCallback(
    (floor: Floor | null) => {
      const next = floor && floor.num !== selected ? floor : null;
      we3dSetEntityProperty("FloorManager", "floor", String(next ? next.num : 0));
      if (next) {
        we3dSetEntityProperty("cam_ob", "look", `${next.pos}_LOOK`);
      } else {
        we3dSetEntityProperty("cam_ob", "look", "0");
        we3dSendEntityMessage("Custom7", "cam_ob_default", "reset");
      }
      setSelected(next ? next.num : null);
    },
    [selected],
  );

  if (!floors.length) return null;

  return (
    <nav className={"flp" + (live ? " is-live" : "")}>
      <span className="flp-label">Floor</span>
      {[...floors].reverse().map((f) => (
        <button
          key={f.num}
          type="button"
          className={"flp-btn" + (selected === f.num ? " is-active" : "")}
          onClick={() => select(f)}
        >
          {f.label}
        </button>
      ))}
      <button
        type="button"
        className={"flp-btn flp-all" + (selected === null ? " is-active" : "")}
        onClick={() => selected !== null && select(null)}
      >
        All
      </button>
    </nav>
  );
}
