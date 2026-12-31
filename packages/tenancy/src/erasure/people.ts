// Who takes part in an erasure (docs/phases/R1-deletion-plan.md, rule 2; R1-D-667): people, each
// another one, matched by user id and by the subject of the sign-in, who held their role before the
// request was made.
import type { ErasureKind } from "@infrabyx/contracts";
import { IpbError } from "@infrabyx/contracts/errors";
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";

export type ErasureVia = "tenant" | "platform";

/** Somebody the platform, or the product's own list, knows as an active person of the tenant. */
export interface ErasurePerson {
  id: string;
  subject: string | null;
  roles: readonly string[];
  /** Since when each role is held. A role that is absent has been held longer than anybody noted. */
  rolesSince: Readonly<Record<string, string>>;
}

export const ERASURE_CHECKER_ROLES: Readonly<Record<ErasureVia, readonly string[]>> = {
  tenant: ["ORG_OWNER", "ORG_ADMIN", "ORG_CHECKER"],
  platform: ["PLT_SUPER_ADMIN", "PLT_SECURITY_OFFICER"],
};

/** Who may ask for an erasure of one kind, and who may approve it: PostgreSQL's lists (tenancy/0056, 0068). */
export interface ErasureRoles {
  askers: readonly string[];
  approvers: readonly string[];
}
export async function erasureRoles(
  tx: Tx,
  kind: ErasureKind,
  via: ErasureVia,
  left = false,
): Promise<ErasureRoles> {
  const roles = (
    await tx.query<{ askers: string[]; approvers: string[] }>(
      "select tenancy.erasure_askers($1, $2) as askers, tenancy.erasure_approvers($1, $2) as approvers",
      [kind, via],
    )
  ).rows[0]!;
  // For a workspace, the staff's list has the roles named for one that has left (tenancy/0068).
  return kind === "workspace" && via === "platform" && !left
    ? { askers: [], approvers: ERASURE_CHECKER_ROLES.platform }
    : roles;
}

export const viaOf = (ctx: KernelContext): ErasureVia =>
  ctx.scope === "platform" ? "platform" : "tenant";

/** The active people of the transaction's tenant (the platform's own staff in the platform tenant). */
export async function listedPeople(tx: Tx): Promise<ErasurePerson[]> {
  const r = await tx.query<{
    id: string;
    idp_subject: string;
    roles: string[];
    roles_since: Record<string, string>;
  }>(
    `select u.id, u.idp_subject, m.roles, m.roles_since
       from tenancy.membership m join tenancy."user" u on u.id = m.user_id
      where m.tenant_id = $1 and u.status = 'active' and u.type = 'user'`,
    [tx.ctx.tenantId],
  );
  return r.rows.map((p) => ({
    id: p.id,
    subject: p.idp_subject,
    roles: p.roles,
    rolesSince: p.roles_since,
  }));
}

export interface PersonRef {
  id: string;
  subject?: string | null;
}
/** Whether two references name one account: by either of the two ids, crosswise. */
export function samePersonRef(a: PersonRef, b: PersonRef): boolean {
  const of = (p: PersonRef) => [p.id, p.subject].filter((v): v is string => !!v);
  return of(a).some((v) => of(b).includes(v));
}

/** One of `allowed` that the person has held since before `at`, or null. */
export function roleHeldBefore(
  p: ErasurePerson,
  allowed: readonly string[],
  at: Date,
): { role: string; since: Date | null } | null {
  for (const role of allowed) {
    if (!p.roles.includes(role)) continue;
    const s = Object.hasOwn(p.rolesSince, role) ? p.rolesSince[role] : undefined;
    if (s === undefined) return { role, since: null };
    const since = new Date(s);
    // A date that cannot be read is no proof that the role was held.
    if (since.getTime() <= at.getTime()) return { role, since };
  }
  return null;
}

/**
 * The caller as the list knows them. An agent, a service, somebody under break-glass, acting for
 * another person or through an external grant takes no part, and neither does a person nobody listed.
 */
export function callerListed(ctx: KernelContext, people: readonly ErasurePerson[]): ErasurePerson {
  const p = ctx.principal;
  if (
    p.type !== "user" ||
    ctx.act ||
    ctx.breakGlassGrantId ||
    ctx.elevationGrantId ||
    ctx.externalGrantId
  )
    throw new IpbError("IPB-SEC-005", {
      detail: "an erasure is asked for, approved and started by people in their own name",
      meta: { refusal: "not_a_person" },
    });
  const me = people.find((x) => samePersonRef(x, p));
  if (!me)
    throw new IpbError("IPB-SEC-005", {
      detail: "you are not on the list of active people",
      meta: { refusal: "not_listed" },
    });
  return me;
}
