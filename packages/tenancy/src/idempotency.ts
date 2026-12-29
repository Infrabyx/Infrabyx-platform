// Inbound idempotency (IPB-10-07, §10.4; Finbyx PR-FBX-10 item 4; R1-D-27). A product's POST or
// PATCH handler claims the client's `Idempotency-Key` inside the transaction that makes the change,
// with `idempotent(tx, request, work)`: the first request runs `work` and stores its status and body
// with the request's hash; an identical replay within the TTL returns the stored response
// (`replayed: true`); a replay with another body is refused (409 IPB-PORT-004); a key whose first
// request is still running is refused (409 IPB-API-011). The key, the hash and the response commit
// together with the change, so a request that fails stores nothing and may be retried.
//
// A key belongs to the principal that first used it (Udofin PR-UDF-033 (2); R1-D-48): another
// principal of the same tenant presenting it is refused, never served the stored response. The
// hash covers the route parameters when given (Finbyx PR-FBX-21 (2)), so one key cannot replay
// across two resources of one route template.
import { IpbError } from "@infrabyx/contracts/errors";
import { UUIDV7_REGEX } from "@infrabyx/contracts/events";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { UnheldRecords, type LegalHoldCheck } from "@infrabyx/contracts/legal-hold";
import { canonicalize, keptHash, keptHashes, sha256Hex, type ValueHasher } from "@infrabyx/crypto";

/** IPB-10 §10.4: responses are kept 24 hours at least (`int.api.idempotency_ttl_hours`). */
export const IDEMPOTENCY_TTL_FLOOR_HOURS = 24;

export interface IdempotencyRequest {
  /** The client's UUIDv7 key (`parseIdempotencyKey`). */
  key: string;
  /** Method and route template, e.g. `POST /v1/loans`. */
  route: string;
  /** `idempotencyRequestHash(method, route, body, { params })`. */
  requestHash: string;
  /** This request's `X-Request-Id`, returned to replays as `Idempotent-Original-Request-Id`. */
  requestId?: string;
}

export interface IdempotentResult<T> {
  status: number;
  body: T;
  replayed: boolean;
  /** The first request's id, on a replay. */
  originalRequestId?: string;
}

/** The header's value, or 400 IPB-API-010 when it is missing or not a UUIDv7. */
export function parseIdempotencyKey(value: string | undefined): string {
  const v = value?.trim().toLowerCase();
  if (!v || !UUIDV7_REGEX.test(v))
    throw new IpbError("IPB-API-010", { detail: "send an Idempotency-Key header with a UUIDv7" });
  return v;
}

/**
 * SHA-256 over the canonical method, route and body (key order does not matter), and the route's
 * parameters when there are any (`/v1/branches/:id/change` for two branches hashes differently;
 * PR-FBX-21 (2)). Without parameters the hash is the one earlier releases computed. It is a plain
 * hash: never store it as it is when a body can hold a value that can be guessed (PR-OH-44).
 */
export function idempotencyRequestHash(
  method: string,
  route: string,
  body: unknown,
  o: { params?: Readonly<Record<string, string>> } = {},
): string {
  const params = o.params && Object.keys(o.params).length ? { params: o.params } : {};
  return sha256Hex(
    canonicalize({ method: method.toUpperCase(), route, body: body ?? null, ...params }),
  );
}

interface Row {
  route: string;
  principal_id: string | null;
  request_hash: string;
  request_id: string | null;
  response_status: number;
  response_body: unknown;
  expired: boolean;
}

/**
 * Run `work` once per key: inside the caller's mutation transaction, before the change. The work's
 * own writes and ledger entries are the transaction's; this adds the key row, and on a replay a
 * ledger entry of its own.
 */
