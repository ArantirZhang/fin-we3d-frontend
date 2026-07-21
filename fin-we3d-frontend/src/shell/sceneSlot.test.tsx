// Guards the callback-ref contract of `useSceneSlot`.
//
// This shipped broken once. The hook originally returned a ref OBJECT and
// measured the element in an effect keyed on the context alone. That works
// only while the slot element is mounted for the whole life of the module —
// which is true for Live and false for Graphics, whose slot exists only in
// the 3D branch. Toggling 2D → 3D attached the element without changing any
// dependency, so the effect never re-ran, the rect was never published, and
// the scene silently kept the previous geometry (running under the side
// panels) with nothing in the console to explain it.
//
// A callback ref makes attachment a state change. These tests hold that
// shape in place; the geometry maths itself is not testable here because
// happy-dom reports every getBoundingClientRect as zero.
import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render } from "@testing-library/react";

import { SceneSlotProvider, useSceneSlot } from "./sceneSlot";

afterEach(() => {
  cleanup();
});

function Probe({ onRef }: { onRef: (v: unknown) => void }) {
  const slot = useSceneSlot<HTMLDivElement>();
  onRef(slot);
  return <div ref={slot} className="scene-slot" />;
}

describe("useSceneSlot", () => {
  test("returns a callback ref, not a ref object", () => {
    // The regression is exactly this: a `{ current }` object cannot tell an
    // effect that a conditionally-rendered node arrived.
    let captured: unknown;
    render(
      <SceneSlotProvider onRect={() => {}}>
        <Probe onRef={(v) => (captured = v)} />
      </SceneSlotProvider>,
    );
    expect(typeof captured).toBe("function");
    expect(captured).not.toHaveProperty("current");
  });

  test("releases the slot when the element unmounts", () => {
    // Without this, navigating away from a spatial module — or toggling
    // Graphics back to its 2D plan — would strand the scene in the previous
    // module's geometry instead of returning it to the full outlet.
    const calls: (unknown | null)[] = [];

    const { container, unmount } = render(
      <SceneSlotProvider onRect={(r) => calls.push(r)}>
        <Probe onRef={() => {}} />
      </SceneSlotProvider>,
    );
    expect(container.querySelector(".scene-slot")).not.toBeNull();

    // `unmount` runs effect cleanups synchronously; a simulated click would
    // not flush React's update inside this assertion.
    unmount();

    // The cleanup path must publish `null` so the shell falls back to the
    // full outlet. (happy-dom reports every rect as zero, so the hook's
    // own zero-size guard means no positive rect is ever published here —
    // the release is the part this test can actually observe.)
    expect(calls).toContain(null);
  });

  test("a slot outside the provider is inert rather than a crash", () => {
    // A module rendered outside the shell (a test harness, a future embed)
    // should degrade to the full-outlet default, not throw.
    expect(() => render(<Probe onRef={() => {}} />)).not.toThrow();
  });
});
