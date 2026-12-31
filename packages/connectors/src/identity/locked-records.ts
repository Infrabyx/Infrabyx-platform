// The record of a sign-in after "sign out everywhere", the removal of a device or the erasure of an account
// (the owner's decision of 31 December 2026 on #423; R1-D-817), only for a product that keeps these records
// for longer (PR-UDF-181). The record moves to `connectors.customer_sign_in_locked`, which PostgreSQL shows
// to nobody in ordinary work (connectors/0037), and `CustomerSignInRetention` deletes it when its days are
// over. A person opens it for a legal hold or an authority's written order, and each time is ledgered.
import { ConflictError } from "@infrabyx/tenancy";
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import {
  askLegalHolds,
  type LegalHoldCheck,
  type LegalHoldResource,
} from "@infrabyx/contracts/legal-hold";
import { sha256Hex } from "@infrabyx/crypto";
import { contactPerson } from "./common.js";

export const LOCKED_PLACE = "connectors.customer_sign_in_locked";
/** Hours after its end that the row of a code may stay whole; a longer time keeps the record alone. */
export const WHOLE_CHALLENGE_HOURS = 720;

/** Which records outlast the ways out: those for which the product has turned the longer time on. */
export interface KeptRecords {
  codes: boolean;
  browsers: boolean;
}
export const keptRecords = (s: {
  codeRecordHours: number;
  signedOutRecordDays: number;
}): KeptRecords => ({
  codes: s.codeRecordHours > WHOLE_CHALLENGE_HOURS,
  browsers: s.signedOutRecordDays > 0,
});

/** `insert` for the rows of `gone (tenant_id, user_id, jkt, ended_at)`. */
export const LOCK_BROWSERS = `insert into ${LOCKED_PLACE} (tenant_id, user_id, what, jkt, ended_at)
  select tenant_id, user_id, 'browser', jkt, ended_at from gone`;
/** The same for whole rows of `customer_otp_challenge`: what the check of the code needed stays behind. */
export const LOCK_CODES = `insert into ${LOCKED_PLACE}
    (tenant_id, user_id, what, jkt, ended_at, channel, purpose, kind, attempts, asked_at, used_at)
  select tenant_id, regexp_replace(user_id, '^factor(-hold)?:', ''), 'code', jkt, expires_at, channel,
         coalesce(idp_ref->>'purpose', substring(user_id from '^(factor(?:-hold)?):')), idp_ref->>'kind',
         attempts, created_at, consumed_at from gone`;

/** What a hold on such a record is called: as it was before it was locked. */
export const HELD_AS: Readonly<Record<LockedSignInRecord["what"], LegalHoldResource>> = {
  code: "connectors.customer_otp_challenge",
  browser: "connectors.customer_known_key",
};

export interface LockedSignInRecord {
  what: "code" | "browser";
  /** The thumbprint of the browser's key. */
  jkt: string;
  /** When the code ended, or the browser signed out. */
  endedAt: Date;
  lockedAt: Date;
  /** Of a code only. */
  code?: {
    channel: "sms" | "whatsapp" | "email";
    /** What it was for; absent for an ordinary sign-in. */
    purpose?: string;
    kind?: string;
    attempts: number;
    askedAt: Date;
    usedAt?: Date;
  };
}

export interface LockedSignInRecordsOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** The check of your clean-ups: `legal_hold` opens only what it names. */
  legalHoldCheck: LegalHoldCheck;
}

export interface OpenLockedRecords {
  /** The account's id. */
  userId: string;
  ground: "legal_hold" | "order";
  /** Where the hold or the written order is filed: 3 to 200 characters, no personal data. */
  reference: string;
  /** At most 1,000 (the default); `after` is the `next` of the page before. */
  limit?: number;
  after?: string;
}

const OPEN = "identity.customer.sign_in_record.open";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
interface Row {
  id: string;
  user_id: string;
  what: LockedSignInRecord["what"];
  jkt: string;
  ended_at: Date;
  locked_at: Date;
  channel: "sms" | "whatsapp" | "email" | null;
  purpose: string | null;
  kind: string | null;
  attempts: number | null;
  asked_at: Date | null;
  used_at: Date | null;
}
const view = (r: Row): LockedSignInRecord => ({
  what: r.what,
  jkt: r.jkt,
  endedAt: new Date(r.ended_at),
  lockedAt: new Date(r.locked_at),
  ...(r.what === "code"
    ? {
        code: {
          channel: r.channel!,
          ...(r.purpose ? { purpose: r.purpose } : {}),
          ...(r.kind ? { kind: r.kind } : {}),
          attempts: r.attempts!,
          askedAt: new Date(r.asked_at!),
          ...(r.used_at ? { usedAt: new Date(r.used_at) } : {}),
        },
      }
    : {}),
});

/**
 * The only way to read a locked record. Your product decides which of its people may call it, and shows it
 * on no ordinary page. A service or an agent is refused.
 */
export class LockedSignInRecords {
  constructor(private readonly o: LockedSignInRecordsOptions) {}

  async open(
    caller: KernelContext,
    q: OpenLockedRecords,
  ): Promise<{ records: LockedSignInRecord[]; next?: string }> {
    if (caller.principal.type !== "user")
      throw new IpbError("IPB-SEC-001", { detail: "only a person opens a locked record" });
    if (q.ground !== "legal_hold" && q.ground !== "order")
      throw new RangeError("the ground is `legal_hold` or `order`");
    const reference = typeof q.reference === "string" ? q.reference.trim() : "";
    if (reference.length < 3 || reference.length > 200 || /\p{Cc}/u.test(reference))
      throw new RangeError("the reference has 3 to 200 characters");
    if (typeof q.userId !== "string" || !q.userId || q.userId.length > 200)
      throw new RangeError("`userId` is the id of one account");
    const limit = q.limit ?? 1000;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
      throw new RangeError("limit is an integer from 1 to 1000");
    if (q.after !== undefined && !UUID.test(q.after)) throw new RangeError("`after` is a `next`");
    return this.o.kernel.mutate(
      caller,
      async (tx) => {
        const { rows } = await tx.query<Row>(
          `select * from ${LOCKED_PLACE}
            where tenant_id = $1 and user_id = any($2::text[]) and ($3::uuid is null or id > $3::uuid)
            order by id limit $4`,
          [caller.tenantId, [q.userId, contactPerson(q.userId)], q.after ?? null, limit],
        );
        const open = q.ground === "order" ? rows : await this.held(tx, caller.tenantId, rows);
        await this.o.audit.record(tx, {
          action: OPEN,
          resourceType: "identity.customer_account",
          resourceId: sha256Hex(`customer:${q.userId}`),
          after: { ground: q.ground, reference, count: open.length },
        });
        return {
          records: open.map(view),
          ...(rows.length === limit ? { next: rows.at(-1)!.id } : {}),
        };
      },
      { action: OPEN },
    );
  }

  private async held(tx: Tx, tenantId: string, rows: readonly Row[]): Promise<Row[]> {
    const ids = new Set<string>();
    for (const what of ["code", "browser"] as const) {
      const records = rows
        .filter((r) => r.what === what)
        .map((r) => ({ id: r.id, subjectRefs: [r.user_id] }));
      if (!records.length) continue;
      const q = { tenantId, resourceType: HELD_AS[what], records };
      for (const id of await askLegalHolds(this.o.legalHoldCheck, q, tx)) ids.add(id);
    }
    if (rows.length && !ids.size)
      throw new ConflictError("no legal hold covers these records: nothing is opened");
    return rows.filter((r) => ids.has(r.id));
  }
}
