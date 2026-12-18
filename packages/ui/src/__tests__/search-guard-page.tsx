// The search fields of PR-FBX-997 on one page: the top bar's search and the command palette, both
// plain forms that POST the query. Synthetic: no product's names or screens.
import { CommandPalette } from "../components/search.js";
import { TopSearch } from "../components/topbar.js";

export function SearchGuardPage() {
  return (
    <main>
      <TopSearch action="/search/run" shortcut="/" csrfToken="csrf-1" />
      <CommandPalette action="/search/palette" csrfToken="csrf-2" />
    </main>
  );
}
