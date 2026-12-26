// PR-FBX-112 (2) and PR-FBX-114 (1) (R1-D-649): the §6.18 return events and the §6.19 bureau
// events. Every value here is synthetic.
import { describe, expect, it } from "vitest";
import { ECOSYSTEM_TYPE_REGEX } from "./envelope.js";
import { BUREAU_EVENTS, bureauIdempotencyKey, type BureauEventName } from "./bureau-events.js";
import {
  REPORTING_EVENTS,
  reportingIdempotencyKey,
  type ReportingEventName,
} from "./reporting-events.js";

const H = "a".repeat(64);
const T = "2026-12-26T10:00:00+05:30";
const returns: Record<ReportingEventName, Record<string, unknown>> = {
  ReturnDue: {
    instance_id: "rti_01JA",
    regulator: "RBI",
    portal: "CIMS",
    return_code: "DNBS02",
    legal_entity_id: "ent_a",
    period: "2026-Q3",
    due_at: T,
    alert_stage: "T-7",
    basis_citation: "SR para 21 item 4",
  },
  ReturnGenerated: {
    instance_id: "rti_01JA",
    run_no: 1,
    template_version: "4.1",
    template_hash: H,
    cell_map_version: "12",
    snapshot_hash: H,
    file_hash: H,
  },
  ReturnValidated: {
    instance_id: "rti_01JA",
    run_no: 1,
    rule_pack_version: "2026.3",
    warnings_accepted_count: 2,
    reconciliation_hash: H,
    explained_variance_count: 1,
  },
  ReturnRevised: {
    instance_id: "rti_01JA",
    run_no: 2,
    prior_run_no: 1,
    reason: "LATE_POSTING",
    trigger_ref: "jrn_01JA",
    diff_hash: H,
  },
};
const bureau: Record<BureauEventName, Record<string, unknown>> = {
  BureauFileGenerated: {
    cic: "CIBIL",
    layout: "bureau_consumer_v374",
    cycle: "ME",
    reference_date: "2026-11-30",
    file_seq: 1,
    record_count: 130,
    counts_by_segment: { PL: 100, GL: 30 },
    counts_by_status: { OPEN: 120, CLOSED: 10 },
    counts_by_dpd_bucket: { "0": 112, "1-30": 6, "90+": 2 },
    held_back_count: 3,
    file_hash: H,
  },
  BureauFileSubmitted: {
    cic: "CIBIL",
    file_hash: H,
    transmitted_at: T,
    channel: "SFTP",
    host_attestation: { kind: "AGENT", host_ref: "agt_01JA" },
    server_ack_ref: "ack_01JA",
    encryption_mode: "OPENPGP",
  },
  BureauRejectionReceived: {
    cic: "CRIF",
    cycle: "W1",
    reference_date: "2026-12-09",
    report_seq: 1,
    rejected_count: 4,
    rejected_by_reason: { R012: 3, R044: 2 },
    dqi_score: 97.5,
    resubmission_due_on: "2026-12-16",
  },
  BureauCorrectionRequested: {
    correction_id: "cor_01JA",
    cics: ["CIBIL", "EXPERIAN"],
    party_ref: "pty_01JA",
    source: "BORROWER_DISPUTE",
    received_at: T,
    clocks: [
      { days: 21, due_on: "2027-01-16" },
      { days: 30, due_on: "2027-01-25" },
    ],
  },
  BureauCorrectionCompleted: {
    correction_id: "cor_01JA",
    cics: ["CIBIL", "EXPERIAN"],
    completed_at: T,
    compensation_due: true,
    compensation_paise: 10_000,
    evidence_hash: H,
  },
};

describe("§6.18 return events (PR-FBX-112)", () => {
  it("names each type and key, and takes the Specification's fields", () => {
    for (const [name, s] of Object.entries(REPORTING_EVENTS)) {
      const d = returns[name as ReportingEventName];
      expect(s.type).toBe(`in.infrabyx.reporting.${name}.v1`);
      expect(s.type).toMatch(ECOSYSTEM_TYPE_REGEX);
      expect(s.regulated).toBe(false);
      expect(s.schema.safeParse(d).success, name).toBe(true);
      for (const field of Object.keys(d))
        expect(s.schema.safeParse({ ...d, [field]: undefined }).success, `${name}.${field}`).toBe(
          false,
        );
    }
    expect(reportingIdempotencyKey("ReturnDue", returns.ReturnDue)).toBe(
      "instance_id=rti_01JA|alert_stage=T-7",
    );
    expect(reportingIdempotencyKey("ReturnRevised", returns.ReturnRevised)).toBe(
      "instance_id=rti_01JA|run_no=2",
    );
  });

  it("refuses a run that does not follow its prior, a bad period and personal data", () => {
    const bad = (name: ReportingEventName, over: object) =>
      expect(
        REPORTING_EVENTS[name].schema.safeParse({ ...returns[name], ...over }).success,
        JSON.stringify(over),
      ).toBe(false);
    bad("ReturnRevised", { prior_run_no: 2 });
    bad("ReturnRevised", { reason: "OTHER" });
    bad("ReturnDue", { period: "Q3" });
    bad("ReturnDue", { due_at: "2026-12-26" });
    bad("ReturnDue", { legal_entity_id: "Asha Finance Ltd" });
    bad("ReturnDue", { note: "PAN ABCPE1234F" });
    bad("ReturnGenerated", { file_hash: "x" });
  });
});

