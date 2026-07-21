import { describe, expect, test } from "bun:test";

import type { DcConfig } from "./config";
import { buildModel, refsOf } from "./model";

const cfg = (equips: DcConfig["equips"]): DcConfig => ({ version: 1, equips, halls: [] });

const rack = (equipId: string, entity: string) => ({
  equipId,
  kind: "rack" as const,
  entity,
  points: [{ name: "inletTemp" as const, ref: `@mock:${equipId}:inletTemp` }],
});

describe("buildModel", () => {
  test("builds one equip per config entry, clean", () => {
    const { equips, diagnostics } = buildModel(cfg([rack("rack-01", "Servers")]));
    expect(equips).toHaveLength(1);
    expect(equips[0].entity).toBe("Servers");
    expect(diagnostics).toEqual([]);
  });

  test("drops a duplicate equipId, keeping the first", () => {
    const { equips, diagnostics } = buildModel(
      cfg([rack("rack-01", "Servers"), rack("rack-01", "Servers#16F1")]),
    );
    expect(equips).toHaveLength(1);
    expect(equips[0].entity).toBe("Servers");
    expect(diagnostics[0].code).toBe("duplicate-equip-id");
  });

  test("drops an entry with an unknown kind but keeps the rest", () => {
    const { equips, diagnostics } = buildModel(
      cfg([
        { ...rack("rack-01", "Servers"), kind: "toaster" as never },
        rack("rack-02", "Servers#16F1"),
      ]),
    );
    expect(equips.map((e) => e.equipId)).toEqual(["rack-02"]);
    expect(diagnostics[0].code).toBe("unknown-kind");
  });

  test("drops an entry with no entity name", () => {
    const { equips, diagnostics } = buildModel(cfg([rack("rack-01", "")]));
    expect(equips).toEqual([]);
    expect(diagnostics[0].code).toBe("empty-entity");
  });

  test("keeps an equip missing a required role but flags it", () => {
    const { equips, diagnostics } = buildModel(
      cfg([{ equipId: "rack-01", kind: "rack", entity: "Servers", points: [] }]),
    );
    expect(equips).toHaveLength(1);
    expect(diagnostics[0].code).toBe("missing-required-role");
    expect(diagnostics[0].equipId).toBe("rack-01");
  });

  test("drops a point whose role is not in the contract", () => {
    const { equips, diagnostics } = buildModel(
      cfg([
        {
          ...rack("rack-01", "Servers"),
          points: [
            { name: "inletTemp", ref: "@a" },
            // Must be a role the contract genuinely does not declare. This
            // was "humidity" until the plant expansion made humidity real,
            // at which point the test silently stopped testing anything.
            { name: "co2Level" as never, ref: "@b" },
          ],
        },
      ]),
    );
    expect(equips[0].points.map((p) => p.role)).toEqual(["inletTemp"]);
    expect(diagnostics[0].code).toBe("unknown-role");
  });

  test("per-equip thresholds override the contract defaults", () => {
    const { equips } = buildModel(
      cfg([{ ...rack("rack-01", "Servers"), thresholds: { inletTemp: { alarmHi: 40 } } }]),
    );
    expect(equips[0].thresholds.inletTemp).toEqual({ alarmHi: 40 });
  });

  test("falls back to the contract thresholds when unset", () => {
    const { equips } = buildModel(cfg([rack("rack-01", "Servers")]));
    expect(equips[0].thresholds.inletTemp?.alarmHi).toBe(32);
  });

  // --- Finding 1: `in`-based guards walk the prototype chain -----------------

  test("rejects a prototype-chain name as kind, with a diagnostic and no throw", () => {
    const config = cfg([{ ...rack("rack-01", "Servers"), kind: "constructor" as never }]);
    expect(() => buildModel(config)).not.toThrow();
    const { equips, diagnostics } = buildModel(config);
    expect(equips).toEqual([]);
    expect(diagnostics[0].code).toBe("unknown-kind");
  });

  test("rejects prototype-chain names as point role, with a diagnostic and no throw", () => {
    const config = cfg([
      {
        ...rack("rack-01", "Servers"),
        points: [
          { name: "constructor" as never, ref: "@a" },
          { name: "toString" as never, ref: "@b" },
        ],
      },
    ]);
    expect(() => buildModel(config)).not.toThrow();
    const { equips, diagnostics } = buildModel(config);
    // Neither prototype-chain name is accepted as a real PointRole.
    expect(equips[0].points).toEqual([]);
    expect(diagnostics.filter((d) => d.code === "unknown-role")).toHaveLength(2);
  });

  // --- Finding 2: malformed array elements ------------------------------------

  test("skips a null element in equips, with a diagnostic and no throw", () => {
    const config = { version: 1, equips: [null], halls: [] } as unknown as DcConfig;
    expect(() => buildModel(config)).not.toThrow();
    const { equips, diagnostics } = buildModel(config);
    expect(equips).toEqual([]);
    expect(diagnostics[0].code).toBe("malformed-entry");
    expect(diagnostics[0].index).toBe(0);
  });

  test("skips a null point inside an entry's points, with a diagnostic and no throw", () => {
    const config = cfg([{ ...rack("rack-01", "Servers"), points: [null as never] }]);
    expect(() => buildModel(config)).not.toThrow();
    const { equips, diagnostics } = buildModel(config);
    expect(equips[0].points).toEqual([]);
    expect(diagnostics.some((d) => d.code === "malformed-entry")).toBe(true);
  });

  // --- Finding 3: top-level shape gaps -----------------------------------------

  test("a null config returns an empty model with a diagnostic, no throw", () => {
    const config = null as unknown as DcConfig;
    expect(() => buildModel(config)).not.toThrow();
    const { equips, diagnostics } = buildModel(config);
    expect(equips).toEqual([]);
    expect(diagnostics[0].code).toBe("malformed-config");
  });

  test("a missing equips array returns an empty model with a diagnostic, no throw", () => {
    const config = { version: 1, halls: [] } as unknown as DcConfig;
    expect(() => buildModel(config)).not.toThrow();
    const { equips, diagnostics } = buildModel(config);
    expect(equips).toEqual([]);
    expect(diagnostics[0].code).toBe("malformed-config");
  });

  test("a non-array equips returns an empty model with a diagnostic, no throw", () => {
    const config = { version: 1, equips: "nope", halls: [] } as unknown as DcConfig;
    expect(() => buildModel(config)).not.toThrow();
    const { equips, diagnostics } = buildModel(config);
    expect(equips).toEqual([]);
    expect(diagnostics[0].code).toBe("malformed-config");
  });

  test("a non-array points on an otherwise valid entry is diagnosed and treated as no points", () => {
    const config = cfg([{ ...rack("rack-01", "Servers"), points: "nope" as never }]);
    expect(() => buildModel(config)).not.toThrow();
    const { equips, diagnostics } = buildModel(config);
    expect(equips).toHaveLength(1);
    expect(equips[0].points).toEqual([]);
    expect(diagnostics.some((d) => d.code === "malformed-points")).toBe(true);
  });

  // --- Finding 6: empty equipId, and index on diagnostics ----------------------

  test("an empty equipId is diagnosed and the entry skipped", () => {
    const { equips, diagnostics } = buildModel(cfg([rack("", "Servers")]));
    expect(equips).toEqual([]);
    expect(diagnostics[0].code).toBe("empty-equip-id");
    expect(diagnostics[0].index).toBe(0);
  });

  test("a missing equipId is diagnosed and the entry skipped", () => {
    const config = cfg([{ kind: "rack", entity: "Servers", points: [] } as never]);
    const { equips, diagnostics } = buildModel(config);
    expect(equips).toEqual([]);
    expect(diagnostics[0].code).toBe("empty-equip-id");
  });

  test("diagnostics carry the offending element's index", () => {
    const { diagnostics } = buildModel(
      cfg([
        rack("rack-01", "Servers"),
        { ...rack("rack-02", "Servers#16F1"), kind: "toaster" as never },
      ]),
    );
    expect(diagnostics[0].code).toBe("unknown-kind");
    expect(diagnostics[0].equipId).toBe("rack-02");
    expect(diagnostics[0].index).toBe(1);
  });

  // --- Finding 5: silent disabling of threshold bounds -------------------------

  test("a threshold override that drops bounds is diagnosed by name", () => {
    const { diagnostics } = buildModel(
      cfg([{ ...rack("rack-01", "Servers"), thresholds: { inletTemp: { alarmHi: 40 } } }]),
    );
    const d = diagnostics.find((x) => x.code === "disabled-bounds");
    expect(d).toBeDefined();
    expect(d?.message).toBe("rack-01 inletTemp override disables: alarmLo, warnLo, warnHi");
  });

  test("a threshold override that keeps every default bound is not diagnosed", () => {
    const { diagnostics } = buildModel(
      cfg([
        {
          ...rack("rack-01", "Servers"),
          thresholds: { inletTemp: { alarmLo: 15, warnLo: 18, warnHi: 27, alarmHi: 32 } },
        },
      ]),
    );
    expect(diagnostics.some((d) => d.code === "disabled-bounds")).toBe(false);
  });

  test("a role with no contract-default thresholds is never diagnosed as disabling bounds", () => {
    // `power` has no default Thresholds in ROLE_META, so there's nothing to disable.
    const { diagnostics } = buildModel(
      cfg([
        {
          ...rack("rack-01", "Servers"),
          points: [
            { name: "inletTemp" as const, ref: "@a" },
            { name: "power" as const, ref: "@b" },
          ],
          thresholds: { power: { alarmHi: 500 } },
        },
      ]),
    );
    expect(diagnostics.some((d) => d.code === "disabled-bounds")).toBe(false);
  });

  // --- Finding 7: string fields (entity, ref, unit, hall) are not type-checked -

  test("drops an entry whose entity is an object, not a string, keeping the rest", () => {
    const config = cfg([
      { ...rack("rack-01", "Servers"), entity: { nested: true } as never },
      rack("rack-02", "Servers#16F1"),
    ]);
    const { equips, diagnostics } = buildModel(config);
    expect(equips.map((e) => e.equipId)).toEqual(["rack-02"]);
    expect(typeof equips[0].entity).toBe("string");
    expect(diagnostics[0].code).toBe("empty-entity");
  });

  test("drops an entry whose entity is a number, not a string, keeping the rest", () => {
    const config = cfg([
      { ...rack("rack-01", "Servers"), entity: 42 as never },
      rack("rack-02", "Servers#16F1"),
    ]);
    const { equips, diagnostics } = buildModel(config);
    expect(equips.map((e) => e.equipId)).toEqual(["rack-02"]);
    expect(typeof equips[0].entity).toBe("string");
    expect(diagnostics[0].code).toBe("empty-entity");
  });

  test("drops a point whose ref is a number, not a string, keeping the equip and other points", () => {
    const config = cfg([
      {
        ...rack("rack-01", "Servers"),
        points: [
          { name: "inletTemp", ref: 12345 as never },
          { name: "outletTemp", ref: "@valid" },
        ],
      },
    ]);
    const { equips, diagnostics } = buildModel(config);
    expect(equips).toHaveLength(1);
    expect(equips[0].points.map((p) => p.role)).toEqual(["outletTemp"]);
    expect(typeof equips[0].points[0].ref).toBe("string");
    expect(diagnostics.some((d) => d.code === "invalid-ref")).toBe(true);
  });

  test("falls back to the role default unit when the supplied unit is not a string", () => {
    const config = cfg([
      {
        ...rack("rack-01", "Servers"),
        points: [{ name: "inletTemp", ref: "@a", unit: 999 as never }],
      },
    ]);
    const { equips, diagnostics } = buildModel(config);
    expect(equips[0].points[0].unit).toBe("°C");
    expect(typeof equips[0].points[0].unit).toBe("string");
    expect(diagnostics.some((d) => d.code === "invalid-unit")).toBe(true);
  });

  test("drops a non-string hall but keeps the equip in the model", () => {
    const config = cfg([{ ...rack("rack-01", "Servers"), hall: 42 as never }]);
    const { equips, diagnostics } = buildModel(config);
    expect(equips).toHaveLength(1);
    expect(equips.map((e) => e.equipId)).toEqual(["rack-01"]);
    expect(equips[0].hall).toBeUndefined();
    expect(diagnostics.some((d) => d.code === "invalid-hall")).toBe(true);
  });

  // --- Property-style: the actual contract is "never throws" -------------------

  const malformedInputs: Array<[string, unknown]> = [
    ["null config", null],
    ["undefined config", undefined],
    ["empty object", {}],
    ["null equips", { version: 1, equips: null, halls: [] }],
    ["string equips", { version: 1, equips: "nope", halls: [] }],
    [
      "mixed-garbage equips array",
      { version: 1, equips: [null, undefined, 42, "str", [], true, {}], halls: [] },
    ],
    [
      "prototype-chain kind and role",
      {
        version: 1,
        equips: [
          {
            equipId: "x",
            kind: "constructor",
            entity: "Servers",
            points: [{ name: "toString", ref: "@a" }],
          },
        ],
        halls: [],
      },
    ],
    [
      "empty equipId",
      { version: 1, equips: [{ equipId: "", kind: "rack", entity: "Servers", points: [] }], halls: [] },
    ],
    [
      "null points",
      {
        version: 1,
        equips: [{ equipId: "rack-01", kind: "rack", entity: "Servers", points: null }],
        halls: [],
      },
    ],
    [
      "garbage points array",
      {
        version: 1,
        equips: [
          {
            equipId: "rack-01",
            kind: "rack",
            entity: "Servers",
            points: [null, 1, "x", { name: "constructor", ref: "@x" }],
          },
        ],
        halls: [],
      },
    ],
    [
      "duplicate equipIds",
      {
        version: 1,
        equips: [
          { equipId: "dup", kind: "rack", entity: "A", points: [] },
          { equipId: "dup", kind: "rack", entity: "B", points: [] },
        ],
        halls: [],
      },
    ],
    [
      "hostile halls array",
      {
        version: 1,
        equips: [],
        halls: [
          null,
          {},
          { id: "x" },
          { id: "y", label: "", floor: "3" },
          { id: "z", label: "Z", floor: 3, lookEntity: 42 },
        ],
      },
    ],
    ["null halls", { version: 1, equips: [], halls: null }],
    ["string halls", { version: 1, equips: [], halls: "nope" }],
  ];

  for (const [label, malformed] of malformedInputs) {
    test(`never throws: ${label}`, () => {
      const config = malformed as unknown as DcConfig;
      expect(() => buildModel(config)).not.toThrow();
      const { equips, halls, diagnostics } = buildModel(config);
      expect(Array.isArray(equips)).toBe(true);
      expect(Array.isArray(halls)).toBe(true);
      expect(Array.isArray(diagnostics)).toBe(true);
    });
  }
});

