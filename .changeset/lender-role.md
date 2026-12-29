---
"@infrabyx/connectors": minor
---

A lender's S3 bucket can be reached with a role of the lender in place of an access key (PR-UDF-166 (2), question #385 (a); R1-D-699): `S3StorageTargetOptions.role: { arn, externalId, sessionName }`, with `newStorageTargetExternalId()` for the external id. `credentials` is optional now, and a target has exactly one of the two. `testWrite` refuses a role that opens without the external id. New dependency: `@aws-sdk/client-sts` 3.1152.0. The adapter stays off and unproven until a lender's account is used.
