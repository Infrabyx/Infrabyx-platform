// One provider reference per pledge across PLEDGE_DEP and LIEN_RTA (Finbyx PR-FBX-978 (4), R1-D-474).
// A product that pledges on either rail keeps a single reference for each pledge from the first
// answer: the rail, then the product's own request id (`pledgeRequestId` or `lienRequestId`), so the
// rail to route a later call to is read from the reference itself. The provider's own reference (a
// PSN or lien reference) stays on the record as the evidence.
import { z } from "zod";
import { collateralPersonalDataProblems } from "../events/collateral-events.js";

/** The collateral rails: the two depositories and the mutual fund registrars (MF Central, CAMS, KFintech). */
export const COLLATERAL_RAILS = ["CDSL", "NSDL", "MF"] as const;
export type CollateralRail = (typeof COLLATERAL_RAILS)[number];

const REQUEST_ID = /^[A-Za-z0-9_.:-]{3,128}$/;
const PROVIDER_REF = /^(CDSL|NSDL|MF):([A-Za-z0-9_.:-]{3,128})$/;

/** The rail each platform adapter speaks for. */
export const COLLATERAL_RAIL_OF_ADAPTER: Readonly<Record<string, CollateralRail>> = {
  "cdsl-las": "CDSL",
  "nsdl-epledge": "NSDL",
  "mf-central": "MF",
  cams: "MF",
  kfintech: "MF",
};

/** `<CDSL|NSDL|MF>:<request id>`, the one reference a product keeps for a pledge or lien. */
export function collateralProviderRef(rail: CollateralRail, requestId: string): string {
  z.enum(COLLATERAL_RAILS).parse(rail);
  z.string().regex(REQUEST_ID, "a request id").parse(requestId);
  return `${rail}:${requestId}`;
}

/** The rail and request id of a reference made by `collateralProviderRef`; null for any other text. */
export function parseCollateralProviderRef(
  ref: string,
): { rail: CollateralRail; requestId: string } | null {
  const m = typeof ref === "string" ? PROVIDER_REF.exec(ref) : null;
  return m ? { rail: m[1] as CollateralRail, requestId: m[2] as string } : null;
}

/**
 * PR-FBX-978 (3): an agreement number a depository or registrar returns on a statement line, kept only
 * when it is a string free of personal data. The product never sends one holding a PAN (the request
 * is refused `personal_data`), so a line returning one is not the product's and the value is dropped,
 * as the statements drop the pledgor's and investor's names.
 */
export function statementAgreementNo(v: unknown): { agreementNo?: string } {
  if (typeof v !== "string" || collateralPersonalDataProblems(v).length > 0) return {};
  return { agreementNo: v };
}
