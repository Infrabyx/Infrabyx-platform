// The passkeys on platform staff accounts (owner answer #343; R1-D-579; tenancy/0045). Keycloak lets a
// signed-in person add a passkey of a listed model by themselves and has no switch for it, so the
// platform watches instead: a job reads the keys of every member of the platform tenant from the
// identity provider, keeps their dates, writes a new one to the ledger and announces it with
// `StaffKeyAdded` to the security officers and the other administrators. Elevation shows the dates to
// its approver, and `staffAccessReadiness` counts who holds a key.
import { internalEvent } from "@infrabyx/config/events";
import { IpbError } from "@infrabyx/contracts/errors";
import type {
  AuditSink,
  KernelContext,
  MutationKernel,
  OutboxWriter,
  Tx,
} from "@infrabyx/contracts/kernel";
import type { IdentityPasskey, IdentityPort } from "@infrabyx/contracts/ports";
import type { SecretKey } from "@infrabyx/crypto";
import { PLATFORM_TENANT_ID } from "./context.js";
import { NotFoundError } from "./errors.js";

/** Who is told of a new key on a staff account, apart from the person themselves. */
export const STAFF_KEY_NOTICE_ROLES = ["PLT_SECURITY_OFFICER", "PLT_SUPER_ADMIN"] as const;

/** The job's own context: a service principal, which can neither ask for access nor approve it. */
export const staffKeysContext = (principalId = "svc_staff_keys"): KernelContext => ({
  tenantId: PLATFORM_TENANT_ID,
  scope: "platform",
  principal: { id: principalId, type: "service", roles: ["PLT_SECURITY_OFFICER"] },
});

export interface StaffKeysOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** Required: `StaffKeyAdded` is the notice. */
  outbox: OutboxWriter;
  product: string;
  pseudonymKey?: SecretKey;
  /** The staff realm's IDENTITY adapter. */
  identity: Pick<IdentityPort, "passkeysOf">;
}

export interface StaffKeysResult {
  /** People whose keys were read. */
  people: number;
  /** Keys seen for the first time, and those of them that were announced. */
  added: number;
  announced: number;
  removed: number;
  /** User ids whose keys could not be read; their record is unchanged. Look into them. */
  unread: string[];
}

interface Person {
  id: string;
  idp_subject: string | null;
}

/** What the identity provider listed for a person, and the database's time just before. */
interface Listed {
  id: string;
  at: string;
  keys: readonly IdentityPasskey[];
}

const ACTIVE_STAFF = `select u.id, u.idp_subject from tenancy.membership m
    join tenancy."user" u on u.id = m.user_id
   where m.tenant_id = '${PLATFORM_TENANT_ID}' and u.status = 'active' and u.type = 'user'`;

export class StaffKeys {
  constructor(private readonly o: StaffKeysOptions) {
    if (!o.outbox) throw new Error("staff keys need an outbox: a new key is announced through it");
  }

  /**
   * Read every active member of the platform tenant; run it hourly. One person's failure does not stop the others. When nobody could be
   * read it throws, so that the job is seen to fail.
   */
  async sync(ctx: KernelContext = staffKeysContext()): Promise<StaffKeysResult> {
    this.assertPlatform(ctx);
    const people = await this.o.kernel.read(
      ctx,
      async (tx) => (await tx.query<Person>(`${ACTIVE_STAFF} order by u.id`)).rows,
    );
    const read: Listed[] = [];
    const unread: string[] = [];
    let last: unknown;
    for (const p of people) {
      try {
        read.push(await this.list(ctx, p));
      } catch (e) {
        last = e;
        unread.push(p.id);
      }
    }
    if (people.length > 0 && read.length === 0) throw last;
    return this.keep(ctx, read, unread);
  }

