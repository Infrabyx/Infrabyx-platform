// SECURITY_REFERENCE port (Finbyx PR-FBX-930 and PR-FBX-931; ADR-0023; R1-D-751): what an exchange or a
// depository publishes about a security: its code or symbol on each exchange, and corporate actions.
// Interface, fake and contract cases only; no source is chosen. The rules every adapter keeps:
//   * it only reads, and gives what the source published, with the SHA-256 of the source's own bytes;
//   * `listings` answers the newest file on or before the day asked for, with that file's own day;
//   * `corporateActions` answers by record date, both days included. The last word of the source counts:
//     an action that was cancelled is given as `CANCELLED`, never left out;
//   * an ISIN carries its check digit. No call carries a client, an account or a holding.
// What a pledged balance becomes is the depository's word. `afterCorporateAction` works out what to
// expect, so that a statement can be explained; it never books anything.
import { z } from "zod";
import { isinValid } from "../events/collateral-events.js";
import type { Port, PortCall } from "./common.js";
import { classed } from "./payload-class.js";

const internal = <T extends z.ZodType>(s: T): T => classed(s, "INTERNAL");
const Isin = z.string().refine(isinValid, "an ISIN with its check digit");
const UNITS = /^(?:0|[1-9][0-9]{0,14})(?:\.[0-9]{1,4})?$/;
const Units = z.string().regex(UNITS, "units, at most 4 places");
const above0 = (v: string) => /[1-9]/.test(v);

export const LISTING_EXCHANGES = ["BSE", "NSE"] as const;
export type ListingExchange = (typeof LISTING_EXCHANGES)[number];
/** The most rows of one file. */
export const LISTINGS_MAX = 50_000;

export const ListingsQuery = z
  .object({ exchange: internal(z.enum(LISTING_EXCHANGES)), asOf: internal(z.iso.date()) })
  .strict();
export type ListingsQuery = z.infer<typeof ListingsQuery>;

export const Listing = z
  .object({
    isin: Isin,
    /** The scrip code of BSE, or the symbol of NSE, as the exchange writes it. */
    code: z.string().regex(/^[A-Z0-9][A-Z0-9&-]{0,19}$/),
    /** The group or series, `EQ`; an ISIN may trade in more than one. */
    series: z
      .string()
      .regex(/^[A-Z0-9]{1,4}$/)
      .optional(),
    active: z.boolean(),
  })
  .strict();
export type Listing = z.infer<typeof Listing>;

const from = {
  sourceFileSha256: internal(z.string().regex(/^[0-9a-f]{64}$/)),
  fetchedAt: internal(z.iso.datetime({ offset: true })),
  adapter: internal(z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/)),
};

export const ListingsFile = z
  .object({
    exchange: internal(z.enum(LISTING_EXCHANGES)),
    asOf: internal(z.iso.date()),
    /** The file's own day: on or before `asOf`. */
    fileAsOf: internal(z.iso.date()),
    ...from,
    listings: internal(z.array(Listing).min(1).max(LISTINGS_MAX)),
  })
  .strict()
  .superRefine((f, ctx) => {
    if (f.fileAsOf > f.asOf)
      ctx.addIssue({ code: "custom", path: ["fileAsOf"], message: "a file after the day asked" });
    const seen = new Set<string>();
    for (const [i, l] of f.listings.entries()) {
      const k = `${l.code} ${l.series ?? ""}`;
      if (seen.has(k)) ctx.addIssue({ code: "custom", path: ["listings", i], message: "twice" });
      seen.add(k);
      if (f.exchange === "BSE" && !/^[0-9]{6}$/.test(l.code))
        ctx.addIssue({ code: "custom", path: ["listings", i], message: "six digits at BSE" });
    }
  });
export type ListingsFile = z.infer<typeof ListingsFile>;

/**
 * The one code under which an ISIN trades now. Null when there is none, and also when there are two:
 * then a person decides.
 */
export function codeOfIsin(file: Pick<ListingsFile, "listings">, isin: string): string | null {
  const codes = new Set(
    file.listings.filter((l) => l.isin === isin && l.active).map((l) => l.code),
  );
  return codes.size === 1 ? [...codes][0]! : null;
}

