// The search fields' refusal texts for `SearchGuard` (PR-FBX-997): a plain module, so the server
// wrappers fill them in from the page's catalogue and hand the client only strings.
import type { Messages } from "../i18n/messages.js";
import { minQueryLength, type QueryLimits } from "../search/index.js";
import type { SearchGuardText } from "./search-guard.js";

/** The texts of `SearchGuard` in the page's language; `minLength` as you give it to the guard. */
export function searchGuardText(t: Messages, o: QueryLimits = {}): SearchGuardText {
  const min = minQueryLength(o);
  return {
    refused: t.t("ui.search.refused"),
    refusedGstin: t.t("ui.search.refused_gstin"),
    tooShort: t.t(min === 1 ? "ui.search.empty" : "ui.search.too_short", { min }),
    tooLong: t.t("ui.search.too_long"),
  };
}
