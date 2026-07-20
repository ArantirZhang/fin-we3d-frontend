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
  const listeners = new Set<() => void>();

  const unsubscribeSource = source.subscribe(refs, (updates) => {
    const next = new Map(snapshot);
    for (const [ref, sample] of updates) next.set(ref, sample);
    snapshot = next;
    for (const l of listeners) l();
  });

  return {
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getSnapshot: () => snapshot,
    stop() {
      unsubscribeSource();
      listeners.clear();
    },
  };
}
