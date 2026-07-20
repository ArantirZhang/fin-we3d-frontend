// Holds the latest sample per ref and notifies React. The snapshot reference
// is replaced only when a value actually arrives — useSyncExternalStore
// re-renders in a loop if getSnapshot returns a fresh object every call.
import type { PointSource, Sample } from "./source";

export type SampleMap = ReadonlyMap<string, Sample>;

export type SampleStore = {
  subscribe(cb: () => void): () => void;
  getSnapshot(): SampleMap;
  stop(): void;
};

//! Creates a sample store that holds the latest reading per point ref.
export function createSampleStore(source: PointSource, refs: string[]): SampleStore {
  let snapshot: SampleMap = new Map();
  let stopped = false;
  const listeners = new Set<() => void>();

  const unsubscribeSource = source.subscribe(refs, (updates) => {
    const next = new Map(snapshot);
    for (const [ref, sample] of updates) next.set(ref, sample);
    snapshot = next;
    // Isolate each listener: one throwing listener must not stop the rest
    // from being notified, and must not propagate into the source's tick.
    for (const l of listeners) {
      try {
        l();
      } catch (err) {
        console.error("[dc/store] listener threw during notify", err);
      }
    }
  });

  return {
    subscribe(cb) {
      if (stopped) return () => {};
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getSnapshot: () => snapshot,
    stop() {
      if (stopped) return;
      stopped = true;
      unsubscribeSource();
      listeners.clear();
    },
  };
}