export async function idempotent<T>(
  tx: Tx,
  req: IdempotencyRequest,
  work: () => Promise<{ status: number; body: T }>,
  o: {
    /** Records each replay (`api.idempotency.replay`): the transaction writes nothing else then. */
    audit: AuditSink;
    ttlHours?: number;
    /**
     * Stores the request's hash under the tenant's key (PR-OH-44). Without it the plain hash is
     * stored, and whoever reads the table can find a phone number or PAN in the body by trying all.
     */
    hasher?: ValueHasher;
  },
): Promise<IdempotentResult<T>> {
  const key = parseIdempotencyKey(req.key);
  const ttl = Math.max(o.ttlHours ?? IDEMPOTENCY_TTL_FLOOR_HOURS, IDEMPOTENCY_TTL_FLOOR_HOURS);
  if (!/^[0-9a-f]{64}$/.test(req.requestHash)) throw new RangeError("requestHash is a SHA-256 hex");
  // One request per key at a time: a second one while the first runs is refused, not queued.
  const lock = await tx.query<{ ok: boolean }>(
    "select pg_try_advisory_xact_lock(hashtextextended($1, 0)) as ok",
    [`ipb-idem:${tx.ctx.tenantId}:${key}`],
  );
  if (!lock.rows[0]?.ok)
    throw new IpbError("IPB-API-011", {
      detail: "the first request with this key is still running",
    });
  const found = (
    await tx.query<Row>(
      `select route, principal_id, request_hash, request_id, response_status, response_body,
              expires_at < now() as expired
         from tenancy.idempotency_key where key = $1`,
      [key],
    )
  ).rows[0];
  if (found && !found.expired) {
    if (
      !keptHashes(o.hasher, tx.ctx.tenantId, req.requestHash).includes(found.request_hash) ||
      found.route !== req.route ||
      (found.principal_id !== null && found.principal_id !== tx.ctx.principal.id)
    )
      throw new IpbError("IPB-PORT-004", {
        detail: "this Idempotency-Key was used with another request",
      });
    await o.audit.record(tx, {
      action: "api.idempotency.replay",
      resourceType: "api.idempotency_key",
      resourceId: key,
      after: { route: req.route, status: found.response_status },
    });
    return {
      status: found.response_status,
      body: found.response_body as T,
      replayed: true,
      ...(found.request_id ? { originalRequestId: found.request_id } : {}),
    };
  }
  if (found) await tx.query("delete from tenancy.idempotency_key where key = $1", [key]);
  const out = await work();
  await tx.query(
    `insert into tenancy.idempotency_key
       (tenant_id, key, route, request_hash, request_id, response_status, response_body, expires_at,
        principal_id)
     values ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(hours => $8), $9)`,
    [
      tx.ctx.tenantId,
      key,
      req.route,
      keptHash(o.hasher, tx.ctx.tenantId, req.requestHash),
      req.requestId ?? null,
      out.status,
      out.body === undefined ? null : JSON.stringify(out.body),
      ttl,
      tx.ctx.principal.id,
    ],
  );
  return { ...out, replayed: false };
}

/**
 * The per-tenant expiry job (daily through `TenantSweep`): deletes expired keys in batches.
 * `retainDays` (Finbyx PR-FBX-23; default 0, as before) keeps the rows that many days after they
 * expire, as a log. An expired key is free for a new request either way, and that request replaces
 * the row.
 */
export class IdempotencyExpiry {
  constructor(
    private readonly o: {
      kernel: MutationKernel;
      audit: AuditSink;
      batch?: number;
      /** Whole days, 0 to 3650. */
      retainDays?: number;
      /**
       * Records that a legal hold keeps (PR-FBX-919): the job leaves them. A replay of a kept key is
       * free for a new request, which replaces the row, so keep the answers in your own tables too.
       */
      legalHoldCheck?: LegalHoldCheck;
    },
  ) {
    const d = o.retainDays ?? 0;
    if (!Number.isInteger(d) || d < 0 || d > 3650)
      throw new RangeError("retainDays is a whole number of days, 0 to 3650");
  }

  async purgeTenant(ctx: KernelContext): Promise<number> {
    const batch = Math.min(this.o.batch ?? 1000, 10_000);
    const check = this.o.legalHoldCheck;
    const unheld =
      check &&
      new UnheldRecords(check, {
        tenantId: ctx.tenantId,
        resourceType: "tenancy.idempotency_key",
      });
    let total = 0;
    for (;;) {
      const n = await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          const before = unheld?.held ?? 0;
          const free = await unheld?.pick(tx, batch, async (exclude, size) =>
            (
              await tx.query<{ key: string; principal_id: string | null }>(
                `select key, principal_id from tenancy.idempotency_key
                  where expires_at < now() - make_interval(days => $2) and key <> all($3::uuid[])
                  order by expires_at, key limit $1`,
                [size, this.o.retainDays ?? 0, exclude],
              )
            ).rows.map((x) => ({ id: x.key, subjectRefs: x.principal_id ? [x.principal_id] : [] })),
          );
          const r = await tx.query<{ key: string }>(
            `delete from tenancy.idempotency_key where key in (
               select key from tenancy.idempotency_key where expires_at < now() - make_interval(days => $2)
                  and ($3::uuid[] is null or key = any($3::uuid[]))
                order by expires_at limit $1)
             returning key`,
            [batch, this.o.retainDays ?? 0, free ?? null],
          );
          await this.o.audit.record(tx, {
            action: "api.idempotency.expire",
            resourceType: "api.idempotency_key",
            resourceId: "expired",
            after: {
              deleted: r.rows.length,
              ...(this.o.retainDays ? { retain_days: this.o.retainDays } : {}),
              ...(unheld ? { held: unheld.held - before } : {}),
            },
          });
          return r.rows.length;
        },
        { action: "api.idempotency.expire" },
      );
      total += n;
      if (n < batch) return total;
    }
  }

  sweep(sweep: { run<T>(job: (ctx: KernelContext) => Promise<T>): Promise<unknown> }) {
    return sweep.run((ctx) => this.purgeTenant(ctx));
  }
}
