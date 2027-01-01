// The messages for societies and groups (Udofin PR-UDF-1008 and PR-UDF-1009; R1-D-837): key,
// signature, a valid message, and what is refused.
import { describe, expect, it } from "vitest";
import {
  MEMBER_EVENTS,
  MemberCheckAnswer,
  MemberCheckRequest,
  MembershipApplicationReceipt,
  MembershipApplicationRequest,
  LOAN_STEPS,
  ORIGINATION_EVENTS,
  memberIdempotencyKey,
  type MemberEventName,
} from "./index.js";

const at = "2027-01-04T10:00:00+05:30";
const later = "2027-01-11T10:00:00+05:30";
const parts = [
  { member_ref: "mbr_1", amount_paise: 300_000, consent_ref: "cna_1", agreed_at: at },
  { member_ref: "mbr_2", amount_paise: 200_000, consent_ref: "cna_2", agreed_at: at },
];

type Case = [
  key: string,
  regulated: boolean,
  good: Record<string, unknown>,
  bad: Record<string, unknown>[],
];
const CASES: Record<MemberEventName, Case> = {
  MemberAdmitted: [
    "lender_id=lnd_1|member_ref=mbr_1",
    false,
    {
      lender_id: "lnd_1",
      member_ref: "mbr_1",
      member_class: "ORDINARY_VOTING",
      can_borrow: true,
      in_area: true,
      admitted_at: at,
      membership_application_id: "map_1",
    },
    [
      { member_class: "VOTING" },
      { can_borrow: undefined },
      { in_area: undefined },
      { member_ref: "A Name" },
      { phone: "9876543210" },
    ],
  ],
  MembershipRefused: [
    "membership_application_id=map_1",
    false,
    {
      lender_id: "lnd_1",
      membership_application_id: "map_1",
      refused_on: "2027-01-04",
      deemed: false,
      reason: "Outside the area of operation",
    },
    [{ reason: undefined }, { deemed: undefined }, { reason: "see www.example.com" }],
  ],
  ShareCapitalPosted: [
    "lender_id=lnd_1|share_txn_id=sht_1",
    true,
    {
      lender_id: "lnd_1",
      share_txn_id: "sht_1",
      member_ref: "mbr_1",
      kind: "TOP_UP",
      amount_paise: 50_000,
      shares_after: 12,
      receipt_ref: "rcp_1",
      posted_at: at,
    },
    [{ kind: "DEPOSIT" }, { amount_paise: 0 }, { shares_after: -1 }, { posted_at: undefined }],
  ],
  SuretyOffered: [
    "surety_id=sur_1|status=OFFERED",
    true,
    {
      surety_id: "sur_1",
      status: "OFFERED",
      lsp_application_ref: "lsp_1",
      member_ref: "mbr_2",
      consent_ref: "cna_1",
      text_sha256: "a".repeat(64),
      offered_at: at,
    },
    [
      { status: "REFUSED" },
      { status: "WITHDRAWN" },
      { withdrawn_at: later },
      { status: "WITHDRAWN", withdrawn_at: "2027-01-03T10:00:00+05:30" },
      { text_sha256: undefined },
      { consent_ref: undefined },
      { income: "ABCDE1234F" },
    ],
  ],
  SuretyAnswered: [
    "surety_id=sur_1",
    true,
    { surety_id: "sur_1", answer: "NOT_TAKEN", lsp_application_ref: "lsp_1", answered_at: at },
    [{ answer: "NO" }, { reason: "in arrears" }, { lsp_application_ref: undefined }],
  ],
  GroupFormed: [
    "group_id=grp_1",
    false,
    {
      group_id: "grp_1",
      group_type: "JLG",
      centre_id: "grp_1",
      member_refs: ["mbr_1", "mbr_2"],
      evidence_ref: "grt_1",
      formed_at: at,
    },
    [
      { evidence_ref: undefined },
      { group_type: "CLUB" },
      { centre_id: undefined },
      { member_refs: ["mbr_1"] },
      { member_refs: ["mbr_1", "mbr_1"] },
    ],
  ],
  GroupMemberLeft: [
    "group_id=grp_1|member_ref=mbr_1",
    false,
    { group_id: "grp_1", member_ref: "mbr_1", ended_by: "MEMBER", left_at: at },
    [{ ended_by: "GROUP" }, { reason: "debt" }, { left_at: undefined }],
  ],
  MeetingPlaceAgreed: [
    "plan_ref=pln_1|version=1",
    false,
    {
      plan_ref: "pln_1",
      version: 1,
      status: "AGREED",
      group_id: "grp_1",
      centre_id: "grp_1",
      weekday: "MONDAY",
      start_time: "09:30",
      end_time: "10:15",
      place: "Village hall",
      member_refs: ["mbr_1", "mbr_2"],
      agreed_at: at,
    },
    [
      { weekday: "Monday" },
      { start_time: "9:30" },
      { end_time: "09:30" },
      { end_time: "24:00" },
      { status: "ENDED" },
      { ended_at: later },
      { place: "House of 9876543210" },
      { version: 0 },
    ],
  ],
  CentreMeetingHeld: [
    "centre_id=grp_1|meeting_date=2027-01-04",
    false,
    {
      centre_id: "grp_1",
      meeting_date: "2027-01-04",
      place: "Village hall",
      start_time: "09:30",
      end_time: "10:15",
      attendance: [
        { member_ref: "mbr_1", came: true },
        { member_ref: "mbr_2", came: false },
      ],
      conduct: ["NO_FORCE"],
      next_meeting: "2027-01-11",
      closed_at: at,
    },
    [
      { receipts: [{ receipt_no: "1", amount_paise: 100, mode: "CASH" }] },
      { amount_paise: 100 },
      { note: "she did not pay" },
      { attendance: [] },
      { attendance: [{ member_ref: "mbr_1", came: true, paid: true }] },
      {
        attendance: [
          { member_ref: "mbr_1", came: true },
          { member_ref: "mbr_1", came: false },
        ],
      },
      { next_meeting: "2027-01-04" },
    ],
  ],
  GroupLoanRequested: [
    "request_id=glr_1|status=REQUESTED",
    false,
    {
      request_id: "glr_1",
      status: "REQUESTED",
      group_id: "grp_1",
      amount_paise: 500_000,
      purpose: "Seeds and a pump",
      resolution_ref: "res_1",
      resolution_date: "2027-01-02",
      resolution_valid_until: "2028-01-02",
      asked_by: "mbr_1",
      confirmed_by: "mbr_2",
      parts,
      requested_at: at,
    },
    [
      { confirmed_by: "mbr_1" },
      { amount_paise: 500_001 },
      { parts: [parts[0]] },
      { parts: [parts[0], { ...parts[1], member_ref: "mbr_1" }] },
      { parts: [parts[0], { ...parts[1], agreed_at: undefined }] },
      { resolution_valid_until: "2027-01-02" },
      { status: "WITHDRAWN" },
    ],
  ],
  GroupLoanStepRecorded: [
    "request_id=glr_1|step=SANCTIONED",
    false,
    {
      request_id: "glr_1",
      step: "SANCTIONED",
      done_on: "2027-01-06",
      step_ref: "SAN-1",
      recorded_at: at,
    },
    [{ step: "RECEIVED" }, { step_ref: undefined }, { step: "LATE" }, { reason: "x" }],
  ],
};
const ok = (name: MemberEventName, data: unknown) =>
  MEMBER_EVENTS[name].schema.safeParse(data).success;

