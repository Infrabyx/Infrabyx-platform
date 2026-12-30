// PLEDGE_DEP port (Finbyx PR-FBX-909, R1-D-430, R1-D-433, ADR-0019; IPB-01 §01.4.4.0): a lender's
// pledge of demat securities at a depository for a loan against securities (Ecosystem Specification
// Part 7.3 step 4): request, status, closure, invocation and the pledgor's holdings statement, with
// Part 7.3's states, and (optional, PR-FBX-928, R1-D-460) the pledgee's daily statement of every
// pledge in force in its name. The depository is the external truth for the encumbrance; the product
// records what it answers (`CollateralPledgeCreated`, §6.5).
//
// The rules every adapter keeps: the port is `IN` and carries at most CONFIDENTIAL (holdings and
// account ids, never a PAN or Aadhaar number: a body holding either is refused `personal_data` before
// anything is sent); the borrower's OTP and consent references pass through and are never stored;
// a request is keyed by its `pledgeRequestId` (the same id and body answer the same pledge, the id
// with another body is `IPB-PORT-004`); a state moves only along Part 7.3's arrows; once the pledgee
// has accepted a pledge the pledgor cannot cancel it (NSDL's rule, kept for every rail:
// `not_cancellable`). No depository is chosen: `cdsl-las` (reference) and `nsdl-epledge` (second)
// are stub-shaped, off and unproven until the owner opens an account; the fake in @infrabyx/fakes
// and the contract cases in @infrabyx/testing define the behaviour.
import { z } from "zod";
import { atLeast } from "../data-class.js";
import { PortError, type IpbErrorCode } from "../errors.js";
import { CollateralSecurity, collateralPersonalDataProblems } from "../events/collateral-events.js";
import type { Port, PortCall } from "./common.js";
import { effectiveDataClass } from "./payload-class.js";

const PORT = "PLEDGE_DEP";

/** Part 7.3's pledge states. */
export const PLEDGE_STATES = [
  "REQUESTED",
  "PENDING_BORROWER_OTP",
  "PENDING_DP_APPROVAL",
  "ACCEPTED",
  "CONFIRMED",
  "CLOSURE_REQUESTED",
  "CLOSED",
  "INVOCATION_REQUESTED",
  "INVOKED",
  "REJECTED",
  "EXPIRED",
  "FAILED",
] as const;
export type PledgeState = (typeof PLEDGE_STATES)[number];

/** Part 7.3's arrows; a failure (`REJECTED`, `EXPIRED`, `FAILED`) can end any state before `ACCEPTED`. */
export const PLEDGE_TRANSITIONS: Readonly<Record<PledgeState, readonly PledgeState[]>> = {
  REQUESTED: ["PENDING_BORROWER_OTP", "REJECTED", "EXPIRED", "FAILED"],
  PENDING_BORROWER_OTP: ["PENDING_DP_APPROVAL", "REJECTED", "EXPIRED", "FAILED"],
  PENDING_DP_APPROVAL: ["ACCEPTED", "REJECTED", "EXPIRED", "FAILED"],
  ACCEPTED: ["CONFIRMED", "FAILED"],
  CONFIRMED: ["CLOSURE_REQUESTED", "INVOCATION_REQUESTED"],
  CLOSURE_REQUESTED: ["CLOSED", "CONFIRMED"],
  CLOSED: [],
  INVOCATION_REQUESTED: ["INVOKED", "CONFIRMED"],
  INVOKED: [],
  REJECTED: [],
  EXPIRED: [],
  FAILED: [],
};

/** Whether Part 7.3 lets a pledge move from one state to another. */
export function pledgeTransitionAllowed(from: PledgeState, to: PledgeState): boolean {
  return PLEDGE_TRANSITIONS[from].includes(to);
}

/** The states a pledgor may still cancel from: before the pledgee accepts. */
export const PLEDGE_CANCELLABLE: readonly PledgeState[] = [
  "REQUESTED",
  "PENDING_BORROWER_OTP",
  "PENDING_DP_APPROVAL",
];

/**
 * The fixed `meta.reason` labels an adapter refuses with: `adapter_disabled`, `adapter_unconfigured`
 * (`IPB-PORT-001`); `data_class`, `personal_data` (`IPB-PORT-003`); `idempotency_conflict`
 * (`IPB-PORT-004`); `not_found`, `not_cancellable` (an accepted pledge), `invalid_state` (no Part 7.3
 * arrow from the pledge's state), `unsupported` (`IPB-PORT-001`; also a pledgee statement dated after
 * today in India, or one of more than `STATEMENT_MAX_ENTRIES` entries, R1-D-460).
 */
