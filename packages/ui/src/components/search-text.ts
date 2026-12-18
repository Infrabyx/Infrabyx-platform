// The search fields' refusal texts for `SearchGuard` (PR-FBX-997): a plain module, so the server
// wrappers fill them in from the page's catalogue and hand the client only strings.
import type { Messages } from "../i18n/messages.js";
import { MIN_QUERY_LENGTH } from "../search/index.js";
import type { SearchGuardText } from "./search-guard.js";

export function searchGuardText(t: Messages): SearchGuardText {
  return {
    refused: t.t("ui.search.refused"),
    tooShort: t.t("ui.search.too_short", { min: MIN_QUERY_LENGTH }),
    tooLong: t.t("ui.search.too_long"),
  };
}
