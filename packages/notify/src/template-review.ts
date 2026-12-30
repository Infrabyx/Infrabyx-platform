// Legal review of a message text, by language (Equator PR-EQ-1011; R1-D-793). A review belongs to one
// text: it holds that text's digest, so a changed text needs a new one. It comes on top of the approval
// of `notify.template.change`, never in its place, and is off until a product names the roles and
// says where it is needed.
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import { ConflictError } from "@infrabyx/tenancy";
import type { TemplateChannel } from "./template-store.js";

export interface TemplateReviewPolicy {
  /** The roles of the organisation that review, such as its legal adviser. */
  roles: readonly string[];
  /** Where a review is needed; a product decides by class, channel and language. */
  needed: (
    ctx: KernelContext,
    t: { class?: string; channel: TemplateChannel; locale: string },
  ) => boolean | Promise<boolean>;
}

export interface TemplateReviewInput {
  outcome: "clear" | "object";
  /** What the reviewer says; needed for an objection. */
  note?: string;
}

export interface TemplateReview {
  reviewId: string;
  outcome: "clear" | "object";
  note: string | null;
  contentDigest: string;
  reviewedBy: string;
  reviewedAt: Date;
}

/** The text a review is about. */
export interface ReviewSubject {
  id: string;
  class?: string;
  channel: TemplateChannel;
  locale: string;
  digest: string;
  maker: string;
}

export async function recordReview(
  tx: Tx,
  audit: AuditSink,
  policy: TemplateReviewPolicy | undefined,
  s: ReviewSubject,
  r: TemplateReviewInput,
): Promise<void> {
  const p = tx.ctx.principal;
  if (tx.ctx.scope === "platform" || !policy || !p.roles.some((x) => policy.roles.includes(x)))
    throw new IpbError("IPB-UX-011", { detail: "you do not review message texts here" });
  if (p.id === s.maker)
    throw new IpbError("IPB-SEC-007", { detail: "the maker of a text does not review it" });
  const note = r.note?.trim() || null;
  if (!["clear", "object"].includes(r.outcome) || (note?.length ?? 0) > 2000)
    throw new RangeError("a review clears or objects, with a note of at most 2000 characters");
  if (r.outcome === "object" && !note) throw new RangeError("say what is wrong with the text");
  const id = newId("ntv");
  await tx.query(
    `insert into notify.template_review (id, tenant_id, subject_id, content_digest, outcome, note, reviewed_by)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [id, tx.ctx.tenantId, s.id, s.digest, r.outcome, note, p.id],
  );
  await audit.record(tx, {
    action: "notify.template.review",
    resourceType: "notification_template",
    resourceId: s.id,
    after: { review_id: id, outcome: r.outcome, content_digest: s.digest, locale: s.locale },
  });
}

export async function reviewsOf(tx: Tx, subjectId: string): Promise<TemplateReview[]> {
  const r = await tx.query<{
    id: string;
    outcome: TemplateReview["outcome"];
    note: string | null;
    content_digest: string;
    reviewed_by: string;
    reviewed_at: Date;
  }>(
    `select id, outcome, note, content_digest, reviewed_by, reviewed_at from notify.template_review
      where subject_id = $1 and tenant_id = $2 order by seq desc`,
    [subjectId, tx.ctx.tenantId],
  );
  return r.rows.map((x) => ({
    reviewId: x.id,
    outcome: x.outcome,
    note: x.note,
    contentDigest: x.content_digest,
    reviewedBy: x.reviewed_by,
    reviewedAt: x.reviewed_at,
  }));
}

/** Refuses a text that needs a review and has none that clears it; the last one counts. */
export async function assertReviewed(
  tx: Tx,
  policy: TemplateReviewPolicy | undefined,
  s: ReviewSubject,
): Promise<void> {
  const about = {
    ...(s.class ? { class: s.class } : {}),
    channel: s.channel,
    locale: s.locale,
  };
  if (!policy || !(await policy.needed(tx.ctx, about))) return;
  const last = (await reviewsOf(tx, s.id)).find((r) => r.contentDigest === s.digest);
  if (last?.outcome !== "clear" || last.reviewedBy === s.maker)
    throw new ConflictError(
      last?.outcome === "object"
        ? "the legal review objects to this text"
        : `this text needs a legal review in ${s.locale} first`,
    );
}
