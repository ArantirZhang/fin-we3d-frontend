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
});