describe("§6.19 bureau events (PR-FBX-114)", () => {
  it("names each type and key; only BureauFileSubmitted is regulated", () => {
    for (const [name, s] of Object.entries(BUREAU_EVENTS)) {
      expect(s.type).toBe(`in.infrabyx.bureau.${name}.v1`);
      expect(s.type).toMatch(ECOSYSTEM_TYPE_REGEX);
      expect(s.regulated).toBe(name === "BureauFileSubmitted");
      expect(s.schema.safeParse(bureau[name as BureauEventName]).success, name).toBe(true);
    }
    expect(bureauIdempotencyKey("BureauFileGenerated", bureau.BureauFileGenerated)).toBe(
      "cic=CIBIL|layout=bureau_consumer_v374|cycle=ME|reference_date=2026-11-30|file_seq=1",
    );
    expect(bureauIdempotencyKey("BureauFileSubmitted", bureau.BureauFileSubmitted)).toBe(
      `cic=CIBIL|file_hash=${H}`,
    );
  });

  it("refuses an account number, a name or another personal field, wherever it is", () => {
    for (const name of Object.keys(BUREAU_EVENTS) as BureauEventName[])
      for (const over of [
        { account_number: "x" },
        { accountNo: "x" },
        { extra: [{ borrower_name: "x" }] },
        { mobile: "x" },
        { note: "ABCPE1234F" },
        { note: "asha@example.in" },
      ])
        expect(
          BUREAU_EVENTS[name].schema.safeParse({ ...bureau[name], ...over }).success,
          `${name} ${JSON.stringify(over)}`,
        ).toBe(false);
    // A count's code never holds an account number.
    expect(
      BUREAU_EVENTS.BureauFileGenerated.schema.safeParse({
        ...bureau.BureauFileGenerated,
        counts_by_segment: { "0012345678": 1 },
      }).success,
    ).toBe(false);
  });

  it("refuses counts and dates that do not agree", () => {
    const bad: Array<[BureauEventName, object]> = [
      ["BureauFileGenerated", { counts_by_status: { OPEN: 131 } }],
      ["BureauFileGenerated", { cic: "HIGHMARK" }],
      ["BureauFileGenerated", { cycle: "W4" }],
      ["BureauFileGenerated", { layout: "consumer" }],
      ["BureauRejectionReceived", { rejected_by_reason: { R012: 1 } }],
      ["BureauRejectionReceived", { rejected_by_reason: { R012: 5 } }],
      ["BureauRejectionReceived", { resubmission_due_on: undefined }],
      ["BureauRejectionReceived", { dqi_score: 101 }],
      ["BureauCorrectionRequested", { cics: ["CIBIL", "CIBIL"] }],
      ["BureauCorrectionRequested", { cics: [] }],
      ["BureauCorrectionCompleted", { compensation_due: false }],
      ["BureauCorrectionCompleted", { compensation_paise: 10.5 }],
    ];
    for (const [name, over] of bad)
      expect(
        BUREAU_EVENTS[name].schema.safeParse({ ...bureau[name], ...over }).success,
        `${name} ${JSON.stringify(over)}`,
      ).toBe(false);
    // A report with the index alone.
    expect(
      BUREAU_EVENTS.BureauRejectionReceived.schema.safeParse({
        ...bureau.BureauRejectionReceived,
        rejected_count: 0,
        rejected_by_reason: {},
        resubmission_due_on: undefined,
      }).success,
    ).toBe(true);
  });

  it("reads field names in either case and the codes of a count, and leaves a file's name alone", () => {
    const file = bureau.BureauFileGenerated;
    const ok = (over: object) =>
      BUREAU_EVENTS.BureauFileGenerated.schema.safeParse({ ...file, ...over }).success;
    expect(ok({ file_name: "cibil_me_2026_11.txt", layoutName: "consumer" })).toBe(true);
    for (const over of [
      { borrowerName: "x" },
      { loanAccountNo: "1" },
      { phone_no: 1 },
      { mobileNumber: 1 },
      { note: { ABCDE1234F: 1 } },
    ])
      expect(ok(over), JSON.stringify(over)).toBe(false);
  });
});
