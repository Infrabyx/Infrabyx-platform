// Tenant feed pseudonyms (Finbyx PR-FBX-90; batch 63 decisions 4 to 8, approved by the owner on
// 12 Dec 2026; R1-D-436; Ecosystem Spec §6.22). A pseudonym is
//   ps_<epoch>_<base64url(HMAC-SHA256(tenant feed key of <epoch>, utf8(internal id)))>
// The tenant feed key is a MAC key held in the KMS (`KmsPort.mac`): it never leaves the KMS, and
// the platform keeps only its key id per epoch (`tenancy.feed_key`, tenancy 0038). Pseudonyms are
// one-way: whoever holds one cannot reverse it. The producing product resolves its own by
// recomputing `pseudonymOf` for its internal ids under the epoch the pseudonym names; the platform
// keeps no table from pseudonym to id.
//   * Epochs start at 1 (decision 8). A rotation makes a new KMS key and the next epoch and retires
//     the current one, which is kept, so its pseudonyms still resolve (decision 7).
//   * A rotation, and the first epoch, is an R3 maker-checker request (ORG_OWNER or ORG_ADMIN; the
//     checker is never the maker), raised by the product when `rotationDue` says a year has passed;
//     never automatic (decision 5). It is applied once approved: the KMS key is made, then the
//     approval is used and the epoch written in one ledgered transaction.
//   * Bring-your-own-key: a MAC key the tenant made in its own KMS account, registered by key id
//     under the same R3 request, accepted only once a MAC probe with it succeeds; the platform never
//     imports key material (decision 6).
//   * One KMS call per distinct id: `pseudonymsOf` MACs a batch once per id, cached for that call
//     only (decision 4).
import { IpbError } from "@infrabyx/contracts/errors";
import { RISK_PSEUDONYM } from "@infrabyx/contracts/events";
import type { AuditSink, KernelContext, MutationKernel } from "@infrabyx/contracts/kernel";
import type { KmsPort } from "@infrabyx/contracts/ports";
import { toBase64Url } from "@infrabyx/crypto";
import type { ApprovalRecord, ApprovalsEngine } from "./approvals/engine.js";
import { ConflictError, NotFoundError } from "./errors.js";

export const FEED_KEY_ROTATE_ACTION = "tenancy.feed_key.rotate";
export const FEED_KEY_BYOK_ACTION = "tenancy.feed_key.register_byok";
/** Who may raise, decide and apply a feed key change; a checker is never the maker (IPB-SEC-007). */
export const FEED_KEY_ROLES: readonly string[] = ["ORG_OWNER", "ORG_ADMIN"];
/** An approved change not applied within this many days is refused; raise it again. */
export const FEED_KEY_APPLY_WITHIN_DAYS = 7;
/** A rotation is due this long after the current epoch began (decision 5). */
export const FEED_KEY_ROTATION_DAYS = 365;
/** The message a BYOK key must MAC before it is accepted. */
const PROBE = new TextEncoder().encode("ipb-feed-key-probe");
/** An internal id: 1 to 256 characters, no control characters. */
const INTERNAL_ID = /^[^\p{Cc}]{1,256}$/u;
const KEY_ID = /^[\x21-\x7e]{1,512}$/;

export interface FeedPseudonymsOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** The KMS holding the tenant feed keys; it must offer `mac` and `createTenantMacKey`. */
  kms: KmsPort;
  /** Every feed key change goes through it; without it no epoch can be made. */
  approvals?: ApprovalsEngine;
  now?: () => Date;
}

export interface FeedPseudonym {
  epoch: number;
  pseudonym: string;
}

export interface FeedKeyEpoch {
  epoch: number;
  source: "PLATFORM" | "BYOK";
  createdAt: Date;
  retiredAt: Date | null;
}

interface EpochRow {
  epoch: number;
  key_id: string;
  source: "PLATFORM" | "BYOK";
  created_at: Date;
  retired_at: Date | null;
}

const refuse = (detail: string) => new IpbError("IPB-SEC-005", { detail });

export class FeedPseudonyms {
  private readonly now: () => Date;

  constructor(private readonly o: FeedPseudonymsOptions) {
    this.now = o.now ?? (() => new Date());
    for (const action of [FEED_KEY_ROTATE_ACTION, FEED_KEY_BYOK_ACTION])
      o.approvals?.register(action, { checkerRoles: FEED_KEY_ROLES, autoExecute: false });
  }

