// PR-LD-07 (R1-D-614): the fields a tenant adds, their definitions, their changes and their values.
import { describe, expect, it } from "vitest";
import {
  checkCustomFieldValues,
  customFieldChangeErrors,
  customFieldErrors,
  customFieldLabel,
  customFieldLooksPersonal,
  customFieldsNeedChecker,
  readCustomFields,
  type CustomFieldDef,
} from "./custom-fields.js";

const text = (key: string, more: Partial<CustomFieldDef> = {}): CustomFieldDef => ({
  key,
  label: "Branch code",
  type: "text",
  pii_class: "none",
  ...more,
});
const options = [
  { value: "a", label: "A", labels: { "hi-IN": "अ" } },
  { value: "b", label: "B" },
];
// Synthetic, with a valid check digit.
const AADHAAR_LIKE = "2341 2341 2346";

describe("definitions of a tenant's own fields (IPB-07-40)", () => {
  it("accepts each type with its own rules", () => {
    expect(
      customFieldErrors([
        text("code", { max_length: 10, required: true, hint: "Three letters" }),
        text("notes", { type: "long_text", labels: { "hi-IN": "टिप्पणी" } }),
        text("floors", { type: "integer", min: 0, max: 200 }),
        text("area", { type: "decimal", min: -1.5 }),
        text("visit", { type: "date", min: "2026-01-01", max: "2026-12-31" }),
        text("kind", { type: "choice", options }),
        text("kinds", { type: "choices", options, pii_class: "personal" }),
        text("agreed", { type: "yes_no", retired: true, help_key: "x.agreed" }),
      ]),
    ).toEqual([]);
    expect(customFieldErrors([])).toEqual([]);
  });

  it.each<[string, unknown, RegExp]>([
    ["no list", {}, /list/],
    ["too many", Array.from({ length: 51 }, (_, i) => text(`f${i}`)), /at most 50/],
    ["a null", [null], /^field 1: is an object/],
    ["a bad key", [text("Branch")], /key/],
    ["a key of the object prototype", [text("__proto__")], /key/],
    ["two alike", [text("a"), text("a")], /^a: is there twice/],
    ["an unknown property", [{ ...text("a"), pattern: "(a+)+$" }], /unknown property "pattern"/],
    ["no class", [{ key: "a", label: "A", type: "text" }], /pii_class/],
    ["an unknown type", [{ ...text("a"), type: "file" }], /type is one of/],
    ["an empty label", [text("a", { label: " " })], /label/],
    ["a NUL in a label", [text("a", { label: "a\0b" })], /label/],
    ["a length on a date", [text("a", { type: "date", max_length: 3 })], /text only/],
    ["too long", [text("a", { max_length: 201 })], /1 to 200/],
    ["a bound on text", [text("a", { min: 1 })], /does not fit/],
    ["a day that does not exist", [text("a", { type: "date", min: "2026-02-30" })], /does not fit/],
    ["bounds crossed", [text("a", { type: "integer", min: 3, max: 2 })], /above max/],
    ["no options", [text("a", { type: "choice" })], /options/],
    ["options on text", [text("a", { options })], /choice and choices only/],
    [
      "an option twice",
      [text("a", { type: "choice", options: [options[0]!, options[0]!] })],
      /twice/,
    ],
    ["an Aadhaar field by key", [text("aadhaar_no")], /Aadhaar/],
    ["an Aadhaar field by label", [text("a", { label: "Aadhaar Number" })], /Aadhaar/],
  ])("refuses %s", (_, value, why) => {
    expect(customFieldErrors(value)[0]).toMatch(why);
  });

  it("a field in use is retired, never removed, retyped or given a lower class", () => {
    const before = [text("a", { pii_class: "personal" })];
    const change = (after: CustomFieldDef[] | null) => customFieldChangeErrors(before, after);
    expect(change([text("a", { pii_class: "sensitive", label: "New words" }), text("b")])).toEqual(
      [],
    );
    expect(change([text("a", { pii_class: "personal", retired: true })])).toEqual([]);
    expect(change([])[0]).toMatch(/retired, not removed/);
    expect(change(null)[0]).toMatch(/retired, not removed/);
    expect(change([text("a", { pii_class: "personal", type: "date" })])[0]).toMatch(
      /keeps its type/,
    );
    expect(change([text("a")])[0]).toMatch(/keeps its class personal/);
    expect(customFieldChangeErrors(null, before)).toEqual([]);
  });
});

