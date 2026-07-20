// Pure helpers shared by the FIN pod mixin and (potentially) the pages.
// Ported unchanged from we3dExt/res/js/we3dViewer-mixin.js — behavior is
// contractual (FIN view-recs in the field depend on it).

export type StateRule = { ref: string; map: Record<string, string> };

// FIN's view-rec serializer can inject whitespace into long string
// properties. Strip internal whitespace from any string that looks like a
// Haystack Ref (starts with "@"), plus refs embedded inside state(...) rules.
export function scrubRefs(node: unknown): void {
  if (node == null) return;
  if (Array.isArray(node)) {
    node.forEach(scrubRefs);
    return;
  }
  if (typeof node !== "object") return;
  const obj = node as Record<string, unknown>;
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (typeof v === "string") {
      if (v.charAt(0) === "@") {
        obj[k] = v.replace(/\s+/g, "");
      } else if (k === "rule" && v.indexOf("@") !== -1) {
        obj[k] = v.replace(/@[^,)\s]*(?:\s+[^,)\s]*)+/g, (m) => m.replace(/\s+/g, ""));
      }
    } else if (v && typeof v === "object") {
      scrubRefs(v);
    }
  }
}

export function toAxonLiteral(v: unknown): string {
  if (v === true) return "true";
  if (v === false) return "false";
  if (v == null) return "null";
  if (typeof v === "number") return String(v);
  return JSON.stringify(String(v));
}

// "state(@ref, true->Vec4(...), false->Vec4(...))" → { ref, map }.
// Splits on depth-0 commas only, so Vec4(1,0,0,1) stays intact.
export function parseStateRule(rule: string): StateRule | null {
  const m = String(rule).match(/^state\(\s*(@\S+?)\s*,\s*(.+)\)\s*$/);
  if (!m) return null;
  const ref = m[1];
  const body = m[2];
  const map: Record<string, string> = {};
  let depth = 0;
  let start = 0;
  const segs: string[] = [];
  for (let i = 0; i < body.length; i++) {
    const c = body.charAt(i);
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      segs.push(body.slice(start, i));
      start = i + 1;
    }
  }
  segs.push(body.slice(start));
  for (const seg of segs) {
    const idx = seg.indexOf("->");
    if (idx < 0) continue;
    const k = seg.slice(0, idx).trim();
    const v = seg.slice(idx + 2).trim();
    if (k && v) map[k] = v;
  }
  return { ref, map };
}
