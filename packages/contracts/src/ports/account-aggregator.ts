// AA_FIU port, a product port of IPB-01 §01.4.4.3 owned by FBX: the Account Aggregator FIU side
// (Finbyx platform request PR-FBX-28, R1-D-43, ADR-0003; `int.aa_fiu.*` keys come with the first
// adapter). Consent is asked through an Account Aggregator with the ReBIT consent template; financial information (FI)
// is fetched only under an ACTIVE consent, within its FI types and data range, and lands in STORAGE
// with its SHA-256 and the ReBIT schema version of the payload. A revoked, paused, rejected or
// expired consent fetches nothing. The consent names the FIU it is for, and a consent the AA records
// for another FIU is refused (PR-UDF-050); while PENDING it carries the AA's page where the customer
// approves it. Every request and result is REGULATED and stays `IN`. Vendor
// adapters (an AA or a technology service provider) wait for the owner's sandbox documents and
// accounts; the fake in @infrabyx/testing and the contract cases define the behaviour.
//
// PR-FBX-92 (R1-D-462 `[ASSUMED – owner review]`, owner question #291): a consent may carry the
// AA's identity, the signed consent artefact exactly as received and the result of its signature's
// verification, and each FI payload the result of the FIP signature's verification. Evidence only:
// the platform verifies no ReBIT signature (RS256 is not on the approved allow-list, PL2-C-02,
// PL2-D-48), so its adapters report `NOT_VERIFIED` (`ALGORITHM_NOT_APPROVED`) and never `VERIFIED`.
import { z } from "zod";
import { findAadhaarLike } from "../aadhaar.js";
import type { Port, PortCall, WebhookRequestMeta } from "./common.js";
import { ConsentArtefact } from "./consent-ref.js";
import type { ScanRecord } from "./file-scan.js";
import { digilockerReturnUrlAllowed } from "./kyc.js";
import { classed } from "./payload-class.js";
import { CompactJws, SignatureCheck } from "./signature-check.js";

const regulated = <T extends z.ZodType>(s: T): T => classed(s, "REGULATED");

/** ReBIT FI types the platform recognises (a subset; extend here). */
export const FI_TYPES = [
  "DEPOSIT",
  "TERM_DEPOSIT",
  "RECURRING_DEPOSIT",
  "GST_GSTR1_3B",
  "MUTUAL_FUNDS",
  "EQUITIES",
  "INSURANCE_POLICIES",
] as const;
export type FiType = (typeof FI_TYPES)[number];

/** ReBIT consent purpose codes (101 wealth, 102 customer spending, 103 monitoring, 104 aggregated, 105 one-time). */
export const AA_PURPOSE_CODES = ["101", "102", "103", "104", "105"] as const;
export const AA_FETCH_TYPES = ["ONETIME", "PERIODIC"] as const;
export const AA_CONSENT_STATES = [
  "PENDING",
  "ACTIVE",
  "PAUSED",
  "REJECTED",
  "REVOKED",
  "EXPIRED",
] as const;
export type AaConsentState = (typeof AA_CONSENT_STATES)[number];

const DATE_TIME = z.iso.datetime({ offset: true });

/** An FIU's id as registered in the AA ecosystem (the RE's; e.g. a Sahamati registry id [VERIFY]). */
export const AA_FIU_ID_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{1,98}[A-Za-z0-9])$/;

/**
 * The fixed `meta.reason` when the AA reports the consent for another FIU than the one asked for
 * (PR-UDF-050; AA Directions paras 8(12), 17(4), 27 [VERIFY]): a definite refusal, `IPB-PORT-001`.
 */
export const AA_FIU_MISMATCH = "fiu_mismatch";

/** The fixed `meta.reason` when the AA's approval link fails `aaApprovalUrlAllowed` (PR-UDF-050). */
export const AA_APPROVAL_URL_REFUSED = "approval_url_not_allowed";

/**
 * True when a consent asked for FIU `asked` must be refused because the AA reports `reported`: a
 * different id (exact comparison), or none. A request that names no FIU is compared with nothing.
 */
export function aaFiuMismatch(asked: string | undefined, reported: string | undefined): boolean {
  return asked !== undefined && reported !== asked;
}

/**
 * An RFC 9562 UUID standing alone: 8-4-4-4-12 hex digits in either case, any version or variant
 * (the Nil and Max UUIDs included), and any hex digits in each group, so a last group of 12 decimal
 * digits is still a UUID (owner answer #154). Not part of a longer run of letters, digits or hyphens.
 */
export const RFC9562_UUID =
  /(?<![0-9A-Za-z-])[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}(?![0-9A-Za-z-])/g;

/** True when `s` is exactly one RFC 9562 UUID (see `RFC9562_UUID`). */
export function isRfc9562Uuid(s: string): boolean {
  return /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/.test(s);
}

