---
"@infrabyx/brand": minor
---

The tenant brand layer takes a typeface from the product's own list (`typefaces`), a portal name checked against names of courts, regulators and government (`portal_name`, `bannedPortalNames`), and a PNG logo that is always written again (`uploadPng`, `logo_png`). A draft can be kept and proposed later (`saveDraft`, `proposeDraft`, migration `brand` 0004), and the maker can `withdraw` a proposal. A product that sends no e-mail can publish its default pack without an e-mail identity (`sendsNoEmail`). PR-EQ-033, PR-EQ-034, PR-EQ-047; R1-D-588; guide §7li.
