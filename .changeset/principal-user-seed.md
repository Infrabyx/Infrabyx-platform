---
"@infrabyx/seed": minor
---

`infrabyx-seed credentials` gives each persona's IdP user its `tenancy.user` id (the `uid` claim) and, with a database URL, links `tenancy.user.idp_subject` to the IdP user it created (`linkSeedSubjects`, ledgered `seed.user.link`); `generateCredentials` takes `onProvisioned` (PR-EQ-010; R1-D-378; guide §7gr).
