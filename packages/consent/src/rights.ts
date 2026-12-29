// What people ask about their own data (Equator PR-EQ-026 (1); owner's approval of 24 Dec 2026, #345;
// R1-D-587; DPDP Act 2023 ss. 11 to 14): access, correction, erasure, a nominee, a grievance. One
// register and one desk for every product; the model is EquatorCl's `privacy/requests.ts`.
//
// - Nothing here deletes, corrects or sends anything. An erasure is closed as done only with the
//   reference of the product's own approved erasure, by somebody who did not approve it.
// - Two dates: the outer one never moves; the tenant's own stands still while the person has a
//   question to answer. Both come from settings, and the outer one can only be shortened.
// - A person has one open request of a kind: what they add joins it.
// - Every word is sealed with the tenant's field key. The ledger, the events and the inbox carry ids
//   and kinds only.
// - Only a named person with a desk role answers, never about themself, and never an agent. With
//   nobody in such a role, every organisation owner gets the reminder.
import { readSetting, type ExplainedSetting } from "@infrabyx/contracts/setting-read";
import type {
  AuditSink,
  HumanQueue,
  KernelContext,
  MutationKernel,
  OutboxWriter,
  Tx,
} from "@infrabyx/contracts/kernel";
import { holdsAadhaarLike } from "@infrabyx/contracts/aadhaar";
import { IpbError } from "@infrabyx/contracts/errors";
import {
  CONSENT_EVENTS,
  RIGHTS_OUTCOMES,
  RIGHTS_REQUEST_KINDS,
  RightsRequestClosedData,
  RightsRequestReceivedData,
  type RightsOutcome,
  type RightsRequestKind,
} from "@infrabyx/contracts/events";
import type { KmsPort } from "@infrabyx/contracts/ports";
import { internalEvent } from "@infrabyx/config/events";
import { newId } from "@infrabyx/crypto";
import {
  ConflictError,
  NotFoundError,
  fieldCryptoForTenant,
  principalUserId,
  type FieldCrypto,
  type TenantFieldCrypto,
} from "@infrabyx/tenancy";

export const RIGHTS_REFUSAL_REASONS = [
  "pending_dispute",
  "legal_obligation",
  "legal_hold",
  "other_people",
  "no_such_data",
  "not_a_right",
] as const;
export type RightsRefusalReason = (typeof RIGHTS_REFUSAL_REASONS)[number];

/** DPDP Rules 2025 r. 14(3) names 90 days for a grievance; used for every kind, as the stricter choice. */
export const RIGHTS_OUTER_DAYS = 90;
export const RIGHTS_ANSWER_DAYS = 30;
/** Settings with the two dates (`@infrabyx/config`). */
export const RIGHTS_SETTINGS = {
  answerDays: "priv.requests.answer_days",
  outerDays: "priv.requests.outer_days",
} as const;
/** The desk is reminded this long before the tenant's own date, */
export const RIGHTS_REMIND_DAYS = 7;
/** and this long before the outer date, whether or not a question is waiting. */
export const RIGHTS_PINNED_DAYS = 5;
/** After the reply, the summary can be fetched for this long. */
export const RIGHTS_SUMMARY_DAYS = 7;
/** An end to flooding; the desk can still reply. */
export const RIGHTS_MAX_ENTRIES = 100;
export const RIGHTS_TEXT_MAX = 4000;
export const RIGHTS_QUEUE_LIMIT = 200;
/** Who is told when nobody holds a desk role. */
export const RIGHTS_FALLBACK_ROLE = "ORG_OWNER";

export const RIGHTS_ACTIONS = {
  receive: "consent.rights.receive",
  add: "consent.rights.add",
  answer: "consent.rights.answer",
  withdraw: "consent.rights.withdraw",
  view: "consent.rights.view",
  ask: "consent.rights.ask",
  close: "consent.rights.close",
  remind: "consent.rights.remind",
  summary: "consent.rights.summary",
  import: "consent.rights.import",
} as const;

const MODULE = "consent";
const FINAL_DATE = "The final date of a data request is near";
const ENTRY_TABLE = "consent.rights_entry";
const DAY = 86_400_000;
const REQUEST_ID = /^rrq_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
const REF = /^[A-Za-z0-9_.:-]{1,120}$/;
const PART_KEY = /^[a-z][a-z0-9_.]{0,59}$/;

export interface RightsNominee {
  name: string;
  relationship: string;
  contact: string;
}
export interface RightsRequestInput {
  kind: RightsRequestKind;
  /** What the person says; needed for a correction and a grievance (10 characters or more). */
  text: string | null;
  /** For a nomination, and only then. */
  nominee?: RightsNominee | null;
  /** They signed in with a one-time code only: the reply carries the answer, there is no summary. */
  codeOnly?: boolean;
}
export type RightsEntryKind = "request" | "question" | "answer" | "reply";
export interface RightsEntry {
  kind: RightsEntryKind;
  at: string;
  text: string | null;
  nominee: RightsNominee | null;
}
export interface RightsRequest {
  id: string;
  kind: RightsRequestKind;
  status: "open" | "waiting" | "closed";
  outcome: RightsOutcome | "withdrawn" | null;
  reason: RightsRefusalReason | null;
  createdAt: string;
  codeOnly: boolean;
  /** The tenant means to answer by this date, */
  dueAt: string;
  /** and must by this one. */
  outerDueAt: string;
  closedAt: string | null;
  /** An access request that was granted: until when the summary can be fetched. */
  summaryUntil: string | null;
  version: number;
}
export interface RightsRequestDetail extends RightsRequest {
  entries: RightsEntry[];
}
export interface RightsQueueItem extends RightsRequest {
  /** The end of the person's reference: the queue names nobody. */
  person: string;
  overdue: boolean;
  /** The outer date is within `RIGHTS_PINNED_DAYS`. */
  pinned: boolean;
  /** The caller's own request, which somebody else answers. */
  own: boolean;
}