describe("values of a tenant's own fields", () => {
  const defs: CustomFieldDef[] = [
    text("code", { required: true, max_length: 5 }),
    text("notes", { type: "long_text", pii_class: "sensitive" }),
    text("floors", { type: "integer", min: 1, max: 9 }),
    text("area", { type: "decimal" }),
    text("visit", { type: "date", min: "2026-01-01" }),
    text("kind", { type: "choice", options }),
    text("kinds", { type: "choices", options, pii_class: "personal" }),
    text("agreed", { type: "yes_no" }),
    text("old", { retired: true, required: true }),
  ];
  const problems = (input: Record<string, unknown>, current?: Record<string, never>) =>
    checkCustomFieldValues(defs, input, current).faults.map((f) => `${f.key}:${f.problem}`);

  it("returns what to store, in the order of the fields, and which of it is personal", () => {
    const r = checkCustomFieldValues(defs, {
      kinds: ["b", "a"],
      notes: "x",
      code: "AB1",
      floors: 3,
      area: 12.5,
      visit: "2026-02-28",
      kind: "a",
      agreed: false,
    });
    expect(r.faults).toEqual([]);
    expect(Object.keys(r.values)).toEqual([
      ...["code", "notes", "floors", "area", "visit", "kind", "kinds", "agreed"],
    ]);
    expect(r.values["agreed"]).toBe(false);
    expect(r.personal).toEqual(["kinds"]);
    expect(r.sensitive).toEqual(["notes"]);
  });

  it("names each fault with its bound", () => {
    expect(problems({})).toEqual(["code:required"]);
    expect(problems({ code: "" })).toEqual(["code:required"]);
    expect(
      problems({
        code: "ABCDEF",
        notes: `call ${AADHAAR_LIKE}`,
        floors: 10,
        area: "12",
        visit: "2025-12-31",
        kind: "z",
        kinds: ["a", "a"],
        agreed: "yes",
        other: 1,
        old: "x",
      }),
    ).toEqual([
      ...["other:unknown_field", "code:too_long", "notes:aadhaar", "floors:above_max"],
      ...["area:wrong_type", "visit:below_min", "kind:not_an_option", "kinds:not_an_option"],
      ...["agreed:wrong_type", "old:unknown_field"],
    ]);
    expect(checkCustomFieldValues(defs, { code: "A", floors: 10 }).faults).toEqual([
      { key: "floors", problem: "above_max", limit: 9 },
    ]);
    for (const code of ["a\nb", "a\0b", 5, {}])
      expect(problems({ code })).toEqual(["code:wrong_type"]);
    for (const floors of [1.5, Number.NaN, "3"])
      expect(problems({ code: "A", floors })).toEqual(["floors:wrong_type"]);
    expect(problems({ code: "A", constructor: 1 })).toEqual(["constructor:unknown_field"]);
  });

  it("keeps what a record holds from before a rule changed, and clears what is cleared", () => {
    const current = { code: "TOOLONG", kind: "gone", old: "kept", floors: 2 };
    const same = checkCustomFieldValues(defs, { code: "TOOLONG", kind: "gone" }, current);
    expect(same).toMatchObject({ faults: [], values: current });
    expect(checkCustomFieldValues(defs, { floors: null }, current).values).not.toHaveProperty(
      "floors",
    );
    expect(checkCustomFieldValues(defs, { code: "LONGER" }, current).faults).toHaveLength(1);
    // A required field added after the record was made is asked for only when the form shows it.
    expect(checkCustomFieldValues(defs, { floors: 3 }, { floors: 2 }).faults).toEqual([]);
    expect(checkCustomFieldValues(defs, { code: null }, { floors: 2 }).faults).toHaveLength(1);
  });

  it("reads a posted form by type", () => {
    const form = new URLSearchParams([
      ["cf.code", " AB "],
      ["cf.notes", "one\r\ntwo"],
      ["cf.floors", "1,20,000"],
      ["cf.area", "12.5x"],
      ["cf.visit", ""],
      ["cf.agreed", "no"],
      ["cf.kinds.shown", "1"],
      ["cf.old", "ignored"],
    ]);
    expect(readCustomFields(defs, form)).toEqual({
      code: "AB",
      notes: "one\ntwo",
      floors: 120000,
      area: "12.5x",
      visit: "",
      agreed: false,
      kinds: [],
    });
  });

  it("says a label in the reader's language, else its own", () => {
    expect([
      customFieldLabel(options[0]!, "hi-IN"),
      customFieldLabel(options[1]!, "hi-IN"),
    ]).toEqual(["अ", "B"]);
  });
});