describe("the messages for societies and groups (PR-UDF-1008, PR-UDF-1009)", () => {
  it.each(Object.entries(CASES))("%s", (n, [key, regulated, good, bad]) => {
    const name = n as MemberEventName;
    expect(MEMBER_EVENTS[name].type).toBe(`in.infrabyx.members.${name}.v1`);
    expect(MEMBER_EVENTS[name].regulated).toBe(regulated);
    expect(MEMBER_EVENTS[name].schema.safeParse(good).error).toBeUndefined();
    expect(memberIdempotencyKey(name, good)).toBe(key);
    for (const change of bad)
      expect(ok(name, { ...good, ...change }), JSON.stringify(change)).toBe(false);
  });

  it("takes a yes that was taken back, a place that no longer counts, and a request taken back", () => {
    const as = (n: MemberEventName, change: Record<string, unknown>) =>
      ok(n, { ...CASES[n][2], ...change });
    expect(as("SuretyOffered", { status: "WITHDRAWN", withdrawn_at: later })).toBe(true);
    expect(as("MeetingPlaceAgreed", { version: 2, status: "ENDED", ended_at: later })).toBe(true);
    expect(as("GroupLoanRequested", { status: "WITHDRAWN", withdrawn_at: later })).toBe(true);
  });

  it("takes a self-help group without a test, and a refusal by silence without a reason", () => {
    const [, , group] = CASES.GroupFormed;
    expect(ok("GroupFormed", { ...group, group_type: "SHG", evidence_ref: undefined })).toBe(true);
    const [, , no] = CASES.MembershipRefused;
    expect(ok("MembershipRefused", { ...no, deemed: true, reason: undefined })).toBe(true);
  });

  it("lets a meeting before 08:00 through, so that a person sees it", () => {
    const [, , held] = CASES.CentreMeetingHeld;
    expect(ok("CentreMeetingHeld", { ...held, start_time: "06:30" })).toBe(true);
  });
});

