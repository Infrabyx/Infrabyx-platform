// PR-FBX-916 and PR-FBX-921 (R1-D-456): `NOCIssued` (§6.3) and `ReconciliationBreakRaised` (§6.16).
// Synthetic references only.
import { describe, expect, it } from "vitest";
import { ECOSYSTEM_TYPE_REGEX } from "./envelope.js";
import {
  NOCIssuedData,
  RECONCILIATION_EVENTS,
  ReconciliationBreakRaisedData,
  reconciliationIdempotencyKey,
  SERVICING_EVENTS,
  servicingIdempotencyKey,
} from "./index.js";

const H = "a".repeat(64);
const noc = {
  loan_id: "loan_01JF7Q",
  noc_ref: "doc_01JF7R",
  document_sha256: H,
  issued_at: "2026-12-15T10:00:00+05:30",
  pending_release_actions: [{ collateral_id: "col_01JF7S", release_type: "PLEDGE_CLOSED" }],
};
const brk = {
  recon_run_id: "rlr_01JF7T",
  break_id: "rbk_01JF7V",
  break_type: "VALUE_MISMATCH",
  owner: "collateral",
  counterpart: "risk",
  as_of: "2026-12-14",
  records: 2,
  record_refs: ["pl_0001", "pl_0002"],
  amount_paise: -125_000,
};

describe("PR-FBX-916: NOCIssued (§6.3)", () => {
  it("is in.infrabyx.servicing.NOCIssued.v1, unsigned, keyed by the loan", () => {
    const spec = SERVICING_EVENTS.NOCIssued;
    expect(spec.type).toBe("in.infrabyx.servicing.NOCIssued.v1");
    expect(ECOSYSTEM_TYPE_REGEX.test(spec.type)).toBe(true);
    expect(spec.regulated).toBe(false);
    expect(servicingIdempotencyKey("NOCIssued", noc)).toBe("loan_id=loan_01JF7Q");
  });

  it("accepts the document hash and the pending releases, none pending included", () => {
    expect(NOCIssuedData.safeParse(noc).success).toBe(true);
    expect(NOCIssuedData.safeParse({ ...noc, pending_release_actions: [] }).success).toBe(true);
    expect(NOCIssuedData.safeParse({ ...noc, future_field: 1 }).success).toBe(true);
  });

  it("refuses a bad hash, a repeated collateral, an unknown release type and personal data", () => {
    expect(NOCIssuedData.safeParse({ ...noc, document_sha256: "A".repeat(64) }).success).toBe(
      false,
    );
    const twice = [...noc.pending_release_actions, ...noc.pending_release_actions];
    expect(NOCIssuedData.safeParse({ ...noc, pending_release_actions: twice }).success).toBe(false);
    expect(
      NOCIssuedData.safeParse({
        ...noc,
        pending_release_actions: [{ collateral_id: "col_01JF7S", release_type: "SOLD" }],
      }).success,
    ).toBe(false);
    expect(NOCIssuedData.safeParse({ ...noc, note: "ABCDE1234F" }).success).toBe(false);
    const { document_sha256: _, ...noHash } = noc;
    expect(NOCIssuedData.safeParse(noHash).success).toBe(false);
  });
});

describe("PR-FBX-921: ReconciliationBreakRaised (§6.16)", () => {
  it("is in.infrabyx.platform.ReconciliationBreakRaised.v1 keyed by run and break", () => {
    const spec = RECONCILIATION_EVENTS.ReconciliationBreakRaised;
    expect(spec.type).toBe("in.infrabyx.platform.ReconciliationBreakRaised.v1");
    expect(spec.regulated).toBe(false);
    expect(spec.idempotency).toEqual(["recon_run_id", "break_id"]);
    expect(reconciliationIdempotencyKey(brk)).toBe("recon_run_id=rlr_01JF7T|break_id=rbk_01JF7V");
  });

  it("accepts a break with a signed amount, and a minimal one", () => {
    expect(ReconciliationBreakRaisedData.safeParse(brk).success).toBe(true);
    const minimal = {
      recon_run_id: "rlr_01JF7T",
      break_id: "rbk_01JF7W",
      break_type: "SEQUENCE_GAP",
      owner: "servicing",
      records: 1,
    };
    expect(ReconciliationBreakRaisedData.safeParse(minimal).success).toBe(true);
    // A producer's own break type is a code of the same form.
    expect(ReconciliationBreakRaisedData.safeParse({ ...brk, break_type: "LOSS_GL" }).success).toBe(
      true,
    );
  });

  it("refuses more references than records, repeats, the owner as counterpart and personal data", () => {
    const bad = (patch: Record<string, unknown>) =>
      ReconciliationBreakRaisedData.safeParse({ ...brk, ...patch }).success;
    expect(bad({ records: 1 })).toBe(false);
    expect(bad({ record_refs: ["pl_0001", "pl_0001"] })).toBe(false);
    expect(bad({ counterpart: "collateral" })).toBe(false);
    expect(bad({ records: 0 })).toBe(false);
    expect(bad({ break_type: "value mismatch" })).toBe(false);
    expect(bad({ owner: "Collateral" })).toBe(false);
    expect(bad({ amount_paise: 1.5 })).toBe(false);
    expect(bad({ record_refs: ["9876543210"] })).toBe(false);
  });
});
