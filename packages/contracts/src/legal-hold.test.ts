// PR-OH-24 of 23 Dec, second part (R1-D-547): what the clean-up jobs may delete once the product
// has been asked which records it holds.
import { describe, expect, it } from "vitest";
import type { Tx } from "./kernel.js";
import { UnheldRecords, type LegalHoldCandidate, type LegalHoldCheck } from "./legal-hold.js";

const tx = {} as Tx;
const rows = (...ids: string[]): LegalHoldCandidate[] => ids.map((id) => ({ id }));
/** A table of due rows in order, read as the jobs read theirs. */
const table = (all: LegalHoldCandidate[]) => async (exclude: readonly string[], n: number) =>
  all.filter((r) => !exclude.includes(r.id)).slice(0, n);
const holding =
  (...ids: string[]): LegalHoldCheck =>
  async (q) =>
    q.records.map((r) => r.id).filter((id) => ids.includes(id));
const picker = (check: LegalHoldCheck) =>
  new UnheldRecords(check, { tenantId: "tnt_a", resourceType: "feedback.item" });

describe("UnheldRecords", () => {
  it("leaves out what the product holds and fills the batch from the rows behind it", async () => {
    const p = picker(holding("a", "b", "d"));
    expect(await p.pick(tx, 2, table(rows("a", "b", "c", "d", "e", "f")))).toEqual(["c", "e"]);
    expect(p.held).toBe(3);
  });

  it("moves past a batch made only of held records", async () => {
    const p = picker(holding("a", "b", "c", "d"));
    expect(await p.pick(tx, 2, table(rows("a", "b", "c", "d", "e")))).toEqual(["e"]);
  });

  it("does not ask again about a record it knows is held", async () => {
    const asked: string[][] = [];
    const p = picker(async (q) => {
      asked.push(q.records.map((r) => r.id));
      return q.records.map((r) => r.id).filter((id) => id === "a");
    });
    const all = rows("a", "b", "c");
    expect(await p.pick(tx, 2, table(all))).toEqual(["b", "c"]);
    expect(await p.pick(tx, 2, table(rows("a")))).toEqual([]);
    expect(asked).toEqual([["a", "b"], ["c"]]);
  });

  it("keeps a record that belongs with a held one, also in a later batch", async () => {
    const all: LegalHoldCandidate[] = [
      { id: "grant", keepWith: ["p1"] },
      { id: "other", keepWith: ["p2"] },
      { id: "withdrawal", keepWith: ["p1"] },
    ];
    const p = picker(holding("grant"));
    expect(await p.pick(tx, 1, table(all))).toEqual(["other"]);
    expect(await p.pick(tx, 1, table(all.filter((r) => r.id !== "other")))).toEqual([]);
    expect(p.held).toBe(2);
  });

  it("keeps the later records of a person when an earlier one is kept only for its neighbour", async () => {
    const p = picker(holding("a"));
    const all: LegalHoldCandidate[] = [
      { id: "a", keepWith: ["cid"] },
      { id: "b", keepWith: ["cid", "usr"] },
      { id: "c", keepWith: ["usr"] },
      { id: "d", keepWith: ["other"] },
    ];
    expect(await p.pick(tx, 10, table(all))).toEqual(["d"]);
  });

  it("asks in whole batches behind held records, and never about more than 1,000 at a time", async () => {
    const sizes: number[] = [];
    const count =
      (held: (id: string) => boolean): LegalHoldCheck =>
      async (q) => {
        sizes.push(q.records.length);
        return q.records.map((r) => r.id).filter(held);
      };
    const many = rows(...Array.from({ length: 2500 }, (_, i) => `r${i}`));
    // One free record, then 500 held: the last place is not looked for one record at a time.
    const p = picker(count((id) => id !== "r0" && Number(id.slice(1)) <= 500));
    expect(await p.pick(tx, 100, table(many))).toHaveLength(100);
    expect(sizes.length).toBeLessThan(10);
    sizes.length = 0;
    expect(await picker(count(() => false)).pick(tx, 2500, table(many))).toHaveLength(2500);
    expect(sizes).toEqual([1000, 1000, 500]);
  });

  it("keeps the later records only, whatever the batch size", async () => {
    const all: LegalHoldCandidate[] = [
      { id: "grant", keepWith: ["p"] },
      { id: "withdrawal", keepWith: ["p"] },
    ];
    for (const size of [1, 10]) {
      const p = picker(holding("withdrawal"));
      expect(await p.pick(tx, size, table(all))).toEqual(["grant"]);
    }
  });

  it("tells the product the tenant, the kind, the ids and the person, and passes the transaction", async () => {
    const seen: unknown[] = [];
    const p = picker(async (q, t) => {
      seen.push(q, t === tx);
      return [];
    });
    await p.pick(
      tx,
      5,
      table([{ id: "a", subjectRefs: ["usr_1", "cid:v"], keepWith: ["x"] }, { id: "b" }]),
    );
    expect(seen).toEqual([
      {
        tenantId: "tnt_a",
        resourceType: "feedback.item",
        records: [
          { id: "a", subjectRefs: ["usr_1", "cid:v"] },
          { id: "b", subjectRefs: [] },
        ],
      },
      true,
    ]);
  });

  it("fails when the product fails, answers with no list, or names a record it was not asked about", async () => {
    const one = table(rows("a"));
    const boom = async () => {
      throw new Error("register down");
    };
    await expect(picker(boom).pick(tx, 1, one)).rejects.toThrow("register down");
    await expect(picker((async () => undefined) as never).pick(tx, 1, one)).rejects.toThrow(
      /list of ids/,
    );
    // Ids of the product's own (a case number, say) would let the held record go.
    await expect(picker(async () => ["CASE-7"]).pick(tx, 1, one)).rejects.toThrow(/not asked/);
  });
});
