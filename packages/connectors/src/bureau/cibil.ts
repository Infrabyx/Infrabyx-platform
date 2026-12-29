// BUREAU adapter `cibil`: TransUnion CIBIL, the first credit information company in the owner's
// order (OWNER-QUESTIONS #97, R1-D-43, R1-D-61). Over the egress client, no SDK. India-hosted (IN),
// REGULATED. Off behind `int.bureau.cibil.enabled` (default false) and `unproven` until the owner's
// CIBIL sandbox documents and member account exist; it is built against a stub meanwhile. It
// serves `bureau: "cibil"` only: a pull for another CIC is refused before anything leaves.
//
// Vendor facts below are STUB-SHAPED, TO CONFIRM AGAINST THE SANDBOX ([VERIFY]); each one lives in
// one small mapping function so the sandbox can correct it in one place:
// - auth: headers `member-id` (the member code) and `api-key`; host `api.transunioncibil.com`
//   (mutual TLS, if CIBIL requires it, is the egress agent's concern);
// - a pull: `POST /consumer/v4/reports` with `{ memberReference, enquiryType: SOFT|HARD,
//   enquiryPurpose, enquiryAmount (rupees), consumer: { name, pan, dob, mobile, pincode } }`,
//   answered `{ requestId, memberReference, status: COMPLETED|PENDING|NO_HIT, report? }`;
// - a read-back: `GET /consumer/v4/reports/<requestId>`, the same answer;
// - the report (CIR 4.0): `scores[{ scoreName, score }]`, `accounts[{ memberType, accountType,
//   ownershipIndicator, highCreditAmount, currentBalance, amountOverdue, emiAmount (the instalment,
//   absent or empty when not reported; PR-FBX-35, R1-D-84), paymentHistory (3-digit days past due
//   per month, latest first), accountStatus, dateOpened, dateClosed }]` (amounts in whole rupees,
//   dates DDMMYYYY), `enquiries[{ enquiryDate }]`;
// - the async-report event: `{ memberReference, requestId, status }`.
// The pull id is ours and is sent as the member reference, so the CIC's event names it. The raw
// report goes to STORAGE as received with its SHA-256; the result carries only the normalised
// summary, never a PAN. An event is never trusted: the pull is read back from CIBIL.
// PR-FBX-57 (R1-D-304): the raw report is quarantined, scanned through FILE_SCAN (`scan`) and
// promoted to REGULATED only when CLEAN; the ref carries the scan. Without `scan` no report is
// stored and a completed pull refuses `IPB-SEC-015` (`scan_required`).
import {
  DPD_BUCKETS,
  type AdapterDescriptor,
  type BureauPullRequest,
  type BureauSummary,
  type DpdBucket,
  type Tradeline,
} from "@infrabyx/contracts/ports";
import { vendorError } from "../messaging/common.js";
import {
  BureauFrame,
  dpdBucket,
  enquiryCounts,
  type BureauDialect,
  type BureauFrameOptions,
  type BureauPullRecord,
} from "./frame.js";

const PORT = "BUREAU";
const ADAPTER = "cibil";
const HOST = "api.transunioncibil.com";

/** What the adapter keeps per pull so a pending one can be completed (the product's table). */
export type CibilPullRecord = BureauPullRecord;

export interface CibilBureauOptions extends BureauFrameOptions {
  /** `secrets/<env>/bureau/cibil/member_id` and `api_key`. */
  memberId: () => Promise<string> | string;
  apiKey: () => Promise<string> | string;
}

interface CibilAnswer {
  requestId?: string;
  memberReference?: string;
  status?: string;
  report?: unknown;
}

// ---- stub-shaped mappings (to confirm against the sandbox) -------------------------------------

/** STUB-SHAPED, TO CONFIRM AGAINST THE SANDBOX: the enquiry purpose codes. */
export const CIBIL_PURPOSE: Record<BureauPullRequest["purpose"], string> = {
  new_credit: "NEW_CREDIT",
  review: "ACCOUNT_REVIEW",
  collections: "COLLECTIONS",
  guarantor: "GUARANTOR",
  co_applicant: "CO_APPLICANT",
};

/** STUB-SHAPED, TO CONFIRM AGAINST THE SANDBOX: a 3-digit days-past-due value to a bucket. */
export const cibilDpdBucket = (days: number): DpdBucket => dpdBucket(days);

