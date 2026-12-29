---
"@infrabyx/connectors": patch
---

`@infrabyx/connectors/docgen` no longer needs `lodash` (PR-OH-47, R1-D-713). A part of `docxtemplater` 3.71.1 asked for it without listing it, so a service whose image holds only listed packages stopped at its start with "Cannot find module 'lodash'". The adapter now reads the tags of a letter itself; nothing changes in what it accepts or renders. If you added `lodash` for this, you can take it out.
