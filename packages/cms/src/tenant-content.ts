// Content that belongs to one tenant (Udofin PR-UDF-147; R1-D-642; cms/0007). Every item of the
// Studio is a row of the platform's own tenant that all tenants read, so a text that a tenant writes
// for its own customers, such as a help article, could not live there. It lives here: written by one
// person of the tenant, published by another, read by the tenant and its customers only, with its
// sources and the day on which it is looked at again as fields.
import { z } from "zod";
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { canonicalDigest, newId } from "@infrabyx/crypto";
import {
  ConflictError,
  NotFoundError,
  type ActionPolicy,
  type ApprovalLevel,
  type ApprovalsEngine,
} from "@infrabyx/tenancy";
import { plainText, safeHref, sanitisePortableText, type PortableText } from "./sanitise.js";

/** The approval action a text is published under; register `approvalPolicy()` for it. */
export const TENANT_CONTENT_ACTION = "cms.tenant_content.publish";
/** The longest a text may go without somebody looking at it again, in days. */
export const TENANT_CONTENT_REVIEW_MAX_DAYS = 366;

export type TenantContentReason =
  /** The caller's role may not do this, or the caller is not a person of a tenant. */
  | "not_allowed"
  | "unknown_kind"
  | "invalid"
  /** The rich text held something that is not kept; `problems` names it. Nothing was saved. */
  | "unsafe_body"
  /** The review day is not after today, or later than the kind allows; or it came before the approval. */
  | "review_day";

export class TenantContentError extends Error {
  readonly status: number;
  constructor(
    readonly reason: TenantContentReason,
    message: string,
    readonly problems: readonly string[] = [],
  ) {
    super(message);
    this.name = "TenantContentError";
    this.status = reason === "not_allowed" ? 403 : 422;
  }
}

/** What the database cannot keep: a zero character, or half of a character. */
const UNKEPT = /\0|\p{Cs}/u;
const Line = z
  .string()
  .trim()
  .refine((s) => !/\p{Cc}/u.test(s) && !UNKEPT.test(s), { message: "one line of plain text" });
const bytesOf = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length;
/** The most of one text (`cms/0007` holds twice as much, in the database's own form). */
const BODY_MAX_BYTES = 128 * 1024;
const BODY_MAX_BLOCKS = 500;
const SOURCES_MAX_BYTES = 24 * 1024;

const isPlainHttps = (u: string) => {
  if (!/^https:/i.test(u) || safeHref(u) !== u || !URL.canParse(u)) return false;
  const { username, password } = new URL(u);
  // `https://rbi.org.in@another.test` looks like the first and opens the second.
  return !username && !password;
};

/** What a text rests on: a law, a policy of the tenant, a circular. */
export const TenantContentSource = z.strictObject({
  title: Line.min(2).max(300),
  /** Its number, date or version. */
  reference: Line.min(1).max(200).optional(),
  /** `https:` only. */
  url: z
    .string()
    .max(2048)
    .refine(isPlainHttps, { message: "an https address without a user name" })
    .optional(),
});
export type TenantContentSource = z.infer<typeof TenantContentSource>;

const Input = z.strictObject({
  itemId: z
    .string()
    .regex(/^tci_[0-7][0-9A-HJKMNP-TV-Z]{25}$/)
    .optional(),
  kind: z.string(),
  locale: z.string().regex(/^[a-z]{2}-[A-Z]{2}$/),
  title: Line.min(1).max(200),
  body: z.unknown(),
  owner: Line.min(2).max(120),
  sources: z
    .array(TenantContentSource)
    .min(1)
    .max(20)
    .refine((s) => bytesOf(s) <= SOURCES_MAX_BYTES, { message: "too long together" }),
  reviewOn: z.iso.date(),
});

