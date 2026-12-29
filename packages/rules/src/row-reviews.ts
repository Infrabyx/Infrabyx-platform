// The review of one row of a decision table (LawDocs PR-LD-58, R1-D-710). A table is published as a
// whole; a row that asks for it (`review: true`) also needs the word of a person who read its law. That
// word counts for exactly the row that was read, until its last day, and for no other row.
import { IpbError } from "@infrabyx/contracts/errors";
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";
import {
  ROW_REVIEW_MAX_DAYS,
  type RowReview,
  type RowReviewInput,
  type RuleSetBody,
} from "@infrabyx/contracts/ports";
import { canonicalDigest } from "@infrabyx/crypto";

/**
 * What a reviewer reads: the row, and the declaration of every input, parameter and output it names.
 * Its help key is not law, and neither are the other rows, so a change of those keeps the review.
 */
export function rowFingerprint(body: RuleSetBody, rowId: string): string {
  const row = body.rows.find((r) => r.id === rowId);
  if (!row) throw new IpbError("IPB-RULE-001", { detail: `there is no row ${rowId}` });
  const { help_key: _, ...law } = row;
  const words = new Set(row.when.match(/[A-Za-z_][A-Za-z0-9_]*/g));
  return canonicalDigest({
    row: law,
    inputs: body.inputs.filter((i) => words.has(i.name)),
    parameters: (body.parameters ?? []).filter((p) => words.has(p.name)),
    outputs: body.outputs.filter((o) => Object.hasOwn(row.then, o.name)),
  });
}

/** The rows of a body that need a review. */
export const reviewedRows = (body: RuleSetBody): string[] =>
  body.rows.filter((r) => r.review).map((r) => r.id);

/** A person enters and ends a review: never an agent or a service, nor somebody in another's name. */
export function personOnly(ctx: KernelContext): void {
  if (
    ctx.principal.type !== "user" ||
    ctx.act !== undefined ||
    ctx.principal.roles.some((r) => r.startsWith("AGT_"))
  )
    throw new IpbError("IPB-RULE-003", { detail: "a row review is entered and ended by a person" });
}

const bad = (detail: string): never => {
  throw new IpbError("IPB-RULE-001", { detail });
};
export function line(name: string, v: unknown, max: number): string {
  const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return s.length >= 3 && s.length <= max ? s : bad(`${name} has 3 to ${max} characters`);
}
function day(name: string, v: unknown): string {
  const d = new Date(`${String(v)}T00:00:00Z`);
  return typeof v === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    !Number.isNaN(d.getTime()) &&
    d.toISOString().startsWith(v)
    ? v
    : bad(`${name} is a day, YYYY-MM-DD`);
}

/** The words and days of a review, checked; `today` is the platform's day. */
export function reviewFacts(m: RowReviewInput, today: string) {
  const reviewedOn = day("reviewedOn", m.reviewedOn);
  const goodUntil = day("goodUntil", m.goodUntil);
  const days = (Date.parse(goodUntil) - Date.parse(reviewedOn)) / 86_400_000;
  if (reviewedOn > today) bad("reviewedOn is not in the future");
  if (goodUntil < today) bad("goodUntil has passed");
  if (days < 0 || days > ROW_REVIEW_MAX_DAYS)
    bad(`goodUntil is at most ${ROW_REVIEW_MAX_DAYS} days after reviewedOn`);
  return {
    reviewer: line("reviewer", m.reviewer, 200),
    qualification: line("qualification", m.qualification, 200),
    enrolment: line("enrolment", m.enrolment, 60),
    reviewedOn,
    goodUntil,
    keptAt: line("keptAt", m.keptAt, 500),
  };
}

export interface ReviewRow {
  id: string;
  row_id: string;
  fingerprint: string;
  state: RowReview["state"];
  reviewer: string;
  qualification: string;
  enrolment: string;
  reviewed_on: string;
  good_until: string;
  kept_at: string;
  approval_id: string;
  entered_by: string;
  released_at: Date | null;
  ended_by: string | null;
  end_reason: string | null;
}
export const REVIEW_COLUMNS = `id, row_id, fingerprint, state, reviewer, qualification, enrolment,
  reviewed_on::text, good_until::text, kept_at, approval_id, entered_by, released_at, ended_by, end_reason`;

export const reviewOf = (r: ReviewRow, same: boolean): RowReview => ({
  id: r.id,
  rowId: r.row_id,
  state: r.state,
  fingerprint: r.fingerprint,
  same,
  reviewer: r.reviewer,
  qualification: r.qualification,
  enrolment: r.enrolment,
  reviewedOn: r.reviewed_on,
  goodUntil: r.good_until,
  keptAt: r.kept_at,
  approvalId: r.approval_id,
  enteredBy: r.entered_by,
  releasedAt: r.released_at?.toISOString() ?? null,
  endedBy: r.ended_by,
  endReason: r.end_reason,
});

/** The platform's day by the database clock, in `zone`. */
export async function dayNow(tx: Tx, zone: string): Promise<string> {
  const r = await tx.query<{ day: string }>("select (now() at time zone $1)::date::text as day", [
    zone,
  ]);
  return r.rows[0]!.day;
}

/** The released reviews that count today for these rows, by row id. Names nobody. */
export async function standingReviews(
  tx: Tx,
  ruleSetId: string,
  body: RuleSetBody,
  rowIds: readonly string[],
  zone: string,
): Promise<Map<string, { id: string; goodUntil: string }>> {
  if (!rowIds.length) return new Map();
  const r = await tx.query<{ id: string; row_id: string; fingerprint: string; until: string }>(
    `select id, row_id, fingerprint, good_until::text as until from rules.row_review
      where rule_set_id = $1 and row_id = any($2::text[]) and state = 'released'
        and good_until >= (now() at time zone $3)::date`,
    [ruleSetId, rowIds, zone],
  );
  const prints = new Map(rowIds.map((id) => [id, rowFingerprint(body, id)]));
  return new Map(
    r.rows
      .filter((x) => prints.get(x.row_id) === x.fingerprint)
      .map((x) => [x.row_id, { id: x.id, goodUntil: x.until }]),
  );
}
