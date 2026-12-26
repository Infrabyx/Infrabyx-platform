import type { KernelContext, MutationKernel } from "@infrabyx/contracts/kernel";

/** Whether a mutation of `ctx` would join an ambient one; a kernel without ambient ones never does. */
export const joinsAmbient = (kernel: MutationKernel, ctx: KernelContext): boolean =>
  (kernel as { joinsAmbient?: (c: KernelContext) => boolean }).joinsAmbient?.(ctx) === true;
