import { describe, expect, it } from "vitest";
import { verhoeffValid } from "../aadhaar.js";
import {
  ACCESS_EVENTS,
  EXTERNAL_ACCESS_BASES,
  EXTERNAL_GRANTEE_TYPES,
  accessIdempotencyKey,
} from "./access-events.js";
import type { DomainEventSpec } from "./domain-events.js";
import {
  ENGINEERING_EVENTS,
  engineeringIdempotencyKey,
  type EngineeringEventName,
} from "./engineering-events.js";
import { ECOSYSTEM_TYPE_REGEX } from "./envelope.js";
import { isRegulatedMessage } from "./regulated.js";

const H = "a".repeat(64);
/** An Aadhaar-shaped test value made at run time. */
const uid = Array.from({ length: 10 }, (_, d) => `23456789012${d}`).find(verhoeffValid)!;
const ALL: Record<string, DomainEventSpec> = { ...ACCESS_EVENTS, ...ENGINEERING_EVENTS };

const good: Record<string, Record<string, unknown>> = {
  ExternalAccessGranted: {
    grant_id: "eag_01JF7Q",
    grant_version: 1,
    grantee_type: "RE_STATUTORY_AUDITOR",
    basis_code: "CA13_S143_1",
    scope_summary: {
      datasets: ["applications", "kfs_events"],
      period_from: "2026-04-01",
      period_to: "2026-09-30",
    },
    pii_level: "MASKED",
    export_level: "AGGREGATE",
    query_level: "REPORT_CATALOGUE",
    valid_from: "2026-12-01T00:00:00+05:30",
    valid_to: "2027-03-01T00:00:00+05:30",
    user_refs: ["usr_ext_01"],
  },
  ExternalAccessUsed: {
    grant_id: "eag_01JF7Q",
    date: "2026-12-28",
    views: 40,
    queries: 3,
    rows_viewed: 1200,
    exports: { count: 1, bytes: 2048, sha256: [H] },
    unmask_events: 0,
    alerts: 0,
  },
  ExternalAccessRevoked: {
    grant_id: "eag_01JF7Q",
    reason: "EXPIRY",
    sessions_terminated_at: "2027-03-01T00:00:30+05:30",
  },
  ReleasePublished: {
    product: "UD",
    version: "1.4.0",
    change_ids: ["chg_1"],
    sbom_sha256: H,
    signature_sha256: H,
    release_notes_ref: "rel_1",
    regulatory_impact: false,
  },
  ChangeApproved: {
    change_id: "chg_1",
    approval_version: 1,
    class: "NORMAL",
    product: "UD",
    approver_ids: ["usr_1", "usr_2"],
    window: { from: "2026-12-28T20:00:00+05:30", until: "2026-12-28T22:00:00+05:30" },
    risk_rating: "LOW",
  },
  ControlEvidenceCollected: {
    control_id: "ctl_1",
    period: "2026-Q3",
    collector: "svc_1",
    artefact_hash: H,
    reviewer: null,
    status: "COLLECTED",
  },
  ConnectorCertified: {
    connector_id: "con_1",
    version: "2.1.0",
    suite_version: "14.3-1",
    result: "PASSED",
    report_sha256: H,
    valid_to: "2027-12-28T00:00:00+05:30",
  },
};
const ok = (n: string, change: Record<string, unknown> = {}) =>
  ALL[n]!.schema.safeParse({ ...good[n], ...change }).success;

