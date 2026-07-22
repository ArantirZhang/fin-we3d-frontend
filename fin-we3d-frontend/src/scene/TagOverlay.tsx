// HTML tag pins over the 3D viewport, anchored to BIM-node world positions.
//
// Data flow (all engine-authoritative, nothing scene-specific hardcoded):
//   - `we3dEntityNamesByClass("BimPrimitive")` finds the tag-bearing entities
//     once the bridge is up.
//   - Each primitive's `tags_json` property (refreshed engine-side on tag,
//     transform, and node-filter changes) supplies the tag list, each record
//     carrying its computed world `center`; records without one (node missing
//     from the BIM data) and records the primitive's node filter excludes
//     (`filtered`) never render.
//   - A tag hides while its primitive — or any ancestor — is disabled
//     (`we3dEntityAbsoluteEnabled`), so floor toggles and entity-tree edits
//     take the pins with them.
//
// Positioning is FRAME-SYNCED, not polled: the engine pushes a camera
// snapshot per rendered frame in which the camera changed
// (`onWe3dCameraFrame`, dispatched synchronously from its render path), and
// the handler writes pin transforms straight onto the DOM nodes — so pins and
// canvas commit in the same compositor frame, with zero trailing. A low-rate
// rAF poll runs only until the first push arrives (SDKs that predate the
// stream). Tag LISTS poll on an interval (they change rarely) and re-place
// from the latest snapshot immediately when they do.
import { useEffect, useRef, useState } from "react";
import {
  we3dBridgeReady,
  we3dCameraViewProj,
  we3dEntityAbsoluteEnabled,
  we3dEntityGetProperty,
  we3dEntityNamesByClass,
} from "../we3d/capi";
import { latestCameraSnapshot, onWe3dCameraFrame, type CameraSnapshot } from "../we3d/player";
import { we3dCapi } from "../we3d/player";
import { projectPoint } from "../we3d/projection";
import { TAG_SEEDS } from "./tagSeeds";

//! One record out of a BimPrimitive's `tags_json`. `center` is the tag's
//! world anchor; absent when the node is unknown to the loaded BIM data.
type BimTag = {
  node: string;
  text?: string;
  color?: string;
  center?: [number, number, number];
  visible?: number | boolean;
  filtered?: number | boolean;
};

type TagRow = { entity: string; tag: BimTag; key: string };

//! Self-heal cadence for tag DATA only (tags_json re-read + seeding — a
//! stored-string read per primitive, no tree walk). Positions are
//! frame-synced via the camera push, enabled-state is checked per frame in
//! place(), and primitive discovery runs once at ready — none of those wait
//! on this timer.
const DATA_POLL_MS = 1000;

function readTags(entity: string): BimTag[] {
  const raw = we3dEntityGetProperty(entity, "tags_json");
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { tags?: BimTag[] };
    return Array.isArray(parsed.tags) ? parsed.tags : [];
  } catch {
    return [];
  }
}

