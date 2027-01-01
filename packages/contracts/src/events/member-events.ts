// The messages for credit co-operative societies and for groups of borrowers (Ecosystem
// Specification §6.24; Udofin PR-UDF-1008 and PR-UDF-1009; R1-D-837). `MemberAdmitted`,
// `ShareCapitalPosted`, `GroupFormed` and `CentreMeetingHeld` stand in §6.24, which names their
// facts but not their fields. The other seven names and all field names are proposed (PR-134,
// question #434) and can change until the owner has said yes.
//
// One fact, one message. A society is a lender like any other: its loan sheet is `KFSIssued`, the
// member's yes `BorrowerAccepted`, its money `LoanDisbursed`, its end `LoanClosed`. Nothing here
// sends anything. A member is a reference, never a name or a number. Money is whole paise. A schema
// checks form and order; what the law does not allow is not refused, because a person has to see it.
import { z } from "zod";
import { collateralPersonalDataProblems } from "./collateral-events.js";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";
import { linkFreeText } from "./text.js";

/** The schema version every type below starts at (the envelope's `schemaver`). */
export const MEMBER_EVENTS_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "an upper-case code");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const paisePositive = z.number().int().min(1).max(1e15);
const shares = z.number().int().min(0).max(1e9);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 in lower-case hex");
/** A time of the day in India. */
const clock = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'a time such as "09:30"');
const unique = (xs: readonly string[]) => new Set(xs).size === xs.length;

/** References: not searched for personal data. */
const IDENTIFIERS: ReadonlySet<string> = new Set([
  "lender_id",
  "member_ref",
  "member_refs",
  "membership_application_id",
  "lsp_membership_ref",
  "share_txn_id",
  "receipt_ref",
  "application_id",
  "lsp_application_ref",
  "surety_id",
  "consent_ref",
  "text_sha256",
  "group_id",
  "lsp_group_ref",
  "centre_id",
  "evidence_ref",
  "plan_ref",
  "request_id",
  "resolution_ref",
  "asked_by",
  "confirmed_by",
  "step_ref",
]);
const noPersonalData = (d: unknown, ctx: z.RefinementCtx) => {
  for (const m of collateralPersonalDataProblems(d, IDENTIFIERS))
    ctx.addIssue({ code: "custom", message: m.replace("in a collateral payload", "in a message") });
};

const problem = (ctx: z.RefinementCtx, field: string, message: string) =>
  ctx.addIssue({ code: "custom", path: [field], message });
/** `field` is there with this status, and only there. */
const withStatus =
  (status: string, field: string) =>
  (d: Readonly<Record<string, unknown>>, ctx: z.RefinementCtx) => {
    if ((d.status === status) !== (d[field] !== undefined))
      problem(ctx, field, `with ${status}, and only there`);
  };
const hoursInOrder = (d: { start_time: string; end_time: string }, ctx: z.RefinementCtx) => {
  if (d.start_time >= d.end_time) problem(ctx, "end_time", "not after start_time");
};

// ---- A society and its members --------------------------------------------------------------------

export const MEMBER_CLASSES = [
  "ORDINARY_VOTING",
  "NOMINAL",
  "ASSOCIATE",
  "NON_VOTING_SHAREHOLDER",
  "INSTITUTIONAL",
] as const;
export const SHARE_TXN_KINDS = [
  "ALLOTMENT",
  "TOP_UP",
  "TRANSFER",
  "REDEMPTION",
  "FORFEITURE",
] as const;

/** Key (lender_id, member_ref). The society took this person as a member. */
export const MemberAdmittedData = z
  .object({
    lender_id: ref,
    /** The member, by a reference made for this receiver. */
    member_ref: ref,
    member_class: z.enum(MEMBER_CLASSES),
    can_borrow: z.boolean(),
    /** The person lives or works in the area of operation. */
    in_area: z.boolean(),
    admitted_at: at,
    /** The application that it answers, and the other side's number of it. */
    membership_application_id: ref.optional(),
    lsp_membership_ref: ref.optional(),
  })
  .loose()
  .superRefine(noPersonalData);
