// The We3D player as a React component: a canvas in this document, no iframe.
//
// ⚠️ This component must never unmount. The engine underneath it is an
// emscripten WASM module with no teardown — see we3d/player.ts. Unmounting
// leaves an orphaned runtime holding a WebGL context, and the next mount
// cannot recreate it. The shell mounts exactly one of these, as a sibling of
// the module outlet, for the life of the page.
import { memo, useEffect, useRef } from "react";

import { bootPlayer, onWe3dReady, resizePlayer, type PlayerParams } from "./player";

//! The canvas id the engine's own stylesheet and helpers expect. Kept
//! identical to the iframe build so anything keyed on it still works.
export const WE3D_CANVAS_ID = "ni-player-canvas";

export const We3DCanvas = memo(function We3DCanvas({
  params,
  onReady,
  className,
}: {
  params: PlayerParams;
  onReady?: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  // Boot once. `params` is deliberately NOT a dependency: the engine reads it
  // at startup only, so re-running on a new object identity would attempt a
  // second boot the singleton would then have to refuse. Changing the scene
  // after load is a CAPI call, not a remount.
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let cancelled = false;

    bootPlayer(canvas, params).catch(() => {
      // bootPlayer already logged; swallow so a failed boot doesn't surface
      // as an unhandled rejection in the operator's console.
    });

    const off = onWe3dReady(() => {
      if (!cancelled) onReady?.();
    });

    return () => {
      cancelled = true;
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- boot-once by design
  }, []);

  // The canvas is sized by CSS (the scene slot), which changes independently
  // of the window, so the engine's own window-resize handling is not enough.
  // `resizePlayer` no-ops until the module exists, hence the extra nudge once
  // the engine is ready — the observer's initial callback usually fires while
  // it is still booting, and without that nudge the engine keeps whatever
  // viewport it started with.
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => resizePlayer(canvas));
    ro.observe(canvas);
    const off = onWe3dReady(() => resizePlayer(canvas));
    return () => {
      ro.disconnect();
      off();
    };
  }, []);

  return (
    <canvas
      id={WE3D_CANVAS_ID}
      ref={ref}
      className={className}
      // The engine takes keyboard input; without this the canvas is not
      // focusable and arrow keys never reach it.
      tabIndex={0}
      aria-label="Datacenter 3D scene"
    />
  );
});
