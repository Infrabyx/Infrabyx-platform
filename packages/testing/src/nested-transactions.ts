// Contract cases for transactions opened inside others (LawDocsComply LDC-84; R1-D-609). A product
// runs them against its own kernel, on the pool its server uses: more simultaneous requests than
// the pool is wide, each reading again (a setting, another service) while its own transaction is
// open. On one pool without a reserve they wait for each other for ever.
import { expect } from "vitest";
import type { KernelContext, MutationKernel } from "@infrabyx/contracts/kernel";
import type { ContractCase } from "./contract.js";

export interface NestedTransactionFixtures {
  /** The `max` of the pool the kernel was given (`pg.Pool`'s default is 10). */
  poolMax: number;
  ctx: KernelContext;
  /** What a request of the product reads while its transaction is open: `() => settings.get(…)`. */
  nested: () => Promise<unknown>;
  /** The longest the whole case may take; default 20 seconds. */
  withinMs?: number;
}

type ReadingKernel = Pick<MutationKernel, "read">;

export function nestedTransactionContractCases(
  fx: NestedTransactionFixtures,
): Array<ContractCase<ReadingKernel>> {
  if (!Number.isSafeInteger(fx.poolMax) || fx.poolMax < 1)
    throw new RangeError("poolMax is the pool's `max`, a whole number from 1");
  /** Every connection of the pool is held before the first request reads again. */
  const atOnce = async (kernel: ReadingKernel, again: () => Promise<unknown>) => {
    const requests = fx.poolMax * 2 + 1;
    let holding = 0;
    let go = (): void => undefined;
    let first = 0;
    const full = new Promise<void>((r) => {
      go = () => {
        first = holding;
        r();
      };
    });
    const all = Promise.all(
      Array.from({ length: requests }, () =>
        kernel.read(fx.ctx, async () => {
          holding += 1;
          // A moment for one more, which a pool of this width does not have.
          if (holding === fx.poolMax) setTimeout(go, 100);
          await full;
          expect(first, "`poolMax` is below the `max` of the kernel's pool").toBe(fx.poolMax);
          await again();
          return "answered" as const;
        }),
      ),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stuck = new Promise<"stuck">((r) => {
      timer = setTimeout(r, fx.withinMs ?? 20_000, "stuck");
    });
    try {
      const got = await Promise.race([all, stuck]);
      expect(got, "requests that read again inside a transaction wait for each other").toEqual(
        Array.from({ length: requests }, () => "answered"),
      );
    } finally {
      clearTimeout(timer);
      all.catch(() => undefined);
    }
  };
  return [
    {
      name: "answers more requests than the pool is wide, each reading again inside its transaction",
      run: (kernel) => atOnce(kernel, fx.nested),
    },
    {
      name: "answers them when what they read opens a third transaction inside the second",
      run: (kernel) => atOnce(kernel, () => kernel.read(fx.ctx, () => fx.nested())),
    },
  ];
}
