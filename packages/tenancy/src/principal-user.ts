// The caller's `tenancy.user` id (PR-EQ-010, R1-D-378). A token that carries the `uid` claim already
// makes `ctx.principal.id` the user id; this lookup serves tokens without it (a realm not yet
// re-applied, a user made before the attribute existed): the active user whose `idp_subject` is the
// token's subject, read under the caller's RLS (a user of the context's tenant, or any user in a
// platform context). EquatorCl's `principal-user.ts` shim, made shared.
import { ULID_PATTERN } from "@infrabyx/contracts/ids";
import type { Tx } from "@infrabyx/contracts/kernel";

const USER_ID = new RegExp(`^usr_${ULID_PATTERN}$`);

/**
 * The active `tenancy.user` id of the transaction's principal, or null when the principal is no
 * user the caller may see (a customer, a service, an agent, another tenant's user). By the IdP
 * subject first; then, when the principal id already is a user id (a token with `uid`), by id.
 */
export async function principalUserId(tx: Tx): Promise<string | null> {
  const p = tx.ctx.principal;
  if (p.type !== "user") return null;
  const subject = p.subject ?? p.id;
  const bySubject = await tx.query<{ id: string }>(
    `select id from tenancy."user" where idp_subject = $1 and status = 'active'`,
    [subject],
  );
  const linked = bySubject.rows[0]?.id;
  if (linked !== undefined) return linked;
  if (!USER_ID.test(p.id)) return null;
  const byId = await tx.query<{ id: string }>(
    `select id from tenancy."user" where id = $1 and status = 'active'`,
    [p.id],
  );
  return byId.rows[0]?.id ?? null;
}
