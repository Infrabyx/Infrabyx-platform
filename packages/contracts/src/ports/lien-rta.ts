// LIEN_RTA port (Finbyx PR-FBX-909, R1-D-430, R1-D-433, ADR-0019; IPB-01 §01.4.4.0): a lender's lien
// on mutual fund units held in a statement of account, marked at the fund's registrar (CAMS,
// KFintech) or through MF Central, for a loan against mutual funds (Ecosystem Specification Part 7.3
// step 4: "RTA lien for SOA units"): mark, status, revocation, invocation by redemption to the
// lender, and the folio's statement.
//
// The rules every adapter keeps: `IN`, at most CONFIDENTIAL; no PAN or Aadhaar number in any body
// (`personal_data`, before anything is sent); the investor's OTP and consent references pass through,
// never stored; a lien request is keyed by its `lienRequestId` (`IPB-PORT-004` for the id with another
// body); a state moves only along `LIEN_TRANSITIONS`. No registrar is chosen: `mf-central`
// (reference), `cams` and `kfintech` are stub-shaped, off and unproven until the owner opens an
// account; the fake and the contract cases define the behaviour.
import { z } from "zod";
import { atLeast } from "../data-class.js";
import { PortError, type IpbErrorCode } from "../errors.js";
import { CollateralSecurity, collateralPersonalDataProblems } from "../events/collateral-events.js";
import type { Port, PortCall } from "./common.js";
import { effectiveDataClass } from "./payload-class.js";

const PORT = "LIEN_RTA";

/** A lien's states, on the pattern of Part 7.3's pledge states. */
export const LIEN_STATES = [
  "REQUESTED",
  "PENDING_INVESTOR_OTP",
  "MARKED",
  "REVOCATION_REQUESTED",
  "REVOKED",
  "INVOCATION_REQUESTED",
  "REDEEMED",
  "REJECTED",
  "EXPIRED",
  "FAILED",
] as const;
export type LienState = (typeof LIEN_STATES)[number];

export const LIEN_TRANSITIONS: Readonly<Record<LienState, readonly LienState[]>> = {
  REQUESTED: ["PENDING_INVESTOR_OTP", "REJECTED", "EXPIRED", "FAILED"],
  PENDING_INVESTOR_OTP: ["MARKED", "REJECTED", "EXPIRED", "FAILED"],
  MARKED: ["REVOCATION_REQUESTED", "INVOCATION_REQUESTED"],
  REVOCATION_REQUESTED: ["REVOKED", "MARKED"],
  REVOKED: [],
  INVOCATION_REQUESTED: ["REDEEMED", "MARKED"],
  REDEEMED: [],
  REJECTED: [],
  EXPIRED: [],
  FAILED: [],
};

export function lienTransitionAllowed(from: LienState, to: LienState): boolean {
  return LIEN_TRANSITIONS[from].includes(to);
}

/**
 * The fixed `meta.reason` labels: `adapter_disabled`, `adapter_unconfigured` (`IPB-PORT-001`);
 * `data_class`, `personal_data` (`IPB-PORT-003`); `idempotency_conflict` (`IPB-PORT-004`);
 * `not_found`, `invalid_state`, `unsupported` (`IPB-PORT-001`).
 */
export const LIEN_RTA_REFUSALS = [
  "adapter_disabled",
  "adapter_unconfigured",
  "data_class",
  "personal_data",
  "idempotency_conflict",
  "not_found",
  "invalid_state",
  "unsupported",
] as const;
export type LienRtaRefusal = (typeof LIEN_RTA_REFUSALS)[number];

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference");
/** A mutual fund folio number, as the registrar writes it. */
export const FOLIO_NUMBER = /^[0-9A-Z/]{4,20}$/;
const folio = z.string().regex(FOLIO_NUMBER, "a folio number");
/** The folio field, held to `FOLIO_NUMBER` by the schemas and so not scanned for an Aadhaar number. */
const LIEN_IDENTIFIERS: ReadonlySet<string> = new Set(["folio"]);
const at = z.iso.datetime({ offset: true });

