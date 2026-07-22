// HTML tag pins over the 3D viewport, anchored to BIM-node world positions.
//
// The ENGINE does all the positioning: BimPrimitive projects its tags' world
// anchors in C++ while each frame renders and pushes the final 2D screen
// coordinates (render-target px + viewport) whenever the camera, its own
// transform, the tag list, or the node filter changed — see
// `_PushTagScreenPositions` in niDataLink's Bim_PrimitiveEntity.cpp. This
// component only:
//   - keeps the tag LIST (labels/colors) from each primitive's `tags_json`,
//     re-read on a 1s self-heal tick that also seeds empty primitives from
//     tagSeeds.ts (engine tags are session-transient);
//   - applies pushed coordinates to the pin DOM nodes, scaled from
//     render-target px to the overlay's CSS box (tracked by ResizeObserver);
//   - hides pins whose node got no entry in the latest push (filtered,
//     invisible, behind the camera, unresolvable) and pins of primitives
//     that are disabled (pushes stop when an entity is disabled, so the
//     self-heal tick clears their stale positions — worst case ~1s).
// There is no page-side projection and no per-frame page work at all.
import { useEffect, useRef, useState } from "react";
import {
  we3dBridgeReady,
  we3dEntityAbsoluteEnabled,
  we3dEntityGetProperty,
  we3dEntityNamesByClass,
} from "../we3d/capi";
import { onWe3dTagPositions, we3dCapi, type TagScreenPush } from "../we3d/player";
import { TAG_SEEDS } from "./tagSeeds";

//! One record out of a BimPrimitive's `tags_json`.
type BimTag = {
  node: string;
  text?: string;
  color?: string;
  center?: [number, number, number];
  visible?: number | boolean;
  filtered?: number | boolean;
};

type TagRow = { entity: string; tag: BimTag; key: string };

//! Self-heal cadence: tags_json re-read + seeding + disabled-primitive
//! cleanup. Pin positions never wait on this — they arrive by engine push.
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