export type MemberAdmittedData = z.infer<typeof MemberAdmittedData>;

/**
 * Key `membership_application_id`. The society refused an application. `deemed`: its time was over
 * and its Act reads silence as a no. The reason is for the person who applied.
 */
export const MembershipRefusedData = z
  .object({
    lender_id: ref,
    membership_application_id: ref,
    lsp_membership_ref: ref.optional(),
    refused_on: date,
    deemed: z.boolean(),
    reason: linkFreeText(300).optional(),
  })
  .loose()
  .refine((d) => d.deemed || d.reason !== undefined, {
    message: "a refusal by the society has a reason",
    path: ["reason"],
  })
  .superRefine(noPersonalData);
export type MembershipRefusedData = z.infer<typeof MembershipRefusedData>;

/** Key (lender_id, share_txn_id). A regulated message: share money, never a deposit. */
export const ShareCapitalPostedData = z
  .object({
    lender_id: ref,
    share_txn_id: ref,
    member_ref: ref,
    kind: z.enum(SHARE_TXN_KINDS),
    amount_paise: paisePositive,
    shares_after: shares,
    receipt_ref: ref.optional(),
    posted_at: at,
    /** Where the shares were bought for a loan. */
    application_id: ref.optional(),
    lsp_application_ref: ref.optional(),
  })
  .loose()
  .superRefine(noPersonalData);
export type ShareCapitalPostedData = z.infer<typeof ShareCapitalPostedData>;

// ---- Sureties ------------------------------------------------------------------------------------

export const SURETY_OFFER_STATUSES = ["OFFERED", "WITHDRAWN"] as const;

/**
 * Key (surety_id, status). A regulated message: a member says yes, in their own account, to stand
 * surety for the loan of another, or takes the yes back before the society has answered. A no is
 * not told. `text_sha256` is the text that the person read.
 */
export const SuretyOfferedData = z
  .object({
    surety_id: ref,
    status: z.enum(SURETY_OFFER_STATUSES),
    lsp_application_ref: ref,
    application_id: ref.optional(),
    /** The member who stands surety; never the one who borrows. */
    member_ref: ref,
    consent_ref: ref,
    text_sha256: sha256,
    offered_at: at,
    withdrawn_at: at.optional(),
  })
  .loose()
  .superRefine(withStatus("WITHDRAWN", "withdrawn_at"))
  .refine(
    (d) => d.withdrawn_at === undefined || Date.parse(d.withdrawn_at) >= Date.parse(d.offered_at),
    { message: "before offered_at", path: ["withdrawn_at"] },
  )
  .superRefine(noPersonalData);
export type SuretyOfferedData = z.infer<typeof SuretyOfferedData>;

/**
 * Key `surety_id`. A regulated message: the society takes the surety, or not. It gives no reason,
 * because the borrower and the surety would read something about each other.
 */
export const SuretyAnsweredData = z
  .object({
    surety_id: ref,
    answer: z.enum(["TAKEN", "NOT_TAKEN"]),
    lsp_application_ref: ref,
    application_id: ref.optional(),
    answered_at: at,
  })
  .strict();
export type SuretyAnsweredData = z.infer<typeof SuretyAnsweredData>;

// ---- Groups --------------------------------------------------------------------------------------

/** A joint liability group, and a self-help group. */
export const GROUP_TYPES = ["JLG", "SHG"] as const;
const members = z.array(ref).min(2).max(50).refine(unique, "a member twice");

/**
 * Key `group_id`. The lender recognised the group. A group without a centre uses its `group_id` as
 * `centre_id`. `evidence_ref` is the group recognition test, so it is there for every JLG.
 */
export const GroupFormedData = z
  .object({
    group_id: ref,
    group_type: z.enum(GROUP_TYPES),
    centre_id: ref,
    member_refs: members,
    evidence_ref: ref.optional(),
    formed_at: at,
    /** The other side's number of the group. */
    lsp_group_ref: ref.optional(),
  })
  .loose()
  .refine((d) => d.group_type !== "JLG" || d.evidence_ref !== undefined, {
    message: "a JLG with the evidence of its test",
    path: ["evidence_ref"],
  })
  .superRefine(noPersonalData);
