// Guards the pointer pass-through rule in the spatial substrate.
//
// This is a stylesheet test, which is unusual, and it exists because this
// exact bug already shipped once: `.mod-spatial > * { pointer-events: auto }`
// re-enabled `.mod-body` — a transparent, full-bleed element sitting on top
// of the We3D iframe — and silently ate every orbit, pan and zoom drag. The
// scene still rendered, so it presented as a dead 3D view rather than as a
// CSS mistake, and nothing in the component tree looked wrong.
//
// A DOM test cannot catch it: happy-dom does not apply imported stylesheets,
// so `getComputedStyle(...).pointerEvents` returns the initial value no
// matter what the CSS says. Asserting on the stylesheet text is therefore
// the only automated guard available, and a blunt one is worth more here
// than none.
import { describe, expect, test } from "bun:test";

const css = await Bun.file(new URL("./system.css", import.meta.url)).text();

// Strip comments so prose about a rule can never satisfy a check for it.
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");

//! The declaration block for a selector, or undefined.
function blockFor(selectorList: string): string | undefined {
  const escaped = selectorList.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = rules.match(new RegExp(`(^|[},])\\s*${escaped}\\s*\\{([^}]*)\\}`, "m"));
  return match?.[2];
}

describe("spatial substrate pointer pass-through", () => {
  test("the module itself does not take the pointer", () => {
    expect(blockFor(".mod-spatial")).toContain("pointer-events: none");
  });

  test("the full-bleed layout scaffolding does not take the pointer", () => {
    // `.mod-body` is the one that actually broke it — it is inset over the
    // whole viewport. `.mod-head` and the grid wrapper are the same hazard.
    const block = rules.match(
      /\.mod-spatial \.mod-head,\s*\.mod-spatial \.mod-body,\s*\.mod-spatial \.mod-body > \*\s*\{([^}]*)\}/,
    );
    expect(block, "the scaffolding rule is missing entirely").not.toBeNull();
    expect(block![1]).toContain("pointer-events: none");
  });

  test("no rule hands the pointer back to every direct child", () => {
    // The exact regression: a blanket `> *` re-enables `.mod-body`.
    expect(rules).not.toMatch(/\.mod-spatial\s*>\s*\*\s*\{[^}]*pointer-events:\s*auto/);
  });

  test("visible chrome still takes the pointer back", () => {
    // Pass-through is only correct if the operator can still reach controls.
    // Panels are the anchor: their descendants inherit `auto` from them.
    const block = rules.match(/\.mod-spatial \.panel,[\s\S]*?\{([^}]*)\}/);
    expect(block, "nothing re-enables pointer events for chrome").not.toBeNull();
    expect(block![1]).toContain("pointer-events: auto");
    for (const selector of [".mod-spatial .panel", ".mod-spatial button", ".mod-spatial a"]) {
      expect(rules, `${selector} must be able to take the pointer`).toContain(selector);
    }
  });

  test("a hidden scene never captures the pointer", () => {
    // A data module is opaque over the scene; the iframe underneath must not
    // be hit-testable, or a click meant for the module reaches the engine.
    expect(blockFor(".scene-layer:not(.is-shown) .scene-frame")).toContain(
      "pointer-events: none",
    );
  });
});
