// The search fields of PR-FBX-997 on one page: the top bar's search and the command palette, both
// plain forms that POST the query. Synthetic: no product's names or screens.
import { messages } from "../i18n/messages.js";
import { SearchGuard } from "../components/search-guard.js";
import { searchGuardText } from "../components/search-text.js";
import { CommandPalette } from "../components/search.js";
import { TopSearch } from "../components/topbar.js";

export function SearchGuardPage() {
  return (
    <main>
      <TopSearch action="/search/run" shortcut="/" csrfToken="csrf-1" />
      <CommandPalette action="/search/palette" csrfToken="csrf-2" />
      {/* A product's own form, with short names in its records (PR-LD-32). */}
      <form id="own-form" method="post" action="/search/own">
        <label htmlFor="own-q">Own search</label>
        <input id="own-q" name="q" aria-describedby="own-error" />
        <p id="own-error" role="alert" />
        <SearchGuard
          formId="own-form"
          inputId="own-q"
          errorId="own-error"
          text={searchGuardText(messages("en-IN"), { minLength: 1 })}
          minLength={1}
        />
      </form>
    </main>
  );
}
