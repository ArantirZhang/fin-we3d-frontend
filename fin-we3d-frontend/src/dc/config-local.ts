// Dev-side ConfigStore: the checked-in fixture with a localStorage overlay.
// FinRecordConfigStore arrives later behind the same interface.
import type { ConfigStore, DcConfig } from "./config";

//! Creates a ConfigStore backed by localStorage, falling back to `fallback`
//! whenever the stored entry is missing, corrupt, or the wrong shape.
//! `load()` never throws and never returns a value that violates `DcConfig`
//! — an operator must not lose their equipment list to a mangled storage
//! entry.
export function createLocalConfigStore(
  fallback: DcConfig,
  storageKey = "bms.config",
): ConfigStore {
  return {
    async load() {
      try {
        const raw = localStorage.getItem(storageKey);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw) as DcConfig;
        if (
          parsed?.version !== 1 ||
          !Array.isArray(parsed.equips) ||
          !Array.isArray(parsed.halls)
        )
          return fallback;
        return parsed;
      } catch {
        // Corrupt storage must never blank the operator view.
        return fallback;
      }
    },
    async save(config) {
      localStorage.setItem(storageKey, JSON.stringify(config));
    },
  };
}
