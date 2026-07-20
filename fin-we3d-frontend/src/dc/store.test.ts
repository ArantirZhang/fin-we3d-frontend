import { describe, expect, test } from "bun:test";

import type { PointSource, Sample } from "./source";
import { createSampleStore } from "./store";

function manualSource(): PointSource & { push(ref: string, s: Sample): void; subscribers: number } {
  let cb: ((u: Map<string, Sample>) => void) | null = null;
  return {
    subscribers: 0,
    subscribe(_refs, callback) {
      cb = callback;
      this.subscribers++;
      return () => {
        cb = null;
        this.subscribers--;
      };
    },
    push(ref, s) {
      cb?.(new Map([[ref, s]]));
    },
  };
}

// Models a source whose unsubscribe does not actually stop delivery — e.g. a
// misbehaving or not-yet-settled real source. Used to prove that a listener
// registered after stop() truly cannot fire, rather than merely happening
// not to because the mock source stops calling back.
function leakySource(): PointSource & { push(ref: string, s: Sample): void } {
  let cb: ((u: Map<string, Sample>) => void) | null = null;
  return {
    subscribe(_refs, callback) {
      cb = callback;
      return () => {};
    },
    push(ref, s) {
      cb?.(new Map([[ref, s]]));
    },
  };
}

const sample = (value: number): Sample => ({ value, ts: 1000, ok: true });

describe("createSampleStore", () => {
  test("starts empty", () => {
    const store = createSampleStore(manualSource(), ["@a"]);
    expect(store.getSnapshot().size).toBe(0);
    store.stop();
  });

  test("records pushed samples", () => {
    const src = manualSource();
    const store = createSampleStore(src, ["@a"]);
    src.push("@a", sample(21));
    expect(store.getSnapshot().get("@a")?.value).toBe(21);
    store.stop();
  });

  test("returns a stable snapshot reference between updates", () => {
    const src = manualSource();
    const store = createSampleStore(src, ["@a"]);
    src.push("@a", sample(21));
    const first = store.getSnapshot();
    expect(store.getSnapshot()).toBe(first);
    src.push("@a", sample(22));
    expect(store.getSnapshot()).not.toBe(first);
    store.stop();
  });

  test("notifies subscribers on update and stops after unsubscribe", () => {
    const src = manualSource();
    const store = createSampleStore(src, ["@a"]);
    let calls = 0;
    const unsub = store.subscribe(() => calls++);
    src.push("@a", sample(21));
    expect(calls).toBe(1);
    unsub();
    src.push("@a", sample(22));
    expect(calls).toBe(1);
    store.stop();
  });

  test("stop() releases the source subscription", () => {
    const src = manualSource();
    const store = createSampleStore(src, ["@a"]);
    expect(src.subscribers).toBe(1);
    store.stop();
    expect(src.subscribers).toBe(0);
  });

  test("notifies all simultaneous listeners on one update", () => {
    const src = manualSource();
    const store = createSampleStore(src, ["@a"]);
    let a = 0;
    let b = 0;
    let c = 0;
    store.subscribe(() => a++);
    store.subscribe(() => b++);
    store.subscribe(() => c++);
    src.push("@a", sample(21));
    expect(a).toBe(1);
    expect(b).toBe(1);
    expect(c).toBe(1);
    store.stop();
  });

  test("a throwing listener does not block later listeners or escape the source callback", () => {
    const src = manualSource();
    const store = createSampleStore(src, ["@a"]);
    let secondCalls = 0;
    store.subscribe(() => {
      throw new Error("boom");
    });
    store.subscribe(() => secondCalls++);
    expect(() => src.push("@a", sample(21))).not.toThrow();
    expect(secondCalls).toBe(1);
    store.stop();
  });

  test("stop() called twice unsubscribes the source exactly once", () => {
    const src = manualSource();
    const store = createSampleStore(src, ["@a"]);
    expect(src.subscribers).toBe(1);
    store.stop();
    expect(src.subscribers).toBe(0);
    store.stop();
    expect(src.subscribers).toBeGreaterThanOrEqual(0);
    expect(src.subscribers).toBe(0);
  });

  test("subscribe() after stop() never registers a listener that can fire", () => {
    const src = leakySource();
    const store = createSampleStore(src, ["@a"]);
    store.stop();
    let calls = 0;
    const unsub = store.subscribe(() => calls++);
    // The source in this test keeps emitting even after "unsubscribe" — a
    // stopped store must not still be holding a listener that would react.
    src.push("@a", sample(99));
    expect(calls).toBe(0);
    expect(() => unsub()).not.toThrow();
  });

  test("a re-sent identical value still produces a new snapshot reference", () => {
    const src = manualSource();
    const store = createSampleStore(src, ["@a"]);
    src.push("@a", sample(21));
    const first = store.getSnapshot();
    src.push("@a", sample(21));
    expect(store.getSnapshot()).not.toBe(first);
    store.stop();
  });
});
