// PR-FBX-902 (R1-D-414): the §6.12 grievance events. Every value here is synthetic.
import { describe, expect, it } from "vitest";
import { ECOSYSTEM_TYPE_REGEX } from "./envelope.js";
import {
  GRIEVANCE_ANSWER_CODES,
  GRIEVANCE_CODES,
  GRIEVANCE_EVENTS,
  GrievanceEscalatedData,
  GrievanceRaisedData,
  GrievanceRatedData,
  GrievanceReopenedData,
  GrievanceUpdatedData,
  NO_INTERNAL_OMBUDSMAN,
  grievanceReviewProblem,
  OMBUDSMAN_FORUMS,
  OMBUDSMAN_STAGES,
  OmbudsmanReferralRecordedData,
  grievanceCodeKnown,
  grievanceIdempotencyKey,
} from "./grievance-events.js";

const T = "2026-12-10T11:00:00+05:30";
const raised = {
  grievance_id: "grv_01JA0000000000000000000001",
  channel: "BORROWER_PORTAL",
  category: "RECOVERY_CONDUCT",
  description: "The collection call came after 7 pm twice this week.",
  attachments: [
    { uri: "storage:tenant/t1/grv/a1.pdf", sha256: "c".repeat(64), media_type: "application/pdf" },
  ],
};
const referral = {
  grievance_id: raised.grievance_id,
  forum: "RBIOS_2026",
  external_ref: "CMS/2026/123456",
  declared_at: T,
  stage: "FILED",
};

