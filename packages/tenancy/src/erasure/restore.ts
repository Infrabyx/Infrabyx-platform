// After the database was restored (docs/phases/R1-deletion-plan.md, "Backups and restores"; R1-D-667):
// what was erased since the backup is there again. Until the erasures of the register have been
// repeated nobody signs in, except two named security officers, on a page that can do only that. An
// erasure that a new hold stops is held: its account or workspace stays closed, and the others go on.
import type { ErasureRegisterEntry } from "@infrabyx/contracts";
import { IpbError } from "@infrabyx/contracts/errors";
import { inClosedWorkspaces } from "@infrabyx/contracts/kernel";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";
import { PLATFORM_TENANT_ID } from "../context.js";
import { assertHardwarePasskey } from "../hardware-passkey.js";
import { assertPlatformPerson, platformPersonIn } from "../platform-people.js";
import { samePersonRef, type PersonRef } from "./people.js";
import { erasureRegisterContext, type ErasureRegister } from "./register.js";
import type { Erasures } from "./service.js";

const OFFICER = "PLT_SECURITY_OFFICER";

export interface ErasureRestoreOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  register: ErasureRegister;
  erasures: Pick<Erasures, "repeat">;
  /** The two people, by user id or by the subject of their sign-in, who may sign in meanwhile. */
  officers: readonly [string, string];
}

export class ErasureRestore {
  private readonly ctx = erasureRegisterContext("svc_erasure_restore");
  /** The last entry of the database that was compared with the files, in this process. */
  private compared: string | null = null;

  /** An erasure goes on in the workspace that it closed (PR-LD-20). */
  private readonly kernel: MutationKernel;
  constructor(private readonly o: ErasureRestoreOptions) {
    this.kernel = inClosedWorkspaces(o.kernel);
    if (o.officers.length !== 2 || o.officers.some((p) => !p) || o.officers[0] === o.officers[1])
      throw new RangeError("two different security officers are named");
  }