export interface TenantContentDraft {
  /** The item this is a new text of, or a further language of; absent for a new item. */
  itemId?: string;
  kind: string;
  /** `en-IN`, `hi-IN`. */
  locale: string;
  title: string;
  /** Portable text (`textToPortableText`), without pictures. */
  body: PortableText;
  /** Who answers for it: a person or a department, as the tenant names it. */
  owner: string;
  sources: TenantContentSource[];
  /** The day (`YYYY-MM-DD`) on which somebody looks at it again. */
  reviewOn: string;
}

export interface TenantContentKind {
  /** The tenant's roles that may write this kind. No platform role. */
  writerRoles: readonly string[];
  /** Default and most: `TENANT_CONTENT_REVIEW_MAX_DAYS`. */
  reviewMaxDays?: number;
}

export interface TenantContentOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  approvals: ApprovalsEngine;
  /** What a tenant may write, by kind (`help_article`). */
  kinds: Readonly<Record<string, TenantContentKind>>;
  /** The tenant's roles that may publish. No platform role: the tenant answers for its words. */
  checkerRoles: readonly string[];
  /** Whose day `today` is (default Asia/Kolkata). */
  timeZone?: string;
  now?: () => Date;
}

export type TenantContentState = "waiting" | "published" | "returned" | "superseded" | "retired";

export interface TenantContentVersion {
  id: string;
  itemId: string;
  seq: number;
  kind: string;
  locale: string;
  title: string;
  body: PortableText;
  owner: string;
  sources: TenantContentSource[];
  reviewOn: string;
  /** The review day has come: show it as being checked, and let no assistant answer from it. */
  reviewDue: boolean;
  state: TenantContentState;
  approvalId: string | null;
  writtenBy: string;
  writtenAt: Date;
  publishedBy: string | null;
  publishedAt: Date | null;
  endedBy: string | null;
  endedAt: Date | null;
  endReason: string | null;
}

/** A published text as its readers get it: not who wrote or published it. */
export type TenantContentPublished = Pick<
  TenantContentVersion,
  | "itemId"
  | "kind"
  | "locale"
  | "title"
  | "body"
  | "owner"
  | "sources"
  | "reviewOn"
  | "reviewDue"
  | "publishedAt"
>;

interface Row {
  id: string;
  item_id: string;
  seq: number;
  kind: string;
  locale: string;
  title: string;
  body: PortableText;
  owner: string;
  sources: TenantContentSource[];
  review_day: string;
  digest: string;
  state: TenantContentState;
  approval_id: string | null;
  written_by: string;
  written_at: Date;
  published_by: string | null;
  published_at: Date | null;
  ended_by: string | null;
  ended_at: Date | null;
  end_reason: string | null;
}

const COLUMNS = `id, item_id, seq, kind, locale, title, body, owner, sources,
  review_on::text as review_day, digest, state, approval_id, written_by, written_at, published_by,
  published_at, ended_by, ended_at, end_reason`;

const approvalPayload = (r: Row) => ({
  version_id: r.id,
  item_id: r.item_id,
  kind: r.kind,
  locale: r.locale,
  digest: r.digest,
});

const DAY_MS = 86_400_000;

/** Whether any text in the value has a character that the database cannot keep. */
const unkept = (x: unknown): boolean =>
  typeof x === "string"
    ? UNKEPT.test(x)
    : typeof x === "object" && x !== null && Object.values(x).some(unkept);

export class TenantContent {
  constructor(private readonly o: TenantContentOptions) {
    const kinds = Object.entries(o.kinds);
    if (!kinds.length || kinds.some(([k]) => !/^[a-z][a-z0-9_]{1,39}$/.test(k)))
      throw new RangeError("tenant content needs its kinds, in small letters");
    for (const [k, d] of kinds) {
      const days = d.reviewMaxDays ?? TENANT_CONTENT_REVIEW_MAX_DAYS;
      if (!Number.isInteger(days) || days < 1 || days > TENANT_CONTENT_REVIEW_MAX_DAYS)
        throw new RangeError(
          `${k}: a review is due within 1 to ${TENANT_CONTENT_REVIEW_MAX_DAYS} days`,
        );
    }
    for (const roles of [o.checkerRoles, ...kinds.map(([, d]) => d.writerRoles)])
      if (!roles.length || roles.some((r) => !/^[A-Z]/.test(r) || /^(PLT|AGT|SVC)_/.test(r)))
        throw new RangeError(
          "a tenant's content is written and published by the tenant's own roles",
        );
  }

