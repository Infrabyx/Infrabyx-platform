// PR-FBX-943: the rows of a posted form.
import { describe, expect, it } from "vitest";
import { formWords, FORM_DRAFT_WORDS } from "../i18n/form-words.js";
import { messages } from "../i18n/messages.js";
import { readFieldRows, rowFieldId, rowFieldName } from "./rows-core.js";

const at = (slot: number, field: string, value: unknown) =>
  [rowFieldName("bands", slot, field), value] as const;
const o = { fields: ["upTo", "share"], max: 2 };

describe("readFieldRows (PR-FBX-943)", () => {
  it("gives the rows in the order of the page and leaves the empty ones out", () => {
    const posted = [
      at(4, "upTo", "1"),
      at(4, "share", "2"),
      at(1, "upTo", " "),
      at(0, "share", "3"),
    ];
    expect(readFieldRows(posted, "bands", o)).toEqual({
      tooMany: false,
      rows: [
        { slot: 4, values: { upTo: "1", share: "2" } },
        { slot: 0, values: { share: "3" } },
      ],
    });
  });

  it("takes no field it was not told of, no file, and no more rows than the most", () => {
    const posted = [
      at(0, "__proto__", "x"),
      at(0, "role", "admin"),
      at(0, "upTo", new Blob()),
      ["bands[x].upTo", "1"] as const,
      ["bandsmen[0].upTo", "1"] as const,
    ];
    expect(readFieldRows(posted, "bands", o)).toEqual({ rows: [], tooMany: false });
    const many = [0, 1, 2].map((n) => at(n, "upTo", String(n + 1)));
    const r = readFieldRows(many, "bands", o);
    expect(r.tooMany).toBe(true);
    expect(r.rows.map((x) => x.slot)).toEqual([0, 1]);
  });

  it("names ids and words", () => {
    expect(rowFieldId("bands", 3, "share")).toBe("bands-3-share");
    const hi = formWords(messages("hi-IN"));
    for (const k of FORM_DRAFT_WORDS) {
      const key = k as Parameters<typeof hi>[0];
      if (key === "ui.rows.title") continue;
      expect(hi(key)).not.toBe(formWords(messages("en-IN"))(key));
    }
  });
});
