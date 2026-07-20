// One interface, two implementations: the seeded mock today, a FIN-backed
// source later. The UI never learns which one it is bound to.

export type Sample = {
  value: number | boolean | string | null;
  ts: number; // epoch ms when the value was read
  ok: boolean; // false = read error; callers must render this as stale, not 0
};

export interface PointSource {
  //! Subscribe to refs. Returns an unsubscribe function. The callback fires
  //! with only the refs that changed on that tick.
  subscribe(refs: string[], cb: (updates: Map<string, Sample>) => void): () => void;
}
