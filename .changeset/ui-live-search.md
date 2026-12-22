---
"@infrabyx/ui": minor
"@infrabyx/contracts": patch
---

Searching as the person types (FinbyxCl PR-FBX-1000 and PR-FBX-1002, R1-D-537). Additive and opt-in.

- `FilterBar`: a list page's search field, then each filter as a row of chips ("All" and each value, the chosen one marked `aria-current`), with no drop-down and no "Show" button. The URL is the state, and it works without script. `FilterBarNavigate` makes it search after each pause through the product's own router.
- `TypeAheadList`: a finder over rows the page already holds. Whole-block rows, the count announced politely, a plain GET without script.
- `listQuery` (`@infrabyx/ui/search`) reads the search parameter on the server; `filterHref` builds a chip's link.
- A protected identifier (Aadhaar, VID, PAN, card number) typed in either is cleared and never sent; text that may be part of one waits for Enter.
- `searchRefusal` (`contracts`) also reads digits of the Indian scripts, so an identifier typed with them is refused in every search and saved view.
- The client graph baseline rises from 20469 to 21705 B gzipped for the new field and its strings.
