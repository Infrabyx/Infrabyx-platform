// The messages for the later loans (Udofin PR-UDF-1007; R1-D-831): key, signature, a valid message,
// and what is refused. The names are those of v1.9 (PR-131).
import { describe, expect, it } from "vitest";
import {
  COLLATERAL_EVENTS,
  LATER_LOAN_EVENTS,
  LOAN_QUESTIONS,
  LOAN_STEPS,
  LOAN_STEPS_TOLD_ELSEWHERE,
  laterLoanIdempotencyKey,
  type LaterLoanEventName,
  type LoanAnswerForm,
  type LoanQuestionKind,
} from "./index.js";

const at = "2027-01-04T10:00:00+05:30";
const later = "2027-01-11T10:00:00+05:30";
const details = {
  application_id: "app_1",
  details_version: 1,
  loan_kind: "GOLD",
  consent_ref: "cna_1",
  answers: [
    { question: "METAL", code: "GOLD" },
    { question: "WEIGHT", grams: "24.50" },
    { question: "BELONGS_TO_BORROWER", yes: true },
  ],
  provided_at: at,
};
const answers = (...a: unknown[]) => ({ answers: a });

type Case = [
  key: string,
  regulated: boolean,
  good: Record<string, unknown>,
  bad: Record<string, unknown>[],
];
const CASES: Record<LaterLoanEventName, Case> = {
  LoanDetailsProvided: [
    "application_id=app_1|details_version=1",
    false,
    details,
    [
      { application_id: undefined },
      { consent_ref: undefined },
      { details_version: 0 },
      { loan_kind: "gold" },
      answers(),
      answers({ question: "METAL" }),
      answers({ question: "METAL", code: "GOLD", text: "gold" }),
      answers({ question: "METAL", code: "GOLD", remark: "x" }),
      answers({ question: "METAL", code: "GOLD" }, { question: "METAL", code: "SILVER" }),
      answers({ question: "METAL", text: "gold" }),
      answers({ question: "WEIGHT", grams: 24.5 }),
      answers({ question: "WEIGHT", grams: "0" }),
      answers({ question: "OTHER", text: "call 9876543210" }),
      answers({ question: "OTHER", text: "ABCDE1234F" }),
      answers({ question: "OTHER", text: "see www.example.com" }),
      answers({ question: "OTHER", amount_paise: 1.5 }),
      { note: "a@b.example" },
    ],
  ],
  LoanStepRecorded: [
    "application_id=app_1|step_ref=stp_1",
    false,
    {
      application_id: "app_1",
      step_ref: "stp_1",
      step: "STAGE_REACHED",
      done_on: "2027-01-04",
      stage_pct: "40.00",
      recorded_at: at,
    },
    [
      { stage_pct: undefined },
      { step: "VALUED" },
      { stage_pct: "101" },
      { stage_pct: 40 },
      { done_on: at },
      { step: "valued" },
    ],
  ],
  PayeeConfirmationRequested: [
    "confirmation_id=pcf_1|status=ASKED",
    true,
    {
      application_id: "app_1",
      confirmation_id: "pcf_1",
      status: "ASKED",
      payee_role: "BUILDER",
      payee_name: "Demo Homes Private Limited",
      amount_paise: 50_000_000,
      paid_pct: "40.00",
      stage_pct: "40.00",
      asked_at: at,
      answer_by: later,
    },
    [
      { payee_role: "AGENT" },
      { payee_name: "" },
      { payee_name: "Demo Homes 50100012345678" },
      { payee_name: "Demo Homes 5010 0012 3456" },
      { payee_name: "Demo Homes www.example.com" },
      { amount_paise: 0 },
      { answer_by: at },
      { status: "WITHDRAWN" },
      { withdrawn_at: later },
      { status: "WITHDRAWN", withdrawn_at: "2027-01-03T10:00:00+05:30" },
    ],
  ],
  PayeeConfirmationAnswered: [
    "confirmation_id=pcf_1",
    true,
    {
      application_id: "app_1",
      confirmation_id: "pcf_1",
      answer: "YES",
      payee_role: "BUILDER",
      amount_paise: 50_000_000,
      answered_at: at,
    },
    [
      { answer: "MAYBE" },
      { amount_paise: undefined },
      { payee_role: undefined },
      { answered_at: "2027-01-04" },
      { evidence_sha256: "x" },
    ],
  ],
  MetalPricePublished: [
    "metal=GOLD|price_date=2027-01-04|version=1",
    false,
    {
      metal: "GOLD",
      price_date: "2027-01-04",
      version: 1,
      fineness: 999,
      average_30d_paise: 1_200_000,
      close_paise: 1_210_050,
      source: "IBJA",
      published_at: at,
    },
    [
      { metal: "PLATINUM" },
      { fineness: 1000 },
      { average_30d_paise: undefined },
      { close_paise: 12100.5 },
      { version: undefined },
    ],
  ],
};
const ok = (name: LaterLoanEventName, data: unknown) =>
  LATER_LOAN_EVENTS[name].schema.safeParse(data).success;

