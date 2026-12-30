// FX port (Equator PR-EQ-1003; ADR-0022; R1-D-747): the daily reference rate of one currency against
// INR. Interface, fake and contract cases only; no source is chosen. The rules every adapter keeps:
//   * it only reads, and a rate is what the source published: no adapter works one out by itself;
//   * the answer is the last rate published on or before the day asked for, with ITS OWN day (`on`):
//     nothing is published on a holiday. A rate older than `FX_MAX_AGE_DAYS` is not given
//     (`IPB-PORT-005`), nor is one for a currency that the source does not publish;
//   * it names its source, the time of publication and the SHA-256 of what the source published;
//   * the rate is a decimal text, never a float. The caller decides how it rounds.
import { z } from "zod";
import { PortError } from "../errors.js";
import type { Port, PortCall } from "./common.js";
import { CURRENCY_CODES } from "./currency.js";
import { classed } from "./payload-class.js";

const internal = <T extends z.ZodType>(s: T): T => classed(s, "INTERNAL");

/** The oldest rate that still answers, in calendar days before the day asked for. */
export const FX_MAX_AGE_DAYS = 10;

const ForeignCurrency = z.enum(CURRENCY_CODES).exclude(["INR"]);
export type ForeignCurrency = z.infer<typeof ForeignCurrency>;

export const FxQuery = z
  .object({
    currency: internal(ForeignCurrency),
    /** The day in India the rate is for. */
    day: internal(z.iso.date()),
  })
  .strict();
export type FxQuery = z.infer<typeof FxQuery>;

export const FxRate = z
  .object({
    currency: internal(ForeignCurrency),
    /** `inr` is the price of this many units: 1, or 100 for a currency such as JPY. */
    per: internal(z.union([z.literal(1), z.literal(100)])),
    /** Rupees, as a decimal text above zero. */
    inr: internal(
      z
        .string()
        .regex(/^(0|[1-9]\d{0,8})(\.\d{1,8})?$/)
        .refine((v) => /[1-9]/.test(v), "above zero"),
    ),
    /** The day the source published it for. */
    on: internal(z.iso.date()),
    publishedAt: internal(z.iso.datetime({ offset: true })),
    /** Who published it, e.g. `fbil`. */
    source: internal(z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/)),
    /** Of the bytes the source published, as they were read. */
    sha256: internal(z.string().regex(/^[0-9a-f]{64}$/)),
    fetchedAt: internal(z.iso.datetime({ offset: true })),
    adapter: internal(z.string().min(1).max(60)),
  })
  .strict();
export type FxRate = z.infer<typeof FxRate>;

/** Whether a rate published for `on` may answer for `day`. */
export function fxRateAnswers(on: string, day: string): boolean {
  const age = (Date.parse(day) - Date.parse(on)) / 86_400_000;
  return age >= 0 && age <= FX_MAX_AGE_DAYS;
}

export interface FxPort extends Port {
  referenceRate(query: FxQuery, call?: PortCall): Promise<FxRate>;
}

/**
 * Rupees for ONE unit of the currency, as a whole number of hundred-millionths (PR-EQ-1006;
 * R1-D-794): `90.1234` for one USD is `9012340000n`. A rate for 100 units with more decimals than
 * fit has no exact answer and is a `RangeError`; nothing is rounded here.
 */
export function fxUnitRate(rate: Pick<FxRate, "inr" | "per">): bigint {
  const [whole = "", part = ""] = rate.inr.split(".");
  const n = BigInt(whole + part.padEnd(8, "0"));
  const per = BigInt(rate.per);
  if (n % per !== 0n) throw new RangeError("the rate for one unit needs more than eight decimals");
  return n / per;
}

/**
 * The last rate of each currency for a day (PR-EQ-1006; R1-D-794). `missing` names the currencies
 * that the source has no usable rate for; every other failure is thrown, so an outage is never read
 * as "no rate".
 */
export async function latestFxRates(
  port: Pick<FxPort, "referenceRate">,
  currencies: readonly ForeignCurrency[],
  day: string,
  call?: PortCall,
): Promise<{ rates: FxRate[]; missing: ForeignCurrency[] }> {
  const rates: FxRate[] = [];
  const missing: ForeignCurrency[] = [];
  for (const currency of new Set(currencies)) {
    try {
      rates.push(await port.referenceRate({ currency, day }, call));
    } catch (e) {
      if (!(e instanceof PortError) || e.code !== "IPB-PORT-005") throw e;
      missing.push(currency);
    }
  }
  return { rates, missing };
}