  /** The same for one member, by user id or identity provider's subject. Throws if it cannot read. */
  async syncPerson(ctx: KernelContext, actor: string): Promise<void> {
    this.assertPlatform(ctx);
    const [p, other] = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<Person>(`${ACTIVE_STAFF} and (u.id = $1 or u.idp_subject = $1) limit 2`, [
            actor,
          ])
        ).rows,
    );
    if (!p || other) throw new NotFoundError("staff member");
    await this.keep(ctx, [await this.list(ctx, p)], []);
  }

  private assertPlatform(ctx: KernelContext): void {
    if (ctx.scope !== "platform" || ctx.tenantId !== PLATFORM_TENANT_ID)
      throw new IpbError("IPB-SEC-005", { detail: "staff keys are read in the platform context" });
  }

  private async list(ctx: KernelContext, p: Person): Promise<Listed> {
    if (!this.o.identity.passkeysOf)
      throw new IpbError("IPB-PORT-001", {
        detail: "the IDENTITY adapter cannot list passkeys",
        meta: { reason: "unsupported" },
      });
    if (!p.idp_subject) throw new NotFoundError("identity provider account");
    // The database's time before the listing: `person` drops a listing older than one already kept.
    const at = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (await tx.query<{ at: string }>("select clock_timestamp()::text as at")).rows[0],
    );
    return {
      id: p.id,
      at: (at as { at: string }).at,
      keys: await this.o.identity.passkeysOf(PLATFORM_TENANT_ID, p.idp_subject),
    };
  }

  private keep(
    ctx: KernelContext,
    people: readonly Listed[],
    unread: string[],
  ): Promise<StaffKeysResult> {
    const action = "security.staff_key.read";
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const out: StaffKeysResult = {
          people: people.length,
          added: 0,
          announced: 0,
          removed: 0,
          unread,
        };
        for (const p of people) {
          const r = await this.person(tx, p);
          out.added += r.added;
          out.announced += r.announced;
          out.removed += r.removed;
        }
        await this.o.audit.record(tx, {
          action,
          resourceType: "staff_key",
          resourceId:
            people.length === 1 ? (people[0]?.id ?? PLATFORM_TENANT_ID) : PLATFORM_TENANT_ID,
          after: { ...out },
        });
        return out;
      },
      { action },
    );
  }

  private async person(tx: Tx, { id: userId, at, keys }: Listed) {
    // One reader of a person at a time: the row stays locked until the end. The job lists everybody
    // before it writes, so an elevation can have read this person later: then this listing is dropped.
    const read = await tx.query<{ again: boolean; since: Date }>(
      `insert into tenancy.staff_key_read (tenant_id, user_id, last_read_at) values ($1, $2, $3)
         on conflict (tenant_id, user_id) do update set last_read_at = excluded.last_read_at
           where staff_key_read.last_read_at <= excluded.last_read_at
       returning first_read_at < now() as again,
         least(first_read_at, (select min(r.first_read_at) from tenancy.staff_key_read r)) as since`,
      [PLATFORM_TENANT_ID, userId, at],
    );
    if (!read.rows[0]) return { added: 0, announced: 0, removed: 0 };
    const { again, since } = read.rows[0];
    const known = new Map(
      (
        await tx.query<{ key_id: string; removed_at: Date | null }>(
          "select key_id, removed_at from tenancy.staff_key where user_id = $1",
          [userId],
        )
      ).rows.map((r) => [r.key_id, r.removed_at]),
    );
    const listed = new Set(keys.map((k) => k.id));
    const gone = [...known]
      .filter(([id, removed]) => !removed && !listed.has(id))
      .map(([id]) => id);
    const fresh = keys.filter((k) => !known.has(k.id) || known.get(k.id));

    let announced = 0;
    for (const k of fresh) {
      const addedAt = k.createdAt ? new Date(k.createdAt) : new Date();
      await tx.query(
        `insert into tenancy.staff_key (tenant_id, user_id, key_id, kind, added_at)
           values ($1, $2, $3, $4, $5)
         on conflict (tenant_id, user_id, key_id) do update set removed_at = null`,
        [PLATFORM_TENANT_ID, userId, k.id, k.kind, addedAt],
      );
      // A key from before the watch began, on an account read for the first time, is kept in the
      // ledger and shown to approvers, but it is no news.
      const news = again || addedAt >= since;
      await this.record(tx, "security.staff_key.added", userId, {
        key_id: k.id,
        kind: k.kind,
        added_at: addedAt.toISOString(),
        announced: news,
      });
      if (!news) continue;
      announced += 1;
      await this.announce(tx, userId, k, addedAt);
    }
    if (gone.length > 0)
      await tx.query(
        "update tenancy.staff_key set removed_at = now() where user_id = $1 and key_id = any($2)",
        [userId, gone],
      );
    for (const id of gone)
      await this.record(tx, "security.staff_key.removed", userId, { key_id: id });
    return { added: fresh.length, announced, removed: gone.length };
  }

  private async announce(tx: Tx, userId: string, k: IdentityPasskey, addedAt: Date) {
    const to = await tx.query<{ id: string }>(
      `${ACTIVE_STAFF} and m.roles && $1::text[] and u.id <> $2 order by u.id`,
      [[...STAFF_KEY_NOTICE_ROLES], userId],
    );
    await this.o.outbox.publish(tx, "tenancy", {
      envelope: internalEvent({
        product: this.o.product,
        event: "StaffKeyAdded",
        tenantId: tx.ctx.tenantId,
        data: {
          user_id: userId,
          kind: k.kind,
          added_at: addedAt.toISOString(),
          recipient_ids: to.rows.map((r) => r.id),
        },
        actorId: tx.ctx.principal.id,
        ...(this.o.pseudonymKey ? { pseudonymKey: this.o.pseudonymKey } : {}),
      }),
    });
  }

  private record(tx: Tx, action: string, userId: string, after: Record<string, unknown>) {
    return this.o.audit.record(tx, {
      action,
      resourceType: "staff_key",
      resourceId: userId,
      after,
    });
  }
}