describe("PR-UDF-164, PR-OH-46: external access (§6.21), engineering and proof (§6.29, §6.16)", () => {
  it("has the seven types, and signs the two that §3.6 signs", () => {
    expect(Object.keys(ALL).sort()).toEqual(Object.keys(good).sort());
    expect(Object.values(ALL).map((s) => s.type)).toEqual([
      "in.infrabyx.audit.ExternalAccessGranted.v1",
      "in.infrabyx.audit.ExternalAccessUsed.v1",
      "in.infrabyx.audit.ExternalAccessRevoked.v1",
      "in.infrabyx.ops.ReleasePublished.v1",
      "in.infrabyx.ops.ChangeApproved.v1",
      "in.infrabyx.ops.ControlEvidenceCollected.v1",
      "in.infrabyx.platform.ConnectorCertified.v1",
    ]);
    for (const s of Object.values(ALL)) {
      expect(s.type).toMatch(ECOSYSTEM_TYPE_REGEX);
      expect(s.regulated).toBe(isRegulatedMessage(s.type));
    }
    expect(Object.keys(ALL).filter((n) => ALL[n]!.regulated)).toEqual([
      "ExternalAccessGranted",
      "ExternalAccessRevoked",
    ]);
    expect(EXTERNAL_GRANTEE_TYPES).toHaveLength(16);
    expect(EXTERNAL_ACCESS_BASES).toHaveLength(21);
  });

  it("takes each, and refuses a field it does not know and personal data", () => {
    for (const n of Object.keys(good)) {
      expect(ok(n), n).toBe(true);
      for (const field of ["tenant_name", "client", "approver_name", "email", "x"])
        expect(ok(n, { [field]: "ref_1" }), `${n} ${field}`).toBe(false);
      const first = Object.keys(good[n]!)[0]!;
      if (first !== "product")
        for (const bad of [`ref_ ${uid}`, "A Person", "a.person@example.in", "ABCPE1234F"])
          expect(ok(n, { [first]: bad }), `${n} ${bad}`).toBe(false);
    }
  });

  it("keys each as the Specification says; a session joins only when it is given", () => {
    expect(accessIdempotencyKey("ExternalAccessGranted", good.ExternalAccessGranted!)).toBe(
      "grant_id=eag_01JF7Q|grant_version=1",
    );
    const used = good.ExternalAccessUsed!;
    expect(accessIdempotencyKey("ExternalAccessUsed", used)).toBe(
      "grant_id=eag_01JF7Q|date=2026-12-28",
    );
    expect(accessIdempotencyKey("ExternalAccessUsed", { ...used, session_id: "ses_1" })).toBe(
      "grant_id=eag_01JF7Q|date=2026-12-28|session_id=ses_1",
    );
    const keys = Object.keys(ENGINEERING_EVENTS).map((n) =>
      engineeringIdempotencyKey(n as EngineeringEventName, good[n]!),
    );
    expect(keys).toEqual([
      "product=UD|version=1.4.0",
      "change_id=chg_1|approval_version=1",
      `control_id=ctl_1|period=2026-Q3|artefact_hash=${H}|status=COLLECTED`,
      "connector_id=con_1|version=2.1.0|suite_version=14.3-1|result=PASSED|valid_to=2027-12-28T00:00:00+05:30",
    ]);
  });

  it("a longer grant and a certification taken back are messages of their own (#377)", () => {
    const [grant, passed] = [good.ExternalAccessGranted!, good.ConnectorCertified!];
    const longer = { ...grant, grant_version: 2, valid_to: "2027-02-28T00:00:00+05:30" };
    const key = (d: Record<string, unknown>) => accessIdempotencyKey("ExternalAccessGranted", d);
    expect(key(longer)).not.toBe(key(grant));
    expect(ok("ExternalAccessGranted", { grant_version: undefined })).toBe(false);
    expect(ok("ExternalAccessGranted", { grant_version: 0 })).toBe(false);
    const cert = (d: object) =>
      engineeringIdempotencyKey("ConnectorCertified", { ...passed, ...d });
    const renewed = { valid_to: "2028-12-28T00:00:00+05:30" };
    expect(new Set([cert({}), cert({ result: "REVOKED" }), cert(renewed)]).size).toBe(3);
  });

  it("a grant: at most 90 days, a scope of codes, every person once and by reference", () => {
    const g = "ExternalAccessGranted";
    expect(ok(g, { valid_to: "2027-03-01T00:00:01+05:30" })).toBe(false);
    expect(ok(g, { valid_to: "2026-12-01T00:00:00+05:30" })).toBe(false);
    expect(ok(g, { valid_from: undefined })).toBe(true);
    expect(ok(g, { user_refs: [] })).toBe(false);
    expect(ok(g, { user_refs: ["usr_1", "usr_1"] })).toBe(false);
    expect(ok(g, { scope_summary: "all loans of the branch" })).toBe(false);
    expect(ok(g, { scope_summary: { datasets: ["loans of A Person"] } })).toBe(false);
    expect(
      ok(g, {
        scope_summary: { datasets: ["dlg"], period_from: "2026-10-01", period_to: "2026-09-30" },
      }),
    ).toBe(false);
  });

  it("the use of a grant: one hash for each export", () => {
    const u = "ExternalAccessUsed";
    expect(ok(u, { exports: { count: 0, bytes: 0, sha256: [] } })).toBe(true);
    expect(ok(u, { exports: { count: 2, bytes: 2048, sha256: [H] } })).toBe(false);
    expect(ok(u, { exports: { count: 0, bytes: 5, sha256: [] } })).toBe(false);
    // A run of digits inside a hash is no person's number.
    const digits = `${uid}${"b".repeat(52)}`;
    expect(ok(u, { exports: { count: 1, bytes: 1, sha256: [digits] } })).toBe(true);
    expect(ok(u, { session_id: uid })).toBe(false);
  });

  it("a change: who approved it, its window, and the review of an emergency", () => {
    const c = "ChangeApproved";
    expect(ok(c, { approver_ids: [] })).toBe(false);
    expect(ok(c, { approver_ids: [], class: "STANDARD" })).toBe(true);
    expect(ok(c, { class: "EMERGENCY" })).toBe(false);
    expect(ok(c, { class: "EMERGENCY", retrospective_review_due: "2027-01-04" })).toBe(true);
    expect(ok(c, { retrospective_review_due: "2027-01-04" })).toBe(false);
    const from = "2026-12-28T20:00:00+05:30";
    expect(ok(c, { window: { from, until: from } })).toBe(false);
  });

  it("evidence: a reviewer exactly when it is decided; a release names its changes", () => {
    const e = "ControlEvidenceCollected";
    expect(ok(e, { status: "ACCEPTED" })).toBe(false);
    expect(ok(e, { status: "ACCEPTED", reviewer: "usr_1" })).toBe(true);
    expect(ok(e, { reviewer: "usr_1" })).toBe(false);
    for (const period of ["2026", "2026-12", "2026-12-28", "2026-Q3"])
      expect(ok(e, { period }), period).toBe(true);
    expect(ok("ReleasePublished", { change_ids: [] })).toBe(false);
    expect(ok("ReleasePublished", { product: "UDF" })).toBe(false);
    expect(ok("ConnectorCertified", { result: "REVOKED" })).toBe(true);
    expect(ok("ConnectorCertified", { result: "FAILED" })).toBe(false);
  });
});