const worse = (a: DpdBucket, b: DpdBucket): DpdBucket =>
  DPD_BUCKETS.indexOf(a) >= DPD_BUCKETS.indexOf(b) ? a : b;

/** DDMMYYYY to YYYY-MM-DD, or undefined. */
const isoDate = (v: unknown): string | undefined => {
  if (typeof v !== "string" || !/^[0-9]{8}$/.test(v)) return undefined;
  return `${v.slice(4, 8)}-${v.slice(2, 4)}-${v.slice(0, 2)}`;
};

/** Whole rupees (number or numeric string) to integer paise, never negative. */
const paise = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v.replace(/,/g, "")) : typeof v === "number" ? v : 0;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
};

/**
 * STUB-SHAPED, TO CONFIRM AGAINST THE SANDBOX ([VERIFY] the field name `emiAmount` and its unit):
 * an account's reported instalment in whole rupees to integer paise, or `null` when CIBIL reports
 * none. Absent, empty, unparseable, zero or negative are all `null`, so a product computing FOIR
 * never reads a missing instalment as a zero obligation.
 */
export function cibilEmiPaise(v: unknown): number | null {
  if (v === undefined || v === null) return null;
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
  if (!/^[0-9][0-9,]*(\.[0-9]{1,2})?$/.test(s)) return null;
  const n = Number(s.replace(/,/g, ""));
  const p = Math.round(n * 100);
  return Number.isSafeInteger(p) && p > 0 ? p : null;
}

const LENDER: Record<string, Tradeline["lenderType"]> = {
  BANK: "bank",
  NBFC: "nbfc",
  HFC: "hfc",
  MFI: "mfi",
};
const OWNERSHIP: Record<string, Tradeline["ownership"]> = {
  "1": "individual",
  "2": "individual",
  "3": "guarantor",
  "4": "joint",
};
const STATUS: Record<string, Tradeline["status"]> = {
  ACTIVE: "active",
  CLOSED: "closed",
  WRITTEN_OFF: "written_off",
  SETTLED: "settled",
  RESTRUCTURED: "restructured",
};

/** STUB-SHAPED, TO CONFIRM AGAINST THE SANDBOX: a CIR 4.0 report to the port's summary. */
export function mapCibilReport(report: unknown, now: Date): BureauSummary {
  const r = report as Record<string, unknown> | undefined;
  if (!r || !Array.isArray(r.accounts) || !Array.isArray(r.enquiries))
    throw vendorError(PORT, ADAPTER, 502, "report without its accounts or enquiries");
  const scores = Array.isArray(r.scores) ? (r.scores as Array<Record<string, unknown>>) : [];
  const s = scores[0];
  const raw = s ? Number(s.score) : NaN;
  const tradelines = (r.accounts as Array<Record<string, unknown>>).map((a): Tradeline => {
    const history = typeof a.paymentHistory === "string" ? a.paymentHistory : "";
    const months = (history.match(/.{3}/g) ?? []).map((m) => (/^[0-9]{3}$/.test(m) ? +m : 0));
    const buckets = months.slice(0, 12).map(cibilDpdBucket);
    const openedOn = isoDate(a.dateOpened);
    if (!openedOn) throw vendorError(PORT, ADAPTER, 502, "account without its opening date");
    const closedOn = isoDate(a.dateClosed);
    return {
      lenderType: LENDER[String(a.memberType)] ?? "other",
      accountType: typeof a.accountType === "string" ? a.accountType : "unknown",
      ownership: OWNERSHIP[String(a.ownershipIndicator)] ?? "individual",
      sanctionedPaise: paise(a.highCreditAmount),
      currentPaise: paise(a.currentBalance),
      overduePaise: paise(a.amountOverdue),
      emiPaise: cibilEmiPaise(a.emiAmount),
      worstDpd12m: buckets.reduce<DpdBucket>(worse, "0"),
      currentDpd: buckets[0] ?? "0",
      status: STATUS[String(a.accountStatus)] ?? "active",
      openedOn,
      ...(closedOn ? { closedOn } : {}),
    };
  });
  const asked = (r.enquiries as Array<Record<string, unknown>>)
    .map((e) => isoDate(e.enquiryDate))
    .filter((d): d is string => d !== undefined);
  return {
    score: Number.isFinite(raw) && raw > 0 ? raw : null,
    scoreVersion: s && typeof s.scoreName === "string" ? s.scoreName : "cibil-unknown",
    tradelines,
    enquiries: enquiryCounts(asked, now),
  };
}

