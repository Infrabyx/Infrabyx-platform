---
"@infrabyx/contracts": minor
"@infrabyx/notify": minor
---

**Every product changes on the same day:** `principal_hash` of `MarketingConsentUpdated` is now the hash with the group consent key, `addressHash` of `@infrabyx/crypto`, in place of a plain SHA-256 (PR-018, question #381; R1-D-702; guide §7pw). A receiver that still compares with the plain hash finds nobody and loses the withdrawal. `EcoMarketingConsentUpdated` asks for 64 lower-case hex characters. `contact_hash` of `LeadCaptured` is the same keyed hash (question #393; R1-D-720), and `EcoLeadCaptured` refuses the old form with `sha256:` before it. What NOTIFY gives to `onConsentChanged` now passes that schema: `consent_id` is a `cns_` id, and `brand_pack_id` is null where there is none. `SubscriptionPaymentFailed` may carry `dunning_stage`, an open code; `NONE` (`DUNNING_OVER`) says that no reminder is open (PR-078). Two keys are longer, as the owner answered #388 (R1-D-704): `status` in the key of `ControlEvidenceCollected`, and `dunning_stage`, where it is given, in the key of `SubscriptionPaymentFailed`.