export const PLEDGE_DEP_REFUSALS = [
  "adapter_disabled",
  "adapter_unconfigured",
  "data_class",
  "personal_data",
  "idempotency_conflict",
  "not_found",
  "not_cancellable",
  "invalid_state",
  "unsupported",
] as const;
export type PledgeDepRefusal = (typeof PLEDGE_DEP_REFUSALS)[number];

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference");
/** A demat account (BO) id: CDSL's 16 digits, or NSDL's `IN` + DP id + client id. */
export const DEMAT_ACCOUNT_ID = /^(?:[0-9]{16}|IN[0-9]{14})$/;
const boId = z.string().regex(DEMAT_ACCOUNT_ID, "a demat account id");
/** The account-id fields, held to `DEMAT_ACCOUNT_ID` by the schemas and so not scanned for an Aadhaar number. */
const PLEDGE_IDENTIFIERS: ReadonlySet<string> = new Set([
  "pledgorAccount",
  "pledgeeAccount",
  "account",
]);
const at = z.iso.datetime({ offset: true });
const adapterName = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);

/** A pledge on a depository: demat securities only, so each by its ISIN. */
const demat = z
  .array(CollateralSecurity)
  .min(1)
  .max(500)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    for (const [i, s] of list.entries()) {
      if (s.isin === undefined)
        ctx.addIssue({ code: "custom", path: [i], message: "a demat security, by its ISIN" });
      else if (seen.has(s.isin)) ctx.addIssue({ code: "custom", path: [i], message: "twice" });
      else seen.add(s.isin);
    }
  });

export const PledgeRequest = z
  .object({
    /** The product's key for this request; a resend with the same id and body is the same pledge. */
    pledgeRequestId: ref,
    pledgorAccount: boId,
    pledgeeAccount: boId,
    agreementNo: ref,
    securities: demat,
    /** When the pledge request lapses if not accepted (`EXPIRED`). */
    expiresAt: at,
    /** The borrower's consent, by reference; passed through, never stored. */
    consentRef: ref.optional(),
  })
  .strict()
  .refine((r) => r.pledgorAccount !== r.pledgeeAccount, {
    message: "a pledgor cannot pledge to its own account",
    path: ["pledgeeAccount"],
  });
export type PledgeRequest = z.input<typeof PledgeRequest>;

/** The closure or invocation last lodged on a pledge, as the lender keyed it (PR-FBX-978 (1)). */
export const PledgeLastAction = z
  .object({ kind: z.enum(["CLOSURE", "INVOCATION"]), requestId: ref })
  .strict();
export type PledgeLastAction = z.infer<typeof PledgeLastAction>;

/**
 * PR-UDF-1005 (2), R1-D-794: the page where the borrower takes the step that waits for them (the
 * depository's or the registrar's code). Whoever has the address may be asked for the code, so it is
 * shown to the signed-in borrower only and is never logged or kept. The code is entered there, never
 * with us. A provider without such a page leaves it out: the borrower then uses its own channel.
 */
export const BorrowerStep = z
  .object({ url: z.url({ protocol: /^https$/ }).max(2048), expiresAt: at })
  .strict()
  .refine((s) => {
    const u = URL.parse(s.url);
    return u !== null && u.username === "" && u.password === "";
  }, "no user name or password in the address");
export type BorrowerStep = z.infer<typeof BorrowerStep>;

export const PledgeRecordSchema = z
  .object({
    pledgeRequestId: ref,
    /** The depository's pledge reference (its PSN), once it has one. */
    pledgeRef: ref.optional(),
    state: z.enum(PLEDGE_STATES),
    securities: demat,
    /**
     * PR-FBX-978 (1), R1-D-474: the closure or invocation last lodged, with the `requestId` the lender
     * sent (its release reference), echoed so a closure lodged before a restart can be read back from
     * `pledgeStatus`. Absent until one is lodged, or when the depository does not echo it.
     */
    lastAction: PledgeLastAction.optional(),
    /** The depository's reason code for a failure state. */
    reason: z
      .string()
      .regex(/^[A-Z][A-Z0-9_]{1,63}$/)
      .optional(),
    /** Where the borrower enters the code; only while the pledge waits for it (PR-UDF-1005 (2)). */
    borrowerStep: BorrowerStep.optional(),
    updatedAt: at,
    adapter: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  })
  .strict()
  .refine((r) => r.borrowerStep === undefined || r.state === "PENDING_BORROWER_OTP", {
    message: "only a pledge that waits for the borrower has a step for them",
    path: ["borrowerStep"],
  });