//! Canonical per-tag signature for seed reconciliation. Normalizes the
//! engine's round-trip quirks: color comes back uppercased with an explicit
//! alpha ("#ffb020" -> "#FFB020FF"), visible as 0/1, offset always present.
function tagSignature(t: {
  node: string;
  text?: string;
  color?: string;
  offset?: [number, number, number] | number[];
  size?: number;
  visible?: number | boolean;
}): string {
  let color = (t.color ?? "").toUpperCase();
  if (/^#[0-9A-F]{6}$/.test(color)) color += "FF";
  const off = t.offset ?? [0, 0, 0];
  const visible = t.visible === 0 || t.visible === false ? 0 : 1;
  return [t.node, t.text ?? "", color, off.join(","), t.size ?? "", visible].join("|");
}

//! Page-side gating props. The overlay must stay MOUNTED while hidden or
//! filtered: engine pushes only fire when the camera or tag list changes, so
//! an unmount would blank every pin until the next camera move. `hidden`
//! collapses the root; `filterNode` prunes pins at render time; `onTagClick`
//! makes pins interactive — only nodes passing `clickableNode` (default: all)
//! get the pointer affordance and the click handler.
export type TagOverlayProps = {
  hidden?: boolean;
  filterNode?: (node: string) => boolean;
  onTagClick?: (node: string) => void;
  clickableNode?: (node: string) => boolean;
  //! Node whose pin renders the selected marker (ring + full-colour border,
  //! raised above overlapping pins). The page owns selection; passing it down
  //! keeps list-driven and pin-driven selection visually identical.
  selectedNode?: string | null;
};

export function TagOverlay({
  hidden,
  filterNode,
  onTagClick,
  clickableNode,
  selectedNode,
}: TagOverlayProps = {}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pinRefs = useRef(new Map<string, HTMLDivElement>());
  const [rows, setRows] = useState<TagRow[]>([]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  //! Overlay CSS box (== canvas box), kept current by ResizeObserver.
  const sizeRef = useRef({ w: 0, h: 0 });
  //! Latest engine push per primitive.
  const posRef = useRef(new Map<string, TagScreenPush>());
  //! BimPrimitive names, discovered once at ready (retried while empty).
  const primsRef = useRef<string[]>([]);

  // Apply the stored pushes to the pin DOM nodes. Cheap: value-guarded style
  // writes only; runs on push arrival, row changes, resize, and heal ticks.
  const apply = () => {
    const { w, h } = sizeRef.current;
    for (const row of rowsRef.current) {
      const el = pinRefs.current.get(row.key);
      if (!el) continue;
      const push = posRef.current.get(row.entity);
      const vp = push?.viewport;
      const pos = push?.tags.find((t) => t.node === row.tag.node);
      if (!pos || !vp || !(vp[2]! > 0) || !(vp[3]! > 0) || w <= 0) {
        if (el.style.display !== "none") el.style.display = "none";
        continue;
      }
      // Engine render-target px -> overlay CSS px.
      const x = ((pos.x - vp[0]!) / vp[2]!) * w;
      const y = ((pos.y - vp[1]!) / vp[3]!) * h;
      if (x < 0 || y < 0 || x > w || y > h) {
        if (el.style.display !== "none") el.style.display = "none";
        continue;
      }
      if (el.style.display !== "") el.style.display = "";
      const t = `translate3d(${x}px, ${y}px, 0)`;
      if (el.style.transform !== t) el.style.transform = t;
    }
  };
  const applyRef = useRef(apply);
  applyRef.current = apply;

  // Engine pushes: store + apply. Arrives in the same JS task as the frame
  // that computed the positions, so pins commit with that frame.
  useEffect(
    () =>
      onWe3dTagPositions((push) => {
        posRef.current.set(push.entity, push);
        applyRef.current();
      }),
    [],
  );

  // Re-apply after EVERY commit: a pin re-entering the tree (filter toggled
  // back on, overlay un-hidden) mounts display:none and would otherwise wait
  // up to a full heal tick for its stored position. Cheap — apply() is
  // value-guarded style writes only.
  useEffect(() => {
    applyRef.current();
  });

  // Track the overlay's CSS box without hot-path layout reads.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const update = () => {
      const r = root.getBoundingClientRect();
      sizeRef.current = { w: r.width, h: r.height };
      applyRef.current();
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(root);
    return () => ro.disconnect();
  }, []);

  // Self-heal loop: seed empty primitives, re-read tag lists, and drop
  // stale positions of disabled primitives (their pushes just stop).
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
          // tagSeeds.ts is authoritative for seeded primitives: engine tags
          // are session-transient AND the seed file can change while a page
          // is already running (HMR), so the empty-check alone left stale
          // sets behind. Reconcile by normalized signature — writes only
          // when the engine's list actually differs from the seeds.
          const seeds = TAG_SEEDS[entity];
          if (seeds) {
            const current = readTags(entity).map(tagSignature).join(";");
            const wanted = seeds.map(tagSignature).join(";");
            if (current !== wanted) {
              we3dCapi()?.EntitySetProperty(entity, "tags", { tags: seeds });
            }
          }
          if (we3dEntityAbsoluteEnabled(entity) !== 1) {
            posRef.current.delete(entity); // stale coordinates must not linger
            continue;
          }
          for (const tag of readTags(entity)) {
            if (!tag.center) continue;
            if (tag.filtered) continue;
            if (tag.visible === 0 || tag.visible === false) continue;
            next.push({ entity, tag, key: `${entity} ${tag.node}` });
          }
        }
        setRows((prev) => {
          // Cheap identity: same keys + same labels means same render output.
          if (
            prev.length === next.length &&
            prev.every(
              (r, i) =>
                r.key === next[i]!.key &&
                r.tag.text === next[i]!.tag.text &&
                r.tag.color === next[i]!.tag.color,
            )
          ) {
            return prev;
          }
          return next;
        });
        // Apply after React commits any new pins (next microtask).
        queueMicrotask(() => applyRef.current());
      }
      window.setTimeout(tick, DATA_POLL_MS);
    };
    tick();
    return () => {
      cancelled = true;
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
        display: hidden ? "none" : undefined,
      }}
    >
      {rows
        .filter((row) => !filterNode || filterNode(row.tag.node))
        .map((row) => {
          const clickable =
            onTagClick !== undefined && (clickableNode ? clickableNode(row.tag.node) : true);
          const isSelected = selectedNode === row.tag.node;
          const color = row.tag.color ?? "var(--ink-1)";
          return (
        <div
          key={row.key}
          data-selected={isSelected || undefined}
          ref={(el) => {
            if (el) pinRefs.current.set(row.key, el);
            else pinRefs.current.delete(row.key);
          }}
          onClick={clickable ? () => onTagClick(row.tag.node) : undefined}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            display: "none",
            // The ROOT is pointer-events none so camera drags pass through to
            // the viewport; a clickable pin opts back in for itself only.
            pointerEvents: clickable ? "auto" : undefined,
            cursor: clickable ? "pointer" : undefined,
            // The selected pin must not drown among 68 overlapping neighbours.
            zIndex: isSelected ? 1 : undefined,
          }}
        >
          {/* anchor dot, centred on the projected point; the selected pin
              gains a halo ring in its own colour */}
          <div
            style={{
              position: "absolute",
              left: -4,
              top: -4,
              width: 8,
              height: 8,
              borderRadius: "50%",
              background: color,
              boxShadow: isSelected
                ? `0 0 0 2px rgba(0,0,0,0.55), 0 0 0 4px ${color}`
                : "0 0 0 2px rgba(0,0,0,0.55)",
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
              background: isSelected ? "rgba(4, 22, 26, 0.95)" : "rgba(4, 14, 16, 0.82)",
              border: isSelected ? `1px solid ${color}` : "1px solid var(--line-2)",
              borderLeft: `2px solid ${row.tag.color ?? "var(--ink-2)"}`,
              color: "var(--ink-1)",
              letterSpacing: "0.08em",
            }}
          >
            {row.tag.text ?? row.tag.node}
          </div>
        </div>
          );
        })}
    </div>
  );
}
