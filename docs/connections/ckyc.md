# CKYC: what is built, and what to ask Digio

`DigioCkyc` of `@infrabyx/connectors/kyc` searches and downloads at the Central KYC Records Registry under its **version 2.0**. It is written from "CKYC 2.0 Migration Guide & API Documentation", which Digio publishes, as read on 30 December 2026. It is off and has never been tried (R1-D-776).

**The lender is the registry's user.** Digio gives a program that runs on the lender's own server and holds the lender's certificates. The platform calls that program and has no account at the registry.

## Before it can be tried

1. The lender is registered at the registry for version 2.0, with its certificates.
2. The lender has Digio's CKYC service on a server of its own in India, behind HTTPS, with a client id and a secret from the service's own page.
3. A test entity at the registry, with test persons: one with a mobile number, one without, one with two records.

## What Digio's document does not say

Nothing of this is guessed in the code. Please ask Digio:

1. What does a search answer when the registry knows nobody? Until this is known, a refusal is an error and never "not found".
2. What does a download answer for a wrong code, an old code, and a proof that the registry does not take? How many tries are there?
3. How long does a `request_id` live, and does a wrong code end it?
4. How is the factor `RELATION` written? The document says two different things, so it is not offered.
5. Is `validate: "Y"` needed? It is in every example and not in the list of fields. We send it.
6. Has `updated_date` a time in it, and in which time zone?
7. Is there a call that costs nothing and shows that the service and the registry can be reached, for the test button?
8. What does the service keep on the lender's server, where, and for how long: the codes, the forms, the photos, the records?
9. Does Digio itself see any of it, for example in logs or for its invoice?
10. The registry keeps a consent for good. How can a customer take it back, and what does a download answer then?
11. How are companies and other legal persons searched and downloaded? Only individuals are built.

## Not built on purpose

- **The reading of the pictures** (`include_ocr`): its answer holds the whole Aadhaar number. No Aadhaar number is stored.
- **A search with the last four digits of an Aadhaar number, with name and birth date, or with a photo.**
- **A second vendor.** No other vendor publishes its interface for version 2.0. The registry's own document is on a site that does not answer an automatic reader. If the lender has it from the registry, please say so; a direct connection would make the lender free of any vendor.