describe("the messages for the later loans (PR-UDF-1007)", () => {
  it.each(Object.entries(CASES))("%s", (name, [key, regulated, good, bad]) => {
    const e = LATER_LOAN_EVENTS[name as LaterLoanEventName];
    expect(e.regulated).toBe(regulated);
    expect(e.schema.safeParse(good).error).toBeUndefined();
    expect(laterLoanIdempotencyKey(name as LaterLoanEventName, good)).toBe(key);
    for (const change of bad)
      expect(ok(name as LaterLoanEventName, { ...good, ...change }), JSON.stringify(change)).toBe(
        false,
      );
  });

  it("takes each question of each kind in its own form, and in no other", () => {
    const sample: Record<LoanAnswerForm, unknown> = {
      amount_paise: 100,
      number: 2,
      grams: "1.5",
      date: "2027-01-04",
      yes: true,
      code: "IN-MH",
      text: "Demo",
    };
    for (const [loan_kind, questions] of Object.entries(LOAN_QUESTIONS))
      for (const [question, form] of Object.entries(questions) as [string, LoanAnswerForm][]) {
        const sends = (f: LoanAnswerForm) =>
          ok("LoanDetailsProvided", {
            ...details,
            loan_kind: loan_kind as LoanQuestionKind,
            ...answers({ question, [f]: sample[f] }),
          });
        expect(sends(form), question).toBe(true);
        expect(sends(form === "yes" ? "text" : "yes"), question).toBe(false);
      }
  });

  it("lets a product ask more, also for a kind that has no list", () => {
    const more = answers({ question: "ROOF", text: "Tiles" });
    expect(ok("LoanDetailsProvided", { ...details, ...more })).toBe(true);
    expect(ok("LoanDetailsProvided", { ...details, ...more, loan_kind: "CD" })).toBe(true);
    const odd = answers({ question: "CONSTRUCTOR", text: "x" });
    expect(ok("LoanDetailsProvided", { ...details, ...odd })).toBe(true);
  });

  it("refuses a step that a message of its own tells, and names that message", () => {
    const [, , stage] = CASES.LoanStepRecorded;
    const plain = { ...stage, stage_pct: undefined };
    for (const step of LOAN_STEPS)
      expect(ok("LoanStepRecorded", step === "STAGE_REACHED" ? stage : { ...plain, step })).toBe(
        true,
      );
    for (const [step, message] of Object.entries(LOAN_STEPS_TOLD_ELSEWHERE)) {
      const r = LATER_LOAN_EVENTS.LoanStepRecorded.schema.safeParse({ ...plain, step });
      expect(r.error?.issues.map((i) => i.message)).toEqual([`told by ${message}`]);
      expect(Object.keys(COLLATERAL_EVENTS)).toContain(message);
    }
  });

  it("lets a payment ahead of the building through, so that a person sees it", () => {
    const [, , asked] = CASES.PayeeConfirmationRequested;
    expect(ok("PayeeConfirmationRequested", { ...asked, paid_pct: "60.00" })).toBe(true);
    const back = { ...asked, status: "WITHDRAWN", withdrawn_at: later };
    expect(ok("PayeeConfirmationRequested", back)).toBe(true);
    expect(laterLoanIdempotencyKey("PayeeConfirmationRequested", back)).toBe(
      "confirmation_id=pcf_1|status=WITHDRAWN",
    );
  });

  it("finds the loan of a gold packet and of a release by its application", () => {
    const shape = (n: "CollateralPledgeCreated" | "CollateralReleased", d: unknown) =>
      COLLATERAL_EVENTS[n].schema.safeParse(d).success;
    const packet = {
      provider: "GOLD_PACKET",
      pledge_ref: "pkt_1",
      collateral_id: "col_1",
      application_id: "app_1",
      weight_grams: "24.5",
      evidence_sha256: "a".repeat(64),
      confirmed_at: at,
    };
    expect(shape("CollateralPledgeCreated", packet)).toBe(true);
    expect(shape("CollateralPledgeCreated", { ...packet, application_id: "A Name" })).toBe(false);
    const back = {
      collateral_id: "col_1",
      release_ref: "rel_1",
      release_type: "GOLD_RETURNED",
      application_id: "app_1",
      loan_id: "ln_1",
      delay_days: 0,
      compensation_paise: 0,
      released_at: at,
    };
    expect(shape("CollateralReleased", back)).toBe(true);
    expect(shape("CollateralReleased", { ...back, loan_id: "A Name" })).toBe(false);
  });
});
