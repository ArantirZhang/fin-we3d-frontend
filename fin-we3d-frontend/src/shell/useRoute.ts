// Hash routing. Deliberately tiny — the app has one level of navigation and
// ten destinations, which does not justify a router dependency.
import { useCallback, useEffect, useState } from "react";

import { hashFor, idFromHash, type ModuleId } from "./registry";

export function useRoute(fallback: ModuleId): [ModuleId, (id: ModuleId) => void] {
  const [id, setId] = useState<ModuleId>(() =>
    idFromHash(typeof window === "undefined" ? "" : window.location.hash, fallback),
  );

  useEffect(() => {
    const onHash = () => setId(idFromHash(window.location.hash, fallback));
    window.addEventListener("hashchange", onHash);
    // Normalise a bare or unknown hash on first load so the address bar and
    // the rendered module never disagree.
    if (idFromHash(window.location.hash, fallback) !== id || !window.location.hash) {
      window.history.replaceState(null, "", hashFor(id));
    }
    return () => window.removeEventListener("hashchange", onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only; `id`
    // is read for the initial normalisation and must not re-run this effect.
  }, [fallback]);

  const navigate = useCallback((next: ModuleId) => {
    window.location.hash = hashFor(next);
  }, []);

  return [id, navigate];
}
