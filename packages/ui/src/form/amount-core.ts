// The amount field's checks, outside the client input so a server module can call them
// (PR-FBX-991): a value a server module imports from a "use client" module is a client reference,
// not the value. The client input (`amount-input.tsx`) and the server alike use these.
import { amountInWordsInr, parseAmountInr, type SupportedLocale } from "../i18n/format.js";

export interface AmountInputMessages {
  invalid: string;
  precision: string;
  tooLarge: string;
  belowMin?: string;
  aboveMax?: string;
}

/** The words for a typed amount, or "" when it is empty or refused. */
export function wordsFor(text: string, locale: SupportedLocale): string {
  const r = parseAmountInr(text);
  return r.ok ? amountInWordsInr(r.minor, locale) : "";
}

/** "" when the typed amount is acceptable (or empty), otherwise the message for the field. */
export function checkAmount(
  text: string,
  o: { min?: number; max?: number; messages: AmountInputMessages },
): string {
  const r = parseAmountInr(text);
  if (!r.ok)
    return r.reason === "empty"
      ? ""
      : r.reason === "precision"
        ? o.messages.precision
        : r.reason === "too_large"
          ? o.messages.tooLarge
          : o.messages.invalid;
  if (o.min !== undefined && r.minor < o.min) return o.messages.belowMin ?? o.messages.invalid;
  if (o.max !== undefined && r.minor > o.max) return o.messages.aboveMax ?? o.messages.invalid;
  return "";
}