export type PledgeRecord = z.infer<typeof PledgeRecordSchema>;

export const PledgeActionRequest = z
  .object({
    /** The product's key for this closure or invocation. */
    requestId: ref,
    /** Part of the pledge to invoke; all of it when absent. Closure always takes all. */
    securities: demat.optional(),
  })
  .strict();
export type PledgeActionRequest = z.input<typeof PledgeActionRequest>;

export const HoldingsStatementQuery = z.object({ account: boId, asOf: z.iso.date() }).strict();
export type HoldingsStatementQuery = z.input<typeof HoldingsStatementQuery>;

export interface HoldingsStatement {
  account: string;
  asOf: string;
  holdings: { isin: string; units: string; pledgedUnits: string }[];
  adapter: string;
}

// ---- the pledgee's statement (PR-FBX-928, R1-D-460) ---------------------------------------------

/**
 * The most entries one pledgee or lienee statement holds. An adapter whose provider answers more
 * refuses `unsupported` (`IPB-PORT-001`) rather than return a part of the statement (R1-D-460 (4)).
 */
export const STATEMENT_MAX_ENTRIES = 10_000;

/** The calendar date in India (Asia/Kolkata, UTC+05:30, no daylight saving) at an instant. */
export function indiaDate(at: Date): string {
  return new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** The states in which a pledge is in force, and so on the pledgee's statement. */
export const PLEDGE_IN_FORCE = ["CONFIRMED", "CLOSURE_REQUESTED", "INVOCATION_REQUESTED"] as const;

export const PledgeeStatementQuery = z
  .object({ pledgeeAccount: boId, asOf: z.iso.date() })
  .strict();
export type PledgeeStatementQuery = z.input<typeof PledgeeStatementQuery>;

/** One pledge in force and one ISIN of it: ids and units only, never a name, PAN or address. */
export const PledgeeStatementEntry = z
  .object({
    /** The depository's pledge reference (its PSN). */
    pledgeRef: ref,
    /** The product's request id, when the depository holds it. */
    pledgeRequestId: ref.optional(),
    /**
     * PR-FBX-978 (3), R1-D-474: the loan's agreement number sent with the request, when the depository
     * holds it; `pledgedLinesOfAgreement` reads one loan's pledged lines from the statement.
     */
    agreementNo: ref.optional(),
    pledgorAccount: boId,
    isin: CollateralSecurity.shape.isin.unwrap(),
    /** The units of the ISIN under the pledge, a decimal up to four places. */
    units: CollateralSecurity.shape.units,
    state: z.enum(PLEDGE_IN_FORCE),
  })
  .strict();
export type PledgeeStatementEntry = z.infer<typeof PledgeeStatementEntry>;

export const PledgeeStatementSchema = z
  .object({
    pledgeeAccount: boId,
    asOf: z.iso.date(),
    /** The depository's own reference for this statement. */
    statementRef: ref,
    entries: z
      .array(PledgeeStatementEntry)
      .max(STATEMENT_MAX_ENTRIES)
      .superRefine((list, ctx) => {
        const seen = new Set<string>();
        for (const [i, e] of list.entries()) {
          const k = `${e.pledgeRef}|${e.isin}`;
          if (seen.has(k)) ctx.addIssue({ code: "custom", path: [i], message: "twice" });
          seen.add(k);
        }
      }),
    adapter: adapterName,
  })
  .strict()
  .superRefine((s, ctx) => {
    for (const [i, e] of s.entries.entries())
      if (e.pledgorAccount === s.pledgeeAccount)
        ctx.addIssue({
          code: "custom",
          path: ["entries", i, "pledgorAccount"],
          message: "a pledgee is not its own pledgor",
        });
  });
export type PledgeeStatement = z.infer<typeof PledgeeStatementSchema>;

export interface PledgeDepPort extends Port {
  /** Asks the depository to create the pledge (Part 7.3 step 4); keyed by `pledgeRequestId`. */
  requestPledge(r: PledgeRequest, call?: PortCall): Promise<PledgeRecord>;
  /** The pledge's current state at the depository. */
  pledgeStatus(pledgeRequestId: string, call?: PortCall): Promise<PledgeRecord>;
  /** The pledgor withdraws a request; refused `not_cancellable` once the pledgee has accepted. */
  cancelPledge(pledgeRequestId: string, call?: PortCall): Promise<PledgeRecord>;
  /** Asks for the pledge's closure on zero dues (Part 7.3 step 10). */
  requestClosure(pledgeRef: string, a: PledgeActionRequest, call?: PortCall): Promise<PledgeRecord>;
  /** Asks for invocation after the pre-invocation notice (Part 7.3 step 9). */
  invokePledge(pledgeRef: string, a: PledgeActionRequest, call?: PortCall): Promise<PledgeRecord>;
  /** The account's holdings and the units pledged, as of a date. */
  holdingsStatement(q: HoldingsStatementQuery, call?: PortCall): Promise<HoldingsStatement>;
  /**
   * PR-FBX-928 (R1-D-460): every pledge in force in the pledgee's name at the end of `asOf` (India),
   * one entry per pledge and ISIN, with the depository's own statement reference. A date after today
   * in India is refused `unsupported` before anything is sent; so is a statement of more than
   * `STATEMENT_MAX_ENTRIES` entries, never cut short. Optional: an adapter without it is
   * `unsupported` at the router.
   */
  pledgeeStatement?(q: PledgeeStatementQuery, call?: PortCall): Promise<PledgeeStatement>;
}

/**
 * PR-FBX-978 (3), R1-D-474: the pledged lines of one loan (its agreement number) in a pledgee's or
 * lienee's statement, in the statement's order. An entry without an agreement number (a provider that
 * does not hold it) is never counted to a loan.
 */
export function pledgedLinesOfAgreement<E extends { agreementNo?: string | undefined }>(
  statement: { readonly entries: readonly E[] },
  agreementNo: string,
): E[] {
  return statement.entries.filter(
    (e) => e.agreementNo !== undefined && e.agreementNo === agreementNo,
  );
}

// ---- shared by every adapter and the fake ------------------------------------------------------

/** A refusal with its fixed label (`meta.reason`), definite: nothing was sent to a depository. */
export function pledgeDepRefusal(
  code: IpbErrorCode,
  adapter: string,
  reason: PledgeDepRefusal,
  detail: string,
): PortError {
  return new PortError(code, PORT, { adapter, detail, meta: { reason, definite: true } });
}

/** The call's class: at least the port default and at most CONFIDENTIAL. */
export function assertPledgeDepClass(adapter: string, call?: PortCall): void {
  let cls;
  try {
    cls = effectiveDataClass(PORT, call);
  } catch {
    throw pledgeDepRefusal(
      "IPB-PORT-003",
      adapter,
      "data_class",
      "a caller may not lower the class",
    );
  }
  if (atLeast(cls, "REGULATED"))
    throw pledgeDepRefusal(
      "IPB-PORT-003",
      adapter,
      "data_class",
      `a pledge carries holdings and account ids at most CONFIDENTIAL, never ${cls} data`,
    );
}

/** The checks every adapter makes before sending: the class, no PAN or Aadhaar, then the shape. */
export function preparePledgeDep<T extends z.ZodType>(
  adapter: string,
  schema: T,
  raw: unknown,
  call?: PortCall,
): z.output<T> {
  assertPledgeDepClass(adapter, call);
  const found = collateralPersonalDataProblems(raw, PLEDGE_IDENTIFIERS);
  if (found.length > 0)
    throw pledgeDepRefusal("IPB-PORT-003", adapter, "personal_data", found.join("; "));
  return schema.parse(raw);
}

/** A pledge reference or request id, checked. */
export function preparePledgeRef(adapter: string, id: string, call?: PortCall): string {
  return preparePledgeDep(adapter, ref, id, call);
}

/**
 * A pledgee statement's query, checked as every body is, then its date: one after today in India is
 * refused `unsupported` (no depository states a day that has not ended), before anything is sent.
 */
export function preparePledgeeStatementQuery(
  adapter: string,
  raw: unknown,
  now: Date,
  call?: PortCall,
): z.output<typeof PledgeeStatementQuery> {
  const q = preparePledgeDep(adapter, PledgeeStatementQuery, raw, call);
  if (q.asOf > indiaDate(now))
    throw pledgeDepRefusal(
      "IPB-PORT-001",
      adapter,
      "unsupported",
      `no statement for ${q.asOf}, after today in India`,
    );
  return q;
}

/** A pledgee statement of more entries than one statement holds is refused, never cut short. */
export function assertPledgeeStatementSize(adapter: string, entries: number): void {
  if (entries > STATEMENT_MAX_ENTRIES)
    throw pledgeDepRefusal(
      "IPB-PORT-001",
      adapter,
      "unsupported",
      `a statement of ${entries} entries, more than ${STATEMENT_MAX_ENTRIES}`,
    );
}