/** One module's share of the summary of a person's data. */
export interface RightsSummaryPart {
  /** `kyc`, `payments.orders`: shown to the desk and stored when the part is released. */
  key: string;
  /** The data may identify other people: the desk reads the part, and releases it with the reply. */
  review?: boolean;
  /** Runs in a read transaction of its own, in the tenant's context. */
  load: (tx: Tx, personRef: string) => Promise<unknown>;
}
export interface RightsSummary {
  requestId: string;
  preparedAt: string;
  /** False when a part failed or is held back, or the request was partly fulfilled. */
  complete: boolean;
  parts: Array<{ key: string; state: "ok" | "failed" | "held"; data?: unknown }>;
}

/** The product's own approved erasure, looked up by its reference. */
export interface RightsErasure {
  /** The person whose data it erased, by the reference this register uses. */
  personRef: string;
  /** Who approved it: at least one person, by user id. */
  approvedBy: readonly string[];
  /** Null while it has not been carried out. */
  completedAt: Date | null;
}

/** What the register needs of the Work Inbox (`InboxService`). */
export interface RightsInbox extends HumanQueue {
  resolveFor(tx: Tx, productModule: string, recordRef: string, resolution: string): Promise<number>;
}
type TimerKind = `${string}.${string}.${string}`;
/** What it needs of the timers (`WorkflowTimers`). */
export interface RightsTimers {
  on(
    kind: TimerKind,
    handler: (ctx: KernelContext, t: { ref: string }) => Promise<"done" | "stale">,
  ): unknown;
  schedule(tx: Tx, kind: TimerKind, ref: string, at: Date): Promise<void>;
  cancel(tx: Tx, ref: string, kinds: readonly TimerKind[]): Promise<void>;
}

export interface RightsRequestsOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  inbox: RightsInbox;
  timers: RightsTimers;
  kms: KmsPort;
  /**
   * The field encryption for a transaction, for tenants with a key of their own:
   * `tenantKeys.cryptoIn` (PR-FBX-917). Without it the platform's key for the tenant is used.
   */
  cryptoIn?: (tx: Tx) => Promise<FieldCrypto>;
  /** Two to four letters (`EQR`): the events' product and the timers' prefix. */
  product: string;
  outbox?: OutboxWriter;
  settings?: {
    get(ctx: KernelContext, key: string): Promise<unknown>;
    /** Used in place of `get` where it is given. A wrapper hands it on: see `SettingSource`. */
    explain?(ctx: KernelContext, key: string): Promise<ExplainedSetting>;
  };
  /** Who answers, e.g. `["ORG_DPO"]`. The caller must be a named person who holds one of them. */
  deskRoles: readonly string[];
  /**
   * Whether an active person other than `exceptPersonRef` holds a desk role now. By default the
   * tenant's memberships and named functions are read; name it when roles live elsewhere.
   */
  deskAppointed?: (tx: Tx, exceptPersonRef: string) => Promise<boolean>;
  /** Throws unless the person signed in recently with enough assurance; called for the summary. */
  assertStepUp: (ctx: KernelContext) => Promise<void> | void;
  /** The reference people are known by here. Default: their user id, else the principal id. */
  personRef?: (tx: Tx) => Promise<string> | string;
  /** For staff who are customers under another reference: whether the caller is this person. */
  isSelf?: (tx: Tx, personRef: string) => Promise<boolean> | boolean;
  /** The approved erasure behind a reference, or null. Without it no erasure is closed as done. */
  erasure?: (tx: Tx, ref: string) => Promise<RightsErasure | null>;
  parts?: readonly RightsSummaryPart[];
  /** Where the inbox items lead. */
  links?: { desk?: (id: string) => string; person?: (id: string) => string };
  now?: () => Date;
}

/** An open request copied from a product's own register, with its dates unchanged. */
export interface RightsImport {
  /** The request's id in the old register; a second import of it changes nothing. */
  sourceRef: string;
  personRef: string;
  kind: RightsRequestKind;
  codeOnly?: boolean;
  createdAt: Date;
  outerDueAt: Date;
  dueAt: Date;
  /** Since when a question has waited for the person, or null. */
  waitingSince: Date | null;
  /** In order, opened from the old register: they are sealed again here. */
  entries: ReadonlyArray<{
    kind: Exclude<RightsEntryKind, "reply">;
    authorRef: string;
    at: Date;
    text: string | null;
    nominee?: RightsNominee | null;
  }>;
}

interface Row {
  id: string;
  person_ref: string;
  kind: RightsRequestKind;
  status: RightsRequest["status"];
  code_only: boolean;
  created_at: Date;
  outer_due_at: Date;
  own_due_at: Date;
  waiting_since: Date | null;
  outcome: RightsRequest["outcome"];
  reason: RightsRefusalReason | null;
  released_parts: string[];
  closed_at: Date | null;
  version: number;
}
const COLUMNS = `id, person_ref, kind, status, code_only, created_at, outer_due_at, own_due_at,
  waiting_since, outcome, reason, released_parts, closed_at, version`;
interface Body {
  text: string | null;
  nominee: RightsNominee | null;
}

const invalid = (field: string, detail: string) =>
  new IpbError("IPB-CMS-001", { detail, meta: { field } });

export class RightsRequests {
  private readonly crypto = new Map<string, TenantFieldCrypto>();
  private readonly dueTimer: TimerKind;
  private readonly outerTimer: TimerKind;
  private readonly parts: readonly RightsSummaryPart[];

