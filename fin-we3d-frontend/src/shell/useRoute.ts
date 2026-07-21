// Hash routing. Deliberately tiny — the app has one level of navigation and
// ten destinations, which does not justify a router dependency.
import { useCallback, useEffect, useState } from "react";

import { hashFor, idFromHash, isModuleId, type ModuleId } from "./registry";

export function useRoute(fallback: ModuleId): [ModuleId, (id: ModuleId) => void] {
  const [id, setId] = useState<ModuleId>(() =>
    idFromHash(typeof window === "undefined" ? "" : window.location.hash, fallback),
  );

  useEffect(() => {
    // Rewrite the address bar whenever it names something that is not a live
    // module — a bare hash, an unknown route, or one of the merged-away ones
    // (#/device, #/graphics). Those still RESOLVE to the page that absorbed
    // them, so without this the URL and the rendered module disagree: the bar
    // says "device" while Assets is on screen, and copying that link passes
    // the staleness on to the next person.
    //
    // Only the first segment is inspected, so a deeper link is left alone
    // rather than being truncated by this normalisation.
    const normalise = () => {
      const raw = window.location.hash.replace(/^#\/?/, "").split("/")[0] ?? "";
      const next = idFromHash(window.location.hash, fallback);
      if (!isModuleId(raw)) window.history.replaceState(null, "", hashFor(next));
      return next;
    };

    const onHash = () => setId(normalise());
    window.addEventListener("hashchange", onHash);
    setId(normalise());
    return () => window.removeEventListener("hashchange", onHash);
  }, [fallback]);

  const navigate = useCallback((next: ModuleId) => {
    window.location.hash = hashFor(next);
  }, []);

  return [id, navigate];
}
