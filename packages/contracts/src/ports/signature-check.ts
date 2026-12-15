// A signature's verification result as a port carries it (FinbyxCl PR-FBX-92, R1-D-462
// `[ASSUMED – owner review]`, owner question #291). Evidence only: a port that receives a provider's
// signed object (an Account Aggregator's consent artefact, a FIP's FI data) says who checked the
// signature, if anyone, and with what outcome. Nothing here verifies anything and nothing here
// imports a cryptographic primitive: verification is a locked-list item, and the approved JWS
// allow-list is ES256 and PS256 only (PL2-C-02, PL2-D-48, `@infrabyx/crypto` `JWS_ALGORITHMS`).
// The platform never reports `VERIFIED` by `PLATFORM` for a signature it did not verify itself.
import { z } from "zod";

/** `VERIFIED` and `FAILED` are outcomes of a check; `NOT_VERIFIED` means no check was made. */
export const SIGNATURE_CHECK_STATUSES = ["VERIFIED", "NOT_VERIFIED", "FAILED"] as const;
export type SignatureCheckStatus = (typeof SIGNATURE_CHECK_STATUSES)[number];

/**
 * Who made the check: the platform itself (`PLATFORM`), the provider reporting its own check
 * (`PROVIDER`, e.g. a technology service provider that says it verified the AA's signature), or no
 * one (`NONE`).
 */
export const SIGNATURE_CHECKERS = ["PLATFORM", "PROVIDER", "NONE"] as const;
export type SignatureChecker = (typeof SIGNATURE_CHECKERS)[number];

/**
 * Codes for `reason`. Open-ended (any upper-case code is accepted), these are the ones the platform
 * sets: `ALGORITHM_NOT_APPROVED` (the signature's algorithm is not on the approved allow-list, so
 * the platform did not verify it: ReBIT's RS256 today), `NO_SIGNATURE` (the provider sent none),
 * `PROVIDER_REPORTED` (the result is the provider's own word, not a check made here).
 */
export const SIGNATURE_CHECK_REASONS = [
  "ALGORITHM_NOT_APPROVED",
  "NO_SIGNATURE",
  "PROVIDER_REPORTED",
] as const;

/** An upper-case code: a letter, then letters, digits or underscores, at most 64. */
export const SIGNATURE_REASON_REGEX = /^[A-Z][A-Z0-9_]{0,63}$/;

/** A JOSE `alg` as received (RFC 7515 §4.1.1), e.g. `RS256`; carried, never acted upon. */
export const JOSE_ALG_REGEX = /^[A-Za-z0-9+_-]{1,32}$/;

/** A C0 control, DEL or a C1 control. */
const isControl = (c: number): boolean => c < 0x20 || (c >= 0x7f && c <= 0x9f);

const KEY_ID = z
  .string()
  .min(1)
  .max(128)
  // No control characters (C0, DEL, C1): a key id is shown and logged as given.
  .refine((v) => ![...v].some((ch) => isControl(ch.charCodeAt(0))), {
    message: "control character",
  });

export const SignatureCheck = z
  .object({
    status: z.enum(SIGNATURE_CHECK_STATUSES),
    by: z.enum(SIGNATURE_CHECKERS),
    /** The JOSE `alg` of the signature as received; not an algorithm the platform accepts. */
    alg: z.string().regex(JOSE_ALG_REGEX).optional(),
    /** The key the check used (a JWS `kid`, or a registry's key id). */
    keyId: KEY_ID.optional(),
    /** When the check was made; required for `VERIFIED` and `FAILED`. */
    checkedAt: z.iso.datetime({ offset: true }).optional(),
    /** Why, as a code (`SIGNATURE_CHECK_REASONS`); required for `NOT_VERIFIED`. */
    reason: z.string().regex(SIGNATURE_REASON_REGEX).optional(),
  })
  .strict()
  .refine((s) => s.status === "NOT_VERIFIED" || (s.checkedAt !== undefined && s.by !== "NONE"), {
    message: "a VERIFIED or FAILED result names who checked it and when",
  })
  .refine((s) => s.status !== "NOT_VERIFIED" || s.reason !== undefined, {
    message: "a NOT_VERIFIED result carries its reason",
  });
export type SignatureCheck = z.infer<typeof SignatureCheck>;

/**
 * The result a platform adapter sets while signature verification of ReBIT objects waits for the
 * owner's cryptography decision (#291): no check made, because RS256 is not approved.
 */
export function signatureNotVerified(alg?: string): SignatureCheck {
  return {
    status: "NOT_VERIFIED",
    by: "NONE",
    reason: "ALGORITHM_NOT_APPROVED",
    ...(alg !== undefined && JOSE_ALG_REGEX.test(alg) ? { alg } : {}),
  };
}

/** The most a compact JWS carried as evidence may be: 64 KiB. */
export const COMPACT_JWS_MAX_LENGTH = 64 * 1024;

/** Three non-empty base64url segments joined by dots (RFC 7515 §7.1); no padding, no spaces. */
export const COMPACT_JWS_REGEX = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/**
 * True when `s` has the shape of a compact JWS the platform may carry as evidence: a string of at
 * most `COMPACT_JWS_MAX_LENGTH` characters matching `COMPACT_JWS_REGEX`. A shape check only: the
 * JWS is never decoded, parsed or verified.
 */
export function isCompactJwsShape(s: unknown): s is string {
  return typeof s === "string" && s.length <= COMPACT_JWS_MAX_LENGTH && COMPACT_JWS_REGEX.test(s);
}

/** A compact JWS carried as evidence (see `isCompactJwsShape`). */
export const CompactJws = z
  .string()
  .max(COMPACT_JWS_MAX_LENGTH)
  .regex(COMPACT_JWS_REGEX, { message: "not a compact JWS" });
