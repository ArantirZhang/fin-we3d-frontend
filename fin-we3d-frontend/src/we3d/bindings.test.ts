import { describe, expect, test } from "bun:test";

import { parseStateRule, scrubRefs, toAxonLiteral } from "./bindings";

describe("parseStateRule", () => {
  test("parses a two-state rule, keeping commas inside Vec4", () => {
    const r = parseStateRule(
      "state(@site.eq.alarm, true->Vec4(1,0,0,1), false->Vec4(0.1,0.5,1,1))",
    );
    expect(r).toEqual({
      ref: "@site.eq.alarm",
      map: { true: "Vec4(1,0,0,1)", false: "Vec4(0.1,0.5,1,1)" },
    });
  });

  test("parses a _default fallback entry", () => {
    const r = parseStateRule("state(@p, 1->Vec4(0,1,0,1), _default->Vec4(0,0,0,1))");
    expect(r?.map._default).toBe("Vec4(0,0,0,1)");
  });

  test("returns null for a non-state rule", () => {
    expect(parseStateRule("colorOf(@p)")).toBeNull();
  });

  test("skips segments without an arrow", () => {
    const r = parseStateRule("state(@p, junk, on->Vec4(1,1,1,1))");
    expect(r?.map).toEqual({ on: "Vec4(1,1,1,1)" });
  });
});

describe("scrubRefs", () => {
  test("strips whitespace inside @ref strings, recursively", () => {
    const node = { a: "@ref 1", nested: [{ b: "@x\n  y" }], plain: "keep me" };
    scrubRefs(node);
    expect(node.a).toBe("@ref1");
    expect(node.nested[0].b).toBe("@xy");
    expect(node.plain).toBe("keep me");
  });

  test("scrubs refs embedded in rule strings only", () => {
    const node = { rule: "state(@site .eq .alarm, true->Vec4(1,0,0,1))" };
    scrubRefs(node);
    expect(node.rule).toBe("state(@site.eq.alarm, true->Vec4(1,0,0,1))");
  });

  test("tolerates null / non-object input", () => {
    expect(() => scrubRefs(null)).not.toThrow();
    expect(() => scrubRefs("x")).not.toThrow();
  });
});

describe("toAxonLiteral", () => {
  test("booleans, null, numbers, strings", () => {
    expect(toAxonLiteral(true)).toBe("true");
    expect(toAxonLiteral(false)).toBe("false");
    expect(toAxonLiteral(null)).toBe("null");
    expect(toAxonLiteral(undefined)).toBe("null");
    expect(toAxonLiteral(42.5)).toBe("42.5");
    expect(toAxonLiteral('he said "hi"')).toBe(JSON.stringify('he said "hi"'));
  });
});
