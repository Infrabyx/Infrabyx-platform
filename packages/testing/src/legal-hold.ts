// Legal-hold contract cases (Operations Hub PR-OH-24 of 23 Dec; R1-D-547; IPB-08-37). A product runs
// them against its own `legalHoldCheck`, on its own register, before it gives the function to the
// clean-up jobs: a wrong answer there deletes a record that a court or a regulator asked to keep.
import { expect } from "vitest";
import type { Tx } from "@infrabyx/contracts/kernel";
import {
  LEGAL_HOLD_BATCH,
  type LegalHoldCheck,
  type LegalHoldCheckQuery,
  type LegalHoldResource,
} from "@infrabyx/contracts/legal-hold";
import type { ContractCase } from "./contract.js";

type Asked = LegalHoldCheckQuery["records"][number];

export interface LegalHoldCheckFixtures {
  tenantId: string;
  resourceType: LegalHoldResource;
  /** Records the test's register holds: one for each way it can hold one (the record, its person). */
  held: readonly Asked[];
  /** A record it does not hold. */
  free: Asked;
  /** Runs `fn` in a transaction of the tenant: `(fn) => kernel.read(ctx, fn)`. */
  inTransaction: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
  /** False when the function reads its register elsewhere than through `tx`; default true. */
  readsTransaction?: boolean;
}

export function legalHoldCheckContractCases(
  fx: LegalHoldCheckFixtures,
): Array<ContractCase<LegalHoldCheck>> {
  if (!fx.held.length) throw new RangeError("the cases need at least one held record");
  /** The ids it names, each once: the jobs accept an answer that repeats one. */
  const ask = async (check: LegalHoldCheck, records: readonly Asked[]) => [
    ...new Set(
      await fx.inTransaction((tx) =>
        check({ tenantId: fx.tenantId, resourceType: fx.resourceType, records }, tx),
      ),
    ),
  ];
  const held = fx.held.map((r) => r.id);
  const others = Array.from({ length: LEGAL_HOLD_BATCH - 1 }, (_, i) => ({
    id: `${fx.free.id}_${i}`,
    subjectRefs: [],
  }));
  return [
    {
      name: "names each held record and not its neighbour",
      run: async (check) => {
        for (const r of fx.held) expect(await ask(check, [fx.free, r])).toEqual([r.id]);
        expect((await ask(check, [...fx.held, fx.free])).sort()).toEqual([...held].sort());
      },
    },
    {
      name: "answers with an empty list when none is held",
      run: async (check) => {
        expect(await ask(check, [fx.free])).toEqual([]);
      },
    },
    {
      name: "names only the records it was asked about",
      run: async (check) => {
        expect(await ask(check, [fx.free])).not.toEqual(expect.arrayContaining([held[0]]));
      },
    },
    {
      name: "finds a held record at the end of a batch of 1,000",
      run: async (check) => {
        const last = fx.held[0]!;
        expect(await ask(check, [...others, last])).toEqual([last.id]);
      },
    },
    ...(fx.readsTransaction === false
      ? []
      : [
          {
            name: "fails when its register cannot be read, never answering that nothing is held",
            run: async (check: LegalHoldCheck) => {
              const down = async () => {
                throw new Error("register unavailable");
              };
              await expect(
                fx.inTransaction((tx) =>
                  check(
                    { tenantId: fx.tenantId, resourceType: fx.resourceType, records: fx.held },
                    { ctx: tx.ctx, audited: false, markAudited: () => undefined, query: down },
                  ),
                ),
              ).rejects.toThrow();
            },
          },
        ]),
  ];
}