// --- Finding 1 (Task 11 follow-up): hall elements were unvalidated ---------
//
// `createLocalConfigStore.load()` only checked that `halls` IS an array, not
// that its elements are usable — a null or `{}` element reached `HallNav`
// raw and crashed the whole operator view, or wrote `floor = "undefined"`
// into the live 3D scene. Hall elements now get the same element-by-element
// validation as equips.

const cfgWithHalls = (halls: unknown[]): DcConfig =>
  ({ version: 1, equips: [], halls }) as unknown as DcConfig;

describe("buildModel — hall validation", () => {
  test("builds one hall per config entry, clean", () => {
    const { halls, diagnostics } = buildModel(
      cfgWithHalls([{ id: "3F", label: "Data Hall 3F", floor: 3, lookEntity: "3F_LOOK" }]),
    );
    expect(halls).toEqual([{ id: "3F", label: "Data Hall 3F", floor: 3, lookEntity: "3F_LOOK" }]);
    expect(diagnostics).toEqual([]);
  });

  test("a hall with no lookEntity is fine, and clean", () => {
    const { halls, diagnostics } = buildModel(cfgWithHalls([{ id: "3F", label: "3F", floor: 3 }]));
    expect(halls).toEqual([{ id: "3F", label: "3F", floor: 3, lookEntity: undefined }]);
    expect(diagnostics).toEqual([]);
  });

  test("drops a null element, with a diagnostic and no throw", () => {
    const config = cfgWithHalls([null]);
    expect(() => buildModel(config)).not.toThrow();
    const { halls, diagnostics } = buildModel(config);
    expect(halls).toEqual([]);
    expect(diagnostics[0].code).toBe("malformed-entry");
    expect(diagnostics[0].index).toBe(0);
  });

  test("drops non-object elements (string, number), with a diagnostic and no throw", () => {
    // Note: `typeof [] === "object"` — an array element is not rejected by
    // the same isObject() guard equips use, so it falls through to the
    // empty-id check below instead. That mirrors equip validation exactly.
    const config = cfgWithHalls(["nope", 42]);
    expect(() => buildModel(config)).not.toThrow();
    const { halls, diagnostics } = buildModel(config);
    expect(halls).toEqual([]);
    expect(diagnostics.filter((d) => d.code === "malformed-entry")).toHaveLength(2);
  });

  test("an array element (object-typed but not a usable hall) is dropped for a missing id", () => {
    const config = cfgWithHalls([[]]);
    expect(() => buildModel(config)).not.toThrow();
    const { halls, diagnostics } = buildModel(config);
    expect(halls).toEqual([]);
    expect(diagnostics[0].code).toBe("empty-hall-id");
  });

  test("drops an element missing a usable id, with a diagnostic", () => {
    const { halls, diagnostics } = buildModel(cfgWithHalls([{}]));
    expect(halls).toEqual([]);
    expect(diagnostics[0].code).toBe("empty-hall-id");
    expect(diagnostics[0].index).toBe(0);
  });

  test("drops an element with an empty-string id, with a diagnostic", () => {
    const { halls, diagnostics } = buildModel(cfgWithHalls([{ id: "", label: "X", floor: 1 }]));
    expect(halls).toEqual([]);
    expect(diagnostics[0].code).toBe("empty-hall-id");
  });

  test("drops an element with a non-string id, with a diagnostic", () => {
    const { halls, diagnostics } = buildModel(cfgWithHalls([{ id: 7, label: "X", floor: 1 }]));
    expect(halls).toEqual([]);
    expect(diagnostics[0].code).toBe("empty-hall-id");
  });

  test("a missing label falls back to the id, keeping the hall, with a diagnostic", () => {
    const { halls, diagnostics } = buildModel(cfgWithHalls([{ id: "3F", floor: 3 }]));
    expect(halls).toEqual([{ id: "3F", label: "3F", floor: 3, lookEntity: undefined }]);
    expect(diagnostics[0].code).toBe("invalid-hall-label");
    expect(diagnostics[0].hallId).toBe("3F");
  });

  test("an empty-string label falls back to the id, keeping the hall, with a diagnostic", () => {
    const { halls, diagnostics } = buildModel(cfgWithHalls([{ id: "y", label: "", floor: 2 }]));
    expect(halls).toEqual([{ id: "y", label: "y", floor: 2, lookEntity: undefined }]);
    expect(diagnostics[0].code).toBe("invalid-hall-label");
  });

  test("a non-string label falls back to the id, keeping the hall, with a diagnostic", () => {
    const { halls, diagnostics } = buildModel(cfgWithHalls([{ id: "y", label: 5, floor: 2 }]));
    expect(halls).toEqual([{ id: "y", label: "y", floor: 2, lookEntity: undefined }]);
    expect(diagnostics[0].code).toBe("invalid-hall-label");
  });

  test("a missing floor drops the whole hall, with a diagnostic", () => {
    const { halls, diagnostics } = buildModel(cfgWithHalls([{ id: "x", label: "X" }]));
    expect(halls).toEqual([]);
    expect(diagnostics[0].code).toBe("invalid-hall-floor");
    expect(diagnostics[0].hallId).toBe("x");
  });

  test("a string floor (e.g. \"3\") drops the whole hall — floor is never coerced", () => {
    const { halls, diagnostics } = buildModel(cfgWithHalls([{ id: "y", label: "Y", floor: "3" }]));
    expect(halls).toEqual([]);
    expect(diagnostics[0].code).toBe("invalid-hall-floor");
  });

  test("NaN and Infinity floors drop the hall — only a finite number is safe to write", () => {
    const { halls, diagnostics } = buildModel(
      cfgWithHalls([
        { id: "a", label: "A", floor: Number.NaN },
        { id: "b", label: "B", floor: Number.POSITIVE_INFINITY },
      ]),
    );
    expect(halls).toEqual([]);
    expect(diagnostics.filter((d) => d.code === "invalid-hall-floor")).toHaveLength(2);
  });

  test("a non-string lookEntity is dropped, keeping the hall, with a diagnostic", () => {
    const { halls, diagnostics } = buildModel(
      cfgWithHalls([{ id: "z", label: "Z", floor: 3, lookEntity: 42 }]),
    );
    expect(halls).toEqual([{ id: "z", label: "Z", floor: 3, lookEntity: undefined }]);
    expect(diagnostics[0].code).toBe("invalid-look-entity");
    expect(diagnostics[0].hallId).toBe("z");
  });

  test("an empty-string lookEntity is dropped, keeping the hall, with a diagnostic", () => {
    const { halls, diagnostics } = buildModel(
      cfgWithHalls([{ id: "z", label: "Z", floor: 3, lookEntity: "" }]),
    );
    expect(halls).toEqual([{ id: "z", label: "Z", floor: 3, lookEntity: undefined }]);
    expect(diagnostics[0].code).toBe("invalid-look-entity");
  });

  test("drops a duplicate hall id, keeping the first", () => {
    const { halls, diagnostics } = buildModel(
      cfgWithHalls([
        { id: "3F", label: "First", floor: 3 },
        { id: "3F", label: "Second", floor: 3 },
      ]),
    );
    expect(halls).toEqual([{ id: "3F", label: "First", floor: 3, lookEntity: undefined }]);
    expect(diagnostics[0].code).toBe("duplicate-hall-id");
    expect(diagnostics[0].hallId).toBe("3F");
    expect(diagnostics[0].index).toBe(1);
  });

  test("a non-array halls is diagnosed and treated as no halls, without touching equips", () => {
    const config = { version: 1, equips: [], halls: "nope" } as unknown as DcConfig;
    const { equips, halls, diagnostics } = buildModel(config);
    expect(equips).toEqual([]);
    expect(halls).toEqual([]);
    expect(diagnostics.some((d) => d.code === "malformed-config")).toBe(true);
  });

  test("a missing halls array is diagnosed and treated as no halls", () => {
    const config = { version: 1, equips: [] } as unknown as DcConfig;
    const { halls, diagnostics } = buildModel(config);
    expect(halls).toEqual([]);
    expect(diagnostics.some((d) => d.code === "malformed-config")).toBe(true);
  });

  // The exact hostile config from the review finding: buildModel must never
  // throw, and only the one fully-recoverable hall ("z") survives — with its
  // bad lookEntity stripped, safe to render (HallNav) and safe to write into
  // the live scene (hallCommands' FloorManager.floor write).
  test("hostile mixed hall config: survives are safe to render and safe to write to the scene", () => {
    const config = cfgWithHalls([
      null,
      {},
      { id: "x" },
      { id: "y", label: "", floor: "3" },
      { id: "z", label: "Z", floor: 3, lookEntity: 42 },
    ]);
    expect(() => buildModel(config)).not.toThrow();
    const { halls, diagnostics } = buildModel(config);

    expect(halls).toEqual([{ id: "z", label: "Z", floor: 3, lookEntity: undefined }]);
    for (const h of halls) {
      expect(typeof h.id).toBe("string");
      expect(h.id.length).toBeGreaterThan(0);
      expect(typeof h.label).toBe("string");
      expect(h.label.length).toBeGreaterThan(0);
      expect(typeof h.floor).toBe("number");
      expect(Number.isFinite(h.floor)).toBe(true);
      expect(h.lookEntity === undefined || typeof h.lookEntity === "string").toBe(true);
    }

    expect(diagnostics.map((d) => d.code)).toEqual([
      "malformed-entry",
      "empty-hall-id",
      "invalid-hall-floor",
      "invalid-hall-floor",
      "invalid-look-entity",
    ]);
  });

  // Raw `[null, {}]`, the exact fixture from the review finding, used to
  // reach HallNav (`h.label` on null throws) and hallCommands (writes
  // `floor: "undefined"`). It must now produce an empty, harmless hall list.
  test("[null, {}] — the review finding's exact fixture — never throws and yields no halls", () => {
    const config = cfgWithHalls([null, {}]);
    expect(() => buildModel(config)).not.toThrow();
    const { halls, diagnostics } = buildModel(config);
    expect(halls).toEqual([]);
    expect(diagnostics.map((d) => d.code)).toEqual(["malformed-entry", "empty-hall-id"]);
  });
});

describe("refsOf", () => {
  test("collects every ref, deduplicated", () => {
    const sharedRef = "@mock:shared:inletTemp";
    const { equips } = buildModel(
      cfg([
        { ...rack("rack-01", "Servers"), points: [{ name: "inletTemp" as const, ref: sharedRef }] },
        {
          ...rack("rack-02", "Servers#16F1"),
          points: [{ name: "inletTemp" as const, ref: sharedRef }],
        },
      ]),
    );
    const refs = refsOf(equips);
    // Two equips genuinely share one ref: without dedup this would contain it twice.
    expect(refs).toEqual([sharedRef]);
  });

  test("preserves first-seen order across distinct refs", () => {
    const { equips } = buildModel(cfg([rack("rack-01", "Servers"), rack("rack-02", "Servers#16F1")]));
    expect(refsOf(equips)).toEqual(["@mock:rack-01:inletTemp", "@mock:rack-02:inletTemp"]);
  });
});
