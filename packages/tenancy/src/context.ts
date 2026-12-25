// Request context (IPB-02-13): built only from verified token claims, never from a header,
// query parameter or body. Carried on AsyncLocalStorage for code that has no explicit ctx.
import { isApprovedRun } from "./approved-run.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { IpbError } from "@infrabyx/contracts/errors";
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { VerifiedClaims } from "@infrabyx/contracts/ports";
import {
  SERVICE_READER_ROLES,
  SUPPORT_ROLE,
  isAgentRole,
  isPlatformRole,
  isServiceReaderRole,
  isServiceRole,
  type ServiceReaderRole,
} from "@infrabyx/contracts/roles";

export type TenantContext = KernelContext;

const storage = new AsyncLocalStorage<TenantContext>();

export interface ContextExtras {
  traceId?: string;
  ip?: string;
  userAgent?: string;
  /** Request a platform context; honoured only for PLT_* principals (see assertValidContext). */
  scope?: "tenant" | "platform";
  /**
   * The external grant an `external` principal reads under (R1-D-29), for example from the
   * route. The kernel checks on every transaction that it is active and the principal's own.
   */
  externalGrantId?: string;
}

/** Build the context from claims the IDENTITY adapter has already verified. */
export function contextFromClaims(
  claims: VerifiedClaims,
  extras: ContextExtras = {},
): TenantContext {
  const c = VerifiedClaims.parse(claims);
  if (c.roles.some(isServiceReaderRole))
    throw new IpbError("IPB-SEC-005", {
      detail: "service reader roles are in-process identities and never come from a token",
    });
  const ctx: TenantContext = {
    tenantId: c.tid,
    principal: {
      // The `tenancy.user` id when the IdP sends it (PR-EQ-010, R1-D-378); the subject stays.
      id: c.uid ?? c.sub,
      subject: c.sub,
      type: c.typ,
      roles: c.roles,
      ...(c.product_scope ? { productScope: c.product_scope } : {}),
    },
    ...(c.ent ? { entityId: c.ent } : {}),
    ...(c.act ? { act: { sub: c.act.sub, sessionId: c.act.sid } } : {}),
    ...(c.bg ? { breakGlassGrantId: c.bg } : {}),
    ...(extras.scope ? { scope: extras.scope } : {}),
    ...(extras.externalGrantId ? { externalGrantId: extras.externalGrantId } : {}),
    ...(extras.traceId ? { traceId: extras.traceId } : {}),
    ...(extras.ip ? { ip: extras.ip } : {}),
    ...(extras.userAgent ? { userAgent: extras.userAgent } : {}),
  };
  assertValidContext(ctx);
  return ctx;
}

/** A support principal (R1-D-76): its context holds `PLT_SUPPORT`. */
export const isSupportContext = (ctx: KernelContext): boolean =>
  ctx.principal.roles.includes(SUPPORT_ROLE);

export const isAgentPrincipal = (ctx: KernelContext): boolean =>
  ctx.principal.type === "agent" || ctx.principal.roles.some(isAgentRole);

/** The service reader role a context carries (OWNER-QUESTIONS #22), if any. */
export function serviceReaderRole(ctx: KernelContext): ServiceReaderRole | undefined {
  return ctx.principal.roles.find(isServiceReaderRole);
}

/**
 * Platform scope only for non-agent principals holding a PLT_* role (IPB-02-11), or for a service
 * principal holding exactly one service reader role and nothing that widens it (PL3-D-21). A
 * service reader never impersonates and never uses break-glass, in any scope.
 */
/** One branch id (R1-D-26): 1 to 64 of `A-Z a-z 0-9 _ . : -`, so no comma can split a list. */
export const BRANCH_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;
/** The most branches a context, or a scoped branch read (R1-D-273), names. */
export const MAX_BRANCH_IDS = 1000;

/** A branch context is well formed and names its current branch among those it may see. */
function assertBranchContext(ctx: KernelContext): void {
  const ids = ctx.branchIds ?? [];
  if (ids.length > MAX_BRANCH_IDS)
    throw new RangeError(`a context lists at most ${MAX_BRANCH_IDS} branches`);
  for (const b of [...ids, ...(ctx.branchId ? [ctx.branchId] : [])])
    if (!BRANCH_ID_PATTERN.test(b)) throw new RangeError(`invalid branch id ${JSON.stringify(b)}`);
  if (ctx.branchId && !ctx.allBranches && !ids.includes(ctx.branchId))
    throw new IpbError("IPB-SEC-005", {
      detail: "the context's branch is not one of the branches it may see",
    });
}

export function assertValidContext(ctx: KernelContext): void {
  if (!ctx.tenantId) throw new Error("context has no tenant");
  assertBranchContext(ctx);
  if (ctx.elevationGrantId !== undefined) assertElevatedContext(ctx);
  if (ctx.principal.type === "external" || ctx.externalGrantId !== undefined) {
    assertExternalContext(ctx);
    return;
  }
  if (isSupportContext(ctx)) {
    assertSupportContext(ctx);
    return;
  }
  const reader = serviceReaderRole(ctx);
  if (reader) {
    const readers = ctx.principal.roles.filter(isServiceReaderRole);
    if (
      ctx.principal.type !== "service" ||
      readers.length !== 1 ||
      ctx.principal.roles.some(isPlatformRole) ||
      ctx.act ||
      ctx.breakGlassGrantId
    )
      throw new IpbError("IPB-SEC-005", {
        detail: `${reader} is a single-purpose service reader: no other platform role, impersonation or break-glass`,
      });
    return;
  }
  if (
    ctx.scope === "platform" &&
    (isAgentPrincipal(ctx) ||
      // One run of the timers that was approved in platform scope needs no role (PR-EQ-056).
      !(ctx.principal.roles.some(isPlatformRole) || isApprovedRun(ctx)))
  ) {
    throw new IpbError("IPB-SEC-005", { detail: "a platform context needs a PLT_* role" });
  }
}