  /**
   * The policy to register for `TENANT_CONTENT_ACTION`: its executor publishes the text.
   * Only a person of the tenant decides, so no platform role, service or break-glass session does.
   */
  approvalPolicy(
    base: Omit<
      ActionPolicy,
      "execute" | "autoExecute" | "checkerRoles" | "platformCheckerRoles" | "peopleOnly"
    > = {},
  ): ActionPolicy {
    return {
      ...base,
      checkerRoles: this.o.checkerRoles,
      platformCheckerRoles: this.o.checkerRoles,
      peopleOnly: true,
      autoExecute: true,
      execute: async (tx, payload, request) => {
        const id = payload["version_id"];
        if (typeof id !== "string") throw new ConflictError("not a tenant content approval");
        const row = await this.lock(tx, id);
        if (
          row?.approval_id !== request.id ||
          canonicalDigest(payload) !== canonicalDigest(approvalPayload(row))
        )
          throw new ConflictError("the approval request does not cover this text");
        if (row.state !== "waiting") return;
        if (row.review_day <= this.today())
          throw new TenantContentError(
            "review_day",
            "its review day has come: write the text again with a later one",
          );
        // Whoever runs it (after a delay, the timer), the publisher is who gave the last approval.
        const last = await tx.query<{ checker_id: string }>(
          `select checker_id from tenancy.approval_decision
            where request_id = $1 and decision = 'approve' order by decided_at desc limit 1`,
          [request.id],
        );
        const by = last.rows[0]?.checker_id;
        if (!by) throw new ConflictError("nobody has approved this text");
        const now = this.now();
        const before = await tx.query<{ id: string }>(
          `update cms.tenant_content set state = 'superseded', ended_by = $3, ended_at = $4
            where item_id = $1 and locale = $2 and state = 'published' returning id`,
          [row.item_id, row.locale, by, now],
        );
        await tx.query(
          `update cms.tenant_content set state = 'published', published_by = $2, published_at = $3
            where id = $1`,
          [id, by, now],
        );
        await this.ledger(tx, "publish", row, {
          approval_id: request.id,
          ...(before.rows[0] ? { supersedes: before.rows[0].id } : {}),
        });
      },
    };
  }