  /** The pseudonym of one internal id: under the current epoch, or under `epoch` to resolve. */
  async pseudonymOf(
    ctx: KernelContext,
    internalId: string,
    o: { epoch?: number } = {},
  ): Promise<FeedPseudonym> {
    const r = await this.pseudonymsOf(ctx, [internalId], o);
    return { epoch: r.epoch, pseudonym: r.pseudonyms.get(internalId)! };
  }

  /**
   * The pseudonyms of a batch of internal ids under one epoch: one KMS call per distinct id, the
   * results held for this call only. Reads only; not ledgered.
   */
  async pseudonymsOf(
    ctx: KernelContext,
    internalIds: readonly string[],
    o: { epoch?: number } = {},
  ): Promise<{ epoch: number; pseudonyms: Map<string, string> }> {
    const mac = this.o.kms.mac?.bind(this.o.kms);
    if (!mac)
      throw new IpbError("IPB-PORT-001", {
        detail: `KMS adapter ${this.o.kms.descriptor.adapter} cannot MAC`,
        meta: { reason: "unsupported" },
      });
    if (internalIds.length === 0 || internalIds.length > 10_000)
      throw new RangeError("1 to 10,000 internal ids");
    for (const id of internalIds)
      if (typeof id !== "string" || !INTERNAL_ID.test(id))
        throw new RangeError("an internal id is 1 to 256 characters without control characters");
    if (o.epoch !== undefined && (!Number.isInteger(o.epoch) || o.epoch < 1))
      throw new RangeError("an epoch is a whole number from 1");
    const row = await this.epochRow(ctx, o.epoch);
    const pseudonyms = new Map<string, string>();
    for (const id of internalIds) {
      if (pseudonyms.has(id)) continue;
      const p = `ps_${row.epoch}_${toBase64Url(await mac(row.key_id, new TextEncoder().encode(id)))}`;
      if (!RISK_PSEUDONYM.test(p))
        throw new IpbError("IPB-KMS-001", { detail: "the KMS answered a MAC of the wrong length" });
      pseudonyms.set(id, p);
    }
    return { epoch: row.epoch, pseudonyms };
  }

  /** The tenant's epochs, newest first; never the key ids. */
  async epochs(ctx: KernelContext): Promise<FeedKeyEpoch[]> {
    const r = await this.o.kernel.read(ctx, (tx) =>
      tx.query<EpochRow>(
        "select epoch, key_id, source, created_at, retired_at from tenancy.feed_key order by epoch desc",
      ),
    );
    return r.rows.map((x) => ({
      epoch: x.epoch,
      source: x.source,
      createdAt: x.created_at,
      retiredAt: x.retired_at,
    }));
  }

  /**
   * True when the tenant has no epoch yet, or its current one began `FEED_KEY_ROTATION_DAYS` ago
   * or more. The product's scheduler raises `requestRotation` then (decision 5).
   */
  async rotationDue(ctx: KernelContext, now: Date = this.now()): Promise<boolean> {
    const current = (await this.epochs(ctx)).find((e) => e.retiredAt === null);
    if (!current) return true;
    return now.getTime() - current.createdAt.getTime() >= FEED_KEY_ROTATION_DAYS * 86_400_000;
  }

  /** Raise a rotation (or the first epoch): an R3 request in the tenant, with a reason. */
  async requestRotation(ctx: KernelContext, reason: string): Promise<{ requestId: string }> {
    return this.raise(ctx, FEED_KEY_ROTATE_ACTION, { reason: checkReason(reason) });
  }

  /**
   * Raise the registration of the tenant's own MAC key (BYOK) as the next epoch: an R3 request.
   * The key must MAC already (a probe), and again when the approved request is applied.
   */
  async requestByok(
    ctx: KernelContext,
    keyId: string,
    reason: string,
  ): Promise<{ requestId: string }> {
    if (typeof keyId !== "string" || !KEY_ID.test(keyId))
      throw new RangeError("a key id is 1 to 512 printable characters");
    this.assertPinned(keyId);
    const why = checkReason(reason);
    await this.probe(keyId);
    return this.raise(ctx, FEED_KEY_BYOK_ACTION, { reason: why, key_id: keyId });
  }