  constructor(private readonly o: RightsRequestsOptions) {
    if (!/^[A-Za-z]{2,4}$/.test(o.product))
      throw new RangeError("the product is its code of two to four letters");
    if (!o.deskRoles.length) throw new RangeError("name the roles that answer data requests");
    this.parts = o.parts ?? [];
    const keys = this.parts.map((p) => p.key);
    if (
      keys.some((k) => !PART_KEY.test(k)) ||
      new Set(keys).size !== keys.length ||
      keys.length > 100
    )
      throw new RangeError("summary parts have distinct lower-case keys, at most 100");
    const code = o.product.toLowerCase();
    this.dueTimer = `${code}.rights.due`;
    this.outerTimer = `${code}.rights.outer`;
    o.timers.on(this.dueTimer, (ctx, t) => this.remind(ctx, t.ref, false));
    o.timers.on(this.outerTimer, (ctx, t) => this.remind(ctx, t.ref, true));
  }

  private now(): Date {
    return this.o.now?.() ?? new Date();
  }

  private async sealed(tx: Tx): Promise<FieldCrypto> {
    if (this.o.cryptoIn) return this.o.cryptoIn(tx);
    const { tenantId } = tx.ctx;
    let c = this.crypto.get(tenantId);
    if (!c) {
      c = fieldCryptoForTenant(this.o.kms, tenantId);
      this.crypto.set(tenantId, c);
    }
    return c;
  }

  private async days(ctx: KernelContext): Promise<{ answer: number; outer: number }> {
    const read = async (key: string, fallback: number) => {
      const is = (v: unknown): v is number =>
        Number.isInteger(v) && (v as number) >= 1 && (v as number) <= RIGHTS_OUTER_DAYS;
      return (await readSetting(this.o.settings, ctx, key, { is })) ?? fallback;
    };
    const outer = await read(RIGHTS_SETTINGS.outerDays, RIGHTS_OUTER_DAYS);
    return {
      answer: Math.min(await read(RIGHTS_SETTINGS.answerDays, RIGHTS_ANSWER_DAYS), outer),
      outer,
    };
  }

  private async self(tx: Tx): Promise<string> {
    if (this.o.personRef) return this.o.personRef(tx);
    return (await principalUserId(tx)) ?? tx.ctx.principal.id;
  }

  /**
   * Every reference one person may be stored under here: a token without `uid` gives the identity
   * provider's subject where a later one gives the user id, so neither alone says who somebody is.
   */
  private async aliases(tx: Tx, refs: readonly string[]): Promise<string[]> {
    const r = await tx.query<{ id: string; idp_subject: string | null }>(
      `select id, idp_subject from tenancy."user" where id = any($1) or idp_subject = any($1)`,
      [[...refs]],
    );
    return [...new Set([...refs, ...r.rows.flatMap((u) => [u.id, u.idp_subject ?? u.id])])];
  }

  private async selfRefs(tx: Tx): Promise<string[]> {
    const p = tx.ctx.principal;
    return this.aliases(tx, [p.id, ...(p.subject ? [p.subject] : []), await this.self(tx)]);
  }

  private async samePerson(tx: Tx, a: string, b: string): Promise<boolean> {
    const of = await this.aliases(tx, [a]);
    return (await this.aliases(tx, [b])).some((x) => of.includes(x));
  }

  private async isSelf(tx: Tx, personRef: string): Promise<boolean> {
    const mine = await this.selfRefs(tx);
    if ((await this.aliases(tx, [personRef])).some((x) => mine.includes(x))) return true;
    return (await this.o.isSelf?.(tx, personRef)) === true;
  }

  private assertDesk(ctx: KernelContext): void {
    if (ctx.principal.type !== "user")
      throw new IpbError("IPB-SEC-004", { detail: "only a named person answers a data request" });
    if (!ctx.principal.roles.some((r) => this.o.deskRoles.includes(r)))
      throw new IpbError("IPB-UX-011", { detail: `needs ${this.o.deskRoles.join(" or ")}` });
  }

  private assertPerson(ctx: KernelContext): void {
    if (ctx.principal.type !== "user")
      throw new IpbError("IPB-SEC-004", { detail: "only a person asks about their own data" });
  }

  private view(r: Row): RightsRequest {
    return {
      id: r.id,
      kind: r.kind,
      status: r.status,
      outcome: r.outcome,
      reason: r.reason,
      createdAt: r.created_at.toISOString(),
      codeOnly: r.code_only,
      dueAt: r.own_due_at.toISOString(),
      outerDueAt: r.outer_due_at.toISOString(),
      closedAt: r.closed_at?.toISOString() ?? null,
      summaryUntil: this.summaryUntil(r)?.toISOString() ?? null,
      version: r.version,
    };
  }

  private summaryUntil(r: Row): Date | null {
    if (r.kind !== "access" || r.code_only || !r.closed_at) return null;
    if (r.outcome !== "fulfilled" && r.outcome !== "partly_fulfilled") return null;
    const until = new Date(r.closed_at.getTime() + RIGHTS_SUMMARY_DAYS * DAY);
    return until > this.now() ? until : null;
  }

  private async record(tx: Tx, action: string, id: string, after: Record<string, unknown>) {
    await this.o.audit.record(tx, {
      action,
      resourceType: "rights_request",
      resourceId: id,
      after,
    });
  }

  private checked(
    field: string,
    raw: string | null | undefined,
    min: number,
    max = RIGHTS_TEXT_MAX,
  ) {
    const text = raw?.trim() ?? "";
    if (text.length < min || text.length > max)
      throw invalid(field, `write ${String(min)} to ${String(max)} characters`);
    // A mobile number with its country code is as long as an Aadhaar number.
    if (holdsAadhaarLike(text.replace(/\+91[ -]?/g, "")))
      throw invalid(field, "leave out the Aadhaar number");
    return text;
  }

