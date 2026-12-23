// PR-OH-24 of 23 Dec, second part (R1-D-547): the cases pass for a right function and fail for the
// usual wrong ones, so they catch what they are for.
import { describe, expect, it } from "vitest";
import type { LegalHoldCheck } from "@infrabyx/contracts/legal-hold";
import type { Tx } from "@infrabyx/contracts/kernel";
import { legalHoldCheckContractCases } from "./legal-hold.js";

const HELD = { id: "fbk_held", subjectRefs: ["usr_a"] };
const PERSON = { id: "fbk_person", subjectRefs: ["cid:x", "usr_held"] };
/** A register read through the transaction, as a product's own would be. */
const tx = {
  ctx: { tenantId: "tnt_a" },
  query: async (_sql: string, params: readonly unknown[] = []) => {
    const [ids, people] = params as [string[], string[]];
    const rows = [
      ...ids.filter((id) => id === HELD.id).map((id) => ({ id })),
      ...people.filter((p) => p === "usr_held").map((person) => ({ person })),
    ];
    return { rows, rowCount: rows.length };
  },
} as unknown as Tx;
const right: LegalHoldCheck = async (q, t) => {
  const { rows } = await t.query<{ id?: string; person?: string }>("select …", [
    q.records.map((r) => r.id),
    q.records.flatMap((r) => r.subjectRefs),
  ]);
  return q.records
    .filter((r) =>
      rows.some((x) => x.id === r.id || (x.person && r.subjectRefs.includes(x.person))),
    )
    .map((r) => r.id);
};
const cases = legalHoldCheckContractCases({
  tenantId: "tnt_a",
  resourceType: "feedback.item",
  held: [HELD, PERSON],
  free: { id: "fbk_free", subjectRefs: ["usr_b"] },
  inTransaction: (fn) => fn(tx),
});
async function failing(check: LegalHoldCheck): Promise<string[]> {
  const out: string[] = [];
  for (const c of cases) await Promise.resolve(c.run(check)).catch(() => out.push(c.name));
  return out;
}

describe("legalHoldCheckContractCases (PR-OH-24 of 23 Dec)", () => {
  for (const c of cases) it(c.name, () => c.run(right));

  it("refuses a function that turns a failing register into 'nothing is held'", async () => {
    expect(
      await failing(async (q, t) => {
        try {
          return await right(q, t);
        } catch {
          return [];
        }
      }),
    ).toEqual([expect.stringMatching(/register cannot be read/)]);
  });

  it("refuses one that holds nothing, everything, or answers with the whole register", async () => {
    expect(await failing(async () => [])).not.toEqual([]);
    expect(await failing(async (q) => q.records.map((r) => r.id))).not.toEqual([]);
    expect(await failing(async () => [HELD.id, PERSON.id])).toEqual(
      expect.arrayContaining([expect.stringMatching(/only the records it was asked about/)]),
    );
  });

  it("refuses one that looks at the first record or the first page only", async () => {
    expect(await failing((q, t) => right({ ...q, records: q.records.slice(0, 100) }, t))).toEqual([
      expect.stringMatching(/1,000/),
    ]);
  });

  it("does not ask for a failing register of a product that reads it elsewhere", () => {
    const own = legalHoldCheckContractCases({
      tenantId: "tnt_a",
      resourceType: "feedback.item",
      held: [HELD],
      free: { id: "fbk_free", subjectRefs: [] },
      inTransaction: (fn) => fn(tx),
      readsTransaction: false,
    });
    expect(own).toHaveLength(cases.length - 1);
  });

  it("needs a held record", () => {
    expect(() =>
      legalHoldCheckContractCases({
        tenantId: "tnt_a",
        resourceType: "feedback.item",
        held: [],
        free: { id: "x", subjectRefs: [] },
        inTransaction: (fn) => fn(tx),
      }),
    ).toThrow(/held/);
  });
});
