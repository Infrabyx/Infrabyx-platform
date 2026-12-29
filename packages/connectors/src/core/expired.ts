// The clean-up of short-lived records, and what a legal hold keeps of them (PR-FBX-919; R1-D-748).
// These rows name no person, only hashes: a hold on a person cannot find them. A hold on everything,
// on the class (the table's name) or on the row's id does.
import type { Tx } from "@infrabyx/contracts/kernel";
import {
  UnheldRecords,
  type LegalHoldCheck,
  type LegalHoldResource,
} from "@infrabyx/contracts/legal-hold";

const BATCH = 1000;

/**
 * Deletes the tenant's rows whose time is over, except those under a legal hold. `keep` is a further
 * condition, written in this package. The second number is there only where holds were asked for.
 */
export async function deleteExpired(
  tx: Tx,
  tenantId: string,
  table: LegalHoldResource & `connectors.${string}`,
  check: LegalHoldCheck | undefined,
  keep = "true",
): Promise<{ deleted: number; held?: number }> {
  const due = `tenant_id = $1 and expires_at <= now() and ${keep}`;
  if (!check)
    return {
      deleted: (await tx.query(`delete from ${table} where ${due}`, [tenantId])).rowCount ?? 0,
    };
  const unheld = new UnheldRecords(check, { tenantId, resourceType: table });
  let deleted = 0;
  for (;;) {
    const ids = await unheld.pick(
      tx,
      BATCH,
      async (exclude, n) =>
        (
          await tx.query<{ id: string }>(
            `select id from ${table} where ${due} and id <> all($2::text[])
              order by expires_at, id limit $3`,
            [tenantId, exclude, n],
          )
        ).rows,
    );
    if (ids.length)
      deleted +=
        (
          await tx.query(
            `delete from ${table} where tenant_id = $1 and id = any($2::text[]) and ${due}`,
            [tenantId, ids],
          )
        ).rowCount ?? 0;
    if (ids.length < BATCH) return { deleted, held: unheld.held };
  }
}