export type GroupFormedData = z.infer<typeof GroupFormedData>;

/** Key (group_id, member_ref). One member is no longer in the group. The loan of that person stays as it is. */
export const GroupMemberLeftData = z
  .object({
    group_id: ref,
    member_ref: ref,
    /** Who ended it. Never why. */
    ended_by: z.enum(["MEMBER", "LENDER"]),
    left_at: at,
  })
  .strict();
export type GroupMemberLeftData = z.infer<typeof GroupMemberLeftData>;

export const WEEKDAYS = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
] as const;
export const MEETING_PLACE_STATUSES = ["AGREED", "ENDED"] as const;
const hours = { start_time: clock, end_time: clock };

/**
 * Key (plan_ref, version). Every member agreed to this day, hour and place. `ENDED`: one of them
 * took the yes back, or another place counts. The highest version counts.
 */
export const MeetingPlaceAgreedData = z
  .object({
    plan_ref: ref,
    version: z.number().int().min(1).max(1e6),
    status: z.enum(MEETING_PLACE_STATUSES),
    group_id: ref,
    centre_id: ref,
    weekday: z.enum(WEEKDAYS),
    ...hours,
    /** A public place, in words. */
    place: linkFreeText(120),
    /** All members on that day. */
    member_refs: members,
    agreed_at: at,
    ended_at: at.optional(),
  })
  .loose()
  .superRefine(hoursInOrder)
  .superRefine(withStatus("ENDED", "ended_at"))
  .superRefine(noPersonalData);
export type MeetingPlaceAgreedData = z.infer<typeof MeetingPlaceAgreedData>;

/**
 * Key (centre_id, meeting_date). A meeting was held. It tells who came, never what anybody paid:
 * money is told by `GroupCollectionPosted` alone. So no other field passes.
 */
export const CentreMeetingHeldData = z
  .object({
    centre_id: ref,
    group_id: ref.optional(),
    meeting_date: date,
    place: linkFreeText(120),
    ...hours,
    attendance: z
      .array(z.object({ member_ref: ref, came: z.boolean() }).strict())
      .min(1)
      .max(500)
      .refine((xs) => unique(xs.map((x) => x.member_ref)), "a member twice"),
    /** What the lender's person confirmed about the conduct of the meeting, by code. */
    conduct: z.array(code).max(20).refine(unique, "a point twice").optional(),
    /** By code; words about a person do not travel. */
    issues: z.array(code).max(20).refine(unique, "an issue twice").optional(),
    next_meeting: date.optional(),
    closed_at: at,
  })
  .strict()
  .superRefine(hoursInOrder)
  .refine((d) => d.next_meeting === undefined || d.next_meeting > d.meeting_date, {
    message: "not after meeting_date",
    path: ["next_meeting"],
  })
  .superRefine(noPersonalData);
export type CentreMeetingHeldData = z.infer<typeof CentreMeetingHeldData>;

// ---- One loan to a self-help group ---------------------------------------------------------------

export const GROUP_LOAN_REQUEST_STATUSES = ["REQUESTED", "WITHDRAWN"] as const;

/**
 * Key (request_id, status). A self-help group asks for one loan to the group. Two of its office
 * holders wrote and confirmed it, and each member said yes to their own part; the parts together
 * are the amount. Nobody answers for the part of another.
 */
