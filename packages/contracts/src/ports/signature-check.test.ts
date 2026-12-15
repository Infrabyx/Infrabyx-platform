// PR-FBX-92 (R1-D-462): a signature's verification result and the compact JWS carried as evidence.
// Shape checks only: nothing here verifies a signature.
import { describe, expect, it } from "vitest";
import {
  AA_ID_REGEX,
  AaConsentEvidence,
  aaIdFromHandle,
  type AaConsent,
  type FiPayload,
} from "./account-aggregator.js";
import {
  COMPACT_JWS_MAX_LENGTH,
  CompactJws,
  SIGNATURE_CHECK_REASONS,
  SIGNATURE_REASON_REGEX,
  SignatureCheck,
  isCompactJwsShape,
  signatureNotVerified,
} from "./signature-check.js";

const b64u = (s: string): string => Buffer.from(s, "utf8").toString("base64url");
/** A synthetic JWS: a fake header, a fixed JSON body and a segment that is no signature. */
const fakeJws = (): string =>
  [b64u('{"alg":"RS256","kid":"fake"}'), b64u('{"synthetic":true}'), b64u("fake-signature")].join(
    ".",
  );
const at = "2026-12-15T10:00:00Z";

describe("SignatureCheck (PR-FBX-92)", () => {
  it("takes a NOT_VERIFIED result with its reason, and VERIFIED or FAILED with who and when", () => {
    for (const ok of [
      { status: "NOT_VERIFIED", by: "NONE", reason: "ALGORITHM_NOT_APPROVED", alg: "RS256" },
      { status: "NOT_VERIFIED", by: "NONE", reason: "NO_SIGNATURE" },
      { status: "VERIFIED", by: "PROVIDER", checkedAt: at, reason: "PROVIDER_REPORTED" },
      { status: "VERIFIED", by: "PLATFORM", checkedAt: at, alg: "PS256", keyId: "aa-key-1" },
      { status: "FAILED", by: "PROVIDER", checkedAt: "2026-12-15T15:30:00+05:30" },
    ])
      expect(SignatureCheck.safeParse(ok).success, JSON.stringify(ok)).toBe(true);
  });

  it("refuses a result without its reason, checker or time, or with a malformed field", () => {
    for (const bad of [
      { status: "NOT_VERIFIED", by: "NONE" },
      { status: "VERIFIED", by: "NONE", checkedAt: at },
      { status: "VERIFIED", by: "PLATFORM" },
      { status: "FAILED", by: "NONE", checkedAt: at },
      { status: "FAILED", by: "PROVIDER" },
      { status: "OK", by: "PLATFORM", checkedAt: at },
      { status: "VERIFIED", by: "AA", checkedAt: at },
      { status: "VERIFIED", by: "PLATFORM", checkedAt: "15 Dec 2026" },
      { status: "NOT_VERIFIED", by: "NONE", reason: "not approved" },
      { status: "NOT_VERIFIED", by: "NONE", reason: "R".repeat(65) },
      { status: "NOT_VERIFIED", by: "NONE", reason: "X", alg: "RS 256" },
      { status: "NOT_VERIFIED", by: "NONE", reason: "X", keyId: "" },
      { status: "NOT_VERIFIED", by: "NONE", reason: "X", keyId: "k".repeat(129) },
      { status: "NOT_VERIFIED", by: "NONE", reason: "X", keyId: "key\nid" },
      { status: "NOT_VERIFIED", by: "NONE", reason: "X", keyId: "key\u0085id" },
      { status: "NOT_VERIFIED", by: "NONE", reason: "X", extra: true },
    ])
      expect(SignatureCheck.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it("names the platform's reasons as codes, and its default result is no check, never VERIFIED", () => {
    for (const r of SIGNATURE_CHECK_REASONS) expect(r).toMatch(SIGNATURE_REASON_REGEX);
    const d = signatureNotVerified("RS256");
    expect(d).toEqual({
      status: "NOT_VERIFIED",
      by: "NONE",
      reason: "ALGORITHM_NOT_APPROVED",
      alg: "RS256",
    });
    expect(SignatureCheck.parse(d)).toEqual(d);
    expect(signatureNotVerified()).not.toHaveProperty("alg");
    expect(signatureNotVerified("RS 256")).not.toHaveProperty("alg");
  });
});

describe("the compact JWS carried as evidence (PR-FBX-92)", () => {
  it("takes three non-empty base64url segments up to 64 KiB", () => {
    const jws = fakeJws();
    expect(isCompactJwsShape(jws)).toBe(true);
    expect(CompactJws.safeParse(jws).success).toBe(true);
    const big = `${"a".repeat(COMPACT_JWS_MAX_LENGTH - 4)}.b.c`;
    expect(big.length).toBe(COMPACT_JWS_MAX_LENGTH);
    expect(isCompactJwsShape(big)).toBe(true);
  });

  it("refuses anything else: oversize, padded, detached, JSON form, spaces, not a string", () => {
    const [h, p, s] = fakeJws().split(".");
    for (const bad of [
      `${"a".repeat(COMPACT_JWS_MAX_LENGTH - 3)}.b.c`,
      `${h}..${s}`,
      `${h}.${p}`,
      `${h}.${p}.${s}.${s}`,
      `${h}.${p}.${s}=`,
      `${h}.${p}.${s} `,
      `${h}.${p}+.${s}`,
      `{"protected":"${h}","payload":"${p}","signature":"${s}"}`,
      "",
      7,
      undefined,
    ]) {
      expect(isCompactJwsShape(bad), String(bad).slice(0, 40)).toBe(false);
      expect(CompactJws.safeParse(bad).success).toBe(false);
    }
  });
});

describe("the AA's identity and the consent's evidence (PR-FBX-92)", () => {
  it("reads the AA's id from a customer handle", () => {
    expect(aaIdFromHandle("asha.rao@setu-aa")).toBe("setu-aa");
    expect(aaIdFromHandle("asha.rao@fake-aa")).toBe("fake-aa");
    for (const bad of ["asha.rao", "@setu", "asha@x", "asha@", `asha@${"a".repeat(65)}`])
      expect(aaIdFromHandle(bad), bad).toBeUndefined();
    expect(AA_ID_REGEX.test("onemoney")).toBe(true);
  });

  it("checks the evidence fields' shapes; each is optional", () => {
    expect(AaConsentEvidence.safeParse({}).success).toBe(true);
    const ok = {
      aaId: "fake-aa",
      artefactJws: fakeJws(),
      artefactSignature: signatureNotVerified("RS256"),
    };
    expect(AaConsentEvidence.parse(ok)).toEqual(ok);
    for (const bad of [
      { aaId: "a" },
      { aaId: "fake aa" },
      { artefactJws: "not-a-jws" },
      { artefactJws: `${"a".repeat(COMPACT_JWS_MAX_LENGTH)}.b.c` },
      { artefactSignature: { status: "VERIFIED", by: "NONE" } },
      { other: 1 },
    ])
      expect(AaConsentEvidence.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it("keeps the new fields optional, so an adapter built before them still compiles", () => {
    const consent: AaConsent = {
      vendorRef: "v",
      adapter: "a",
      apiVersion: "2.0.0",
      checkedAt: at,
      consentId: "c-1",
      consentHandle: "h-1",
      state: "PENDING",
      fiTypes: ["DEPOSIT"],
      dataRange: { from: at, to: at },
      consentExpiry: at,
      revokedFiTypes: [],
    };
    const payload: FiPayload = {
      fiType: "DEPOSIT",
      maskedAccount: "XXXX1234",
      storageKey: "k",
      sha256: "0".repeat(64),
      schemaVersion: "1.1.3",
    };
    expect(consent.artefactSignature).toBeUndefined();
    expect(payload.fipSignature).toBeUndefined();
  });
});