/**
 * True when `url` may be an AA's customer approval page for an adapter built with `hosts`:
 * `https:`, no user information, a host equal to one of `hosts` (exact names only), at most 2,048
 * characters, and, once every RFC 9562 UUID in it is set aside (an AA's consent and link ids are
 * UUIDs, whose last group may be all digits; owner answer #154), no 12-digit run and no
 * Aadhaar-like number anywhere else.
 */
export function aaApprovalUrlAllowed(url: string, hosts: readonly string[]): boolean {
  if (url.length > 2048) return false;
  const masked = url.replace(RFC9562_UUID, "uuid");
  // The host, scheme and user-information rules are DigiLocker's (`digilockerReturnUrlAllowed`),
  // applied to the masked text so a UUID's digits are not read as a 12-digit run.
  return digilockerReturnUrlAllowed(masked, hosts) && findAadhaarLike(masked).length === 0;
}

/**
 * An Account Aggregator's id as the AA Central Registry names it (e.g. `setu-aa`, the part of a
 * customer's handle after `@`) [VERIFY against the Central Registry]: 2 to 64 letters, digits,
 * dots, underscores or hyphens.
 */
export const AA_ID_REGEX = /^[A-Za-z0-9._-]{2,64}$/;

/** The AA's id in a customer's handle (`<user>@<aa>`): the part after the last `@`, if well formed. */
export function aaIdFromHandle(handle: string): string | undefined {
  const at = handle.lastIndexOf("@");
  if (at < 1) return undefined;
  const id = handle.slice(at + 1);
  return AA_ID_REGEX.test(id) ? id : undefined;
}

/**
 * The evidence fields a consent may carry (PR-FBX-92): the AA's id, the signed consent artefact as
 * received (a compact JWS of at most 64 KiB, shape-checked only: never decoded, parsed or verified
 * by the platform) and the result of its signature's verification. Not personal data. An adapter
 * that cannot fill a field leaves it out; a malformed value is never returned.
 */
export const AaConsentEvidence = z
  .object({
    aaId: z.string().regex(AA_ID_REGEX).optional(),
    artefactJws: CompactJws.optional(),
    artefactSignature: SignatureCheck.optional(),
  })
  .strict();
export type AaConsentEvidence = z.infer<typeof AaConsentEvidence>;

const DURATION = z
  .object({ unit: z.enum(["DAY", "MONTH", "YEAR", "INF"]), value: z.number().int().min(0) })
  .strict();