export const GroupLoanRequestedData = z
  .object({
    request_id: ref,
    status: z.enum(GROUP_LOAN_REQUEST_STATUSES),
    group_id: ref,
    amount_paise: paisePositive,
    purpose: linkFreeText(200),
    resolution_ref: ref,
    resolution_date: date,
    resolution_valid_until: date,
    asked_by: ref,
    confirmed_by: ref,
    parts: z
      .array(
        z
          .object({
            member_ref: ref,
            amount_paise: paisePositive,
            consent_ref: ref,
            agreed_at: at,
          })
          .strict(),
      )
      .min(2)
      .max(50)
      .refine((xs) => unique(xs.map((x) => x.member_ref)), "a member twice"),
    requested_at: at,
    withdrawn_at: at.optional(),
  })
  .loose()
  .refine((d) => d.asked_by !== d.confirmed_by, {
    message: "two office holders",
    path: ["confirmed_by"],
  })
  .refine((d) => d.resolution_valid_until > d.resolution_date, {
    message: "not after resolution_date",
    path: ["resolution_valid_until"],
  })
  .refine((d) => d.parts.reduce((t, p) => t + p.amount_paise, 0) === d.amount_paise, {
    message: "the parts together are the amount",
    path: ["parts"],
  })
  .superRefine(withStatus("WITHDRAWN", "withdrawn_at"))
  .superRefine(noPersonalData);
export type GroupLoanRequestedData = z.infer<typeof GroupLoanRequestedData>;

export const GROUP_LOAN_STEPS = [
  "RECEIVED",
  "SANCTIONED",
  "DECLINED",
  "PAID_OUT",
  "CLOSED",
] as const;

/**
 * Key (request_id, step). What the lender did with the request. The borrower is the group, so no
 * member has this loan: §6.2 and §6.3 send nothing about it.
 */
export const GroupLoanStepRecordedData = z
  .object({
    request_id: ref,
    step: z.enum(GROUP_LOAN_STEPS),
    /** A date in India. */
    done_on: date,
    /** The lender's number of it: with `SANCTIONED` and `PAID_OUT`, and only there. */
    step_ref: ref.optional(),
    recorded_at: at,
  })
  .strict()
  .refine(
    (d) => (d.step === "SANCTIONED" || d.step === "PAID_OUT") === (d.step_ref !== undefined),
    { message: "with SANCTIONED and PAID_OUT, and only there", path: ["step_ref"] },
  );
export type GroupLoanStepRecordedData = z.infer<typeof GroupLoanStepRecordedData>;

// ---- The registry --------------------------------------------------------------------------------

const spec = (name: string, schema: z.ZodType, key: readonly string[]) =>
  domainEventSpec("members", name, schema, key);

/** `GroupCollectionPosted` has no schema yet: no product asked for it. */
export const MEMBER_EVENTS = Object.freeze({
  MemberAdmitted: spec("MemberAdmitted", MemberAdmittedData, ["lender_id", "member_ref"]),
  MembershipRefused: spec("MembershipRefused", MembershipRefusedData, [
    "membership_application_id",
  ]),
  ShareCapitalPosted: spec("ShareCapitalPosted", ShareCapitalPostedData, [
    "lender_id",
    "share_txn_id",
  ]),
  SuretyOffered: spec("SuretyOffered", SuretyOfferedData, ["surety_id", "status"]),
  SuretyAnswered: spec("SuretyAnswered", SuretyAnsweredData, ["surety_id"]),
  GroupFormed: spec("GroupFormed", GroupFormedData, ["group_id"]),
  GroupMemberLeft: spec("GroupMemberLeft", GroupMemberLeftData, ["group_id", "member_ref"]),
  MeetingPlaceAgreed: spec("MeetingPlaceAgreed", MeetingPlaceAgreedData, ["plan_ref", "version"]),
  CentreMeetingHeld: spec("CentreMeetingHeld", CentreMeetingHeldData, [
    "centre_id",
    "meeting_date",
  ]),
  GroupLoanRequested: spec("GroupLoanRequested", GroupLoanRequestedData, ["request_id", "status"]),
  GroupLoanStepRecorded: spec("GroupLoanStepRecorded", GroupLoanStepRecordedData, [
    "request_id",
    "step",
  ]),
} satisfies Record<string, DomainEventSpec>);
export type MemberEventName = keyof typeof MEMBER_EVENTS;

/** The key of one event, as `field=value` pairs joined by `|`. */
export const memberIdempotencyKey = (
  name: MemberEventName,
  data: Readonly<Record<string, unknown>>,
): string => domainIdempotencyKey(MEMBER_EVENTS[name], data);