  private body(i: RightsRequestInput): Body {
    if (!RIGHTS_REQUEST_KINDS.includes(i.kind)) throw invalid("kind", "an unknown kind of request");
    const needsText = i.kind === "correction" || i.kind === "grievance";
    const text = this.checked("text", i.text, needsText ? 10 : 0) || null;
    const n = i.nominee ?? null;
    if ((i.kind === "nomination") !== (n !== null))
      throw invalid("nominee", "name the person you nominate, and only then");
    if (!n) return { text, nominee: null };
    return {
      text,
      nominee: {
        name: this.checked("nominee.name", n.name, 1, 200),
        relationship: this.checked("nominee.relationship", n.relationship, 1, 100),
        contact: this.checked("nominee.contact", n.contact, 3, 200),
      },
    };
  }

  private async addEntry(
    tx: Tx,
    requestId: string,
    kind: RightsEntryKind,
    body: Body,
    from: { ref: string; at: Date } = { ref: tx.ctx.principal.id, at: this.now() },
  ): Promise<void> {
    const id = newId("rre");
    const s = await (
      await this.sealed(tx)
    ).encryptField(tx.ctx.tenantId, "CONFIDENTIAL", JSON.stringify(body), {
      table: ENTRY_TABLE,
      column: "body_enc",
      rowId: id,
    });
    // The request row is locked or new, so the next number is free.
    const n = await tx.query<{ n: number }>(
      "select coalesce(max(seq), 0)::int + 1 as n from consent.rights_entry where request_id = $1",
      [requestId],
    );
    const seq = n.rows[0]?.n ?? 1;
    if (seq > RIGHTS_MAX_ENTRIES && kind !== "reply")
      throw new ConflictError("this request is full; wait for the reply");
    await tx.query(
      `insert into consent.rights_entry
         (id, tenant_id, request_id, seq, kind, author_ref, body_enc, body_key_id, body_alg, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        id,
        tx.ctx.tenantId,
        requestId,
        seq,
        kind,
        from.ref,
        Buffer.from(s.enc),
        s.keyId,
        s.alg,
        from.at,
      ],
    );
  }

  private async entries(tx: Tx, requestId: string): Promise<RightsEntry[]> {
    const r = await tx.query<{
      id: string;
      kind: RightsEntryKind;
      body_enc: Buffer;
      body_key_id: string;
      created_at: Date;
    }>(
      `select id, kind, body_enc, body_key_id, created_at from consent.rights_entry
        where request_id = $1 order by seq`,
      [requestId],
    );
    const crypto = await this.sealed(tx);
    const out: RightsEntry[] = [];
    for (const e of r.rows) {
      const plain = await crypto.decryptFieldText(
        tx.ctx.tenantId,
        { enc: new Uint8Array(e.body_enc), keyId: e.body_key_id, alg: "aes-256-gcm" },
        { table: ENTRY_TABLE, column: "body_enc", rowId: e.id },
      );
      out.push({ kind: e.kind, at: e.created_at.toISOString(), ...(JSON.parse(plain) as Body) });
    }
    return out;
  }

  private async load(tx: Tx, id: string, lock: boolean): Promise<Row> {
    const r = REQUEST_ID.test(id)
      ? await tx.query<Row>(
          `select ${COLUMNS} from consent.rights_request where id = $1${lock ? " for update" : ""}`,
          [id],
        )
      : null;
    const row = r?.rows[0];
    if (!row) throw new NotFoundError("data request");
    return row;
  }

  /** The caller's own request; anybody else's is not found. */
  private async mineRow(tx: Tx, id: string, lock: boolean): Promise<Row> {
    const row = await this.load(tx, id, lock);
    if (!(await this.selfRefs(tx)).includes(row.person_ref))
      throw new NotFoundError("data request");
    return row;
  }

  /** A request the desk may open or answer; their own is somebody else's. */
  private async deskRow(tx: Tx, id: string, lock: boolean): Promise<Row> {
    const row = await this.load(tx, id, lock);
    if (await this.isSelf(tx, row.person_ref))
      throw new IpbError("IPB-SEC-007", { detail: "somebody else answers your own request" });
    return row;
  }

  private async appointed(tx: Tx, except: string): Promise<boolean> {
    if (this.o.deskAppointed) return this.o.deskAppointed(tx, except);
    const r = await tx.query<{ ok: boolean }>(
      `select exists (
         select 1 from tenancy."user" u
          where u.status = 'active' and u.id <> all($2) and u.idp_subject <> all($2)
            and (exists (select 1 from tenancy.membership m
                          where m.user_id = u.id and m.tenant_id = $3 and m.roles && $1::text[])
              or exists (select 1 from tenancy.function_assignment a
                          where a.user_id = u.id and a.tenant_id = $3 and a.revoked_at is null
                            and a.function = any($1::text[])))) as ok`,
      [[...this.o.deskRoles], await this.aliases(tx, [except]), tx.ctx.tenantId],
    );
    return r.rows[0]?.ok === true;
  }

  /**
   * The person as the Work Inbox knows them: it compares principal ids, and the entries keep the one
   * they last wrote under.
   */
  private async inboxRef(tx: Tx, r: Row): Promise<string> {
    const e = await tx.query<{ author_ref: string }>(
      `select author_ref from consent.rights_entry
        where request_id = $1 and kind in ('request', 'answer') order by seq desc limit 1`,
      [r.id],
    );
    return e.rows[0]?.author_ref ?? r.person_ref;
  }

  /**
   * One item for each desk role, or for the owners while nobody can answer. The desk's item is
   * hidden from the person; the owners' is not, since it asks for an appointment, and the person may
   * be the only owner.
   */
  private async tellDesk(
    tx: Tx,
    r: Row,
    title: string,
    due: Date,
    severity: "info" | "warning" = "info",
  ) {
    const appointed = await this.appointed(tx, r.person_ref);
    const person = await this.inboxRef(tx, r);
    for (const role of appointed ? this.o.deskRoles : [RIGHTS_FALLBACK_ROLE])
      await this.o.inbox.raise(tx, {
        type: "task",
        productModule: MODULE,
        recordRef: r.id,
        title: appointed
          ? title
          : `${title}. Nobody can answer yet: appoint a data protection officer`,
        assignee: { kind: "role", id: role },
        severity: appointed ? severity : "warning",
        actionHint: appointed ? "answer_data_request" : "appoint_data_protection_officer",
        deepLink: this.o.links?.desk?.(r.id) ?? `/admin/privacy/${r.id}`,
        helpKey: "hlp.consent.request_desk",
        dueAt: due.toISOString(),
        ...(appointed ? { excludePrincipal: person } : {}),
        // Never the person's reference, which the inbox would take from the line above.
        makerId: r.id,
      });
  }

  private async tellPerson(tx: Tx, r: Row, title: string) {
    await this.o.inbox.raise(tx, {
      type: "task",
      productModule: MODULE,
      recordRef: r.id,
      title,
      assignee: { kind: "user", id: await this.inboxRef(tx, r) },
      severity: "info",
      actionHint: "read_data_request",
      deepLink: this.o.links?.person?.(r.id) ?? `/account/privacy/requests/${r.id}`,
      helpKey: "hlp.consent.your_request",
    });
  }

  private async schedule(tx: Tx, r: Row): Promise<void> {
    await this.o.timers.schedule(
      tx,
      this.dueTimer,
      r.id,
      new Date(r.own_due_at.getTime() - RIGHTS_REMIND_DAYS * DAY),
    );
    await this.o.timers.schedule(
      tx,
      this.outerTimer,
      r.id,
      new Date(r.outer_due_at.getTime() - RIGHTS_PINNED_DAYS * DAY),
    );
  }

  // ------------------------------------------------------------------------- the person's side

  /** The caller's requests, newest first. */
  async mine(ctx: KernelContext): Promise<RightsRequest[]> {
    this.assertPerson(ctx);
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<Row>(
        `select ${COLUMNS} from consent.rights_request where person_ref = any($1)
          order by created_at desc, id desc limit 100`,
        [await this.selfRefs(tx)],
      );
      return r.rows.map((x) => this.view(x));
    });
  }

  async mineOne(ctx: KernelContext, id: string): Promise<RightsRequestDetail> {
    this.assertPerson(ctx);
    return this.o.kernel.read(ctx, async (tx) => {
      const row = await this.mineRow(tx, id, false);
      return { ...this.view(row), entries: await this.entries(tx, row.id) };
    });
  }

  /**
   * A person asks. While a request of the same kind is open the new words join it, and answer a
   * question that was waiting; the dates stay those of the first.
   */
  async receive(
    ctx: KernelContext,
    input: RightsRequestInput,
  ): Promise<{ request: RightsRequest; joined: boolean }> {
    this.assertPerson(ctx);
    const body = this.body(input);
    const days = await this.days(ctx);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const person = await this.self(tx);
        const now = this.now();
        const refs = await this.selfRefs(tx);
        const findOpen = async () =>
          (
            await tx.query<Row>(
              `select ${COLUMNS} from consent.rights_request
                where person_ref = any($1) and kind = $2 and status <> 'closed'
                order by created_at limit 1 for update`,
              [refs, input.kind],
            )
          ).rows[0];
        let have = await findOpen();
        // Two sends at once meet at the unique index: the second waits, then joins.
        const made = have
          ? null
          : await tx.query<Row>(
              `insert into consent.rights_request
                 (id, tenant_id, person_ref, kind, code_only, created_at, outer_due_at, own_due_at)
               values ($1, $2, $3, $4, $5, $6, $7, $8)
               on conflict (tenant_id, person_ref, kind) where status <> 'closed' do nothing
               returning ${COLUMNS}`,
              [
                newId("rrq"),
                ctx.tenantId,
                person,
                input.kind,
                input.codeOnly === true,
                now,
                new Date(now.getTime() + days.outer * DAY),
                new Date(now.getTime() + days.answer * DAY),
              ],
            );
        const row = made?.rows[0];
        if (row) {
          await this.addEntry(tx, row.id, "request", body);
          await this.schedule(tx, row);
          await this.record(tx, RIGHTS_ACTIONS.receive, row.id, { kind: row.kind });
          await this.tellDesk(tx, row, "Answer a request about personal data", row.own_due_at);
          await this.o.outbox?.publish(tx, "consent", {
            envelope: internalEvent({
              product: this.o.product,
              event: CONSENT_EVENTS.RightsRequestReceived,
              tenantId: ctx.tenantId,
              data: RightsRequestReceivedData.parse({ request_id: row.id, kind: row.kind }),
              time: now,
            }),
          });
          return { request: this.view(row), joined: false };
        }
        have ??= await findOpen();
        if (!have) throw new ConflictError("the earlier request was just answered; ask again");
        const after = await this.resume(tx, have);
        await this.addEntry(tx, have.id, "request", body);
        await this.record(tx, RIGHTS_ACTIONS.add, have.id, { kind: have.kind });
        await this.tellDesk(tx, after, "A person added to their data request", after.own_due_at);
        return { request: this.view(after), joined: true };
      },
      { action: RIGHTS_ACTIONS.receive },
    );
  }

  /** Back to open: the tenant's date moves by the time the person had, never past the outer one. */
  private async resume(tx: Tx, r: Row): Promise<Row> {
    const waited = r.waiting_since ? this.now().getTime() - r.waiting_since.getTime() : 0;
    const due = new Date(
      Math.min(r.own_due_at.getTime() + Math.max(0, waited), r.outer_due_at.getTime()),
    );
    const u = await tx.query<Row>(
      `update consent.rights_request
          set status = 'open', waiting_since = null, own_due_at = $2, version = version + 1
        where id = $1 returning ${COLUMNS}`,
      [r.id, due],
    );
    const after = u.rows[0]!;
    // The earlier items give way to the one the caller raises next.
    await this.o.inbox.resolveFor(tx, MODULE, r.id, "superseded");
    if (due.getTime() !== r.own_due_at.getTime()) await this.schedule(tx, after);
    return after;
  }

  /** The person answers what the desk asked. */
  async answer(ctx: KernelContext, id: string, raw: string): Promise<RightsRequest> {
    this.assertPerson(ctx);
    const text = this.checked("text", raw, 1);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.mineRow(tx, id, true);
        if (row.status !== "waiting")
          throw new ConflictError("no question is waiting for an answer");
        const after = await this.resume(tx, row);
        await this.addEntry(tx, id, "answer", { text, nominee: null });
        await this.record(tx, RIGHTS_ACTIONS.answer, id, { kind: row.kind });
        await this.tellDesk(tx, after, "A person answered your question", after.own_due_at);
        return this.view(after);
      },
      { action: RIGHTS_ACTIONS.answer },
    );
  }

  async withdraw(ctx: KernelContext, id: string): Promise<RightsRequest> {
    this.assertPerson(ctx);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.mineRow(tx, id, true);
        if (row.status === "closed") throw new ConflictError("this request has ended");
        const after = await this.close(tx, row, { outcome: "withdrawn", by: row.person_ref });
        await this.record(tx, RIGHTS_ACTIONS.withdraw, id, { kind: row.kind });
        return this.view(after);
      },
      { action: RIGHTS_ACTIONS.withdraw },
    );
  }

  /**
   * The summary of an access request that was granted, for `RIGHTS_SUMMARY_DAYS` after the reply and
   * after a step-up. A part that failed or that the desk holds back is named, and `complete` is then
   * false: the screen must say so.
   */
  async summary(ctx: KernelContext, id: string): Promise<RightsSummary> {
    this.assertPerson(ctx);
    await this.o.assertStepUp(ctx);
    const row = await this.o.kernel.read(ctx, (tx) => this.mineRow(tx, id, false));
    if (!this.summaryUntil(row)) throw new ConflictError("there is no summary to fetch");
    return this.build(ctx, row, (p) => !p.review || row.released_parts.includes(p.key));
  }

  private async build(
    ctx: KernelContext,
    row: Row,
    show: (p: RightsSummaryPart) => boolean,
  ): Promise<RightsSummary> {
    const parts: RightsSummary["parts"] = [];
    for (const p of this.parts) {
      if (!show(p)) {
        parts.push({ key: p.key, state: "held" });
        continue;
      }
      try {
        const data = await this.o.kernel.read(ctx, (tx) => p.load(tx, row.person_ref));
        parts.push({ key: p.key, state: "ok", data });
      } catch {
        parts.push({ key: p.key, state: "failed" });
      }
    }
    // No registered part, or a reply that held something back, is never everything.
    const complete =
      parts.length > 0 &&
      row.outcome !== "partly_fulfilled" &&
      parts.every((p) => p.state === "ok");
    // Handing it over is in the ledger: which parts and how each ended, never their content.
    await this.o.kernel.mutate(
      ctx,
      (tx) =>
        this.record(tx, RIGHTS_ACTIONS.summary, row.id, {
          complete,
          parts: parts.map((p) => `${p.key}:${p.state}`),
        }),
      { action: RIGHTS_ACTIONS.summary },
    );
    return { requestId: row.id, preparedAt: this.now().toISOString(), complete, parts };
  }

  // ---------------------------------------------------------------------------------- the desk

  /** Open requests: those near the outer date first, then by the tenant's own date. */
  async queue(ctx: KernelContext): Promise<RightsQueueItem[]> {
    this.assertDesk(ctx);
    const now = this.now();
    const pin = new Date(now.getTime() + RIGHTS_PINNED_DAYS * DAY);
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<Row>(
        `select ${COLUMNS} from consent.rights_request where status <> 'closed'
          order by (outer_due_at <= $1) desc,
                   case when outer_due_at <= $1 then outer_due_at else own_due_at end, id
          limit $2`,
        [pin, RIGHTS_QUEUE_LIMIT],
      );
      const out: RightsQueueItem[] = [];
      for (const x of r.rows)
        out.push({
          ...this.view(x),
          person: x.person_ref.slice(-6),
          overdue: x.outer_due_at < now || (x.status === "open" && x.own_due_at < now),
          pinned: x.outer_due_at <= pin,
          own: await this.isSelf(tx, x.person_ref),
        });
      return out;
    });
  }

  /** One request with its words. Opening it is in the ledger. */
  async detail(
    ctx: KernelContext,
    id: string,
  ): Promise<RightsRequestDetail & { personRef: string; reviewParts: string[] }> {
    this.assertDesk(ctx);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.deskRow(tx, id, false);
        await this.record(tx, RIGHTS_ACTIONS.view, id, { kind: row.kind });
        return {
          ...this.view(row),
          entries: await this.entries(tx, id),
          personRef: row.person_ref,
          reviewParts:
            row.kind === "access" ? this.parts.filter((p) => p.review).map((p) => p.key) : [],
        };
      },
      { action: RIGHTS_ACTIONS.view },
    );
  }

  /** What the person would get, with the parts that wait for the desk's reading. */
  async preview(ctx: KernelContext, id: string): Promise<RightsSummary> {
    this.assertDesk(ctx);
    const row = await this.o.kernel.read(ctx, (tx) => this.deskRow(tx, id, false));
    if (row.kind !== "access" || row.status === "closed")
      throw new ConflictError("only an open access request has a summary to read");
    return this.build(ctx, row, () => true);
  }

  /** Ask the person something: the tenant's own date stands still until they answer. */
  async ask(
    ctx: KernelContext,
    id: string,
    input: { version: number; text: string },
  ): Promise<RightsRequest> {
    this.assertDesk(ctx);
    const text = this.checked("text", input.text, 5);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.deskRow(tx, id, true);
        if (row.status !== "open") throw new ConflictError("this request is not open");
        if (row.version !== input.version)
          throw new ConflictError("the request changed; read it again");
        await this.addEntry(tx, id, "question", { text, nominee: null });
        const u = await tx.query<Row>(
          `update consent.rights_request
              set status = 'waiting', waiting_since = $2, version = version + 1
            where id = $1 returning ${COLUMNS}`,
          [id, this.now()],
        );
        const after = u.rows[0]!;
        await this.record(tx, RIGHTS_ACTIONS.ask, id, { kind: row.kind });
        await this.o.inbox.resolveFor(tx, MODULE, id, "asked");
        // Its timer may be spent, and the final date runs on while the person thinks.
        if (row.outer_due_at.getTime() - this.now().getTime() <= RIGHTS_PINNED_DAYS * DAY)
          await this.tellDesk(tx, after, FINAL_DATE, row.outer_due_at, "warning");
        await this.tellPerson(tx, after, "Answer a question about your data request");
        return this.view(after);
      },
      { action: RIGHTS_ACTIONS.ask },
    );
  }

  /**
   * The reply, which closes the request. For an erasure that was done, name the product's own
   * erasure: it must be about this person, carried out, and approved by somebody else than the
   * caller. For access, name the parts for review that the person may have.
   */
  async reply(
    ctx: KernelContext,
    id: string,
    input: {
      version: number;
      outcome: RightsOutcome;
      /** Needed unless everything was done. */
      reason?: RightsRefusalReason | null;
      text: string;
      erasureRef?: string;
      releaseParts?: readonly string[];
    },
  ): Promise<RightsRequest> {
    this.assertDesk(ctx);
    const text = this.checked("text", input.text, 10);
    const reason = input.reason ?? null;
    if (!RIGHTS_OUTCOMES.includes(input.outcome)) throw invalid("outcome", "an unknown outcome");
    if (reason !== null && !RIGHTS_REFUSAL_REASONS.includes(reason))
      throw invalid("reason", "an unknown reason");
    if ((input.outcome === "fulfilled") !== (reason === null))
      throw invalid("reason", "say why, unless everything was done");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.deskRow(tx, id, true);
        if (row.status === "closed") throw new ConflictError("this request has ended");
        if (row.version !== input.version)
          throw new ConflictError("the request changed; read it again");
        const done = input.outcome !== "refused";
        const erasure = await this.erasureBehind(tx, row, done, input.erasureRef);
        const released = this.released(row, done, input);
        await this.addEntry(tx, id, "reply", { text, nominee: null });
        const after = await this.close(tx, row, {
          outcome: input.outcome,
          by: (await principalUserId(tx)) ?? ctx.principal.id,
          reason,
          erasure,
          released,
        });
        await this.record(tx, RIGHTS_ACTIONS.close, id, {
          kind: row.kind,
          outcome: input.outcome,
          reason,
          ...(erasure ? { erasure: erasure.ref } : {}),
          ...(released.length ? { released } : {}),
        });
        await this.tellPerson(tx, after, "Read the reply to your data request");
        return this.view(after);
      },
      { action: RIGHTS_ACTIONS.close },
    );
  }

  private released(
    row: Row,
    done: boolean,
    input: { outcome: RightsOutcome; releaseParts?: readonly string[] },
  ): string[] {
    const asked = [...new Set(input.releaseParts ?? [])].sort();
    const review =
      row.kind === "access" ? this.parts.filter((p) => p.review).map((p) => p.key) : [];
    if (asked.some((k) => !review.includes(k)) || (asked.length > 0 && !done))
      throw invalid("releaseParts", "name only parts of this summary that wait for your reading");
    if (input.outcome === "fulfilled" && !row.code_only && asked.length < review.length)
      throw invalid("outcome", "a part is held back, so the request is partly fulfilled");
    return asked;
  }

  private async erasureBehind(
    tx: Tx,
    row: Row,
    done: boolean,
    ref: string | undefined,
  ): Promise<{ ref: string; approvedBy: string[] } | null> {
    if (row.kind !== "erasure" || !done) {
      if (ref !== undefined)
        throw invalid("erasureRef", "only for an erasure that was carried out");
      return null;
    }
    if (ref === undefined || !REF.test(ref))
      throw invalid("erasureRef", "name the approved erasure that was carried out");
    const e = await this.o.erasure?.(tx, ref);
    if (
      !e?.completedAt ||
      !e.approvedBy.length ||
      e.completedAt < row.created_at ||
      e.completedAt > this.now() ||
      !(await this.samePerson(tx, e.personRef, row.person_ref))
    )
      throw invalid(
        "erasureRef",
        "no erasure of this person was approved and carried out under it since they asked",
      );
    const approvedBy = new Set<string>();
    for (const by of e.approvedBy) {
      if (await this.isSelf(tx, by))
        throw new IpbError("IPB-SEC-007", {
          detail: "whoever approved the erasure does not close it",
        });
      if (await this.samePerson(tx, by, row.person_ref))
        throw new IpbError("IPB-SEC-007", {
          detail: "nobody approves an erasure of their own data",
        });
      const u = await tx.query<{ id: string }>(
        `select id from tenancy."user" where id = $1 or idp_subject = $1 order by (id = $1) desc limit 1`,
        [by],
      );
      approvedBy.add(u.rows[0]?.id ?? by);
    }
    return { ref, approvedBy: [...approvedBy].sort() };
  }

  private async close(
    tx: Tx,
    r: Row,
    c: {
      outcome: RightsOutcome | "withdrawn";
      by: string;
      reason?: RightsRefusalReason | null;
      erasure?: { ref: string; approvedBy: string[] } | null;
      released?: string[];
    },
  ): Promise<Row> {
    const u = await tx.query<Row>(
      `update consent.rights_request
          set status = 'closed', waiting_since = null, outcome = $2, reason = $3, closed_at = $4,
              closed_by = $5, erasure_ref = $6, erasure_approved_by = $7, released_parts = $8,
              version = version + 1
        where id = $1 returning ${COLUMNS}`,
      [
        r.id,
        c.outcome,
        c.reason ?? null,
        this.now(),
        c.by,
        c.erasure?.ref ?? null,
        c.erasure?.approvedBy ?? null,
        c.released ?? [],
      ],
    );
    const after = u.rows[0]!;
    await this.o.timers.cancel(tx, r.id, [this.dueTimer, this.outerTimer]);
    await this.o.inbox.resolveFor(tx, MODULE, r.id, c.outcome);
    await this.o.outbox?.publish(tx, "consent", {
      envelope: internalEvent({
        product: this.o.product,
        event: CONSENT_EVENTS.RightsRequestClosed,
        tenantId: tx.ctx.tenantId,
        data: RightsRequestClosedData.parse({
          request_id: r.id,
          kind: r.kind,
          outcome: c.outcome,
        }),
        time: this.now(),
      }),
    });
    return after;
  }

  private async remind(ctx: KernelContext, id: string, outer: boolean): Promise<"done" | "stale"> {
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.load(tx, id, true);
        const applies = outer
          ? row.status !== "closed"
          : row.status === "open" &&
            row.own_due_at.getTime() - this.now().getTime() <= RIGHTS_REMIND_DAYS * DAY;
        await this.record(tx, RIGHTS_ACTIONS.remind, id, {
          kind: row.kind,
          outer,
          stale: !applies,
        });
        if (!applies) return "stale";
        await (outer
          ? this.tellDesk(tx, row, FINAL_DATE, row.outer_due_at, "warning")
          : this.tellDesk(tx, row, "A data request is due within a week", row.own_due_at));
        return "done";
      },
      { action: RIGHTS_ACTIONS.remind },
    );
  }

  // -------------------------------------------------------------------------- moving a register

  /**
   * Copies an open request from a product's own register, for a service job: the dates stay as they
   * were, and the words are sealed again here. Importing the same `sourceRef` twice changes nothing.
   */
  async importOpen(ctx: KernelContext, i: RightsImport): Promise<{ id: string; created: boolean }> {
    if (ctx.principal.type !== "service")
      throw new IpbError("IPB-SEC-004", { detail: "only a service job copies data requests" });
    if (!REF.test(i.sourceRef)) throw invalid("sourceRef", "1 to 120 letters, digits, _ . : or -");
    if (i.entries[0]?.kind !== "request")
      throw invalid("entries", "the first entry is the request");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const repeated = async () => {
          const had = await tx.query<{ id: string }>(
            "select id from consent.rights_request where source_ref = $1",
            [i.sourceRef],
          );
          const have = had.rows[0]?.id;
          if (have !== undefined)
            await this.record(tx, RIGHTS_ACTIONS.import, have, {
              source: i.sourceRef,
              repeated: true,
            });
          return have;
        };
        const before = await repeated();
        if (before !== undefined) return { id: before, created: false };
        const id = newId("rrq");
        const open = await tx.query(
          `select 1 from consent.rights_request
            where person_ref = any($1) and kind = $2 and status <> 'closed'`,
          [await this.aliases(tx, [i.personRef]), i.kind],
        );
        if (open.rows.length)
          throw new ConflictError("this person already has an open request of this kind here");
        const made = await tx.query<Row>(
          `insert into consent.rights_request
             (id, tenant_id, person_ref, kind, status, code_only, created_at, outer_due_at,
              own_due_at, waiting_since, source_ref)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           on conflict (tenant_id, source_ref) where source_ref is not null do nothing
           returning ${COLUMNS}`,
          [
            id,
            ctx.tenantId,
            i.personRef,
            i.kind,
            i.waitingSince ? "waiting" : "open",
            i.codeOnly === true,
            i.createdAt,
            i.outerDueAt,
            i.dueAt,
            i.waitingSince,
            i.sourceRef,
          ],
        );
        const row = made.rows[0];
        if (!row) {
          // Another run of the job was first.
          return { id: (await repeated())!, created: false };
        }
        for (const e of i.entries)
          await this.addEntry(
            tx,
            id,
            e.kind,
            { text: e.text, nominee: e.nominee ?? null },
            { ref: e.authorRef, at: e.at },
          );
        await this.schedule(tx, row);
        await this.record(tx, RIGHTS_ACTIONS.import, id, { kind: row.kind, source: i.sourceRef });
        if (row.status === "open")
          await this.tellDesk(tx, row, "Answer a request about personal data", row.own_due_at);
        return { id, created: true };
      },
      { action: RIGHTS_ACTIONS.import },
    );
  }
}
