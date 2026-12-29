// The people an approval needs, read from the platform's own tables in the caller's transaction:
// the officer of one legal entity (Operations Hub PR-OH-22; R1-D-582) and the approver of a delayed
// request at the moment it runs (PR-OH-24; R1-D-583). Never from what a context claims.
import { isFunctionRole } from "@infrabyx/contracts/roles";
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";

/** The reference `tenancy.function_assignment.entity_ref` holds. */
export const APPROVAL_ENTITY_REF = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;

/** Why a delayed request did not run in its approver's name; it then waits for a person. */
export type ApprovalStopReason =
  | "approver_unknown"
  /** Disabled, deleted, or no longer a member of the tenant. */
  | "approver_inactive"
  /** No longer holds what the last level asks for, or the product's own check refuses (LDC-95). */
  | "approver_role"
  | "approver_is_maker";

/** The only parts of a person's scope a product may add for the run (`ActionPolicy.approverScope`). */
export type ApproverScope = Pick<
  KernelContext,
  "unitIds" | "branchId" | "branchIds" | "allBranches"
>;

export interface CheckerPerson {
  userId: string;
  subject: string;
}

export const isPerson = (p: CheckerPerson, id: string): boolean =>
  p.userId === id || p.subject === id;

/** Only the scope keys, whatever else the product's object holds. */
export function pickScope(s: ApproverScope | null | undefined): ApproverScope {
  if (!s) return {};
  return {
    ...(s.unitIds !== undefined ? { unitIds: [...s.unitIds] } : {}),
    ...(s.branchId !== undefined ? { branchId: s.branchId } : {}),
    ...(s.branchIds !== undefined ? { branchIds: [...s.branchIds] } : {}),
    ...(s.allBranches !== undefined ? { allBranches: s.allBranches === true } : {}),
  };
}

export const withoutFunctions = (roles: readonly string[]): string[] =>
  roles.filter((r) => !isFunctionRole(r));

/** The active user of the transaction's tenant, or null; `lock` keeps the rows as they are. */
export async function activeMember(
  tx: Tx,
  userId: string,
  lock = false,
): Promise<CheckerPerson | null> {
  const r = await tx.query<{ id: string; idp_subject: string }>(
    `select u.id, u.idp_subject from tenancy."user" u
       join tenancy.membership m on m.user_id = u.id
      where u.id = $1 and m.tenant_id = $2 and u.status = 'active' and u.type = 'user'
      ${lock ? "for share of u, m" : ""}`,
    [userId, tx.ctx.tenantId],
  );
  const row = r.rows[0];
  return row ? { userId: row.id, subject: row.idp_subject } : null;
}

/**
 * The named functions a person holds now for `entityRef`: with `exact`, only those assigned for that
 * entity; otherwise the tenant-wide ones too, as a sign-in counts them (`TenantFunctions.functionsOf`).
 */
export async function functionsHeld(
  tx: Tx,
  userId: string,
  entityRef: string | null,
  o: { exact: boolean; lock?: boolean },
): Promise<string[]> {
  const r = await tx.query<{ function: string }>(
    `select function from tenancy.function_assignment
      where tenant_id = $1 and user_id = $2 and revoked_at is null
        and (entity_ref = $3::text or ($4::boolean and entity_ref is null))
      order by function ${o.lock ? "for share" : ""}`,
    [tx.ctx.tenantId, userId, entityRef, !o.exact],
  );
  return [...new Set(r.rows.map((x) => x.function))];
}

/** The active people who hold one of `functions` for exactly `entityRef`. */
export async function entityOfficers(
  tx: Tx,
  functions: readonly string[],
  entityRef: string,
): Promise<CheckerPerson[]> {
  const r = await tx.query<{ id: string; idp_subject: string }>(
    `select u.id, u.idp_subject from tenancy."user" u
      where u.status = 'active' and u.type = 'user'
        and exists (select 1 from tenancy.function_assignment a
                     where a.user_id = u.id and a.tenant_id = $1 and a.revoked_at is null
                       and a.entity_ref = $2 and a.function = any($3::text[]))
      order by u.id`,
    [tx.ctx.tenantId, entityRef, [...functions]],
  );
  return r.rows.map((x) => ({ userId: x.id, subject: x.idp_subject }));
}