describe("a society's loan travels in the messages of every loan (§6.24)", () => {
  const application = {
    lsp_application_ref: "lsp_1",
    applicants: [{ applicant_ref: "apl_1", role: "PRIMARY" }],
    kyc_evidence_refs: [],
    bureau_refs: [],
    aa_refs: [],
    documents: [],
    consents: ["cna_1"],
  };
  const applies = (d: unknown) =>
    ORIGINATION_EVENTS.ApplicationSubmitted.schema.safeParse(d).success;

  it("names the kind of lender, and is never one of the offers", () => {
    const society = { ...application, lender_type: "NON_RE_SOCIETY" };
    expect(applies(application)).toBe(true);
    expect(applies(society)).toBe(true);
    expect(applies({ ...society, offer_ref: "off_1" })).toBe(false);
    expect(applies({ ...application, lender_type: "RE", offer_ref: "off_1" })).toBe(true);
    expect(applies({ ...application, lender_type: "BANK" })).toBe(false);
  });

  it("has the shares and the place for a dispute on its loan sheet", () => {
    const sheet = {
      kfs_id: "kfs_1",
      version: 1,
      application_id: "app_1",
      proposal_no: "SHEET-1",
      validity_expiry: later,
      apr_bp: 1200,
      document_sha256: "a".repeat(64),
      share_capital_paise: 50_000,
      dispute_forum: "The Registrar of the society's State",
    };
    const issues = (d: unknown) => ORIGINATION_EVENTS.KFSIssued.schema.safeParse(d).success;
    expect(issues(sheet)).toBe(true);
    expect(issues({ ...sheet, share_capital_paise: -1 })).toBe(false);
  });

  it("tells the signature on the society's paper as a step", () => {
    expect(LOAN_STEPS).toContain("AGREEMENT_SIGNED");
  });
});

describe("the two calls to a society (§6.24)", () => {
  const active = {
    status: "ACTIVE",
    member_ref: "mbr_1",
    member_class: "ORDINARY_VOTING",
    can_borrow: true,
    can_stand_surety: false,
    of_director: false,
    shares: 10,
    checked_at: at,
  };
  it("asks with the member's number, one purpose and a consent", () => {
    const ask = { member_no: "A/1234 56", purpose: "BORROW", consent_ref: "cna_1" };
    expect(MemberCheckRequest.safeParse(ask).success).toBe(true);
    for (const bad of [
      { member_no: "" },
      { purpose: "LOOK" },
      { consent_ref: undefined },
      { x: 1 },
    ])
      expect(MemberCheckRequest.safeParse({ ...ask, ...bad }).success).toBe(false);
  });

  it("answers six facts for an active member, and none for anybody else", () => {
    expect(MemberCheckAnswer.safeParse(active).success).toBe(true);
    expect(MemberCheckAnswer.safeParse({ status: "DEFAULTER", checked_at: at }).success).toBe(true);
    expect(MemberCheckAnswer.safeParse({ ...active, status: "DEFAULTER" }).success).toBe(false);
    expect(MemberCheckAnswer.safeParse({ ...active, shares: undefined }).success).toBe(false);
    expect(MemberCheckAnswer.safeParse({ ...active, pan: "ABCDE1234F" }).success).toBe(false);
  });

  const apply = {
    lsp_membership_ref: "lmr_1",
    applicant: { name: "A Person", address: "12 Market Road, Pune", work: "Teacher" },
    nominee: { name: "B Person" },
    kyc_evidence_refs: ["kyc_1"],
    area_proof_refs: [],
    other_society: false,
    by_laws_accepted: true,
    consent_ref: "cna_1",
    applied_at: at,
  };
  it("takes an application, and never an identity number in it", () => {
    const takes = (d: unknown) => MembershipApplicationRequest.safeParse(d).success;
    expect(takes(apply)).toBe(true);
    expect(takes({ ...apply, by_laws_accepted: false })).toBe(false);
    expect(takes({ ...apply, other_society_borrowings_paise: 100 })).toBe(false);
    expect(takes({ ...apply, other_society: true, other_society_borrowings_paise: 100 })).toBe(
      true,
    );
    expect(takes({ ...apply, applicant: { ...apply.applicant, work: "ABCDE1234F" } })).toBe(false);
  });

  it("gets a receipt with the last day and what silence means", () => {
    const got = { membership_application_id: "map_1", received_on: "2027-01-04" };
    const takes = (d: unknown) => MembershipApplicationReceipt.safeParse(d).success;
    expect(takes(got)).toBe(true);
    expect(takes({ ...got, decide_by: "2027-05-04", silence: "REFUSED" })).toBe(true);
    expect(takes({ ...got, silence: "REFUSED" })).toBe(false);
    expect(takes({ ...got, decide_by: "2027-01-03" })).toBe(false);
  });
});
