// A tenant's client secret goes from its administrator straight into SECRETS (EquatorCl PR-EQ-025
// (3); R1-D-556; IPB-02-41). Staff invite; the ticket works once, for 15 minutes; the value is
// written to a path made for that ticket and is never read back, logged, audited or put in an event.
import { IdpAlias } from "@infrabyx/contracts";
import { PortError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel } from "@infrabyx/contracts/kernel";
import { isSecretRef, type SecretsPort } from "@infrabyx/contracts/ports";
import { randomBytes, sha256Hex, toBase64Url } from "@infrabyx/crypto";
import { customerRefused } from "./customer.js";
import { SECRET_HANDOVER_SEGMENT } from "./common.js";

const TICKET = /^([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{1,100})\.([A-Za-z0-9_-]{43})$/;
const TENANT = /^[A-Za-z0-9_-]{1,100}$/;
const VALUE = /^[\x20-\x7e]{1,4096}$/;
const ticketHash = (random: string) => sha256Hex(`ipb-secret-handover:${random}`);

export type SecretHandoverState = "waiting" | "stored" | "failed" | "expired";

type Q = {
  query<T = unknown>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[]; rowCount: number | null }>;
};

export class SecretHandover {
  private readonly ttl: number;

  constructor(
    private readonly o: {
      kernel: MutationKernel;
      audit: AuditSink;
      secrets: Pick<SecretsPort, "put" | "descriptor">;
      /** Where the paths begin, such as `secrets/prod/identity/keycloak`; no `/` at the end. */
      pathPrefix: string;
      /** The service context for a ticket's tenant. */
      context(tenantId: string): KernelContext;
      /** 60 to 3600; default 900. */
      ttlSeconds?: number;
    },
  ) {
    this.ttl = o.ttlSeconds ?? 900;
    if (!Number.isInteger(this.ttl) || this.ttl < 60 || this.ttl > 3600)
      throw new RangeError("ttlSeconds is a whole number from 60 to 3600");
  }

  /**
   * A ticket for one client secret of the caller's tenant. The product checks that the caller may
   * manage the tenant's identity providers. Give the ticket to the tenant's administrator over a
   * channel they are signed in to; the reference goes into the provider's settings, for a checker.
   */
  async invite(
    ctx: KernelContext,
    req: { alias: string },
  ): Promise<{ id: string; ticket: string; clientSecretRef: string; expiresAt: string }> {
    const alias = IdpAlias.parse(req.alias);
    if (!TENANT.test(ctx.tenantId)) throw new RangeError("the tenant id cannot be part of a path");
    const id = toBase64Url(randomBytes(16));
    const random = toBase64Url(randomBytes(32));
    const ref = `secret://${this.o.secrets.descriptor.adapter}/${this.path(ctx.tenantId, alias, id)}#client_secret`;
    if (!isSecretRef(ref)) throw new RangeError("pathPrefix does not make a SECRETS reference");
    const expiresAt = await this.o.kernel.mutate(
      ctx,
      async (raw) => {
        const tx = raw as unknown as Q;
        const r = await tx.query<{ expires_at: Date }>(
          `insert into connectors.secret_handover
             (id, tenant_id, alias, ticket_hash, secret_ref, created_by, expires_at)
           values ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7))
           returning expires_at`,
          [id, ctx.tenantId, alias, ticketHash(random), ref, ctx.principal.id, this.ttl],
        );
        await this.o.audit.record(raw, {
          action: "identity.secret_handover.invite",
          resourceType: "identity.secret_handover",
          resourceId: id,
          after: { alias, clientSecretRef: ref },
        });
        return new Date(r.rows[0]!.expires_at).toISOString();
      },
      { action: "identity.secret_handover.invite" },
    );
    return { id, ticket: `${id}.${ctx.tenantId}.${random}`, clientSecretRef: ref, expiresAt };
  }

