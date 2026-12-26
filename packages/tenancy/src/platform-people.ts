// The platform's own people at work in a tenant (R1-D-660, R1-D-661): who counts as one, the context
// they act with, and whether two ids are one person.
import { IpbError } from "@infrabyx/contracts/errors";
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import type { KernelContext, MutationKernel } from "@infrabyx/contracts/kernel";

/**
 * One of the platform's people with one of these roles, in person, signed in to the platform tenant:
 * no agent, no service, and neither break-glass nor an elevation. Everybody else is `IPB-SEC-005`.
 */
export function assertPlatformPerson(caller: KernelContext, ...roles: string[]): void {
  assertPlatformPersonIn(caller, PLATFORM_TENANT_ID, ...roles);
}

/** The same check for a step inside the tenant they act for, such as an approval's executor. */
export function assertPlatformPersonIn(
  caller: KernelContext,
  tenantId: string,
  ...roles: string[]
): void {
  if (
    caller.scope !== "platform" ||
    caller.tenantId !== tenantId ||
    caller.principal.type !== "user" ||
    caller.act ||
    caller.breakGlassGrantId ||
    caller.elevationGrantId ||
    !roles.some((r) => caller.principal.roles.includes(r))
  )
    throw new IpbError("IPB-SEC-005", {
      detail: `only ${roles.join(" or ")}, in person, from the platform`,
    });
}

/** The same person in the tenant they act for. */
export function platformPersonIn(caller: KernelContext, tenantId: string): KernelContext {
  if (typeof tenantId !== "string" || !tenantId || tenantId === PLATFORM_TENANT_ID)
    throw new RangeError("the id of the tenant concerned is needed");
  return {
    tenantId,
    principal: caller.principal,
    scope: "platform",
    ...(caller.traceId ? { traceId: caller.traceId } : {}),
    ...(caller.ip ? { ip: caller.ip } : {}),
    ...(caller.userAgent ? { userAgent: caller.userAgent } : {}),
  };
}

/**
 * Whether `otherId` is this platform person: by the user's id, by the subject of the sign-in, or
 * because the platform's user table holds both for one user.
 */
export async function isSamePlatformPerson(
  kernel: Pick<MutationKernel, "read">,
  ctx: KernelContext,
  otherId: string,
): Promise<boolean> {
  const { id, subject } = ctx.principal;
  const mine = [id, ...(subject ? [subject] : [])];
  if (mine.includes(otherId)) return true;
  return kernel.read({ ...ctx, tenantId: PLATFORM_TENANT_ID }, async (tx) => {
    const r = await tx.query(
      `select 1 from tenancy."user" where $1 in (id, idp_subject)
          and (id = any($2::text[]) or idp_subject = any($2::text[]))`,
      [otherId, mine],
    );
    return r.rows.length > 0;
  });
}
