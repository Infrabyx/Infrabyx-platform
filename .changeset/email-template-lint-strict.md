---
"@infrabyx/notify": minor
"@infrabyx/brand": patch
"@infrabyx/contracts": minor
"@infrabyx/testing": minor
"@infrabyx/hlp": minor
"@infrabyx/cms": patch
---

Security (R1-D-592; guide §7lm): the checks of text that people outside the product write read it as a browser does.

- `notify`: a tenant's own HTML email. A template that uses unusual spaces or character references to hide something is refused when it is proposed, and an active one stops its delivery. The person who proposed it and the organisation's administrators are told, in the Work Inbox or, without one, in the app (migration `notify` 0011).
- `brand`: the SVG logo cleaner drops styles that load a file through an escape, a split word or `image-set`.
- `testing`: `markupCorpusCases("html" | "svg")`, for every field of yours that takes such text. `cms` runs it and needed no change.
- `contracts`: `ResolvedTemplate.source`, optional. `hlp`: the entry `hlp.notify.template_refused`.
