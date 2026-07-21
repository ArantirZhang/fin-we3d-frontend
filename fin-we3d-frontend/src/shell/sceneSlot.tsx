// The scene slot: how a module tells the shell where to put the 3D viewport.
//
// The scene iframe lives in the shell, as a sibling of the module outlet, and
// must never move in the DOM — reparenting an iframe reloads it, which costs
// the same 62 MB and up-to-60 s as unmounting it. So a module cannot render
// the scene inside its own layout.
//
// Instead it renders an empty, laid-out box and registers it here. The shell
// measures that box and positions the scene layer over it. The iframe stays
// exactly where it is in the tree; only its CSS geometry changes. A module
// that registers no slot gets the full outlet, which is the old behaviour.
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export type SlotRect = { left: number; top: number; width: number; height: number };

type SceneSlotApi = { setRect: (rect: SlotRect | null) => void };

const SceneSlotContext = createContext<SceneSlotApi | null>(null);

function sameRect(a: SlotRect | null, b: SlotRect | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}

export function SceneSlotProvider({
  children,
  onRect,
}: {
  children: ReactNode;
  onRect: (rect: SlotRect | null) => void;
}) {
  const ref = useRef(onRect);
  ref.current = onRect;
  const api = useRef<SceneSlotApi>({ setRect: (r) => ref.current(r) });
  return <SceneSlotContext.Provider value={api.current}>{children}</SceneSlotContext.Provider>;
}

//! Attach the returned ref to an empty box in a module's layout; the scene
//! renders there. Clearing on unmount is what returns the next module to the
//! full-outlet default rather than leaving the scene stuck in the previous
//! module's geometry.
//!
//! Returns a CALLBACK ref, not a ref object, and that is load-bearing. A ref
//! object cannot tell an effect that its node arrived: Graphics only renders
//! its slot in the 3D branch, so toggling 2D → 3D attaches the element without
//! changing any dependency, the effect never re-runs, and the scene silently
//! keeps its old geometry. A callback ref makes attachment a state change, so
//! the measurement runs exactly when the element appears or disappears.
export function useSceneSlot<T extends HTMLElement>() {
  const ctx = useContext(SceneSlotContext);
  const [el, setEl] = useState<T | null>(null);

  useLayoutEffect(() => {
    if (!el || !ctx) return;

    const publish = () => {
      const r = el.getBoundingClientRect();
      // A zero box means the module is mid-layout (or hidden). Publishing it
      // would collapse the scene to nothing and then snap it back, which
      // reads as a flicker on every mount.
      if (r.width < 1 || r.height < 1) return;
      ctx.setRect({ left: r.left, top: r.top, width: r.width, height: r.height });
    };

    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    window.addEventListener("resize", publish);
    // The module body scrolls, so the slot can move without resizing.
    const scroller = el.closest(".mod-body");
    scroller?.addEventListener("scroll", publish, { passive: true });

    return () => {
      ro.disconnect();
      window.removeEventListener("resize", publish);
      scroller?.removeEventListener("scroll", publish);
      ctx.setRect(null);
    };
  }, [el, ctx]);

  return setEl;
}

//! Shell-side state for the current slot. Held here rather than in AppShell so
//! the identity comparison that prevents a re-render loop lives next to the
//! rect type it compares.
export function useSlotRect(): [SlotRect | null, (rect: SlotRect | null) => void] {
  const [rect, setRect] = useState<SlotRect | null>(null);
  const guarded = useRef((next: SlotRect | null) => {
    setRect((prev) => (sameRect(prev, next) ? prev : next));
  });
  useEffect(() => () => setRect(null), []);
  return [rect, guarded.current];
}
