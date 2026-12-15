// PRICE_FEED port (Finbyx PR-FBX-909, R1-D-430, R1-D-433, ADR-0019; IPB-01 §01.4.4.0): the daily price
// files a lender values collateral with (Ecosystem Specification Part 7.3 step 3: "price feed"): the
// exchange's equity bhavcopy, AMFI's NAV file and a bond valuer's file. A snapshot carries the file's
// SHA-256 and the file's own date (`fileAsOf`), so a valuation can always be traced to the file it read.
//
// The rules every adapter keeps: `IN`; the files are public market data and the call carries no
// personal data, but a caller may not raise the class to REGULATED; the port answers the newest file
// it has on or before the date asked, with that file's own date, and never a price it has not read
// (plan decision 5); the age of a file in business days is `priceSnapshotAge`, and the freeze rule
// (Part 7.3, older than one business day) is the product's credit decision, not the port's.
// `nse-bhavcopy` and `amfi-nav` read public files and `bond-valuer` is stub-shaped; all three are off
// and unproven until the owner names a source; `FakePriceFeed` defines the behaviour.
import { z } from "zod";
import { atLeast } from "../data-class.js";
import { PortError, type IpbErrorCode } from "../errors.js";
import { isinValid } from "../events/collateral-events.js";
import type { Port, PortCall } from "./common.js";
import { effectiveDataClass } from "./payload-class.js";

const PORT = "PRICE_FEED";

export const PRICE_KINDS = ["EQUITY_BHAVCOPY", "MF_NAV", "BOND_VALUATION"] as const;
export type PriceKind = (typeof PRICE_KINDS)[number];

/** The most prices a snapshot may carry (the largest public file is the NAV file). */
export const PRICE_SNAPSHOT_MAX = 100_000;

/**
 * The fixed `meta.reason` labels: `adapter_disabled`, `adapter_unconfigured` (`IPB-PORT-001`);
 * `data_class` (`IPB-PORT-003`); `unsupported` (a kind this adapter does not serve), `not_found` (no
 * file on or before the date asked), `file_invalid` (a file that does not parse) (`IPB-PORT-001`).
 */
export const PRICE_FEED_REFUSALS = [
  "adapter_disabled",
  "adapter_unconfigured",
  "data_class",
  "unsupported",
  "not_found",
  "file_invalid",
] as const;
export type PriceFeedRefusal = (typeof PRICE_FEED_REFUSALS)[number];

const SCHEME_CODE = /^[0-9]{3,8}$/;
const price = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,6})?$/, "a price, at most 6 places");

export const PriceItem = z
  .object({
    isin: z.string().refine(isinValid, "an ISIN with its check digit").optional(),
    scheme_code: z.string().regex(SCHEME_CODE).optional(),
    /** The closing price, NAV or valuation, in rupees. */
    price,
  })
  .strict()
  .refine((p) => (p.isin === undefined) !== (p.scheme_code === undefined), {
    message: "exactly one of isin and scheme_code",
  });
export type PriceItem = z.infer<typeof PriceItem>;

export const PriceSnapshotSchema = z
  .object({
    kind: z.enum(PRICE_KINDS),
    /** The date asked. */
    asOf: z.iso.date(),
    /** The file's own date: on or before `asOf`. */
    fileAsOf: z.iso.date(),
    sourceFileSha256: z.string().regex(/^[0-9a-f]{64}$/),
    fetchedAt: z.iso.datetime({ offset: true }),
    prices: z.array(PriceItem).min(1).max(PRICE_SNAPSHOT_MAX),
    adapter: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  })
  .strict()
  .superRefine((s, ctx) => {
    if (s.fileAsOf > s.asOf)
      ctx.addIssue({ code: "custom", path: ["fileAsOf"], message: "a file after the date asked" });
    const byScheme = s.kind === "MF_NAV";
    const seen = new Set<string>();
    for (const [i, p] of s.prices.entries()) {
      const id = byScheme ? p.scheme_code : p.isin;
      if (id === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["prices", i],
          message: byScheme ? "a NAV by scheme code" : "a price by ISIN",
        });
        continue;
      }
      if (seen.has(id)) ctx.addIssue({ code: "custom", path: ["prices", i], message: "twice" });
      seen.add(id);
    }
  });
export type PriceSnapshot = z.infer<typeof PriceSnapshotSchema>;

export const PriceSnapshotQuery = z
  .object({ kind: z.enum(PRICE_KINDS), asOf: z.iso.date() })
  .strict();

export interface PriceFeedPort extends Port {
  /** The newest file of `kind` on or before `asOf`. */
  snapshot(kind: PriceKind, asOf: string, call?: PortCall): Promise<PriceSnapshot>;
}

/**
 * The age of a snapshot's file in business days on `asOf`: the weekdays after `fileAsOf` up to and
 * including `asOf` that are not in `holidays` (ISO dates). A file of the same day is 0; Friday's file
 * read on Monday is 1.
 */
export function priceSnapshotAge(
  snapshot: Pick<PriceSnapshot, "fileAsOf">,
  asOf: string,
  holidays: Iterable<string> = [],
): number {
  const from = z.iso.date().parse(snapshot.fileAsOf);
  const to = z.iso.date().parse(asOf);
  if (from > to) throw new RangeError("the file is dated after the date asked");
  const off = new Set(holidays);
  const day = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`).getTime();
  let age = 0;
  for (;;) {
    day.setUTCDate(day.getUTCDate() + 1);
    if (day.getTime() > end) break;
    const wd = day.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    if (off.has(day.toISOString().slice(0, 10))) continue;
    age += 1;
  }
  return age;
}

/**
 * PR-FBX-978 (2), R1-D-474: the file of `kind` dated exactly `fileDate`, never an older one. A price
 * is never carried forward: when the newest file on or before the date is of another day (or there is
 * none) the answer is the refusal `not_found` (`IPB-PORT-001`), so the caller treats that date as
 * having no file.
 */
export async function exactPriceSnapshot(
  port: PriceFeedPort,
  kind: PriceKind,
  fileDate: string,
  call?: PortCall,
): Promise<PriceSnapshot> {
  const snap = await port.snapshot(kind, fileDate, call);
  if (snap.fileAsOf !== fileDate)
    throw priceFeedRefusal(
      "IPB-PORT-001",
      snap.adapter,
      "not_found",
      `no ${kind} file of ${fileDate}: the newest on or before it is of ${snap.fileAsOf}, and a price is never carried forward`,
    );
  return snap;
}

// ---- shared by every adapter and the fake ------------------------------------------------------

export function priceFeedRefusal(
  code: IpbErrorCode,
  adapter: string,
  reason: PriceFeedRefusal,
  detail: string,
): PortError {
  return new PortError(code, PORT, { adapter, detail, meta: { reason, definite: true } });
}

export function assertPriceFeedClass(adapter: string, call?: PortCall): void {
  let cls;
  try {
    cls = effectiveDataClass(PORT, call);
  } catch {
    throw priceFeedRefusal(
      "IPB-PORT-003",
      adapter,
      "data_class",
      "a caller may not lower the class",
    );
  }
  if (atLeast(cls, "REGULATED"))
    throw priceFeedRefusal(
      "IPB-PORT-003",
      adapter,
      "data_class",
      `a price file is market data, never ${cls} data`,
    );
}

/** The checks every adapter makes before reading: the class, then the query's shape. */
export function preparePriceQuery(
  adapter: string,
  kind: unknown,
  asOf: unknown,
  call?: PortCall,
): { kind: PriceKind; asOf: string } {
  assertPriceFeedClass(adapter, call);
  return PriceSnapshotQuery.parse({ kind, asOf });
}