describe("what a field's words say about it (owner, #353)", () => {
  it.each<[string, Partial<CustomFieldDef>, string]>([
    ["pan", {}, "PAN"],
    ["pan_no", {}, "PAN"],
    ["pancard", {}, "PAN"],
    ["x", { label: "PAN of the seller" }, "PAN"],
    ["x", { hint: "For example ABCDE1234F" }, "PAN"],
    ["x", { labels: { "hi-IN": "पैन संख्या" } }, "PAN"],
    ["bank_ac", { label: "Bank a/c" }, "account"],
    ["x", { label: "accountNo" }, "account"],
    ["ifsc", {}, "account"],
    ["debit_card", {}, "card"],
    ["x", { hint: "1234 5678 9012 3456" }, "card"],
    ["mobileno", {}, "phone"],
    ["x", { label: "Tele\u200bphone" }, "phone"],
    ["x", { hint: "+91 98765 43210" }, "phone"],
    ["x", { label: "ＥＭＡＩＬ" }, "e-mail"],
    ["x", { label: "E-mail" }, "e-mail"],
    ["x", { hint: "name@example.org" }, "e-mail"],
    ["dob", {}, "birth date"],
    ["x", { label: "dateOfBirth" }, "birth date"],
    ["x", { label: "जन्म तिथि" }, "birth date"],
    ["blood_group", {}, "health"],
    ["disability", {}, "health"],
    ["caste", {}, "caste"],
    ["x", { label: "जाति" }, "caste"],
    ["religion", {}, "religion"],
  ])("%s %j is personal data: %s", (key, more, what) => {
    const f = text(key, more);
    expect(customFieldLooksPersonal(f)).toBe(what);
    expect(customFieldErrors([f])[0]).toMatch(/looks like personal data .* choose the class/);
    expect(customFieldErrors([{ ...f, pii_class: "personal" }])).toEqual([]);
  });

  it.each([
    ["branch_code", "Branch code"],
    ["company", "Company size"],
    ["japan_office", "Japan office"],
    ["discard_date", "Discard date"],
    ["broadcaster", "Broadcaster"],
    ["postal_code", "PIN code"],
    ["span", "Span in metres"],
    ["total", "Total 1234567"],
  ])("%s is not", (key, label) => {
    expect(customFieldErrors([text(key, { label })])).toEqual([]);
  });

  it.each([
    ["password", "x"],
    ["login", "Net banking passcode"],
    ["otp", "x"],
    ["x", "One-time code"],
    ["x", "onetimepassword"],
    ["upi_pin", "x"],
    ["x", "पासवर्ड"],
    ["x", "आधार संख्या"],
  ])("%s / %s is refused whatever its class", (key, label) => {
    for (const pii_class of ["none", "personal", "sensitive"] as const)
      expect(customFieldErrors([text(key, { label, pii_class })])[0]).toMatch(/kept/);
  });

  it("a change needs a checker when it touches a field with personal data", () => {
    const [a, b] = [text("a"), text("b", { pii_class: "personal" })];
    for (const [x, y, needs] of [
      [null, [a], false],
      [[a], null, false],
      [[a], [{ ...a, label: "Other" }], false],
      [null, [b], true],
      [[a, b], [b, a], false],
      [[a, b], [a], true],
      [[b], [{ ...b, required: true }], true],
      [[a], [{ ...a, pii_class: "personal" }], true],
      [[], [{ key: "a" }], true],
      [[], {}, true],
      [[], "x", true],
      [undefined, [], false],
    ] as const)
      expect(customFieldsNeedChecker(x, y), JSON.stringify([x, y])).toBe(needs);
  });
});
