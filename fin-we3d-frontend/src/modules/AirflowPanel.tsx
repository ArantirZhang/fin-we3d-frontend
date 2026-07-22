// CFD display controls for the Live 3D view: the AirFlowVolume's streamline
// and slice-plane rendering, the slice position, and the BimPrimitive debug
// wireframes. The ENGINE owns these values — the panel reads them once the
// bridge is up (retrying until the entities exist), then writes optimistically
// through the same property surface the editor uses. Entities are discovered
// by class, not name, so a re-authored level keeps working.
import { useEffect, useRef, useState } from "react";

import { Chip, Panel } from "../ui/prim";
import {
  we3dBridgeReady,
  we3dEntityGetProperty,
  we3dEntityNamesByClass,
  we3dSetEntityProperty,
} from "../we3d/capi";

//! Engine bool properties read back as "1"/"0" (or occasionally "true").
function engineBool(raw: string): boolean {
  return raw === "1" || raw.toLowerCase() === "true";
}

type AirflowState = {
  streamlines: boolean;
  slices: boolean;
  slicePos: number;
  bimDebug: boolean;
};

export function AirflowPanel() {
  //! null until the first successful engine read — the panel renders nothing
  //! before that rather than showing controls wired to nowhere.
  const [state, setState] = useState<AirflowState | null>(null);
  const volumesRef = useRef<string[]>([]);
  const bimsRef = useRef<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const init = () => {
      if (cancelled) return;
      if (we3dBridgeReady()) {
        const volumes = we3dEntityNamesByClass("AirFlowVolume");
        const bims = we3dEntityNamesByClass("BimPrimitive");
        if (volumes.length > 0) {
          volumesRef.current = volumes;
          bimsRef.current = bims;
          const v = volumes[0]!;
          const pos = Number(we3dEntityGetProperty(v, "slice_pos"));
          setState({
            streamlines: engineBool(we3dEntityGetProperty(v, "streamlines")),
            slices: engineBool(we3dEntityGetProperty(v, "slices")),
            slicePos: Number.isFinite(pos) ? Math.min(1, Math.max(0, pos)) : 0.5,
            bimDebug: bims.length > 0 ? engineBool(we3dEntityGetProperty(bims[0]!, "debug")) : false,
          });
          return; // initialised — the panel owns the values from here on
        }
      }
      timer = window.setTimeout(init, 1000);
    };
    init();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  if (!state) return null;

  const writeVolumes = (key: string, value: string) => {
    for (const name of volumesRef.current) we3dSetEntityProperty(name, key, value);
  };
  const toggle = (key: "streamlines" | "slices") => {
    const next = !state[key];
    setState({ ...state, [key]: next });
    writeVolumes(key, next ? "1" : "0");
  };
  const setSlicePos = (pos: number) => {
    setState({ ...state, slicePos: pos });
    writeVolumes("slice_pos", String(pos));
  };
  const toggleBimDebug = () => {
    const next = !state.bimDebug;
    setState({ ...state, bimDebug: next });
    for (const name of bimsRef.current) we3dSetEntityProperty(name, "debug", next ? "1" : "0");
  };

  return (
    <Panel label="Airflow" style={{ width: 92 }}>
      <div className="stack" style={{ gap: "var(--s-1)" }}>
        <Chip active={state.streamlines} onClick={() => toggle("streamlines")}>
          Streams
        </Chip>
        <Chip active={state.slices} onClick={() => toggle("slices")}>
          Slice
        </Chip>
        <div className="stack" style={{ gap: 2 }}>
          <span className="cap-2" style={{ color: "var(--ink-3)" }}>
            Pos {state.slicePos.toFixed(2)}
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            aria-label="Slice position"
            value={state.slicePos}
            onChange={(e) => setSlicePos(Number(e.target.value))}
            style={{ width: "100%" }}
          />
        </div>
        <Chip active={state.bimDebug} onClick={toggleBimDebug}>
          BIM debug
        </Chip>
      </div>
    </Panel>
  );
}
