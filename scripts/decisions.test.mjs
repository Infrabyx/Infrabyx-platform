// Decision fragments (owner, 2 Dec 2026; R1-D-387 (3), R1-D-390): a fragment renders to exactly its
// row, assembling never loses or reorders a decision, and a change that edits, moves or removes a
// recorded row, or adds one without a fragment, is refused.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  assembleText,
  checkAgainstBase,
  checkTree,
  ordered,
  parseFragment,
  parseTable,
  renderRow,
} from "./decisions.mjs";

const table = [
  "# DECISIONS",
  "",
  "Intro.",
  "",
  "| Date       | ID     | Decision | Reason | Spec section affected |",
  "| ---------- | ------ | -------- | ------ | --------------------- |",
  "| 2026-12-01 | R1-D-9 | Nine.    | owner  | IPB-02                |",
  "| 2026-12-02 | R1-D-10 | Ten, with a `a \\| b` pipe. | owner | IPB-09 |",
  "",
].join("\n");

const fragment = (id, date, text = `Decision ${id}.`) => ({
  path: `docs/decisions/pending/${id}.md`,
  text: [
    `# ${id}`,
    "",
    `- **Date:** ${date}`,
    "- **Reason:** owner, 2 Dec 2026",
    "- **Spec section affected:** IPB-14 §14.4",
    "",
    text,
    "",
  ].join("\n"),
});
const parsed = (id, date, text) => {
  const f = fragment(id, date, text);
  return parseFragment(f.text, f.path);
};

describe("decision fragments", () => {
  it("parse a fragment and render its row, joining the text's lines and escaping pipes", () => {
    const f = parsed("R1-D-11", "2026-12-02", "`[OWNER]` **Title.** First line\ncontinues | here.");
    expect(f).toMatchObject({ id: "R1-D-11", date: "2026-12-02", reason: "owner, 2 Dec 2026" });
    expect(renderRow(f)).toBe(
      "| 2026-12-02 | R1-D-11 | `[OWNER]` **Title.** First line continues \\| here. | owner, 2 Dec 2026 | IPB-14 §14.4 |",
    );
  });

  it("refuse a fragment whose name, id, date or fields are wrong", () => {
    const f = fragment("R1-D-11", "2026-12-02");
    expect(() => parseFragment(f.text, "docs/decisions/pending/R1-D-12.md")).toThrow(
      /named R1-D-11/,
    );
    expect(() => parsed("R1-D-11", "2 Dec 2026")).toThrow(/YYYY-MM-DD/);
    expect(() => parsed("r1-d-11", "2026-12-02")).toThrow(/not a decision id/);
    expect(() =>
      parseFragment(f.text.replace("- **Reason:** owner, 2 Dec 2026\n", ""), f.path),
    ).toThrow(/Reason/);
    expect(() => parsed("R1-D-11", "2026-12-02", "| a | b |")).toThrow(/prose/);
    expect(() => parsed("R1-D-11", "2026-12-02", "")).toThrow(/empty/);
  });

  it("order fragments by date, then by id with numbers compared as numbers", () => {
    const list = [
      parsed("R1-D-100", "2026-12-02"),
      parsed("R1-D-99", "2026-12-02"),
      parsed("R1-D-200", "2026-12-01"),
    ];
    expect(ordered(list).map((f) => f.id)).toEqual(["R1-D-200", "R1-D-99", "R1-D-100"]);
  });

  it("assemble appends the rows after every recorded row, which stay as they were", () => {
    const fs = [parsed("R1-D-12", "2026-12-02"), parsed("R1-D-11", "2026-12-02")];
    const out = assembleText(table, fs);
    expect(out.startsWith(table.trimEnd())).toBe(true);
    expect(parseTable(out).map((r) => r.cells[1])).toEqual([
      "R1-D-9",
      "R1-D-10",
      "R1-D-11",
      "R1-D-12",
    ]);
    expect(checkTree(table, fs)).toEqual([]);
  });

  it("refuse an id recorded twice, already in the table, or pending twice", () => {
    expect(checkTree(table, [parsed("R1-D-10", "2026-12-02")]).join()).toMatch(/already in/);
    expect(
      checkTree(table, [parsed("R1-D-11", "2026-12-02"), parsed("R1-D-11", "2026-12-03")]).join(),
    ).toMatch(/pending twice/);
    const twice = `${table}| 2026-12-03 | R1-D-9 | Again. | owner | IPB-02 |\n`;
    expect(checkTree(twice, []).join()).toMatch(/recorded twice/);
  });

  describe("against the base", () => {
    const pending = [parsed("R1-D-11", "2026-12-02")];
    const base = { table, fragments: pending };

    it("accept a new fragment, and the assembly of the base's fragments", () => {
      expect(checkAgainstBase({ table, fragments: [] }, { table, fragments: pending })).toEqual([]);
      expect(
        checkAgainstBase(base, { table: assembleText(table, pending), fragments: [] }),
      ).toEqual([]);
    });

    it("refuse a row removed, edited or moved", () => {
      const removed = table.replace(/^\| 2026-12-01 \| R1-D-9 .*\n/m, "");
      expect(checkAgainstBase(base, { table: removed, fragments: pending }).join()).toMatch(
        /removed/,
      );
      const edited = table.replace("Nine.", "Nine, changed.");
      expect(checkAgainstBase(base, { table: edited, fragments: pending }).join()).toMatch(
        /edited/,
      );
      const lines = table.split("\n");
      [lines[6], lines[7]] = [lines[7], lines[6]];
      expect(
        checkAgainstBase(base, { table: lines.join("\n"), fragments: pending }).join(),
      ).toMatch(/moved/);
    });

    it("refuse a row added directly, a fragment dropped, and a row that differs from its fragment", () => {
      const direct = `${table}| 2026-12-02 | R1-D-12 | Direct. | owner | IPB-02 |\n`;
      expect(checkAgainstBase(base, { table: direct, fragments: pending }).join()).toMatch(
        /added to the table directly/,
      );
      expect(checkAgainstBase(base, { table, fragments: [] }).join()).toMatch(/never lost/);
      const changed = assembleText(table, pending).replace("Decision R1-D-11.", "Other.");
      expect(checkAgainstBase(base, { table: changed, fragments: [] }).join()).toMatch(/differs/);
    });
  });

  it("this repository's table and pending fragments are consistent", async () => {
    const { readFragments, PENDING, TABLE } = await import("./decisions.mjs");
    const { existsSync, readdirSync } = await import("node:fs");
    const root = new URL("..", import.meta.url);
    const read = (p) => readFileSync(new URL(p, root), "utf8");
    const list = () =>
      existsSync(new URL(PENDING, root)) ? readdirSync(new URL(PENDING, root)) : [];
    expect(checkTree(read(TABLE), readFragments(list, read))).toEqual([]);
  });
});