  /**
   * The restore step calls it as its last statement, before anything serves requests. It marks the
   * database as restored, also when the register then turns out to know nothing more.
   */
  async mark(ctx: KernelContext = this.ctx): Promise<string> {
    if (ctx.scope !== "platform" || ctx.tenantId !== PLATFORM_TENANT_ID)
      throw new IpbError("IPB-SEC-005", { detail: "a restore is marked from the platform" });
    this.compared = null;
    const id = newId("rmk");
    await this.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          "insert into tenancy.erasure_restore (id, tenant_id, marked_by) values ($1, $2, $3)",
          [id, PLATFORM_TENANT_ID, ctx.principal.id],
        );
        await this.note(tx, "mark", id, {});
      },
      { action: "tenancy.erasure.restore.mark" },
    );
    return id;
  }

  /**
   * Whether this person may sign in now. Ask at every sign-in and every renewal of a session, once the
   * register was opened. An error counts as no.
   */
  async signInAllowed(p: PersonRef & { platform: boolean }): Promise<boolean> {
    try {
      if (await this.clear()) return true;
    } catch {
      // Not known is not clear.
    }
    return p.platform && this.o.officers.some((id) => samePersonRef(p, { id }));
  }

  private async clear(): Promise<boolean> {
    const { last, marked } = await this.kernel.read(this.ctx, async (tx) => {
      const r = await tx.query<{ last: string | null; marked: boolean }>(
        `select (select max(no) from tenancy.erasure_register)::text as last,
                exists (select 1 from tenancy.erasure_restore where ended_at is null) as marked`,
      );
      return r.rows[0]!;
    });
    if (marked || last === null) return false;
    if (this.compared === last)
      // Compared before: only a file after it can have changed that. While the storage does not
      // answer, what this process found before still counts, or nobody could sign in meanwhile.
      return (
        (await this.o.register.next(Number(last)).catch((e: { meta?: { refusal?: unknown } }) => {
          if (e?.meta?.refusal === "register_not_known") throw e;
          return null;
        })) === null
      );
    if ((await this.o.register.state()) !== "in_step") return false;
    this.compared = last;
    return true;
  }

  /**
   * One of the two officers repeats what the register holds. Everything is closed again here; the job
   * erases it (`Erasures.run`), and `settle` lets the others in. One that fails does not hold up the
   * others: it is named in `failed`, and nobody else signs in until its cause is mended and this was
   * called again. It refuses on a database that was not restored.
   */
  async repeat(
    caller: KernelContext,
    claims: VerifiedClaims,
  ): Promise<{
    repeated: string[];
    known: number;
    withoutTenant: string[];
    failed: Array<{ erasureId: string; why: string }>;
  }> {
    assertPlatformPerson(caller, OFFICER);
    if (!this.o.officers.some((id) => samePersonRef(caller.principal, { id })))
      throw new IpbError("IPB-SEC-005", { detail: "one of the two named officers does this" });
    assertHardwarePasskey(caller, claims);
    const found = await this.o.register.ahead();
    // The mark first: with the entries taken over the register is in step again.
    if (!(await this.o.register.restoring())) {
      if (!found.length)
        throw new IpbError("IPB-SEC-005", {
          detail: "nothing says that this database was restored",
          meta: { refusal: "not_restored" },
        });
      await this.mark(caller);
    }
    await this.kernel.mutate(
      caller,
      async (tx) => {
        await this.o.register.takeOver(tx, found);
        await this.note(tx, "read", "register", { entries: found.length });
      },
      { action: "tenancy.erasure.register.read" },
    );
    // By the signed files, not by what the database says of them.
    await this.o.register.verify();
    const entries = await this.kernel.read(this.ctx, (tx) =>
      tx.query<{ entry: ErasureRegisterEntry }>(
        `select entry from tenancy.erasure_register
          where phase = 'open' and written_at is not null order by no`,
      ),
    );
    const out = {
      repeated: [] as string[],
      known: 0,
      withoutTenant: [] as string[],
      failed: [] as Array<{ erasureId: string; why: string }>,
    };
    for (const { entry } of entries.rows)
      try {
        const did = await this.o.erasures.repeat(platformPersonIn(caller, entry.tenant_id!), entry);
        if (did === "repeated") out.repeated.push(entry.erasure_id!);
        else if (did === "known") out.known++;
        else out.withoutTenant.push(entry.erasure_id!);
      } catch (e) {
        const { meta, code } = e as { meta?: { refusal?: string; reason?: string }; code?: string };
        const why = meta?.refusal ?? meta?.reason ?? code ?? "error";
        out.failed.push({ erasureId: entry.erasure_id!, why });
      }
    return out;
  }

  /**
   * In each round of the job, after `Erasures.run`: ends the mark when the register is in step and every
   * erasure in it was started again and has ended, or is held. True when nothing stands in the way of a sign-in any more.
   */
  async settle(contextFor: (tenantId: string) => KernelContext): Promise<boolean> {
    if (!(await this.o.register.restoring())) return true;
    if ((await this.o.register.state()) !== "in_step") return false;
    // Not the closed entries: an erasure that had ended before the restore is repeated all the same.
    const { rows } = await this.kernel.read(this.ctx, (tx) =>
      tx.query<{ erasure_id: string; tenant_id: string }>(
        `select erasure_id, entry ->> 'tenant_id' as tenant_id from tenancy.erasure_register
          where phase = 'open' and written_at is not null`,
      ),
    );
    for (const e of rows) {
      const open = await this.kernel.read(contextFor(e.tenant_id), async (tx) => {
        const r = await tx.query<{ settled: boolean }>(
          `select started_at is not null and (ended_at is not null or held_at is not null) as settled
             from tenancy.erasure where id = $1`,
          [e.erasure_id],
        );
        if (r.rows[0]) return !r.rows[0].settled;
        // Not there: either its tenant was made after the backup, or nobody has repeated it yet.
        return (
          (await tx.query("select 1 from tenancy.tenant where id = $1", [e.tenant_id])).rows
            .length > 0
        );
      });
      if (open) return false;
    }
    try {
      await this.o.register.verify();
    } catch {
      return false;
    }
    await this.kernel.mutate(
      this.ctx,
      async (tx) => {
        await tx.query(
          "update tenancy.erasure_restore set ended_at = clock_timestamp(), ended_by = $1 where ended_at is null",
          [this.ctx.principal.id],
        );
        await this.note(tx, "settle", "register", { erasures: rows.length });
      },
      { action: "tenancy.erasure.restore.settle" },
    );
    return true;
  }

  private note(tx: Tx, step: string, id: string, after: Record<string, unknown>): Promise<unknown> {
    return this.o.audit.record(tx, {
      action: `tenancy.erasure.restore.${step}`,
      resourceType: "tenancy.erasure_restore",
      resourceId: id,
      after,
    });
  }
}