  /** Approve or reject a raised change: ORG_OWNER or ORG_ADMIN, never the maker. */
  async decide(
    ctx: KernelContext,
    requestId: string,
    decision: "approve" | "reject",
    reason?: string,
  ): Promise<ApprovalRecord> {
    this.assertRole(ctx);
    return this.engine().decide(ctx, requestId, decision, reason);
  }

  /**
   * Apply an approved change once: the KMS key is made (a rotation) or probed (BYOK) first, then
   * in one ledgered transaction the approval is used, the current epoch retired and the next one
   * written. A request not approved is refused before any key is made.
   */
  async apply(ctx: KernelContext, requestId: string): Promise<{ epoch: number }> {
    this.assertRole(ctx);
    const engine = this.engine();
    const rec = await engine.get(ctx, requestId);
    if (rec.action !== FEED_KEY_ROTATE_ACTION && rec.action !== FEED_KEY_BYOK_ACTION)
      throw new NotFoundError("feed key request");
    if (rec.state !== "approved") throw new ConflictError(`approval ${requestId} is ${rec.state}`);
    if (
      rec.approvedAt &&
      this.now().getTime() - rec.approvedAt.getTime() > FEED_KEY_APPLY_WITHIN_DAYS * 86_400_000
    )
      throw new ConflictError(
        `approval ${requestId} was approved more than ${FEED_KEY_APPLY_WITHIN_DAYS} days ago; raise it again`,
      );
    // The checker approved "epoch N+1 replaces N": refuse before any key is made if N has moved.
    const approvedFrom = (rec.diff?.before as { epoch?: unknown } | null | undefined)?.epoch;
    const current = (await this.epochs(ctx)).find((e) => e.retiredAt === null)?.epoch ?? 0;
    if (approvedFrom !== current)
      throw new ConflictError(`approval ${requestId} was for another epoch than the current one`);
    // A rotation's key is made before the transaction, once the request is known to be approved;
    // a BYOK key id is in the approved payload, which only `consumeIn` returns, so it is probed
    // there.
    let keyId = "";
    if (rec.action === FEED_KEY_ROTATE_ACTION) {
      const make = this.o.kms.createTenantMacKey?.bind(this.o.kms);
      if (!make)
        throw new IpbError("IPB-PORT-001", {
          detail: `KMS adapter ${this.o.kms.descriptor.adapter} cannot make a MAC key`,
          meta: { reason: "unsupported" },
        });
      keyId = (await make(ctx.tenantId)).keyId;
    }
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        // One feed key change per tenant at a time.
        await tx.query("select pg_advisory_xact_lock(hashtext('tenancy.feed_key:' || $1))", [
          ctx.tenantId,
        ]);
        const { payload, record } = await engine.consumeIn(tx, requestId, rec.action);
        const source = rec.action === FEED_KEY_BYOK_ACTION ? "BYOK" : "PLATFORM";
        if (source === "BYOK") {
          const k = payload.key_id;
          if (typeof k !== "string" || !KEY_ID.test(k))
            throw refuse("the approval is for another change");
          await this.probe(k);
          keyId = k;
        }
        const cur = await tx.query<{ epoch: number }>(
          "select epoch from tenancy.feed_key order by epoch desc limit 1 for update",
        );
        const before = cur.rows[0]?.epoch ?? 0;
        if (payload.from_epoch !== before)
          throw new ConflictError(
            `approval ${requestId} was for another epoch than the current one`,
          );
        if (before > 0)
          await tx.query(
            "update tenancy.feed_key set retired_at = now() where tenant_id = $1 and retired_at is null",
            [ctx.tenantId],
          );
        const epoch = before + 1;
        try {
          await tx.query(
            `insert into tenancy.feed_key (tenant_id, epoch, key_id, source, request_id, created_by)
             values ($1, $2, $3, $4, $5, $6)`,
            [ctx.tenantId, epoch, keyId, source, record.id, ctx.principal.id],
          );
        } catch (e) {
          // `key_id` is unique across tenants: a key already some tenant's feed key is refused.
          if ((e as { code?: string }).code === "23505")
            throw new ConflictError("the key is already a feed key");
          throw e;
        }
        await this.o.audit.record(tx, {
          action: rec.action,
          resourceType: "feed_key",
          resourceId: `${ctx.tenantId}:${epoch}`,
          before: before > 0 ? { epoch: before } : null,
          after: { epoch, source, approval_request_id: record.id },
        });
        return { epoch };
      },
      { action: rec.action },
    );
  }

  // ------------------------------------------------------------------ helpers

  private async raise(
    ctx: KernelContext,
    action: string,
    payload: { reason: string; key_id?: string },
  ): Promise<{ requestId: string }> {
    this.assertRole(ctx);
    const engine = this.engine();
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const cur = await tx.query<{ epoch: number }>(
          "select epoch from tenancy.feed_key where retired_at is null",
        );
        const from = cur.rows[0]?.epoch ?? 0;
        const what =
          action === FEED_KEY_BYOK_ACTION
            ? "Register the tenant's own feed key"
            : "Rotate the feed key";
        const { id } = await engine.request(tx, {
          action,
          riskClass: "R3",
          payload: { tenant_id: ctx.tenantId, from_epoch: from, ...payload },
          summary: `${what}: epoch ${from + 1} replaces ${from || "none"}. ${payload.reason}`,
          diff: { before: { epoch: from }, after: { epoch: from + 1 } },
        });
        return { requestId: id };
      },
      { action: `${action}.request`, reason: payload.reason },
    );
  }

  private async epochRow(ctx: KernelContext, epoch?: number): Promise<EpochRow> {
    const r = await this.o.kernel.read(ctx, (tx) =>
      epoch === undefined
        ? tx.query<EpochRow>(
            "select epoch, key_id, source, created_at, retired_at from tenancy.feed_key where retired_at is null",
          )
        : tx.query<EpochRow>(
            "select epoch, key_id, source, created_at, retired_at from tenancy.feed_key where epoch = $1",
            [epoch],
          ),
    );
    if (!r.rows[0]) throw new NotFoundError(epoch === undefined ? "feed key" : "feed key epoch");
    return r.rows[0];
  }

  /** A BYOK key is accepted only if it MACs (the KMS refuses an unknown or wrong-use key). */
  private async probe(keyId: string): Promise<void> {
    const mac = this.o.kms.mac?.bind(this.o.kms);
    if (!mac)
      throw new IpbError("IPB-PORT-001", {
        detail: `KMS adapter ${this.o.kms.descriptor.adapter} cannot MAC`,
        meta: { reason: "unsupported" },
      });
    const out = await mac(keyId, PROBE);
    if (out.byteLength !== 32)
      throw new IpbError("IPB-KMS-001", { detail: "the key did not answer a 32-byte MAC" });
  }

  /**
   * A BYOK key id must name one key version for ever, so its pseudonyms never change within an
   * epoch: AWS KMS a key ARN (never an alias), Vault Transit `<name>:v<n>`, LocalKms `local:mac:`.
   */
  private assertPinned(keyId: string): void {
    const pinned: Record<string, RegExp> = {
      "aws-kms": /^arn:aws:kms:[a-z0-9-]+:\d{12}:key\/(mrk-[0-9a-f]{32}|[0-9a-f-]{36})$/,
      "vault-transit": /^[A-Za-z0-9_-]{1,128}:v[1-9][0-9]{0,8}$/,
      local: /^local:mac:/,
    };
    const re = pinned[this.o.kms.descriptor.adapter];
    if (/(^|:)alias\//.test(keyId) || (re && !re.test(keyId)))
      throw new IpbError("IPB-PORT-003", {
        detail: "a BYOK key id names one key version: a key ARN, or a Transit `<name>:v<n>`",
        meta: { reason: "key_not_pinned" },
      });
  }

  private engine(): ApprovalsEngine {
    if (!this.o.approvals)
      throw refuse("a feed key changes only under maker-checker (no approvals engine)");
    return this.o.approvals;
  }

  private assertRole(ctx: KernelContext): void {
    if (ctx.scope === "platform" || !FEED_KEY_ROLES.some((r) => ctx.principal.roles.includes(r)))
      throw refuse(
        `a feed key change is raised, decided and applied by ${FEED_KEY_ROLES.join(" or ")}`,
      );
  }
}

function checkReason(reason: string): string {
  const why = typeof reason === "string" ? reason.trim() : "";
  if (why.length < 10 || why.length > 500) throw new RangeError("a reason of 10 to 500 characters");
  return why;
}