/** STUB-SHAPED, TO CONFIRM AGAINST THE SANDBOX: the report's format and version. */
export function cibilFormatVersion(report: unknown): string {
  const v = (report as { formatVersion?: unknown } | undefined)?.formatVersion;
  return typeof v === "string" && /^[A-Za-z0-9.-]{1,20}$/.test(v)
    ? `cibil-${v.toLowerCase()}`
    : "cibil-cir";
}

/**
 * STUB-SHAPED, TO CONFIRM AGAINST THE SANDBOX: the pull an event names. CIBIL's event carries our
 * pull id as `memberReference`; `pullId` is the platform's own relayed form.
 */
export function cibilEventPullId(body: unknown): string | undefined {
  const b = body as { memberReference?: unknown; pullId?: unknown } | undefined;
  const id = b?.memberReference ?? b?.pullId;
  return typeof id === "string" && /^bpl_[0-9A-HJKMNP-TV-Z]{26}$/.test(id) ? id : undefined;
}

const STATES: Record<string, "ready" | "pending" | "no_hit"> = {
  COMPLETED: "ready",
  PENDING: "pending",
  NO_HIT: "no_hit",
};
const REPORTS = "/consumer/v4/reports";

/** CIBIL's side of the frame: every path, field and code of the notes above, and nothing else. */
export function cibilDialect(o: Pick<CibilBureauOptions, "memberId" | "apiKey">): BureauDialect {
  return {
    bureau: "cibil",
    host: HOST,
    headers: async () => ({ "member-id": await o.memberId(), "api-key": await o.apiKey() }),
    pull(r, pullId) {
      const s = r.subject;
      return {
        method: "POST",
        path: REPORTS,
        body: JSON.stringify({
          memberReference: pullId,
          enquiryType: r.enquiry === "hard" ? "HARD" : "SOFT",
          enquiryPurpose: CIBIL_PURPOSE[r.purpose],
          ...(r.amountPaise !== undefined ? { enquiryAmount: Math.ceil(r.amountPaise / 100) } : {}),
          consumer: {
            type: s.kind === "commercial" ? "COMMERCIAL" : "INDIVIDUAL",
            name: s.name,
            ...(s.pan ? { pan: s.pan } : {}),
            ...(s.dob ? { dob: s.dob } : {}),
            ...(s.mobile ? { mobile: s.mobile } : {}),
            ...(s.pincode ? { pincode: s.pincode } : {}),
          },
        }),
      };
    },
    readBack: (requestId) => ({
      method: "GET",
      path: `${REPORTS}/${encodeURIComponent(requestId)}`,
    }),
    answer(body) {
      const a = parse(body) as CibilAnswer | undefined;
      if (!a?.requestId || typeof a.memberReference !== "string")
        throw vendorError(PORT, ADAPTER, 502, "CIBIL answer without its request id");
      const { report } = a;
      const status = String(a.status);
      const known = Object.hasOwn(STATES, status) ? STATES[status] : undefined;
      const state = known === "ready" && report === undefined ? undefined : known;
      if (!state)
        return {
          requestId: a.requestId,
          pullId: a.memberReference,
          state: "pending",
          problem: `CIBIL report status ${/^[A-Z_]{1,40}$/.test(status) ? status : "unreadable"}`,
          formatVersion: cibilFormatVersion(report),
        };
      return {
        requestId: a.requestId,
        pullId: a.memberReference,
        state,
        formatVersion: cibilFormatVersion(report),
        ...(state === "ready"
          ? {
              report: {
                bytes: new TextEncoder().encode(JSON.stringify(report)),
                contentType: "application/json",
                extension: "json",
              },
              summary: (now: Date) => mapCibilReport(report, now),
            }
          : {}),
      };
    },
    eventPullId: (body) => cibilEventPullId(parse(body)),
    probe: { method: "POST", path: REPORTS, body: "{}" },
  };
}

function parse(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
}

export class CibilBureau extends BureauFrame {
  readonly descriptor: AdapterDescriptor = {
    port: PORT,
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "REGULATED",
  };
  constructor(o: CibilBureauOptions) {
    super({ adapter: ADAPTER, name: "CIBIL", bureau: "cibil", dialect: cibilDialect(o) }, o);
  }
}
