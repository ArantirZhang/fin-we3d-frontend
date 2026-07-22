// The binding record and the value→property formatter. A binding pushes one
// westack value into one vlk property; `format` scales/rounds a number before it
// is written. The written value is ALWAYS a bare string — the unit is a UI label
// only, never appended (a vlk numeric property would reject "36.7 °C").

export type DataBinding = {
  id: string;
  src: { entityId: string; label: string };
  target: { entity: string; property: string };
  format?: { round?: number; scale?: number; offset?: number; unit?: string };
  enabled: boolean;
};

export function formatValue(raw: unknown, fmt?: DataBinding["format"]): string | null {
  if (raw == null) return null;
  if (typeof raw === "number") {
    let n = raw;
    if (!Number.isFinite(n)) return null;
    if (fmt?.scale != null) n *= fmt.scale;
    if (fmt?.offset != null) n += fmt.offset;
    if (fmt?.round != null) {
      const f = 10 ** fmt.round;
      n = Math.round(n * f) / f;
    }
    return String(n);
  }
  if (typeof raw === "boolean") return String(raw);
  if (typeof raw === "string") return raw;
  return null;
}

export function parseBindings(json: string): DataBinding[] {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? (v as DataBinding[]) : [];
  } catch {
    return [];
  }
}
