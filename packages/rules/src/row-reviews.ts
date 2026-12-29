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

/** A condition with the declaration of everything it names. */
function condition(body: RuleSetBody, when: string) {
  const words = new Set(when.match(/[A-Za-z_][A-Za-z0-9_]*/g));
  return {
    when,
    inputs: body.inputs.filter((i) => words.has(i.name)),
    parameters: (body.parameters ?? []).filter((p) => words.has(p.name)),
  };
}

/**
 * The row's own law: the row, the declaration of every input, parameter and output it names, and how
 * the table answers. Its help key is not law.
 */
export function rowFingerprint(body: RuleSetBody, rowId: string): string {
  const row = body.rows.find((r) => r.id === rowId);
  if (!row) throw new IpbError("IPB-RULE-001", { detail: `there is no row ${rowId}` });
  const { help_key: _, ...law } = row;
  return canonicalDigest({
    row: law,
    hit: body.hit_policy,
    ...condition(body, row.when),
    outputs: body.outputs.filter((o) => Object.hasOwn(row.then, o.name)),
  });
}

/**
 * Reviewed rows of a `first` table that keep their review from `was` to `is`, but may answer cases that
 * a row before them took in `was`, because that row is gone, stands later or has another condition.
 * The review of a row does not fall with another row, so the people who publish the table are told.
 */
export function widenedRows(was: RuleSetBody, is: RuleSetBody): string[] {
  if (is.hit_policy !== "first" || was.hit_policy !== "first") return [];
  const conditions = (b: RuleSetBody) => b.rows.map((r) => canonicalDigest(condition(b, r.when)));
  const [then, now] = [conditions(was), conditions(is)];
  const old = new Map(was.rows.map((r, i) => [r.id, i]));
  return is.rows.flatMap((r, i) => {
    const o = r.review ? old.get(r.id) : undefined;
    if (o === undefined || rowFingerprint(was, r.id) !== rowFingerprint(is, r.id)) return [];
    const before = new Set(now.slice(0, i));
    return then.slice(0, o).every((c) => before.has(c)) ? [] : [r.id];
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
export function reviewFacts(m: RowReviewInput, today: string, maxDays = ROW_REVIEW_MAX_DAYS) {
  const reviewedOn = day("reviewedOn", m.reviewedOn);
  const goodUntil = day("goodUntil", m.goodUntil);
  const days = (Date.parse(goodUntil) - Date.parse(reviewedOn)) / 86_400_000;
  if (reviewedOn > today) bad("reviewedOn is not in the future");
  if (goodUntil < today) bad("goodUntil has passed");
  if (days < 0 || days > maxDays) bad(`goodUntil is at most ${maxDays} days after reviewedOn`);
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
  rule_set_id: string;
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
  entered_at: Date;
  released_at: Date | null;
  ended_by: string | null;
  replaced_by: string | null;
  end_reason: string | null;
}
export const REVIEW_SELECT = `select v.id, v.rule_set_id, v.row_id, v.fingerprint, v.state, v.reviewed_on::text, v.good_until::text, v.approval_id, v.entered_by, v.entered_at, v.released_at,
    v.ended_by, v.replaced_by, p.reviewer, p.qualification, p.enrolment, p.kept_at, p.end_reason
  from rules.row_review v join rules.row_reviewer p on p.review_id = v.id`;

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
  replacedBy: r.replaced_by,
  endReason: r.end_reason,
});

/** The platform's day by the database clock, in `zone`. */
export async function dayNow(tx: Tx, zone: string): Promise<string> {
  const r = await tx.query<{ day: string }>("select (now() at time zone $1)::date::text as day", [
    zone,
  ]);
  return r.rows[0]!.day;
}

/** The fingerprint of each row of a body that asks for a review; kept with the version (rules/0008). */
export const rowPrints = (body: RuleSetBody): Record<string, string> =>
  Object.fromEntries(reviewedRows(body).map((id) => [id, rowFingerprint(body, id)]));

export type RowReviewState =
  "reviewed" | "not_reviewed" | "waiting" | "changed" | "expired" | "ended";

/** Whether each of these rows has a review that counts today, and if not, why. Names nobody. */
export async function reviewStates(
  tx: Tx,
  ruleSetId: string,
  body: RuleSetBody,
  rowIds: readonly string[],
  zone: string,
): Promise<Map<string, { state: RowReviewState; id: string | null; goodUntil: string | null }>> {
  if (!rowIds.length) return new Map();
  const r = await tx.query<{
    row_id: string;
    state: RowReviewState;
    review_id: string | null;
    until: string | null;
  }>(
    `select row_id, state, review_id, good_until::text as until
       from rules.row_review_states($1, $2::jsonb, (now() at time zone $3)::date)`,
    [
      ruleSetId,
      JSON.stringify(Object.fromEntries(rowIds.map((id) => [id, rowFingerprint(body, id)]))),
      zone,
    ],
  );
  return new Map(
    r.rows.map((x) => [x.row_id, { state: x.state, id: x.review_id, goodUntil: x.until }]),
  );
}

/** Give the versions of an older release the fingerprints that `rules.rows_held` compares (rules/0008). */
export async function fillRowPrints(tx: Tx, ruleSetId: string): Promise<void> {
  const r = await tx.query<{ version: number; body: RuleSetBody }>(
    `select version, body from rules.rule_set_version
      where rule_set_id = $1 and row_prints is null for update`,
    [ruleSetId],
  );
  for (const v of r.rows)
    await tx.query(
      `update rules.rule_set_version set row_prints = $3::jsonb
        where rule_set_id = $1 and version = $2`,
      [ruleSetId, v.version, JSON.stringify(rowPrints(v.body))],
    );
}