  /**
   * Take the value for a ticket. The ticket is spent first: if SECRETS then fails, ask for a new
   * one. The answer names the reference, never the value. Mount it on a route that takes the ticket
   * and the value and nothing else, and keep the body out of your request log.
   */
  async accept(ticket: string, value: string): Promise<{ clientSecretRef: string }> {
    if (typeof value !== "string" || !VALUE.test(value) || value.trim() !== value)
      throw customerRefused(
        "value",
        "the secret is 1 to 4096 printable characters, without a space at either end",
      );
    const m = TICKET.exec(ticket);
    if (!m) throw this.spent();
    const [, id, tenantId, random] = m as unknown as [string, string, string, string];
    const ctx = this.o.context(tenantId);
    // Looked up first: a guessed ticket writes nothing, so nobody can fill a tenant's audit ledger.
    const known = await this.o.kernel.read(ctx, (raw) =>
      (raw as unknown as Q).query(
        `select 1 from connectors.secret_handover
          where id = $1 and tenant_id = $2 and ticket_hash = $3
            and claimed_at is null and expires_at > now()`,
        [id, tenantId, ticketHash(random)],
      ),
    );
    if (!known.rows[0]) throw this.spent();
    const row = await this.o.kernel.mutate(
      ctx,
      async (raw) => {
        const r = await (raw as unknown as Q).query<{ alias: string; secret_ref: string }>(
          `update connectors.secret_handover set claimed_at = now()
            where id = $1 and tenant_id = $2 and ticket_hash = $3
              and claimed_at is null and expires_at > now()
            returning alias, secret_ref`,
          [id, tenantId, ticketHash(random)],
        );
        await this.o.audit.record(raw, {
          action: "identity.secret_handover.claim",
          resourceType: "identity.secret_handover",
          resourceId: id,
          // False when another use of the same ticket came first.
          after: { claimed: r.rows[0] !== undefined },
        });
        return r.rows[0];
      },
      { action: "identity.secret_handover.claim" },
    );
    if (!row) throw this.spent();
    try {
      await this.o.secrets.put(this.path(tenantId, row.alias, id), value, {
        dataClass: "SECRET",
        owner: tenantId,
      });
    } catch (e) {
      // The adapter's own error is not passed on: it may quote what it was sent.
      throw new PortError(
        e instanceof PortError ? (e.code as "IPB-PORT-002") : "IPB-PORT-002",
        "SECRETS",
        {
          adapter: this.o.secrets.descriptor.adapter,
          detail: "the secret was not stored; ask for a new ticket",
          meta: { reason: "not_stored" },
        },
      );
    }
    await this.o.kernel.mutate(
      ctx,
      async (raw) => {
        await (raw as unknown as Q).query(
          "update connectors.secret_handover set stored_at = now() where id = $1 and tenant_id = $2",
          [id, tenantId],
        );
        await this.o.audit.record(raw, {
          action: "identity.secret_handover.store",
          resourceType: "identity.secret_handover",
          resourceId: id,
          after: { alias: row.alias, clientSecretRef: row.secret_ref },
        });
      },
      { action: "identity.secret_handover.store" },
    );
    return { clientSecretRef: row.secret_ref };
  }

  /** How far an invitation of the caller's tenant is, for the page that waits for it. */
  async state(ctx: KernelContext, id: string): Promise<SecretHandoverState | undefined> {
    return this.o.kernel.read(ctx, async (raw) => {
      const r = await (raw as unknown as Q).query<{ state: SecretHandoverState }>(
        `select case when stored_at is not null then 'stored'
                     when claimed_at is not null and claimed_at < now() - interval '2 minutes' then 'failed'
                     when claimed_at is null and expires_at <= now() then 'expired'
                     else 'waiting' end as state
           from connectors.secret_handover where id = $1 and tenant_id = $2`,
        [id, ctx.tenantId],
      );
      return r.rows[0]?.state;
    });
  }

  private path(tenantId: string, alias: string, id: string): string {
    return `${this.o.pathPrefix}/${SECRET_HANDOVER_SEGMENT}/${tenantId}/${alias}/${id}`;
  }

  /** One answer for an unknown, wrong, used and expired ticket. */
  private spent() {
    return customerRefused("ticket", "this link was used or has expired; ask for a new one");
  }
}
