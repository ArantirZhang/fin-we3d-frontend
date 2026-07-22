// React glue for the binding engine: loads bindings from westack, applies them on
// an interval (v1 polling; a WS push path can replace `applyBindings`'s data dep
// later), and exposes save/reload for the modal. Mount it once in the Live scene
// so bindings drive the scene whether or not the modal is open.

import { useCallback, useEffect, useRef, useState } from "react";

import { we3dBridgeReady, we3dSetEntityProperty } from "./capi";
import { applyBindings } from "./bindingEngine";
import { parseBindings, type DataBinding } from "./dataBinding";
import { loadBindingsRaw, saveBindingsRaw, wsValue } from "./westack";

const POLL_MS = 3000;

export function useSceneBindings() {
  const [bindings, setBindings] = useState<DataBinding[]>([]);
  const [lastWrites, setLastWrites] = useState<Record<string, string | null>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const cfgId = useRef<string | null>(null);
  const bindingsRef = useRef<DataBinding[]>([]);
  bindingsRef.current = bindings;

  // Catches its own failure so neither the mount-effect call below nor a
  // manual call from the modal can reject — loadBindingsRaw's only I/O can
  // throw while the westack proxy/bridge isn't up yet (documented ~60s boot
  // race), and an unhandled rejection there used to leave `bindings` stuck
  // at `[]` forever with no error signal or retry.
  const reload = useCallback(async () => {
    try {
      const { entityId, json } = await loadBindingsRaw();
      cfgId.current = entityId;
      setBindings(parseBindings(json));
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const saveAll = useCallback(async (next: DataBinding[]) => {
    // Narrow into a local — a ref's `.current` is not narrowed across the await,
    // so `saveBindingsRaw(cfgId.current, …)` would be `string | null` to tsc.
    let id = cfgId.current;
    if (!id) {
      const loaded = await loadBindingsRaw();
      id = loaded.entityId;
      cfgId.current = id;
    }
    await saveBindingsRaw(id, JSON.stringify(next));
    setBindings(next); // only after the write succeeds — a failed save leaves the list unchanged
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      const writes = await applyBindings(bindingsRef.current, {
        getValue: wsValue,
        setProp: we3dSetEntityProperty,
        bridgeReady: we3dBridgeReady,
      });
      if (!cancelled) setLastWrites(writes);
    };
    void tick();
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  return { bindings, reload, saveAll, lastWrites, loadError };
}