  /**
   * Write a text and ask for its approval. Nothing is published until another person of the tenant
   * approves it (`ApprovalsEngine.decide`); a text of the same item and language that still waits
   * must be settled first (409).
   */
  async write(
    ctx: KernelContext,
    draft: TenantContentDraft,
    approval: { riskClass?: "R2" | "R3"; levels?: readonly ApprovalLevel[]; summary?: string } = {},
  ): Promise<TenantContentVersion> {
    this.assertTenant(ctx);
    const p = Input.safeParse(draft);
    if (!p.success)
      throw new TenantContentError(
        "invalid",
        "this text cannot be saved",
        p.error.issues.map((i) => `${i.path.join(".") || "text"}: ${i.message}`),
      );
    const d = p.data;
    const kind = Object.hasOwn(this.o.kinds, d.kind) ? this.o.kinds[d.kind] : undefined;
    if (!kind) throw new TenantContentError("unknown_kind", "this kind of text is not set up");
    // A person: with an agent or a service as the writer, one person alone would stand behind it.
    if (ctx.principal.type !== "user" || !this.holds(ctx, kind.writerRoles))
      throw new TenantContentError("not_allowed", "this role does not write this kind of text");
    const { value: body, removed } = sanitisePortableText(d.body);
    if (body.some((n) => n._type === "image"))
      removed.push("a picture: the media library is the platform's own");
    if (removed.length)
      throw new TenantContentError("unsafe_body", "the text holds what is not kept", removed);
    if (body.length > BODY_MAX_BLOCKS || bytesOf(body) > BODY_MAX_BYTES)
      throw new TenantContentError("invalid", "this text cannot be saved", [
        `body: at most ${BODY_MAX_BLOCKS} paragraphs and ${BODY_MAX_BYTES / 1024} KB`,
      ]);
    if (unkept(body))
      throw new TenantContentError("invalid", "this text cannot be saved", [
        "body: it holds a character that is none",
      ]);
    if (!plainText(body).trim())
      throw new TenantContentError("invalid", "this text cannot be saved", ["body: it is empty"]);
    const today = Date.parse(this.today());
    const days = (Date.parse(d.reviewOn) - today) / DAY_MS;
    if (!(days >= 1 && days <= (kind.reviewMaxDays ?? TENANT_CONTENT_REVIEW_MAX_DAYS)))
      throw new TenantContentError(
        "review_day",
        `the review day is 1 to ${kind.reviewMaxDays ?? TENANT_CONTENT_REVIEW_MAX_DAYS} days from today`,
      );
    const itemId = d.itemId ?? newId("tci");
    const content = {
      kind: d.kind,
      locale: d.locale,
      title: d.title,
      body,
      owner: d.owner,
      sources: d.sources,
      review_on: d.reviewOn,
    };
    const digest = canonicalDigest(content);
    const action = "cms.tenant_content.write";
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
          `cms.tenant_content:${tx.ctx.tenantId}:${itemId}`,
        ]);
        const { rows } = await tx.query<Pick<Row, "kind" | "locale" | "seq" | "state">>(
          "select kind, locale, seq, state from cms.tenant_content where item_id = $1",
          [itemId],
        );
        if (d.itemId && !rows.length) throw new NotFoundError("tenant content");
        if (rows.some((r) => r.kind !== d.kind))
          throw new ConflictError("an item keeps the kind it was made with");
        const same = rows.filter((r) => r.locale === d.locale);
        if (same.some((r) => r.state === "waiting"))
          throw new ConflictError("a text of this item is waiting for approval");
        const id = newId("tcv");
        const ins = await tx.query<Row>(
          `insert into cms.tenant_content (id, tenant_id, item_id, seq, kind, locale, title, body,
             owner, sources, review_on, digest, written_by, written_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10::jsonb, $11, $12, $13, $14)
           returning ${COLUMNS}`,
          [
            id,
            tx.ctx.tenantId,
            itemId,
            Math.max(0, ...same.map((r) => r.seq)) + 1,
            d.kind,
            d.locale,
            d.title,
            JSON.stringify(body),
            d.owner,
            JSON.stringify(d.sources),
            d.reviewOn,
            digest,
            tx.ctx.principal.id,
            this.now(),
          ],
        );
        const row = ins.rows[0]!;
        await this.ledger(tx, "write", row);
        const { id: approvalId } = await this.o.approvals.request(tx, {
          action: TENANT_CONTENT_ACTION,
          riskClass: approval.riskClass ?? "R2",
          payload: approvalPayload(row),
          payloadDataClass: "INTERNAL",
          summary: approval.summary ?? `${d.kind} (${d.locale}): ${d.title}`.slice(0, 200),
          ...(approval.levels ? { levels: approval.levels } : {}),
        });
        await tx.query("update cms.tenant_content set approval_id = $2 where id = $1", [
          id,
          approvalId,
        ]);
        return this.version(row, { approval_id: approvalId });
      },
      { action },
    );
  }

  /**
   * Bring a waiting text in line with its request: `returned` once that was rejected, cancelled or
   * has expired, or was run by a process that does not know these texts. Call it after a rejection
   * and when the item is opened.
   */
  async refresh(ctx: KernelContext, versionId: string): Promise<TenantContentVersion> {
    this.assertStaff(ctx);
    const row = await this.o.kernel.read(ctx, (tx) => this.find(tx, versionId));
    this.assertKind(ctx, row.kind);
    if (row.state !== "waiting" || !row.approval_id) return this.version(row);
    const apr = await this.o.approvals.get(ctx, row.approval_id);
    // Nothing marks a request as expired by itself; nobody can approve it from that moment.
    const over = apr.state === "pending" && apr.expiresAt <= this.now() ? "expired" : apr.state;
    if (!["rejected", "cancelled", "expired", "executed"].includes(over)) return this.version(row);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const now = await this.lock(tx, versionId);
        if (now?.state !== "waiting") return this.version(now ?? row);
        const u = await tx.query<Row>(
          `update cms.tenant_content set state = 'returned', ended_by = $2, ended_at = $3
            where id = $1 returning ${COLUMNS}`,
          [versionId, tx.ctx.principal.id, this.now()],
        );
        await this.ledger(tx, "return", u.rows[0]!, { approval_state: over });
        return this.version(u.rows[0]!);
      },
      { action: "cms.tenant_content.return" },
    );
  }

  /**
   * Take a published text down at once, with the reason. One person: a writer of its kind or a
   * checker. With `versionId`, only if that is still the published one: a newer text may have taken
   * its place while the person was reading (409).
   */
  async retire(
    ctx: KernelContext,
    q: { itemId: string; locale: string; reason: string; versionId?: string },
  ): Promise<TenantContentVersion> {
    this.assertStaff(ctx);
    const reason = q.reason.trim();
    if (reason.length < 3 || reason.length > 500 || UNKEPT.test(reason))
      throw new TenantContentError("invalid", "a reason of 3 to 500 characters");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const now = await tx.query<Pick<Row, "id" | "kind">>(
          `select id, kind from cms.tenant_content
            where item_id = $1 and locale = $2 and state = 'published' for update`,
          [q.itemId, q.locale],
        );
        if (!now.rows[0]) throw new NotFoundError("published tenant content");
        this.assertKind(ctx, now.rows[0].kind);
        if (q.versionId !== undefined && q.versionId !== now.rows[0].id)
          throw new ConflictError("another text has been published since");
        const u = await tx.query<Row>(
          `update cms.tenant_content set state = 'retired', ended_by = $2, ended_at = $3, end_reason = $4
            where id = $1 returning ${COLUMNS}`,
          [now.rows[0].id, tx.ctx.principal.id, this.now(), reason],
        );
        await this.ledger(tx, "retire", u.rows[0]!, { reason });
        return this.version(u.rows[0]!);
      },
      { action: "cms.tenant_content.retire" },
    );
  }

  /** Every text of an item, newest first, for the people who write and publish. */
  async versions(ctx: KernelContext, itemId: string): Promise<TenantContentVersion[]> {
    this.assertStaff(ctx);
    const rows = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<Row>(
            `select ${COLUMNS} from cms.tenant_content where item_id = $1 order by written_at desc, seq desc`,
            [itemId],
          )
        ).rows,
    );
    if (!rows.length) throw new NotFoundError("tenant content");
    this.assertKind(ctx, rows[0]!.kind);
    return rows.map((r) => this.version(r));
  }

  /**
   * The tenant's published texts of a kind in one language, for its own people and its customers:
   * `ctx` is theirs, and row-level security answers with that tenant's rows only. `current` leaves
   * out those whose review day has come; an assistant that answers from them always passes it.
   */
  async published(
    ctx: KernelContext,
    q: { kind: string; locale: string; itemId?: string; current?: boolean; limit?: number },
  ): Promise<TenantContentPublished[]> {
    this.assertTenant(ctx);
    const limit = q.limit ?? 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500)
      throw new RangeError("limit is 1 to 500");
    const rows = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<Row>(
            `select ${COLUMNS} from cms.tenant_content
              where state = 'published' and kind = $1 and locale = $2
                and ($3::text is null or item_id = $3) and ($4::date is null or review_on > $4)
              order by title, item_id limit $5`,
            [q.kind, q.locale, q.itemId ?? null, q.current ? this.today() : null, limit],
          )
        ).rows,
    );
    return rows.map((r) => {
      const v = this.version(r);
      return {
        itemId: v.itemId,
        kind: v.kind,
        locale: v.locale,
        title: v.title,
        body: v.body,
        owner: v.owner,
        sources: v.sources,
        reviewOn: v.reviewOn,
        reviewDue: v.reviewDue,
        publishedAt: v.publishedAt,
      };
    });
  }

  // ------------------------------------------------------------------ helpers

  private now(): Date {
    return this.o.now?.() ?? new Date();
  }

  private today(): string {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: this.o.timeZone ?? "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(this.now());
  }

  private holds(ctx: KernelContext, roles: readonly string[]): boolean {
    return ctx.principal.roles.some((r) => roles.includes(r));
  }

  private assertTenant(ctx: KernelContext): void {
    if (ctx.scope === "platform" || ctx.tenantId === PLATFORM_TENANT_ID)
      throw new TenantContentError("not_allowed", "this content belongs to a tenant");
  }

  private assertStaff(ctx: KernelContext): void {
    this.assertTenant(ctx);
    const roles = [
      ...this.o.checkerRoles,
      ...Object.values(this.o.kinds).flatMap((k) => k.writerRoles),
    ];
    if (ctx.principal.type !== "user" || !this.holds(ctx, roles))
      throw new TenantContentError("not_allowed", "this role does not work on these texts");
  }

  /** A checker works on every kind, a writer on the kinds that their role writes. */
  private assertKind(ctx: KernelContext, kind: string): void {
    const writers = Object.hasOwn(this.o.kinds, kind) ? this.o.kinds[kind]!.writerRoles : [];
    if (!this.holds(ctx, [...this.o.checkerRoles, ...writers]))
      throw new TenantContentError("not_allowed", "this role does not work on this kind of text");
  }

  private async find(tx: Tx, id: string, lock = ""): Promise<Row> {
    const r = await tx.query<Row>(
      `select ${COLUMNS} from cms.tenant_content where id = $1${lock}`,
      [id],
    );
    if (!r.rows[0]) throw new NotFoundError("tenant content");
    return r.rows[0];
  }

  private lock(tx: Tx, id: string): Promise<Row> {
    return this.find(tx, id, " for update");
  }

  private version(r: Row, over: Partial<Row> = {}): TenantContentVersion {
    const x = { ...r, ...over };
    return {
      id: x.id,
      itemId: x.item_id,
      seq: x.seq,
      kind: x.kind,
      locale: x.locale,
      title: x.title,
      body: x.body,
      owner: x.owner,
      sources: x.sources,
      reviewOn: x.review_day,
      reviewDue: x.review_day <= this.today(),
      state: x.state,
      approvalId: x.approval_id,
      writtenBy: x.written_by,
      writtenAt: x.written_at,
      publishedBy: x.published_by,
      publishedAt: x.published_at,
      endedBy: x.ended_by,
      endedAt: x.ended_at,
      endReason: x.end_reason,
    };
  }

  private ledger(
    tx: Tx,
    what: "write" | "publish" | "return" | "retire",
    r: Row,
    extra: Record<string, unknown> = {},
  ): Promise<unknown> {
    return this.o.audit.record(tx, {
      action: `cms.tenant_content.${what}`,
      resourceType: "tenant_content",
      resourceId: r.item_id,
      after: {
        version_id: r.id,
        seq: r.seq,
        kind: r.kind,
        locale: r.locale,
        digest: r.digest,
        review_on: r.review_day,
        ...extra,
      },
      businessIds: [r.item_id],
    });
  }
}
