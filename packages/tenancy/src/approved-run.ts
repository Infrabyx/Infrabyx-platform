// The platform scope of one approved run (Equator PR-EQ-056; R1-D-628). A platform context needs a
// PLT_* role, which the workflow timers do not hold and are not given. The approvals engine opens a
// context here for one request that was approved in platform scope, and closes it when the run ends.
// A licence change by a product's own people opens one too (PR-UDF-177): `TenantEntitlements` has checked
// the person, their role and their sign-in before.
// Not exported from the package: a context that merely looks the same is refused by the kernel.
import type { KernelContext } from "@infrabyx/contracts/kernel";

/** The run a context belongs to; every context of a run ends with it. */
const runs = new WeakMap<KernelContext, { open: boolean }>();

/** Whether `ctx` belongs to a run that is going on. */
export const isApprovedRun = (ctx: KernelContext): boolean => runs.get(ctx)?.open === true;

/**
 * For the kernel alone: the context it hands out with a transaction (`tx.ctx`) belongs to the run of
 * the context it was made from, so that an executor and its observers can read with it. Frozen then.
 */
export function sameApprovedRun(from: KernelContext, to: KernelContext): KernelContext {
  const run = runs.get(from);
  if (!run?.open) return to;
  runs.set(to, run);
  return Object.freeze(to);
}

/** Run `fn` with the caller's own context in platform scope; nothing else of it changes. */
export async function inApprovedRun<T>(
  ctx: KernelContext,
  fn: (run: KernelContext) => Promise<T>,
): Promise<T> {
  const c: KernelContext = Object.freeze({
    ...ctx,
    scope: "platform" as const,
    principal: Object.freeze({
      ...ctx.principal,
      roles: Object.freeze([...ctx.principal.roles]),
    }),
  });
  const run = { open: true };
  runs.set(c, run);
  try {
    return await fn(c);
  } finally {
    run.open = false;
  }
}