describe("@IPB-01 §6.12 grievance events (PR-FBX-902)", () => {
  it("lists all six in §6.12's order, in the grievance domain, none regulated, with §6.12's keys", () => {
    expect(Object.keys(GRIEVANCE_EVENTS)).toEqual([
      "GrievanceRaised",
      "GrievanceUpdated",
      "GrievanceEscalated",
      "OmbudsmanReferralRecorded",
      "GrievanceReopened",
      "GrievanceRated",
    ]);
    for (const [name, s] of Object.entries(GRIEVANCE_EVENTS)) {
      expect(s.type).toBe(`in.infrabyx.grievance.${name}.v1`);
      expect(s.type).toMatch(ECOSYSTEM_TYPE_REGEX);
      expect(s.regulated).toBe(false);
    }
    expect(grievanceIdempotencyKey("OmbudsmanReferralRecorded", referral)).toBe(
      "grievance_id=grv_01JA0000000000000000000001|forum=RBIOS_2026|external_ref=CMS/2026/123456|stage=FILED",
    );
    expect(GRIEVANCE_EVENTS.GrievanceRated.idempotency).toEqual(["grievance_id", "rating_seq"]);
  });

  it("GrievanceRaised carries the complaint, attachments by reference only", () => {
    expect(GrievanceRaisedData.parse(raised).description).toMatch(/7 pm/);
    expect(GrievanceRaisedData.safeParse({ ...raised, attachments: [] }).success).toBe(true);
    const bytes = {
      ...raised,
      attachments: [{ uri: "data:application/pdf;base64,AAAA", sha256: "c".repeat(64) }],
    };
    expect(GrievanceRaisedData.safeParse(bytes).success).toBe(false);
    expect(GrievanceRaisedData.safeParse({ ...raised, description: "  " }).success).toBe(false);
    expect(GrievanceRaisedData.safeParse({ ...raised, channel: "web portal" }).success).toBe(false);
  });

  it("an answer that was reviewed at the lender: all three fields or none (PR-104)", () => {
    const update = {
      grievance_id: raised.grievance_id,
      seq: 2,
      status: "PARTLY_ACCEPTED",
      response: "Half of the charge is refunded.",
    };
    const review = {
      reviewed_by_role: "PRINCIPAL_NODAL_OFFICER",
      reviewed_at: "2026-12-31T10:00:00+05:30",
      internal_ombudsman: { reviewed_on: "2026-12-31" },
    };
    const ok = (over: object) => GrievanceUpdatedData.safeParse({ ...update, ...over }).success;
    expect(ok({})).toBe(true);
    expect(ok(review)).toBe(true);
    for (const not_applicable of NO_INTERNAL_OMBUDSMAN)
      expect(ok({ ...review, internal_ombudsman: { not_applicable } })).toBe(true);
    for (const k of Object.keys(review)) expect(ok({ ...review, [k]: undefined }), k).toBe(false);
    for (const bad of [
      { reviewed_by_role: "A Name" },
      { reviewed_at: "2026-12-31" },
      { internal_ombudsman: {} },
      { internal_ombudsman: { not_applicable: "BUSY" } },
      { internal_ombudsman: { reviewed_on: "2026-12-31", not_applicable: "STAFF" } },
    ])
      expect(ok({ ...review, ...bad }), JSON.stringify(bad)).toBe(false);

    const problem = (time: string, over: object = {}) =>
      grievanceReviewProblem(GrievanceUpdatedData.parse({ ...update, ...review, ...over }), time);
    expect(problem("2026-12-31T04:30:00Z")).toBeNull();
    expect(problem("2026-12-31T04:29:59Z")).toMatch(/reviewed_at/);
    // Half past midnight on the 1st in India is still the 31st in UTC.
    const first = { internal_ombudsman: { reviewed_on: "2027-01-01" } };
    expect(problem("2026-12-31T19:00:00Z", first)).toBeNull();
    expect(problem("2026-12-31T18:00:00Z", first)).toMatch(/reviewed_on/);
    expect(grievanceReviewProblem(GrievanceUpdatedData.parse(update), T)).toBeNull();
  });

  it("updates, escalations, reopenings and ratings", () => {
    const id = raised.grievance_id;
    expect(
      GrievanceUpdatedData.safeParse({
        grievance_id: id,
        seq: 2,
        status: "RESOLVED",
        response: "Refunded.",
      }).success,
    ).toBe(true);
    expect(
      GrievanceUpdatedData.safeParse({ grievance_id: id, seq: 0, status: "RESOLVED" }).success,
    ).toBe(false);
    expect(
      GrievanceEscalatedData.safeParse({
        grievance_id: id,
        level: "IO",
        reason: "No reply in 30 days",
        adr_suggested: false,
      }).success,
    ).toBe(true);
    expect(
      GrievanceEscalatedData.safeParse({ grievance_id: id, level: "IO", reason: "x" }).success,
    ).toBe(false);
    expect(
      GrievanceReopenedData.safeParse({
        grievance_id: id,
        reopen_seq: 1,
        reason: "Not refunded",
        reopened_at: T,
      }).success,
    ).toBe(true);
    for (const rating of [1, 5])
      expect(
        GrievanceRatedData.safeParse({ grievance_id: id, rating_seq: 1, rating }).success,
      ).toBe(true);
    for (const rating of [0, 6, 3.5])
      expect(
        GrievanceRatedData.safeParse({ grievance_id: id, rating_seq: 1, rating }).success,
      ).toBe(false);
  });

  it("OmbudsmanReferralRecorded: §6.12's forums and stages only", () => {
    expect(OMBUDSMAN_FORUMS).toHaveLength(5);
    expect(OMBUDSMAN_STAGES).toEqual([
      "FILED",
      "FACILITATION",
      "CONCILIATION",
      "ADVISORY",
      "AWARD",
      "CLOSED",
    ]);
    for (const stage of OMBUDSMAN_STAGES)
      expect(OmbudsmanReferralRecordedData.safeParse({ ...referral, stage }).success).toBe(true);
    expect(
      OmbudsmanReferralRecordedData.safeParse({ ...referral, forum: "RBIOS_2021" }).success,
    ).toBe(false);
    expect(OmbudsmanReferralRecordedData.safeParse({ ...referral, stage: "APPEAL" }).success).toBe(
      false,
    );
    expect(
      OmbudsmanReferralRecordedData.safeParse({ ...referral, external_ref: "a\nb" }).success,
    ).toBe(false);
  });

  it("publishes one list of codes, every one valid in its schema; an unknown code still parses (PR-UDF-145)", () => {
    const id = raised.grievance_id;
    for (const [field, codes] of Object.entries(GRIEVANCE_CODES)) {
      expect(new Set(codes).size, field).toBe(codes.length);
      for (const c of codes) expect(c).toMatch(/^[A-Z][A-Z0-9_]{1,63}$/);
    }
    for (const channel of GRIEVANCE_CODES.channel)
      for (const category of GRIEVANCE_CODES.category)
        expect(GrievanceRaisedData.safeParse({ ...raised, channel, category }).success).toBe(true);
    for (const status of GRIEVANCE_CODES.status)
      expect(GrievanceUpdatedData.safeParse({ grievance_id: id, seq: 1, status }).success).toBe(
        true,
      );
    for (const c of GRIEVANCE_ANSWER_CODES) expect(grievanceCodeKnown("status", c)).toBe(true);
    // The sample above uses a category of its own: the list is a list, not a gate.
    expect(grievanceCodeKnown("category", raised.category)).toBe(false);
    expect(GrievanceRaisedData.safeParse(raised).success).toBe(true);
  });
});
