// The pure heart of scene-binding: given the bindings and three injected
// capabilities (read a value, write a property, is the bridge up), apply every
// enabled binding once. Kept free of React and of the concrete capi/westack
// modules so it is exhaustively unit-testable; the hook wires the real deps.

import { formatValue, type DataBinding } from "./dataBinding";

export type ApplyDeps = {
  getValue: (entityId: string) => Promise<unknown>;
  setProp: (entity: string, key: string, value: string) => void;
  bridgeReady: () => boolean;
};

export async function applyBindings(
  bindings: DataBinding[],
  deps: ApplyDeps,
): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  if (!deps.bridgeReady()) return out;
  await Promise.all(
    bindings
      .filter((b) => b.enabled)
      .map(async (b) => {
        try {
          const raw = await deps.getValue(b.src.entityId);
          const str = formatValue(raw, b.format);
          if (str == null) { out[b.id] = null; return; }
          deps.setProp(b.target.entity, b.target.property, str);
          out[b.id] = str;
        } catch {
          // Contain per binding: one dead source must not stop the rest, and a
          // dropped poll leaves the last good value in the scene.
          out[b.id] = null;
        }
      }),
  );
  return out;
}