export function TagOverlay() {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pinRefs = useRef(new Map<string, HTMLDivElement>());
  const [rows, setRows] = useState<TagRow[]>([]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  //! Overlay CSS box, kept current by ResizeObserver — reading
  //! getBoundingClientRect on the hot path forces layout every frame.
  const sizeRef = useRef({ w: 0, h: 0 });
  //! BimPrimitive names, discovered ONCE at ready (the list is fixed for a
  //! loaded level; the slow loop only retries while it is still empty).
  const primsRef = useRef<string[]>([]);

  // Place every pin from one camera snapshot. Hot path: no allocation beyond
  // the projection result and the per-entity enabled map, DOM writes only
  // when something actually moves. Enabled-state is resolved HERE, per frame
  // (a cheap parent-chain walk in C), so engine-driven floor toggles hide
  // pins within a frame — no data poll involved.
  const place = (cam: CameraSnapshot | null) => {
    const vp = cam?.viewport;
    const { w, h } = sizeRef.current;
    const enabled = new Map<string, boolean>();
    for (const row of rowsRef.current) {
      const el = pinRefs.current.get(row.key);
      if (!el) continue;
      if (!enabled.has(row.entity)) {
        enabled.set(row.entity, we3dEntityAbsoluteEnabled(row.entity) === 1);
      }
      const c = row.tag.center;
      const p =
        cam && enabled.get(row.entity) && c && vp && vp[2]! > 0 && vp[3]! > 0 && w > 0
          ? projectPoint(cam.viewProj, cam.viewport, c[0], c[1], c[2])
          : null;
      // Engine viewport px -> overlay CSS px (the overlay box == canvas box).
      const x = p ? (p.x / vp![2]!) * w : -1;
      const y = p ? (p.y / vp![3]!) * h : -1;
      if (!p || x < 0 || y < 0 || x > w || y > h) {
        if (el.style.display !== "none") el.style.display = "none";
        continue;
      }
      if (el.style.display !== "") el.style.display = "";
      const t = `translate3d(${x}px, ${y}px, 0)`;
      if (el.style.transform !== t) el.style.transform = t;
    }
  };
  const placeRef = useRef(place);
  placeRef.current = place;

  // Track the overlay's CSS box without per-frame layout reads.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const update = () => {
      const r = root.getBoundingClientRect();
      sizeRef.current = { w: r.width, h: r.height };
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(root);
    return () => ro.disconnect();
  }, []);

  // Slow self-heal loop: re-read tag DATA and seed empty primitives. The
  // whole-tree discovery walk runs only until it finds something — after
  // that each tick is one stored-string property read per primitive.
  useEffect(() => {
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      if (we3dBridgeReady()) {
        if (primsRef.current.length === 0) {
          primsRef.current = we3dEntityNamesByClass("BimPrimitive");
        }
        const next: TagRow[] = [];
        for (const entity of primsRef.current) {
          // Engine tags are session-transient (nothing persists a level back
          // to the .vpk): a primitive whose tags_json has never been written
          // this session gets the app's seed set (tagSeeds.ts). Empty STRING
          // means never-written; an authored-but-empty list reads as
          // {"tags":[]} and is respected, not clobbered.
          if (
            TAG_SEEDS[entity] &&
            we3dEntityGetProperty(entity, "tags_json") === ""
          ) {
            we3dCapi()?.EntitySetProperty(entity, "tags", { tags: TAG_SEEDS[entity] });
          }
          for (const tag of readTags(entity)) {
            if (!tag.center) continue;
            if (tag.filtered) continue;
            if (tag.visible === 0 || tag.visible === false) continue;
            next.push({ entity, tag, key: `${entity} ${tag.node}` });
          }
        }
        setRows((prev) => {
          // Cheap identity: same keys + same centers means same render output.
          if (
            prev.length === next.length &&
            prev.every(
              (r, i) =>
                r.key === next[i]!.key &&
                r.tag.text === next[i]!.tag.text &&
                r.tag.color === next[i]!.tag.color &&
                String(r.tag.center) === String(next[i]!.tag.center),
            )
          ) {
            return prev;
          }
          return next;
        });
        // Rows changed with a static camera => no push is coming; place from
        // the last known snapshot (next microtask, after React commits pins).
        queueMicrotask(() =>
          placeRef.current(latestCameraSnapshot() ?? we3dCameraViewProj()),
        );
      }
      window.setTimeout(tick, DATA_POLL_MS);
    };
    tick();
    return () => {
      cancelled = true;
    };
  }, []);

  // Frame-synced placement: the engine push is the primary signal (same-task
  // with the render that used the camera). The rAF loop stays on as a cheap
  // safety net — it is what applies enabled-state changes when the camera is
  // static (no push coming) and covers SDKs without the stream — but yields
  // whenever a push handled the current frame. With nothing changing, a tick
  // is a handful of projections and value-guarded no-op DOM checks.
  useEffect(() => {
    let lastPushAt = 0;
    const off = onWe3dCameraFrame((cam) => {
      lastPushAt = performance.now();
      placeRef.current(cam);
    });
    let raf = 0;
    const net = () => {
      raf = requestAnimationFrame(net);
      if (performance.now() - lastPushAt > 50) {
        placeRef.current(latestCameraSnapshot() ?? we3dCameraViewProj());
      }
    };
    raf = requestAnimationFrame(net);
    return () => {
      off();
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div
      ref={rootRef}
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
        pointerEvents: "none",
      }}
    >
      {rows.map((row) => (
        <div
          key={row.key}
          ref={(el) => {
            if (el) pinRefs.current.set(row.key, el);
            else pinRefs.current.delete(row.key);
          }}
          style={{ position: "absolute", left: 0, top: 0, display: "none" }}
        >
          {/* anchor dot, centred on the projected point */}
          <div
            style={{
              position: "absolute",
              left: -4,
              top: -4,
              width: 8,
              height: 8,
              borderRadius: "50%",
              background: row.tag.color ?? "var(--ink-1)",
              boxShadow: "0 0 0 2px rgba(0,0,0,0.55)",
            }}
          />
          {/* label chip, floating above the dot */}
          <div
            className="cap"
            style={{
              position: "absolute",
              left: 8,
              bottom: 8,
              whiteSpace: "nowrap",
              padding: "2px 8px",
              background: "rgba(4, 14, 16, 0.82)",
              border: "1px solid var(--line-2)",
              borderLeft: `2px solid ${row.tag.color ?? "var(--ink-2)"}`,
              color: "var(--ink-1)",
              letterSpacing: "0.08em",
            }}
          >
            {row.tag.text ?? row.tag.node}
          </div>
        </div>
      ))}
    </div>
  );
}
