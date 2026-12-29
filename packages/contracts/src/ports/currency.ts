// Currencies of a payment, an escrow account and a reference rate (Equator PR-EQ-1001 to 1003;
// R1-D-747). An amount is always an integer in the currency's smallest unit. An adapter says which
// currencies it takes; one that says nothing takes INR only.
import { PortError } from "../errors.js";
import type { AdapterDescriptor } from "./common.js";

/** ISO 4217: how many decimals the currency has. A further currency is a minor of `contracts`. */
export const CURRENCY_DECIMALS = {
  INR: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
  SGD: 2,
  AED: 2,
  JPY: 0,
} as const satisfies Record<string, number>;
export type CurrencyCode = keyof typeof CURRENCY_DECIMALS;
export const CURRENCY_CODES = Object.keys(CURRENCY_DECIMALS) as [CurrencyCode, ...CurrencyCode[]];

/** `meta.reason` of the refusal of a currency that the adapter does not take. */
export const CURRENCY_NOT_TAKEN = "currency_not_taken";

/** The currencies an adapter takes. */
export const currenciesOf = (d: Pick<AdapterDescriptor, "currencies">): readonly CurrencyCode[] =>
  d.currencies ?? ["INR"];

/** Refuses, definitely and before any call to the partner, a currency the adapter does not take. */
export function assertCurrencyTaken(
  d: Pick<AdapterDescriptor, "port" | "adapter" | "currencies">,
  currency: CurrencyCode,
): void {
  if (!currenciesOf(d).includes(currency))
    throw new PortError("IPB-PORT-001", d.port, {
      adapter: d.adapter,
      detail: `${d.adapter} does not take ${currency}`,
      meta: { reason: CURRENCY_NOT_TAKEN, definite: true },
    });
}