export const AaConsentRequest = z
  .object({
    /** The customer's AA handle (`<user>@<aa>`). */
    customerHandle: regulated(z.string().regex(/^[A-Za-z0-9._-]{3,60}@[a-z0-9-]{2,30}$/)),
    /** The product's own reference for the customer. */
    subjectRef: z.string().min(3).max(200),
    /** The product's consent receipt for asking (`cpr_…`). */
    consentRef: z.string().regex(/^cpr_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
    /**
     * The product's own consent artefact for asking (PR-UDF-050; its shape only is checked, see
     * `consent-ref.ts`). Kept in place of `consentRef` when present. Never sent to the AA.
     */
    consentArtefact: ConsentArtefact.optional(),
    /**
     * The FIU (the RE) the consent is for (PR-UDF-050). When given, a consent the AA reports for
     * another FIU, or for none, is refused `fiu_mismatch` before anything is stored or returned,
     * and on every later read-back. Optional, so a request without it works as before.
     */
    fiuId: z.string().regex(AA_FIU_ID_REGEX).optional(),
    purposeCode: z.enum(AA_PURPOSE_CODES),
    fiTypes: z.array(z.enum(FI_TYPES)).min(1).max(FI_TYPES.length),
    fetchType: z.enum(AA_FETCH_TYPES),
    /** PERIODIC only: how often FI may be fetched. */
    frequency: z
      .object({ unit: z.enum(["HOUR", "DAY", "MONTH", "YEAR"]), value: z.number().int().min(1) })
      .strict()
      .optional(),
    dataRange: z.object({ from: DATE_TIME, to: DATE_TIME }).strict(),
    /** How long the FIU may keep the data (ReBIT `DataLife`). */
    dataLife: DURATION,
    consentStart: DATE_TIME,
    consentExpiry: DATE_TIME,
  })
  .strict()
  .refine((r) => r.fetchType === "ONETIME" || r.frequency !== undefined, {
    message: "a PERIODIC consent needs a frequency",
  })
  .refine((r) => Date.parse(r.dataRange.from) <= Date.parse(r.dataRange.to), {
    message: "the data range runs from no later than to",
  })
  .refine((r) => Date.parse(r.consentStart) < Date.parse(r.consentExpiry), {
    message: "a consent expires after it starts",
  });
export type AaConsentRequest = z.input<typeof AaConsentRequest>;

export const AaFetchRequest = z
  .object({
    consentId: z.string().min(3).max(200),
    range: z.object({ from: DATE_TIME, to: DATE_TIME }).strict(),
    /** Where the adapter writes each FI payload: `tenant/<tenant>/<module>/` prefix. */
    dataPrefix: z.string().regex(/^tenant\/[a-z]{2,6}_[A-Za-z0-9]+\/[a-z][a-z0-9_]*\/$/),
    fiTypes: z.array(z.enum(FI_TYPES)).min(1).optional(),
  })
  .strict();
export type AaFetchRequest = z.input<typeof AaFetchRequest>;

export interface AaEvidence {
  vendorRef: string;
  adapter: string;
  /** The ReBIT API version the AA spoke, or the provider's own. */
  apiVersion: string;
  checkedAt: string;
}

export interface AaConsent extends AaEvidence {
  consentId: string;
  /** The AA's consent handle while PENDING. */
  consentHandle: string;
  state: AaConsentState;
  fiTypes: FiType[];
  dataRange: { from: string; to: string };
  consentExpiry: string;
  /** FI types the customer revoked one by one, while the rest stays ACTIVE. */
  revokedFiTypes: FiType[];
  /**
   * After `revoke` through a provider that has no call for it (R1-D-777): nothing more is fetched here,
   * `state` stays what the AA reports, and the customer ends the consent at the AA. Tell the customer so.
   */
  stillOpenAtAa?: true;
  /** The FIU the AA reports on the consent (PR-UDF-050); absent when the AA reports none. */
  fiuId?: string;
  /**
   * The AA's page where the customer approves the consent, present only while PENDING
   * (PR-UDF-050). Always passes `aaApprovalUrlAllowed` for the adapter's hosts. Show it to the
   * customer only: never log it or put it in an event.
   */
  approvalUrl?: string;
  /**
   * The AA's id as the Central Registry names it (`AA_ID_REGEX`; PR-FBX-92), e.g. the customer
   * handle's suffix. Absent when the adapter does not know it.
   */
  aaId?: string;
  /**
   * The signed consent artefact exactly as the AA sent it (ReBIT's consent JWS; PR-FBX-92): a
   * compact JWS of at most 64 KiB (`isCompactJwsShape`). Keep it as evidence; the platform never
   * decodes or verifies it, so read `artefactSignature` for what was checked. Opaque bytes, not
   * personal data, and not scanned as text (a base64url run is not a number). Absent when the
   * adapter receives none.
   */
  artefactJws?: string;
  /**
   * The verification result of the artefact's signature (PR-FBX-92). The platform's adapters set
   * `NOT_VERIFIED` by `NONE` with `ALGORITHM_NOT_APPROVED` until the owner approves RS256 (#291);
   * show it as "not verified by the platform", never as verified.
   */
  artefactSignature?: SignatureCheck;
}

export interface FiPayload {
  fiType: FiType;
  /** The masked account reference the AA returns (never a full account number). */
  maskedAccount: string;
  storageKey: string;
  sha256: string;
  /**
   * The ReBIT FI schema version of this payload, e.g. `1.1.3`. A provider that sends its own layout has
   * its name here (`cashfree-2023-12-18`; R1-D-777): a reader of ReBIT's schema must refuse it.
   */
  schemaVersion: string;
  /**
   * The AV scan that released the payload (PR-FBX-57, R1-D-304): check it with
   * `assertScannedClean(p.scan, p.sha256, "AA_FIU")` before parsing. Optional in 1.x; the
   * platform's adapters always set it; required in 2.0.0.
   */
  scan?: ScanRecord;
  /**
   * The verification result of the FIP's signature on this payload (PR-FBX-92). The platform's
   * adapters set `NOT_VERIFIED` by `NONE` with `ALGORITHM_NOT_APPROVED` until the owner approves
   * RS256 (#291).
   */
  fipSignature?: SignatureCheck;
}

export interface AaFetchResult extends AaEvidence {
  sessionId: string;
  consentId: string;
  state: "COMPLETED" | "PARTIAL" | "PENDING";
  payloads: FiPayload[];
}

export interface AaNotification {
  kind: "consent" | "fi";
  consentId: string;
  consent?: AaConsent;
  sessionId?: string;
}

export interface AccountAggregatorPort extends Port {
  /**
   * Refused without the product's consent for asking; refused `fiu_mismatch` when the request
   * names a FIU and the AA reports another.
   */
  requestConsent(req: AaConsentRequest, call?: PortCall): Promise<AaConsent>;
  consentStatus(consentId: string, call?: PortCall): Promise<AaConsent>;
  /**
   * Revoke in full, or for the listed FI types only. The state is then REVOKED, or `stillOpenAtAa` says
   * that only this side has ended.
   */
  revoke(consentId: string, fiTypes?: readonly FiType[], call?: PortCall): Promise<AaConsent>;
  /** Only under an ACTIVE, unexpired consent, within its FI types and data range. */
  fetch(req: AaFetchRequest, call?: PortCall): Promise<AaFetchResult>;
  /** Parses a consent or FI notification, then reads the consent back; only that is trusted. */
  handleWebhook(
    rawBody: Uint8Array,
    headers: Readonly<Record<string, string>>,
    meta?: WebhookRequestMeta,
  ): Promise<AaNotification>;
}
