// The two calls of Ecosystem Specification §6.24 that an LSP makes to a society's own system: is
// this person a member, and an application for membership (Udofin PR-UDF-1008; R1-D-837). §6.24
// names their facts but not their fields, so the names are proposed (PR-134, question #434).
//
// Schemas and paths only: nothing here calls a society. What an LSP asks may have no more fields;
// what a society answers may.
import { z } from "zod";
import { collateralPersonalDataProblems } from "./collateral-events.js";
import { MEMBER_CLASSES } from "./member-events.js";
import { linkFreeText } from "./text.js";

/**
 * `POST`, LSP to society, scope `members.member:read`. The member number goes in the body: §6.24
 * has it in the address (`GET /v1/societies/{id}/members/{ref}`), where every log on the way would
 * keep it.
 */
export const MEMBER_CHECK_PATH = "/v1/societies/{id}/member-checks";
/** `POST`, LSP to society, scope `members.application:write`; `Idempotency-Key` is required. */
export const MEMBERSHIP_APPLICATION_PATH = "/v1/societies/{id}/membership-applications";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const paise = z.number().int().min(0).max(1e15);
const bool = z.boolean();

/** References of both sides: not searched for an Aadhaar number, a PAN or a contact. */
const IDENTIFIERS: ReadonlySet<string> = new Set([
  "member_no",
  "member_ref",
  "consent_ref",
  "lsp_membership_ref",
  "membership_application_id",
  "kyc_evidence_refs",
  "area_proof_refs",
]);
const noIdentityNumber = (d: unknown, ctx: z.RefinementCtx) => {
  for (const m of collateralPersonalDataProblems(d, IDENTIFIERS))
    ctx.addIssue({
      code: "custom",
      message: m.replace("in a collateral payload", "in a call to a society"),
    });
};

/** What the member is asked about: a loan of their own, or standing surety for another. */
export const MEMBER_CHECK_PURPOSES = ["BORROW", "STAND_SURETY"] as const;
export const MemberCheckRequest = z
  .object({
    /** As the person typed it. It goes to this society only. */
    member_no: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 ./-]{0,39}$/, "a member number"),
    purpose: z.enum(MEMBER_CHECK_PURPOSES),
    consent_ref: ref,
  })
  .strict();
export type MemberCheckRequest = z.infer<typeof MemberCheckRequest>;

export const MEMBER_STATUSES = [
  "ACTIVE",
  "DEFAULTER",
  "RESIGNED",
  "EXPELLED",
  "DECEASED",
  "NOT_FOUND",
] as const;
const ONLY_ACTIVE = [
  "member_ref",
  "member_class",
  "can_borrow",
  "can_stand_surety",
  "of_director",
  "shares",
] as const;

/**
 * The society's answer. The six facts are there for an active member, and for nobody else. The
 * person reads "please contact your society" for every other status, never which one it is.
 */
export const MemberCheckAnswer = z
  .object({
    status: z.enum(MEMBER_STATUSES),
    member_ref: ref.optional(),
    member_class: z.enum(MEMBER_CLASSES).optional(),
    can_borrow: bool.optional(),
    can_stand_surety: bool.optional(),
    /** A director of the society or a relative of one: the board decides without that person. */
    of_director: bool.optional(),
    shares: z.number().int().min(0).max(1e9).optional(),
    checked_at: at,
  })
  .loose()
  .superRefine((d, ctx) => {
    for (const f of ONLY_ACTIVE)
      if ((d.status === "ACTIVE") !== (d[f] !== undefined))
        ctx.addIssue({ code: "custom", path: [f], message: "with ACTIVE, and only there" });
  })
  .superRefine(noIdentityNumber);
export type MemberCheckAnswer = z.infer<typeof MemberCheckAnswer>;

/**
 * An application for membership. It holds what the person wrote, for this society alone: seal it at
 * rest and empty it once the society has answered. Never an Aadhaar number, a PAN or an account.
 */
export const MembershipApplicationRequest = z
  .object({
    lsp_membership_ref: ref,
    applicant: z
      .object({ name: linkFreeText(120), address: linkFreeText(500), work: linkFreeText(120) })
      .strict(),
    nominee: z.object({ name: linkFreeText(120) }).strict(),
    kyc_evidence_refs: z.array(ref).max(20),
    /** What shows that the person lives or works in the area of operation. */
    area_proof_refs: z.array(ref).max(10),
    /** Member of another credit society, and what the person owes there. */
    other_society: bool,
    other_society_borrowings_paise: paise.optional(),
    /** The person agrees to keep the by-laws; never a bare default. */
    by_laws_accepted: z.literal(true),
    consent_ref: ref,
    applied_at: at,
  })
  .strict()
  .refine((d) => d.other_society || d.other_society_borrowings_paise === undefined, {
    message: "with other_society, and only there",
    path: ["other_society_borrowings_paise"],
  })
  .superRefine(noIdentityNumber);
export type MembershipApplicationRequest = z.infer<typeof MembershipApplicationRequest>;

/**
 * The society has the application. `decide_by` is the last day that its Act gives it, and `silence`
 * what its Act says when that day passes. `MemberAdmitted` or `MembershipRefused` tells the answer.
 */
export const MembershipApplicationReceipt = z
  .object({
    membership_application_id: ref,
    received_on: date,
    decide_by: date.optional(),
    silence: z.enum(["REFUSED", "ADMITTED"]).optional(),
  })
  .loose()
  .refine((d) => d.decide_by === undefined || d.decide_by >= d.received_on, {
    message: "before received_on",
    path: ["decide_by"],
  })
  .refine((d) => d.silence === undefined || d.decide_by !== undefined, {
    message: "with decide_by, and only there",
    path: ["silence"],
  })
  .superRefine(noIdentityNumber);
export type MembershipApplicationReceipt = z.infer<typeof MembershipApplicationReceipt>;