const ELEVATION_GRANT_ID = /^elv_[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Platform staff under an elevation (Equator PR-EQ-028; R1-D-560): a named person with a platform role
 * other than support, in one customer tenant, as themselves. Break-glass is another path.
 */
function assertElevatedContext(ctx: KernelContext): void {
  if (
    !ELEVATION_GRANT_ID.test(ctx.elevationGrantId ?? "") ||
    ctx.principal.type !== "user" ||
    !ctx.principal.roles.some(isPlatformRole) ||
    isSupportContext(ctx) ||
    ctx.scope === "platform" ||
    ctx.tenantId === PLATFORM_TENANT_ID ||
    ctx.act ||
    ctx.breakGlassGrantId ||
    ctx.externalGrantId !== undefined
  )
    throw new IpbError("IPB-SEC-005", {
      detail:
        "an elevation is for named platform staff in one customer tenant, without impersonation, break-glass or another grant",
    });
}

/**
 * A support principal (LawDocsComply PR-LDC-08 (a), PR-LDC-20; #104; R1-D-76) is a named user
 * holding `PLT_SUPPORT` and no other role, in one customer tenant's context: never a platform
 * context, the platform tenant, impersonation, break-glass or an external grant. What it may see
 * there is its live, tenant-consented grant, which the kernel checks on every transaction.
 */
function assertSupportContext(ctx: KernelContext): void {
  if (
    ctx.principal.type !== "user" ||
    ctx.principal.roles.length !== 1 ||
    ctx.scope === "platform" ||
    ctx.tenantId === PLATFORM_TENANT_ID ||
    ctx.act ||
    ctx.breakGlassGrantId ||
    ctx.externalGrantId !== undefined
  )
    throw new IpbError("IPB-SEC-005", {
      detail: `${SUPPORT_ROLE} is a named user with no other role, in one tenant's context`,
    });
}

const EXTERNAL_GRANT_ID = /^xgr_[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * An external principal reads one tenant under one grant (R1-D-29): no platform scope or role, no
 * agent, service or reader role, no impersonation and no break-glass.
 */
function assertExternalContext(ctx: KernelContext): void {
  const r = ctx.principal.roles;
  if (
    ctx.principal.type !== "external" ||
    !ctx.externalGrantId ||
    !EXTERNAL_GRANT_ID.test(ctx.externalGrantId) ||
    ctx.scope === "platform" ||
    ctx.tenantId === PLATFORM_TENANT_ID ||
    ctx.act ||
    ctx.breakGlassGrantId ||
    r.some((x) => isPlatformRole(x) || isAgentRole(x) || isServiceRole(x))
  )
    throw new IpbError("IPB-SEC-005", {
      detail:
        "an external principal reads one tenant under one external grant, with no platform, agent or service role, impersonation or break-glass",
    });
}

/** The context of an external grantee reading a tenant under a grant (R1-D-29). */
export function externalContext(
  tenantId: string,
  granteeId: string,
  externalGrantId: string,
  extras: Pick<ContextExtras, "traceId" | "ip" | "userAgent"> = {},
): KernelContext {
  const ctx: KernelContext = {
    tenantId,
    externalGrantId,
    principal: { id: granteeId, type: "external", roles: [] },
    ...(extras.traceId ? { traceId: extras.traceId } : {}),
    ...(extras.ip ? { ip: extras.ip } : {}),
    ...(extras.userAgent ? { userAgent: extras.userAgent } : {}),
  };
  assertValidContext(ctx);
  return ctx;
}

/** The read-only platform context of a service reader (PL3-D-21). */
export function serviceReaderContext(role: ServiceReaderRole, principalId: string): KernelContext {
  if (!(role in SERVICE_READER_ROLES)) throw new Error(`unknown service reader role ${role}`);
  return {
    tenantId: PLATFORM_TENANT_ID,
    scope: "platform",
    principal: { id: principalId, type: "service", roles: [role] },
  };
}

export { PLATFORM_TENANT_ID };

export function runWithContext<T>(ctx: TenantContext, fn: () => T): T {
  assertValidContext(ctx);
  return storage.run(ctx, fn);
}

export function currentContext(): TenantContext | undefined {
  return storage.getStore();
}

export function requireContext(): TenantContext {
  const c = storage.getStore();
  if (!c)
    throw new Error("no tenant context: build it from verified claims with contextFromClaims()");
  return c;
}

/** Whether any member of the transaction's tenant holds `role` (tenancy.membership, RLS-scoped). */
export async function tenantHasRoleHolder(
  tx: { query<R>(text: string, params?: readonly unknown[]): Promise<{ rows: R[] }> },
  role: string,
): Promise<boolean> {
  const r = await tx.query<{ ok: boolean }>(
    "select exists (select 1 from tenancy.membership where $1 = any(roles)) as ok",
    [role],
  );
  return r.rows[0]?.ok === true;
}

/**
 * A member of the transaction's tenant as a background job re-checks them (IPB-03-65): whether the
 * user is active and the roles they hold now. Null when they are no longer a member.
 */
export async function memberStatus(
  tx: { query<R>(text: string, params?: readonly unknown[]): Promise<{ rows: R[] }> },
  userId: string,
): Promise<{ active: boolean; roles: string[] } | null> {
  const r = await tx.query<{ status: string; roles: string[] }>(
    `select u.status, m.roles from tenancy.membership m
       join tenancy.user u on u.id = m.user_id
      where m.user_id = $1`,
    [userId],
  );
  const row = r.rows[0];
  return row ? { active: row.status === "active", roles: row.roles } : null;
}