export const CORPORATE_ACTION_KINDS = [
  "BONUS",
  "SPLIT",
  "CONSOLIDATION",
  "RIGHTS",
  "MERGER",
  "DEMERGER",
] as const;
export type CorporateActionKind = (typeof CORPORATE_ACTION_KINDS)[number];

export const CorporateActionsQuery = z
  .object({
    isins: internal(z.array(Isin).min(1).max(500)),
    from: internal(z.iso.date()),
    to: internal(z.iso.date()),
  })
  .strict()
  .refine((q) => q.from <= q.to, "from is not after to")
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= 366 * 86_400_000, "at most a year");
export type CorporateActionsQuery = z.infer<typeof CorporateActionsQuery>;

export const CorporateAction = z
  .object({
    /** The source's own number, or one that the adapter makes from the published row. */
    id: internal(z.string().regex(/^[A-Za-z0-9_.:-]{1,100}$/)),
    isin: internal(Isin),
    kind: internal(z.enum(CORPORATE_ACTION_KINDS)),
    state: internal(z.enum(["ANNOUNCED", "CREDITED", "CANCELLED"])),
    recordDate: internal(z.iso.date()),
    exDate: internal(z.iso.date()).optional(),
    /**
     * What `held` units become. A bonus of 1 for 2: held 2, the same ISIN 3. A split into 5: held 1, the
     * new or the same ISIN 5. A merger: held 10, the other company's ISIN 3. Rights: held 5, the same
     * ISIN 5 and the ISIN of the entitlement 1.
     */
    held: internal(z.number().int().min(1).max(1_000_000_000)),
    becomes: internal(
      z
        .array(
          z
            .object({
              isin: Isin,
              units: Units.refine(above0, "above zero"),
              /** Whether the depository puts it under the pledge. Null: the source does not say. */
              underPledge: z.boolean().nullable(),
            })
            .strict(),
        )
        .min(1)
        .max(10)
        .refine((b) => new Set(b.map((x) => x.isin)).size === b.length, "each ISIN once"),
    ),
    creditedOn: internal(z.iso.date()).optional(),
    ...from,
  })
  .strict()
  .refine((a) => (a.state === "CREDITED") === (a.creditedOn !== undefined), {
    message: "a credited action has its day, and no other has one",
  });
export type CorporateAction = z.infer<typeof CorporateAction>;

export interface ExpectedUnits {
  isin: string;
  /** Rounded down to four places. */
  units: string;
  /** False where something was cut off: what happens to a fraction is written in the announcement. */
  exact: boolean;
  underPledge: boolean | null;
}

const SCALE = 10_000n;
const scaled = (v: string): bigint => {
  const [whole, places = ""] = v.split(".");
  return BigInt(whole!) * SCALE + BigInt(places.padEnd(4, "0"));
};
const plain = (v: bigint): string => {
  const places = (v % SCALE).toString().padStart(4, "0").replace(/0+$/, "");
  return `${v / SCALE}${places ? `.${places}` : ""}`;
};

/** What `units` of the action's ISIN are expected to become. A cancelled action changes nothing. */
export function afterCorporateAction(
  units: string,
  action: Pick<CorporateAction, "isin" | "state" | "held" | "becomes">,
): ExpectedUnits[] {
  if (!UNITS.test(units)) throw new RangeError("units, at most 4 places");
  if (action.state === "CANCELLED")
    return [{ isin: action.isin, units: plain(scaled(units)), exact: true, underPledge: null }];
  return action.becomes.map((b) => {
    const product = scaled(units) * scaled(b.units);
    const by = BigInt(action.held) * SCALE;
    return {
      isin: b.isin,
      units: plain(product / by),
      exact: product % by === 0n,
      underPledge: b.underPledge,
    };
  });
}

export interface SecurityReferencePort extends Port {
  /** The exchange's list, the newest file on or before `asOf`. `IPB-PORT-005` when there is none. */
  listings(query: ListingsQuery, call?: PortCall): Promise<ListingsFile>;
  /** By record date, the oldest first. Empty when nothing was announced. */
  corporateActions(query: CorporateActionsQuery, call?: PortCall): Promise<CorporateAction[]>;
}