/** Units in a statement of account: each by its AMFI scheme code. */
const soaUnits = z
  .array(CollateralSecurity)
  .min(1)
  .max(200)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    for (const [i, s] of list.entries()) {
      if (s.scheme_code === undefined)
        ctx.addIssue({ code: "custom", path: [i], message: "SOA units, by scheme code" });
      else if (seen.has(s.scheme_code))
        ctx.addIssue({ code: "custom", path: [i], message: "twice" });
      else seen.add(s.scheme_code);
    }
  });

export const LienRequest = z
  .object({
    lienRequestId: ref,
    folio,
    /** The lender (lienee) as the registrar knows it. */
    lieneeRef: ref,
    agreementNo: ref,
    units: soaUnits,
    expiresAt: at,
    consentRef: ref.optional(),
  })
  .strict();
export type LienRequest = z.input<typeof LienRequest>;

export const LienRecordSchema = z
  .object({
    lienRequestId: ref,
    lienRef: ref.optional(),
    state: z.enum(LIEN_STATES),
    units: soaUnits,
    reason: z
      .string()
      .regex(/^[A-Z][A-Z0-9_]{1,63}$/)
      .optional(),
    updatedAt: at,
    adapter: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  })
  .strict();
export type LienRecord = z.infer<typeof LienRecordSchema>;

export const LienActionRequest = z
  .object({
    requestId: ref,
    /** Part of the lien to redeem; all of it when absent. Revocation always takes all. */
    units: soaUnits.optional(),
  })
  .strict();
export type LienActionRequest = z.input<typeof LienActionRequest>;

export const FolioStatementQuery = z.object({ folio, asOf: z.iso.date() }).strict();
export type FolioStatementQuery = z.input<typeof FolioStatementQuery>;

export interface FolioStatement {
  folio: string;
  asOf: string;
  holdings: { scheme_code: string; units: string; lienUnits: string }[];
  adapter: string;
}

export interface LienRtaPort extends Port {
  markLien(r: LienRequest, call?: PortCall): Promise<LienRecord>;
  lienStatus(lienRequestId: string, call?: PortCall): Promise<LienRecord>;
  /** Asks the registrar to lift the lien on zero dues. */
  revokeLien(lienRef: string, a: LienActionRequest, call?: PortCall): Promise<LienRecord>;
  /** Invocation: the units redeemed to the lender after the pre-invocation notice. */
  invokeByRedemption(lienRef: string, a: LienActionRequest, call?: PortCall): Promise<LienRecord>;
  statement(q: FolioStatementQuery, call?: PortCall): Promise<FolioStatement>;
}

// ---- shared by every adapter and the fake ------------------------------------------------------

export function lienRtaRefusal(
  code: IpbErrorCode,
  adapter: string,
  reason: LienRtaRefusal,
  detail: string,
): PortError {
  return new PortError(code, PORT, { adapter, detail, meta: { reason, definite: true } });
}

export function assertLienRtaClass(adapter: string, call?: PortCall): void {
  let cls;
  try {
    cls = effectiveDataClass(PORT, call);
  } catch {
    throw lienRtaRefusal("IPB-PORT-003", adapter, "data_class", "a caller may not lower the class");
  }
  if (atLeast(cls, "REGULATED"))
    throw lienRtaRefusal(
      "IPB-PORT-003",
      adapter,
      "data_class",
      `a lien carries folios and units at most CONFIDENTIAL, never ${cls} data`,
    );
}

/** The checks every adapter makes before sending: the class, no PAN or Aadhaar, then the shape. */
export function prepareLienRta<T extends z.ZodType>(
  adapter: string,
  schema: T,
  raw: unknown,
  call?: PortCall,
): z.output<T> {
  assertLienRtaClass(adapter, call);
  const found = collateralPersonalDataProblems(raw, LIEN_IDENTIFIERS);
  if (found.length > 0)
    throw lienRtaRefusal("IPB-PORT-003", adapter, "personal_data", found.join("; "));
  return schema.parse(raw);
}

export function prepareLienRef(adapter: string, id: string, call?: PortCall): string {
  return prepareLienRta(adapter, ref, id, call);
}
