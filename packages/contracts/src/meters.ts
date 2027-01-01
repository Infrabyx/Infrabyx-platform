// The meters every product shares with the Operations Hub (LawDocs PR-LD-69; R1-D-772): the codes
// that Ecosystem Specification §6.27 names, in one place, so that a limit in `EntitlementChanged`
// and a reading in `UsageRecorded` mean the same thing. A code that is not here is not refused: a
// product may count something of its own, and says so to the Hub first.
//
// The names of plans are not here. §6.27 gives them to the Hub's catalogue, and no document of the
// platform lists them; `isPlanCode` checks their form only (question #404).
export interface Meter {
  /** What one of its quantity is. */
  unit: "count" | "gigabyte_month" | "token" | "seat" | "band" | "rupee" | "day";
  /** The products §6.27 names it for; `ALL`: group-wide. */
  products: readonly string[];
}

const ld = (unit: Meter["unit"]): Meter => ({ unit, products: ["LD"] });
const fbx = (unit: Meter["unit"]): Meter => ({ unit, products: ["FBX"] });
const udf = (unit: Meter["unit"]): Meter => ({ unit, products: ["UDF"] });
const all = (unit: Meter["unit"]): Meter => ({ unit, products: ["ALL"] });

export const METERS = Object.freeze({
  ESIGN_AADHAAR: ld("count"),
  ESIGN_OTP: ld("count"),
  ESTAMP_FACILITATION: ld("count"),
  AGENT_SEATS: ld("seat"),
  COURT_DATA_REFRESH: ld("count"),
  TM_WATCH_MARKS: ld("count"),
  STORAGE_GB_MONTH: ld("gigabyte_month"),
  API_CALLS: ld("count"),
  EXTRA_SEATS_PEAK: ld("seat"),
  DATA_ROOMS: ld("count"),
  AI_CREDITS: all("count"),
  AI_TOKENS_IN: all("token"),
  AI_TOKENS_OUT: all("token"),
  // Finbyx (PR-FBX-2012; R1-D-820). §6.27 has them from version 1.9 (PR-123).
  LEGAL_ENTITIES: fbx("count"),
  NAMED_USERS: fbx("count"),
  /** Loans paid out and not closed, at the end of the month. */
  ACTIVE_LOANS: { unit: "count", products: ["FBX", "UDF"] },
  /** The number of the band that the average size of the book falls in, never the size. */
  AUM_BAND: fbx("band"),
  // Udofin, for each lender (PR-UDF-1010; R1-D-837): proposed (PR-135, question #434).
  APPLICATIONS: udf("count"),
  /** Each loan once, in the month of its first payout. */
  LOANS: udf("count"),
  /** The payouts of the month together, as the lender told them: "125000.00". Never one loan. */
  PAID_OUT: udf("rupee"),
  CONNECTOR_CALLS: udf("count"),
  /** Days on which the lender's own website was open. */
  SITE_DAYS: udf("day"),
}) satisfies Readonly<Record<string, Meter>>;

export type MeterCode = keyof typeof METERS;

export const isMeterCode = (code: string): code is MeterCode => Object.hasOwn(METERS, code);

/** Whether a text has the form of a plan's code (`plan` in §6.27's messages). */
export const isPlanCode = (code: string): boolean => /^[A-Za-z][A-Za-z0-9_.-]{1,63}$/.test(code);
