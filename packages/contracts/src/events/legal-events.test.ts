// The four signed messages of LawDocs' own areas (Ecosystem Spec §6.31, §6.32, sample A.10; LawDocs
// PR-LD-68 (2); R1-D-771).
import { describe, expect, it } from "vitest";
import { LEGAL_EVENTS, legalIdempotencyKey, type LegalEventName } from "./legal-events.js";

const at = "2026-10-26T11:40:03+05:30";
const hash = "a".repeat(64);

const signing = {
  signing_request_id: "sgr_01JA0Z8Q",
  version: 1,
  document_id: "doc_01JA0Z6M",
  signed_sha256: hash,
  esp_transaction_ids: ["ESP-2026-10-26-000118"],
  certificate_summary: { issuer: "Test CA", serial_hash: hash, valid_to: "2028-10-25" },
  signers: [{ signer_ref: "pps_a91", signing_method: "AADHAAR_OTP_ESIGN", signed_at: at }],
  evidence_pack_ref: "urn:infrabyx:lawdocs:ten_01J9ZACMELD:evidence:evp_01JA0ZA2",
  link_ref: "shl_01J9ZHANDOFF",
};

/** domain, idempotency key, a message as the Specification describes it, and changes it refuses. */
const CASES: Record<
  LegalEventName,
  [string, string, Record<string, unknown>, Record<string, unknown>[]]
> = {
  AgreementExecuted: [
    "legal",
    "agreement_id=agr_1|version=2",
    {
      agreement_id: "agr_1",
      version: 2,
      business_ref: "LD-AGR-2026-0001",
      type: "RENT_AGREEMENT",
      parties: [
        { party_ref: "pps_1", role: "LANDLORD" },
        { party_ref: "pps_2", role: "TENANT" },
      ],
      executed_at: at,
      document_id: "doc_1",
      document_sha256: hash,
      stamp_refs: ["stp_1"],
      dispute_clause: { institution: "EQUATOR", seat: "Mumbai", rules_ref: "eq-rules-2026" },
    },
    [
      { parties: [] },
      { parties: [{ party_ref: "A Person", role: "TENANT" }] },
      { document_sha256: undefined },
      { stamp_refs: undefined },
      { dispute_clause: undefined },
      { version: 0 },
    ],
  ],
  CourtOrderRecorded: [
    "legal",
    "court_case_id=cas_1|order_id=ord_1",
    {
      court_case_id: "cas_1",
      order_id: "ord_1",
      order_type: "INTERIM",
      directions: [{ text: "File the reply", due_date: "2026-11-20" }, { text: "Status quo" }],
      document_id: "doc_2",
      document_sha256: hash,
    },
    [{ order_type: "interim" }, { directions: undefined }, { document_id: undefined }],
  ],
  SigningRequestCompleted: [
    "esign",
    "signing_request_id=sgr_01JA0Z8Q|version=1",
    signing,
    [
      { version: undefined },
      { signers: [] },
      { esp_transaction_ids: [] },
      { certificate_summary: undefined },
      { signers: [{ signer_ref: "pps_a91", signing_method: "OTP", signed_at: at }] },
      // §6.32: neither the log of a consent nor the request to the provider, nor a signing address.
      { consent_log: "…" },
      { esp_request_xml: "<Esign/>" },
      { signing_url: "https://sign.example.in/1" },
    ],
  ],
  StampInstrumentVerified: [
    "esign",
    "stamp_id=stp_1|version=1",
    {
      stamp_id: "stp_1",
      version: 1,
      state: "IN-MH",
      article: "36A(b)",
      duty_paise: 50_000,
      certificate_no: "IN-MH12345678901234X",
      stamp_verification_method: "VENDOR_API",
      document_sha256: hash,
    },
    [{ state: "Maharashtra" }, { duty_paise: 1.5 }, { stamp_verification_method: "GUESS" }],
  ],
};

describe("legal, signing and stamping messages (PR-LD-68)", () => {
  it.each(Object.entries(CASES))("%s", (name, [domain, key, good, bad]) => {
    const spec = LEGAL_EVENTS[name as LegalEventName];
    expect(spec.type).toBe(`in.infrabyx.${domain}.${name}.v1`);
    expect(spec.regulated).toBe(true);
    expect(spec.schema.parse(good)).toEqual(good);
    expect(legalIdempotencyKey(name as LegalEventName, good)).toBe(key);
    for (const change of bad)
      expect([change, spec.schema.safeParse({ ...good, ...change }).success]).toEqual([
        change,
        false,
      ]);
    for (const text of ["call 9876543210", "a.b@example.in"])
      expect(spec.schema.safeParse({ ...good, note: text }).success).toBe(false);
  });

  it("an agreement without duty or a clause on disputes says so", () => {
    const good = CASES.AgreementExecuted[2];
    const none = { ...good, stamp_refs: [], dispute_clause: null };
    expect(LEGAL_EVENTS.AgreementExecuted.schema.parse(none)).toEqual(none);
  });

  it("an acceptance by code or on paper has no certificate and no transaction of a provider", () => {
    const { certificate_summary: _c, ...rest } = signing;
    const paper = {
      ...rest,
      esp_transaction_ids: [],
      signers: [
        { signer_ref: "pps_1", signing_method: "WET_INK", signed_at: at },
        { signer_ref: "pps_2", signing_method: "E_ACCEPTANCE_OTP", signed_at: at },
      ],
    };
    expect(LEGAL_EVENTS.SigningRequestCompleted.schema.parse(paper)).toEqual(paper);
  });
});
