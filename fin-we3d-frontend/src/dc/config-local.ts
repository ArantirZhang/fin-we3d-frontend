// Dev-side ConfigStore: the checked-in fixture with a localStorage overlay.
// FinRecordConfigStore arrives later behind the same interface.
import type { ConfigStore, DcConfig } from "./config";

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
        if (parsed?.version !== 1 || !Array.isArray(parsed.equips)) return fallback;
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
