// Link each seeded `tenancy.user` to the IdP user `infrabyx-seed credentials` created for it
// (PR-EQ-010, R1-D-378): `idp_subject` becomes the IdP's own subject instead of the placeholder
// `seed:<usr_id>` the data seed writes, so a token without the `uid` claim still finds its user
// (`principalUserId`). One ledgered `seed.user.link` per changed row; only a row that still holds the
// placeholder, or already the same subject, is touched, so a real user's link is never moved.
import type { AuditSink, KernelContext, MutationKernel } from "@infrabyx/contracts/kernel";
import { SEED_PRINCIPAL, SEED_TENANT_IDS } from "./framework.js";
import type { SeedSubjectLink } from "./credentials.js";

export async function linkSeedSubjects(o: {
  kernel: MutationKernel;
  audit: AuditSink;
  links: readonly SeedSubjectLink[];
}): Promise<{ linked: number; unchanged: number; skipped: number }> {
  const ctx: KernelContext = {
    tenantId: SEED_TENANT_IDS.platform,
    scope: "platform",
    principal: SEED_PRINCIPAL,
  };
  const r = { linked: 0, unchanged: 0, skipped: 0 };
  if (o.links.length === 0) return r;
  await o.kernel.mutate(
    ctx,
    async (tx) => {
      for (const l of o.links) {
        const cur = await tx.query<{ idp_subject: string }>(
          `select idp_subject from tenancy."user" where id = $1`,
          [l.userId],
        );
        const was = cur.rows[0]?.idp_subject;
        if (was === l.idpSubject) {
          r.unchanged++;
          continue;
        }
        if (was !== `seed:${l.userId}`) {
          r.skipped++;
          continue;
        }
        await tx.query(`update tenancy."user" set idp_subject = $2 where id = $1`, [
          l.userId,
          l.idpSubject,
        ]);
        await o.audit.record(tx, {
          action: "seed.user.link",
          resourceType: "user",
          resourceId: l.userId,
          before: { idp_subject: was },
          after: { idp_subject: l.idpSubject },
        });
        r.linked++;
      }
    },
    { action: "seed.user.link" },
  );
  return r;
}
