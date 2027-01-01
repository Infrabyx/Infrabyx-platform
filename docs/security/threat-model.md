# Threat model — infrabyx-platform

**Status:** living document (PL2-D-43). Updated by every PR that adds a port, adapter, package or data flow; the PR checklist points here. **Last updated:** 2026-12-14

**Method:** STRIDE (Spoofing, Tampering, Repudiation, Information disclosure, Denial of service, Elevation of privilege) per package and per IPB-01 port, against the IPB-02 controls. Each control links to where it is specified (plan section, decision ID) and how it is proven (test tag). "Built" means merged on `main`; "planned" means specified in a phase plan and not yet built.

## 1. Scope, assets and trust boundaries

**In scope:** the `@infrabyx/*` packages, the reference routing files, CI workflows and the test infrastructure in this repository. **Out of scope here:** product code (each product keeps its own model), the cloud accounts themselves (PL6 Terraform and runbooks), and vendor internals (Vendor Assurance Room, IPB-D-09).

**Data classes** (IPB-02 §02.4.3.1): `PUBLIC` < `INTERNAL` < `CONFIDENTIAL` < `REGULATED` < `SECRET`. A class follows the content, not its protection (PL2 plan §6.9). A caller may only raise the class of a port call, never lower it below the port default (PL2-D-03).

| Asset                                                         | Class                   | Where it lives                                              |
| ------------------------------------------------------------- | ----------------------- | ----------------------------------------------------------- |
| Tenant business records                                       | CONFIDENTIAL–REGULATED  | Product schemas (RLS), field-encrypted where REGULATED      |
| REGULATED fields (PAN, Aadhaar, bank account, card last four) | REGULATED               | Field envelope (PL1 C-04), masked everywhere else           |
| Audit ledger                                                  | INTERNAL (digests only) | `audit.ledger`, hash-chained, append-only; signed anchors   |
| Secrets, keys, tokens                                         | SECRET                  | SECRETS / KMS ports only; never env in production           |
| Idempotency results                                           | as the call             | `connectors.idempotency_record`, sealed ≥ CONFIDENTIAL      |
| Telemetry                                                     | INTERNAL (scrubbed)     | OTLP → Collector → Grafana stack, `IN`                      |
| Flag state                                                    | INTERNAL                | Unleash or `config.flag_value`; snapshot in `config`        |
| Seed credentials                                              | SECRET                  | Generated per run, `SEED_CREDENTIALS.md` never committed    |
| Published packages                                            | PUBLIC (to the org)     | GitHub Packages; provenance through `release.yml` on `main` |

**Trust boundaries:**

1. **Caller → kernel.** Every mutation runs in `PgKernel.mutate` with a verified tenant context; RLS is the last line (IPB-02-12).
2. **Kernel → port (router).** The router enforces data class, residency, recipient delivery and idempotency before any I/O (PL2 plan §3.1, §3.5, §3.12).
3. **Adapter → vendor (egress).** HTTPS only, host allow-list, no redirects (IPB-02-43, plan §3.7).
4. **Vendor → platform (webhooks).** Signature verified, de-duplicated, ledgered (IPB-10-27, plan §3.8).
5. **CI and supply chain → `main` → registry.** SHA-pinned actions, 7-day dependency age, publish only from `main` (IPB-02-33, PL2-D-32).

## 2. Cross-cutting controls

| ID   | Control                                                                                                                                                                                                              | Specified in                  | Proven by                                                                  | State   |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------- | ------- |
| X-01 | Tenant isolation: RLS enabled and forced on every tenant table; no BYPASSRLS role                                                                                                                                    | IPB-02-12; PL1 plan           | `rls-lint` in CI; @NN-01                                                   | Built   |
| X-02 | Every mutation writes the hash-chained ledger in the same transaction                                                                                                                                                | IPB-MOD-003; PL1-C-01         | @NN-45; `audit.int.test.ts`                                                | Built   |
| X-03 | Ledger append-only for every role, the owner included; corrections are new entries                                                                                                                                   | IPB-02-51/52                  | @NN-02                                                                     | Built   |
| X-04 | Single cryptography call-site (`@infrabyx/crypto`); `node:crypto` elsewhere fails lint                                                                                                                               | IPB-12-05; PL1-C-01           | ESLint `ipb/no-direct-crypto`                                              | Built   |
| X-05 | Data class raise-only; residency and max-class checks before I/O                                                                                                                                                     | IPB-01-16; PL2-D-03           | @IPB-01-AT-06, @IPB-01-AT-07                                               | Built   |
| X-06 | GLOBAL messaging recipients need `allow_global` and a DPA reference; bodies stay ≤ INTERNAL                                                                                                                          | IPB-DEV-05; plan §3.12        | `routing.test.ts`, router tests                                            | Built   |
| X-07 | Egress: HTTPS, allow-list, redirects refused, size cap                                                                                                                                                               | IPB-02-43; plan §3.7          | `core.test.ts` egress cases                                                | Built   |
| X-08 | Idempotency: pending record first, vendor lookup, money never re-sent blind                                                                                                                                          | IPB-02-AT-05; PL2-D-35        | @IPB-02-AT-05; `idempotency.int.test.ts`                                   | Built   |
| X-09 | Telemetry scrubber (mask rules by key spelling, free-text patterns incl. OTPs and 9–18 digit account numbers (R1-D-05), credential keys, payload keys) and C-21 hashed IDs                                           | IPB-02-23; PL2-D-36, PL2-D-38 | `otel.test.ts` (IPB-02 field corpus), OBSERVABILITY hermetic leg           | Built   |
| X-10 | Kill switches fail on when provider and snapshot are both unavailable                                                                                                                                                | IPB-02-83; PL2-D-39           | @IPB-02-AT-20 (PL1 and Unleash legs)                                       | Built   |
| X-11 | Secrets named, never valued; routing files hold SECRETS paths only; env guard refuses literals                                                                                                                       | IPB-01-19; IPB-02-28          | `checkRouting`; env guard tests; gitleaks                                  | Built   |
| X-12 | Supply chain: SHA-pinned actions, 7-day dependency age, `trustPolicy: no-downgrade`, provenance pins                                                                                                                 | IPB-02-33; PL2-D-32           | `ipb:check` supply-chain guard; frozen-lockfile install                    | Built   |
| X-13 | Vendor SDKs confined to `packages/connectors`                                                                                                                                                                        | IPB-01-14                     | `ipb:check` vendor rule                                                    | Built   |
| X-16 | JWT verification: per-issuer ES256/PS256 allow-list, refused headers, strict base64url, claims ±60 s, JWKS 24 h with rate-limited refetch                                                                            | C-11; PL2-D-48                | `jwt.test.ts` (RFC 7515/7520 vectors, negative cases, `jose` differential) | Built   |
| X-17 | Vendor webhook and SNS signatures verified on raw bytes in constant time; SNS v2 only, certificate host pinned                                                                                                       | C-13; PL2-D-48                | `webhook-sig.test.ts`                                                      | Built   |
| X-18 | Field-envelope v2: every data-key wrap and unwrap is bound to the C-14 context `{ tenant_id, purpose }` (registered purposes only); a wrong tenant or purpose fails closed, even when tenants share the platform key | C-14, C-15; PL2-D-50          | `envelope-sign.test.ts`, `tenancy.test.ts`, KMS contract legs              | Built   |
| X-14 | Agents (`AGT_*`) can never approve, sign, disburse, delete or grant                                                                                                                                                  | IPB-02-10; IPB-03 locked list | PL1 kernel test; Cerbos policy leg (planned, session 4)                    | Partial |
| X-15 | Publish only from `main`, one version PR, held to the gate                                                                                                                                                           | CLAUDE.md; PL2-D-31           | `release.yml` branch guard                                                 | Built   |

## 3. Packages

### 3.1 `@infrabyx/contracts` (built)

Types, schemas and error codes only; no I/O.

- **T:** a schema too loose lets bad data through every product. Control: Zod strict schemas, payload data-class annotations, and `ipb/port-data-class` lint (an unannotated field fails).
- **I:** an error leaks internal detail. Control: RFC 9457 errors with code and help key; adapters put vendor detail in `meta`, never in `detail` shown to users (IPB-10).

### 3.2 `@infrabyx/crypto` (built)

- **I:** key material logged or serialised. Control: `SecretKey` is opaque (`toJSON`, `toString` and `inspect` print the ID only); material lives in a `WeakMap`.
- **T/S:** wrong algorithm or weak parameters. Control: the algorithm registry and CBOM (PL1), `assertApproved`, and the approved C-items only (plan §9). A new primitive is a stop-and-ask (CLAUDE.md working mode, item 1).
- **I:** joinable pseudonyms across purposes. Control: per-purpose HKDF sub-keys; telemetry hashes use `ipb/telemetry-id/v1` (PL2-D-36).
- **S:** forged or confused tokens. Control: C-11 verifier (X-16); `jose` only as a test devDependency, refused at runtime by `ipb:check`.
- **S:** forged vendor callbacks. Control: C-13 verifiers (X-17); webhook secrets we generate are 32 random bytes (C-19).
- **I (blind indexes above staging, PR-FBX-25, R1-D-37):** a dictionary attack on a searchable index, or indexes joined across tenants. Control: one root HMAC-SHA-256 key per product and environment, at least 32 random bytes, read through the SECRETS port (`secrets/<env>/kms/blind-index/<product>`) and used only inside `@infrabyx/crypto` (the C-23 pattern); each tenant and scope gets an HKDF-SHA-256 sub-key labelled `<product>/<scope>/v<n>/<tenant>`, so values of two tenants or scopes never match; the public local key is refused when read from SECRETS. Rotation writes a new secret version: writes move to it at once, lookups try both versions and a batched re-index rewrites old rows (`needsReindex`). Residual: the root key is in application memory while the process runs (a KMS-held MAC key would avoid that at one KMS call per index; OWNER-QUESTIONS #94); a value with few possible inputs (a date of birth, a pincode) stays guessable by anyone holding the key, so products index only high-entropy identifiers.

### 3.3 `@infrabyx/config` (built)

- **T:** a setting read before registration, or a production secret in env. Control: settings registry, env guard (exit 78) and the `process.env` lint (IPB-01-19).
- **E:** a flag flipped without governance. Control: `FlagAdmin` (kill switches by PLT_RELEASE_MANAGER/PLT_SECURITY_OFFICER, `fut.*` through R3 maker-checker) with a ledger entry (PL1-D-11).
- **D:** flag provider down. Control: last-known-good snapshot ≤ 24 h, then registry defaults; unknown `kill.*` evaluates on (X-10).

### 3.4 `@infrabyx/tenancy` (built)

- **S:** forged tenant or actor. Control: context only from verified claims; RLS insert policies bind `app.tenant_id` and `app.actor_id`.
- **E:** impersonation or break-glass abuse. Control: time-boxed, reason-required, ledgered; impersonated sessions cannot approve (`IPB-SEC-003`).
- **I:** REGULATED fields in plaintext. Control: field envelope encryption with per-tenant keys (PL1 C-04, C-15) and server-side masking; format v2 binds each data key to its tenant and purpose (X-18).
- **T:** a shipped migration edited. Control: checksums in `meta.migration_checksums`; migration-lint `--record-checksums`; CLAUDE.md "never edit a migration that has shipped".

- **E (named functions, PR-FBX-20, R1-D-39):** a person claiming a statutory function, or approving their own appointment. Control: `FN:` roles come only from `tenancy.function_assignment` (token claims are dropped by `withFunctions`), written only by the executor of an approved R3 request whose approver is not the assignee (also a table check); rows are never edited or deleted, revocation is immediate and ledgered. Residual: a product that skips `withFunctions` leaves function-gated actions undecidable, never wider.
- **E/R (officer functions per legal entity, PR-FBX-31, R1-D-46):** two people acting as the one CCO of an entity, an officer's function counted in another entity, or an officer removed by one person to clear the way for a friendlier one. Control: under a function's policy an assignment names the entity and the product's officer-register row; a unique partial index (`tenancy/0014`) allows one active single-holder row per tenant, function and entity, checked again before the request and at execution; `withFunctions` adds a per-entity function only when the context's `entityId` is that entity, and `authzAttributes` gives AUTHZ the entities per function; with `checkedRevocation` an assignment ends only by the executor of an approved R3 `tenancy.function.revoke` request (a different ORG_OWNER or ORG_ADMIN), recorded with its request id; the entity, register row and holder flag are immutable after the write (trigger). Residual: with checked revocation, removing a compromised officer at once means suspending the person's sign-in (IdP) while the request waits; a person can hold a function for one entity at a time in a tenant (the 0011 index), so one officer serving two entities of a group needs a later contract migration.

- **E/I (external grants from a product's approvals, PR-FBX-22, R1-D-40):** a product opening a wider grant than its approval allowed. Control: `fromApproved` runs only in a tenant transaction of a non-agent, non-external principal, refuses an identical maker and checker and more than 90 days, keeps the product's approval id once per tenant, and ledgers every field; the PII and export levels default to the most restrictive; reads still go only through `ExternalReads` as `app_external`. Residual: the platform trusts the product's own maker-checker for these grants; its approval record is the product's.

### 3.5 `@infrabyx/audit` (built)

- **R:** an action without a trace. Control: ledger-required commit (X-02); trigger-computed chain so no application path writes an unchained row.
- **T:** history rewritten. Control: append-only for every role (X-03); weekly verifier emits `LedgerChainBroken`; signed daily anchors on write-once storage (PL1 C-03).
- **I:** payloads in the ledger. Control: before/after stored only as canonical digests; IP and user agent as keyed pseudonyms (PL1 C-02).

- **R/T (batches and units, PR-FBX-30, R1-D-41):** a failed item's changes surviving, or a step's member list altered. Control: savepoints only through the kernel's `unit` (callers' `SAVEPOINT`/`RELEASE` stay refused); a rolled-back unit's entries do not satisfy the commit check; the batch entry's digest covers every member id and `audit.batch_member` is append-only for every role, checked by `verifyBatch`. Residual: a batch entry names resources, not their before and after states; a product that needs per-resource evidence keeps per-resource entries.

### 3.6 `@infrabyx/seed` (built)

- **E/I:** seeds or seed credentials in production. Control: refusal first in `prod`, `dr`, `pre-prod` (`SEED_REFUSED_ENVS`, PL1-D-06); generated passwords; `SEED_CREDENTIALS.md` ignored and checked by `ipb:check`; forced rotation and MFA on first production login (IPB-D-04).

### 3.7 `@infrabyx/testing` (built)

- **T (supply chain):** a test image swapped. Control: images pinned by digest from Docker Hub, kept equal to `infra/docker/TEST_IMAGES.md` by a unit test; images from session 2 on were at least 7 days old when pinned (PL2-D-37).
- **I:** sandbox credentials printed. Control: the sandbox-leg gate prints missing variable names only, never values.

### 3.8 `@infrabyx/connectors` core (built)

- **S:** a forged vendor webhook. Control: signature verification before any processing, 401 on failure, inbox de-duplication, ledger entry `connectors.webhook.received` (plan §3.8; C-13 for per-vendor rules, session 3 onwards).
- **T:** a replayed or altered idempotent request. Control: request hash (C-20) compared on replay, mismatch is `IPB-PORT-004`; keys stored as SHA-256 hashes.
- **R:** idempotency outcomes untraceable. Control: each state change is ledgered (PL2-D-35).
- **I:** a result of a REGULATED call stored readable. Control: results ≥ CONFIDENTIAL are sealed with tenant field encryption; RLS on `connectors.idempotency_record`.
- **I:** data sent to a vendor that cannot hold it. Control: X-05, X-06, checked before I/O; refusal emits `ResidencyViolationBlocked`.
- **D:** a failing vendor stalls callers. Control: circuit breaker per adapter (PL2-D-33), timeouts and bounded retries in egress, health registry; STORAGE writes fail fast instead of queueing bytes (IPB-DEV-06).
- **E/T:** SSRF through a vendor URL. Control: egress allow-list and no redirects (X-07).
- **Money:** a money call re-sent after an unknown outcome would double-charge or double-refund. Control: unknown outcomes stay pending and go to reconciliation; never re-sent (X-08, P-05).

### 3.9 `@infrabyx/connectors` IDENTITY and AUTHZ (built)

- **S:** a forged, re-signed or other-issuer token. Control: X-16 with ES256 only per issuer; JWKS only from the configured URL through egress; claims mapped to `VerifiedClaims`, unknown principal types refused, roles outside the platform format dropped.
- **S/E:** a user sets their own tenant or type. Control: tenant, type, product scope and external id are admin-only attributes (Keycloak `ADMIN_EDIT`) or admin-set metadata (Zitadel); the kernel context is built only from verified claims (IPB-02-13).
- **E:** a privileged role without MFA. Control: forced enrolment at login (Keycloak required action; Zitadel `forceMfa`), and the API guard refuses a token without an MFA method in `amr` (`IPB-SEC-001`); SMS never counts as MFA.
- **D (a second factor lost between login and token):** Control: each `amr` reference lives for the realm's session lifetime, so a code exchanged seconds after the TOTP step, or a refreshed token, still reports `otp`; a session that never ran the TOTP step carries none (R1-D-16).
- **R/E:** a de-provisioned user keeps working. Control: SCIM deactivation, `revokeSessions`, a role change and back-channel logout write a revocation (hashed subject, RLS, ledgered) before the IdP call; every replica refuses within 15 s (PL2-D-53).
- **D:** IdP outage. Control: JWKS cached 24 h so API calls continue; new logins fail with `IPB-IDN-002`.
- **E:** impersonation without an audited `act`. Control: impersonation tokens are unsupported on both adapters (PL2-D-55, owner); the kernel refuses mutations under `act` (`IPB-SEC-003`). Support access, when first needed, is a platform-issued read-only token on an approved, ticketed request, at most 60 minutes, ledgered and visible to the tenant's `ORG_OWNER`.
- **E:** an AUTHZ allow by mistake. Control: deny by default, PDP failure denies (`IPB-AUTHZ-001`), agents denied before the PDP and in policy (X-14), allow-only cache ≤ 5 s, one decision table proven on both engines.
- **I:** bootstrap secrets. Control: `applyRealm` and `applyInstance` return generated client secrets for the SECRETS port and never log them; they run only in deploy jobs and tests.

### 3.10 `@infrabyx/connectors` STORAGE, QUEUE and WORKFLOW (built)

- **T:** a retained record overwritten or deleted. Control: COMPLIANCE-mode Object Lock; the adapter also refuses a new version, a delete marker or an upload URL while retention applies (`IPB-STOR-003`); break-glass cannot delete a locked version (@IPB-02-AT-13).
- **I:** documents readable across tenants or under the wrong key. Control: keys outside the caller's tenant refused (`IPB-PORT-003`); SSE-KMS with the tenant's own CMK when it has one (C-17), so a tenant purge covers documents.
- **I:** a long-lived or repurposed presigned URL. Control: SigV4, 1–300 s, bound to the method and, for uploads, the content type (IPB-02-15).
- **I:** personal data on the queue or in Temporal's readable fields. Control: queue payloads are flat INTERNAL maps checked before I/O; workflow ids, names and task queues are checked to be identifiers; every Temporal payload and failure is encrypted (C-16) and unencrypted payloads are refused.
- **E:** runtime DDL by the queue. Control: pg-boss's schema is a checked-in migration; its role has DML and EXECUTE only (proven in the contract leg).
- **I:** decrypted workflow failures in worker logs. Control: worker logs go through the OBSERVABILITY scrubber (X-09); failures should carry codes, not personal data.
- **D:** a store outage. Control: writes fail fast (`IPB-STOR-002`) and the caller's outbox retries; reads fail over to the DR replica; queue enqueue failures go to the outbox; Temporal outages pause timers.

- **T (retention shortened, or a recording altered, PR-FBX-27, R1-D-42):** Control: `extendRetention` refuses any date not later than the current one and objects without COMPLIANCE retention; S3 Object Lock itself refuses shortening; `assertImmutable` compares the stored SHA-256 checksum with the hash recorded at write. Residual: a checksum proves the bytes stored match the bytes sent, not what the egress worker captured; the V-CIP manifest (M24) carries the chain from capture.

- **BUREAU and AA_FIU (PR-FBX-28, R1-D-43, ADR-0003), interfaces and fakes only.** **I (personal and financial data leaving or lingering):** requests are REGULATED and `IN`; a pull or a consent request needs the product's consent receipt; raw reports and FI payloads go to the tenant's STORAGE by reference with their SHA-256 and never sit in logs, events or the ledger; results name the subject by the product's reference and carry no PAN and only masked accounts. **S/T (forged callbacks):** both webhooks are parsed only for an id and the state is read back from the vendor. **E (fetching beyond consent):** the AA contract refuses a fetch under a consent that is not ACTIVE, expired, outside its data range or for an FI type outside it or revoked. **R:** every result carries the vendor reference, adapter and format or API version. Residual: no vendor adapter yet, so signature checks on vendor webhooks, the AA's JWS detached signatures and the CICs' transport rules are specified when the owner's sandbox documents arrive; the hard-enquiry footprint is the product's decision (consent and purpose), not the port's.

- **KYC alternative `idfy-kyc` and per-method routing (M25, R1-D-45).** **I (identity data leaving):** only the fields the method needs leave (PAN, name, date of birth; face images by STORAGE reference, checked against their SHA-256 first), over HTTPS to the allow-listed IDfy host from the egress client; results carry no Aadhaar number (a twelve-digit run in a reply is refused) and nothing the vendor returns is stored; the task and group ids carry no personal data. **S (credentials):** the account id and API key come from SECRETS (`secrets/<env>/kyc/idfy/…`). **T (a wrong vendor reached):** `kycMethodRouter` moves to the next adapter only when one is off, unavailable or lacks the method, so a vendor's refusal about the customer is never retried elsewhere. Residual: the request and result shapes are stub-shaped until the owner's IDfy sandbox exists, so the adapter is off and `unproven`; IDfy's webhook signing is not used (no asynchronous methods).

### 3.11 `@infrabyx/connectors` EMAIL, SMS and WHATSAPP (built)

- **S:** forged delivery, bounce or status webhooks. Controls:
  - SES events arrive through SNS: SignatureVersion 2 only, certificate host pinned to ap-south-1/2, one TopicArn, a one-hour timestamp window, and subscription confirmation followed only to an SNS host after verification (C-13).
  - Meta webhooks: `X-Hub-Signature-256` over the raw body; the subscription handshake compares the verify token in constant time.
  - Vendors that do not sign (Brevo, MSG91, Gupshup SMS and WhatsApp) present our C-19 secret, compared in constant time:
    - as a bearer header (Brevo, MSG91);
    - as the `ipb_token` URL parameter when the vendor can only call a URL (Gupshup), which ingress logs must redact;
    - Brevo also needs its published source ranges.
  - Failures answer `IPB-API-018` without logging the body.
- **T:** a replayed webhook processed twice. Control: every event carries a stable vendor event id for the module inbox (@IPB-02-AT-05 scenario 2).
- **I:** CONFIDENTIAL content inline, or documents attached:
  - bodies above INTERNAL are refused before any request;
  - attachments must come from GENERAL or PUBLIC_ASSETS storage, at most 10 files and 10 MiB;
  - anything else goes as a secure link.
- **I:** recipients at a GLOBAL vendor. Control: X-06; Brevo, Gupshup WhatsApp and Meta refuse to start without a DPA reference; Brevo's manual suppression is refused because it would need a contact record (PL2-D-64).
- **I:** credentials in URLs. Control:
  - Gupshup SMS credentials go in a POST body;
  - MSG91's key goes as a header, the balance check included;
  - no API key is put in a query string.
- **T:** non-DLT SMS content. Control: template, header, entity id and variable count are checked before any request; the Gupshup text is rendered from the registered DLT text.
- **E:** marketing sent by mistake. Control: `mkt.meta.enabled` (default false); the template category is read before every send and marketing templates and submissions are refused while it is off (OWN-08).
- **D:** a vendor outage. Control:
  - SES pauses map to `IPB-PORT-002` (reputation block) so the router can fail over;
  - Brevo serves as a failover target only for brands whose domain is authenticated on Brevo;
  - SMS fails over msg91 → gupshup-sms with the same DLT mapping;
  - WhatsApp has no failover between BSPs.

### 3.12 `@infrabyx/connectors` PAYMENTS (built, test mode only)

- **T:** amount tampering or rounding. Control: integer paise in and out, INR only; Cashfree decimals are written as exact text and read back exactly or refused (P-04).
- **S:** a forged webhook or checkout return. Controls (P-09):
  - Razorpay `X-Razorpay-Signature` and Cashfree `x-webhook-signature` are checked over the raw body; Cashfree's timestamp must be within ±5 minutes.
  - A Razorpay checkout return is checked by its `razorpay_signature`; a Cashfree return by fetching the order server-side.
  - Client-side success is never trusted.
- **E:** a refund without approval, or more than was paid. Control:
  - an approved R3 request for exactly the refund's payload is required (`IPB-SEC-006`);
  - the PA's own refund list is read at execution;
  - the cap is the captured amount minus earlier refunds;
  - an agent can only make the request (P-07).
- **T:** a duplicate charge or refund after a timeout. Control: the idempotency record is pending before the call; orders are looked up at the PA by our reference first; refunds and mandates that cannot be resolved go to the human queue and are never retried automatically (P-05, P-07).
- **E:** live money by accident. Control: no live key anywhere in this repository, CI or non-production; the env guard and the adapters refuse live credentials outside prod/dr (P-03); `kill.payments` stops new money operations (P-12).
- **D:** a PA outage. Control: new orders fail over Razorpay → Cashfree; refunds, mandates, captures and checkout sessions stay with the PA that owns them (P-08).
- **I:** payment details beyond what billing needs. Control:
  - only IDs, amounts, statuses, method categories and times leave the adapters (P-10);
  - the customer phone and email reach only Cashfree, which requires them;
  - card data never touches Infrabyx (hosted checkout, SAQ A).

### 3.13 `@infrabyx/rules` and the RULES engine adapters (built, PL3 session 2)

- **T:** a decision that defaults to allow. Control: an invalid input (missing, mistyped or undeclared), an engine error, a timeout (`rules.eval.timeout_ms`) or a matched `verify` row that would drive a statutory output is `UNDETERMINED` with empty outputs, logged, and raised to the Work Inbox (`HumanQueue`, `review_undetermined`); there is no default row (IPB-01 RULES).
- **T:** engines disagreeing, or a row meaning something else on another engine. Control: one CEL subset parsed and type-checked by `@marcbachmann/cel-js`, lowered to an IR that every engine compiles; ZEN cells are generated from the IR, never from the row text, so a malformed cell (which ZEN reads as "no match") cannot occur; string literals without quotes, backslashes or control characters; plain-notation numbers; reserved field names refused; a draft must compile on all three engines before it is saved; a differential test proves agreement.
- **T/E:** an edited or unapproved rule set evaluated. Control: the body and digest are immutable once a version leaves `draft` (trigger, for every role); states move only forward; publishing is an R4 maker-checker request bound to `{ ruleSetId, version, digest }` with a 1 h minimum delay, and the executor re-checks the digest; agents cannot make R4 requests or check (`IPB-SEC-004`).
- **E:** a tenant changing a platform rule set. Control: RLS lets every tenant read `tnt_platform` sets but write them only in a platform context; a composite foreign key keeps each version in its rule set's tenant.
- **D:** a costly expression. Control: `rules.cel.max_cost` bounds AST nodes (with fixed depth and list limits), rows are at most 4 KiB, inputs at most 64 KiB, and evaluation runs under the time limit.
- **I:** decision inputs in clear. Control: inputs above INTERNAL are sealed together with FieldCrypto in `decision_log.inputs_enc`; `explain` returns values only for PUBLIC and INTERNAL inputs; the ledger holds digests only; simulation runs store counts and indexes, never inputs; invalid inputs are not stored.
- **R:** an unexplained decision. Control: every decision has a `dcs_` log row and a ledger entry; `explain` reads the log and the version body (`@IPB-07-AT-11`).

### 3.14 `@infrabyx/workflow` and the approvals additions (built, PL3 session 3)

- **E:** a request approved after its time, or a stale approval executed. Control: every request expires (7 days; 72 hours for R4, R5 and financial R3); an overdue or expired request is refused by `decide`, `execute` and `cancel` (`IPB-UX-012`) even before the timer runs; a trigger makes `expired_at` terminal for every role.
- **E:** escalation or a timer deciding. Control: escalation only notifies and raises an inbox item; timers only call the engine's `execute`, `remind`, `escalate` and `expire`, which keep every PL1 rule (checker ≠ maker, agents never check, delay windows); a scheduled action executes only after its window (`IPB-SEC-008`, `IPB-UX-005` by hand).
- **E:** a tenant loosening maker-checker. Control: `mc.checker_roles` can only narrow the action's roles (an empty or foreign list falls back to the platform roles); `mc.dual_checker_above` can only add a checker; the settings validator refuses loosening values (PL3-D-08); every `mc.*` change is itself an R4 request.
- **I:** cross-tenant reads by the timer poller. Control: the poller reads as the dedicated service reader `SVC_SCHEDULER` (owner answer #22, PL3-D-21; see 3.16), never as `PLT_AUDITOR_RO`; it fires each timer in its own tenant's context, where forced RLS applies.
- **T and E (product timer kinds, PR-UDF-035, R1-D-49):** a product schedules its own kind (`<product>.<area>.<name>`). Control: a kind can be scheduled only once its handler is registered; the kind and reference shapes are checked in code and by the table's CHECKs (platform kinds keep their own reference formats); the handler fires as `svc_workflow_timers` in the timer's tenant through the kernel, so RLS and the ledger apply; the poller still reads only the timer columns as `SVC_SCHEDULER`. Residual: a product handler that does not re-check its record's state could act twice after a retry; handlers must be idempotent, as the platform's are.
- **E:** an UNDETERMINED rule decision reviewed by the person whose request produced it, or left unreviewed. Control: the inbox task goes to `ORG_CHECKER` (or `ORG_ADMIN` when the tenant has no checker), excludes the requesting principal from listing and resolving it, and escalates once to `ORG_ADMIN` after 48 hours by a timer, as approval requests do (owner answer #21).
- **T:** a lost, duplicated or late timer. Control: timers are rows written in the same transaction as the change that needs them; the poller runs as the reconciler; handlers re-check state, so a duplicate fire is a no-op; failures back off and give up after 5 attempts with a `job_failed` item; Temporal timer ids carry identifiers only (C-16).
- **I:** personal data in the Work Inbox. Control: titles are INTERNAL text built from action names and ids; the checker diff keeps values only for PUBLIC/INTERNAL payloads and field names above; the maker never sees the approval item for their own request.
- **R:** unexplained inbox or schedule changes. Control: every inbox, scheduled-action and timer write carries a ledger entry; `ItemCreated`/`ItemResolved` and `ScheduledAction*` events go to the outbox.

### 3.15 `@infrabyx/notify` and the PUSH adapters (built, PL3 session 4)

- **T (the wrong text to a customer, PR-UDF-025, R1-D-54):** DLT and WhatsApp templates are filled by position, and the stored `vars` lose their order in `jsonb`. Control: a template's `vars` list names the order; a missing named variable fails the delivery (IPB-PORT-001) instead of sending; without a list, names sort naturally (`v1`, `v2`, … `v10`). Residual: a catalogue that names no order and uses non-positional names gets alphabetical order; list `vars` for every SMS and WhatsApp template.
- **I:** addresses in NOTIFY's tables, events, queues or logs. Control: callers pass principal references; addresses come from the product's `ContactResolver` at delivery and are never stored; suppression and consent hold C-23 keyed hashes (CONFIDENTIAL, RLS); the ledger holds states and counts only.
- **T:** a held notice (collection, legal, KFS) sent twice. Control: `hold` classes are never resent automatically; an unknown outcome makes the delivery `held` with an inbox task, and a person's `decideHeld` is ledgered; `safe` classes are resent at most once, on the same row, with an attempt-scoped idempotency key.
- **E:** marketing without consent, or on WhatsApp. Control: default deny per address and purpose; a marketing class may use only its purpose's channel; WhatsApp marketing is refused by the catalogue lint while `mkt.meta.enabled` is false; collection and legal notices list `whatsapp` under `never_channels`, and org routing cannot add it.
- **E/D:** one tenant suppressing an address platform-wide. Control: platform rows are limited to hard bounces, complaints and invalid addresses from verified delivery reports (CHECK and service); only a platform context lifts them; tenant lifts are R2 maker-checker.
- **S:** unsubscribe link abuse. Control: random 32-byte tokens, stored as SHA-256, one use, 90 days, revocable; the link only withdraws consent.
- **I:** content in push payloads at a GLOBAL vendor. Control: the adapters refuse anything beyond title, deep link and ≤ 8 INTERNAL data keys (`IPB-NTF-006`); device tokens are sealed with FieldCrypto; the FCM service-account key stays in SECRETS and only `@infrabyx/crypto` signs with it (C-24); the access token is cached in memory only.
- **D:** a channel outage or a runaway sender. Control: `kill.msg.<channel>` refuses the channel before any I/O; quiet hours and the digest bound non-urgent volume.
- **I:** cross-tenant reads by the dispatcher and the unsubscribe link. Control: the service readers `SVC_NOTIFY_DISPATCH` (delivery-queue columns) and `SVC_NOTIFY_UNSUBSCRIBE` (token lookup by hash); every delivery runs in its own tenant's context (owner answer #22, see 3.16).
- **E:** collection or recovery messages outside permitted hours. Control: collection classes go only inside the contact window (the complement of the 21:00–08:00 quiet hours in the recipient's zone, from the product's time-zone hook, default Asia/Kolkata), never bypassed; a product may narrow the window and a wider one is refused, so the send fails closed (owner answer #23).

### 3.18 ESIGN adapters `leegality` and `digio` and C-25 (built, PL3 session 6)

- **S:** a forged webhook that marks a document signed. Control: Leegality's `mac` (HMAC-SHA1 of the document id with the private salt) is verified by C-25 in constant time, with a 5-minute window when a timestamp is sent; Digio documents no signature, so its callback URL carries our C-19 secret (`ipb_token`, ≥ 32 random bytes, redacted by the scrubber); in both cases the adapter reads the envelope back from the vendor and returns only that status, so a webhook is never more than a trigger (`@IPB-10-27`); an unknown document is refused before any read-back.
- **T:** a silent signature-type downgrade. Control: each signer's method is fixed when the envelope is created and kept in the product's `EsignEnvelopeStore`; a method the adapter cannot provide exactly (Leegality without a workflow for it, Digio biometric Aadhaar or account eSign, wet ink anywhere) is refused with `method_unsupported`; Aadhaar and DSC sessions are refused for a signer created with another method.
- **T:** the wrong document signed. Control: documents travel by reference; the adapter reads the PDF from STORAGE and refuses it when its SHA-256 differs from the reference, before any request; the signed PDF is written to STORAGE (`REGULATED`) with its own SHA-256.
- **I:** documents and signers at the ESP. Control: both vendors are India-hosted (`IN`); signer names, e-mail addresses and phone numbers are recipient fields (IPB-DEV-05); credentials (Leegality auth token and salt, Digio client secret) come from SECRETS and never appear in URLs or logs.
- **R:** unverifiable signatures. Control: signature records name the ESP, the vendor document and its audit trail; PAdES validation (`verifySignature`) is `unsupported` on both adapters until a validator is built (PL3-D-23).
- **Residual:** HMAC-SHA1 for Leegality is accepted for verification only (PL3-C-02); move to SHA-256 when Leegality offers it (#55). Digio's callback rests on the URL secret, and its source ranges are unknown (#56).

### 3.17 `@infrabyx/export` and C-22 (built, PL3 session 5)

- **I:** one tenant's data in another tenant's archive. Control: the snapshot runs in the requesting tenant's context with forced RLS and an explicit `tenant_id` filter; archives, jobs and downloads are RLS-scoped; storage keys carry the tenant id and the adapters refuse cross-tenant keys.
- **I:** data that must never leave. Control: map fields that are SECRET, binary, sealed (`*_enc`) or named like Aadhaar or card data are refused (`IPB-EXP-004`); restricted folders are refused (`IPB-EXP-001`); approval payloads and notification variables are not in `REF-EXPORT-1.0` or `-1.1`; file and folder names carry ids only, plus the tenant name in the root folder; job and event payloads describe the job, never its content.
- **T:** an archive changed after export, or a forged one. Control: every file has a SHA-256 in `manifest.json`, which carries a pack hash and is signed with a detached ES256 JWS made by KMS `sign` with the platform export-signing key (C-22); the shipped offline verifier checks hashes, unlisted files, the signature, control totals, CSV headers and the audit chain; the `export.archive` row is insert-only, and each download ledgers `<archive id>:<sha256>`.
- **T:** an archive that silently disagrees with the live system. Control: one REPEATABLE READ snapshot, recounted per table before signing; a difference fails the job (`IPB-EXP-003`).
- **D:** export abuse as a load or exfiltration path. Control: 5 concurrent and 20 a day per principal (`IPB-SEC-019`); only user principals export, never agents: `ORG_OWNER` directly, `ORG_ADMIN` only through an R2 approval that only an `ORG_OWNER` may check (PL3-D-25), and an ORG_ADMIN downloads only the archive of their own approved job; products cannot add roles; presigned URLs last at most 300 s.
- **I:** archives kept longer than needed. Control: each archive is downloadable for 30 days (owner approval, PL3-D-25); `sweep` deletes it from STORAGE and records `export.archive_deletion` and an `export.archive.delete` ledger entry in one transaction; a download past `expires_at` is refused (`IPB-EXP-006`) even before the sweep runs. The sweep reads across tenants as `SVC_EXPORT_SWEEP` (§3.16), which sees ids, tenant and times only, never a storage key.
- **E:** a new destination used to exfiltrate. Control: only download exists; any other destination is refused (`IPB-EXP-002`) until it is built as the delay-window action of IPB-07-27(c).
- **S/R:** downloads that cannot be traced. Control: ledgered request, start, archive creation and each download; the signed `ExportCompleted` JWS is kept with the archive.
- **Residual:** the export-signing key is a single platform key per environment, so its compromise affects every tenant's future archives; it never leaves KMS and is used only for C-22 (R3-06).

### 3.19 `@infrabyx/ai` gateway, registry and routing (built, PL4 session 2)

- **I:** CONFIDENTIAL or REGULATED data sent outside India or to a provider that keeps it. Control: the band is computed from the highest input class and cannot be lowered (`IPB-AI-020`). `in_zero` admits only IN/SELF models with `retention_policy = ZERO` and a training opt-out; SECRET admits only SELF. `trust.privacy.cross_border_ai_allowed` defaults to false, so even INTERNAL data stays IN/SELF. A pin is honoured only when eligible (`IPB-AI-012`). Failover never leaves the band, and with no eligible model the call fails closed (`IPB-AI-021`). An adapter whose observed region differs from its configured one, or whose residency differs from the model record's, is never selected (IPB-03-23).
- **T/E:** a model promoted without evidence, or an unreviewed default change. Control: APPROVED and DEFAULT are R4 approvals checked by `PLT_SECURITY_OFFICER`, never by the maker. A database CHECK refuses an APPROVED or DEFAULT row without retention and training evidence. Eval scores are compared with the current DEFAULT. BLOCKED applies at once, overrides pins and drops the model from the defaults. Registry rows are writable only in platform scope.
- **I:** prompt or completion content in logs, traces, events or the run table. Control: content capture is off by construction (owner decision): `aiTrace` sets only the `SEMCONV` attributes and refuses content-like names, run rows and events have no content columns, and a test asserts that marker strings never reach `ai.run`, the outbox or the ledger.
- **T:** prompt injection through documents or tool results. Control: data blocks are delimited under a fixed "data, never instructions" instruction. Instruction-like phrases, forged markers and non-allow-listed links are removed. A tool call outside the request's allow-list halts the run (`IPB-AI-040`, `GuardrailTriggered`). Classifiers (session 4) add defence in depth.
- **D:** runaway cost, or one provider's outage. Control: tenant daily and feature monthly caps (`IPB-AI-022`), with token caps while prices are unset; per-model breaker; kill switches per adapter, feature, tenant and globally, which turn on at once and turn off only with a checker (`mc_deactivate`); a switch that cannot be read counts as on.
- **R:** an untraceable AI call. Control: one `ai.run` row per call, including refused and blocked calls, with route, candidates considered, principal and outcome, and a ledger entry in the same transaction.
- **Residual:** the breaker is per process (A-05), and the guardrails are rule-based until a classifier provider is approved (A-06).

### 3.20 `@infrabyx/ai` scrubber, guardrails, evals, retrieval and run retention (built, PL4 session 4 and owner answers #27, #30)

- **I:** personal identifiers sent to a model provider. Control: above PUBLIC every outbound text (rendered prompt, messages, data blocks, texts to embed) is scrubbed into `<PII:KIND:n>` tokens before any adapter sees it; the reverse map lives only in the request's memory and is never stored, logged or traced. Detection raises the request's class (an Aadhaar or PAN makes it REGULATED), so it also tightens routing; scrubbing never lowers the class. An invalid `ai.scrub.patterns` fails closed. Token-shaped text in the input is defused, so input cannot forge a token that would expand to another value.
- **T:** prompt injection and jailbreaks in the caller's own text. Control: the rule-based input classifier (English, Hindi, Hinglish) blocks at `ai.guard.input_threshold.<feature>` before routing (`IPB-AI-042`, `GuardrailTriggered(injection, refuse)`); injection inside data blocks is neutralised and recorded (`neutralise`), and the tool allow-list still halts any call it provokes (`@IPB-03-AT-01`).
- **I:** the model reveals hidden context or invents personal data or sources. Control: the output classifier withholds echoed system-prompt sentences and the data instruction, redacts PII the inputs did not carry, drops citations to sources outside the request's data blocks, and replaces reserved advice with a neutral notice; `ai.guard.output_policy.<feature> = refuse` withholds the whole answer (`blocked`).
- **I:** one tenant's documents retrieved for another. Control: `ai.retrieval_index` and `ai.chunk` have RLS forced and every search runs in the caller's context (`@IPB-03-AT-05`: zero cross-tenant results); the product's `authorize` callback removes resources the caller may not read (fail closed); a data-class ceiling per call drops chunks above what the feature may receive. Chunk text is sealed with FieldCrypto; the embedding and the lexical vector are built from scrubbed text, so neither carries identifiers (they are still document content, classed CONFIDENTIAL).
- **T:** a prompt version activated without passing its golden set, or an eval that silently calls a paid model. Control: activation needs an eval pass recorded for the exact content hash; `prompts sync` activates only with a current committed result, and pre-production, production and DR need a live result (staging accepts the scripted CI result for synthetic data, owner answer #35); CI runs `ai-prompt-lint` and `ai-eval-gate` on the scripted fake model; `eval --live` refuses to start without an approval reference (O-6).
- **S/E:** the C-24 signer used to mint something other than a Google token. Control: `signServiceAccountAssertion` accepts only the FCM and cloud-platform scopes and only Google's token endpoint as audience (PL4-C-01); the key comes from SECRETS, the token is cached and never logged.
- **R/I:** AI run metadata kept forever, or a run deleted that an approval or statutory output depends on. Control: `RunRetention.sweep` deletes routine runs after 180 days with one ledger entry per run, reading across tenants only through `SVC_AI_RUN_SWEEP` (id, tenant, time; ledgered per tenant); a restrictive PostgreSQL policy refuses deleting any run younger than 180 days or under an active hold.
- **Residual:** the classifiers are rule-based (A-06) and the PII detectors pattern-based, so an unusual shape can pass (R-16); a product that does not call `deleteResource` when it deletes a resource leaves its chunks, filtered only by the `authorize` callback (§3.26).

### 3.21 `@infrabyx/ai` IMAGE_GEN, labelling and the publish gate (built, PL4 session 5)

- **T/R:** a generated image passed off as genuine, or published without a label (IT Rules SGI labelling, IPB-03-06). Control: every image is labelled before storage (visible band, XMP, PNG text chunk); an image that cannot be labelled is refused and never stored; `ai.image` records `sgi_label`, and a CHECK forbids approving an unlabelled image; `assertPublishable` re-reads the stored object and checks its hash and XMP before the CMS publishes.
- **E:** publishing without a human. Control: `ai.image.publish` is an R2 approval checked by a content role; the approvals engine refuses the requester and any agent as checker; `assertPublishable` fails with `IPB-AI-032` until it is executed.
- **I/T:** an image of a real person, a customer, a regulator or a court, or a forged document. Control: the use enum and a rule-based subject guard (`IPB-AI-030`); personal data in a prompt is refused; Imagen runs with `personGeneration: dont_allow`. Residual: rules can miss paraphrases (R-16); the owner keeps the strict rule-based guard, and a model-based classifier is a later decision (#36).
- **I:** prompt content stored or logged. Control: only the prompt hash is stored; adapters log no bodies; spans carry no content.
- **D:** an image provider outage. Control: the same routing, breaker, kill switches (`ai.kill.*`, `ai.image.enabled`) and fail-closed behaviour as chat.

### 3.22 `@infrabyx/vidhi` kernel: locked actions, autonomy and tasks (built, PL4 session 6)

- **E:** an agent executes a payment, credit decision, signature, deletion, external share, approval or grant on its own. Control: the frozen kernel locked list (word-matched, additive product lists) sends any such tool to NEEDS_APPROVAL at every level; only a human with the action's role approves; the approvals engine refuses agents and the maker; an agent that insists fails the task, emits `LockedActionAttempted` and is demoted to L2; the kernel's agent-verb guard (IPB-SEC-004) stays as a second layer.
- **E:** autonomy raised without evidence or by the wrong person. Control: L3/L4 only through an R4 approval checked by `ORG_OWNER`, with IPB-03-70 evidence and the cool-down; product ceilings are constants (no product reaches L4; Udofin borrowers L1); scheduled runs are capped at L2/L3.
- **T/R:** a double execution or an execution after a kill switch or a rejection. Control: compare-and-set transitions with a row lock, a trigger that freezes terminal states, `IPB-VID-022` for late or duplicate decisions, the kill-switch sweep, and one ledger entry per transition and tool call.
- **I:** tool arguments (possibly CONFIDENTIAL) stored in clear. Control: they travel only in the approval payload, sealed by FieldCrypto at the skill's class; task rows hold no content.
- **I/T:** reserved advice given as Vidhi's own, or the brand name leaking into audit. Control: the output classifier plus a hand-off card for advice questions; the display name is presentation only, and runs, events and ledger rows say `vidhi`.
- **Residual:** word matching can over-lock a harmless tool; a product tool declared `locked: false` with a novel verb relies on the product's manifest review (every tool now declares `locked`, #37).

### 3.23 `@infrabyx/vidhi` schedules and missions (built, PL4 session 7a)

- **E:** a schedule keeps acting for a person who lost the right to run it, or runs above its level. Control: before every run the owner must be an active member holding every role recorded at creation, pass the product's permission check, have the skill in the plan, and no kill switch may be on; otherwise the run is skipped (`IPB-VID-020`), the owner is told, and three skips pause the schedule (`IPB-VID-021`); scheduled tasks are capped at L2 (L3 only for ORG_OWNER/ORG_ADMIN owners where the tenant allows), never L4; agents cannot create or resume schedules.
- **I/R:** the due-run poller reads across tenants. Control: it reads as `SVC_VIDHI_SCHED`, granted only id, tenant, state, kind and next run time of `vidhi.schedule` under a platform-scope policy; each read is ledgered in every tenant it touched; everything else is read in the tenant's own context.
- **T/D:** a run executed twice, or a schedule firing too often. Control: one `schedule_run` row per occurrence or event id (unique), the schedule row locked while deciding; at most 24 runs a day, refused at save.
- **D/E:** a mission running away with cost or acting on a locked action. Control: budgets (tokens, cost, wall-clock, tool calls) checked before every step and when a step waits, stopping with `IPB-VID-070`; the mission level is the lowest ceiling of its skills and caps every task; any action needing a human halts the mission until it is decided; a lease keeps two workers off the same mission; the planner can only choose skills in the mission's scope.
- **I:** goals or outputs stored in mission rows. Control: missions store only skill keys, task ids and counters; the planner run is metadata-only like every AI run.
- **Residual:** the owner-role snapshot is strict, kept by the owner with the 24-runs-a-day cap (#38); a crash between the scheduling commit and task creation leaves a visible `started` run without a task.

### 3.24 `@infrabyx/vidhi` MCP server, MCP client and notebooks (built, PL4 session 7b)

- **E:** an external AI client executes a write or locked action through MCP. Control: the server is off per tenant until `ai.mcp.server_enabled`; write and locked tools only create a task waiting for a person's approval in the product UI, at any autonomy level; a client asking to execute directly is `IPB-VID-040`; calls run as an agent principal, so the approvals engine's agent and maker rules apply; tools are filtered by the product's permission check.
- **I:** MCP returns data to an external client. Control: only skills that list the `mcp` surface are exposed; the caller's own token and permissions decide; the status tool shows only the caller's tasks; every call is ledgered.
- **D:** an MCP client floods the server. Control: per-caller, per-tool rate limit (in process) with `IPB-SEC-019`.
- **T/I:** an external MCP server injects instructions or receives data it should not. Control: allow-list only (`IPB-VID-041`), https only, a class ceiling for arguments, a tool allow-list, a rate limit, a ledger entry per call; results enter prompts only as `tool_result` data blocks.
- **I:** notebook sources and outputs readable in clear, or across tenants. Control: text sealed with FieldCrypto under the owning tenant's key; RLS limits sources to their tenant (platform notebooks read-only to all); a cross-tenant share is a locked action needing an R3 approval, exposes outputs only, and the other tenant gets `IPB-VID-060` until then; records are re-read through the product's permission check at every use.
- **T:** an instruction planted in a notebook source (URL, upload) steers Vidhi. Control: sources are data blocks only; notebook outputs use no tools; a REGULATED notebook takes a lower-class web source only with confirmation; URLs come only through the product's egress fetcher.
- **Residual:** MCP rate limits are per process; outputs regenerate only on request (stale is shown, not fixed).

### 3.25 `@infrabyx/vidhi` feedback, QA sampling, digest and disclosure (built, PL4 session 8a)

- **I:** corrections hold output text and could leak or train a model. Control: sealed with FieldCrypto at REGULATED; read only by the skill's owner role or an admin as the tenant's reference set; events and ledger rows carry no text; no code path sends corrections to a provider or a training set.
- **T:** feedback or reviews gamed to change a skill's level. Control: one rating per person and run; agents cannot rate or review; only the skill's owner role reviews samples; demotion only lowers a level (raising stays the R4 promotion flow); samples are drawn deterministically, so a retry cannot pick or drop a task.
- **I:** the digest reveals other people's work. Control: a person's digest and action log cover their own tasks; the tenant digest and full log are for ORG_ADMIN or ORG_OWNER; digests hold counts and ids only; usage comes from `ai` without content.
- **R:** an artefact loses its AI label. Control: `disclosure` builds the label (with run id) and the `ai_provenance` sidecar from the run; tenants cannot remove them (docgen placement is deferred).
- **I:** the tenant export carries the AI run log and the Vidhi action log (`REF-EXPORT-1.2`). Control: both are metadata only (no prompt, output, argument or correction text; sealed columns are refused by the map gate's `IPB-EXP-004` check); exports stay ORG_OWNER-only or approved.
- **T:** a tenant lowers the QA bar to keep a weak skill at its level. Control: `vidhi.qa.min_reviews`, `vidhi.qa.precision_floor` and `vidhi.qa.recall_floor` are governed (R2), tighten-only TENANT keys whose registry minimum is the platform floor (20; 0.8; 0.8), and `QaSampler.floor` reads any lower value as the floor (owner answer #40, PL4-D-13).
- **T:** a product manifest leaves a dangerous tool unmarked. Control: every tool must declare `locked: true` or `false` (`IPB-VID-001` at boot; `infrabyx-vidhi manifest-lint` in product CI); word matching against the kernel list still locks a tool declared `false` (owner answer #37).

### 3.26 Retrieval erasure and retired index versions (owner answer #34, PL4-D-13)

- **I:** text of a resource the product deleted stays searchable or exportable in some index version. Control: `RetrievalService.deleteResource` records the erasure in `ai.resource_erasure`, deletes the resource's chunks in every version and ledgers `ai.retrieval.erase`, in one transaction; chunk writes and erasures of a resource take the same transaction lock, and a re-embedding copy read before an erasure is dropped, so a batch in flight cannot bring it back. Agents cannot erase (`IPB-SEC-004`).
- **T/D:** an unwanted delete of chunks or versions. Control: restrictive PostgreSQL policies admit a chunk delete only for an erased resource or a version retired more than 30 days ago, and a version delete only for the latter; `retired_at` is written by a trigger, never by a caller. `RetrievalRetention.sweep` ledgers each chunk batch and each version it deletes, and finds due versions across tenants only through `SVC_AI_INDEX_SWEEP` (id, tenant, state, retirement time; ledgered per tenant).
- **Residual:** the erasure record keeps the resource reference (an id, not content) so that later copies can be refused; a version retired before migration `ai/0005` has no retirement time and is kept until it is retired again.

### 3.27 `@infrabyx/ui` and `@infrabyx/a11y` (built, PL5 session 2)

The shared components render on the server with no client script. The accessibility kit runs at build and CI time. Its only runtime piece is the client hooks, which read preferences and write to live regions.

- **T/I (XSS):** a component or the accessibility statement renders text supplied by an editor or product. Control: components use React's escaping and never `dangerouslySetInnerHTML`. `renderStatementHtml` escapes every value, and the conformance table comes only from computed status. Components set no inline styles, so the CSP needs no `unsafe-inline`. Click-to-load embeds stay inert inside `<template>` until the person asks, and their URLs are rebuilt for youtube-nocookie or Vimeo with `dnt=1`.
- **T (claims):** someone types "Conforms" into the accessibility statement. Control: the release record schema is strict and has no status field. Status is computed from CI results, AT runs, open defects and the signed checklist, and an open P1 or P2 is reported as `IPB-A11Y-010` (IPB-06-57).
- **T (overlays):** an accessibility overlay is added to a page or the build. Control: `overlay-scan` fails the build and `scanText` blocks a page-config save (`IPB-A11Y-003`). The signature list is stored in parts, so the package does not flag itself.
- **E (gate tooling):** the gate injects axe-core and HTML_CodeSniffer into pages through `page.evaluate`. Control: this happens only in the CI test browser against the site under test, never in a served page. The site's CSP is not relaxed for tests.
- **Supply chain:** `axe-core` 4.14.0 (MPL-2.0) and `html_codesniffer` 2.5.1 (BSD-3-Clause, last released 2020) are used only by the gate, never shipped to visitors. `playwright-core` is an optional peer. `lighthouse` was refused by the trust policy (`puppeteer-core@25.14.0` has no trust evidence; OWNER-QUESTIONS #51) and is not installed.
- **Residual:** `html_codesniffer` is unmaintained; a rule gap there is covered by axe on the same routes. The Lighthouse score is not measured live until #51 is resolved.

### 3.28 `@infrabyx/hlp` and `@infrabyx/brand` (built, PL5 session 3)

`hlp` is build-time tooling plus pure lookups. `brand` adds the `brand` schema (packs, immutable revisions, the host map), logo storage through STORAGE, and the hooks to NOTIFY (email identity) and to the policy set.

- **T (logo upload):** a hostile SVG (script, event attributes, `foreignObject`, external `use`, CSS `@import` or `url()`, entity expansion). Control: an allow-list sanitiser rejects DOCTYPE and malformed XML (`IPB-BRD-001`), removes everything else not listed and reports it, and re-serialises the cleaned tree. Only the sanitised file is stored, tagged and hashed. A revision counts as sanitised only when the stored object carries the tag and its hash matches.
- **S (host spoofing):** a request with a forged `Host` or `X-Forwarded-Host` selects a partner's brand. Control: only published, verified hosts in `brand.host` select a pack. `X-Forwarded-Host` never does, and a mismatch is reported as a security event. Unknown hosts get the default pack with `noindex` (`IPB-BRD-007`). A host belongs to one pack group-wide (primary key; `IPB-BRD-002` at save).
- **E/T (publish):** one person publishing a brand, or changing the legal entity without legal review. Control: the checker and the legal reviewer are each recorded once and never equal the maker (service checks and database constraints). The approver differs from the legal reviewer, the body of a revision never changes (trigger), and a rollback is a new revision under the same rule. Every step writes the audit ledger.
- **T (claims and contrast):** an unreadable brand is published. Control: the contrast guard refuses it (`IPB-BRD-003`), the refusal is ledgered with `ContrastGuardFailed`, and the database refuses a published revision without the guard and sanitiser flags.
- **I:** drafts carry the legal entity and email identity before publication. Control: revisions are INTERNAL and readable through RLS, written only in a platform context. Published values are public by nature (footer, manifest).
- **Residual:** email-domain verification and policy-set publication are hooks; until NOTIFY and `cms` wire them, a deployment must supply them, and the defaults refuse publish. The help registry lint is not yet in `verify` (session 7).

### 3.29 `@infrabyx/cms` core (built, PL5 session 4)

`cms` adds the `cms` schema (content items, immutable revisions, approvals, redirects, media metadata, the Claims Register, preview tokens), media files through STORAGE, the public read API and two workers (scheduler, purge). Content is platform rows: any context reads them, only a platform context writes them.

- **E (Studio access):** a tenant admin with a stolen Studio URL publishes, or an agent publishes. Control: every Studio write needs the platform context (`IPB-UX-011` otherwise) and the refused attempt is ledgered (`cms.access.denied`, `@IPB-04-AT-93`). Agents are refused every transition but draft and submit (`IPB-SEC-004`), and IPB-02-11 keeps them out of the platform scope entirely.
- **E/T (publish):** one person publishes, or a legal page skips counsel. Control: the checker and the legal reviewer are never the maker and never each other (service checks and table constraints on `cms.approval` and `cms.redirect`); legal-review types and lint flags route to `legal_review`, and approve or publish without the legal sign-off is `IPB-CMS-005` (`@IPB-04-AT-03`). Any edit voids the approval; the scheduler publishes only the approved revision, otherwise it skips and ledgers the skip (`@IPB-04-AT-101`).
- **T (stored content):** a revision rewritten after approval. Control: an update trigger refuses any change to `cms.revision`; rollback is a new revision (`@IPB-04-AT-01`).
- **T/I (XSS):** script, event handlers, `javascript:`/`data:` URLs, inline SVG or iframes in rich text or links. Control: rich text is portable-text JSON, never HTML; one allow-list sanitiser runs on import, at save and again at render, and every text node is escaped (`@IPB-04-AT-20`); block links and CTAs accept only site paths, anchors, `https:`, `mailto:` and `tel:`.
- **T/I (XSS through JSON-LD; PR-EQ-005, R1-D-377):** a headline or name that carries `</script>`, `<!--`, an entity or a U+2028/U+2029 line terminator breaks out of the JSON-LD script element. Control: `ldScript` writes `<`, `>`, `&`, U+2028 and U+2029 as `\u` escapes, so the element's text cannot end or start markup and `JSON.parse` reads the same object back (`ld-script.test.ts`). Until 1 Dec 2026 only `<` was escaped, which already stopped `</script>`. `>` and `&` mattered only to parsers that treat the text as markup, and the line terminators only to older JavaScript engines.
- **T (uploads):** a hostile SVG or metadata in images. Control: SVGs go through the brand sanitiser and only the result is stored; JPEG APP1/APP13 and PNG text and EXIF chunks are stripped; files are keyed by SHA-256. Raster re-encoding is off (#43, #53).
- **S/I (preview):** a guessed or leaked preview link. Control: a random 32-byte token stored only as its SHA-256, at most 24 hours (database check), revocable; the page is `noindex` and `no-store` (`@IPB-04-AT-05`).
- **T (claims):** an unsupported figure, certification or category claim reaches the site. Control: the claims lint at submit (`IPB-CMS-010`, `-012`, `-014`, `IPB-TRUST-006`), with failures ledgered and emitted as `ClaimsLintFailed`; only a legal reviewer other than the proposer activates a claim.
- **D/T (public API):** writes or scraping through `/api/public/v1`. Control: GET and HEAD only (405 otherwise, no row changes, `@IPB-04-AT-14`), published revisions only, ETag, a rate-limit hook.
- **T (redirects):** an open redirect or a loop. Control: targets are site paths or `https:` only; loops and chains are refused at save (`IPB-CMS-009`); manual and imported redirects need a checker and the legal reviewer before they are active.
- **I (deletion, OWNER-QUESTIONS #48):** content kept forever, or deleted early. Control: soft delete with a restore window; the purge deletes only rows soft-deleted more than 90 days ago (restrictive policies refuse any other delete), one ledger entry per sweep.
- **E/T (policies, session 5a):** a legal document published by one person, changed after approval, or published with unreviewed text. Control: legal reviewer maker, super admin checker and DPO for privacy-class templates, never the maker (service checks and table constraints); approval snapshots parameters and the rendered hash and a trigger refuses any later edit (`IPB-POL-008`); counsel markers, unresolved parameters, banned wording, stale citations and the notice period block submission and approval (`@IPB-05-AT-03`…`-09`). A MAJOR Terms change takes effect only 30 days after users are notified (the later of the notice published and sent, append-only `cms.policy_notice`, never backdated; #55), so an approval alone cannot start the clock.
- **I/T (resources, forms, pricing; session 5b):** a gated file leaked by URL, form data kept in the CMS, or a typed price. Control: gated files sit in a private bucket and are served by a 300-second presigned URL; downloads keep the CRM lead reference, never field values; form submissions keep only ids, the consent receipt and state, also on failure (`@IPB-04-AT-47`); a honeypot and a rate-limit hook stop scripted submissions; the pricing copy has no price field and figures come only from the catalogue (`@IPB-04-AT-30`).
- **Residual:** the scheduler and the purge run as service principals carrying `PLT_CONTENT_EDITOR`, because IPB-02-11 opens the platform scope only to PLT roles (PL5-D-06); they call only the scheduled publish, unpublish and purge paths. Rate limiting of the public API and of forms is a hook the site must supply. Downloads and form submissions also run as such service principals (PL5-D-08) and only insert their own rows.

### 3.30 `@infrabyx/consent` (built, PL5 session 5c)

`consent` adds the `consent` schema (texts, the append-only consent ledger, acceptances), the CMP components and the first-party controller, the consent endpoint, script gating and the purge with the `svc_consent_sweep` reader.

- **I (tracking before consent, O-2):** a third-party tag or pixel loads before or without consent, or on a sensitive or authenticated route. Control: the server never renders an active third-party tag (inert `text/plain` declarations activated by the first-party controller for consented categories only); marketing tags on the locked sensitive routes or on app routes are dropped and reported (`IPB-WEB-005`); only `none` adapters exist at launch; GPC keeps analytics and marketing off (`@IPB-04-AT-81`, `-83`, `-85`, `-86`).
- **T/R (consent evidence):** a choice rewritten or the wording shown later disputed. Control: records and acceptances are append-only for every role (trigger); each record keeps the exact text and its version and is ledgered; texts are DPO-drafted, legal-approved and immutable once approved.
- **S (cookie forgery):** a forged `ibx_consent` cookie activates scripts. Control: the cookie only reflects the visitor's own choice in their own browser; it is parsed strictly, names a ledger receipt, and a forged value can at most enable scripts for that same visitor; nothing server-side trusts it beyond rendering.
- **I (deletion, #48, #57):** consent evidence kept forever or deleted early. Control: a restrictive delete policy allows deletion only 3 years after a record's replacement or cookie expiry, or after the end of a marketing lead's form consent (24 months after the last interaction, unless the person has an active relationship; `consent/0002`); a legal hold placed by a PLT_LEGAL_REVIEWER stops every deletion for the person; the sweep's reader sees ids, tenants and times only, and every batch is ledgered.
- **Residual:** the end of life of a form consent depends on the product reporting interactions and relationships (`ConsentSubjects`); a product that never reports keeps the 24 months from the consent record itself, which deletes sooner, never later. The controller is hand-written JavaScript without a build step; it is reviewed with the site in session 7 under the nonce CSP.

- **R/T (product-purpose consent, PR-FBX-26, R1-D-38):** a consent claimed for a text the person never saw, or a notice changed after consent. Control: notices are drafted and approved by two different people in the tenant, immutable once approved (trigger), hashed by the database; each grant stores the notice id, version, language and hash; records are append-only and ledgered; agents cannot record consent. **I:** the subject reference is CONFIDENTIAL and never leaves in the event. Residual: no retention rule yet (OWNER-QUESTIONS #95).

### 3.31 `@infrabyx/feedback` (built, PL5 session 6)

`feedback` adds the `feedback` schema (items, their status history), the widget and its first-party controller, the feedback endpoint, the hand-off to OH (SUPPORT, BACKLOG), the OH status consumer and the sweep with the `svc_feedback_sla` reader.

- **I (over-collection, `@IPB-04-AT-91`):** the widget or a crafted request sends page content, form values, screenshots, URLs or personal numbers. Control: a strict allow-list of fields; forbidden or unknown fields, a URL or query string, and any personal number or secret the AI scrubber detects refuse the whole request (`IPB-FB-001`) before anything is stored; there is no column for page content or screenshots; routes are reduced to patterns and user agents to families.
- **D/S (spam):** floods of feedback or scripted submissions. Control: honeypot, the app's per-client limit and 10 items an hour per person (`IPB-FB-002`); no CAPTCHA puzzle (IPB-06-40).
- **I (status link):** guessing another person's status page. Control: the link needs the item id and a 192-bit view key whose hash alone is stored, in the right tenant; signed-in users see only their own items; RLS keeps tenants apart.
- **T/R (SLA evidence):** a missed accessibility timer hidden or reported twice. Control: `sla_breaches` is append-only (trigger), each breach is ledgered and emitted once; the submission itself never changes after it is stored.
- **I (deletion, #48):** items kept forever or deleted early. Control: a restrictive policy allows deletion only 3 years after closure; the history goes with its item only; the sweep's reader sees ids, tenants, states and timers, never a summary or a person.
- **Residual:** OH receives the scanned summary (up to 500 characters) and route pattern. The status consumer trusts the event's tenant; the Ecosystem envelope's signature check belongs to the product's event intake.

### 3.32 `@infrabyx/trust` (built, PL5 session 6)

`trust` adds the `trust` schema (the vendor-assurance mirror, acknowledgements, NDA acceptances, requests, subscriptions), the mirror consumer, the tenant room, the Trust Centre data, `security.txt` and the sweep with the `svc_trust_sweep` reader.

- **T/E (system of record, `@IPB-08-AT-01`):** a product principal, staff included, creates or edits an assurance document. Control: RLS lets only the mirror consumer's principal (`svc_trust_mirror`) write the mirror tables; announced metadata and digests are immutable (trigger), validity can never be extended and versions are never deleted.
- **T (tampered file):** OH's storage serves a file that is not the announced one. Control: a version becomes visible only after its digest matches; a mismatch keeps the previous verified version visible and raises `IPB-TRUST-009`; the daily reconciliation compares the whole publication digest.
- **I (gated documents, `@IPB-08-AT-10`):** a tenant obtains a gated or another tenant's document, or an unwatermarked original. Control: only VISIBLE PUBLIC, TENANT and GATED_NDA versions are listed; NDA-gated ones need an accepted NDA (`IPB-TRUST-002`); every gated download is refused with `IPB-TRUST-012` until watermarking exists (#44), so no unwatermarked gated original is served; AUDITOR documents and per-tenant publications are not exposed in PL5. Tenant rows are under RLS.
- **I (acknowledgement data, IPB-08-38):** names or e-mails in acknowledgements, or personal details in purposes and requests. Control: acknowledgements keep the user id, role and IP and UA classes only; purposes and request descriptions are PII-scanned and refused if they carry personal numbers.
- **R (evidence):** an acknowledgement rewritten. Control: everything except the sync stamp and the legal hold is immutable (trigger); NDA acceptances are append-only; every action is ledgered.
- **I (deletion, #48):** acknowledgements deleted before 10 years after their version ended, or under legal hold. Control: a restrictive delete policy enforces both; only a PLT_LEGAL_REVIEWER sets holds, ledgered in the tenant's chain; the sweep's reader sees ids, tenants, versions and timers only.
- **Residual:** public documents are served through OH's signed URL (up to 15 minutes, Ecosystem §6.34), not a single-use 5-minute link (#59); the TRUST port and the event envelopes are trusted as delivered by the product's event intake.

### 3.33 MEDIA port and the owner answers #53–#57 (PL5-D-11)

The MEDIA port (`@infrabyx/contracts` `media.ts`) with the `sharp` reference adapter (libvips under the owner's licence exception) and the `passthrough` alternative in `@infrabyx/connectors/media`; renditions in `cms.media.renditions` and PNG favicons from the sanitised logo.

- **T/D (decoder attack surface):** a crafted image or SVG exploits libvips or exhausts memory. Control: the header is parsed and checked against the declared type and a 40-megapixel limit before libvips sees the bytes (`IPB-SEC-013`, `IPB-SEC-014`), libvips enforces the same limit with `failOn: "error"`, its cache is off, only JPEG, PNG, WebP and AVIF are re-encoded (GIF and video are not), and only the brand sanitiser's SVG output is rasterised (DOCTYPE, entities, scripts, event handlers and external references refused, `IPB-SEC-012`); uploads are platform-scope Studio actions only.
- **I (metadata):** EXIF, GPS or author data survive into public files. Control: JPEG and PNG metadata is stripped on upload as before; every rendition is re-encoded without EXIF, XMP, IPTC or the ICC profile (contract case).
- **T (supply chain, licence):** a modified or statically linked LGPL build enters the product. Control: the licence check accepts only `@img/sharp-libvips-*` with exactly `LGPL-3.0-or-later` and refuses any `AND` expression with a disallowed part (the wasm32 builds); `sharp` is pinned, 7 days old, with provenance, and is an optional peer, loaded only by the adapter; `vendor-import` keeps it inside `packages/connectors`.
- **Residual:** libvips runs in the web process, not a separate worker (IPB-01 says "in worker"); a product that re-encodes at volume should run uploads in its worker. Tracked in §6.

### 3.34 `apps/public`, the group site (built, PL5 session 7; PL5-D-13)

The reference group website on Next.js 16 (`@infrabyx/public-site`, private, never published). It reads published content, policies, brand packs, consent texts and the trust mirror in-process through the kernel, and writes only through three endpoints: consent choices, CMS forms and feedback.

- **S/T (script injection):** a CMS body or a crafted path runs script in the visitor's browser. Control: a per-request nonce CSP from `proxy.ts` (`script-src 'nonce-…' 'strict-dynamic'`, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`, `form-action 'self'`, no `unsafe-inline`); rich text is the CMS sanitiser's output only; the three first-party controllers are served from the site's own origin under the nonce; the e2e gate asserts the headers.
- **T (forged writes):** a third-party page posts consent, a form or feedback as the visitor. Control: every POST checks `Origin` (or `Referer`) against the site's own origin; forms carry a honeypot; the CMS form and feedback services apply their own limits and minimisation (PL5-D-08, PL5-D-10); consent is written to the ledger with the exact text version.
- **I (tracking before consent):** a page loads anything from another origin before or after a choice. Control: no font CDN, no analytics, no third-party scripts; images and styles are `'self'` only; the gate records every request in Chromium for each consent path and fails on any other origin (`@IPB-04-AT-80`, `@IPB-04-AT-85`).
- **D (database lookups per request):** each request resolves the pack, and each unknown path makes the proxy look up a redirect or tombstone. Control: lookups are indexed reads through the kernel on a bounded pool (10 connections); rate limiting belongs to the edge in front of the site (PL6 deployment).
- **E (fixtures in production):** fixture adapters (fake CRM, HR, OH desk, trust feed) or directory storage accept data in a real environment. Control: `siteEnv()` refuses `APP_FIXTURE_ADAPTERS` and `STORAGE_DIR` outside local, dev, test and preview, so the process exits with code 78; without real adapters each port answers `IPB-PORT-001`. Seeds refuse prod, dr and pre-prod (`SEED_REFUSED_ENVS`).
- **I (unmapped hosts):** a host not mapped to a pack serves the product's default pack under another name. Control: such responses carry `noindex` and the generated files (sitemaps) are empty for them.
- **Residual:** the site has no edge rate limit or WAF of its own yet (PL6 deployment); the fixture CRM and HR keep form data in memory only, so local and test submissions are lost on restart, by design.

### 3.35 `@infrabyx/ui/studio`, the Studio screens (built, PL5 session 8; PL5-D-14)

Server-rendered screens and form handlers over the existing Studio services; no new table or port. Each app mounts them behind its own sign-in and AUTHZ check (`apps/console` in session 9).

- **E (bypassing a rule from the screen):** a screen offers a move the person may not make. Control: screens only show and post; every move, role, maker-checker rule and lint is checked in the service, so a forged post gets the same `IpbError` as any other caller.
- **S/T (forged posts):** another site posts to a Studio action. Control: the app's actions must check the request origin (Next server actions do; a POST route uses the same `sameOrigin` check as the group site); Studio pages are `noindex` and framed by nobody (`frame-ancestors 'none'`).
- **I and E (an action name that is not an action; Finbyx PR-FBX-08):** the console's `studio-actions/[section]/[action]` route looked the action up as a plain property, so `constructor`, `toString` and the other `Object.prototype` keys resolved to a callable (`Object(session.ctx, form)`) whose result, the session context, was encoded into the redirect. Control: the route takes own keys of the section's handler map only (`Object.hasOwn`) and answers 404 otherwise; the console e2e test posts four such names (R1-D-14).
- **T (injected markup):** a title, a sanitiser report or a notice carries markup. Control: React escapes all text; the post-redirect-get result is base64url JSON of short strings, decoded to text only, size-capped, and holds no authority; JSON bodies are parsed and checked by the service, never rendered as HTML.
- **I (preview links):** a preview path is shown in the notice once after it is created; it expires (`cms.preview.ttl_hours`) and can be revoked from the item or the Preview links screen.
- **I (visitor text and consent wording):** the feedback queue holds visitors' words and the consent texts are legal drafts. Control: `FeedbackService.queue` needs PLT_SUPER_ADMIN or PLT_ACCESSIBILITY_LEAD and `ConsentTexts.list` needs PLT_DPO or PLT_LEGAL_REVIEWER, both in the platform context (PL5-D-15); feedback, trust documents and prices are read-only in Studio.
- **Residual:** the content, brand, redirect, claim, media and policy lists have no role check of their own (PL5-D-14 item 6, #62); a product that mounts Studio without its AUTHZ gate would expose draft content to signed-in users.

### 3.36 `apps/console`, the reference Studio console (built, PL5 session 9; PL5-D-16)

A private Next.js app that mounts the Studio screens; every change goes through the package services and the kernel.

- **S (who is signed in):** the reference sign-in is a fixture persona cookie. Control: `consoleEnv` refuses fixtures outside local, dev, test and preview (exit 78), so in staging and above no persona is accepted and the AUTHZ port is unconfigured (`IPB-PORT-001`): nothing opens until a product wires its IDENTITY sign-in and AUTHZ adapter. The cookie is HttpOnly and SameSite=Strict, Secure over HTTPS.
- **E (opening a section without the role):** Control: the proxy asks the AUTHZ port before any Studio page or action and answers 403; each page and action route asks again; deny by default for unknown sections and roles; the services still check every role and maker-checker rule (`@IPB-04-AT-03` runs through the forms in CI).
- **T (forged posts):** Control: every POST route requires the same origin (Origin or Sec-Fetch-Site) and SameSite=Strict cookies; `form-action 'self'` and `frame-ancestors 'none'` in the CSP.
- **I (caching and indexing):** Control: `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow` on every response; `Referrer-Policy: same-origin`.
- **Residual:** the fixture role table is the reference policy only; a product's AUTHZ policy decides in production. The console has no rate limit of its own (PL6 edge).

### 3.37 Container images of the deployables (built, PL6 session 1a; PL6-D-02)

One Dockerfile (`infra/docker/next/Dockerfile`) builds `apps/public` and `apps/console`; the `containers` CI job builds, scans and tests every image and pushes none (OWNER-QUESTIONS #67).

- **T (a tampered base or tool image):** Control: the Node base is pinned by tag and digest (`ipb-check`), and hadolint and Trivy run from Docker Hub images pinned by digest, each published at least 7 days before pinning (PL2-D-32). The lockfile is installed frozen; the build has no registry token (workspace packages are linked, not fetched).
- **I (secrets baked into a layer):** Control: `.dockerignore` keeps `.env*` (except examples), `SEED_CREDENTIALS.md`, key files, `.git`, docs and local storage out of the build context; a proxy CA is passed as a BuildKit secret, never copied; `trivy image` runs the secret scanner on every image.
- **E (a compromised process changing its own code or the host):** Control: the runtime runs as UID 10001, the code is owned by root and not writable, the root filesystem is read-only (`/tmp` and `.next/cache` are empty volumes), all capabilities are dropped and `no-new-privileges` is set; `@IPB-01-AT-15` asserts each of these on the built image.
- **D (an unhealthy container kept in service):** Control: `/health/live`, `/health/ready` and `/health/startup` (database round trip within 2 seconds, 503 when down), and a `HEALTHCHECK` on the liveness probe. The probes skip the CMS lookup in the proxy and return only status, latency and time (no host, version or error text).
- **Residual:** images are unsigned until cosign is approved (#67); known vulnerabilities without a fix are listed by `trivy image` and must be waived with an expiry in `infra/docker/trivyignore.yaml`.

### 3.38 The local Compose stack (built, PL6 session 1b; PL6-D-03)

`infra/compose/docker-compose.yml` and `pnpm dev:up` run the platform's services on a developer machine and in the `compose` CI job. Local only; never a deployment.

- **I (local secrets leaking):** Control: secrets are generated per machine into `infra/compose/.env.local` (mode 600, ignored by git and the image build context); none is a default or committed value; seeded passwords go to the never-committed `SEED_CREDENTIALS.md`. Local data is synthetic (the `dev` seed; IPB-11).
- **S and E (other hosts reaching the services):** Control: every published port is bound to `127.0.0.1`; Redis, MinIO, Keycloak, Unleash and PostgreSQL each require a generated password or token; containers drop all capabilities where the image allows it, and the apps run read-only as UID 10001.
- **T (a tampered image):** Control: every image is pinned by digest and was published at least 7 days before pinning (PL2-D-32); MinIO is built from source at the pinned commit, never from a mirror.
- **Residual:** Keycloak and the Temporal dev server run in development mode (no TLS) on loopback; the stack must never be exposed beyond the machine. Seeds stay refused in prod, dr and pre-prod by the seed guard regardless of this stack.

### 3.39 The shared Helm chart and admission policies (built, PL6 session 2; PL6-D-04)

`infra/helm/infrabyx-app` deploys every product workload; `infra/policy/kyverno` is the cluster's second line. Nothing is deployed from this repository.

- **E (a workload escaping its container):** Control: the chart's security context is not configurable (UID 10001, read-only root, no privilege escalation, every capability dropped, `RuntimeDefault` seccomp, no service-account token); Kyverno refuses pods without it, with host paths or host namespaces, and with tag-only images (`kyverno test`).
- **I (secrets in manifests):** Control: secrets reach pods only through the Secrets Store CSI mount (read-only), required from staging upwards; secret-named plain variables fail rendering there (`IPB-ENV-003`); the migration hook reads its URL from the mount (`--db-file`).
- **T (an unreviewed or unsigned image):** Control: images by digest only (schema and Kyverno); `verify-images` checks the keyless cosign signature and CycloneDX attestation and refuses a pod without them in every namespace except those labelled `infrabyx.dev/env` = local, dev, test or preview, where it audits (owner answer #67(1), PL6-D-16). The environment comes from the namespace label, which a pod cannot set, and an unlabelled namespace is enforced.
- **S and I (lateral movement):** Control: a default-deny NetworkPolicy in and out, peers listed per deployment, DNS only by default.
- **Tampering with the environment rules:** Control: a seed profile in prod, dr or pre-prod and a Supabase host from staging up fail rendering (`IPB-ENV-001`, `IPB-ENV-002`; `@IPB-01-AT-12`).
- **Residual:** a cluster administrator who mislabels a staging or production namespace as a lower environment turns enforcement into audit; namespace labels belong to the cluster bootstrap and its review. The chart cannot see the cluster; a product could deploy without Kyverno installed, which the IPB-01 Terraform `kubernetes` module (session 3) is to install. `helm diff` is not run.

### 3.40 OpenTofu platform modules (built, PL6 session 3a, AWS; PL6-D-05)

`infra/terraform/modules/aws` provisions a product environment when a product applies it; nothing is applied from this repository.

- **I (data at rest or in state):** Control: one rotated multi-region CMK encrypts buckets, database, cache, logs, secrets, node volumes and images; secrets are created without values (the bootstrap writes them), so state holds no secret on AWS; the example stack documents a locked, encrypted remote backend (state is SECRET class) and encrypts state and plans on the client with AES-GCM, `enforced = true`, the key derived from a run-time passphrase or a KMS key provider (owner answers #71, #72; PL6-D-16), so a leaked state file or backend bucket does not reveal provider-generated secrets such as the Memorystore AUTH string (§3.41).
- **T and repudiation (evidence altered or deleted):** Control: the AUDIT and REGULATED buckets use Object Lock in compliance mode and replicate with their lock to the DR region; CONFIDENTIAL replicates without a lock (section 3.383); delete markers are not replicated; telemetry is locked for 180 days.
- **S and E (reaching or escalating in the environment):** Control: private subnets, a closed default security group, PostgreSQL and Redis reachable only from the VPC, TLS forced on both, IAM authentication, a private Kubernetes API by default, IMDSv2-only nodes, one IRSA role per service account scoped to its own subject, and break-glass off (MFA, SSM only) unless enabled.
- **Residency:** Control: any region other than ap-south-1 and ap-south-2 fails the plan without an ADR (IPB-01-36).
- **Residual:** provider lock files are not committed yet (exact version pins only); compliance-mode retention cannot be shortened once applied, so the defaults must be confirmed before a product applies them (#71).

### 3.41 OpenTofu platform modules on Azure and GCP (built, PL6 session 3b; PL6-D-06)

`infra/terraform/modules/azure` and `infra/terraform/modules/gcp` provision a product environment with the same contract as AWS when a product applies them; nothing is applied from this repository.

- **I (data at rest or in state):** Control: the platform key (HSM-backed, rotated) encrypts storage, PostgreSQL, the registry and, on GCP, Redis, the GKE secrets and the node disks; Azure nodes use encryption at host. No secret value is in state: Azure creates no secret, GCP creates secrets without versions. Residual: the Memorystore AUTH string is in state (state is SECRET class), and AKS etcd uses Azure's platform-managed key.
- **T and repudiation (evidence altered or deleted):** Control: the AUDIT, REGULATED and CONFIDENTIAL classes sit in their own geo-redundant accounts (Azure) or dual-region buckets (GCP), the first two with locked retention (section 3.383); telemetry is retained 180 days; on Azure, `CanNotDelete` locks keep the accounts, vaults and the PostgreSQL server from deletion by any client (PL6-D-07). Residual: Azure policies are created unlocked and stay so until the product's next apply sets `immutability_locked`; `lock_mode` reports `unlocked` meanwhile.
- **S and E (reaching or escalating in the environment):** Control: PostgreSQL and Redis on private addresses only with TLS required; Entra ID or IAM authentication (AUTH on Memorystore); vault and storage firewalls deny by default; private Kubernetes control planes by default, local accounts off on AKS, Workload Identity with one identity per service account scoped to its own subject and to this environment's secrets only; break-glass off, and time-bound on GCP when on.
- **Residency:** Control: regions other than centralindia/southindia (Azure) and asia-south1/asia-south2 (GCP) fail the plan without an ADR (IPB-01-36).
- **Residual:** as on AWS, lock files are not committed yet and the retention defaults must be confirmed before a product applies them (#71, #72).

### 3.42 `apps/reference` api and worker (built, PL6 session 4a; PL6-D-08)

The reference API (NestJS 11) and its worker on the platform packages; the template products copy. Flows: browser → api (session cookie or bearer) → IDENTITY (code exchange, token verification), AUTHZ (one check per route), the kernel (forced RLS, the ledger and the outbox in one transaction); worker → QUEUE consumers and the same health probes.

- **S (a forged or replayed session):** Control: the authorisation code flow uses PKCE S256 with a state kept in a short-lived HttpOnly cookie and checked at the callback; tokens are verified by the IDENTITY port on every request (Keycloak JWKS, or the fixture's per-process HMAC key, which exists only in local, dev, test and preview); MFA is asserted for the roles that require it (IPB-02-02). Residual: the session cookie lives as long as the access token with no refresh; the fixture IdP has no brute-force protection (Keycloak's own applies with the real adapter).
- **T (cross-site requests on the cookie session):** Control: `SameSite=Lax` and `HttpOnly`, `Secure` on https; every state-changing route is a JSON `POST` or `DELETE` under the authentication guard; CORS is not enabled. Residual: a product that enables CORS for a separate web origin must add a CSRF token or `SameSite=Strict`.
- **R:** Control: every write runs in `kernel.mutate` with its ledger entry and its outbox event in the same transaction; retraction is an R2 request decided by a checker (never the maker, never an agent); deletion ends in the locked verb, refused to agents in the kernel and denied in the Cerbos policy.
- **I (what an error or a probe reveals):** Control: problems carry a code, a title and a safe detail, never SQL, stack traces or hosts; `/health/ready` names ports and adapters only; security headers (`nosniff`, `DENY`, `no-referrer`, `no-store`, a `default-src 'none'` CSP) on every response; `x-powered-by` off.
- **D:** Control: Express's default body limit; list reads capped at 200 rows; health probes time out at 2 s and answer 503 fail-closed. Residual: no rate limit at the API (the ingress or the IdP applies one).
- **E:** Control: the tenant context comes only from verified claims (`TenantContextInterceptor`); AUTHZ decides per route with the principal's roles and the tenant attribute; a sandbox-tenant owner reading a demo greeting gets 404 under RLS (NN-01).
- **Residual:** the fixture personas have fixed ids and roles by design (seed tenants only, IPB-11-26); products must never enable `APP_FIXTURE_ADAPTERS` outside the four fixture environments (the env check refuses it).

### 3.43 The reference gate endpoints (built, PL6 session 4b; PL6-D-09)

New flows in `apps/reference/api`: published content read from the CMS tables; the hello Vidhi skill (greeting text to the LLM port, an R2 proposal to the approvals engine); the tenant export (snapshot → archive in STORAGE, signed by KMS, downloaded by a signed link); the trust mirror fed by the TRUST port and served at `/trust`.

- **S and T (an agent acting beyond a maker):** Control: the task runs under a delegated agent context (`AGT_VIDHI`); at the tenant's default L1 only read tools run and the runtime refuses writes; the post is an R2 request the agent makes and a checker decides, executed under the checker's identity; the kernel's locked-verb guard and the Cerbos deny for agents stay in force. Residual: none beyond IPB-03's.
- **I (what reaches the model):** Control: greetings are INTERNAL and sent as data under a system prompt that says so; the fixture never leaves the process. Residual: the reference calls the LLM port directly, so the gateway's scrubber, BYOK and cost caps do not apply until a product wires the gateway (PL6-D-09; #74).
- **I (the archive and its link):** Control: the archive is built by the export service in the tenant's context under forced RLS, written to STORAGE by class, signed with the KMS key (C-22), downloaded through a short-lived signed link that is ledgered; only an owner exports directly and an admin's request waits for the owner. Residual: the fixture signer's key and the per-process pseudonym key are not production material.
- **T (a forged trust document):** Control: the mirror records only events it has not seen, verifies digests against the feed, and the Trust Centre shows PUBLISHED, PUBLIC documents only; gated documents are counted, never linked. Residual: the fixture feed is static.
- **D:** Control: content and trust reads are cheap kernel reads under `no-store`; the export limits per principal (5 open, 20 a day) hold; the worker's sweep is capped at 100 jobs a pass.
- **Residual:** LLM, KMS and TRUST answer `IPB-PORT-001` above staging until a product wires them, and `/health/ready` reports the service `degraded` meanwhile.

### 3.44 The local stack on the real adapters, and the outbox relay (built, PL6 session 4c; PL6-D-10)

`pnpm dev:up` makes the stack's Keycloak, MinIO and Unleash ready for `apps/reference` and runs the api and worker on them; the worker's outbox relay hands committed events to the QUEUE.

- **S (the local realm and its secrets):** Control: the realm is applied by the connectors' own `applyRealm` (ES256, PKCE, back-channel logout, admin-only user attributes); the client secrets are generated by Keycloak and written only to `.env.local` (never committed, mode 0600); the seed personas' passwords go to `SEED_CREDENTIALS.md` (never committed) and are generated per run. Residual: local only; the in-memory seed vault keeps no hash list between runs.
- **T and I (plain HTTP in the stack):** Control: the adapters' egress refuses non-HTTPS except to loopback with the explicit flag, which the api sets only in the four fixture environments; the containers therefore use the host network and loopback ports, and no Compose service name is ever allowed. Residual: traffic between the containers and the services is plain on the loopback interface of the developer's machine or the CI runner.
- **E (the relay reading across tenants):** Control: the relay lists tenants as a service principal holding the read-only platform role and nothing else, and reads or marks each tenant's outbox only in that tenant's own context under forced RLS; every batch writes one ledger entry in the tenant; the job carries ids and the envelope only. Residual: the platform role lets the relay read every tenant's row in the platform-scope tables that admit `PLT_*` readers, more than the tenant list it needs; a reader role for product outboxes (#74) would narrow it.
- **D:** Control: batches of 100 rows per tenant and schema per pass; `skip locked` keeps two workers from blocking each other; the queue de-duplicates on the event id.

### 3.45 The reference worker on Temporal (built, PL6 session 4d; PL6-D-11)

The reference api and worker use the stack's Temporal for the durable timers of `@infrabyx/workflow` (approval reminders, escalation, expiry; Work Inbox escalation): the api starts one `ipbTimer` workflow per timer, the worker runs the `ipb-timers` task queue and fires each timer by id in its own tenant; the PostgreSQL poller reconciles.

- **I and D (payloads and ids at the engine):** Control: every payload passes the C-16 codec (`FieldEnvelope` with the KMS key `WORKFLOW_CODEC_KEY_ID`, AAD bound to the namespace); workflow ids are timer ids (`ipb-timer.<tenant>.<kind>.<ref>`, identifiers only, PL2-C-04) and the input is the id and an instant; the adapter refuses ids that read as personal data and task queues outside the prefix.
- **E (a fired timer acting in the wrong tenant):** Control: the activity parses the tenant from the timer id and fires through `WorkflowTimers.fire` in that tenant's service context under forced RLS; a timer that is not due, cancelled or already fired is a no-op; the handler re-checks the record it acts on.
- **T (plain gRPC in the local stack):** Control: the connection is plain only to the loopback address of the Compose stack; a deployment sets mTLS or an API key through `TemporalAuth` (Temporal Cloud takes INTERNAL inputs only, PL2-D-16).
- **D (Temporal down):** Control: the readiness probe reports WORKFLOW `degraded`, never `down`; timers still fire through the poller within a minute; the worker's Temporal loop logs and ends without taking the queue consumers with it.
- **Residual:** the local dev server keeps its state in memory, so timers started before a restart fire through the poller only; the deployed engine (session 6 onwards) is durable.
- **Supply chain (R1-D-60):** the SDK is `@temporalio/*` 1.25.0, whose `core-bridge` ships Rust `zip` 9.0.5. The four `zip` 8.5.1 findings of 1.24.0 (CVE-2026-115905, -115907, -115908, -115909) and their waivers are gone. The API image's body-parser 2.4.0 and multer 2.5.0, set by overrides, close CVE-2026-111181 and CVE-2026-113872 and their waivers.

### 3.46 The reference web app, a backend-for-frontend (built, PL6 session 5; PL6-D-12)

`apps/reference/web` is the browser's only origin: it proxies sign-in to the reference api and renders every page from server-side api calls that carry the person's session cookie.

- **S (session theft):** Control: the session is one HttpOnly, SameSite=Lax cookie set by the api through the web's proxy on the web origin (Secure on https); the browser never holds a token in script and never calls the api; the api verifies the token, its roles and the second factor on every call (IPB-02-AT-02).
- **T (cross-site requests):** Control: every POST goes to a route handler of the web that refuses another origin (Origin, or Sec-Fetch-Site) and answers 303 to a path of this origin only; the nonce CSP with `form-action 'self'` and `frame-ancestors 'none'`.
- **I (what the web passes on):** Control: the server-side calls forward the session cookie and nothing else; problems are shown by title and code, never a stack or a host; the export download is a short-lived signed link minted per click and ledgered (C-22), with the archive digest in a response header so the client can check the file.
- **E (the web as a confused deputy):** Control: the web holds no credential of its own and calls the api only as the person; the api's AUTHZ and maker-checker decide (the assistant drafts, a checker approves).
- **T and I (web to api in transit):** Control: `APP_API_URL` must be https except to loopback in local, dev, test and preview (IPB-SEC-018).
- **Residual:** the `pages/` route serves the product's default pack whether or not the pack is published (its pages still pass the CMS maker-checker); a product publishes its pack and resolves it by host.

### 3.47 The product scaffold and its CI registry (built, PL6 session 6b; PL6-D-14)

`scripts/scaffold-product.mjs` writes a new product repository from this one; the `scaffold` CI job installs it from a local npm registry that serves the packed platform tarballs.

- **T (a product built on unpinned or substituted code):** Control: every `@infrabyx/*` dependency is an exact version, the release-age rule and Renovate come with the template, and the OpenTofu modules are referenced at a fixed platform commit, never a branch (IPB-01-38).
- **I (a credential in the product repository):** Control: the product's `.npmrc` names the registry only; CI supplies the read token through `actions/setup-node`; `.gitignore` excludes `.env*` and `SEED_CREDENTIALS.md`.
- **S and T (the CI registry):** Control: it listens on loopback only inside one job, serves only the `@infrabyx` scope from tarballs packed in that job, with SHA-256 integrity in each packument; nothing it serves leaves the job.
- **Residual:** the scaffold copies the reference apps' fixture adapters and seed personas, which run only in local, dev, test and preview (PL1-D-06); a product wires its real adapters before staging. The template does not yet carry the git hooks (gitleaks, the env and credential guard, commitlint) or the secret-scanning job; the product copies them from this repository on day one.

### 3.48 The outbox relay as a service reader (built, R1 item 1; R1-D-01)

`OutboxRelay` in `@infrabyx/tenancy` relays module outboxes to the QUEUE as `SVC_OUTBOX_RELAY`, the one service reader that also writes.

- **E (the relay reading or changing more than its outboxes):** Control: its database role starts with no grant; `tenancy.register_outbox()` grants select of the relayed columns and update of `dispatched_at` and `attempts` on one registered `<schema>.outbox`, and `audit/0002` the ledger append; any other table or column is refused by PostgreSQL (`42501`, proven in the integration tests). The kernel admits only `<schema>.outbox.dispatch` for this reader, in a tenant context.
- **T (marking another tenant's events dispatched):** Control: there is no platform-scope update policy; every update runs in the row's own tenant context under the outbox's tenant policy, so a batch can only touch its tenant's rows.
- **R (an unrecorded relay):** Control: the cross-tenant discovery read is ledgered per tenant (`platform.service_read`), and each batch writes `<schema>.outbox.dispatch` in its tenant's ledger in the same transaction.
- **S (registering a table that is not an outbox):** Control: `register_outbox` is executable by `app_migrate` only, validates the schema name, the columns and forced RLS, and grants on that schema's `outbox` table only.
- **Residual:** the event envelope is read by the relay (it must be, to deliver it); envelopes carry no secrets by the IPB-10 event contract.
- **E (the read-only role writing through the relay role; found by Udofin, PR-UDF-016):** `tenancy/0003` granted `svc_outbox_relay` to `app_ro` and `app_rw` with the default INHERIT, so both held its writes (the ledger append, `dispatched_at` and `attempts`) without switching. Control: `tenancy/0004` revokes it from `app_ro` and makes every `svc_*` membership of `app_rw` and `app_ro` INHERIT FALSE, SET TRUE; `app_ro` and `app_rw` are NOINHERIT, so later grants default the same (R1-D-11). The integration test proves a login holding only `app_ro` is refused every write and the switch to `svc_outbox_relay` (42501), and that no role reachable from a read-only or auditor role holds a write privilege.
- **D (events that never leave their table; PR-LDC-35, R1-D-112):** registration was opt-in per module, and none of the 15 platform outboxes was registered, so their events were never relayed. Control: each package's own migration registers its outbox (the same column grants and discovery policy as above, nothing wider); `ipb-check` fails a package that creates an outbox without registering it; the reference API suite checks the registered list equals every outbox table. Rows written before the fix are relayed on the first pass after migration; consumers are idempotent on the event id.

### 3.49 The visual block editor (built, R1 item 2; PR-038, R1-D-02)

The Studio page editor edits a page's blocks through forms (`@infrabyx/ui/studio` `BlockEditor` and `blockHandlers`, with the block forms and the rich text codec from `@infrabyx/cms` `BLOCK_EDITOR`). It is a new way into the same save: every operation becomes one `CmsStudio.saveDraft` call.

- **T (markup or script through rich text):** Control: the editor's text is turned into portable text, never HTML, and `sanitisePortableText` runs on the result, then again at save and at render (IPB-04-15); link targets go through `safeHref`, so a `javascript:` or other non-allow-listed link is dropped (unit-tested). Escapes only change how text reads, not what it may contain.
- **T (a block outside the library or a hand-made body):** Control: `saveDraft` parses the whole body against the block schemas as before (`IPB-CMS-001`), so a posted field the form did not offer, a block of an unknown type or a second hero is refused; the JSON fallback for blocks without a form has the same check.
- **T (two editors overwriting each other's blocks by position):** Control: every block form carries the revision it was rendered from; the handler refuses a post against an older revision.
- **E (editing without the right role, or on a deleted item):** Control: the handler only calls the CMS service, which checks the editor roles and platform scope on every save; the console's AUTHZ gate covers the new action like the section's other actions; a deleted item shows no editor.
- **R:** every operation is a new immutable revision with a summary (`Block moved (block 2)`) and the save's ledger entry; approvals are voided as for any edit.
- **Residual:** none new; the editor reuses the save path, its checks and its audit.

### 3.50 The Ecosystem inbox (built, R1 G2; R1-D-15)

`EcosystemInbox` in `@infrabyx/tenancy` stores inbound Ecosystem events in the consuming module's `eco_inbox` before processing (`tenancy.create_ecosystem_inbox`, migration `tenancy/0006`) and processes them in `seq` order per subject.

- **T and R (a replayed or doubled event acting twice):** Control: the event is stored first, unique by `(tenant, source, id)` and by `(tenant, type, business key)`; a duplicate of either is acknowledged and never handed to the handler; an event at or below the subject's position is skipped; every receive, step, failure, break and repositioning is ledgered in the same transaction.
- **T (out-of-order events applied in the wrong order):** Control: an event ahead of the next `seq` is parked, never processed early; after 15 minutes the product's replay fetches the gap, and a gap still open becomes a break the product raises as `ReconciliationBreakRaised`; only an operator's `setPosition` from the owner's snapshot reopens the subject.
- **S (a sandbox event in production):** Control: an event whose `environment` differs from the inbox's is refused (`IPB-API-005`), as is an envelope that does not validate (consent or legal basis with personal data included).
- **I and E (one tenant's events seen or changed by another):** Control: both tables have forced row-level security by the consuming tenant; `app_rw` may select, insert and update, never delete; the function that creates them is executable by `app_migrate` only and validates the schema name.
- **D (a failing handler blocking a subject):** Control: the handler's transaction rolls back; the attempt is counted in its own transaction; after `maxAttempts` (5) the event is `failed` and the subject waits for an operator instead of retrying without end.
- **Residual:** signature verification of the inbound delivery (Standard Webhooks, RFC 9421) happens before `receive`, in the product's gateway; the detached JWS of regulated messages is G5. Inbox rows are kept until the product decides their retention (no purge is built; retention is the owner's).

### 3.51 JWS for regulated messages (built, R1 G5; R1-D-08, R1-D-17)

`signRegulatedMessage` and `verifyRegulatedMessage` in `@infrabyx/crypto` sign and check the detached JWS that Ecosystem Spec §3.6 stores with each regulated message (`isRegulatedMessage` in `@infrabyx/contracts/events` names them).

- **S and T (a forged or altered regulated message):** Control: ES256 only, through an allow-list that refuses `none`, every `HS*` and every other algorithm; the signature covers the JCS form of the whole CloudEvent; the key is in KMS and named by `kid`; a DER signature, an attached payload or non-canonical base64url is refused.
- **S (algorithm or key confusion through the header):** Control: the protected header must hold exactly `alg`, `kid`, `typ`, `iat` and `jti`; `b64`, `crit`, `jku`, `jwk`, `x5u`, `x5c` and any other member are refused; keys come only from the verifier's own key ring, never from the message, and the ring takes EC P-256 keys only.
- **R and T (a replayed message):** Control: `iat` must lie within five minutes back and one minute ahead, and a `jti` is accepted once (the replay store); a message that fails any other check never claims its `jti`, so a forgery cannot block the real one.
- **D (a key rotation dropping messages):** Control: the key ring holds the current and the previous key, each with its validity window; messages signed during the overlap verify with either.
- **Residual:** `MemoryReplayStore` is per process; a product with several verifier instances backs `ReplayStore` with shared storage, or relies on the Ecosystem inbox's `(source, id)` uniqueness as the durable second line. RFC 9421 transport signatures are the product gateway's.

### 3.52 Scheduled per-tenant jobs (built, PR-UDF-013; R1-D-12)

`TenantSweep` in `@infrabyx/tenancy` lists the tenants for a product's scheduled jobs, and `AuditSweep` in `@infrabyx/audit` runs the IPB-02-51 ledger jobs (weekly verification, daily anchor) for each.

- **I and E (a job seeing more than its tenant):** Control: the list is a `SVC_TENANT_SWEEP` read whose database role selects only `id` and `status` of `tenancy.tenant` (anything else is 42501, tested); each job then runs in its tenant's own context under RLS, as the job's service principal, and sees only that tenant's rows (tested: one tenant visible per run).
- **R (an unrecorded sweep):** Control: the list read is ledgered in every tenant it lists (`platform.service_read`); the job's own writes are ledgered under its principal; a break found by verification is ledgered and raises `LedgerChainBroken`, as for one tenant.
- **E (a job holding reader rights or reader limits):** Control: the reader and the job principal are separate; a context holding a service-reader role is read-only in the kernel, so the job runs as `svc_tenant_job` (or the product's own principal), never as the reader; the reader's role is switch-only (R1-D-11).
- **D (one tenant blocking the rest):** Control: a tenant's failure is reported by its error code and the sweep continues.
- **Residual:** scheduling, retries and alerting on `broken` or `failed` are the product worker's (`docs/product-guide.md` §7c).

### 3.53 Customer sign-in: one-time codes and DPoP (built, #84; R1-D-18, R1-D-19)

`CustomerIdentityPort` signs in end users who are not staff, in a customer realm (Keycloak, with the `ipb-customer-otp` extension) or organisation (Zitadel) per product. Codes go out through NOTIFY; sessions are bound to a per-device ES256 key by DPoP and checked by `verifyDpopProof`.

- **S (guessing or brute-forcing a code):** Control: six digits from a CSPRNG, 300 s, 5 tries per code; at most 10 codes per 10 minutes per account, 30 s apart; back-off after 5 consecutive wrong codes and a 15-minute lockout after 10, decided before the IdP is called; Keycloak's brute-force protection behind it. The extension compares in constant time and consumes the challenge on success.
- **S (a stolen access or refresh token):** Control: requests need `Authorization: DPoP` and a proof with `ath` by an active device key of the token's user (and on Keycloak the key in `cnf.jkt`); a refresh needs a proof by the device's key and the current refresh token; a current refresh token with another key revokes the device; a used refresh token is dead (Keycloak rotation without reuse, Zitadel rotation, and the platform's compare-and-set).
- **S and T (forged or replayed proofs):** Control: ES256 only; strict header, key and claim shapes; `htm`, `htu` and `ath` bound; `iat` within 60 s back and 30 s ahead; each `jti` claimed once per key in a replay store shared by replicas (`RedisReplayStore`), only after the proof verifies.
- **D and S (the replay store's own Redis, PR-UDF-032, R1-D-47):** `RedisReplayStore.fromUrl` opens the platform's ioredis connection to the product's Redis or Valkey (`rediss://` with TLS above development; AUTH token from SECRETS, never in the URL there). Control: commands are not queued while disconnected and time out (2 s by default), so an outage makes `claim` throw and the proof is refused, never accepted; keys are the SHA-256 of the `jti` under a prefix, with the proof's TTL. Residual: a Redis outage stops customer sign-in and refresh until it is back; a flushed or failed-over Redis without persistence forgets claims, so a proof captured in the last 60 s could be replayed once (bounded by the `iat` window and `ath`).
- **S and E (taking over an account by changing its login, PR-UDF-034, R1-D-51):** Control: a change needs a signed-in device key, a code sent to the current login (which must be this account's) and one sent to the new login (which must be nobody's); both are six digits from the CSPRNG, kept only as salted SHA-256 digests with the new login's digest, never the codes or the new login; the confirmation must come from the same key, within the code lifetime, under the sign-in guard's attempt limits; a login-change challenge can never be used as a sign-in code. The change and a retirement are ledgered by the account's hash only. Retiring signs every device out and forgets it, disables the account at the IdP and frees the login, so a recycled number reaches a new, empty account. Residual: a DB reader could brute-force a stored digest (10^6 codes) within the code's 5-minute life; the database is CONFIDENTIAL and readable only by the API's roles.
- **S (a recycled login resolved to the account it was retired from, R1-D-166, R1-D-167):** Zitadel's user search is eventually consistent, so just after a retirement or a login change it can still list the old account under the login. Control: the Zitadel customer adapter uses a search hit only after `GET /v2/users/{id}`, which brings Zitadel's user projection up to date before reading, shows that account active with the login's username now; a stale hit is skipped, and an account not yet in the search is found by its own id. A code is therefore never issued for a retired or moved account, and a lookup Zitadel cannot confirm fails rather than guesses. Keycloak reads its database directly and is not affected. Residual: Zitadel only logs a failed projection trigger, so the read-your-writes property is Zitadel's behaviour, not a documented contract [VERIFY]; a contract case pins the search to its pre-retirement answer on every run.
- **D (a new account's first code refused while Zitadel's projection catches up, R1-D-171, R1-D-172):** Zitadel's session API checks the user against its user projection as it is, so a session for an account created or changed a moment ago can be refused as not found. Control: the adapter reads a new account by id (`GET /v2/users/{id}`, which brings the projection up to date) before its first session, and on a 404 from `POST /v2/sessions` reads the account by id once and tries once more; a second refusal stays `IPB-PORT-002`, and no account is created or chosen on a guess. **Residual:** if Zitadel's own trigger fails, the sign-in fails as unavailable and the customer tries again.
- **S (a code phished to another device):** Control: the code is bound to the key that asked for it; another key's proof at `verifyChallenge` is refused.
- **E (a customer factor satisfying a staff check):** Control: customer realms and organisations are separate from staff realms, with their own issuer and audience; customer tokens carry product roles only (staff roles are refused) and never count as MFA (IPB-02-02); the realm has no `amr` mapper.
- **I (codes or logins leaking):** Control: the IdP keeps only a SHA-256 of `<challenge>:<code>` (Keycloak) or its own hashed code (Zitadel); the code reaches the product API over TLS from the authenticated client call and leaves only through NOTIFY's `sendOneTimeCode`, which stores `[redacted]` and never the address; the platform's tables hold no code, no login (accounts by IdP id, hashed in the guard) and refresh tokens only as SHA-256; ledger entries carry no codes. The extension refuses public clients and clients not marked `ipb.customer.otp`, so only the product API, with its secret, can ask for a code.
- **I and E (one tenant's customers seen by another):** Control: accounts are per tenant (usernames derived from the tenant and the login); `connectors/0004` has forced RLS by tenant, select, insert and update for `app_rw`, and delete only under the retention floors of `connectors/0005`.
- **R:** every guard decision, challenge, attempt, device creation, refresh and revocation is ledgered.
- **I (sign-in state kept longer than needed; owner answer #86, R1-D-23):** Control: a per-tenant job deletes challenges 24 h after expiry, guard rows once their lockout window has ended, and devices 12 months after last use, each period a setting. Unbinding a device or closing the account deletes devices at once. Restrictive delete policies (`connectors/0005`) keep floors below the settings, so no caller can delete a live challenge, an active lock or a device in use. Every deletion is ledgered.
- **D (code flooding or lockout of a victim):** Control: the per-account limits cap SMS cost and annoyance; a lockout is timed (15 minutes), never permanent; the product's edge limits per IP (IPB-02 §02.4.6.2) sit in front.
- **Residual:** Zitadel does not bind tokens to the key, so a Zitadel access token is bearer at the IdP until it expires (300 s) and its refresh token survives the platform's sign-out at the IdP; both are refused by the platform. Keycloak's 1-second quick-login check can lock a customer for 60 s after two very fast tries. The image is built on the upstream Keycloak 26.8.1-1 rebuild (pinned 30 Oct 2026, once 7 days old), which clears CVE-2026-114406; five base findings remain waived until 20 Nov 2026 (`infra/docker/trivyignore.yaml`: two in UBI 9's OpenJDK and two in its `sqlite-libs`, none with a fixed build yet, one in Keycloak's Guava jar), extended by the owner (OWNER-QUESTIONS #93, R1-D-36) with a re-scan on 6 Nov and a fixed image pinned once 7 days old. Exposure is low: outbound TLS only to configured brokers, no untrusted fonts rendered, no Guava data deserialised from requests. Retention of the sign-in tables is the owner's (OWNER-QUESTIONS #86).
- **Accepted risk (owner, 7 Nov 2026; OWNER-QUESTIONS #124, R1-D-109): CVE-2026-91403** (OpenJDK eMudhra distrust in the UBI 9 base of the Keycloak image; Red Hat `will_not_fix`, so no Keycloak image will clear it). Compensating controls: the IdP makes outbound TLS calls only to configured identity brokers; it renders no untrusted fonts; it deserialises no Guava data from requests. Waived to 15 Jan 2027 with the five others (owner, 9 Dec 2026, #253 option (a), R1-D-402); before then the 15 Dec re-scan reports which product identity brokers, if any, chain to eMudhra, so that on 15 Jan the owner weighs a standing accepted risk with a quarterly review against removing the eMudhra roots from the platform image's trust store; the three other base findings (CVE-2026-119373, CVE-2026-119586 in `sqlite-libs`; CVE-2026-102554 in Guava 33.6.0) and CVE-2026-119374 and 119379 now run to 15 Jan 2027 (owner, 8 Dec 2026, #252, R1-D-399) and never past it without the owner's yes. Reviewed at every re-scan (next 15 Dec); the waiver for CVE-2026-102554 goes as soon as a Keycloak image carries Guava 33.7.2. **CVE-2026-136270** (glibc AT_SECURE privilege escalation through `OUTPUT_CHARSET`, HIGH, 11 Dec 2026): fixed by Red Hat in 2.34-290.el9_9.2 but in no Keycloak image yet; not reachable as shipped (one JVM as UID 1000, no setuid program run, `no-new-privileges` in Compose and `allowPrivilegeEscalation: false` in the chart); waived to 10 Jan 2027 under the standing 30-day rule (R1-D-434) and removed with the first fixed Keycloak image once 7 days old. **Fixed 21 Dec 2026 (R1-D-519):** the move to Keycloak 26.8.2-5 clears CVE-2026-136270, and its waiver is removed. **31 Dec 2026 (R1-D-810):** the waiver goes on until 31 March 2027. Red Hat's list of trusted certificates with the fix is in the image; only the Java package stays reported.

### 3.54 The `KYC` and `VIDEO_MEET` ports (interfaces and fakes, PR-FBX-01; R1-D-21)

The interfaces and their contract cases, with in-memory fakes. No adapter yet (OWNER-QUESTIONS #87, #88), so no data leaves a product through these ports today.

- **I (identity data leaking through the port):** Control: every KYC request schema is REGULATED; adapters must be `IN`; files move as STORAGE references with SHA-256, never inline; results never carry an Aadhaar number (last four digits only).
- **I (a V-CIP recording kept by the vendor or in a shared bucket):** Control: a CONFIDENTIAL or REGULATED room must declare `providerRetention: "none"` and a recording target (the schema refuses otherwise); `fetchRecording` returns a hash manifest, never media; per-tenant target routing is deferred (#83), so V-CIP stays off.
- **S (a V-CIP call from outside India or from an untrusted network):** Control: `joinToken` refuses (`IPB-SEC-002`) a country outside `participantCountries`, an anonymised origin, an official outside `officialNetworks`, and a participant in another role; the origin comes from the product's GEO check.
- **T and R (a forged vendor event or an altered recording):** Control: webhooks are triggers only; the session or room is read back from the vendor; the manifest lists every artefact by SHA-256 with its own hash, and the product ledgers it.
- **Residual:** the cases prove the contract on the fakes only; each adapter must pass them on its vendor sandbox before routing selects it.

### 3.55 The Digio KYC adapter (`digio-kyc`, built behind a flag; R1-D-24)

DigiLocker documents and Aadhaar Offline e-KYC through Digio's KYC API. Off (`int.kyc.digio.enabled`) and `unproven` (#147) until the owner's account exists; V-CIP through Digio waits for #90.

- **I (identity documents sent or kept where they should not be):** Control: the adapter is `IN` and REGULATED; files are read from STORAGE and checked against their SHA-256 before upload; downloaded files are written REGULATED under the call's tenant, so a pull without a tenant is refused; nothing goes to Digio while the flag is off.
- **I (the Aadhaar number leaving the vendor):** Control: results carry the last four digits only; a reply carrying a twelve-digit run is refused as a vendor error.
- **S and R (a consent session reused, or used for another customer):** Control: a session is claimed once in a replay store, and only after Digio reports it complete. The product binds the session id to its customer when it creates the KYC request.
- **S (credentials):** Control: HTTP Basic with the client id and secret from SECRETS; egress allows Digio's host only; 401 and 403 surface as credential errors, not retries.
- **Residual:** the vendor facts are checked on a stub only until the sandbox leg runs (#147).

### 3.56 Statutory audit capture (`audit/0003`; PR-FBX-10 item 2, R1-D-25)

PostgreSQL captures every insert, update and delete on registered books-of-account tables, with values and context, in a per-tenant hash chain the daily anchor signs.

- **T and R (a change to the books that leaves no trace):** Control: row triggers enabled ALWAYS on every registered table, TRUNCATE refused, and the capture written by a SECURITY DEFINER function whose owner role nobody holds. Event triggers refuse dropping or disabling any part. The chain, the head and `capture_problems()` are verified daily, and the anchor signs the head.
- **T (the captured history edited):** Control: update, delete and truncate on `audit.capture` are refused always, for every role. A superuser who first disables the guard leaves a chain break and a reported problem.
- **I (captured values are copies of REGULATED data):** Control: `audit.capture` has forced RLS by tenant (read only), its value columns are classed REGULATED, and columns encrypted by field crypto stay ciphertext in the copy. The rows are kept as the ledger is.
- **E (the capture writer misused):** Control: `capture_writer` is NOLOGIN, NOINHERIT and granted to no role; the read-only-role check covers it. The capture function takes no argument and writes only what the trigger sees.
- **D (a capture failure blocks the books):** Control: settings that do not fit a column are recorded as absent rather than refusing the write; a row without `tenant_id` is refused, which registration prevents.
- **Residual:** superuser access to PostgreSQL, as for the ledger; event triggers do not fire in replica mode, so DDL done there is caught by the next daily verification instead.

### 3.57 Branch context (`tenancy/0007`, `audit/0004`; PR-FBX-10 item 1, R1-D-26)

Products scope rows by branch within a tenant through `tenancy.branch_allowed()` and the kernel's branch settings.

- **E (a user reads or writes another branch's rows):** Control: the policy's branch condition denies by default; the branches come only from the verified context, the kernel sets them, and a callback cannot change them. A comma cannot appear in an id, so a list cannot be widened.
- **E (head-office scope granted by accident):** Control: `allBranches` is an explicit flag in the context, never inferred from an empty list (an empty list sees nothing).
- **R (which branch a change was made in):** Control: the ledger entry and the statutory capture record the branch; the ledger chain covers it.
- **T (an exported audit trail that cannot be re-verified):** Control: `REF-EXPORT-1.3` exports `branch_id`, and the offline verifier hashes it only when set, exactly as the ledger chain does.
- **Residual:** branch scoping is as strong as the product's policies; `rls-lint` checks the tenant condition, not the branch one. Tenant isolation is unchanged.

### 3.58 Inbound idempotency (`tenancy/0008`; PR-FBX-10 item 4, R1-D-27)

Product APIs store each POST and PATCH response under the client's key for 24 hours and replay it for an identical retry.

- **T (a replay used to get another request's response):** Control: a replay must match the stored route and the canonical request hash, else 409; keys are per tenant under forced RLS.
- **I (stored responses):** Control: response bodies are classed REGULATED, readable only in their tenant, and deleted after the TTL (only expired rows can be deleted).
- **D (duplicate work under concurrency):** Control: one request per key at a time (advisory lock, 409 IPB-API-011); the key commits with the change.
- **I and S (one principal served another's response; PR-UDF-033 (2), R1-D-48):** every borrower of a product shares its tenant. Control: a key belongs to the principal that first stored it (`tenancy/0015`), and another principal presenting it is refused with 409 (IPB-PORT-004). The interceptor also hashes the route's parameters, so one key cannot replay across two resources of one route (PR-FBX-21 (2)).
- **T and E (joined mutations; PR-UDF-033 (1), PR-FBX-21 (1), R1-D-48):** `kernel.ambient` lets a service's `mutate` run in the handler's transaction. Control: a joined call must have the ambient call's tenant, principal, scope and break-glass grant, and run as the app role. Each runs in a kernel savepoint with its own `app.*` settings and its own ledger check; a failure rolls back only its writes. Joined calls run one at a time. Reads join only with `joinReads` (§3.133), and a joined read stays read-only. Residual: rows written before `tenancy/0015` have no principal and keep the per-tenant check until they expire (24 hours).
- **Residual:** a client that reuses a key after expiry starts a new request, as IPB-10 intends.

### 3.59 Break-glass visible to the tenant (`tenancy/0009`; PR-FBX-10 item 3, R1-D-28)

Each tenant sees every break-glass grant used on its data, and is notified on first use.

- **R (staff access to a tenant's data unknown to the tenant):** Control: the kernel records each use of a grant in the tenant before the transaction runs, for reads as for writes; the tenant reads the record (who asked, who approved, why, until when, how often); a notice event is raised once per grant.
- **T (the record hidden or altered):** Control: the application role can only read it; writes go through two SECURITY DEFINER functions that act on the transaction's own tenant and an active grant only.
- **I (the grant's reason shown to the tenant):** Control: by design, the reason for touching the tenant's data is the tenant's to see; it is CONFIDENTIAL and readable only in that tenant.
- **Residual:** a use is recorded when the kernel runs; direct database access by a superuser is outside it, as for the ledger.

### 3.60 External read role (`tenancy/0010`; PR-FBX-10 item 5, R1-D-29)

A named external grantee (statutory auditor, inspector) reads one tenant's data under one grant, as the SELECT-only `app_external` role.

- **E (an external grantee reading or changing more than granted):** Control: the role holds SELECT only and belongs to no role (rls-lint `external-read`); the kernel runs its reads read-only, as that role, only for an active grant that is the principal's own and in the tenant; every table it can read has forced RLS and a RESTRICTIVE policy calling `tenancy.external_allows`, which limits rows to the grant's entities, branches and period whatever the table's other policies; columns are the product's explicit grants.
- **S (a grant used by someone else or in another tenant):** Control: the grant row must match the context's grant id, principal and tenant on every transaction (`IPB-TRUST-003`).
- **E (a grant created or widened by one person):** Control: a second ORG_OWNER or ORG_ADMIN approves it (`IPB-TRUST-005` on self-approval); 90 days at most; revocation takes effect on the next transaction.
- **R (an unrecorded read):** Control: the kernel accepts an external principal's transaction only from `ExternalReads`, which ledgers each read (grant, table, row count), empty ones too, before it returns the rows.
- **Residual:** the ledger names the table and row count, not the query text; a product's restrictive policy must cover the right columns (entity, branch, date) for each table it opens, which rls-lint checks for presence, not meaning.

### 3.61 Saved table views and the shell's search (`config/0002`, `ui`; PR-FBX-09, R1-D-32)

People save a table's filters, sort and columns for themselves or share them; the command palette searches what they may open.

- **I (a personal view or layout read by someone else):** Control: forced RLS on `app.actor_id` keeps personal views and table layouts to their owner, in their tenant; `SavedViews` returns a shared view only to its audience (the team ids the product vouches for, the named tenant roles, or the tenant), and a view the caller cannot see answers 404.
- **T (a shared view changed by its audience):** Control: only the owner edits or deletes a view, and an ORG_ADMIN or ORG_OWNER a roles or tenant one, in the service and in the update and delete policies; ownership never moves; updates carry the version read (409 on a stale one); every change, including a replaced default, is ledgered.
- **E (sharing wider than allowed):** Control: roles and tenant views, and the tenant default, need ORG_ADMIN or ORG_OWNER; a team view needs membership; platform, agent and service roles are never an audience; `ux.tables.saved_views_shared` off refuses and hides shared views; agents and platform-scope contexts are refused.
- **I (identifiers in search or stored filters):** Control: `searchRefusal` (`contracts`) refuses Aadhaar (any twelve digits, a Verhoeff VID), Luhn-valid card numbers and PANs in the browser, before any search provider runs, and in every saved filter value and view name; refusals and the palette's analytics event carry the pattern class only; the query goes by POST, never in a URL, and a refused one is not written back into the page.
- **I (search results beyond the caller's rights):** Control: each `SearchProvider` trims at query time; a failing provider's error is dropped (it may echo the query) and only its id is reported.
- **Residual:** shared views are visible to any tenant session at the database level (the audience trim is in `SavedViews`), and team membership is the product's claim; a view's name and filters are CONFIDENTIAL text a person chose, kept until they or an administrator delete it.

### 3.16 Cross-tenant service readers (owner answer #22, PL3-D-21)

Background workers that must find due work across tenants (the workflow timer poller, the NOTIFY dispatcher, the one-click unsubscribe link, the export sweep) read through `ServiceReader` in `@infrabyx/tenancy` as one of the `SVC_` roles in `SERVICE_READER_ROLES` (`contracts/roles`).

- **E:** a background identity reading or changing more than it needs. Control: each role maps to its own database role (`svc_scheduler`, `svc_notify_dispatch`, `svc_notify_unsubscribe`, `svc_export_sweep`, `svc_ai_run_sweep`, `svc_ai_index_sweep`, `svc_vidhi_sched`, `svc_tenant_sweep`, created by the owning package's migration), granted `SELECT` on the named columns of its tables only and nothing else (one table each, except `svc_export_sweep`: jobs, archives and the deletion marker, ids and times only, under platform-scope read policies limited `to` that role; PL3-D-25); the kernel runs a platform-scope read as that role (`SET LOCAL ROLE`), so a query on any other table or column fails with `42501`, and forced RLS still applies.
- **E:** a reader approving, writing or impersonating. Control: the kernel refuses every mutation by a reader except the ledger entry recording its own read, in a tenant context (`IPB-SEC-005`); its context must be a service principal with exactly one reader role, no `PLT_*` role, no `act` and no break-glass; a token claiming a reader role is refused (`contextFromClaims`), so readers exist only in-process.
- **R:** an unrecorded cross-tenant read. Control: the query must select `tenant_id`; each read that returned rows writes one `platform.service_read` ledger entry in every tenant it touched (actor = the reader principal, resource = the table) and calls the operational `onServiceRead` hook with the row count per tenant. An empty read returns no tenant data and writes nothing.
- **Residual:** the platform-scope RLS read policies on these tables still admit PLT\_\* principals (people, under IPB-02-11), as before.
- **E (inherited reader privileges, PR-UDF-016):** until `tenancy/0004` every `svc_*` role was inherited by `app_ro` and `app_rw`, so their column grants and platform-scope policies applied without the kernel switching roles. Control: the memberships are switch-only (INHERIT FALSE, SET TRUE) and the two roles NOINHERIT, so a reader's grants apply only inside the kernel's `SET LOCAL ROLE` (R1-D-11).

## 4. Ports

Each row: the main threats for the port, its controls, the class ceiling and the state. Adapters are the reference and the alternative kept green (plan §6).

| Port                   | Adapters                                                                                                                | Max class                                                                             | Main threats (STRIDE)                                                                                                                                                                                                                                                                                                                                                   | Controls                                                                                                                                                                                                       | State                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SECRETS                | `aws-sm`, `vault` (OpenBao)                                                                                             | SECRET                                                                                | **I** value in logs, spans or errors; **T** stale or wrong version served; **D** store down; **E** over-broad access                                                                                                                                                                                                                                                    | Values in memory only, 15-min cache, never older than 24 h; fetch failure after expiry makes the pod not-ready; scrubber assertion in contract tests; platform CMK (C-18); OIDC, no stored keys (§6.1)         | Built (session 3): `CachedSecrets`, CMK required, India regions only, prefix-bound paths (PL2-D-46)                                                                                                                                                                                                                                                                                    |
| KMS                    | `aws-kms`, `vault-transit`                                                                                              | SECRET                                                                                | **T/S** wrong AAD or signature accepted; **I** plaintext fallback on outage; **E** tenant key deleted early                                                                                                                                                                                                                                                             | AAD bound to `{tenant_id, purpose}` (C-14); fail closed `IPB-KMS-001`, no plaintext fallback; deletion ≥ 30 days after R5 maker-checker, refused under legal hold (C-15)                                       | Built (session 3): AAD as encryption context, fail closed `IPB-KMS-001`, 30-day deletion only; Transit cannot schedule deletion (PL2-D-47)                                                                                                                                                                                                                                             |
| OBSERVABILITY          | `otel` (two exporter profiles)                                                                                          | INTERNAL                                                                              | **I** REGULATED data or raw IDs exported; **I** vendor intake key leaked; **D** exporter outage blocks callers                                                                                                                                                                                                                                                          | X-09; GenAI content capture locked off; `otlp-direct` headers from SECRETS; HTTPS unless local; exporter failures never reach the caller (PL2-D-38)                                                            | Built (session 2)                                                                                                                                                                                                                                                                                                                                                                      |
| FEATURE_FLAG           | `unleash`, `config-db`                                                                                                  | INTERNAL                                                                              | **E** ungoverned flag change; **I** raw tenant IDs in contexts; **D** provider down                                                                                                                                                                                                                                                                                     | Writes through `FlagAdmin`; contexts must be C-21 hashes (`IPB-PORT-003`); staleness bound then snapshot then safe state (X-10, PL2-D-39); admin token from SECRETS                                            | Built (session 2)                                                                                                                                                                                                                                                                                                                                                                      |
| IDENTITY               | `keycloak`, `zitadel`; customers: `keycloak-customer`, `zitadel-customer`                                               | CONFIDENTIAL                                                                          | **S** forged or replayed token, algorithm confusion; **E** missing MFA for privileged roles; **R** sessions survive de-provisioning                                                                                                                                                                                                                                     | C-11 verification rules (allow-list per issuer, no `none`/`HS*`, `kid` required, header refusals, ±60 s skew); ES256 signing (C-12); MFA by role (IPB-02-02); back-channel logout and SCIM deactivation ≤ 60 s | Built (session 4): shared ES256 verifier; MFA guard `IPB-SEC-001`; revocation store refreshed ≤ 15 s (PL2-D-53); Keycloak required actions force password change and MFA enrolment (PL2-D-54); Zitadel forces MFA for all users (PL2-D-56); impersonation off (PL2-D-55). Customer sign-in (§3.53): one-time codes through NOTIFY, DPoP-bound sessions, the `auth.otp` guard (R1-D-19) |
| AUTHZ                  | `cerbos`, `openfga`                                                                                                     | CONFIDENTIAL                                                                          | **E** allow on PDP outage; **E** agents approving; **I** cross-product disclosure                                                                                                                                                                                                                                                                                       | Deny on PDP down (`IPB-AUTHZ-001`); allow cache ≤ 5 s; agent denials (X-14); `product_scope` bounds with no disclosure (IPB-02-11); parity table across adapters                                               | Built (session 4): platform policy pack in the package with one decision table both engines pass (PL2-D-51); OpenFGA holds no tuples (PL2-D-52); OpenFGA over its HTTP API without the SDK, so no `axios` (R1-D-09)                                                                                                                                                                    |
| STORAGE                | `s3`, `minio`                                                                                                           | SECRET                                                                                | **T** retained objects deleted; **I** long-lived or misused presigned URLs; **I** cross-tenant keys                                                                                                                                                                                                                                                                     | Object Lock compliance mode (PL1-D-06); presign ≤ 300 s bound to method and content type (IPB-02-15); SSE-KMS (C-17, tenant CMK per C-15); tenant-prefixed keys                                                | Built (session 5): retention enforced in the adapter (PL2-D-57); tenant CMK per object (C-17); `minio` unproven until its server leg runs (PL2-D-61)                                                                                                                                                                                                                                   |
| QUEUE                  | `bullmq`, `pg-boss`                                                                                                     | INTERNAL                                                                              | **I** sensitive payloads on the queue; **T** duplicate processing                                                                                                                                                                                                                                                                                                       | Router refuses payloads above INTERNAL (IDs only); idempotent consumers; explicit job IDs (PL2-D-28); DLQ and replay ledgered                                                                                  | Built (session 5): flat INTERNAL payloads checked before I/O; pg-boss role has DML and EXECUTE only (PL2-D-58); DLQ and replay on both (PL2-D-59)                                                                                                                                                                                                                                      |
| WORKFLOW               | `temporal`, `temporal-cloud`                                                                                            | CONFIDENTIAL / INTERNAL                                                               | **I** readable history (IDs, names, failures) at the vendor; **T** non-deterministic replay                                                                                                                                                                                                                                                                             | Payload codec on both adapters including failure attributes (C-16); no personal data in IDs, names or search attributes; CONFIDENTIAL inputs only on self-hosted or by STORAGE reference (§6.9)                | Built (session 5): codec on both engines, failures encrypted, unencrypted payloads refused, identifiers checked (PL2-D-60)                                                                                                                                                                                                                                                             |
| EMAIL                  | `ses`, `brevo`                                                                                                          | INTERNAL                                                                              | **S** forged bounce or complaint webhooks; **I** CONFIDENTIAL content inline; **I** recipients to a GLOBAL vendor                                                                                                                                                                                                                                                       | SNS SignatureVersion 2 only, cert host pinned to ap-south-1/2, TopicArn checked (C-13); Brevo bearer plus IP allow-list; CONFIDENTIAL as secure link; X-06                                                     | Built (session 6): SNS window and topic, shared-secret webhooks with source ranges, attachments from INTERNAL storage only, DKIM-checked Brevo failover (PL2-D-64)                                                                                                                                                                                                                     |
| SMS                    | `msg91`, `gupshup-sms`                                                                                                  | INTERNAL                                                                              | **S** forged delivery reports; **T** non-DLT content sent; misuse as an admin MFA factor                                                                                                                                                                                                                                                                                | DLT template and header checks before send; signed or authenticated webhooks; SMS never an MFA factor for admin roles (IPB-02-02); live sends only to the owner's test number after DLT                        | Built (session 6): DLT checks before send, bearer or URL-token delivery reports, credentials never in URLs, failover msg91 → gupshup-sms (PL2-D-64)                                                                                                                                                                                                                                    |
| WHATSAPP               | `gupshup`, `meta-cloud`                                                                                                 | INTERNAL                                                                              | **S** forged webhooks; **I** recipients and media at a GLOBAL processor; marketing sent by mistake                                                                                                                                                                                                                                                                      | `X-Hub-Signature-256` (C-13); DPA per adapter (X-06); CONFIDENTIAL media as secure link; marketing templates off (OWN-08); test mode only                                                                      | Built (session 6): Meta HMAC and handshake, Gupshup URL token, marketing refused while `mkt.meta.enabled` is false, 24-hour window enforced, rate card from configuration (PL2-D-64)                                                                                                                                                                                                   |
| PAYMENTS               | `razorpay`, `cashfree`                                                                                                  | REGULATED                                                                             | **T** amount tampering or float rounding; **S** forged webhooks or return signatures; **E** refund without approval; live money by accident                                                                                                                                                                                                                             | Integer paise only (P-04); signatures verified in the adapter (P-09, C-13); refund requires an approved R3 `approvalRef` (P-07); no live keys outside prod/dr (P-03); idempotency X-08; `kill.payments` (P-12) | Built (session 7, test mode only): live credentials refused outside prod/dr, refunds gated by the approval digest and never repeated or failed over, pending money operations looked up first or sent to the human queue, raw-body webhook signatures, exact integer amounts (PL2-D-66)                                                                                                |
| RULES                  | `zen`, `json-rules` (built), memory CEL walk                                                                            | in-process                                                                            | **T** a decision defaults to allow on an engine error; **T** an unpublished or edited rule set evaluated; **D** a costly CEL expression                                                                                                                                                                                                                                 | `UNDETERMINED` to a human queue on error, timeout or CEL limit, never allow (IPB-01 RULES); bodies immutable after draft, publish at R4 (PL3-D-09); CEL AST-node and size limits plus timeout (PL3-D-15)       | Interface defined (PL3 session 1)                                                                                                                                                                                                                                                                                                                                                      |
| NOTIFY                 | internal `notify` (built)                                                                                               | CONFIDENTIAL (addresses)                                                              | **I** addresses in events or queues; **I** suppression list reversed to phone numbers; **T** a held notice resent automatically; **E** marketing without consent                                                                                                                                                                                                        | Principal references only, addresses resolved inside NOTIFY; keyed address hash (C-23, PL3-D-05); resend classes with default hold (PL2-D-65); default-deny marketing, withdrawal within 60 s; `kill.msg.*`    | Interface defined (PL3 session 1)                                                                                                                                                                                                                                                                                                                                                      |
| PUSH                   | `expo`, `fcm` (built, unproven #50 #51)                                                                                 | INTERNAL                                                                              | Payload guard: title, deep link and ≤ 8 INTERNAL data keys (`IPB-NTF-006`); tokens sealed with FieldCrypto; no SDK, tokens from SECRETS; FCM assertion signed only in `@infrabyx/crypto` (C-24)                                                                                                                                                                         | Built on stubs (PL3 session 4); `unproven` until the sandbox legs (#50, #51)                                                                                                                                   | Interface defined (PL3 session 1)                                                                                                                                                                                                                                                                                                                                                      |
| ESIGN                  | `leegality`, `digio` (built, unproven #55 #56)                                                                          | REGULATED (documents)                                                                 | Leegality `mac` checked by C-25 (HMAC-SHA1, constant time, replay window) and Digio callbacks by our C-19 URL token, then the status is always read back from the vendor; a method the adapter cannot provide exactly is refused (no downgrade); documents by reference, SHA-256 checked before upload, signed PDFs to STORAGE REGULATED; sign is R3, agents maker only | Built on stubs (PL3 session 6); `unproven` until the sandbox legs (#55, #56)                                                                                                                                   | Interface defined (PL3 session 1)                                                                                                                                                                                                                                                                                                                                                      |
| IMAGE_GEN              | `gemini_imagen`, `flux_self_hosted` (built, unproven #69 #70)                                                           | INTERNAL prompts only                                                                 | **T** a forged or unlabelled image published; **I** an image of a real person or a document passing as genuine                                                                                                                                                                                                                                                          | Labelling before storage, R2 human approval, `assertPublishable` (§3.21); use enum and subject guard (`IPB-AI-030`)                                                                                            | Built (PL4 session 5)                                                                                                                                                                                                                                                                                                                                                                  |
| MEDIA                  | `sharp` (reference, libvips, #53), `passthrough` (built)                                                                | INTERNAL (public assets in practice)                                                  | **T/D** crafted images or SVG against libvips; **I** metadata kept in renditions                                                                                                                                                                                                                                                                                        | Header and pixel limit before decoding, sanitised SVG only, metadata dropped, optional peer dependency                                                                                                         | Built (PL5-D-11)                                                                                                                                                                                                                                                                                                                                                                       |
| FILE_TRANSFER          | `sftp` (over `ssh2`; R1-D-254), `fake-file-transfer`                                                                    | REGULATED                                                                             | **S** a server posing as the counterparty; **E** SSRF to internal addresses; **T** an overwritten or truncated file; **I** files outside India; **D** large files, slow servers                                                                                                                                                                                         | Pinned `ssh-ed25519` host keys, no TOFU; Ed25519 key from SECRETS; India allow-list, public addresses resolved once; AEAD-only algorithms; exclusive create; caps and deadlines (§3.176)                       | Built: interface, fake, contract cases, `sftp` adapter, off behind `int.file_transfer.sftp.enabled` and unproven                                                                                                                                                                                                                                                                       |
| PLEDGE_DEP             | `cdsl-las`, `nsdl-epledge` (stub-shaped, off, unproven; R1-D-433), `fake-pledge-dep`                                    | CONFIDENTIAL                                                                          | **S** a host posing as the depository; **T** a pledge moved off Part 7.3's arrows or cancelled after acceptance; **R** a resent request creating a second pledge; **I** a PAN or Aadhaar number in a pledge body                                                                                                                                                        |
| LIEN_RTA               | `mf-central`, `cams`, `kfintech` (stub-shaped, off, unproven; R1-D-433), `fake-lien-rta`                                | CONFIDENTIAL                                                                          | **S** a host posing as the registrar; **T** a lien redeemed beyond its units; **R** a resent request creating a second lien; **I** an investor name or PAN carried back                                                                                                                                                                                                 |
| PRICE_FEED             | `nse-bhavcopy`, `amfi-nav` (public files), `bond-valuer` (stub-shaped); all off, unproven (R1-D-433); `fake-price-feed` | CONFIDENTIAL (public market data)                                                     | **T** a price not in the file, or a stale file passed as today's; **S** a host posing as the source; **D** a very large file                                                                                                                                                                                                                                            |
| AV                     | `clamav` (clamd in the cluster; R1-D-117); alternatives unproven                                                        | REGULATED                                                                             | **T** malware released to readers; **T** a failed scan read as clean; **I** file bytes in transit or in logs; **D** engine down or out of date                                                                                                                                                                                                                          | Fail-closed `scanDecision` (only `CLEAN` releases, `ERROR` stays quarantined); stale signatures are `ERROR`; plain TCP only to loopback or private addresses; bytes never logged (§3.113)                      | Built (wave 13): interface, fake, `clamav` adapter, off behind `int.av.clamav.enabled`                                                                                                                                                                                                                                                                                                 |
| PDF                    | `pdf-text` (in-process, text only; R1-D-160)                                                                            | REGULATED                                                                             | **T** an unscanned upload parsed; **D** bombs, nesting or slow files; **E** actions in the file; **I** content in errors                                                                                                                                                                                                                                                | CLEAN scan of the same SHA-256 required; limits capped by maxima; worker thread with heap and time limits; actions never read (§3.129)                                                                         | Built (wave 14): `extractText`, fake, contract cases; file operations not built                                                                                                                                                                                                                                                                                                        |
| CONSENT                | `pg_local` (built in session 5), `oh_ledger` (stub, unproven)                                                           | CONFIDENTIAL                                                                          | **R** a choice overwritten or lost; **I** ids linkable to a person; **T** a tag loaded before consent                                                                                                                                                                                                                                                                   | Append-only ledger for every role; first-party `ibx_cid` only; receipt id per choice; nothing non-necessary loads until the choice exists; GPC locked on (PL5 plan §6)                                         | Interface only (PL5 session 1)                                                                                                                                                                                                                                                                                                                                                         |
| CRM, HR                | fixture (built), OH adapters later                                                                                      | CONFIDENTIAL                                                                          | **I** form values kept by the platform; **R** a lead without consent evidence                                                                                                                                                                                                                                                                                           | Field values go straight to the port, never stored; a consent receipt is mandatory in the schema; Ecosystem events off (PL5 plan §5.8)                                                                         | Interface only (PL5 session 1)                                                                                                                                                                                                                                                                                                                                                         |
| SUPPORT, BACKLOG       | fixture (built), OH adapters later                                                                                      | INTERNAL                                                                              | **I** page content, query strings or personal data in feedback                                                                                                                                                                                                                                                                                                          | Minimisation (`IPB-FB-001`), PII scan of the summary, route patterns only (PL5 plan §7.1)                                                                                                                      | Interface only (PL5 session 1)                                                                                                                                                                                                                                                                                                                                                         |
| TRUST                  | fixture feed (built), OH adapter later                                                                                  | INTERNAL                                                                              | **T** a mirror edited or served stale as current; **I** gated documents served unwatermarked                                                                                                                                                                                                                                                                            | Mirror written only by the consumer; digest checks; withdrawn hidden at once; gated downloads refused until a watermark adapter exists (PL5 plan §7.2)                                                         | Interface only (PL5 session 1)                                                                                                                                                                                                                                                                                                                                                         |
| BILLING (catalogue)    | fixture (built), OH8 adapter later                                                                                      | PUBLIC                                                                                | **T** hand-typed or stale prices                                                                                                                                                                                                                                                                                                                                        | Prices only from the port, integer minor units, 300 s cache, never older than 24 h (`IPB-WEB-006`); no price in the repository                                                                                 | Interface only (PL5 session 1)                                                                                                                                                                                                                                                                                                                                                         |
| TAG_MANAGER, ANALYTICS | `none` only (OWN-09)                                                                                                    | INTERNAL                                                                              | **I** tracking before consent or on sensitive routes                                                                                                                                                                                                                                                                                                                    | `none` at launch; any future adapter gated by consent category and the sensitive-route list (`IPB-WEB-005`)                                                                                                    | Interface only (PL5 session 1)                                                                                                                                                                                                                                                                                                                                                         |
| EGRESS                 | own guard (session 4)                                                                                                   | INTERNAL                                                                              | **E** SSRF through embeds (cloud metadata, private ranges)                                                                                                                                                                                                                                                                                                              | Allow-list, DNS pinning, private-range block after resolution, 5 s timeout, 2 MB cap (`IPB-WEB-004`)                                                                                                           | Interface only (PL5 session 1)                                                                                                                                                                                                                                                                                                                                                         |
| CLAIMS, LAW_REGISTER   | local register (session 4), fixture                                                                                     | PUBLIC                                                                                | **T** an unsupported certification or stale citation published                                                                                                                                                                                                                                                                                                          | Local Claims Register decides until OH14's gate exists; stale citations block policy publish (`IPB-POL-004`)                                                                                                   | Interface only (PL5 session 1)                                                                                                                                                                                                                                                                                                                                                         |
| LLM, EMBEDDING         | `bedrock_claude_in`, `anthropic_direct` (LLM; off), `gemini_vertex_asia_south1`, `self_hosted_vllm`                     | REGULATED (IN/SELF zero-retention); SECRET only SELF; INTERNAL for `anthropic_direct` | **I** data outside India or retained by the provider; **T** injection through data blocks; **D** cost or outage                                                                                                                                                                                                                                                         | Gateway routing by band, fail closed (`IPB-AI-021`); boot residency check; no bodies logged (IPB-03-10); caps, breaker and kill switches (§3.19)                                                               | Interface defined (PL4 session 1); gateway built (session 2); adapters on stubs (session 3); scrubber, guardrails and EMBEDDING gateway with retrieval (session 4, §3.20)                                                                                                                                                                                                              |

## 5. CI and supply chain

- **T:** a compromised action or dependency. Controls: X-12; Renovate as the single updater; `ipb:check` refuses regressions; dependency and image ages recorded in DECISIONS (PL2-D-32, PL2-D-37).
- **E:** over-privileged release token. Open risk R-01 below; the GitHub App token replaces `NPM_PUBLISH_TOKEN` before production (PL1-D-21, PL2-D-42).
- **E/D (registry reads):** every workflow here reads GitHub Packages with `GITHUB_TOKEN` (`packages: read`), never a personal token: narrower than the PAT, scoped to the run, and free against the organisation's data-transfer allowance, whose exhaustion refused every download and stopped release 455's attestations (#238, R1-D-360). The publish token stays only for publishing, the version branch push and the REST visibility read. Products do the same (guide §7gk).
- **T (a substituted release artefact):** Control: the release job signs the BOM with cosign keyless (the release workflow's GitHub OIDC identity, Fulcio, Rekor) and verifies it before publishing, then attests each published tarball as the registry serves it with the BOM as CycloneDX predicate, verifies it, checks that the log holds the entry and that a search by the tarball's SHA-256 finds it (PR-EQ-044, R1-D-577), and attaches the bundles to the package's release (owner answer #67(1), IPB-02-35, `@IPB-01-AT-18`); cosign is installed from the Go module proxy at a pinned version, checked by Go's checksum database.
- **I (what signing discloses):** every signature writes the repository, workflow and ref to the public Rekor log, permanently. Accepted for this public repository; `docs/product-guide.md` §6 tells private product repositories to sign with a KMS key if their names and release cadence must not be public.
- **I:** secrets in commits. Controls: gitleaks in CI with a reviewed baseline, the pre-commit env and credential guard, generated test tokens (no literal tokens in tests).
- **T:** a published package that a product cannot load (the 0.1.0 `@temporalio/proto` import). Control: `consumer-smoke` installs the packed tarballs with plain npm and imports every export with plain Node, in CI and before every publish (PL3-D-02).
- **T:** a third-party package published minutes before a release running its install scripts in the release job, beside its signing identity (found 29 Oct 2026: release run 130 resolved `@types/estree` two minutes after it was published). Control: `consumer-smoke` resolves with npm `--before` set 7 days back, the same rule pnpm's `minimumReleaseAge` applies to the workspace (PL2-D-32, R1-D-30).
- **D:** CI minutes exhausted on GitHub Free. Control: CI budget (PL2-D-41, PL2-D-44); weekly full matrix, changed-ports nightly.

## 6. Open risks

| ID   | Risk                                                                                                                                                                             | Current mitigation                                                                                                                                                                                                                                                    | Owner / next step                                                                                                                      |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| R-01 | `release.yml` uses a personal access token (`NPM_PUBLISH_TOKEN`) wider than a release needs                                                                                      | Used only on `main`, in the release job                                                                                                                                                                                                                               | Owner: GitHub App token before production (PL1-D-21)                                                                                   |
| R-02 | Sandbox legs are off until the owner accounts exist, so vendor behaviour is proven only against stubs and containers                                                             | Gate B: unproven adapters are refused in staging and above (IPB-DEV-04, `sandbox-status.json`, which lists every published adapter; a unit test fails on one missing, R1-D-268)                                                                                       | Owner accounts; latest-by dates in `docs/runbooks/`                                                                                    |
| R-03 | Breaker state is per replica, so replicas may disagree briefly about a failing vendor                                                                                            | Each replica trips within its own window; events de-duplicated in the console (PL2-D-33)                                                                                                                                                                              | Revisit if PL6 load tests show flapping                                                                                                |
| R-04 | AWS KMS ML-DSA in ap-south-1 is unconfirmed                                                                                                                                      | ML-DSA stays `planned` behind `crypto.pqc.sign_hybrid`                                                                                                                                                                                                                | One `CreateKey` call in the sandbox account (D-01)                                                                                     |
| R-05 | The `main` ruleset is not applied until the GitHub Team upgrade                                                                                                                  | CI required by convention and the standing authority; no force-push to `main` (CLAUDE.md)                                                                                                                                                                             | Owner: GitHub Team, then `infra/policy/github/rulesets.json`                                                                           |
| R-06 | Telemetry scrubbing is pattern-based; a REGULATED value in an unexpected shape could pass                                                                                        | Mask-rule keys, payload keys dropped, scrubber tests; logs stay `IN` with 180-day retention                                                                                                                                                                           | Add product-specific patterns as products onboard                                                                                      |
| R-09 | KMS key deletion depends on the upstream R5 approval, purge instruction and legal-hold check, which PL3 builds; the adapter enforces only the 30-day schedule                    | Adapters accept exactly 30 days; Transit refuses scheduled deletion; no deletion path is wired in PL2                                                                                                                                                                 | PL3 approvals engine (C-15)                                                                                                            |
| R-10 | The Zitadel leg runs only in CI (GHCR is not reachable from the build sandbox), so Zitadel behaviour is proven later in each session than Keycloak's                             | Weekly and pre-release port-contract runs include it; Zitadel is the secondary with failover `none`                                                                                                                                                                   | Keep the leg in the weekly matrix; mirror the image if GHCR pulls fail in CI                                                           |
| R-11 | moto does not enforce presigned-URL expiry, method or content type                                                                                                               | The MinIO-server leg proves expiry, method, content-type and signature enforcement in CI (PL2-D-61); the AWS sandbox leg proves it for S3                                                                                                                             | AWS sandbox leg (D-01)                                                                                                                 |
| R-12 | MinIO's upstream is archived and its last community image is frozen without security fixes                                                                                       | Test-only: pinned by digest, cached, never a mirror; `minio` refused outside dev and test (PL2-D-61); PR-015 asks to replace it in the catalogue                                                                                                                      | Production self-hosted alternative chosen in PL6 (SeaweedFS leading, Ceph RGW for on-premise)                                          |
| R-13 | Gupshup documents no webhook signature, no source ranges and no status lookup; MSG91 no signature                                                                                | Owner conditions (PL2-D-65): `ipb_token` ≥ 32 random bytes and rotated (C-19), credential query parameters scrubbed from all telemetry, Gupshup events withheld until `confirmStatus` confirms them; MSG91 uses a bearer header                                       | Sandbox legs: find Gupshup's status lookup and ranges, then revisit with the owner                                                     |
| R-14 | SES, MSG91, Gupshup and Meta have no vendor-side idempotency or message search, so a message left pending after a timeout could be sent twice                                    | Nothing is sent for real in PL2; owner rule for PL3 NOTIFY (PL2-D-65): resend classes, _safe to resend_ once, _hold for review_ never resent automatically, unclassified types hold                                                                                   | PL3 NOTIFY resend classes                                                                                                              |
| R-15 | The C-23 group consent key is shared with the six products, so one leaked copy lets an attacker test guessed phone numbers against every product's suppression and consent lists | Key held through KMS/SECRETS per environment, never in code or logs; hashes stay CONFIDENTIAL with RLS and are never exported (PL3-D-05)                                                                                                                              | Owner: rotation procedure with a re-hash before the first product joins                                                                |
| R-16 | The PII detectors and the guard classifiers are rule-based; an identifier or an injection in an unusual shape can pass                                                           | Instruction/data separation and the tool allow-list are the hard controls; detection also raises the data class; the synthetic corpora grow with every incident; a model-based classifier can replace the rules behind the same functions once a provider is approved |
| R-17 | Embeddings and the lexical index are derived from document content and could be partly inverted by someone with database access                                                  | Built from scrubbed text (no identifiers); RLS forced; classed CONFIDENTIAL; the original text is sealed with FieldCrypto                                                                                                                                             |
| R-07 | Unleash and OTel Collector run self-hosted with tokens; a leaked client token exposes flag state (INTERNAL)                                                                      | Tokens from SECRETS; client tokens are environment-scoped and read-only                                                                                                                                                                                               | Rotation runbook in PL6                                                                                                                |
| R-18 | libvips (MEDIA `sharp`) decodes untrusted uploads in the web process, not in a separate worker as IPB-01 suggests                                                                | Header type and pixel checks before decoding, libvips limit and `failOn`, cache off, sanitised SVG only; uploads are platform-scope Studio actions                                                                                                                    | A product that re-encodes at volume runs `MediaLibrary.upload` in its worker; revisit with the first product media pipeline (PL5-D-11) |

### 3.63 Stamps, payouts, documents and mandates (Finbyx PR-FBX-29; R1-D-52), interfaces and fakes only

- **E and T (money moved without authority, or twice):** Control: every money-moving call needs an idempotency key, an amount in integer paise, an approved maker-checker reference and a user or service initiator; agents are refused by the port check and by the kernel's verb guard; a replayed key returns the first result and another payload under it is refused; payouts never fail over automatically and "accepted" is never final, so a product waits for `settled` (UTR, value date) before booking.
- **I:** account numbers, VPAs, party names and amounts are REGULATED and `IN`; documents and certificates go to the tenant's STORAGE by key and SHA-256 and never sit in the call arguments; the signer IP on a signature record is CONFIDENTIAL evidence only.
- **S (forged callbacks):** every webhook is parsed for an id only and the state is read back.
- **Residual:** no adapter exists, so vendor webhook signatures, the sponsor bank's file formats and the payout rails' transport rules are specified when the owner approves the vendors and provides their sandboxes (OWNER-QUESTIONS #100); until then products refuse these calls above staging (`IPB-PORT-001`).

### 3.62 CAPTCHA and device attestation (ADR-0004; Udofin PR-UDF-028, PR-UDF-029; R1-D-50)

Public forms can ask for a CAPTCHA while the site is under attack; the app's device evidence has a port, with no vendor adapter yet.

- **I (personal data to a CAPTCHA vendor abroad):** Control: the Turnstile and hCaptcha adapters post only `secret` and `response` to `siteverify` (a test checks the form keys); no `remoteip`, login, name or device id; residency GLOBAL, max INTERNAL.
- **S and D (bots on public forms):** Control: `int.captcha.under_attack` turns the gate on at once (PLT_SECURITY_OFFICER, no maker-checker); while on, a missing, refused, reused or unverifiable token is refused (429), and an unreachable vendor refuses too (fail closed). Rate limits stay in place either way.
- **T (a misconfigured secret read as a customer failure):** Control: `invalid-input-secret` and similar codes are errors (IPB-PORT-002) that operations see, never a verdict that blames the customer.
- **S (a fake app or a rooted device registering, PR-UDF-028; adapters R1-D-59):** Control: the `native` adapter, off behind `int.device_attestation.play_integrity.enabled` and `int.device_attestation.app_attest.enabled`. Play Integrity: Google decodes the standard-request token, then the adapter requires all of the following, and refuses a used token (a replay store keyed by its SHA-256):
  - the request hash equal to the server's nonce or DPoP `jkt`;
  - our package and one of our signing-certificate digests;
  - PLAY_RECOGNIZED and LICENSED;
  - at least MEETS_DEVICE_INTEGRITY;
  - a token at most 5 minutes old.

  App Attest is verified locally under C-27: the `x5c` chain to Apple's pinned App Attestation root, the nonce in the credential certificate, the App ID hash, the key id, production only unless allowed, a key registered once, and for every assertion an ES256 signature over this challenge with a growing counter. Every verdict is bound to a server nonce or the DPoP key and never returns a device identifier.

- **I (device data to Google):** Control: only the integrity token is sent (a test checks the body); the service-account assertion is C-24, now widened to the Play Integrity scope only; residency GLOBAL, max INTERNAL. Apple is never called.
- **T (a forged attestation chain):** Control: the root is pinned by its SHA-256 fingerprint, checked at load. A test root can be passed only as `testRoots`, which production wiring never sets.
- **Residual (device attestation):** until the owner's Google Cloud project and Apple account exist, the adapter is off and products fail closed above test environments. The pinned root was taken from two independent public copies with the same fingerprint (`1cb9823b…c932`); the owner confirms it against apple.com before turning App Attest on.
- **Residual:** while the gate is off, bots meet only the rate limits; turning it on blocks a customer whose browser cannot run the widget, so the widget must use the vendor's accessible, non-puzzle mode (IPB-06-40).

### 3.65 V-CIP in our VIDEO_MEET room (M24; R1-D-55)

- **E (a decision by someone other than the official):** Control: `assess` and `complete` accept only the session's `officialRef`; the product authenticates the official (MFA) before calling.
- **I (customer media leaving the tenant):** Control: only frames and the document photo go to the scorer; the recording and all artefacts stay in the tenant's STORAGE by hash; an approval is refused when the room's provider keeps a copy.
- **T (an approval without the checks):** Control: approval needs passed liveness and face match and the customer's geo-tag in India; a decided or dropped session takes no further decision (compare-and-set on its state).
- **Residual:** the geo-tag is what the customer's device reports; the official must also check it on the call. Digio's frame methods and the tenant-owned bucket (#83) are not in place, so V-CIP stays off.

### 3.64 VIDEO_MEET on self-hosted LiveKit with C-26 (M15; R1-D-53)

- **S (forged or widened tokens):** Control: HS256 only in `livekit-token.ts`, only for LiveKit; join tokens are one room, one identity, join grants, ≤ 300 s; server tokens one grant, ≤ 60 s; the secret encodes ≥ 32 random bytes from SECRETS and dev keys are refused; no other HS256 path (a test).
- **S and T (forged webhooks):** Control: HS256 only; issuer, expiry with skew and the body hash checked in constant time; state is read back from the server.
- **I (recordings leaving the tenant):** Control: recordings go only to the room's STORAGE target in one locked single-part write; the egress disk copy is removed after a verified upload; REGULATED rooms keep no provider copy.
- **E (joins from outside policy):** Control: country, anonymised origin, the official's network and the role are checked before a token is issued.
- **Residual:** HS256 is a shared-secret scheme, so anyone holding the deployment secret can mint tokens (kept in SECRETS, one per deployment, rotated with the deployment); the egress worker is unproven until it runs in a deployment.

### 3.66 Chain lanes for the ledger and the capture (`audit/0006`, `0007`; Finbyx PR-FBX-32, ADR-0005, R1-D-58)

Each tenant's ledger and statutory capture are N hash chains (lanes) instead of one, so a tenant's writers no longer queue on one head row. The daily signed anchor seals every lane head.

- **T (an entry edited, removed or inserted):** Control: each lane is the same SHA-256 chain as before (PL1-C-01), and the entry's lane and position are hashed. An edit, a gap, a relinked entry or an entry moved to another lane breaks its lane. Lane heads are written only by the chain owners (`app_migrate`'s trigger, `capture_writer`), and deletes and truncates of them are refused. The verifiers compare each lane's end with its head, so a deleted tail is reported. The format-3 anchor signs every lane head of both chains in KMS and write-once STORAGE.
- **T (history rewritten across lanes after the day's anchor):** Control: the anchor's root over all lane heads no longer matches; formats 1 and 2 still verify.
- **T (a caller steers lanes):** Control: a transaction may pin its lane (`audit.ledger_lane`, `audit.capture_lane`, transaction-local only). That only chooses which lane it waits for: the trigger still locks the lane head and chains the entry.
- **R (ordering across lanes):** Control: no hash links the lanes within a day. Each entry carries its global `seq` and its `occurred_at`, both hashed, and the anchor seals the lanes daily.
- **D (deadlock between two transactions holding a ledger lane and a capture lane in opposite orders):** Control: PostgreSQL aborts one, as with the single heads. Writing the change before its ledger entry keeps the order.
- **D (the upgrade blocks writes):** Control: `audit/0006` locks the two tables for its few statements with a 5 s `lock_timeout`; `audit/0007` builds its indexes concurrently.
- **Residual:** superuser access to PostgreSQL, as for the ledger and the capture (§3.56). Between two anchors, a superuser who rewrites a lane and its head together is caught at the next anchor, not by the head comparison.

### 3.67 BUREAU `cibil` and AA_FIU `setu-aa` against stubs (owner answer #97; R1-D-61)

The first vendor adapters for the ports of §3.10's BUREAU and AA_FIU entry. Data flows: the subject's identifiers to CIBIL and the raw report back into the tenant's STORAGE; the consent template to Setu and FI payloads back into the tenant's STORAGE.

- **I (personal and financial data leaving):** Control: only the subject's identifiers go to CIBIL (never the product's subject reference or consent receipt; a test checks the body), and only the consent template with the customer's AA handle goes to Setu; both over HTTPS to allow-listed hosts in India (`IN`, REGULATED). Raw reports and FI payloads land in REGULATED STORAGE with their SHA-256; results carry no PAN (a PAN-like summary is refused) and only masked accounts (a full number is masked).
- **S (credentials):** Control: CIBIL's member id and API key and Setu's client id, secret and product instance id come from SECRETS; stubs use random values per run.
- **S/T (forged events):** Control: an event is parsed only for our pull id (`bpl_` + ULID) or a consent id the product holds a record of; the state is always read back from the vendor, and an unknown pull or consent is refused.
- **E (pulling or fetching beyond consent):** Control: a pull needs the consent receipt; `cibil` refuses any other CIC; `setu-aa` reads the consent back before every fetch and refuses one that is not ACTIVE, past its expiry, outside its range or for an FI type outside it or revoked here.
- **Residual:** the vendor shapes are stub-shaped until the owner's sandboxes exist, so both adapters are off and `unproven`; webhook signatures and the AA's JWS detached signatures are added with the sandbox documents (the read-back means a forged event only triggers a read). Revoking some FI types is kept by the platform, which stops fetching them, while the consent stays ACTIVE at the AA until it ends or is revoked in full.

### 3.68 Digio mandates and NeSL DDE (owner answer #100; R1-D-62), against stubs and off

- **E and T (a mandate registered or cancelled without authority, or twice):** Control: `assertMoneyCall` before anything else (approved maker-checker reference, user or service initiator, never an agent, idempotency key); the key is claimed in the product's store before Digio is called, a retry reads the first mandate back, another mandate under the key is refused, and after an unknown outcome Digio is searched for the key-derived reference before a second create. `kill.payments` pauses both calls; a production credential is refused outside prod/dr.
- **T (a different ceiling at the bank):** Control: integer paise, sent as an exact decimal; the amount Digio reports is checked back exactly (P-04) on every read with a known request.
- **I (debtor account data):** Control: the account number, IFSC and contact come from the product's resolver per call, go only to Digio (`IN`, REGULATED) and are neither returned nor stored; the approval reference is not sent. DDE documents leave only after their SHA-256 matches, and the executed PDF goes to the tenant's STORAGE with its hash.
- **S (forged callbacks):** Control: our C-19 URL secret; the body is used only for the id, and the mandate or DDE record is read back from the vendor.
- **Residual:** vendor shapes are stub-shaped until the owner's Digio mandate and NeSL accounts exist, so the adapters stay off and `unproven`; Digio documents no webhook signature here, so the URL secret must stay out of ingress logs. Two concurrent first calls with one DDE key can both register before either is found (the product serialises a key, as for every idempotent call).

### 3.69 The mandate approval consumed by the approvals engine (owner answer #100's gap; R1-D-66)

- **E (an approval reference forged, reused, or taken from another tenant, mandate or amount):** Control: `digio-mandate` calls the approvals engine's `consumeMandateApproval` before Digio is called to register or cancel. It refuses unless the request is on `payments.mandate.change` at R3 or above, approved and past its delay, not yet consumed, visible in the caller's tenant under RLS (and its `tenant_id` equal), and its payload is exactly the call's subject: the operation, the mandate (the registration's idempotency key, or the mandate id to cancel) and the ceiling in integer paise (with its canonical digest). It then marks the request executed and ledgers `approvals.request.consume` in the same transaction under the row lock, so two concurrent calls cannot both consume it (integration test). An agent caller is refused. The product's own maker-checker still runs first.
- **T (the action executed without a vendor call, or by an executor):** Control: the engine registers `payments.mandate.change` itself, never executed on approval; `execute()` refuses it, and registering it with an executor or auto-execution throws.
- **Residual:** once consumed, an approval cannot cover a second vendor call, so a registration or cancellation that must be made again after an unknown outcome or a vendor failure needs a fresh approval (fail-safe). Amendment has no port method yet; when it comes it consumes an `amend` approval the same way.

### 3.70 CI only on the `ci:run` label (R1-D-64)

- **E (a required check satisfied without running):** pull-request CI starts only when a label is added. A job skipped by a condition reports success to the required checks, so any label other than `ci:run` cancels the run (its jobs report cancelled, which never satisfies a required check) instead of skipping it; the required checks and the ruleset are unchanged, and pushes to `main` and the release run as before. A cancelled run does not replace an earlier green or red result on the same commit with a pass.
- **Residual:** a push after the label leaves the PR's checks pending until `ci:run` is removed and added again, which blocks the merge (fail-safe).

### 3.71 Tenant creation for a provisional id (`TenantBootstrap`; PR-LDC-12, R1-D-67)

- **E (a tenant created outside provisioning in production):** Control: `bootstrap` is refused in `prod`, `dr` and `pre-prod` (`SEED_REFUSED_ENVS`); there only `provision` runs, called by the Operations Hub adapter after it verifies the signed `TenantProvisioned` (§3.72), and its ledger entry names the provisioning request. Both need a platform context with a PLT_* role, which the kernel validates; the tenant row's insert policy already requires platform scope.
- **T (a provisional id reused for another tenant, or a partial tenant):** Control: idempotent per id (a different request under the id is refused); the tenant row, its settings, the product's own rows and the ledger entry commit or roll back together (integration test). Initial settings go through `SettingsService.setInitial`, which keeps `set`'s validation, tighten check and ledger entry, is refused outside a tenant's creation, and refuses settings under maker-checker.
- **Residual:** `provision` trusts its caller to have verified the event; it is a library call, so a product that calls it from anywhere else bypasses the Hub's maker-checker. The guide names the adapter as its only caller.

### 3.72 The Operations Hub provisioning adapter (`TenantProvisioned`; PR-LDC-11, R1-D-68)

- **S (a forged or replayed provisioning event creates a tenant):** Control: the detached JWS is verified against the Hub's pinned key ring before anything is stored (ES256 only, `kid`, `iat` window, `jti` claimed once; C-22), and the source must be the Hub's; the JWS is kept beside the event for later re-verification.
- **E (a tenant for another product or environment, or a PRODUCTION tenant without its contracts):** Control: the payload must name this product and this deployment's environment; PRODUCTION needs the MSA, DPA and OUT clause-matrix refs (`regulatory-guard`, Spec §6.29); the envelope's environment must match the inbox's.
- **T (one request provisioned twice):** Control: the inbox stores the event by `(source, id)` and the request id as its business key, so a second event for the request is never processed; the tenant id is the provisional id or one derived from the request id, and `provision` is idempotent per id.
- **I (the first admin's work email):** Control: accepted only with `legalbasis = CONTRACT_PERFORMANCE_VENDOR`; it is passed to the product's hook and not stored by the platform.
- **Residual:** the payload's field names follow the Spec's wording until the Hub publishes its registry schema (`[VERIFY]`). The request half and `ProvisioningFailed` are §3.74 (Spec v1.3).

### 3.73 Per-tenant templates and delivery reports by vendor reference (PR-FBX-33, PR-LDC-15; R1-D-69)

- **I and T (a message sent under another tenant's sender, DLT entity or template):** Control: the resolver runs at delivery in the delivering tenant's context, `dispatchDue` included (each due delivery is delivered in its own tenant's service context); `null` fails the delivery closed and a template of another channel is refused, so a missing tenant template never falls back silently to someone else's.
- **T and I (a delivery report applied to the wrong tenant, or a cross-tenant read):** Control: the dispatcher's service reader (`svc_notify_dispatch`) reads only `tenant_id`, `channel`, `adapter` and `vendor_ref` among the new columns (column grants; never an address or content), each read is ledgered in every tenant it touched, and the update then runs in that tenant's context under RLS. A reference found in two tenants is applied to neither; an unknown one is dropped and counted. Webhook signatures are verified by the adapter before routing, as before.
- **Residual:** a vendor that reuses a message id across accounts would make its reports `ambiguous` (dropped); the counts make it visible.

### 3.74 Provisioning requested by a product and refused by the Hub (Spec v1.3; PR-040, #105; R1-D-70)

- **S (a forged `ProvisioningFailed` aborts a real sign-up, or a forged `ProvisioningRequested` reaches the Hub):** Control: `ProvisioningFailed` is verified exactly as `TenantProvisioned` is (§3.72: the Hub's pinned key ring, ES256, `kid`, `iat` window, `jti` once); `ProvisioningRequested` is signed with the product's ecosystem key from KMS at delivery, never at write time, so no long-lived JWS sits in the outbox.
- **T (one request ends twice, e.g. a tenant created after a failure was acted on):** Control: `TenantProvisioned` and `ProvisioningFailed` share the request id as business key with `exclusiveWith`, under an advisory transaction lock, so only the first stored of either is processed; the other is acknowledged as `business_duplicate` and ledgered. A request id reused with another payload is refused (`IPB-PORT-004`).
- **I (personal data in the failure, or a provisional tenant's contact data kept after a failure):** Control: `detail` is refused when it carries an email, a mobile number, a PAN or a long number; `ProvisioningRequested` carries business contact data only, with `legalbasis` claimed only when the first-admin email is sent. The product purges the provisional tenant and its first-admin contact data within 30 days of `failed_at` (`purgeBy`), ledgered, unless a retry is open (Spec v1.3 retention rule; DPDP Act 2023 s.8(7)).
- **E (a product acknowledges failures it does not act on):** Control: without an `onFailed` hook the adapter refuses `ProvisioningFailed`, so the Hub keeps resending it rather than it being dropped.
- **Residual:** the personal-data check is a pattern list (a false positive only refuses the event, which the Hub resends without the detail); the purge itself is the product's code, checked by its own tests.

### 3.75 CEL string functions and linear-time patterns (PR-LDC-13, R1-D-71)

- **D (ReDoS: a rule author's pattern makes evaluation super-linear):** Control: `matches` takes only a string literal from a static subset checked when the draft is saved, before publication (no back-references, look-around, atomic or possessive constructs, no quantified group holding a quantifier or an alternation; at most 256 characters). The production engines (`zen`, `json-rules`) search with `re2js` 2.8.8, a pure JavaScript RE2 port, linear by construction; the text is at most 4096 characters, and the evaluation time limit still applies. `evaluateCel`, which runs the CEL library's backtracking RegExp, refuses a non-literal or out-of-subset pattern and any input string over 4096 characters.
- **T (engines disagreeing on a string row):** Control: the subset leaves out every construct whose meaning differs between RE2 and a JavaScript RegExp (`.`, negated classes, `\D`, `\W`, `\s`, `\S`, `\B`, `\x`, `\u`, `\p`); ZEN never sees a pattern (its result is passed in as a boolean input); strings must be well-formed UTF-16. A randomised test over 4,000 patterns checks re2js against RegExp, and a 600-input differential test checks the three engines against each other.
- **Residual:** adjacent ambiguous quantifiers (e.g. `\d+\d+`) are polynomial on a backtracking engine; they run there only in the memory walk (tests and validation) and in `evaluateCel`, both bounded by 4096-character strings. `re2js` (MIT, no dependencies) was already in the lockfile through `unleash-client`.

### 3.76 Platform purpose notices, consent read by principal and the #95 purge (PR-LDC-14, #95; R1-D-72)

- **T and E (a tenant creates, edits or retires a notice every tenant relies on):** Control: platform notices are `tnt_platform` rows whose insert and update policies require a platform-scope transaction, which the kernel grants only to PLT_* principals; the service also requires a PLT_DPO to draft and a different PLT_LEGAL_REVIEWER to approve and retire. Approved wording is immutable and its SHA-256 is computed by the database (`consent/0003`); tenants never see drafts.
- **I (one tenant's consents read from another):** Control: `latestByPrincipal` runs in the call's tenant under RLS and filters on it. The sweep's finder (`svc_consent_sweep`) reads only status rows' `tenant_id`, `updated_at` and `relationship_ended_at` (column grants), never a purpose record, and each read is ledgered in every tenant it touched.
- **T and repudiation (data deleted early or outside the approved rule):** Control: the later of #95's two clocks is enforced in PostgreSQL's restrictive delete policy: a record goes only once the reported relationship end and any later withdrawal are both 8 years past, never while the relationship continues and never under a legal hold; the 8 years are fixed in SQL; the relationship end is an explicit, ledgered product report that defaults to "not ended". Deletes also need the purge action and the sweep's principal (trigger); every other delete or update is refused. Each batch is ledgered with counts only. A notice version still cited in any tenant is protected by the foreign key.
- **Residual:** a product that reports a wrong, back-dated relationship end shortens retention for that person (ledgered as `consent.subject.relationship_end`). The purge is a ledgered sweep without IPB-02-24's 30-day tombstone window, as the #48 and #57 purges are (the owner's approval of the rule stands for the purge's approval, PL5-D-05).

### 3.77 Field encryption over the KMS port (`fieldCryptoForTenant`; PR-LDC-16, R1-D-73)

- **I (one tenant's sealed field read under another tenant):** Control: the key id is derived only from the validated tenant id and the adapter's fixed convention (C-15); no caller supplies a key id. A `TenantFieldCrypto` refuses any call naming another tenant before the KMS is called; a ciphertext relabelled with another key id still fails at the KMS (another key, another `tenant_id` context, C-14) and at the field AAD (tenant ‖ table ‖ column ‖ row). In AWS the key policy allows `kms:GenerateDataKey` and `kms:Decrypt` to the runtime role only with that tenant and `purpose: field` in the encryption context.
- **T and S (an alias repointed at another tenant's key, or an unknown adapter):** Control: alias and key administration is not granted to the runtime role; a repointed alias would wrap under a key whose policy refuses the other tenant's context, so the seal fails rather than crossing tenants; an adapter without a convention is refused (`IPB-PORT-001`), so nothing falls back to a shared key.
- **D (the tenant key missing, disabled or pending deletion):** Control: sealing and opening fail closed (`IPB-KMS-001`), never to plaintext; keys are created idempotently when the tenant is created.
- **Residual:** the `aws-kms` and `vault-transit` convention strings are repeated in `@infrabyx/tenancy` beside the adapters' `createTenantKey`; a drift between them fails closed (key not found), not open.

### 3.78 Scoped break-glass and more grantee kinds (PR-LDC-07, PR-LDC-08 (c), R1-D-75)

- **E (break-glass used beyond what the incident needs):** Control: a grant may carry a scope (one tenant, its modules, read or read-write) that only narrows it; the kernel checks the active grant's scope (definer function `breakglass_scope`) before each transaction and refuses another tenant, a platform context and a write under `read`; the database refuses the same in `breakglass_active` and `breakglass_touch`. Under a module list every statement is tokenized (comments and literals dropped, quoted names kept) and any name that is a database schema outside the list is refused, as are statements that could reach a module unnamed (search path, `set_config`, `SET`, `DO`, `PREPARE`/`EXECUTE`, `COPY`, `CALL`, `*_to_xml`).
- **R (an out-of-scope attempt hidden):** Control: each refusal is ledgered in the tenant touched in its own transaction (`security.breakglass.scope_refused`), even when the caller catches the error; without an audit sink a scoped grant is refused.
- **Residual:** the guard is lexical and fails closed (a name that is both an alias and a schema is refused); unqualified names resolve only through the default search path, which holds no tenant data by convention; a module's own view or definer function that reads another module is that module's responsibility. The new grantee kinds carry the same 90-day, second-approver, read-only controls as before (R1-D-29).

### 3.79 Tenant-consented support access (PR-LDC-08 (a), (b), PR-LDC-20; #104; R1-D-76)

- **E (support staff reading a tenant without its knowledge):** Control: `PLT_SUPPORT` sees nothing in a tenant without a live grant (`IPB-TRUST-003`, checked in every transaction); the tenant's ORG_OWNER or ORG_ADMIN consents first, and read-write also needs a second, different one (check constraints: consenter ≠ requester, second approver ≠ both); at most 24 hours, revocable at once, module-scoped, read-only by default; a read-write grant cannot list `tenancy` or `audit`, so it cannot touch its own record or the ledger.
- **S (a product-defined role posing as platform staff):** Control: only the contracts role `PLT_SUPPORT` is honoured; a context holding it holds nothing else and is never a platform context, the platform tenant, impersonation or break-glass (R1-D-74).
- **R (a read hidden from the tenant):** Control: a support principal reads only through `SupportReads`; each read is ledgered and recorded in `tenancy.support_read`, written only by a definer function for the principal's own grant (application roles hold SELECT only); refusals are ledgered.
- **I (cross-tenant):** Control: grants and reads are tenant rows under forced RLS, the grant lookup bound to tenant and principal.
- **Residual:** under read-write, what a mutation reads inside its own transaction is covered by that mutation's ledger entry, not a separate read record.

### 3.80 Refresh-token rotation and reuse detection (`refreshSession`; PR-LDC-03, R1-D-77)

- **S and E (a stolen refresh token replayed):** Control: rotation on every refresh; a spent token presented again revokes the whole session before the refusal is returned (the revocation store first, so it holds even if the IdP call fails, then the IdP session). On Zitadel the adapter's hash ledger also refuses every later token of the family and revokes it at Zitadel (RFC 7009).
- **I (tokens in logs or errors):** Control: no refusal, detail or meta carries a token (a contract case asserts it); the Zitadel ledger keeps SHA-256 hashes only; a Keycloak refresh token is decoded, unverified, only to name the session to revoke, and only after Keycloak has verified it and reported its reuse.
- **D (revocation used to sign someone out):** Control: only a token the IdP verified (Keycloak), or a hash the adapter recorded as spent (Zitadel), triggers a revocation; an unknown or forged token is `refresh_invalid` and revokes nothing.
- **Residual:** the default Zitadel ledger is per replica (a reuse on another replica is refused but revokes nothing until a shared ledger is supplied); without a `sid`, Zitadel revokes the user (stricter); a client's parallel refreshes look like a reuse.

### 3.81 Identity-provider brokers and domain discovery (PR-LDC-09, R1-D-78)

- **S and E (a tenant's broker used to sign in to another tenant, or as another user):** Control: linking only on both IdPs (no account created through a broker; an unknown identity refused): Keycloak's first-login flow `ipb-broker-link-only` (detect the existing account, then re-authentication), restored by `applyRealm`, `trustEmail` off; Zitadel linking on, creation off. A link needs the account's own user to sign in first. A session whose broker belongs to another tenant than its account is refused (`idp_tenant`). Aliases are owned by one tenant; hand-configured IdPs are never taken over.
- **E (the admin account's rights):** Control: `identityBrokers` adds only `manage-identity-providers` and `view-identity-providers` (never `manage-realm`); the flow and the claim are created at deploy time.
- **T (a broker changed without approval):** Control: broker changes are R3 maker-checker requests in the product; the adapter only executes; admin credentials stay in SECRETS.
- **I (client secrets):** Control: the port takes a `secret://` reference only, resolved at the call, sent to the IdP over TLS, never returned by `list`, stored in metadata or logged.
- **SSRF (tenant-supplied URLs):** Control: https only (`IPB-SEC-018` otherwise) and approved through maker-checker; Keycloak fetches documents from its own network position, so its egress should allow the internet only, not internal ranges.
- **Spoofed routing:** Control: only domains the product verified route; one domain to one broker; disabled brokers do not route.
- **Residual:** ownership and domain checks are read-then-write; discovery and the broker list are cached 30 s per replica; Zitadel's link check reads an eventually consistent projection cached 60 s per user; discovery reaches the admin API, so rate-limit it; Keycloak's re-authentication is password-based, so a passkey-only account cannot complete a link.

### 3.82 Company data by CIN or LLPIN (`CompanyDataPort`; PR-LDC-02, R1-D-79)

- **S and T (a forged or malformed identifier reaching the source, or a scraped source):** Control: CIN, LLPIN and company-id schemas refuse anything malformed before any call; IPB-01 forbids MCA21 scraping, and no adapter exists until the owner chooses a licensed source (#102).
- **I (director names and DINs disclosed beyond need):** Control: lookups are INTERNAL and results are public-register data, never logged in full; no PAN is returned (a contract case checks it); fixtures are fictional.
- **T (stale register data taken as current):** Control: every result carries `asOf` and `stale`; a failover cache is labelled, never silent.
- **Residual:** no adapter yet; the source's licence terms and accuracy are assessed when the owner chooses one.

### 3.83 Collection rails and settlement lines (`DisbursementRailPort`, `SettlementLine`; PR-FBX-34, R1-D-80)

- **E (an agent or an unapproved caller presenting debits):** Control: `assertDebitBatch` applies `assertMoneyCall` to every item (an agent is `IPB-SEC-004`; a missing approval, initiator or key is `IPB-UX-004`) and refuses the whole batch on any failure. The product's maker-checker runs before the call; the approvals engine does not consume debit approvals (unlike mandates, R1-D-66), which would be an owner decision.
- **T (a double debit by a retried or edited batch):** Control: one key, one presentation; a repeat in a batch is refused, a retry is a replay, another item under the key is `IPB-PORT-004`; integer paise only.
- **T and R (a forged or mismatched response file):** Control: a file naming an unpresented item, a different amount or a contradicting result is refused whole; unknown return codes are `final`, so nothing is re-presented on an unchecked code; a re-presentation is a new money call with a fresh key and approval. The file's transport authenticity is the adapter's, specified with the sponsor bank.
- **I (account and mandate data):** Control: items, statement and settlement lines are REGULATED and `IN`.
- **Residual:** the return-code table is `[VERIFY]` against the sponsor bank's file specification; no adapter until a sponsor bank and the owner's word.

### 3.84 External-read summary (`AuditService.externalReadSummary`; PR-LDC-10, R1-D-81)

- **I (one tenant's external reads seen by another, or personal data in a report):** Control: read in the caller's context under the ledger's forced RLS (no tenant id is passed); ids, counts and times only, never IP or user-agent HMACs, trace ids, digests or names.
- **E (a grantee reading its own audit trail):** Control: external principals are refused (`IPB-SEC-005`).
- **Residual:** reads are counted, not rows (row counts sit only inside each entry's digest); the summary is as complete as the ledger, whose chain verifier covers tampering.

### 3.85 Setting change history (`config.setting_change`; PR-LDC-17, R1-D-82)

- **T (history rewritten):** Control: no UPDATE or DELETE grants for `app_rw` or `app_ro`; each row names its ledger entry, whose before and after digests must match the row's values, and the ledger is hash-chained and anchored.
- **S (a change attributed to someone else):** Control: the insert policy requires `actor_id = app.actor_id`, and rows are written only inside the kernel transaction that changes the value.
- **I (another tenant's or a platform key's history):** Control: forced RLS on `app.tenant_id`; platform tiers only in a platform context; USER history only for its owner; TENANT and ENTITY history needs a changer, owner, admin or auditor role; agents and external principals refused.
- **Residual:** the table holds CONFIDENTIAL values with no purge and is not yet in the tenant export maps; its retention, the erasure of USER rows and its export are OWNER-QUESTIONS #110.

### 3.86 Breached-password list on Keycloak (PR-LDC-04, R1-D-83)

- **I (password material sent to a third party):** Control: the list is bundled in the image and read locally by Keycloak's `passwordBlacklist`; no range query and no download at build or run time (the static image test checks it).
- **T (the list swapped or emptied):** Control: the list is in the repository with a SHA-256 checked by `pnpm images:test`, copied read-only (0444) into an image built from a pinned digest.
- **D (realm application fails):** Control: Keycloak refuses a realm naming a missing list, so the failure is loud at deploy; the option is per realm and off by default.
- **Residual:** exact matching after lower-casing (variants pass, though length, history, username and email rules still apply); a static snapshot to refresh as its README describes.

### 3.87 Bureau EMI, the DDE signer trail and not-stampable DDE (PR-FBX-35, R1-D-84)

- **T (a missing instalment read as zero, so FOIR is understated):** Control: `emiPaise` is `null` whenever the bureau gives no usable value, never `0`; the guide tells products to treat `null` as unknown; the contract case requires both an EMI and a `null` from the known subject.
- **R (an executant denies signing a DDE document):** Control: each signed executant's evidence (reference, time, method, ESP id or IP) is read back from NeSL, never taken from the callback; a partial or malformed trail is a vendor error, so a record without evidence is never returned.
- **I (personal data in the trail):** Control: only the party reference, time, method, ESP id and IP are kept; the executant's name is not in the record (tested); the IP is CONFIDENTIAL signing evidence, as for ESIGN.
- **T and E (a stampable instrument registered as not stampable to avoid duty):** Control: the schema refuses `notStampable` with a certificate or duty and refuses a registration with neither; the reason comes from a closed code table (`OTHER` needs a note); NeSL's echo must match; a key replayed with another stamping is refused; the stampability decision is the product's, under its own RULES and maker-checker, and the reason is recorded for audit.
- **Residual:** CIBIL and NeSL field names are stub-shaped (`[VERIFY]`) until the sandboxes exist; whether a document is truly not an instrument stays the product's legal determination.

### 3.88 Rule parameters, publish checkers, as-of evaluation (PR-LDC-21, 22, 25; R1-D-86, R1-D-88)

- **T (a tenant parameter loosens a rule without review):** Control: a parameter's value comes only from a registered setting, changed through settings' maker-checker and history; its type, bounds and allowed values are fixed in the published rule set (itself R4 maker-checker); an out-of-range value makes the decision UNDETERMINED (human queue), never a match; the caller cannot pass a parameter as input.
- **R (which threshold applied to a past decision):** Control: the decision log records each parameter's value and source and, for an as-of evaluation, the instant; `explain` returns them.
- **E (a product role, an agent or platform staff checks a publish):** Control: `publishCheckerRoles` accepts tenant and product roles only and refuses `PLT_`, `AGT_`, `SVC_` and `OPS_` roles at construction; a platform context keeps the platform checkers; maker ≠ checker and the tenant's tighten-only narrowing still apply; every publish is ledgered.
- **D (compilation under load turns decisions UNDETERMINED):** Control: ZEN warms each compiled decision; `prepare` and the executed publish compile ahead of traffic; the cache is bounded (256 entries per version and parameter set).
- **Residual:** as-of evaluation uses the tenant's current parameter values, not those in force at the instant; the decision records which values it used.

### 3.89 XLSX and DOCX exports (PR-LDC-28, R1-D-90)

- **T and I (formula injection in an opened export):** Control: `toXlsx` writes only inline-string, number, boolean and date cells, never a formula; text starting with `=`, `+`, `-`, `@`, tab or CR (headers included) gets an apostrophe; `toCsv` offers the same rule for spreadsheet-bound CSV.
- **T (XML injection):** Control: every text and attribute value is escaped and characters outside XML 1.0 dropped; part names, relationship ids and styles are fixed by the writer; DOCX writes no fields, macros, images or OLE objects; the only external target is an https hyperlink without credentials.
- **D (oversized output, a decompression bomb for the reader):** Control: grid, cell, sheet, block and link limits; uncompressed parts counted against a 64 MiB default cap (at most 1 GiB); the ZIP writer refuses archives that would need ZIP64.

### 3.90 Tenant brand layer (`brand/0002`; PR-LDC-26, R1-D-90)

- **S (spoofing through the email identity):** Control: the from-address domain must be verified (SPF, DKIM, DMARC) through the same NOTIFY hook as packs, at proposal and again at approval; the from-name is single-line plain text without quotes, `@` or angle brackets (no header injection or display-name spoofing); the pack's reply-to and DKIM selector are never carried onto a tenant address; every change needs a second person.
- **S (spoofing through the domain):** Control: a host is unique across pack hosts and every tenant's domain (code and triggers); a domain selects the layer only when the EDGE hook confirms control; the tenant is chosen from `Host` only, never `X-Forwarded-Host`. Residual: the clash check reveals that a host is taken (public DNS information).
- **T (XSS through SVG or the login message):** Control: logos, favicons and SVG letterheads must be sanitiser-written objects (stored tag and matching SHA-256) under the tenant's own key; other letterheads are PDF, PNG or JPEG with a matching stored type; the login message refuses `<`, `>`, character references, control and bidirectional characters, and is rendered as text.
- **I and E (tenant isolation):** Control: `brand.tenant_layer_version` and `brand.tenant_host` have RLS enabled and forced on `app.tenant_id` (rls-lint clean); the only cross-tenant read is the host index from platform-tenant contexts; the executor refuses another tenant's payload; the strict schema and the merge keep the legal entity, terminology, policy set and consent the pack's; versions are immutable.

### 3.91 Tenant notification templates (`notify/0004`; PR-LDC-27, R1-D-90)

- **T and S (HTML injection or phishing through a tenant template):** Control: an allow-list lint with no sanitiser (script, style, iframe, form, input, object, embed, svg, link, base and comments refused; no `on…` attributes; links https, mailto or tel only, checked after decoding references; no credentials in URLs; link hosts limited by `linkHosts` when set; only inline raster images; CSS from a property allow-list; no variables inside attributes); every value escaped in HTML and line breaks stripped from the subject; every change R3 maker-checker with the full text in the checker's diff; digest, base version and lint checked again at activation; security classes keep the catalogue email.
- **I (variable leakage):** Control: only the class's declared `variables` may appear, checked at request, approval and every render; a class that loses a variable fails the delivery closed (`template_invalid`).
- **T (unapproved SMS or WhatsApp wording, another entity's DLT template or sender):** Control: overrides only select a template the product's registry returns for that tenant; sender and entity ids come from the registry; the selection is re-checked at activation and delivery and fails closed when withdrawn.
- **I and T (tenant isolation):** Control: `notify.tenant_template` is tenant-owned under forced RLS and every query also filters on the context tenant; the dispatcher's cross-tenant reader has no grant on it.
- **Residual:** text-only social engineering inside allowed wording relies on the checker; with `linkHosts` unset any https host is allowed (set it to the tenant's verified domains).

### 3.92 Sandbox tenants (`tenancy/0018`, `notify/0005`; PR-LDC-29, R1-D-90)

- **E (a tenant takes itself out of the sandbox):** Control: the BEFORE UPDATE trigger `tenant_sandbox_guard` refuses any change to `sandbox` unless the transaction is platform-scoped and carries the action `tenancy.tenant.sandbox.set`, both set only by the kernel from the verified context (callers cannot `set_config('app.…')`); the only path is `TenantSandbox.apply` after a maker-checker approval (§3.97; a reason, ledgered in the tenant).
- **S (a caller forges `ctx.sandbox`):** Control: `contextFromClaims` never copies it, the kernel replaces it in every transaction with the tenant row's value, joined mutations inherit the ambient transaction's value, and NOTIFY and the AI gateway read it only from `tx.ctx`. Residual: a non-PgKernel kernel (a test fake) passes the caller's value through.
- **Fail closed:** the lookup is a SECURITY DEFINER function bound to `app.tenant_id`; a transaction run as a role without the lookup carries no flag and `isSandboxed` treats it as a sandbox; a failed lookup aborts the transaction. A tenant without a row is not a sandbox (it was never flagged). In-app messages, which never leave the platform, are the stated exception.

### 3.93 Form-layout lint and a shorter approval expiry (PR-LDC-24, PR-LDC-19)

- **Form lint:** no port, adapter, data flow or stored data; `axeFormScan` reuses the existing in-page axe injection under the same CSP assumption (PL5-D-03).
- **E (a tenant lengthens its approval window to keep stale requests alive):** Control: `mc.expiry_hours` is tighten-only, at most 168 hours, changed by ORG_OWNER under R4, and the engine never exceeds the action's platform period nor goes below 1 hour.

### 3.94 Work on a connection after its transaction ended (`PgKernel.ambient`; R1-D-92, security patch)

- **I and T (a call that outlives its transaction reaches another tenant's):** A joined call left running when its ambient mutation ended (a refused concurrent sibling, a call not awaited) kept the `PgTx` of a connection already returned to the pool; its next statements ran in the next transaction on that connection, under another tenant's `app.tenant_id`, and RLS then admitted them for that tenant (reproduced by `ambient-race.int.test.ts` with a one-connection pool). Control: every kernel transaction is marked ended before its commit or rollback, and any statement, unit or settings change after that is refused (`KernelGuardError`), so nothing reaches a returned connection; an ambient mutation waits for every joined call still running and then fails, so it never commits half a call; a joined call that starts after the ambient mutation ended, or whose own unit is over, is refused. Residual: none known for the kernel's own transactions; code outside the kernel that holds a raw pool client is outside this control.

### 3.95 Setting history in the export, and DPDP erasure of USER settings (`config/0004`, `REF-EXPORT-1.5`; #110, R1-D-95)

- **I (another tenant's history in an export):** Control: `config.setting_change` is read in the export worker's tenant context under forced RLS, so an archive carries the tenant's own TENANT, ENTITY, UNIT and USER rows and never PLATFORM, PLAN or BRAND rows (their `tenant_id` is null). Values are CONFIDENTIAL and travel in the signed archive like `setting.value`.
- **T and repudiation (an erasure used to rewrite history):** Control: the history's only delete policy admits USER rows of a person who has a `config.setting_erasure` row in the same tenant; that row is written first, in the same transaction as the deletes and the `settings.user.erase` ledger entry (counts and the request reference, never a value); UPDATE stays ungranted; agents, externals and platform contexts are refused; the callers are a service principal, ORG_OWNER or ORG_ADMIN. Residual: an ORG_ADMIN can erase a person's USER preferences with a reason; the ledger keeps who and why.

### 3.96 Setting scopes below ENTITY (`config/0005`; PR-042, PR-LDC-17, R1-D-95)

- **E (a unit loosens a security setting):** Control: UNIT is allowed only for a key that declares `unit_override` (none of the platform's keys does), stays tighten-only against the tenant, the entity and each outer unit, and needs the key's change role with the unit in the caller's own `ctx.unitIds`.
- **S (a forged unit chain):** `ctx.unitIds` comes from the product's own organisation model, set server-side like `entityId`; at most 8 ids of a fixed alphabet. Residual: the platform does not hold the organisation model, so a product that builds the chain from a request body would let a caller pick a unit's values; the guide says to build it from the verified principal only. UNIT rows follow `app.tenant_id` under RLS like ENTITY rows.

### 3.97 Sandbox changes under maker-checker (#115, R1-D-95)

- **E (one administrator takes a production tenant into the sandbox, silencing its mail):** Control: `TenantSandbox.set` is refused; a change is an R3 request by a PLT_SUPER_ADMIN, approved by a different PLT_SUPER_ADMIN or PLT_SECURITY_OFFICER in a platform context only (a tenant's own checkers cannot decide it, and a tenant's `mc.*` settings do not narrow platform checkers), then applied once by a PLT_SUPER_ADMIN through `ApprovalsEngine.consumeIn` in the `tenancy.tenant.sandbox.set` transaction, so the database guard still holds; the ledger keeps the reason and the request id. The request is visible to the tenant's approvers in their own tenant, which is information about their own tenant only.

### 3.98 PDF export (PR-LDC-28, R1-D-95)

- **No new dependency or data flow.** `toPdf` writes caller text into a PDF with the standard fonts; no font parsing, no images, no JavaScript, forms, attachments, Launch or OpenAction; links are https annotations only. Characters outside WinAnsi are refused, never replaced, so amounts and names are never silently altered.

### 3.99 Embedded fonts and the DOCGEN route for Indic PDFs (#117; R1-D-96, R1-D-97)

- **T (a tampered font in the package):** the four Noto Sans subsets are vendored with their upstream and subset SHA-256 and the upstream commit (`export/fonts/FONTS.md`), published inside the signed and attested package; `ttf.ts` reads only those files, never a caller's font, and parses metrics and the character map only (no outlines, no hinting programs).
- **I and T (the HTML sent to DOCGEN):** `blocksToHtml` escapes every text and attribute, allows https links only, and sets a CSP of `default-src 'none'` (inline styles only), so the renderer fetches nothing and runs no script. The HTML carries the document's data (CONFIDENTIAL by default in `HtmlRenderRequest`); the DOCGEN adapter keeps the port's rules (in-cluster, output to the tenant's STORAGE prefix).

### 3.100 Purge runs and per-record entries (`consent/0005`; PR-FBX-37, R1-D-97)

- **E and repudiation (a live run deletes more than was reviewed):** a live run deletes only the ids its dry run listed, under the unchanged 8-year rule and deletion guard; it needs a dry run of the same tenant (RLS) at most 72 hours old; each record deleted has its own ledger entry (id and purpose only). The run table is insert-only for the application. The dry run's delete runs under the purge's action inside a savepoint that is always rolled back.

### 3.101 The TELEPHONY port (ADR-0007; PR-FBX-38, R1-D-97)

- **I (a recording kept without a disclosure, or kept by the vendor):** `storeRecording` refuses unless the request named a disclosure and the adapter reports it was played; the recording goes to the tenant's STORAGE with a retention and the vendor keeps no copy once stored. **E (an agent places calls):** refused by the request schema and by the contract cases. No adapter exists yet, so no data leaves the platform through this port.

### 3.102 `X-Infrabyx-JWS` (Ecosystem Spec v1.4; M61)

- **S and T (a missing or substituted proof):** a regulated message without exactly one well-formed header is refused before verification; the header value is verified against the pinned key ring with the `iat` window and `jti` replay check, then kept byte for byte. A substituted JWS for another event fails verification over the JCS of this event.

### 3.103 Base image: apt CVE-2026-109518 (waived 30 days; R1-D-99; **cleared 28 Nov 2026**, §3.200)

- **T (an on-path attacker during apt downloads):** apt is in the Debian 12 base of both platform images but is never run: the runtime fetches no packages, runs as UID 10001 with every capability dropped and a read-only root. Waived until 2026-12-05 (`infra/docker/trivyignore.yaml`) because no `node:24.22.1-bookworm-slim` digest at least 7 days old carries the fixed apt 2.6.2; the waiver goes with the first such digest.

### 3.104 The Gotenberg DOCGEN adapter (`connectors/docgen`; #120, R1-D-100)

- **I and T (HTML that makes the renderer fetch or run something):** the adapter sends one `index.html` and no other file or URL, asks Chromium to fail on console exceptions and not to wait for the network; pages from `blocksToHtml` carry a CSP of `default-src 'none'`. Deploy Gotenberg with no egress (a network policy) and its own `--chromium-deny-list`/`--chromium-allow-list` defaults kept, so a page from any other source still cannot reach out. **S (a forged renderer):** HTTPS to the configured host only (the SSRF guard), optional basic auth from SECRETS. **I (data at rest):** the PDF goes straight to the tenant's STORAGE, CONFIDENTIAL by default; Gotenberg keeps nothing.

### 3.105 Retiring a statutory-capture registration (`audit/0008`; #122, R1-D-102)

- **T and R (a captured table dropped with its rows, or the capture switched off under cover of a retirement):** `retire_capture` runs only for `app_migrate`, only inside a migration applied by the platform runner (its transaction marker and advisory lock), and only on an empty table, counted past row-level security under an ACCESS EXCLUSIVE lock; writes to the table are refused from then on. The drop guard admits only the drop of that table and its `ipb_capture*` triggers, only in the retiring transaction and only with the table itself; a deferred check fails the commit if the table survives. Every other drop is refused as before. **R:** the retirement is a chained capture entry in the platform chain and each affected tenant's chain; no capture row is removed; `audit.capture_retirement` and `audit.capture_table` stay append-only except for that one sanctioned delete. **E:** the function is SECURITY DEFINER owned by the database owner; it fails closed where its owner cannot read past row-level security.

### 3.106 The tenant-id rule (`tenancy/0019`; PR-FBX-40, R1-D-103)

- **D (a tenant that cannot use a port) and T (a tenant id that could be read as a path):** a tenant id is `tnt_` then lower-case letters and digits, or a ULID; the database refuses any other at creation, and no id it admits contains a separator a storage key could misread. The migration names, and does not change, existing ids that break the rule.

### 3.107 The DISPATCH, COURT_DATA and ODR ports (ADR-0008 to 0010; R1-D-104)

- Interfaces and fakes only: no new data flow leaves the platform until an adapter lands, each with its own threat-model entry. **E (an agent acting outside):** DISPATCH and ODR refuse an agent initiator, as TELEPHONY does. **R:** dispatch proofs carry the document's SHA-256; court data names its source and time and is never treated as a verified order; ODR referrals carry their basis and the disclosure version shown. **I:** addressees, parties, case files and outcomes are CONFIDENTIAL and go only to the tenant's own STORAGE prefix.

### 3.108 Base image: zlib1g CVE-2026-76844 (waived 30 days; R1-D-106)

- **T and D (crafted compressed input):** `zlib1g` is in the Debian 12 base of both platform images, with no fixed package. Node.js uses its own bundled zlib for every compression the app does, and the runtime runs no system tool on untrusted archives (UID 10001, no capabilities, read-only root). Waived until 2026-12-05 (`infra/docker/trivyignore.yaml`); Trivy's record looks misattributed and is re-checked when its database updates.
- **Extended 30 Nov 2026 (owner answer #236, R1-D-362):** Debian 12's 28 Nov `zlib1g` upload does not fix it (R1-D-354), so the owner extended the waiver by the standing 30 days to 2027-01-04 on the same exposure analysis; re-checked weekly and removed the day Debian publishes a fix or the record is corrected.

- **Removed 21 Dec 2026 (R1-D-519):** Trivy (database of 21 Dec) no longer reports CVE-2026-76844 for `zlib1g`; the
  waiver is removed, as its statement said. The controls above stay.

### 3.110 Base image: zlib1g CVE-2026-85091 (waived 30 days; R1-D-111; cleared 30 Nov 2026, R1-D-354)

- **Cleared:** Debian 12's `zlib1g` 1:1.2.13.dfsg-1+deb12u1 (28 Nov 2026) fixes it and is installed by `debian-fixes.sh` (§3.200); the waiver is removed. The text below is the record of the waiver.

- **T and D (a gzprintf after a write stall):** `zlib1g` 1.2.13 in the Debian 12 base of both platform images, with no fixed package; the advisory names zlib 1.3.1.2 to 1.3.2, so Trivy's match on 1.2.13 may be wrong. The overflow needs a program calling the system zlib's `gzwrite`/`gzprintf` on a non-blocking descriptor: Node.js uses its own bundled zlib, and the runtime runs no system tool that does (UID 10001, no capabilities, read-only root). Waived until 2026-12-07 (`infra/docker/trivyignore.yaml`) and reviewed with the other base waivers on 1 Dec.

### 3.111 Scheduled rule-set cut-over (`rules`; PR-LDC-34, R1-D-113)

- **E (a cut-over the approver did not see):** Control: `effectiveFrom` is part of the R4 request's payload and summary, so the checker approves the instant with the digest; execution reads it from the approved payload only.
- **T (back-dating a decision table):** Control: the cut-over is never before execution (`greatest(requested, now())`), and `effectiveFrom` must be now or later at submission, so no past decision or as-of read changes.
- **D (stacked or overlapping cut-overs):** Control: one scheduled cut-over per rule set (`IPB-RULE-003` until it passes); windows meet exactly at the cut-over, and the version in force is the one whose window covers the instant.

### 3.112 Keycloak base: two more `sqlite-libs` findings (waived 30 days; R1-D-115)

- **T and D (a crafted SQLite file or changeset):** CVE-2026-119374 (FTS5 secure-delete) and CVE-2026-119379 (session changeset apply) are in UBI 9 `sqlite-libs` of the Keycloak 26.8.1-2 image, with no fixed build. Keycloak keeps its state in PostgreSQL, opens no SQLite database, builds no FTS5 index and applies no changesets, so no input reaches either path. Waived until 2026-12-10 (`infra/docker/trivyignore.yaml`), with the two earlier `sqlite-libs` findings (R1-D-109).
- **Reassessed 12 Nov (R1-D-134):** the move to Keycloak 26.8.2-0 leaves both findings (and the four 20 Dec waivers) unchanged; the later 26.8.2 rebuilds (-1, -2) carry the same `sqlite-libs` build. The exposure analysis above stands.
- **Aligned 30 Nov 2026 (owner answer #236, R1-D-362):** both waivers now end on 2026-12-20 with the other two `sqlite-libs` findings and CVE-2026-91403, since one fixed Keycloak image clears all of them; the exposure analysis above stands and the 15 Dec re-scan reviews them.

- **Two more, 21 Dec 2026 (owner answer #319, R1-D-517):** CVE-2026-154739 and CVE-2026-154740 (FTS5 heap overflows in the same `sqlite-libs`) are waived to 2027-01-15 with the others; see §3.270.

- **Cleared 21 Dec 2026 (R1-D-519):** the move to Keycloak 26.8.2-5 fixes CVE-2026-119373, -119374, -119379 and
  -119586, and their waivers are removed; CVE-2026-154739 and -154740 stay waived to 15 Jan 2027 (§3.270).

### 3.113 The AV port and the ClamAV adapter (`contracts`, `connectors/av`; PR-LDC-41, R1-D-117)

- **T (malware reaching a reader; IPB-02-44):** the platform never defined the AV port the upload pipeline needs, so each product scanned on its own. `FileScanPort.scan(ref)` answers `CLEAN`, `INFECTED` or `ERROR`, and `scanDecision` is the one mapping: only `CLEAN` releases a file; `INFECTED` is `IPB-SEC-011`; `ERROR` and anything unknown keep it quarantined (`IPB-SEC-015`). The adapter never throws for a scan that ran and failed, so a caller cannot release a file by catching an exception.
- **T (a scan that did not really happen):** the adapter reads the object from STORAGE and checks its SHA-256 against the reference before scanning (`hash_mismatch` otherwise); a file over `maxBytes` (keep it at or below clamd's `StreamMaxLength`), clamd's size-limit reply, a timeout, an engine error, an unreachable or disabled engine, and a signature set older than 48 hours (IPB-02-44 wants daily updates) are all `ERROR`. Archives are scanned by clamd (the contract leg finds EICAR inside a ZIP).
- **I (file bytes on the wire):** clamd has no TLS, so the adapter connects only when the configured host resolves to loopback, RFC 1918, CGNAT or IPv6 unique-local space; anything else is `ERROR` and nothing is sent. The deployment runs clamd in the same cluster with a network policy that admits only the services that scan. Only the verdict, the threat name and the engine version come back; bytes are never logged. Residency IN, class ceiling REGULATED (KYC images are uploads too).
- **D (engine down or out of date):** uploads stay quarantined, never released, until a scan succeeds; `health()` is `degraded` when signatures are stale and reports their freshness in `detail` (engine version, build time, age in hours, the limit; R1-D-143), so monitoring alerts before uploads stall; the detail holds no file, tenant or address data. Off behind `int.av.clamav.enabled` (PLATFORM, R4) until a deployment runs clamd with daily `freshclam`. The test image (`clamav/clamav:1.5.4`, pinned by digest) is used from 16 Nov under PL2-D-32; the IPB-01 alternatives need an external account and stay unproven.

### 3.114 Cancelling an approval in the caller's transaction (`tenancy/0022`; PR-LDC-37, R1-D-120)

- **E (withdrawing someone else's request):** `cancelIn` applies `cancel`'s rules unchanged (the maker, ORG_OWNER or PLT_SECURITY_OFFICER; the request must be in the transaction's tenant, which RLS also enforces) and refuses agents. Nothing about approving changes. **R:** the cancellation is ledgered in the same transaction with its reason (digest in the ledger, text on the request); a rolled-back product write rolls back the cancellation, its ledger entry and the inbox closure together. **I:** the reason is CONFIDENTIAL, at most 500 characters, and never in the `ApprovalCancelled` event.

### 3.115 Business ids on ledger entries (`audit/0010`, `audit/0011`; PR-LDC-30, R1-D-125)

- **T (rewriting what an entry concerns):** the ids are inside the entry's hash when present (the trigger builds the canonical form; TypeScript verification matches it), so changing, adding or removing an id breaks the chain at that entry; the ledger stays append-only. Older entries hash exactly as before. **I:** ids only, by pattern (no spaces, at most 128 characters, 16 per entry), never personal data; checked in the sink and by a database check. `history` reads under the ledger's forced RLS, so a tenant sees only its own. **D:** the GIN index is partial and built concurrently, so neither the migration nor the index blocks ledger writes.

### 3.116 Workbook forms (`export` `toXlsx`; PR-LDC-31 writer, R1-D-128)

- **T (formula injection, a workbook that runs something):** validations are built from typed values only (literal list values without commas or quotes, numeric and date bounds, a named range defined in the same call); there is no custom-formula validation and no caller formula text, so the writer's rule that no cell is a formula holds, and text cells are still neutralised. Named ranges are refused if they look like a cell reference, and sheet names in references are always quoted. **T (relying on protection):** sheet protection takes no password and is documented as a UI guard, not a control: a product re-checks every value when a workbook comes back (the bounded reader, M84, has its own entry in wave 14).

### 3.117 The ACCOUNTING sink interface (`contracts`, `testing`; PR-FBX-46, R1-D-122)

- **T (a batch posted twice, or changed after approval):** `post` is idempotent on the journal id and the batch's canonical SHA-256; the same id with a different digest is refused (`IPB-PORT-004`) and an acknowledged batch is never replayed. **T (unbalanced or fractional books):** `assertBalancedBatch` runs before any call: integer paise up to 10^15, at least one debit and one credit, debits equal credits per voucher, voucher references unique in the batch; nothing is half-posted. **E:** agents are refused (`IPB-SEC-004`); a user or the product's service posts. **I:** amounts and narrations are CONFIDENTIAL. Posting records money already moved and moves none. No adapter yet: the TallyPrime adapter's local agent runs on the tenant's own network, outside the cluster, so its transport, authentication and replay window get their own entry with the wave 14 design before the wave 15 build.

### 3.118 The CALENDAR port interface (`contracts`, `testing`; PR-LDC-53, #126, R1-D-126)

- **S (a stolen authorisation code, a forged callback):** the code flow uses PKCE S256 and a state of at least 128 bits bound to the person's session; a state or verifier that does not match is `IPB-SEC-017`; the redirect URI must be the fixed callback path on https (http only on localhost), with no query, fragment or credentials, and providers compare it exactly. **E:** only the person connects and disconnects their own calendar; the product's service may write entries to it, an agent never writes or deletes. **I (case details in a shared calendar):** `calendarPayload` is the only view that reaches the provider: `busy` sends the time only, `title` adds the title, only `full` carries the description and location; the product picks the level per entry. Tokens never leave the adapter (stored with `fieldCryptoForTenant`, never logged or returned) and are revoked at the provider on disconnect; scopes are limited to calendar events (runbook `calendar-oauth-apps.md`). **T:** entries are upserted and deleted by the product's external id and the adapter touches only entries it wrote. **D:** a revoked or failed connection writes nothing (`IPB-PORT-003`) and shows `token_revoked` to the person. The Microsoft 365 and Google adapters (GLOBAL residency; DPA reference required, IPB-DEV-05) stay off and unproven until the owner registers the applications.

### 3.119 The product MFA floor (`contracts`, `connectors/identity`; PR-LDC-55, R1-D-135)

- **E (a product loosening IPB-02-02):** `mfaFloor` only adds roles; `assertMfaForRoles` applies the platform floor on top of whatever floor it is given, so a hand-made floor object cannot drop a platform role. **S (a weak second factor):** for SMS-excluded roles the session must name a non-SMS factor in `amr`; a token that only asserts `mfa` is refused, and `amr` is bounded (16 entries, 32 characters). **D (a user locked out of the step that satisfies the floor):** `assertStepUpReachable` refuses to boot when a callback, sign-in, MFA-enrolment, refresh or sign-out route is behind the floor. **I:** the step-up answer names only the required `acr_values` and whether SMS is excluded; no role list leaves the server. The `acr_values` are checked against RFC 6750's header grammar before they are written into `WWW-Authenticate`.

- **Realm half (PR-FBX-49, R1-D-182):** the Keycloak realm marks every floor role (product roles included) with the MFA marker and gives its holders the enrolment action on creation, sync and in `requireMfaEnrolment`; re-applying a realm only adds roles and markers. An SMS-excluded role always enrols TOTP or WebAuthn. Zitadel forces MFA for every user with TOTP and U2F as the only second factors; its `amr` values are kept (they were collapsed to `mfa`, which made every SMS-excluded Zitadel session fail closed), and its `otp` is trusted as non-SMS only because the applied login policy allows no SMS or email OTP, which `readSettings` reads back.

### 3.120 Ordered approval levels (`tenancy/0023`; PR-LDC-38, #125, R1-D-136)

- **E (a level that loosens maker-checker):** levels only add to the action's rule: level 1's roles must be among the action's checker roles and it needs at least the risk class's checkers; agent roles cannot be a level; a definition outside the limits throws before anything is stored. **E (one person deciding twice):** the decision table's key (request, checker) holds across levels, the maker is refused (`IPB-SEC-007`) and agents are refused (`IPB-SEC-004`). **T (deciding out of order):** a decision is recorded at the level open when it is made, checked against that level's roles, under the request's row lock; a rejection at any level ends the request. **R:** each decision is ledgered with its level. **D:** the delay window starts only when the last level approves, so a later level cannot shorten it.

### 3.121 The TallyPrime agent (built; PR-FBX-46, R1-D-137, R1-D-178)

Designed in wave 14 (R1-D-137), built in wave 15 (R1-D-178; plan `docs/phases/R1-tallyprime-plan.md`): `TallyAccountingSink`, `TallyAgentService` and `TallyAgentGateway` in `@infrabyx/connectors/accounting`, migration `connectors/0007`, the agent `apps/tally-agent` and its image `infra/docker/tally-agent/Dockerfile`. Tests: 20 PostgreSQL cases (`tally.int.test.ts`: the ACCOUNTING contract cases against the adapter with the agent in-process, under both TallyPrime REMOTEID behaviours, plus enrolment, the agent API's refusals, one job in flight, expiry, RLS and the triggers), 21 agent cases, 7 proof cases (`agent-request-jws.test.ts`, with a `jose` differential), the image's hardening checks.

- **S (a rogue agent pulling a tenant's journals):** an agent exists only after the R3 request `accounting.agent.enrol` is approved by a different person (an agent may not make it), and becomes active only by claiming a one-time code (`tac1.<tenant>.<agent>.<256-bit secret>`, 30 minutes, shown once, stored as SHA-256 only, compared in constant time; re-issuing replaces it; five wrong codes lock it; every refused claim is ledgered). The agent generates its own P-256 key; the platform stores the public JWK and its thumbprint only, set once (trigger). Every call carries a detached JWS on the C-22 profile with its own `typ` (`ipb-agent-request+jws`, so neither a regulated-message JWS nor a request proof passes as the other) over the tenant, the agent, the method, the path, the body's SHA-256 and a `seq` that must exceed the agent's last (stored in the same statement), within 300 s back and 60 s ahead. Calls run in the agent's own tenant as `SVC_TALLY_AGENT` under forced RLS; a `kid` naming another tenant finds no agent. Revocation (a tenant admin, or `PLT_SECURITY_OFFICER` under break-glass) and re-enrolment (which revokes the previous agent in the same transaction; one active agent per tenant) refuse the next call; `revoked` is final. Refusals answer a problem document that does not say which check failed.
- **T (duplicate, overwritten or altered vouchers):** `REMOTEID` is **not** a uniqueness guarantee in TallyPrime (a second create may duplicate or overwrite, depending on the company's overwrite setting; Tally's Import Data FAQ and a community guide, 18 Nov 2026, `[VERIFY]` with a sandbox company). So the agent looks every voucher's `REMOTEID` up before creating it, creates only when it is absent, and acknowledges only when exactly one voucher reads back with the same date, type, ledgers, sides and amounts (`remote_mismatch` or `remote_duplicate` otherwise; never altered or deleted; the agent sends only `ACTION="Create"`). A lost import answer is settled by the read-back. A changed batch under the same journal id never leaves the platform (`IPB-PORT-004`); the batch and digest are immutable and `ACKNOWLEDGED` is final (trigger); a result is accepted only from the agent holding the job, for its current attempt, once, and must name every voucher of the batch. Amounts move as integer paise and are converted by string arithmetic only.
- **I:** the agent listens on no port and keeps only the job in hand and its own state file (identity, key, last `seq`; mode 0600, refused if others can read it). TallyPrime's plain-HTTP port must be a loopback or private address; the platform URL must be `https:`. Data class at most CONFIDENTIAL (batches, ledger references and balances are CONFIDENTIAL columns), residency IN. TallyPrime's error text is never relayed: reasons are fixed codes with platform text.
- **D:** one job in flight per agent with a 10-minute lease; a job or result at most 2 MiB; 1,000 vouchers; postings unclaimed for `int.accounting.tally.job_expiry_days` (7) are rejected `agent_unreachable`; the long poll is 1 to 55 s; a trial balance is answered from a read under 10 minutes old (and newer than the tenant's last acknowledged posting); TallyPrime's answers are read through a strict XML reader (no DTD or entity, 8 MiB, depth 32, 200,000 elements). An empty poll writes only `last_seq` and `last_poll_at` as `svc_tally_poll`, which can update just those two columns (no ledger row, as a rate-limit hit, R1-D-123); every claim, result and refusal is ledgered. The port's health is `degraded` after 15 minutes without a poll and `down` after 24 hours.
- **E (the agent as a foothold):** it talks only to the product's API and to TallyPrime; it runs as UID 10001 on a read-only root with no capabilities, `/data` and `/tmp` its only writable paths, from the platform's pinned Node base image, with `contracts`, `crypto` and `zod` as its only dependencies (Trivy: no HIGH or CRITICAL, 18 Nov 2026). The switch `int.accounting.tally.enabled` is off by default (R4).
- **Residual:** the TallyPrime XML shapes (the export by `REMOTEID` through a TDL filter, the closing balances as of `SVTODATE`, the error wording mapped to reason codes, the amount signs) follow Tally's documentation as far as it could be read from the session (help.tallysolutions.com was not reachable; search snippets only) and stay `[VERIFY]` until a TallyPrime sandbox company exists (#128); the adapter stays `unproven` and off until then. A voucher entered by a person in TallyPrime with the same `REMOTEID` between the agent's lookup and its create is caught by the read-back as `remote_duplicate`, never silently. The key on the tenant's machine is protected by the machine (as TallyPrime's own data is); a stolen state file lets its holder act as the agent until it is revoked.

- **The agent's key at rest and its life (owner answer #136 (4), R1-D-184, `connectors/0008`):** on Windows the key is a DPAPI blob for the agent's own service account (`ProtectedData`, `CurrentUser` scope), through Windows PowerShell 5.1 with the key on standard input only (no command line, no script text, so neither process listings nor script-block logging see it); a copied state file is useless on another machine or account. Elsewhere, or when DPAPI fails its self-test, the key stays in the mode-0600 file and the enrolment record and view carry `key_unencrypted`. A key lives 90 days from enrolment: the view warns from day 80 and the gateway refuses the agent from day 90, which bounds the use of a stolen key that nobody revoked. The runbook (`docs/runbooks/tally-agent.md`) says to revoke at once if the machine is lost or compromised. `key_protection` is set once with the key (the guard trigger). **Notices and re-enrolment (owner answer #139 (1), R1-D-186, `connectors/0009`):** a per-tenant job (`sendKeyNotices`, run through `TenantSweep`) tells the tenant's active ORG_ADMIN and ORG_OWNER members on day 80 and again on day 85 (`accounting.agent_key_expiring`, mandatory, in-app and email; vars are the agent's id and name, the day and the expiry date, all INTERNAL), once each: `key_notice_day` only grows (guard trigger) and the notice, the column and the ledger entry share one transaction. From day 90 the 403 carries a `detail` with the re-enrolment steps; only an agent whose proof verified receives it, so it tells a forger nothing. The agent takes a new one-time code from its state directory without a restart (a refused code is removed), so a rotation needs no access to the service beyond the state directory.

### 3.122 Projection rule sets (`rules/0004`; PR-LDC-49, R1-D-139)

- **R (decisions without a record):** `project` writes nothing, so it is confined to rule sets created for projection; the purpose is fixed at creation and `evaluate` refuses a projection set, `project` a decision-grade one (`IPB-RULE-003`). A projection result has no decision id, so it cannot be cited as a decision. Publishing a projection set stays an R4 request. **D:** at most 1,000 inputs a call, each under the engine's evaluation timeout. **I:** results return only to the caller in its tenant (RLS on the rule set).

### 3.123 Inbound mail replies (built; PR-LDC-50, R1-D-141, R1-D-177)

- **As built** (plan `docs/phases/R1-inbound-mail-plan.md`; `notify/0007`, `NotifyService.receiveReplies`, `SesEmail.verifyInbound`). Tests: `notify` `reply.test.ts` (17) and `reply.int.test.ts` (12, PostgreSQL), `connectors` `ses-inbound.test.ts` (14, with the shared inbound contract) and the EMAIL contract leg (S3 action on moto).
- **S (a spoofed, forwarded or replayed reply):** a reply counts only with a stored, unexpired token under its use limit (50), found by its SHA-256, in a tenant with `ntf.reply.enabled` on and the token's domain equal to `ntf.reply.domain`; the token's recipient as the sole `From` (address hash, C-23); and DMARC `pass`, or no enforceable DMARC policy with an aligned DKIM pass and a strictly aligned SPF pass. The verdicts come only from the SNS-signed SES receipt (C-13, a topic separate from delivery events); a forged `Authentication-Results` header in the message is ignored (tested). An SNS redelivery is a duplicate (unique per tenant, adapter and vendor message id) and consumes nothing. **T (parser attacks):** 10 MiB, 998-octet lines and a charset allow-list checked on the bytes before parsing; postal-mime 4.2.1 (MIT-0, no dependencies) with 200 parts, depth 10 and 64 KiB of headers; a forwarded message is an attachment, never parsed inline; HTML is converted to text and never rendered; control characters removed; text capped at 20 000 characters. Accepted replies are immutable (trigger; no update grant). **R:** one ledger entry per minted token, per accepted reply (token hash prefix, sender hash, attachment digests and states) and per first drop of a day per sender and reason; the cross-tenant token lookup by `svc_notify_reply` (granted `token_hash, tenant_id` only) is ledgered per tenant by `ServiceReader`. **I:** tokens stored as SHA-256 only; no address stored (hashes only); dropped bodies never stored or ledgered; the `NotificationReplyReceived` event carries ids and a count, never text; `notify.reply` is tenant-scoped under forced RLS. **E (malware):** every attachment is written to `tenant/<tenant>/notify/<ULID>.bin` as `application/octet-stream`, scanned, and `RELEASED` only on `CLEAN` (§3.113); the declared type and file name are kept as data, never used as a path. **D:** per-token use limit, 20 attachments, the size bounds, drops counted by reason (`onDrop`); replies are off by default. **Residual:** SES receiving is the only inbound adapter (Brevo's inbound parsing carries neither a signature nor a receiving-side verdict, owner question #135); a sender domain with `p=none` whose mail is relayed through a third party (envelope-from on another domain) cannot reply until it aligns SPF or publishes an enforcing DMARC policy. Attachments are stored and scanned before the accepting transaction, so a reply that loses the use-limit race (or a concurrent redelivery) leaves its scanned objects unreferenced in the tenant's storage; they are never served (no record points at them) and go with the tenant's storage lifecycle.
- **D (a reply made to be slow to read; R1-D-622, 24 Dec 2026):** the text of a reply is made in one pass over its HTML, and lines are trimmed without backtracking, so the time grows with the size (at most 10 MB) and with nothing else the sender chooses. A line of millions of characters can no longer exhaust the stack. Tests read twenty hostile patterns of 2 MB each and single lines as long as a message. Before, only a known recipient whose mail had passed the sender check could reach this code.

### 3.124 The shared rate limiter (`tenancy/0024`; PR-LDC-54, #129, R1-D-149)

- **I (what a counter reveals):** a row holds the tenant, the product's bucket name, the window and a count. The key (a public token, an address, a client id) is never stored; the row has HMAC-SHA-256 of the bucket and the key under the tenant's rate-limit sub-key of the product's blind-index root (PL1-C-05, R1-D-37; no new cryptography). Two tenants' hashes of one key differ, and a database reader cannot test a guessed token without the root key. **E (a write path without the ledger):** a hit writes no ledger row (R1-D-123), so it runs as `svc_rate_limit`, which may only select, insert and update the counter table under the tenant's RLS: it cannot delete, cannot read any other table, and is reachable from `app_rw` only, never from `app_ro` or an auditor role (the read-only reachability test covers it). **T (erasing evidence through the sweep):** the one deletion the owner allowed (#129) is enforced by the database: a restrictive policy admits a delete only where `window_end <= now()`, so even `app_rw` cannot delete a live window, and nothing else is deletable. Each sweep run writes one ledger entry with the count and the range of window ends. **D:** hits past the limit are capped at the limit plus one, so a flood updates one row and never grows it; windows are 1 second to 1 day; the limiter fails closed (an error, never "allowed") when the database is down. Rotating the blind-index root resets every counter, which only lets a client start a fresh window once.
- **D (a client that cannot tell when to retry; PR-UDF-102, R1-D-348):** `rateLimitError` sets `meta.retryAfterSeconds`, the field `toProblem` reads, so every 429 from `RateLimiter.consume` carries `retry_after_seconds` and `problemHeaders` gives `Retry-After` (IPB-10-09); the wait is the window's remaining seconds, 1 to 86,400, and reveals nothing beyond what `Retry-After` already says. `meta.retry_after` stays, with the same value.

### 3.125 Web snapshots as evidence (`connectors` `egress/governed`, `web-snapshot`, `connectors/0006`; PR-LDC-40, R1-D-117, R1-D-150, R1-D-176)

Designed in wave 14 (R1-D-150), built in wave 15 (R1-D-176; plan `docs/phases/R1-web-snapshot-plan.md`).

- **S (server-side request forgery):** the fetch goes through `EgressPort` only, the `governed` adapter. Each hop must be `https:` on port 443 with no user-info, a host name (an IP literal is refused) on the tenant's `int.web_snapshot.allow_hosts`. Every address the name resolves to must be public: IPv4 outside every IANA special-purpose block (RFC 6890; loopback, private, CGNAT, link-local and its metadata address, documentation, benchmarking, multicast, reserved), IPv6 inside global unicast `2000::/3` and outside `2001::/23`, `2001:db8::/32`, `2002::/16` and `3fff::/20` (so ULA, link-local, NAT64, IPv4-mapped and multicast are out). One refused address refuses the hop (a mixed DNS answer is how rebinding is staged). The socket connects to the address that was checked (the request's `lookup` returns only it), and TLS still verifies the certificate against the host name. At most 5 redirects, each hop checked and resolved again; a redirect to http, to another port, off the list or to a refused address is refused.
- **T (a copy that is not what was served):** the stored object is the body as received (decoded from gzip, deflate or br; the encoding recorded), with the final URL, the redirect chain, status (200 only), media type, `fetched_at` and SHA-256, in `connectors.web_snapshot` with the `connectors.web_snapshot.archive` ledger entry in the same transaction. A trigger keeps every fetched field immutable; only a quarantined row's scan may move it to `RELEASED` or `REJECTED`; there is no delete grant. `open` refuses bytes that no longer hash to the record (`IPB-SEC-015`, `hash_mismatch`).
- **E (active content):** no script runs: nothing is rendered and no sub-resource is fetched. The media type must be HTML, XHTML, plain text, PDF, PNG, JPEG, GIF or WebP (SVG is refused), and a binary type must start with its signature, so a page cannot pass as a PDF. The copy is scanned by the AV port (§3.113) and released only on `CLEAN`; `ERROR` keeps it quarantined until `rescan`, `INFECTED` rejects it. It is served only through `webSnapshotDownloadHeaders`: `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'`, `Cache-Control: private, no-store`.
- **D:** 10 MB and 20 seconds by default (25 MB and 60 seconds at most), one deadline for the whole chain including DNS; a `Content-Length` over the cap is refused before reading, the body is read capped, and decoding is capped too, so a decompression bomb stops at the cap. Each tenant has `int.web_snapshot.per_hour` (60) snapshots an hour through the shared rate limiter (§3.124).
- **I:** only the public URL is sent, with no cookies (none sent, none kept across hops), no `Authorization` or `Referer`, and a fixed User-Agent (`InfrabyxWebSnapshot/1.0`) naming no tenant; the tenant id never leaves in the request. The URLs are CONFIDENTIAL in the table (they show what a tenant is watching); the ledger entry names hosts and keeps the full URLs under its digest.
- **E (who may fetch):** a tenant user or service in its own tenant only. Agents (`IPB-SEC-004`), impersonation (`IPB-SEC-003`), external principals, break-glass, platform contexts and platform staff (`IPB-SEC-004`) are refused. Both switches are off by default (`int.egress.governed.enabled`, `int.web_snapshot.enabled`, R4), and an empty allow-list fetches nothing.
- **Residual:** the address ranges are from RFC 6890 and the IANA registries as known on 18 Nov 2026; www.iana.org was not reachable from the build session, so they are marked `[VERIFY]` in the code for the next review. The guard runs in the product's process; the deployment's network policy (or cloud NAT with egress rules, the IPB-01 alternative) should still deny the pod private ranges. A page can differ by client (a server may answer the platform's User-Agent differently from a browser), so a snapshot is evidence of what the platform was served. An object written before a failed database write is left unreferenced in the tenant's STORAGE (no record points at it).

### 3.126 Letterhead text, cover and subdomain on the tenant brand layer (PR-LDC-43, R1-D-153)

- **T (markup or script through the letterhead):** letterhead text is plain text: controls, bidirectional marks, `<`, `>` and character references are refused, and so is any text with a `javascript:`, `vbscript:`, `data:`, `file:` or `blob:` scheme, so even a renderer that auto-links has nothing to run. Renderers still escape it. The cover is a tenant-storage asset checked by content as the letterhead is (sanitised SVG only). **S (impersonating another tenant or the platform by subdomain):** a label is one lower-case host label. Service, product and channel names are reserved, `xn--` labels (homographs) are refused, and the host is unique group-wide across pack hosts and tenant domains (code and database triggers). A tenant learns nothing about other tenants' labels except that one is taken. **E:** every field goes through the layer's R3 maker-checker with the ledger entry in the same transaction; nothing changes DNS or certificates (the product's deployment).

### 3.127 Reading uploaded workbooks (`export` `readXlsx`; PR-LDC-31 reader, R1-D-154)

- **D (decompression bombs):** sizes, counts and ratios come from the central directory and are checked before any inflate. Every inflate is capped at the part's declared size, so a part that lies about its size is refused, never inflated further, and the total across parts is capped as well. **T/I (XML attacks):** no DTD is processed: a DOCTYPE or entity declaration is refused, and only the five predefined entities and character references are decoded, so there is no billion-laughs expansion and no external entity fetch. External relationships (links to other files or URLs) are never followed. **E (active content):** macro and ActiveX projects are refused, and a formula is never returned or evaluated, only its cached value. A value a product writes back out goes through `toXlsx`'s formula neutralising. **T (path traversal):** entry names with `..`, a leading `/`, a backslash or a NUL are refused, and nothing is written to disk. The AV scan (§3.113) still runs before the reader.

### 3.128 Storage compartments (`contracts` STORAGE, `connectors/storage`; PR-LDC-60, R1-D-158)

- **I (a board paper readable with the organisation's general key):** an object in a compartment (`BOARD_CONFIDENTIAL`, `SEALED`) is written only to that compartment's bucket under that compartment's SSE-KMS key. The adapter refuses to start when a compartment bucket or key equals any other bucket or key, and refuses a compartment write with no bucket or key configured; it never falls back to the class bucket or key. A key holder for general objects therefore cannot decrypt compartment objects, and the key policy of a compartment key can be limited to the roles that need it. **I (a tenant with its own CMK):** such a tenant must supply a separate key per compartment. A tenant key function that returns its general key, a missing key or a key shared with another compartment is refused at write, so an older single-key configuration fails closed. **T (moving an object between compartments):** a write or upload URL for an existing key in another class or compartment is refused, and an upload URL signs the compartment's key header, so the uploader cannot choose another key. **R:** the compartment is part of the object's location, read back on `get`; what the product records about access stays in its ledger. **Infrastructure (wave 15, R1-D-170):** the OpenTofu `platform` modules take `storage_compartments` (default `[]`) and create, per location, a bucket that copies its class's controls (AWS: Object Lock compliance with the class's retention, a locked DR copy replicated under the compartment key's DR replica, private, versioned, TLS-only; Azure: GZRS with the class's immutability policy and lock switch, Entra ID only, no shared keys; GCP: dual-region with a locked retention policy, uniform access, public access prevention) under a key of its own of the platform key's kind (AWS multi-region KMS key with a DR replica; Azure RSA-HSM 3072 in the primary vault; GCP HSM key in the multi-region ring); a precondition refuses a location without its own key or with a key equal to the platform key or another location's, and the `tofu test` of each cloud proves it. Only the existing principals reach the keys (AWS: the S3 replication role decrypts with the primary and encrypts with the DR replica; Azure: the vault-scoped CMK identity; GCP: the storage service agent). **Residual:** the AWS keys use the account's default key policy, as the platform key does; a product that wants a compartment key usable only by some workloads narrows its key policy and grants in its environment stack. The modules are tested against mock providers, never applied from here.

### 3.129 Text from uploaded PDFs (`contracts` PDF, `connectors/pdf`; PR-LDC-39, R1-D-160)

- **T (an unscanned or swapped file parsed):** `extractText` takes the AV port's result with the file and refuses before reading a byte unless the verdict is `CLEAN` and the scan's SHA-256 is the file's (`assertScannedClean`: `INFECTED` is `IPB-SEC-011`, anything else `IPB-SEC-015`); the bytes read from STORAGE must hash to it too, so a file replaced after its scan stays quarantined. **D (decompression bombs, deep nesting, huge content):** FlateDecode is the only filter inflated, each inflate capped at the smaller of the stream limit (16 MiB) and 200 times its compressed size, and all inflates together at 128 MiB; file size (25 MiB), pages (500, counted in the tree whatever `/Count` says), objects (100,000), and nesting of arrays, dictionaries, the page tree and form XObjects (32) are limited. A caller may lower a limit; a higher one is capped at the platform maximum. **D/E (a hostile file hanging or exhausting the product's process):** the parse runs in a `worker_thread` with its own V8 heap (256 MiB, at most 512), a 4 MiB stack, an empty environment and no inherited flags, and is terminated at its deadline (30 s, at most 120 s); out of time or memory is `IPB-SEC-013`. **E (active content):** only the catalog's page tree, page contents, fonts, ToUnicode maps and form XObjects are read; actions (JavaScript, Launch), the name tree, embedded files and annotations are never resolved, so nothing is executed, opened or fetched, and the parser has no network or file access. Encrypted files are refused (`IPB-SEC-010`), never decrypted. **I:** refusal details describe the structure, never the content; the text goes back to the caller only and is not logged. **Residual:** a file's ToUnicode map can make the extracted text differ from what the page shows, so extracted text is evidence of the text layer, not of what a reader saw; text follows content-stream order, so a generator that draws a line out of order gives that order; ArrayBuffers (the file and inflated streams) sit outside the V8 heap limit and are bounded by the size and inflate limits instead; the parser is the platform's own code, covered by hand-built hostile fixtures and not yet fuzzed.

### 3.130 Entitled reveal of a CONFIDENTIAL input in `explain` (`rules`; PR-LDC-59, #130, R1-D-157 (1), R1-D-173)

- **I (a value shown to the wrong person):** `explain` stays name-only above INTERNAL unless the caller holds a grant from `entitleReveal`. The platform refuses before it asks the product's `revealRule` when the input is not CONFIDENTIAL (REGULATED is never revealed; SECRET never enters rules), is not declared in the decision's version, or was not recorded; the decision is read under RLS, so another tenant's decision is not found. The grant names one input of one decision, for the principal and tenant that asked, and is used once within 60 seconds; the value goes back to that caller only, and nothing is written back (no decision-log update, no outbox event). The other sealed inputs stay name-only, although the sealed envelope (sealed at the highest class among them) is opened in memory to take the one value. **E (an agent, platform staff, support or a break-glass holder reading tenant inputs):** agents, platform contexts, any `PLT_*` role, break-glass sessions, impersonations and external principals are refused before the product's rule runs, and again when the grant is used. **T (forging or replaying a grant):** a grant is a frozen object recorded in the issuing service's private `WeakMap`; a copy, a JSON round trip, a look-alike or a grant from another instance is not in the map and is refused; first use removes it, so a replay is refused. No token, signature or key is involved. **R:** every reveal writes `rules.decision.input_revealed` in the same transaction (actor, decision, input, rule id and grant id as business ids, the purpose under the entry's digest, never the value); if the ledger write fails, nothing is returned. **Residual:** the product's `revealRule` is the product's own policy, and the platform cannot judge whether it is right; the purpose text is under the digest, so a product that needs it readable keeps it in its own record of the request; refused attempts are not ledgered by the platform (the product may log its own refusals).

- **R (repudiation and probing; owner answer #132 (4), (5); R1-D-187; `audit/0012`):** every reveal names a purpose code from the product's frozen list, kept as the business id `purpose:<code>` beside the purpose digest. Every refusal, at either step, is kept in `audit.security_event` (append-only for every role, by trigger and grants; forced RLS; written in its own short transaction as `svc_security_event`, which may only insert), so a refused attempt is on record although the attempt rolled back; the row holds the principal, the decision id, the input name, the reason, the purpose code and the rule id only after each passed a strict pattern, so a probe cannot plant a value or free text in it (a malformed name is left out, not stored). Refusals are counted per principal with the shared rate limiter (hashed key, no ledger row per hit); the threshold-th refusal within the window (5 in 15 minutes by default, settings `rules.reveal.refusal_alert_threshold` and `_window_minutes`, PLT_SECURITY_OFFICER, R4) publishes one `RevealRefusalsRepeated` per window through the outbox, ledgered by the service principal `svc_rules_security`, for the product's security on-call. A `revealRule` without the sink, the counter and the outbox refuses to start. **Residual:** the security events have no export yet (IPB-02-54's SIEM stream is a later piece); they are kept like the ledger until the owner's retention schedule says otherwise; a sink or counter failure fails the refused call loudly (a 500, not a silent refusal).

### 3.131 Dated, cited and locked rule parameters (`rules/0005`; PR-LDC-57, R1-D-146, R1-D-175)

- **T (a tenant or one person changing a statutory value):** a parameter schedule is written only in a platform context in `tnt_platform` (the service refuses with `IPB-UX-011`; forced RLS refuses a direct insert or update from any tenant context, and a `check` pins `tenant_id` to `tnt_platform`). Publication is the R4 request `rules.ruleset.publish` (platform checkers, maker ≠ checker, the R4 delay, the scheduled cut-over); the executor re-checks the platform context, the version's state, its approval id and its digest. A published version's body, digest and cut-over, and a retired version's end, are immutable (trigger); a correction is a new version with a required reason, and the type is fixed for the schedule's life. A dated parameter is locked: no setting is read for it and it has no default, so a tenant cannot override it. **R:** each decision records, per dated parameter, the value, the schedule key and version, the entry's date and its citation, in the same transaction as its ledger entry; every schedule write is ledgered (`rules.schedule.*`). **I:** none: the values and citations are public statutory text (`body` is PUBLIC); no tenant data enters a schedule. **D (a missing or out-of-bounds value):** no entry in force gives `UNDETERMINED`/`parameter_not_in_force` and an entry outside the rule's bounds gives `parameter_invalid`, never a guess; both reach the human queue. A rule set cannot be drafted against an unknown, unpublished or mistyped schedule. **Residual:** a wrong value approved by two platform people is applied until corrected (the citation and the ledger show who and when); the entry date is read as an India-time calendar day (R1-D-175 (1)), so a product in another zone must pass `asOf` at its own midnight.

### 3.132 Runtime fakes without the test runner (`@infrabyx/fakes`; PR-FBX-48, R1-D-181, ADR-0011)

- **Supply chain (a test toolchain in a production tree):** the port fakes moved to `@infrabyx/fakes`, whose runtime dependencies are `contracts`, `crypto` and `config` only, with no peers; a package test fails on any import of a test runner, container library, database driver or `@infrabyx/testing`. A product that wires fakes in a fixture environment no longer carries `vitest`, `vite`, `picomatch`, Testcontainers (`ssh2`, `docker-modem`) or `pg` in its production audit or image; the reference API's production deploy dropped from 635 to 422 packages, and the R1-D-174 `picomatch` waiver is gone.
- **E (a fake reaching production):** unchanged: a fake is never an adapter registered for `staging`, `pre-prod`, `prod` or `dr`; products keep failing closed above staging. Moving the fakes changes no behaviour: `@infrabyx/testing` re-exports the same objects (a test checks identity), and the contract cases still run against them.

### 3.133 Reads joined to an ambient mutation (`PgKernel.ambient` `joinReads`; PR-UDF-037, R1-D-188)

- **E (a read that writes, or runs with the app role):** a joined read runs on the ambient connection in a savepoint as the kernel's read role with `transaction_read_only` on; the savepoint is always rolled back, so a write is refused by PostgreSQL (`25006`) and nothing it did survives; the role, read-only flag and `app.*` settings come back with the rollback. Tested: the read's `current_user` is the read role, a table only the app role may read is refused, the ambient transaction is read-write as the app role afterwards.
- **I (a read seeing another tenant's or principal's uncommitted rows):** only a read with the ambient call's tenant, principal, scope and break-glass grant joins; support, external and platform service reads never join (their gates and roles stay); RLS applies inside the savepoint as in any transaction.
- **T (interleaved statements on one connection):** joined reads take the same one-at-a-time stack and in-flight wait as joined mutations (R1-D-92, §3.94); a concurrent sibling is refused (queued since §3.161), and a read still running when the ambient callback ends fails the transaction. Opt-in (`joinReads`, default false), so no running product changes behaviour.

### 3.134 Refusal label and retry wait in problem responses (`contracts` `toProblem`; PR-UDF-038, R1-D-189)

- **I (meta leaking through the problem):** only `meta.reason` matching `^[a-z][a-z0-9_]{0,63}$` (a label, never a value: an e-mail, a sentence or a 12-digit number does not match) and, on a 429 or 503, an integer wait from 1 to 86400 leave the platform; every other `meta` key stays inside, as before. Tested with value-like inputs.

### 3.135 OpenJDK Base64 intrinsic, CVE-2026-114938 (Keycloak customer image, Compose, test harness; owner answer #143, OWNER-WAIVER-CRIT-01, R1-D-192)

- **E (remote code execution before authentication):** HotSpot's Base64 intrinsic corrupts memory on x86-64 CPUs with AVX-512 VBMI (unpatched OpenJDK 17.0.6 and later). Keycloak decodes attacker-supplied Base64 before authentication (Red Hat RHSB-2026-018), so the identity provider is reachable from the internet through the ingress. The pinned base's `java-21-openjdk-headless` 1:21.0.13.0.9-1.2.el9 has no fixed build. **Mitigation:** the intrinsic is off on every node whatever its CPU: the customer image's entrypoint (`ipb-kc.sh`) appends `-XX:-UseBASE64Intrinsics` last to `JAVA_OPTS_APPEND` before `kc.sh`, so a deployment's own JVM options cannot drop it; Compose and the test harness set it for stock Keycloak, Gotenberg's pdftk JVM (`JAVA_TOOL_OPTIONS`) and OpenSearch (`OPENSEARCH_JAVA_OPTS`). The other shipped images carry no JVM (scan of 19 Nov 2026; `infra/docker/jvm-images.mjs`; a new image fails the static test until it is classified).
- **T (the flag turned back on):** `_JAVA_OPTIONS` is applied after the command line, and `JDK_JAVA_OPTIONS` and `JAVA_TOOL_OPTIONS` are read outside `kc.sh`; the entrypoint refuses to start (exit 64) when any of them names `UseBASE64Intrinsics`. A deployment that replaces the entrypoint loses this; the README and guide §7cp say to keep it or to set the flag and check the live JVM.
- **Assurance:** the image build fails unless its JVM resolves the flag to `false {command line}`; the `containers` job reads it from the live JVMs with `jcmd VM.flags` (Keycloak, OpenSearch) or the JVM's own flag dump (Gotenberg's pdftk during a real merge, LocalStack), including hostile `JAVA_OPTS` and `JAVA_OPTS_APPEND`. The CRITICAL waiver is scoped by purl to that one OpenJDK build, lives in the same required job, and ends on the earlier of a fixed image and 15 Dec 2026.
- **Four HIGH findings in the same OpenJDK build (R1-D-208, waived to 15 Dec under the standing rule):** CVE-2026-114939 (JGSS cross-realm tickets: the advisory limits it to sandboxed untrusted code; no realm configures Kerberos or SPNEGO); CVE-2026-114940 (JSSE TLS client: Keycloak is a client only to configured brokers and NOTIFY, never to a request-supplied address); CVE-2026-114941 (HotSpot compiler integer compression: high complexity, mainly a crash; no documented JVM flag; a crashed node restarts while the others serve); CVE-2026-114942 (vector masks: Keycloak does not load `jdk.incubator.vector`). Scoped by purl to the pinned build; a fixed Keycloak image clears them with CVE-2026-114938.
- **Closed for the platform's images, 1 Dec 2026 (PR-EQ-004, R1-D-375):** Keycloak's 26.8.2-3 rebuild (pushed 19 Nov) ships `java-21-openjdk-headless` 1:21.0.13.1.2-1.2.el9, Red Hat's fix (RHSA-2026:100567). Trivy 0.76.0 with the database of 1 Dec finds neither CVE-2026-114938 nor CVE-2026-114939 to 114942 in it (its database of 19 Nov still matched them, which is why the 19 Nov check found no fixed image). The customer image, Compose and the IDENTITY test image move to it; OWNER-WAIVER-CRIT-01 and the four HIGH waivers are removed, and no CRITICAL is waived. The flag and the entrypoint's refusals stay as defence in depth (Red Hat's notes could not be read from the session; owner question #244), and the `containers` job still proves them.
- **Residual risk:** the intrinsic off costs Base64 throughput only (the pure-Java path is used). Until 1 Dec the vulnerable code was in the image; products still on 26.8.2-0 carry it until they rebuild (guide §7gp). Products that run another JVM image, or override the entrypoint, carry their own decision (guide §7cp (4)).

### 3.136 DigiLocker start and keyed pulls (`connectors/0010` `connectors.kyc_digilocker_pull`, `KycPort.startDigilocker`; PR-UDF-040, R1-D-193)

- **S (the customer sent back to a page the product does not own):** `startDigilocker` refuses a return address that is not `https:`, carries a user name or password or a 12-digit run, or whose host is not exactly one of the tenant's allowed hosts (an adapter option, empty by default, so every start is refused until the product sets it), with `meta.reason: "return_url_not_allowed"` and before any vendor call. The sign-in address is built on Digio's gateway host constant, not taken from the reply [VERIFY the address form against Digio's sandbox]. Tested in the contract cases (http, another host, a look-alike suffix, user information) and the unit tests.
- **I (the key, the session or a document leaking through the new store):** a row holds the idempotency key and the consent session as SHA-256 only (each with its own prefix), the request's hash, a state and, once done, each document's STORAGE reference, issuer, evidence and signature result; never a document's content. Forced RLS by tenant; the ledger entry of each step names the row id (or the key's hash) and the action only. Tested: another tenant reads nothing and cannot write a row for the first, the key never appears in the table or the ledger, no storage key or session in the ledger.
- **T (a retry served another request's documents, or a session used twice):** a record is found by tenant, adapter and key hash, and its request hash covers the session and the sorted document types: another session or other types under the same key is `IPB-PORT-004` (`idempotency_conflict`). One record per session per tenant and adapter (a unique constraint), and every pull, keyed or not, still claims the session once in the replay store (400 days), so a second key on a used session is `consent_used`. A record moves once, from pending to done or refused (a trigger). A pull that reserved its key and died is finished by a retry with the key, which then takes the session's claim as its own; between the crash and that retry an unkeyed pull of the same session in the same tenant could also succeed (narrow, the same tenant's own call, accepted).
- **D / retention:** a record lives 24 hours (IPB-10-07's window; #144); an expired record is deleted when its key or session comes again, or by `purgeExpired` (ledgered). An interrupted pull can leave a copy of a document in the tenant's REGULATED STORAGE with no reference to it, as before this change; a retry writes new objects rather than overwriting.

### 3.137 Aadhaar OTP e-KYC for a notified RE (`connectors/0011` `connectors.kyc_aadhaar_otp_verify`, `KycPort.aadhaarOtpRequest` and `aadhaarOtpVerify`; PR-UDF-041, R1-D-194)

- **E (an RE that may not use Aadhaar OTP e-KYC using it):** only an RE notified under PML Act s.11A may (KYC Directions 2025 para 23 proviso (i) [VERIFY the paragraph]). Every adapter and the fake refuse both calls `not_configured`, as a definite refusal, unless built with `notifiedEntity: true`; the check runs first, before the adapter flag, the parse or any vendor call, so a refusal sends nothing and reads nothing. The router does not pass `not_configured` on to the next adapter. Tested in the contract cases (a counted vendor call) and the adapter tests.
- **I (the Aadhaar number or VID leaking):** `uid` is REGULATED, checked locally (12 digits, the first 2 to 9, Verhoeff; or a 16-digit Verhoeff VID; grouped forms refused) and refused `uid_invalid` before any vendor call; it goes in the one request body to the KUA and nowhere else: not in the URL, an answer, an error (fixed details; Zod errors carry no input), a log, a ledger entry or a stored row, and the adapter drops it when the call returns. Answers are checked for a 12- or 16-digit run before they leave. The e-KYC response is written to the RE's REGULATED STORAGE unchanged, unless it carries a number that reads as an Aadhaar number or VID: then it is refused `ekyc_holds_number` and not stored, because that number belongs only in the RE's Aadhaar Data Vault ([VERIFY] whether the KUA's response carries it; #145). The contract sweeps every answer, error and, with the PostgreSQL store, the ledger and the table.
- **I (the code leaking through the new store):** a row holds the idempotency key as SHA-256 and the request as an HMAC-SHA-256 over the transaction and the code, keyed by the idempotency key and the transaction together; no row holds either in clear, so the million six-digit codes cannot be tried against a row (#145). The result kept is the e-KYC's STORAGE reference, the evidence, the signature result and the last four digits (CONFIDENTIAL). Forced RLS by tenant; the ledger names the row, the key's hash, the state and the refusal label only.
- **T (a retry served another request's answer):** a record is found by tenant, adapter and key hash; another code or transaction under the key is `IPB-PORT-004` (`idempotency_conflict`). The first answer is kept (a result, or the vendor's `otp_invalid` or `otp_expired`) and returned to a retry without a vendor call; another key on a used transaction goes to the vendor, which refuses it. A record moves once, from pending to done or refused (a trigger). A vendor outage leaves the key pending, so its retry goes to the vendor again.
- **D / retention:** a record lives 24 hours (IPB-10-07's window, as #144), deleted on reuse or by `purgeExpired` (ledgered). A verify that stored the e-KYC and died before recording it leaves an unreferenced object in the tenant's REGULATED STORAGE; its retry is refused `otp_expired` (the transaction is spent). How long the RE keeps the e-KYC is the product's retention rule, not the platform's.

### 3.138 The shared no-Aadhaar rule, its scanner and the test-database sweep (`@infrabyx/contracts/aadhaar`, `infrabyx-aadhaar-scan`, `startPostgres({ beforeDrop })`; PR-UDF-042, R1-D-195)

- **I (an Aadhaar number or VID reaching a fixture, a test database, a log or a model prompt):** one rule, `findAadhaarLike` (12 digits with the first 2 to 9 and Verhoeff, or a 16-digit Verhoeff VID, plain or grouped in fours), is what the AI scrubber tokenises (IPB-03-27), what the KYC adapters refuse to store (§3.137) and what the platform's CI sweeps for: the fixtures, recorded vendor stubs and golden sets on every PR (`pnpm aadhaar:scan`), and the NN integration suite's database before it is dropped. A find fails the step; it is never allow-listed.
- **I (the finds themselves):** a find carries the kind, offsets and the last four digits only (`XXXX XXXX dddd`); the CLI prints file, line and that; the database sweep names schema, table, column and `ctid`. Neither prints, logs or stores more of the number; the scrubber slices the text it already holds.
- **E (the sweep's reach):** `scanDatabaseForAadhaar` is given a superuser client, which row-level security does not bind, so it reads every tenant's rows; it lives in `@infrabyx/testing` (a devDependency) and is meant for test databases only. The CLI reads only the paths it is given, follows no symbolic link and makes no network call.
- **T / D (what it does not see):** a number split by two or more characters (`\r\n`, `-`), digits other than ASCII, digits inside a run of letters for the sweep (which joins letters, so hashes and base64 do not fail it), UUID-shaped text, binary files and files over 5 MiB (named, not read), and every path outside the scan list (unit-test sources hold synthetic numbers). The masked form `XXXX XXXX dddd` and the keyword rule stay with the scrubber. #146 records these defaults.
- **R / availability:** if a `beforeDrop` hook throws, `end()` still drops the database and stops the container before it rejects, so a failed check leaves no database holding test data behind.

### 3.139 Bank account checks by mode and by key (`connectors/0012` `connectors.kyc_bank_account_verify`, `KycPort.bankAccountVerify`, `KYC_ADAPTER_FUNDING`; PR-UDF-043, R1-D-196)

- **T (money moved without approval, or twice):** a penny drop credits the customer's account, so the platform's Digio and IDfy adapters do not make one: they refuse `penny_drop` `IPB-PORT-002` `mode_unsupported` right after the parse, before the flag, the store or any vendor call, and their request bodies carry the pennyless mode only (`PENNY_LESS`, `nf_verification`). No silent fallback to another mode. For any adapter that does make penny drops, the port's contract is one vendor call per idempotency key: a keyed retry gets the first answer from the store, a penny-drop key left pending is refused `pending_unresolved` and never re-sent (P-07), and `kycMethodRouter` does not move a keyed check or a penny drop to the next adapter when one is unavailable (it may have reached its vendor). Tested in the contract cases (a counted vendor call) and the adapter tests.
- **R (who funds the credit):** `KYC_ADAPTER_FUNDING` states, per adapter, whether the provider or the tenant funds a penny drop, or that it is not yet known, with the source, so an LSP agreement can record that no LSP account is in the flow of funds (CF para 10(1)-(3)). Digio and IDfy are `unknown` [VERIFY] until each provider's documentation and the RE's agreement confirm it (#147). A statement only: the platform holds no account and moves no money.
- **I (the account number leaking through the new store):** a row holds the idempotency key as SHA-256 and the request (IFSC, account number, name, mode) as an HMAC-SHA-256 under a key derived from the idempotency key; neither the account number nor the IFSC is kept in clear, and no unkeyed hash of them is kept, as an account number is short enough to guess (#147). The result kept is the port's answer (status, mode, the name at the bank and its match, the evidence; REGULATED). Forced RLS by tenant; the ledger names the row, the key's hash, the mode and the state only. Answers and errors carry no account number and no Aadhaar-like number (the contract sweeps them with `findAadhaarLike`); a vendor's account name carrying six or more digits is refused.
- **S (another person's account passes as the borrower's):** the name is compared letter by letter in every script, and a name without a letter matches nothing (R1-D-786; before, two different names without Latin letters were a `match`). A name in two scripts is a `mismatch`, and a person looks.
- **T (a retry served another request's answer):** a record is found by tenant, adapter and key hash; another account, IFSC, name or mode under the key is `IPB-PORT-004` (`idempotency_conflict`), checked before any vendor call. A record moves once, from pending to done (a trigger); the mode cannot change.
- **D (a refused mode as an outage):** `mode_unsupported` uses `IPB-PORT-002`, the code the core router counts as unavailable; `tripsBreaker` does not count it, so a product asking for a mode an adapter lacks cannot open the KYC circuit. **Retention:** a record lives 24 hours (IPB-10-07's window, as #144), deleted on reuse or by `purgeExpired` (ledgered).

### 3.140 Liveness and face match by mode and by key (`connectors/0013` `connectors.kyc_score_check`, `KycPort.livenessCheck`, `KycPort.faceMatch`, `KYC_ADAPTER_RETENTION`; PR-UDF-044, R1-D-197)

- **S (a blink check passed off as another mode):** a product asks for `passive`, `active_gesture` or `active_voice`; an adapter that cannot honour it refuses `IPB-PORT-002` `mode_unsupported` right after the parse, before the flag, the store or any vendor call, and never falls back to another mode, and the answer names the mode used. IDfy's photo liveness is passive, so the adapter honours `passive` only [VERIFY] (#148); Digio has no liveness path. Tested in the contract cases (a counted vendor call) and the adapter tests.
- **T (a score read wrongly):** a score is a finite number from 0 to 1, and the answer names the threshold applied (`passed` is `score >= threshold`). An adapter reads a vendor score on its known scale (IDfy: `IDFY_SCORE_SCALE`, 1 [VERIFY]) and refuses one off it `IPB-PORT-003` `score_out_of_range`; it no longer guesses a 0-to-100 scale from a value above 1 and no longer clamps, which could turn a malformed answer into a pass. A threshold outside 0 to 1 is refused when the adapter is built.
- **I (frames or a face template leaking through the new store):** a row holds the idempotency key as SHA-256 per method and the request (the files' storage keys and SHA-256s, in order, and the mode) as an HMAC-SHA-256 under a key derived from the method and the idempotency key; no image, frame, template, embedding or storage reference is kept, in clear or as an unkeyed hash. The result kept is the port's answer (score, pass, threshold, mode, the evidence; REGULATED). Forced RLS by tenant; the ledger names the row, the method, the key's hash, the mode and the state only. Answers and errors carry no Aadhaar-like number (the contract sweeps them with `findAadhaarLike`).
- **I / R (what the vendor keeps):** `KYC_ADAPTER_RETENTION` states, per adapter, whether the vendor keeps a face template or embedding beyond the call (CF para 14(3)), with the source; Digio and IDfy are `unknown` [VERIFY] until each gives a written statement (#148). A statement only: what is sent to a vendor, and what the platform keeps or deletes, is unchanged.
- **T (a retry served another request's answer, or two answers for one key):** a record is found by tenant, adapter, method and key hash; other frames, another mode or other images under the key is `IPB-PORT-004` (`idempotency_conflict`), checked before any vendor call. A record moves once, from pending to done (a trigger); its method, mode and binding cannot change. `kycMethodRouter` keeps a keyed check with an unavailable adapter, so frames are not sent to a second vendor for one key.
- **D (a refused mode as an outage):** `mode_unsupported` does not trip the breaker (`tripsBreaker`, R1-D-196), so a product asking for a mode an adapter lacks cannot open the KYC circuit; the router moves on to the next adapter in the method's order. **Retention of the record:** 24 hours (IPB-10-07's window, as #144), deleted on reuse or by `purgeExpired` (ledgered).

### 3.141 The RE-hosted V-CIP launcher and its signed hand-off (`KycPort.launchVcip`, `VcipHandoffContext`, `VcipConductor`, `VCIP_REASON_CODES`; PR-UDF-045, R1-D-198)

- **S (a forged or borrowed hand-off):** the LSP signs the context with `signRegulatedMessage` under its KMS key (ES256, `kid`, `iat`, `jti`; G5, no new cryptography) and the RE side verifies it with `verifyRegulatedMessage` against the key ring of the LSP the context names (`issuers` by `lspId`), so one LSP's key cannot vouch for another's customers; an unknown LSP, an untrusted key or another RE is refused `handoff_invalid` before any vendor call or stored row. The call's tenant (when given) must be the context's.
- **T (a hand-off altered in transit):** the JWS is detached, so its signature is over the context presented: a changed field, a JWS over another context or a tampered signature fails it (`handoff_invalid`). The context is strict, bounded and checked again after the signature (`vcipHandoffTimeRefusal`).
- **R / replay (a hand-off used twice or late):** a verified `jti` is claimed in the replay store (durable and shared in production, as for DPoP), so a second use is `handoff_replayed`; only a verified message burns its `jti`, so a forgery cannot spend a real hand-off. A context lives at most 15 minutes and its signature must be fresh within the `iat` window (five minutes): a late one is `handoff_expired`, and a launched session no official starts lapses as `expired` (`launch_expired`) and cannot be started.
- **I (identity data crossing to the RE or back to the LSP):** the context carries ids and times only (no name, number or document; a field with a 12-digit run or an Aadhaar-like number is refused); the launch address is `https:` on the RE's exact hosts, with no user information and no number (`vcipLaunchUrlAllowed`). The manifest the LSP reads carries a `VCIP_REASON_CODES` code; an official's free text stays in the record, deprecated and never shown, and the conductor refuses or drops one holding an identity number. A manifest sweep (`findAadhaarLike`) is in the contract. `vcipStatus` reads under the call's tenant.
- **E (an LSP acting as the RE):** the LSP only hands over; the session is the RE's (`VcipConductor` on the RE's side), started by the RE's official (`startVcip({ …, vcipId })`, for the hand-off's customer only) and decided by that official as before (para 27(3)). **D:** a refused hand-off costs a parse, one signature check and, when verified, one replay claim; the router never moves a launch to another adapter, so one hand-off cannot schedule two sessions.

### 3.142 V-CIP webhooks verified without a vendor call (`KycPort.verifyWebhook`, `verifyKycWebhookWith`, `verifyStandardWebhook`, `standardWebhookKycVerifier`; PR-UDF-046, R1-D-199)

- **S (a forged provider event):** a delivery counts only with a Standard Webhooks `v1` signature (HMAC-SHA-256 over the delivery id, timestamp and raw body, C-13) that verifies in constant time with one of the provider's secrets from SECRETS (two during rotation); `v1a` is not read. Anything else is refused `IPB-API-018` (401) before the body is parsed and before any vendor call, so a forgery costs no read-back and reaches no queue. RFC 9421 is not approved (owner answer #150, R1-D-210: C-13 covers Standard Webhooks v1 only), and Digio and IDfy refuse `verifyWebhook` until their schemes are known.
- **T (an event altered in transit):** the signature covers the id, the timestamp and the exact bytes received, so a changed body, id or timestamp fails it (`signature_invalid`). A verified event is still only a trigger: the product reads the session back with `vcipStatus` (IPB-10-27), and only that is trusted.
- **R / replay (an old or repeated delivery):** a timestamp more than five minutes away either way is `timestamp_stale`; a verified delivery's id and timestamp are claimed in the replay store (durable and shared in production), so the same delivery twice is `event_replayed`, and only a verified delivery is claimed, so a forgery cannot spend a real id. A provider's retry (same id, new timestamp and signature) verifies again and the product's module inbox de-duplicates it by `eventId`.
- **I (identity data in the receipt or the refusal):** the receipt holds the delivery id, the session id (letters, digits and `. _ : -`, no 12-digit run or Aadhaar-like number, else `malformed_event`) and a time; a refusal carries a fixed label and never the body. The contract sweeps both with `findAadhaarLike`.
- **D (a flood of large or forged deliveries):** a body over 64 KiB is refused before it is read or a secret is fetched; a forged one costs one HMAC per secret and signature (at most two and eight); a signature header over 4 KiB is refused unread; nothing calls the vendor, so the product can answer within 2 s.
- **E:** none: the verifier decides nothing about the customer, and the official's decision is unchanged.

### 3.143 The approvals a checker may check (`ApprovalsEngine.listCheckable`, `CheckableApproval`, `tenancy/0025`; PR-UDF-047, R1-D-200)

- **E (a list that widens who may check):** the list only lists; it decides nothing, and `decide` checks every rule again when the checker acts. It keeps a request only when `decide`'s own private `checkerRefusal` (the action's checker roles after the tenant's tighten-only narrowing, its checker functions, the open level's roles) has no refusal, so the two cannot drift; the maker and anyone who has already decided are left out in the query, and an agent gets an empty list (IPB-02-10). No policy, level or decision path changes.
- **I (the sealed payload or the change leaking through the list):** the query selects only the id, action, summary, risk class, maker, times, level and counts; never `payload`, `payload_enc`, the digest, the data class or the diff, and a test asserts each item's exact keys. A person who may not check a request does not learn it exists from the list (they may still read it by id with `get`, as before). Another tenant's requests never appear: the read runs through the kernel under forced RLS on both approvals tables.
- **T / S (a crafted cursor):** the cursor is only a position (the last listed item's `created_at` and id, which the caller has seen); only its canonical base64url form with a real calendar time and an `apr_` id is accepted, anything else is refused before any read, and it is passed to the database as bound parameters. A cursor taken to another tenant positions that tenant's rows only. **D:** `limit` is 1 to 100; the action rule runs once per action per call; the keyset query reads a partial index of pending, unexpired requests (`tenancy/0025`, built concurrently, so writes continue while it builds). **R:** a read writes no ledger entry, as `get`.

### 3.144 Bank statement analysis (`StatementAnalysisPort`, `platform-statement`, `http-statement`, `connectors/0014` `connectors.statement_analysis`; PR-UDF-048, R1-D-202, ADR-0012)

- **I (statements leaving India or reaching a weaker store):** the port is REGULATED by default (`PORT_DEFAULT_DATA_CLASS`), every request field is classed REGULATED, and the router's method table names `analyse`'s payload, so the router refuses an instance that cannot carry REGULATED (`IPB-PORT-003`, `ResidencyViolationBlocked`) and a routing entry that disagrees with the adapter's descriptor (`IPB-PORT-005`) before any I/O. Each adapter declares `IN` and REGULATED and refuses, before its store or analyser, a call class other than REGULATED and an input outside the REGULATED bucket class (`IPB-PORT-003` `residency`); the report is written only to the REGULATED class under the request's prefix, in the inputs' tenant (the schema refuses another tenant's keys). Nothing fails over to a secondary. The HTTP alternative talks to one configured host only (the egress allow-list, HTTPS, no redirects), which must be an analyser processing in India under a DPA (#152); it is off and unproven.
- **I (content or identity in answers, records or the ledger):** the port carries STORAGE references and SHA-256s only; the answer is cut to its keys (`statementAnalysisResultOnly`); the in-platform report is a checksum summary (FI type, digest, length, format) with nothing from a statement; the subject reference never leaves the platform (not sent to the HTTP vendor) and may hold no Aadhaar-like number. A record holds the key as SHA-256 and the request as a SHA-256 of its canonical form, which binds the statements' own digests, so it cannot be tested against guessed subjects or keys without the statements; no input key, subject or statement is kept, and the ledger names the row, the adapter, the key's hash and the state only. The contract sweeps every answer and refusal with `findAadhaarLike`.
- **T (an altered statement analysed, or a report swapped):** every input's bytes are checked against its SHA-256 before the analyser sees them (`hash_mismatch`), and a missing one is refused (`input_missing`); the report's SHA-256 is computed on the bytes stored, and a product verifies it on read. A record keeps its binding (tenant, adapter, key, request, prefix) and moves forward only, its vendor reference set once (a trigger); a final answer is never overwritten.
- **T / R (one key, two analyses or another request's answer):** a keyed retry answers the first analysis with one analyser call; the key with another subject, statements or prefix is `IPB-PORT-004` before any analyser call; a call that left no answer is resent with the same analysis id as the vendor's reference (the vendor is expected to de-duplicate on it [VERIFY]). Another tenant can neither read a record nor collide with its key (forced RLS).
- **S (a forged notification):** no approved scheme fits an unnamed vendor (C-13 names its vendors; Standard Webhooks waits for #150), so the real adapters refuse `handleWebhook` `unsupported` and a product polls `status`; no unverified notification is ever processed. The fake verifies the approved C-22 profile (ES256, `kid`, `iat` window, `jti` replay store) and trusts only the state read back. **D:** at most 24 inputs; the HTTP adapter's responses are capped at 16 MiB with a 30 s timeout; a create is never retried by the egress client. **Retention:** a record lives 24 hours (IPB-10-07), deleted on reuse or by `purgeExpired` (ledgered); statements and reports stay under the product's STORAGE retention.

### 3.145 A product's own consent artefact beside a port's consent receipt (`ConsentArtefact`, `BureauPullRequest.consentArtefact`, `AaConsentRequest.consentArtefact`; PR-UDF-049, R1-D-203, R1-D-209)

- **E / R (a pull without a consent, or a consent the platform cannot see):** `consentRef` is unchanged: the port still refuses a pull or consent request without the product's `cpr_` receipt (owner answer #153). The optional artefact beside it is checked for its shape only: the platform cannot look it up, so the product asserts the consent behind it (granted, for the purpose and the RE, unexpired, not withdrawn), as it already checks a `cpr_` with `PurposeConsents` before the pull. The artefact is echoed on the report (`consentArtefact`, beside `consentRef`) and kept in the adapter's pull record, so the product's ledger entry for the pull names the artefact it relied on and an auditor can trace it in the product's consent ledger. An artefact cannot name a platform artefact (`cpr`/`cns` kinds and ids refused), so the two never blur.
- **I (personal data in the artefact):** an artefact is a label and a bounded identifier: no `@`, spaces or `+` (no e-mail or formatted phone), no standalone run of 10 or more digits, no Aadhaar-like number in any reading `findAadhaarLike` makes, no standalone PAN-shaped run; a refusal carries a fixed label, never the value, and the contract sweeps every answer and refusal for Aadhaar-like numbers. Neither the receipt nor the artefact is sent to the CIC or the AA (the CIBIL and Setu legs assert their requests).
- **T (an artefact read back as another):** the record keeps `consentRef` and `consentArtefact` as separate fields, and `consentInForce`'s text (`<kind>:<id>`, else the `cpr_`) is unambiguous (neither part holds a colon, a `cpr_` none). A call without an artefact answers exactly as before. **D:** both parts are bounded (64 and 128 characters) and the checks are linear.

### 3.146 The AA consent's FIU check and approval link (`AaConsentRequest.fiuId`, `AaConsent.fiuId`, `AaConsent.approvalUrl`, `aaFiuMismatch`, `aaApprovalUrlAllowed`, `setu-aa`; PR-UDF-050, R1-D-204)

- **I / E (FI shared with the wrong FIU):** when the product names its RE's FIU, a consent the AA reports for another FIU, or for none, is refused `fiu_mismatch` (definite) on the AA's own read-back before the adapter keeps a record or returns the consent, so the product never gets a link to show or an id to fetch under; the asked FIU is kept with the consent and every later read-back (status, revoke, fetch, notification) is refused the same way, so a consent the AA moves to another FIU fetches nothing. The comparison is exact. A request without `fiuId` is not compared (backward compatible, #154), so a product should always pass it. The refused consent stays PENDING and unapproved at the AA and lapses; no data can flow without the customer's approval.
- **S / I (a link that sends the customer elsewhere, or leaks):** the approval link is answered only while PENDING and only after `aaApprovalUrlAllowed`: `https:`, no user information, an exact host from the adapter's `approvalHosts` (no wildcard or suffix), bounded length, and no 12-digit run or Aadhaar-like number once every standalone RFC 9562 UUID is set aside (an AA's consent and link ids are UUIDs and may end in twelve decimal digits; owner answer #154; a UUID in the host is not set aside for the host match, and a 12-digit run anywhere else is still refused); otherwise the consent is refused `approval_url_not_allowed` before anything is kept. The link is never logged and never put in an error (the tests assert the refusals hold no link), and the product shows it to the customer only (never in an event). An AA's link lets the holder reach the customer's approval page, where the customer signs in at the AA [VERIFY], so it is handled as CONFIDENTIAL.
- **I (the product's references):** the consent receipt and the product's own artefact (§3.145) and the FIU id are never sent to Setu (the leg asserts its requests); Setu records the FIU behind the product instance. **T:** a notification is still never trusted; the consent, its FIU included, is read back from the AA. **D:** the create now reads the consent back once before answering (one more request), with the egress client's existing limits.

### 3.147 Work Inbox snooze (`InboxService.snooze`, `unsnooze`, `workflow/0005` `workflow.inbox_snooze`; PR-LDC-46, R1-D-206)

- **E (hiding work from someone else):** a snooze is per person: it hides the item from the principal who wrote it and from no one else, so a role item stays in front of every other holder. Only a principal who already sees the item may snooze it, by the inbox's existing rule (the user assignee or a holder of the assignee role, never the excluded maker); anything else answers `NotFoundError`, so the call discloses no item. No role check or policy is added.
- **D / R (a due item or an escalation lost from view):** a snooze ends no later than the item's due time (a later one is refused), is at most 30 days (in the service and as a table CHECK), and is refused on an escalated item or an escalation; every read also treats a snooze as over once the item is escalated or past due, so even a snooze written earlier never hides it. Escalation timers do not read snoozes, so a snoozed item still escalates on time. Reappearance needs no timer or poller: each read compares the time with `now()`. Snooze and unsnooze are ledgered in the same transaction; unsnooze sets `cleared_at` (no delete grant), so the history stays.
- **I (tenancy):** forced RLS by tenant on the new table, as `inbox_item`; ids and times only (INTERNAL), no title or personal data.

### 3.148 The `toXlsx` layout options and typed formula cells (`xlsxFormula`, `XlsxSheet.conditionalFormats`, `page`, `rowLayout`; PR-LDC-52, R1-D-207)

- **T / E (formula injection, CWE-1236):** text from data is never a formula: string cells keep `neutraliseFormula` and are written as inline strings, and a formula is only a value `xlsxFormula` made in the same process (a module-private `WeakSet`), so a string, a JSON round-trip or a look-alike object from data is written as text or refused by its column. The product writes the formula text, so a product that builds one from user text must quote it itself; the writer still refuses, outside string literals, `[` and `]` (external workbook references), `|` (DDE, the classic `cmd|' /C …'!A0`) and the functions that fetch, link, run code or reveal the workbook's path and environment (`WEBSERVICE`, `IMAGE`, `HYPERLINK`, `RTD`, `CALL`, `REGISTER`, `REGISTER.ID`, `EXEC`, `STOCKHISTORY`, `INFO`, `CELL` (owner answer #156), with or without `_xlfn.`), and a leading `=`. The list is a deny list (#156); conditional formats take no expression at all: the writer builds each from typed values, with text quoted (quotes doubled) and SEARCH wildcards escaped.
- **I (exfiltration on open):** with no external reference, DDE or fetching function, a formula can read only the workbook itself; recalculation on load (`fullCalcOnLoad`) therefore reaches nothing outside it. Print names and filters are sheet-local defined names the writer makes; a caller's named range is checked as before.
- **D:** every new element is bounded (outline 0 to 7, colours six hex digits, formulas 8 192 characters, conditional values 255 characters, print areas inside the grid) and counts against the existing uncompressed byte cap.

### 3.149 The origination contract and the mock lender (`contracts` `events/origination.ts`, `fakes` `FakeLender`, `crypto` `localRegulatedSigner`; PR-UDF-051, R1-D-217)

- **S / T (a forged or altered lender decision, KFS, sanction letter or disbursal):** the four are regulated messages; an LSP accepts one only with a detached JWS that verifies against the lender's pinned key ring (`verifyRegulatedMessage`: ES256 only, `kid`, `iat` window, `jti` replay). The contract cases prove a JWS fails with another key under the same `kid` and after any data change. RFC 9421 in transit is not offered (not approved, #150).
- **E (a test key in production):** `localRegulatedSigner` makes an in-memory key for tests and fakes; its doc and the guide say a real producer signs with its KMS key (C-22). `FakeLender` emits `environment: "test"` envelopes only, and its `kid` is not one any production key ring lists.
- **I (personal data in the journey's messages):** applicants travel by reference only, documents by id and SHA-256, evidence by `storage:` key or https URI with its hash; the cases sweep every message for Aadhaar-like numbers. Money is integer paise, never a float. **R:** every message names its Specification idempotency key in `subject`, so an LSP's inbox de-duplicates redeliveries.
- **D:** the eligibility call is bounded by the 3 s budget and an idempotency key; a changed body under a used key is refused.
- **S / T (a forged or altered `DisbursementFailed`; PR-UDF-092, R1-D-344; PR-053, R1-D-350):** a forged failure could prompt an LSP to ask a borrower for another bank account. Since `contracts` 1.60.0 it is a regulated message (owner-approved PR-053): the lender signs it (a detached JWS over the CloudEvent) and the consumer refuses it unsigned or wrongly signed with `signature-invalid`. The schema keeps the lender's words free of links and account-like numbers.
- **T (a forged return of a settled payout; PR-053 §3, R1-D-350):** a return is told by the signed event with `returned_utr` and `returned_at`, both or neither (the schema refuses one alone); the consumer checks that `returned_utr` names a `LoanDisbursed` of the same `loan_id` before it moves that payout to returned, and shows only the UTR's last four characters. A re-payout is a new signed `LoanDisbursed` with its own `cooling_off_end` (the look-up period restarts; [OWNER-DECIDED 30 Dec 2026, on research]). **Residual:** the strict schema refuses the two fields on a consumer still on 1.59.0, so consumers move before a lender sends them (guide §7ge).

### 3.150 Documents by reference, eSign and eStamp evidence and the execution pack (`contracts` `events/documents.ts`, `crypto` `signDocumentJws`, `fakes` `FakeLender`; PR-UDF-053, R1-D-219)

- **T (a document swapped or altered in transfer):** a document travels by reference with a detached document JWS (the C-22 profile, `typ: ipb-document+jws`) over `{ document_id, version, sha256 }`; the consumer verifies it against the producer's pinned keys before download and the bytes against `sha256` after. The JWS binds identity and version, so a valid document cannot be presented as another one. No new primitive (owner question #158).
- **I (a document URL leaking):** `GET /v1/documents/{id}` answers an `https` URL living at most 15 minutes (`DocumentRetrieval` refuses longer), hosted in India (`data_residency: "IN"`); the URL is a bearer capability, so it is never logged or put in an event, only in the call's answer. **S / R (forged eSign or eStamp evidence):** `ESignCompleted` and `EStampCompleted` are regulated messages; the lender refuses one without a JWS, with one that does not verify against the LSP's key ring, or with a reused `jti` (`signature-invalid`), and refuses evidence for a document it never shared. `ESignCompleted` requires the ESP transaction, the certificate summary and the signed hash, and a signing time inside the certificate's validity: "never a bare flag".
- **E (a test key in production):** the fake lender's document and message keys and `lspSigner()` are in-memory test keys (§3.149); a real producer signs with its KMS key.
- **Residual:** the execution-pack manifest has no Specification carrier yet; until PR-047 is decided it travels as a JSON document with the same JWS, so its integrity is covered but its schema is a platform convention, not a Specification contract.

### 3.156 Named tenant keys in STORAGE (`ObjectMeta.keyRef`, `S3StorageOptions.tenantNamedKmsKeyIds`, `tenantKeyRefPrefixes`, `resolveStorageKeyRef`; PR-UDF-058, R1-D-227)

- **E / T (a caller choosing the key):** a caller names a reference only; the adapter's configuration maps it to a key id within the object key's tenant (itself tied to the caller's tenant), and a reference shaped like an ARN, `mrk-` id or UUID is refused, so no caller can direct an object to an arbitrary or another tenant's key. A caller's tag cannot claim a reference: the adapter alone writes `ipb-key-ref`.
- **I (key sharing):** as PR-LDC-60, a named key equal to a class or compartment key, to another reference's key, or (in a compartment) to the same reference's key elsewhere is refused, so revoking one lender's key never touches another lender's or the platform's objects. A tenant with its own CMK cannot use named keys (C-17's purge covers all its objects). Named keys only in `CONFIDENTIAL` and `REGULATED` (and, from PR-UDF-066, `QUARANTINE`: §3.164): audit anchors and public assets stay on platform keys.
- **D (a lender revokes or disables its key):** reads and writes of that lender's objects fail with `IPB-KMS-001` `storage_key_unavailable` (no fallback, no generic 500); objects under platform keys, and transient KMS errors, keep `IPB-PORT-002` and the router's read failover. Retained objects stay locked but unreadable until the key returns; the guide says to settle this in the lender contract. With S3 Bucket Keys on, a revocation takes effect when S3's bucket-level data key expires (owner question #165).
- **R:** the reference (not the key id) is recorded on each object and returned by `get`, so audit and export show which key protected it; the lender's own CloudTrail records the platform's use of its key. An overwrite cannot change an object's reference (`key_ref_changed`).
- **I (disclosure of key ids):** an upload URL signs the key-id header, so the uploader is given the key id (as for compartments); a KMS key id is an identifier, not a secret, and the key policy still limits its use to the platform's role.
- **D / R (Bucket Key off, R1-D-229):** a named key configured `{ keyId, bucketKey: false }` writes its objects without S3 Bucket Keys, so a lender's revocation takes effect immediately rather than when the bucket-level data key expires, and the lender's CloudTrail shows a KMS call per object operation; the price is one KMS request per object read and write (a recurring cost). Default stays on; the choice is per lender, with its key policy.

### 3.165 Text extraction from a file under a revoked named key (`connectors` `PdfTextExtractor`; PR-UDF-067, R1-D-241)

- **I (key detail in the error):** when the STORAGE read is refused with `IPB-KMS-001` `storage_key_unavailable` (§3.156), `extractText` throws a fresh `IPB-KMS-001` whose `meta` is that fixed label only: not the object's key reference, the vendor's error name, the key id or ARN, nor the STORAGE error as `cause` (an AWS message can name the key ARN). The detail is a fixed sentence. Tested with a STORAGE fake whose error carries a reference, a vendor name and an ARN in its cause.
- **D (a revoked key read as an outage):** before, the refusal was wrapped as `IPB-PORT-002` `unavailable`, so a caller could retry a read that cannot succeed until the lender restores its grant; now it sees the 503 `IPB-KMS-001` with the label and can tell the user the lender's key is unavailable. Every other read failure, an `IPB-KMS-001` with another reason included, stays `IPB-PORT-002`.
- **T / E:** unchanged. The AV proof and the hash check still run on the bytes read, and nothing is read or parsed when the key is unavailable; there is no fallback to another copy or key.
- **Residual:** other readers that swallow STORAGE errors (the ClamAV adapter and `FakeFileScan` report a scan `ERROR` `unavailable`; `brand` maps a read failure to `IPB-STOR-001`) do not yet distinguish a revoked key (R1-D-241 (4)); they fail closed. No new port, adapter, setting, table or algorithm.

### 3.151 The GRC port and the §6.15 events (`GrcPort`, `generic-grc`, `FakeGrc`, `contracts` `events/grc-events.ts`; PR-FBX-51, R1-D-220, ADR-0013)

- **I (personal data reaching a GRC system):** §9.2 lets a GRC system hold references, hashes, aggregate counts and masked sample ids only. Every event schema refuses an Aadhaar-like number (`findAadhaarLike`, letters joining so digests are not read as numbers) or a PAN anywhere in the data, unknown fields included, and every adapter checks the raw body the same way before the schema and before any request (`IPB-PORT-003` `personal_data`); people are role codes or references, samples masked (`GRC_MASKED_ID`), evidence a reference with its SHA-256. The port carries at most CONFIDENTIAL (`data_class` above it), `IN` only; the obligations answer is cut to the §9.2 fields, never the text. The OH13 incident copy carries the schema's fields only (`securityIncidentClockCopy`).
- **I (egress):** the generic adapter talks to one configured host (egress allow-list, HTTPS, no redirects, 4 MiB answers, 10 s timeout), which must be India-resident; it is off and unproven until a counterparty sandbox exists. Its bearer token is read from SECRETS on every call, never from the environment; §9.2's mTLS-bound client credentials are not built yet (#159).
- **T / R (a duplicate or rewritten record):** every POST carries an `Idempotency-Key` (the caller's, else the event's own Specification key), so a resend is safe and is retried like a read; the key with another body is refused (`IPB-PORT-004`) by the fake and expected of the counterparty (`422`). An incident update at or below one taken is refused `out_of_order`, so a stale update cannot overwrite a later status. Hash-chaining of evidence stays with the producing product's audit ledger (§9.2), not this port.
- **S:** inbound GRC webhooks are not part of this port; obligations are pulled over the authenticated client. **D:** pages of at most 200 obligations; a cursor is opaque, bound to its query, and a foreign one refused (`invalid_cursor`). **Retention:** the platform keeps nothing (no migration); records live at the GRC system under its retention.
- **I / S (CERT-In fields and the client credential, R1-D-229):** `cert_in_category` (a fixed code list) and `cert_in_report_by` (a time no later than `detected_at` + 6 h) are clock fields with no personal data, under the same personal-data refusal as the rest of the payload. The `generic-grc` bearer token is acceptable only while the adapter is off and unproven: the §9.2 mTLS-bound client credentials are required before any staging-or-above connection is enabled.

### 3.152 Staff and RE-administrator notifications by role (`notify` `notifyStaff`, `enqueueStaff`, `deliveryReceipt`; `contracts` staff classes; PR-UDF-052, R1-D-222)

- **I (personal data in a staff subject or message):** a staff class declares its variables; NOTIFY refuses (`IPB-NTF-007`) an undeclared one and any value holding an e-mail address, a phone number, a PAN or an Aadhaar number or VID (`findAadhaarLike`), before anything is recorded, and never echoes the value in the error. A subject variable must be a reference or code (no spaces, no run of 10 or more digits). In-app and push titles of staff classes may use only `subject_variables` (a finding fails boot), and a tenant's own staff email subject likewise (template lint at save and at every delivery and preview). Only in-app and email are allowed, so nothing reaches SMS, WhatsApp or push.
- **E / I (the wrong people or another tenant):** holders are found inside the recording transaction, from `tenancy.membership` and unrevoked `tenancy.function_assignment` rows under forced RLS with the tenant also named; only `active` people of type `user` (never agents or service accounts); the request has no tenant or address field, so one call never leaves the context's tenant. Platform, service and agent roles are refused. Tested: a holder of the same role in another tenant receives nothing, and another tenant cannot read the receipt.
- **R:** one delivery row per person and channel, and the ledger entry `notify.notification.create` covers the roles, the resolved ids and the outcome, `no_recipients` included; replays are ledgered.
- **T / S (sending a staff class to anyone):** `send` and `enqueue` refuse a staff class, so role resolution and the variable checks always run.
- **D:** at most 10 roles per call and 1,000 recipients (more is refused); the idempotency key makes a retry a replay.
- **Residual:** a product's vendor-side email template (`templates.email.key`) is not visible to the platform; its subject should use only `subject_variables` (guide §7dh), and the value checks bound what it could show. Detection of personal data is by pattern: a person's name in a body variable is not detected (subject variables cannot carry spaces). The operator's team is reached in the operator's own tenant; cross-tenant fan-out is not offered (#160).

### 3.153 Borrower email attachments, the delivery receipt and the verified email (`NotificationRequest.attachments`, `EmailMessage.files`, `notify/0008`, `CustomerIdentityPort.startEmailVerification`, `connectors/0015` `connectors.customer_verified_email`; PR-UDF-055, R1-D-224)

- **I (a confidential document leaving by email):** IPB-01 sends CONFIDENTIAL content by secure link. NOTIFY attaches only `GENERAL` and `PUBLIC_ASSETS` objects, never a compartment, `REGULATED`, `AUDIT` or `QUARANTINE` object; a CONFIDENTIAL one needs the platform setting `ntf.email.attachments.confidential` (off, security officer, R4) **and** an adapter that is `IN` with `maxDataClass` CONFIDENTIAL, and then the call itself is raised to CONFIDENTIAL so the adapter's own class check applies. No adapter qualifies today (SES and Brevo are INTERNAL), so the setting alone cannot weaken the rule (#161). Attachments are off per tenant until `ntf.email.attachments.enabled`, and only for urgent non-marketing classes (never a digest). **I (another tenant's document):** a key outside the caller's tenant is refused before anything is written and again at send; STORAGE keys carry the tenant.
- **T (bytes swapped or re-rendered between the store and the inbox):** the request names each document by SHA-256; NOTIFY reads the object at send and refuses (`IPB-PORT-003` `sha256`) bytes that differ, and the adapter checks the digest again over the exact bytes it hands to the vendor (SES `RawContent`, Brevo base64 of the same bytes); nothing decodes or re-encodes them. **T (active content under a document's name, IPB-02-44):** the declared type must equal the stored content type and the bytes' magic number (PDF, PNG, JPEG only), and the file name is a plain name whose extension fits the type (no path, no control characters). **R:** the delivery row keeps each sent file's SHA-256 and size with the vendor message id, written with its ledger entry in the same transaction (the entry's digested payload holds the hashes); file names, which may name a person, are kept only on the notification row (CONFIDENTIAL) and never put in a ledger payload. **D:** at most 10 files and 10 MiB together, checked by NOTIFY and by the adapter before any request; an adapter without `attachments: "native"` is refused (`unsupported`) rather than dropping files silently.
- **S (someone else's address bound to an account):** the capture is off until `int.identity.customer.email_capture.enabled`; it starts only with a valid DPoP proof by the key of a signed-in (active) device of that account and finishes only with the same key, the same account, the same address (its hash bound in the challenge) and the six-digit code (CSPRNG) sent to that address through NOTIFY. **I / T (codes):** only the code's salted SHA-256 and the address's hash are stored on the challenge; the code is never stored, logged or returned; a verification challenge is never accepted as a sign-in. **D / brute force:** the account's `auth.otp` guard applies unchanged (send limit and window, resend interval, tries per code, back-off, lockout, all `int.identity.customer.otp.*` settings), shared with sign-in codes. **I (the address at rest):** one row per account, `email` and `user_id` CONFIDENTIAL, forced RLS by tenant, written through the kernel with a ledger entry that names the account's hash and the time, never the address. **Retention (owner answer #161 (3), R1-D-233; R1-D-235):** the row is kept while the account is open, replaced by a later proof, and deleted when the account is closed (`retireLogin`) or on the borrower's erasure request (`eraseVerifiedEmail`), each deletion ledgered; the delete grant is on this table only and only the deletion's kernel action may use it (§3.159).

### 3.157 No-cache presigned downloads (`NO_CACHE_PRESIGN_CLASSES`, `PRESIGN_NO_CACHE`, `S3Storage.presign`; PR-UDF-060, R1-D-230)

- **I (device and webview caches keeping a REGULATED document):** a presigned GET from a `REGULATED` or `CONFIDENTIAL` bucket (compartments included) signs the overrides `response-cache-control=no-store, private` and a past `response-expires`, so the store's response forbids iOS, webview, browser and shared caches from keeping the document after the 300-second URL has expired. The overrides are part of the SigV4 signature and come from the bucket the URL reads from, never from the caller, so a caller cannot drop or weaken them, and an edited URL fails the signature. **Residual:** `Pragma` cannot be signed (no S3 override); HTTP/1.0 caches still honour the past `Expires`, and a client that would obey only a response `Pragma` is not covered (a product needing it proxies the bytes). Headers are advice to well-behaved clients: an app that writes the body to its own storage, or a user's screenshot or "save to Files", is outside them (the product guide says so). Other classes are unchanged.

### 3.158 Udofin's `udf_ext` v1 fields and `CoolingOffExitAnswered` (`@infrabyx/contracts/events` origination; PR-UDF-061, R1-D-232)

- **I (more personal data to the lender):** `ApplicationSubmitted.economic_profile` (age, occupation, monthly income, income source) and the household figures are CONFIDENTIAL personal data on the existing LSP-to-lender flow. They are figures and codes, never documents or identifiers; `consent_purposes` must name one of the application's `consents`, so the schema refuses a purpose answered by no consent the event carries. A product sends them only under the consent it names (DPDP purpose limitation).
- **S, T (phishing through the lender's words):** `status_text`, `reason_texts`, `penal_charges_text`, `exit_terms`, the Annex names and `payment_instruction` are free text from the lender that a product shows the borrower. Control characters other than tab and line breaks are refused, and products render them as text, never markup (guide §7dn). `payment_instruction` refuses any link (`scheme://`, `upi:`, `www.`, `domain.tld/`), so a tampered or spoofed answer cannot carry a payment page.
- **S, T (an unsigned money instruction):** `CoolingOffExitAnswered` carries an amount and how to pay it, but is not a §3.6 regulated message until the Specification lists it (owner question #166; proposed in PR-047 §5). Until then it is taken only over the lender's authenticated channel (mTLS and RFC 9421 per §3.6 transport). Products never collect the money themselves (CF para 10) and never act on the instruction automatically.
- **SSRF and content swap (`kfs_url`):** an `https` URL from the lender, without credentials or a fragment, meant for the borrower's browser. Products do not fetch it server-side; the KFS bytes come through `GET /v1/documents/{id}` (§3.150) and are checked against `KFSIssued.document_sha256`.
- **T (accepting another KFS):** `BorrowerAccepted.kfs_version` and `kfs_sha256` let the lender refuse an acceptance of a KFS other than the one it issued (`kfs_mismatch`, in the mock lender and its contract case).
- **I (device tracking):** `device_ref` is the LSP's own reference, never a hardware or advertising identifier.
- **No new port, adapter, setting, table or algorithm.**

### 3.159 Deleting the verified email at account closure or on erasure (`connectors/0016`, `CustomerAuthStore.deleteVerifiedEmail`, `CustomerIdentityPort.eraseVerifiedEmail`, `retireLogin`; owner answer #161 (3), R1-D-233, R1-D-235)

- **I (an address kept after the borrower left or asked):** `retireLogin` deletes the account's `connectors.customer_verified_email` row after its devices are forgotten and before the IdP frees the login, so a retry after an IdP failure still finds the account; `eraseVerifiedEmail` deletes it on the borrower's erasure request whether or not the capture is on. A store that can save an address but not delete it makes both refuse (`IPB-PORT-001` `unsupported`) before anything changes, so no closure or erasure silently leaves one. The platform keeps no other copy: ledger entries name the account by hash, the verification challenge keeps only the address's hash, and NOTIFY's deliveries keep a recipient reference, not the address.
- **T / E (deleting what should stay, or another tenant's row):** `connectors/0016` grants DELETE to `app_rw` on this table only; no other connectors table and no other role gains one (an integration test lists every connectors table `app_rw` may delete from). A trigger refuses every delete unless the kernel transaction's action is `identity.customer.verified_email.delete` (set by the kernel, as the consent #95 purge), so a product's own SQL under another action cannot delete the row. The forced tenant policy of `connectors/0015` scopes the delete to the caller's tenant. The kernel refuses a `delete` verb to agents (IPB-03), so a Vidhi agent cannot erase.
- **R:** each deletion and its ledger entry are one transaction (action `identity.customer.verified_email.delete`, the account's hash, `before` the verified time, `after` the reason `account_closed` or `erasure_request`, whether a row was found and the erasure request's reference); a repeated call deletes nothing, does not fail and is ledgered with `found: false`, so the request's handling is on the record. A product that runs its closure or erasure in an ambient kernel transaction gets the deletion joined to it.
- **Residual:** the address may still sit in the email vendor's logs (under the vendor's retention) and in any copy the product keeps itself, which the product's erasure workflow handles; the borrower can prove an address again after an erasure, which records a fresh row. A login retired because the operator reports the number recycled also deletes the row, as the account is disabled (owner question #167).

### 3.160 The signed execution pack, the v2 document JWS and per-subject envelopes (`ExecutionPackIssued`, `signDocumentJwsV2`, `originationSubject`; PR-UDF-061 items 12 to 17, PR-047, R1-D-236)

- **S, T (an execution pack or an exit answer from someone else, or changed on the way):** `ExecutionPackIssued` and `CoolingOffExitAnswered` are now §3.6 regulated messages (owner's approval of PR-047, 20 Nov 2026): a consumer verifies the detached JWS against the lender's pinned keys and refuses an unsigned or wrongly signed one with `signature-invalid` before acting. This closes §3.158's unsigned money instruction; `payment_instruction` still refuses any link.
- **T (an invalid execution):** the pack tells the LSP how each document is executed. The schema refuses eSign or DSC for an IT Act First Schedule instrument (a promissory note, a power of attorney, …), an executed document that names no instrument or no signer, a signer outside the four roles, stamp evidence on a document that needs none or in another State than the pack's, deficient stamping (duty paid below the duty stated), a quoted enclosure no document furnishes, and a KFS other than the one the borrower accepted (`kfs_sha256`). A business-purpose loan without the declared wilful-defaulter covenant is refused.
- **T (a document relabelled, moved to another application or swapped for one of another size):** the v2 document JWS (`typ: ipb-document-v2+jws`) also binds `type`, `media_type`, `size_bytes` and `application_id`, so a tampered `DocumentShared` or retrieval answer fails verification before the download, and the consumer checks the bytes' length as well as their SHA-256. **Downgrade:** a v1 JWS still verifies (older producers) and binds only id, version and hash; a consumer sets `requireV2` once its lender signs v2 (owner question #168). Same C-22 profile, key and ES256: no new primitive, key type or algorithm (crypto registry entry added).
- **D, T (stuck or misordered inboxes):** the envelope `subject` is now the aggregate id (the application for its origination events, the loan for servicing) and `seq` counts per subject (§3.2, §3.5), so one application's decision, KFS, sanction letter and pack arrive as one ordered stream and a consumer's gap parking and replay work per aggregate; a lender-wide counter read per subject would have looked like permanent gaps.
- **I:** no new personal data: the pack carries references, codes, hashes and amounts; `language` is a BCP 47 tag; the mock lender's PDFs are synthetic, say so on their first page, and are test only.
- **No new port, adapter, setting, table or migration.**

### 3.161 Another principal, another tenant and queued calls in an ambient mutation (`PgKernel.ambient`; PR-UDF-062, R1-D-237)

Supersedes the "refused" parts of §3.58's joined-mutation bullet and §3.133's T bullet: another principal of the tenant now joins, another tenant's call runs on its own, and a concurrent sibling waits instead of being refused.

- **S, R (a write or ledger entry under another principal):** a joined call by another principal runs in a kernel savepoint with its own `app.*` settings, so `app.actor_id` is its own while it runs: RLS policies that read the actor, the ledger's insert policy (`actor_id = app.actor_id`) and the statutory capture trigger all see that principal, and its ledger entries name it. The settings of the call it was made from are put back on every path (released, rolled back or refused) before any other call may use the connection; a joined read's settings, role and read-only flag go with its always-rolled-back savepoint (§3.133). Tested: inside the joined call the actor is its own; afterwards a statement in the ambient transaction sees the ambient principal again, after a throw and after an SQL error; an insert naming another actor is refused (`42501`); ledger rows name the principal that wrote them; a nested call restores the outer joined call's settings.
- **E (a grant or gate skipped by joining):** another principal is refused when it or the ambient call carries a break-glass grant or support access, or it is an external principal or a service reader, because their own transactions run grant and gate checks (break-glass preflight, support grant, external grant, reader roles) that a joined call does not. The ambient call's scope and the app role are still required; agent and impersonation guards (`assertMayMutate`) run before any call joins.
- **I (another tenant's uncommitted rows):** another tenant's `mutate` or `read` is never joined: it runs as if no ambient mutation were open, in its own transaction on another connection, so RLS keys it to its own tenant and neither transaction sees the other's uncommitted rows (tested both ways on a table without RLS). A call nested inside it does not join the ambient mutation either. Residual: it needs a second pool connection (owner question #169).
- **T (interleaved statements on one connection):** joined calls queue in a per-ambient FIFO and run one at a time; only the innermost open call may send statements. The ambient callback's own statements and units wait while a joined call runs (`PgTx.turn`), so none runs inside another call's savepoint or under its settings; the wait and the statement are sent in one tick. A call made from inside a running joined call runs at once (nesting never queues behind its caller). A call or statement left behind by a joined call whose callback has settled is refused. Tested: the order of a `Promise.all` of three mutations and a read; a failure in one queued call leaves the others' settings and rows intact; the exact statement sequence (one savepoint at a time, each call's settings, the ambient's after each).
- **D (a queue that never drains):** a joined call that awaits a sibling queued after it waits for ever, as with any lock (#169). The ambient mutation still waits for every joined call before it ends and fails if one was running (R1-D-92).
- **T (settings that cannot be restored):** if the restore or a joined read's rollback fails, the ambient mutation is marked broken: queued calls and later statements are refused, nothing more is sent, and it rolls back even when the caller caught the error (tested without a database).
- **No new port, adapter, setting, table or algorithm.**

### 3.162 Partner mTLS client certificates and the Standard Webhooks receiver (`crypto` `readClientCertificate`, `PinnedCaSet`, `StandardWebhookReceiver`, `mtls-test`; `docs/platform/mtls-edge-header.md`; PR-UDF-064, R1-D-238)

- **S (a caller forging the edge header):** behind an edge the certificate arrives in `X-IPB-Client-Cert` (or Envoy's XFCC), which any client could also send. Control: the contract (`docs/platform/mtls-edge-header.md` §3) requires the edge to verify the certificate in a mode that ends a failed handshake, to strip every client copy of the header on every listener, to set it only on the partner mTLS routes, and to be the only network path to the product's partner listener; the product trusts the header by network position only. Where a product cannot guarantee the path, it terminates TLS itself (`{ socket }`, refused `tls_unauthorized` unless the TLS layer authorised the peer) or adds the pinned-CA check. **Residual:** a misconfigured edge that forwards a client's header is outside the platform's code; the pinned-CA check limits it to certificates a pinned CA issued.
- **S (a certificate from the wrong CA, or the same name on another key):** the optional `PinnedCaSet` checks the issuer by name (`checkIssued`) and by signature (`verify` with the CA's key), directly or through at most two configured intermediates, each a CA and valid now; intermediates come from configuration only, never from the request. Authorisation is on `x5t#S256` (RFC 8705), never on the subject. Issuer signatures other than ECDSA P-256 / SHA-256 are refused `issuer_algorithm` (owner question #170), so no algorithm outside the approved `ecdsa-p256-sha256` entry is relied on. **Residual:** no CRL, OCSP, name-constraint, policy or path-length processing; revocation is by removing the `x5t#S256` from the product's partner registry and the CA from the edge trust store.
- **T (ambiguous input):** exactly one leaf: two header values, two PEM blocks, a forwarded chain or two XFCC elements are `multiple_certificates`; any text or key beside the certificate, non-canonical base64 or trailing DER bytes are `unparsable`; percent-decoding only, so `+` is never read as a space. A CA certificate, or one whose extended key usage excludes client authentication, is `not_client_certificate`. Validity is checked against the caller's clock (`not_yet_valid`, `expired`).
- **I (certificate contents in logs):** nothing logs; a refusal is a fixed label and never carries the header, the PEM or a name. Products log `x5tS256`, `serialNumber`, `notAfter` and the label only.
- **D (oversize headers):** values over 16 KiB are refused `too_large` before decoding; the XFCC parser is linear and bounded by the same limit; at most 32 pinned CAs and 8 intermediates, parsed once at configuration.
- **S, T, R (webhooks):** `StandardWebhookReceiver` adds no cryptography to `verifyStandardWebhook` (C-13, #150: HMAC-SHA-256, constant time, `v1` only): the body limit first (64 KiB default, 1 MiB at most), the three headers (a repeated one is `headers_malformed`), one or two secrets read from SECRETS per delivery (three or more throw), a window of at most 300 s, and then the replay claim, made only after the signature verified so a forgery cannot burn a real delivery. The default `delivery` key (`webhook-id` with its signed timestamp, as R1-D-199) refuses a captured delivery sent again, while a sender's signed retry verifies and the module inbox de-duplicates it (IPB-10-27); `event` refuses the same id inside the window too. In production the replay store is durable and shared (`RedisReplayStore`); `MemoryReplayStore` is for tests and one instance. **Residual:** with the `delivery` key, a product without an inbox could process a signed retry twice; such a product uses `event`.
- **Tests only:** `@infrabyx/crypto/mtls-test` signs throwaway certificates with in-memory P-256 keys (P-384 only to prove the `issuer_algorithm` refusal); no key is committed, and nothing it issues chains to a real CA.
- **No new port, adapter, setting, table or algorithm.** New uses are recorded under the approved `sha-256` and `ecdsa-p256-sha256` registry entries.

### 3.163 Named tenant key status (`StoragePort.keyRefStatus`, `S3Storage.keyRefStatus`, `storageKeyRefStatusRefusal`; PR-UDF-068, R1-D-239)

- **I (disclosure of key ids and key configuration):** the answer is a fixed label (`resolves`, a write's refusal label or `storage_key_unavailable`) with at most a KMS key state; the key id or ARN never appears in the answer, an error or its cause (a transient `DescribeKey` failure is rethrown as `IPB-PORT-002` with only the error's name and status, since a KMS message can name the ARN). A caller learns only what a write would tell it.
- **E / I (probing another tenant's keys):** the tenant must be the caller's (`currentTenant`, `IPB-PORT-003` otherwise), a tenant id must have the storage-key form, and a reference resolves only within its own tenant (`key_ref_unknown` elsewhere), so the check cannot enumerate another tenant's or lender's references.
- **T (a status that disagrees with the write):** the status runs the write's own checks (the shared `resolveStorageKeyRef` rules and `namedKeyFor`), so it cannot answer `resolves` for a reference a write would refuse on configuration; `minio`, where every named-key write is refused, declares it `unsupported`; the router never fails it over to the DR store, whose keys are not the write's. **Residual:** it is a point-in-time answer: a key disabled, a grant revoked or configuration changed after the check still fails the later write or read with `IPB-KMS-001` `storage_key_unavailable`, which products must handle anyway. Object-level refusals (`key_ref_changed`, `key_ref_prefix_conflict`) are not checked.
- **D (KMS load):** without `describeKey` no S3 or KMS call is made. With it, one `DescribeKey` per call (KMS request quotas apply; no new recurring cost beyond KMS requests, which products should not issue per upload when a cached answer will do). A key the role may not describe answers `storage_key_unavailable` (fail closed), so the lender's key policy must also grant `kms:DescribeKey` to the STORAGE role (production configuration, owner question #171).
- **R:** a read of configuration, not ledgered (STORAGE adapters write no ledger); a product that acts on the answer ledgers its own decision.
- **No new port, adapter, setting, table, dependency or algorithm.**

### 3.164 Named tenant keys in QUARANTINE (`NAMED_KEY_CLASSES`, `promotedObjectMeta`; PR-UDF-066, R1-D-240)

- **I (an upload under a platform key before its scan):** a lender's upload may now be written to `QUARANTINE` under the lender's named key (by reference or prefix map), so its bytes are never under a key shared with other lenders, even before the scan. The separation rules of §3.156 apply unchanged (a named key equal to the `QUARANTINE` class key is `key_ref_shared`).
- **E / I (the AV engine's decrypt grant):** the ClamAV adapter reads the object through STORAGE, so the role of the workload running it needs `kms:Decrypt` on each named key used in `QUARANTINE`; clamd itself has no S3 or KMS access. That widens who can decrypt the lender's key. If one key serves `QUARANTINE` and the clean classes (the default, #172), the grant could also decrypt the lender's clean objects; the guide's key policy statement limits it with `kms:ViaService` S3 and `kms:EncryptionContext:aws:s3:arn` on the quarantine bucket, and the scanner role gets `s3:GetObject` on that bucket only. The grant is production configuration; the reference modules manage no scanner role or per-lender key, so none was changed.
- **T / I (a promotion falling back to the class key):** the platform has no promotion method; `promotedObjectMeta` carries the reference into the product's clean write, which is then under that reference's key at the clean location or refused (`key_ref_unknown`, `key_ref_class`), never under the clean class's key; a prefix map covering both keys gives both writes the reference unasked. **Residual:** a product that builds the clean meta itself, drops `keyRef` and uses no prefix map writes the copy under the class key; the adapter cannot tell a copy from a new object. The guide requires the helper or a prefix map.
- **D (a lender stopping the scan):** a revoked, disabled or ungranted key makes the scanner's read `IPB-KMS-001` and the scan `ERROR` (`unavailable`), so the file stays quarantined (fail closed, tested) and is never released unscanned. A lender-controlled key therefore lets the lender block its own uploads; the guide says to agree this in the lender contract (as §3.156 for retained files).
- **No new port, adapter, setting, table, dependency, algorithm or IAM change.**

### 3.166 The no-Aadhaar sweep's gaps closed (`isAadhaarFieldName`, `findAadhaarNamedFields`, `FindAadhaarOptions.allow`, `sweepDatabaseForAadhaar`, `infrabyx-aadhaar-scan` exit 2, the idempotent `TestDatabase.end()`; PR-UDF-063, R1-D-242)

- **I (an Aadhaar number under a name, or in a column the sweep did not read):** §3.138's sweep read text-like columns only and judged values by the number rule alone. It now reads every column of every type (each cast to its text form, so `numeric` keeps every digit and `json` keeps duplicate keys as written; `bytea` as hex and as decoded bytes), and a column or JSON field named like an Aadhaar carrier (`aadhaar`, `aadhaar_number`, `uid`, `uid_token` and the listed variants, any case and separators) is a `FIELD` find whenever it holds a value, whatever the value: a name is evidence on its own, a check digit is not needed. The platform's own migrations have no such column (checked for this change); `aadhaar_last_digits` and `uid_kind` are not on the list.
- **I (the finds):** a `FIELD` find carries schema, table, column, `ctid`, the JSON key path and `(value withheld)`; never the value. Number finds stay masked (§3.138).
- **T (a sweep that proves nothing passing as clean):** the CLI exits 2, not 0, when it read no file (empty or skipped-only paths) or a file could not be read (before: 1, which also failed but read as a find); the database sweep rejects when it read no table or no row (`AadhaarScanEmptyError`; `allowEmpty` is the caller's explicit opt-out) and past `maxRows` (`AadhaarScanLimitError`, default 100 000), never stopping silently on a partial read.
- **T (an identifier hiding a number):** a UUID is blanked only when it stands alone; a UUID-shaped string glued to a letter, a digit or a four-digit group (through one space or hyphen) is read by the rule, so `<uuid-shaped prefix><number>` and a UUID's last group joined to four more digits as a VID are found.
- **T / I (a product loosening the rule):** `allow` (`e164_in`: `+91` and ten digits, ungrouped, the `+` starting a token; `decimal`: an ungrouped run next to a `.` with a digit beyond it) is off by default in the library, the scan options, the `beforeDrop` sweep and the CLI (`--allow`); an unknown name is refused, so a typo cannot widen it. A product that turns one on accepts that an Aadhaar number written that way is missed (product guide §7dv). The AI scrubber and the e-KYC check do not use it.
- **R / availability:** `TestDatabase.end()` returns its first call's promise to every later or concurrent call, so the hook runs once and a second `end()` cannot race the drop or hide the hook's error.
- **PR-UDF-079, R1-D-270 (Udofin's three extra checks, on by default, no switch to turn them off):**
  - **I (a table built to hold Aadhaar, still empty):** a column named like a carrier is a `COLUMN` find from the catalogue (`ctid: ""`, `masked: "(column)"`), with no row read, so a schema that could store a number fails the sweep before any row does; a sweep with such a find and no row returns it instead of rejecting as empty. Not a `boolean` column, and not a last-four column (below).
  - **I (a carrier name hidden in a longer name):** `isAadhaarCarrierName` reads an `aadhaar`/`aadhar` segment anywhere (`borrower_aadhaar_ref`, `masked_aadhaar_no`) and `uid`, `uid_no`, `uid_num`, `uid_number`, `uid_token` or `uidai_token` as the segments ending a name (`user_uid`, `kyc_uid_token`), for columns and JSON keys; `uid` elsewhere in a name (`uid_kind`, `uuid`, `fluid`) is not read, a known gap kept to avoid flagging unrelated identifiers. A last-four name (`aadhaar_last_digits`, `aadhaarLast4`, which the KYC results use) is reported only when its value has more than four digits, so a full number stored under it is still found, Verhoeff-valid or not.
  - **I (a labelled value in logs, fixtures or text columns):** a carrier name followed by a separator and a value of digits, `X`, `x` or `*` (`aadhaar: <digits>`, `Aadhaar No. XXXX XXXX dddd`) is a `LABELLED` find, masked or not, whatever its check digit, in files, the CLI and the database's text values and JSON strings; the find carries the label's position and `(value withheld)`, never the value. A `uid` label or a bare space needs eight value characters, so a short `uid=<digits>` (a Unix user id) is not read. One line at a time; values longer than 64 characters are a find all the same.
  - **D (hostile input to the scanner):** the label pass is one linear token scan with a bounded read after each label (no nested quantifiers; tested on repeated labels, long tokens and long value runs); files stay capped at `maxBytes`.
  - **T / I (a product loosening it):** none of the three has an opt-out; `allow` and `--letters` do not affect them; `skip` remains the per-column exception, which a product records in its decisions log. The platform's own sweep found one labelled masked number in an AI golden set, reworded rather than exempted.
- **What it still does not see:** named keys in files (the file sweep has no field structure; `findAadhaarNamedFields` and `findAadhaarCarrierFields` are there for a product's own JSON; labelled values in files are read, PR-UDF-079), a text column holding JSON that does not parse, materialised views and foreign tables, carrier names run together without a segment boundary in lower case (`borroweraadhaarref`), and everything §3.138 lists.

### 3.167 The fake AA's FI payloads in STORAGE, joined to statement analysis (`FakeAccountAggregator.storage`, `fakeFiPayload`, `aaStatementAnalysisJoinCases`; PR-UDF-065, R1-D-243)

- **Scope:** a fake and contract cases, no adapter, port, setting or table. The new data flow is the fake AA (fixture environments and tests) writing synthetic FI payloads into the STORAGE it is given, where a STATEMENT_ANALYSIS adapter reads them, as `setu-aa` already writes real ones (§3.67, §3.144).
- **I (FI data in a weaker store):** each payload goes to the `REGULATED` class only, under an IPB-01-27 key in the fetch's `tenant/<tenant>/<module>/` prefix (checked before the write), so a product's fixture STORAGE keeps it under its REGULATED rules; the analysers refuse an input outside that class (`IPB-PORT-003` `residency`), which the join cases assert. The bytes are synthetic: a masked account, round figures, no identity number or 12-digit run (the cases sweep them with `findAadhaarLike`). The fake must not be wired where live FI data flows (as for every fake).
- **T (an altered statement analysed):** the payload's SHA-256 is computed on exactly the bytes stored, so the analyser's existing check binds the analysis to what the AA wrote; the join cases assert that a payload changed in place is refused `hash_mismatch` and a removed one `input_missing`, both before any analyser call. A key outside IPB-01-27 (the fake's old `<session>-<fiType>.json` shape included) is refused by the request schema.
- **E (another tenant's prefix):** as with `setu-aa`, the fake AA writes under the prefix the caller names and does not compare it with the call's tenant; the analysers refuse inputs and a report in two tenants and a call from another tenant (`tenant_mismatch`). **D:** at most one object per consented FI type per fetch. **Residual:** the default `MemoryStorage` of a fake built without `storage` holds payloads in memory for the fake's life.

### 3.168 The customer step-up (`CustomerIdentityPort.startStepUp`, `confirmStepUp`, `assertCustomerStepUp`, `customerStepUpChallenge`, `connectors/0017`; PR-UDF-056, R1-D-244)

- **S (a stolen or left-open session performing a sensitive act):** a product's sensitive borrower action (e.g. downloading an original document) checks `assertCustomerStepUp` against its declared policy (default: a fresh one-time code within 300 s); a session whose last authentication is older answers 401 `insufficient_user_authentication`, and only a fresh code to the account's **registered login** (checked with the IdP, `idpFindUser`) satisfies it. Someone holding the device but not the phone or mailbox cannot step up. A refresh never counts as an authentication, so a long-lived session cannot renew its age by refreshing.
- **S / E (stepping up one session from another, or carrying a step-up across sessions):** the start needs a DPoP proof by the key of the **active** device session named (read past the 15 s cache), and the confirmation the same key, the same account and the same device id; another device's key, another device's session, a key that is no signed-in device, or a session signed out between start and confirm is refused, before a try is counted. The step-up is recorded on that device row only: other devices keep their own `auth_time`, and a new sign-in of the same key is a new device id that starts from its own sign-in. A step-up challenge is never accepted as a sign-in, login-change or email code, nor they as a step-up (`purpose`).
- **T / I (codes):** the platform makes the six-digit code from the CSPRNG and keeps only its salted SHA-256 and the device id on the challenge (no code, no login); the code goes only through NOTIFY and is never stored, logged or returned. No new cryptographic primitive: the existing DPoP proof verification (C-11, R1-D-18) and SHA-256.
- **D / brute force:** the account's `auth.otp` guard applies unchanged and is shared with sign-in codes (10 codes per 10 minutes, the resend interval, 5 tries per code, back-off after 5 wrong codes, a 15-minute lockout after 10; `int.identity.customer.otp.*`). A refused start (bad proof, wrong device, foreign login) sends nothing and costs the IdP nothing.
- **I (the refusal as an oracle):** the 401 carries only the required level and max age (`required_acr`, `max_age`) and a fixed description; never the session's level, its age, or which condition failed. The staff `stepUpChallenge` ignores a customer refusal, so it is never rendered as a Bearer challenge.
- **T (clock and replica skew):** `auth_time` comes from the platform store's clock, not the device; one up to 30 s in the future counts as age 0, further ahead fails closed. On another replica the device cache may lag a step-up by up to 15 s, which fails closed (the borrower is asked again); `verifyRequest({ fresh: true })` on the sensitive route removes the lag and refuses a revoked device at once.
- **R:** the step-up is written with its ledger entry in one transaction (`identity.customer.device.step_up`: the device id, the level, the time, whether an active device was found), beside the existing entries for the send, the challenge and every try. `step_up_at` never moves back.
- **Storage:** two nullable INTERNAL columns on `connectors.customer_device` (`connectors/0017`, expand-only; `step_up_acr` checked to `otp`), under the table's forced RLS and existing grants; they go with the device row (unbinding, closure, 12-month retention). **Residual:** the step-up is session-wide, not per action (owner question #176 (4)); a borrower whose registered login is lost cannot step up until it is changed (PR-UDF-034); SMS delivery is as strong as the mobile network (IPB-02-02 keeps it off every staff check, and customer realms are separate).

### 3.169 Recording paid stamps and the NSDL eSign shell (`recordCertificate`, `shcil-estamp`, `digio-estamp`, `manual-paper`, `nsdl-esign`; PR-UDF-054, R1-D-245)

- **E (money moved through a stamp adapter):** none of the four can buy: every recording adapter refuses `purchase` with `purchase_not_permitted` before any check or request (tested: no request reaches a stub), the stubs have no purchase route, `digio-estamp` never orders or affixes from prepaid inventory, and `recordCertificate` takes no `MoneyAuthorisation` because nothing is bought.
- **S (fabricated or recycled stamp evidence):** an e-stamp is read back from its issuer and compared (number, State, duty, issue date; mismatch, unknown and cancelled certificates refused). A certificate number is recorded once per State and channel, so one stamp cannot evidence two instruments (the product's table needs the unique index). Manual paper cannot be confirmed by anyone outside: it is marked `MANUAL_RECORD`, carries the vendor's or franking agent's licence and the scan's document id, and whether a checker must confirm it before it enters a pack is the owner's (#177 (3)); an agent is never the recorder (`IPB-SEC-004`).
- **T (a record for another document):** the stamped document is read from STORAGE and its SHA-256 checked before any issuer is asked; a replayed key with another record is refused; a certificate attaches to one document. Duty below the stated duty is refused (`deficient_stamping`), as `PackStampEvidence` refuses it.
- **I (personal data to issuers):** SHCIL is sent the certificate number, State and issue date; Digio its own id; the manual adapter calls nothing (tested with a `fetch` spy). The purchaser's name is neither sent nor kept: only the party reference stays on the record. Duty and parties are REGULATED; all adapters are India-hosted.
- **R:** the adapter writes only the product's store; the product records the stamp inside its kernel mutation, so the hash-chained ledger entry is in the same transaction (X-02).
- **E, T (unapproved cryptography, NSDL):** the CCA eSign request must be signed by the ASP (XML-DSig, RSA); that is not an approved C-item, so the request is built unsigned and the fixed signer refuses (`step: asp_request_signature`); no option plugs in another signer and the adapter has no network path. Response verification and the signed PDF wait for the verify-only #162 verifier; no Aadhaar number passes through the adapter (the signer enters it at the ESP), and methods other than Aadhaar OTP and biometric are refused, never downgraded.
- **Residual:** every vendor shape is stub-shaped [VERIFY] until the owner's SHCIL, Digio e-stamp and NSDL accounts exist; all four adapters are off by setting and `unproven` (#177).

### 3.170 Verify-only PAdES/CMS signatures (`verifyPadesSignatures`, `CCA_INDIA_TRUST`; PR-UDF-059, C-28, owner answers #162 and #178, R1-D-246, R1-D-272)

A product passes a PDF's bytes (and, optionally, CRLs and OCSP responses it fetched) and gets fixed labels back. Nothing is signed, fetched, stored or logged. R1-D-272 pinned the CCA India roots and accepts intermediates carried in the signature (owner answer #178).

- **S (a forged or self-made signer):** trust comes only from the roots in `CCA_INDIA_TRUST`: CCA India 2022 and CCA India 2022 SPL, PEM pinned in the source from the owner's upload of CCA's root certificate page (`docs/regulations/cca/`), SHA-256 fingerprints checked at load, changed only by PR, never downloaded; a test ties each PEM to its file's DER and the store to exactly those two. The expired 2014 and 2015 SPL roots are not pinned. Intermediates are not pinned: one carried in the signature's CMS certificate set (or, for the TSA, in the timestamp token's) is used only on a path that ends at a pinned root, with names chaining by exact DER bytes, each certificate signature verified under its issuer's key with an allowed algorithm (RSA ≥ 2048 PKCS#1 v1.5/PSS SHA-256/384/512, ECDSA P-256/SHA-256, P-384/SHA-384), every certificate valid at the signing time, every CA with `cA` TRUE and `keyCertSign` (a carried intermediate must carry the keyUsage extension; a pinned one or the root may omit it) and its `pathLenConstraint`, at most 6 certificates, and no unknown critical extension (only key usage, basic constraints, extended key usage and subject alternative name are processed; a critical nameConstraints, policyConstraints, inhibitAnyPolicy, certificatePolicies or policyMappings fails the path, tested). The signer needs signing key usage. A test store (`customTrustStore`) is reported as `trustStore: "custom"`. **Residual:** a carried intermediate is trusted because a CA under a pinned root signed it, so a licensed CA that CCA has revoked, or one that mis-issues, is trusted unless the caller passes revocation evidence (below). Each result reports the path's certificate fingerprints (`chainSha256`, `timestampChainSha256`) for the product's evidence record. Out-of-band confirmation of the root thumbprints from CCA is the owner's to record.
- **T (a changed document):** `messageDigest` must equal the digest of the ByteRange, the ByteRange must start at 0 and leave out exactly the `/Contents` string, and the CMS must be followed only by zero padding. Bytes after the signature are an incremental update, reported per signature (`coversWholeDocument`) and at document level (`incremental_update_after_signature`); what such an update changes is not analysed (no DocMDP or field-lock check), so a product must treat that outcome as not valid. Signature dictionaries in compressed object streams are not found.
- **T (a weak algorithm):** SHA-1 and MD5 anywhere (digest, signature, certificate, CRL, OCSP, timestamp imprint) are `weak_algorithm`; the signature algorithm's hash must match the digest algorithm; every algorithm passes `assertApproved` (C-28 registry lines).
- **R (time and revocation):** a B-T timestamp is verified fully and chained to the same pinned roots (its TSA's intermediates may come from the token); without one the time is the signer's claim (`signingTime`, then `/M`), which a key holder could backdate (`timeSource` says which). A product that must not accept that sets `requireTimestamp: true`: a signature without a verified timestamp (absent or an untrusted TSA) is then `timestamp_required`, evaluated after every other check so no other refusal is hidden. Revocation is only from caller-supplied, issuer-signed, current CRLs and OCSP responses, and any revocation is fatal; otherwise `not_checked`.
- **I (document content in results or logs):** outcomes are fixed labels; the only strings returned are the signer's certificate names, serial and fingerprint (the plan's output). Error messages inside the readers are fixed texts. Nothing is logged.
- **D (hostile input):** file ≤ 32 MiB by default (64 MiB cap), ≤ 16 signatures, CMS ≤ 1 MiB, each object read once and at most 4 MiB, tokeniser depth 16 and 200,000 tokens, strings 64 KiB; DER: definite lengths only, minimal encodings, element-count caps, no recursion over input; CRLs ≤ 8 MiB and 2,000,000 entries, OCSP ≤ 64 KiB, at most 16 of each. Mutation, truncation, nesting and a large hostile object are tested to return labels within bounds and never throw. Path building over a hostile CMS set (at most 32 certificates): at most 16 carried candidates considered, each (certificate, candidate) signature check made once and at most 32 per path build, at most 128 search steps; exhausting a bound is `chain_untrusted` (`PADES_LIMITS`). The CMS certificate set is not covered by the signature, so anyone handling the file can pad it and push a genuine intermediate past the 16-candidate window: that only turns a valid signature into `chain_untrusted` (a denial, never a false acceptance), and the signer's CA can always be re-sent in a clean copy. A test of 31 look-alike CAs that all sign one another fails in milliseconds (about 30 seconds without the bounds).
- **E (scope creep):** the verifier modules have no signing call, private key, network module or SHA-1/MD5 hash (a test checks the source). No port, adapter, setting, table or migration.

### 3.171 PDF/A-2b and tagged PDF from `toPdf` (`pdfa`, `lang`, `pdfua`, `export/icc/`; `TEST_IMAGES.verapdf`; PR-FBX-52, R1-D-248)

Extends §3.98 and §3.99. Opt-in; without `pdfa` the bytes are 1.8.5's.

- **T (a tampered colour profile in the package):** the sRGB ICC profile is vendored with its upstream commit and SHA-256 (`export/icc/ICC.md`, CC0), published inside the signed and attested package, read only from there (never a caller's profile, never fetched) and embedded as is; `toPdf` never parses it. A unit test pins its SHA-256.
- **T, R (a statement that renders differently, or a date that lies):** PDF/A output is a pure function of the blocks, the options and `created`: no clock, no random value, no environment; the XMP dates equal /CreationDate and /ModDate, and the document and instance ids are the same content digest as /ID. A product can hash a statutory statement once and re-render it to prove the bytes (tested twice in one process, once in another, and under a moved system clock). The render time is never disclosed beyond the `created` the caller passes.
- **I (metadata in two places):** the title, the creator and the language now appear in the XMP packet as well as /Info, and link URLs in each annotation's `/Contents` as well as its URI. A step that strips or redacts /Info alone leaves them in the XMP: keep personal data out of `title` and `creator`, or strip both. No new field is added beyond what the caller passes.
- **T (content hidden from assistive technology or a validator):** every drawing operation is inside exactly one tagged or artifact sequence (unit test), the structure follows reading order, and only rules and repeated table headers are artifacts, so no caller text is marked as an artifact. `pdfua` refuses rather than claims a document without a title or with skipped heading levels.
- **E, S (the validator image):** veraPDF (`verapdf/cli:v1.30.3`, pinned by digest, pushed 27 Oct 2026, the veraPDF Consortium's image) runs in the `@infrabyx/export` integration suite only, with `--network none`, all capabilities dropped, `no-new-privileges`, a read-only root, and the PDFs mounted read-only; it carries a JVM (Temurin 11), started with the CVE-2026-114938 flag on `JAVA_OPTS` (R1-D-192; `JVM_IMAGES`, checked live in the `containers` job). It is GPL-3.0/MPL-2.0 and never shipped.
- **No new port, adapter, setting, table, migration, runtime dependency or algorithm** (SHA-256 as before, via `@infrabyx/crypto`).

### 3.172 Outbound partner calls over mTLS (`connectors` `egress/partner-mtls`, `egress/guard`; `crypto` `checkClientCredential`; PR-UDF-069, R1-D-250)

A product calls a partner (a lender's system) with the platform's client certificate. Data flow: product module → `PartnerMtlsClient.request` → SECRETS (the certificate and key, by reference) → DNS → the partner's host on 443. Outbound counterpart of §3.162.

- **S (talking to the wrong server):** TLS 1.2 or later with `rejectUnauthorized: true`; SNI and the certificate are checked against the configured host name, against the pinned `serverCa` when given (it replaces Node's roots) or Node's bundled roots. The socket is pinned to the address that was checked, so a second resolution cannot move it, and a redirect is never followed (any 3xx refused). **Residual:** no CRL or OCSP check of the partner's server certificate (Node's default); a partner whose CA is compromised is trusted until the pin changes (#180 (f)).
- **E, I (SSRF through a partner call):** the URL must be `https:` on 443, without user-info or an IP literal, to one of the client's exact hosts (configured, never user-supplied, no wildcard). Every DNS answer must be public (the `governed` ranges, now in `egress/guard.ts`: IANA special-purpose IPv4, multicast, 240/4, everything outside IPv6 `2000::/3` including IPv4-mapped, ULA and link-local); one refused answer refuses the call.
- **I (the client key):** read from SECRETS by reference at first use, checked in `@infrabyx/crypto` (P-256, matching the certificate, a client-auth leaf, valid now), then held only inside a TLS secure context for at most `credentialTtlMs` (5 minutes by default) and never past notAfter. The key is never logged, returned, put in an error or held by the product; `checkCredentials()` answers dates and `x5tS256` only. **Residual:** the key is in process memory while cached, and must be in SECRETS: a KMS-held key cannot sign a Node TLS handshake (#180 (b)).
- **I (data in errors and logs):** refusals carry a fixed detail and label, never the URL's path or query, a header value, the body, the SECRETS reference or the key (tested). The User-Agent names no tenant or deployment; no cookie is sent or kept.
- **T, R (a duplicated or unrecorded call):** `POST` and `PUT` only, each with a required `Idempotency-Key`; a timeout or abort says `maybeSent`, so a retry reuses the key and the partner de-duplicates. The ledger entry for the call is the product's, in its module's transaction.
- **D (a slow or hostile partner):** one deadline (15 s default, 120 s ceiling) over SECRETS, DNS, the handshake and the answer, plus the caller's `AbortSignal`; the request body is capped (1 MiB default), the answer is capped (1 MiB default) and the read aborted at the cap; identity encoding only, so no decompression.
- **E (cryptography scope):** no new primitive; the client key's TLS signature stays inside the approved `ecdsa-p256-sha256` entry (registry line added). RSA and P-384 client keys are refused until the owner widens it (#180 (a)). No setting, table or migration; `node:crypto` is imported only in `@infrabyx/crypto`.

### 3.173 ESIGN signer certificates, the fake's STORAGE writes and multi-document envelopes (`signerCertificate`, `padesSignerCertificates`, `createMultiDocumentEnvelope`; PR-UDF-070, R1-D-251)

Extends §3.170 and the ESIGN entries. A new data flow: the signer certificate's fields from the ESP's signed PDF into each signature record; the fake ESIGN's signed files and chains into STORAGE.

- **S, R (a record that names the wrong certificate):** an adapter fills `signerCertificate` only from a signature bound to that certificate by C-28's checks (ByteRange shape, CMS digest, the CMS signature over the signed attributes), and only when each bound signature maps to exactly one signer (envelope order when sequential; distinct ESP signing times when parallel); any doubt (a missing, unbound or extra signature, equal or missing times) leaves every record without one, never a guess. **Residual:** the summary names a certificate, it does not say the certificate is trusted: a product that relies on it must still run `verifyPadesSignatures` (whose CCA pins are empty until #178). The mapping assumes one ESP signature per signer in signing order ([VERIFY] per vendor).
- **T (a crafted PDF or certificate):** the readers are C-28's bounded ones (file ≤ 64 MiB here, ≤ 16 signatures, CMS ≤ 1 MiB, strict DER); `padesSignerCertificates` never throws for content and `signerCertificateSummary` throws one fixed-text `TypeError`. The common name is decoded per its ASN.1 string type, stripped of control characters and capped at 256 characters, so it cannot carry line breaks or control sequences into logs or UIs.
- **I (personal data):** the subject CN of an Aadhaar eSign certificate is usually the signer's name; with the issuer, serial and fingerprint it is signing evidence, CONFIDENTIAL like `signerIp`. Nothing is logged by the platform; products keep it with the signature record under their privacy notice. No Aadhaar number or other subject attribute (postal code, pseudonym, subject serial) is read.
- **E (new cryptography):** none. Field reading with `X509Certificate`, SHA-256 of the DER, and C-28's existing verification steps; no signing, key or network call (the C-28 source test covers the new module).
- **D, T (multi-document envelopes):** at most 10 documents, unique ids and storage keys, each checked against its SHA-256 by the adapter that reads it; completion is all or nothing (no signed document downloads before every document is signed by every signer, a decline declines all), so a product never acts on part of a set. Vendor adapters refuse it `unsupported` until verified.
- **T, I (the fake in a fixture environment):** `FakeEsign({ storage })` writes only under the document's own tenant prefix, as REGULATED, with IPB-01-27 keys and the SHA-256 of the bytes; its CA is made at run time (no key committed), lives only in the process and chains to nothing real; fakes run below staging only (R1-D-181).

### 3.176 The FILE_TRANSFER port and its SFTP client (`FileTransferPort`, `SftpFileTransfer`, `FakeFileTransfer`, `crypto` `ssh.ts`, `TEST_IMAGES.sftp`; PR-UDF-071, C-29, R1-D-254)

A new port, adapter, runtime dependency (`ssh2` 1.17.0) and data flow: REGULATED files (bureau submissions, lender files) between the platform's workers and a counterparty's SFTP server named by the product's configuration. Off (`int.file_transfer.sftp.enabled`) and unproven. Ed25519 SSH client authentication and the SSH transport are used on the owner's instruction (R1-D-249, C-29).

- **S (a server that is not the counterparty's: DNS spoofing, a hijacked route, a man in the middle):** the host key must be `ssh-ed25519` and match one of 1 to 4 pinned SHA-256 fingerprints from the product's configuration, compared in constant time in the library's host verifier, before user authentication; no trust on first use, no known_hosts, nothing learnt from the server. A mismatch is `host_key_mismatch` and nothing is sent (hermetic leg: a wrong pin writes nothing). Key rotation is a second pin beside the first. Residual: the pins are only as good as the channel the counterparty gave them on (operations, not code).
- **S, E (a stolen or misused client key):** the key is in SECRETS (read per connection, never logged, never in an answer or error), must be one unencrypted OpenSSH `ssh-ed25519` key (`assertSshEd25519PrivateKey`), and authenticates by public key only: no password, keyboard-interactive, agent or agent forwarding. Ecosystem Spec §12.2 asks for yearly rotation; the platform does not rotate it (the counterparty must register the new public key). KMS-held keys are not supported (no platform KMS adapter signs Ed25519; #184 (1)), so the key is in process memory for the connection.
- **E, I (SSRF: a target configured or changed to an internal address, cloud metadata, a rebinding name):** the target must be on the PLATFORM allow-list `int.file_transfer.sftp.allow_hosts` (exact names or IP literals, R4, `PLT_SUPER_ADMIN`); the name is resolved once and every answer must be public unicast (`isPublicAddress`, the IPB-02-43 guard); the socket goes to the checked address. Tested on stub resolution: private, loopback, link-local, ULA, CGNAT and mixed answers refused. The test-only loopback allowance and resolver are constructor options no setting feeds.
- **I (REGULATED data outside India):** each allow-list entry declares residency `IN` from the tenant's signed attestation of the server's location (§12.2); an entry not `IN` is refused `residency`. The declaration is not verified by the platform (#184 (2)); the descriptor is `IN`/`REGULATED` and `SECRET` is refused.
- **T, I (the transport):** fixed algorithms only: curve25519-sha256 key exchange with strict kex (the Terrapin mitigation, negotiated with OpenSSH 10.3 in the leg), `ssh-ed25519` host keys, AES-256-GCM or ChaCha20-Poly1305 (AEAD, so no MAC and no CBC, CTR or SHA-1), no compression; a fixed identification string instead of the library's name and version. A server offering none of them is refused (#184 (3), (4)).
- **T (overwrite, truncation or a lost race):** `put` requires `ifAbsent: true` and opens with WRITE | CREAT | EXCL (never TRUNC), so the server refuses an existing path atomically; two concurrent puts of one path create it once (hermetic leg). A failed or cancelled write removes the partial file it created (best effort, `partial_removed`), so a resend is not blocked by its own half file; a removal that fails leaves the half file and the next put is `exists` (the product reconciles with `list`/`get`).
- **D (a large or growing file, a slow server):** `get` refuses a stated size over the cap (default 32 MiB, at most 256 MiB) and stops reading one byte past it; `list` reads at most 10 001 entries; one deadline per call (120 s default), a 15 s handshake timeout and the caller's AbortSignal end the connection; one connection per call. Health opens no connection unless `healthProbe` is set, so the 30 s probe never loads a counterparty.
- **I (leaks in errors):** refusals carry fixed labels and fixed details; never the host, address, fingerprint, key, a server path or a server message (the contract cases check every refusal for fingerprints, key armour and IPv4 literals). Listed names that are not safe segments are dropped and counted (`skipped`), never echoed.
- **Path traversal:** paths are relative, in `[A-Za-z0-9._-]` segments (no `..`, `.`, empty, leading `-`, backslash or control character), checked before anything is sent; the counterparty's chroot is the second line.
- **Supply chain:** `ssh2` (MIT, one maintainer) imported only in `connectors/file-transfer/sftp.ts` (the `vendor-import` lint lists `ssh2`); no native addon is built (pnpm 10 runs no install script not in `onlyBuiltDependencies`); its transitive packages `asn1`, `safer-buffer`, `bcrypt-pbkdf`, `tweetnacl` (MIT, BSD-3-Clause, Unlicense); no open advisory (review in `docs/phases/R1-udofin-file-transfer-plan.md` §I). The SFTP test image (`atmoz/sftp`, digest-pinned, built 6 Nov 2026) runs tests only, with keys generated per run.
- **Not built:** the §3.11 manifest is checked by pure helpers (`checkFileExchangeManifest`) but signing it stays the product's (C-22 detached JWS); acknowledgement files; PGP encryption of bureau files (a CIC rule, not in the request).

### 3.177 The verified detached JWS beside the inbox event (`EcosystemInbox` `regulated`, `eco_inbox.jws`, `tenancy/0026`; PR-UDF-073, R1-D-257)

Extends §3.50 and §3.51 and closes §3.50's residual on G5 for products that pass the JWS to the inbox. New data flow: the `X-Infrabyx-JWS` value goes from the product's handler into `receive`, is verified there and stored in the event's row.

- **S, T (an unverified or forged proof stored as if verified):** `receive` stores a JWS only after `verifyRegulatedMessage` (C-22 profile: ES256 allow-list, exact header, the inbox's pinned key ring, the `iat` window, `jti` claimed last) accepts it over the parsed envelope that is stored with it; any failure is IPB-API-018 and nothing is stored or ledgered. Without the `regulated` option a `jws` is refused, never stored unverified. The envelope's own limits (`regulatedJwsFromHeaders`: one compact detached JWS, at most 1,024 octets) are checked first, and a CHECK constraint holds the same length and form below the application.
- **T, R (a proof replaced or erased after receipt):** the column is written once, at insert: a BEFORE UPDATE trigger refuses any change (42501), including null to a value and by the table's owner, so a stored proof always re-verifies against the stored envelope (key ring permitting) and an unsigned row cannot gain a proof later. Every receipt is ledgered with `signed` and `kid`.
- **R (a replay passed off as a redelivery):** a JWS whose `jti` was already claimed is accepted only as a `duplicate` of the very row that holds that exact JWS, looked up under the tenant's forced RLS; offered for another event it fails the signature, and in another tenant it stays a `replay` refusal. A redelivery with a fresh JWS must verify in full, and the answer carries the JWS stored first.
- **I, E (a tenant reading another's proofs):** the column lives in the module's existing `eco_inbox` table, under its forced RLS by tenant and its grants (no delete); class INTERNAL (the JWS holds `alg`, `kid`, `typ`, `iat`, `jti` and a signature, no personal data). The trigger and helper functions run with `search_path = pg_catalog`, are not executable by `public`, and the helper validates the schema name.
- **D:** the 0026 upgrade adds a nullable column without default and one CHECK to each existing inbox (a scan of a column that is all null) under the migration's 5 s lock and 60 s statement timeouts.
- **Residual:** the product must not verify the JWS itself before passing it (the `jti` would be claimed and the event refused as `replay`, failing safe), and still refuses unsigned regulated messages itself; rows received before 0026 have no JWS (nothing is backfilled); `OperationsHubProvisioning` keeps its own `proofs.save` path unchanged. No new port, adapter, setting, role, grant, algorithm or runtime dependency.

### 3.178 Shared document types, the executed-file link, `FakeDocgen` files and the PDF claim reader (`EXECUTED_DOCUMENT_TYPE`, `source_document`, `executedDocumentMismatches`, `FakeDocgenFiles`, `docgenStorageContractCases`, `pdfIdentification`, `pdfUaClaimed`; PR-UDF-077, R1-D-259)

Extends §3.171 and the §6.13 document flow.

- **S, T (an executed file swapped for another):** the binding of record is the signed `ESignCompleted` (`document_id` of the lender's document, `signed_sha256` of the file the ESP returned) and the executed file's `DocumentShared.sha256`, which its document JWS signs; a consumer verifies both signatures, then `executedDocumentMismatches`, then the downloaded bytes against `sha256`. `source_document` is not signed by the v2 document JWS, so it is a filing pointer that must agree, never proof; a mismatch is reported by a fixed label and never quotes either value.
- **S (a claim taken for conformance):** `pdfIdentification` reports what the catalog's XMP claims; a forged file can claim PDF/A or PDF/UA without meeting either. It is documented and named as a claim; acceptance that depends on conformance runs a validator (veraPDF, as the `@infrabyx/export` integration suite does). Metadata of pages, images or fonts never counts, so an embedded image cannot lend its claim to the document.
- **D (a hostile PDF):** the reader caps the file (64 MiB default, refused beyond), each inflate (4 MiB) and all inflates (32 MiB), reads at most 64 object streams, keeps object-stream offsets increasing, bounds every look-back to 64 KiB and processes only the last catalog match, so it stays linear (unit test on a file of repeated keys); anything it cannot follow is `{}`, and fuzzed truncations and byte flips never throw. Nothing is executed, fetched or opened: no actions, JavaScript, embedded files or annotations are read.
- **I (template data in STORAGE):** with files, `FakeDocgen` writes the data it renders (CONFIDENTIAL by default, as `RenderRequest.data` is) under the caller's tenant prefix in the bucket class given (default `CONFIDENTIAL`), as a real adapter does; a prefix that is not `tenant/<tenant>/<module>` is refused before anything is written. It is a fake for fixture environments, never above staging (guide §7x). The HTML page it writes escapes every value.
- **No new port, adapter, setting, table, migration, runtime dependency or algorithm** (SHA-256 via `@infrabyx/crypto`; inflate via `node:zlib`).

### 3.179 The ESP's signed file under the tenant's named key (`EsignDownloadOptions.keyRef`; PR-UDF-074, R1-D-260)

Extends §3.18, §3.173 and the named-key entries (R1-D-227, R1-D-240). A changed data flow: the signed PDF the ESP returns is written to STORAGE REGULATED under a reference the product names, instead of always under the class key.

- **I (a lender's signed agreement under the platform's key):** with `keyRef` the write is under that lender's key or not at all. A malformed reference (or a key id in disguise) is refused before the ESP is called; every STORAGE refusal, and a disabled or revoked key (`IPB-KMS-001` `storage_key_unavailable`), fails the download with nothing written, and the adapters never retry without the reference (tested with a store that refuses the named write). A product's `tenantKeyRefPrefixes` entry for `tenant/<tenant>/esign/` gives the same protection without naming the key, and a different named reference is then refused `key_ref_prefix_conflict`. **Residual:** a download that names no reference, outside such a prefix, is under the class key as before; a product that needs the lender's key must name it or map the prefix.
- **T (the ESP's bytes):** not scanned on this path: the file is the contracted ESP's answer over its authenticated API (as KYC, bureau, AA and e-stamp files), checked as a PDF by its magic bytes and read only by C-28's bounded parsers. IPB-02-44's scan binds uploads; a product that also wants the ESP's file scanned runs FILE_SCAN on the stored key, or writes to QUARANTINE and promotes with `promotedObjectMeta` (owner question #189 (1)).
- **E, R:** no new permission: the platform's STORAGE role already needs `kms:GenerateDataKey` on each lender key for that lender's other writes (the operator's key policy, unchanged). The reference, never the key id, is recorded on the object and readable in `get`'s `meta.keyRef`, so audit can show which key protects each signed file. No new cryptography.
- **D:** a lender key that is unavailable stops that lender's signed-file downloads (fail closed by request); the envelope stays `completed` at the ESP and the download can be repeated once the key is restored.

### 3.180 Key reference status across classes, and the not-described label (`keyRefStatuses`, `storage_key_not_described`, `keyStateError`; PR-UDF-076, R1-D-261)

Extends §3.164 and the `keyRefStatus` entry (R1-D-239). No new data flow: the same read-only configuration check and KMS `DescribeKey`, for several classes in one call.

- **I (key ids):** each class's answer has the fixed fields `status`, `reason` and `keyState` only, keyed by the class asked; the key id stays inside the adapter (not in the answer, an error or its cause), tested for the new label and the `IPB-PORT-002` path.
- **D (KMS calls):** at most six classes per call and one `DescribeKey` per distinct key id, so a check across `REGULATED` and `QUARANTINE` under one key costs one read, not two; no retry loop of its own (the KMS client's three attempts).
- **R, I (the label):** `storage_key_not_described` tells an operator the platform role lacks `kms:DescribeKey` on that lender's key (a key-policy gap), distinct from a key that is disabled, missing or not shared. It reveals nothing beyond what the operator configured; the status is still `refused`, so a product still fails closed. `keyRefStatus` keeps its earlier answer, so no existing consumer's decision changes.
- **T (a status read as a guarantee):** as before, an answer is valid at the moment it is given; the write still enforces every rule. The fake's `keyStateError` lets products test the `IPB-PORT-002` and not-described paths; fakes run below staging only (R1-D-181).

### 3.181 The refused-retrieval-host security event (`connector.retrieval.host_refused`, `RetrievalHostRefusedDetail`, `SECURITY_EVENT_SHAPES`, `retrievalHostOf`, `audit/0013`; PR-UDF-072, R1-D-262)

Extends §3.130's security events. A product that refuses to fetch a document's bytes because the partner's `DocumentRetrieval.url` names a host outside its allow-list records who, when, which partner tenant, document and version, and the host.

- **R (a partner, or whoever controls its answer, steering a consumer to another host):** the refusal is kept in `audit.security_event` as before (append-only for every role, forced RLS, written in its own short transaction as `svc_security_event`), so it stays on record although the fetch is abandoned and the caller's transaction rolls back; no business-ledger row.
- **I (a signed URL or a credential landing in the security record):** the detail is a strict object of four fields; `host` must be a bare lower-case DNS name of at most 128 characters, so a scheme, userinfo, port, path, query (a presigned signature) or fragment cannot be stored, and an extra field (`url`, `query`) is refused. The check runs in `PgSecurityEvents` before a connection is taken, and its error names fields only, never the value. `retrievalHostOf` reduces a URL to its host with the WHATWG parser before the product records it. The event names the partner tenant id, not the partner's name.
- **T (an event of this kind about another resource):** the shape pins `resourceType` to `document` and `resourceId` to the detail's `document_id`; the table's kind check (widened by `audit/0013`, validated) still refuses any other kind.
- **D:** one row per refused fetch, bounded as every security event (2 KiB). A partner answering bad hosts repeatedly produces one row per attempt; the product's retry policy bounds it (no new rate limiter here).
- **Residual:** the platform has no retrieval client of its own, so the allow-list and the call to the sink are the product's (guide §7em); security events still have no SIEM export (§3.130). The earlier gap (an IPv6 literal or a host longer than 128 characters not recordable, owner question #191) is closed by §3.185 (R1-D-279): every refused host is now recordable. No new port, adapter, setting, role, grant or algorithm.

### 3.182 Event job names, the shared queue name rule, and parked outbox rows (`eventJobName`, `assertQueueJob`, `OutboxParking`, `tenancy/0027`; PR-FBX-53, R1-D-266)

Extends §3.48's outbox relay (R1-D-01) with a dead-letter path. A row the relay cannot deliver is counted, and after `maxAttempts` (default 5) parked in `tenancy.outbox_parked` in its own tenant; an operator's requeue hands it back.

- **D (one poison row stopping every product's event flow):** the defect closed here. A delivery failure no longer escapes the batch transaction: it is caught per row, the other rows are delivered and marked dispatched, and the poison row is parked after a bounded number of attempts, after which no pass reads, locks or ledgers it. Queue and job names are checked by one rule (`assertQueueName`, `assertQueueJob`) in both adapters and the fixtures, so a name that passes tests is not refused in production. A park table grows by one row per park; nothing in it is deleted.
- **T (a forged or altered park):** the relay role may insert a park only in the tenant context it runs in (forced RLS, `with check`) and may not update or delete one; app_rw may only set `requeued_at` and `requeued_by`, once, on an open park (restrictive policy), and no role deletes. `reason` is a fixed label (`^[a-z][a-z_]{0,39}$`), never free text.
- **I (error text or another tenant's events leaking):** the error `deliver` threw goes to the product's `onFailure` log only, never to the table or the ledger; the park records ids, the event type, the label and the count (all INTERNAL). The relay's platform-scope discovery read may select the park keys (schema, event id, requeued) to leave parked rows out; it returns per-tenant counts only, ledgered per tenant as before. An operator lists and requeues only their own tenant's parks.
- **E (requeue as a way to replay events):** requeue is a ledgered tenant mutation (`tenancy.outbox.requeue`, with the park it closed) by a person holding `ORG_OWNER` or `ORG_ADMIN` (or the product's `requeueRoles`); agents and services are refused. It only makes an undispatched row eligible again; consumers stay idempotent on the event id (inbox), so a redelivery is harmless.
- **R:** every failed attempt is counted in the batch's `<schema>.outbox.dispatch` entry (`failed`, `parked`), every park has its `<schema>.outbox.park` entry, every requeue its own entry naming the operator.
- **Residual:** the relay role gains insert on one new table and a platform-scope select of its keys (owner question #193); the kernel's rule for the relay's writes (`<schema>.outbox.dispatch` only) is unchanged. A product relay that does not use the platform `OutboxRelay` keeps its own failure handling (guide §7en). No new port, adapter, setting or algorithm.

### 3.183 A distinct STORAGE integrity code (`IPB-STOR-005`, `isStorageIntegrityError`, `readError`, `storageIntegrityContractCases`; PR-UDF-080, R1-D-269)

Extends the STORAGE entries (§3.164, §3.180). No new data flow: the same read, with its integrity failure told apart from an outage.

- **T (a tampered object read as an outage):** bytes that do not match the SHA-256 recorded at write, or a checksum S3 returns that disagrees with them, are `IPB-STOR-005` (`hash_mismatch`, 500), not `IPB-PORT-002` (503). A client that retries a 503 would have retried a tamper, and an operator would have looked for an outage; now a product can alert on it as a possible tamper. `pdf-text` passes it on, and `clamav` and the fake AV report `hash_mismatch`, rather than relabelling it as unavailable.
- **T, E (a tamper hidden by failover):** the circuit breaker counts `IPB-PORT-002` only, so the new code neither opens the breaker nor sends the read to the DR replica: a tampered object is refused, never served from another copy, and one bad object cannot push a port into failover.
- **I:** the error has a fixed detail and `meta { reason }` only: no key (which names the tenant), bucket, hash or the SDK's message (which quotes both checksums), and no cause. No bytes are returned on either failure; the contract cases check both for every STORAGE adapter and the fake.
- **D:** none new; one bad object fails only its own reads.
- **Residual:** an object written without the `sha256` metadata (a presigned upload, or a writer outside the platform that drops it) has no recorded hash to compare, so only S3's own checksum guards it; products keep comparing the bytes to the hash they recorded, as the ports' own checks do (unchanged). `assertImmutable`'s proof failure stays `IPB-STOR-003`. The fake detects a tamper only through its opt-in `readError` (fakes run below staging only, R1-D-181). No new port, adapter, setting, role, grant or algorithm.

- **I (R1-D-276):** `IPB-KMS-001` and the outage codes carry no `cause`: an SDK error message can quote a KMS key ARN, a bucket or an object key, which a product logging the error with its cause would keep. Only the fixed `meta.name` and `meta.status` remain. The AV scanner reports an `IPB-KMS-001` read as `ERROR` `storage_key_unavailable` (quarantined), so a revoked key is not mistaken for an outage.

### 3.184 A scoped branch read inside a mutation (`ApprovalExecutorKernel.scopedBranchRead`, `PgKernel.scopedBranchReadCapability`, `PgKernelOptions.branchGrants`; PR-FBX-54, R1-D-273)

Extends §3.57's branch context and §3.133's read units. Inside a mutation, an approval executor (or a capability declared when the kernel is built) runs a read-only unit under a derived context whose branch scope is exactly a named list of branches, each granted to the caller; Finbyx's month-lock approval reconciles loans of closed branches this way.

- **E (an ordinary request widening its own branch scope):** the call is not on any `Tx`; it is the executor's fourth argument, built per execution, bound to that transaction and request and refused once the executor returns, or a capability whose name is declared at construction and issued once. The kernel's implementation is an ES private method reached only through a package-internal registry keyed by the kernel instance, and it accepts only an open mutation transaction that kernel opened (a read's transaction, a forged handle, another kernel's or an ended one is refused). Every named branch must be in the caller's grants (`branchGrants`, else the context's own branches): the scope can reach a closed branch the caller holds a grant on, never a branch it does not. Agents (makers only), support access, break-glass, service readers, external principals, impersonation and platform scope are refused. The tenant never changes; `tenancy.branch_allowed` and forced RLS apply as for every read.
- **T (writing under the wider scope):** the unit runs as the read role with `transaction_read_only` on inside a savepoint that is always rolled back; PostgreSQL refuses every write and a return to read-write mode, and nothing inside survives. Units, nested scoped reads and other statements on the mutation's transaction are refused while it is open, and a statement the callback leaves behind never runs under the mutation's own (writable) settings. The kernel's statement guard still refuses `app.*` settings, role switches and transaction control from product code.
- **R:** each read is ledgered `security.branch_scope.read` in the mutation's own transaction before the read opens (it commits or rolls back with the mutation), naming the approval request (also its business id) or the capability, the branch ids and the stated reason (1 to 500 characters, required). It does not count as the mutation's own ledger entry. Each refusal is ledgered `security.branch_scope.read_refused` in its own transaction after the mutation's has ended, so it stays on record when the mutation rolls back or the caller catches it.
- **I:** the read returns rows of the named branches only, to the code of the executor that asked; the ledger keeps a digest of ids and the reason (the guide asks for no personal data in the reason). The grant source runs on the mutation's transaction under the caller's own context.
- **D:** at most 1000 branches per call; one read unit and one ledger row per call, inside the caller's transaction (no extra connection, except one short one per refusal after the transaction).
- **Residual:** the grant source is the product's (guide §7er) and must return grants, not branches the principal could merely see; without one, closed branches must be in the context's `branchIds`. As for every kernel-only member, in-process code that casts its way to kernel internals is not defended against: the boundary is the API offered to request handlers, with contexts built from verified claims only (IPB-02-13). The reason is free text checked for length and control characters only (owner question #198). No new port, adapter, setting, migration, role, grant or algorithm.

### 3.185 Every refused retrieval host recordable (`isRetrievalHostIpv6Literal`, `RETRIEVAL_HOST_DIGEST_PATTERN`, `host_length`, `retrievalHostRecord`, `retrievalHostRefusedEventOf`; PR-UDF-082, R1-D-279)

Extends §3.181. Owner answer #178 (e) has no exception, so `connector.retrieval.host_refused` is now recordable for every refused URL: the host is a DNS name (as before), an IPv6 literal exactly as the WHATWG parser writes it, or a SHA-256 digest of a host that cannot be recorded in clear, with its length. Text with no host to read records the fixed RFC 6761 host `unparsable.invalid`. No new data flow: the same product call, the same sink and table.

- **I (a long or unusual host, or anything beyond the host, landing in the security record):** a host longer than 128 characters, or outside the DNS pattern (an underscore, a long label), is stored as `sha256:` and 64 hex digits (always 71 characters) with `host_length`, a number; the name itself is not stored. Only the serialised host is hashed: `retrievalHostRecord` reads the URL with the WHATWG parser and never records or hashes its scheme, userinfo, port, path, query or fragment, so a presigned signature or a credential cannot be stored in clear or as a digest. An IPv6 literal must equal the parser's own serialisation (bracketed, compressed, lower case, no zone id), so nothing else rides in it. The digest is unsalted, so whoever can read the row can confirm a guessed host, which is no more than the clear DNS name they already see for a shorter host.
- **R (an event dropped because the host was unrecordable):** the gap §3.181 left is closed. `retrievalHostRecord` never returns null and never throws; `retrievalHostRefusedEventOf` throws only for a bad partner tenant, document id or version, never because of the URL. A security reviewer can recompute a digest from a suspect URL (the UTF-8 of `URL.hostname` with one trailing dot removed).
- **T (a mismatched detail):** `host_length` is required with a digest and refused with a name or an IPv6 literal (a cross-field rule in the strict schema), checked in `PgSecurityEvents` before a connection is taken; the error names `host_length` or `host`, never a value. The kind, the target pinning and the table's kind check are unchanged.
- **D:** a URL is read only up to 8192 characters; a host is hashed once; the detail stays under the 2 KiB limit (a 71-character host and a number).
- **Residual:** `unparsable.invalid` records that a refusal happened, not which host, for text the parser cannot read; the product's own log keeps the refusal reason. `retrievalHostOf` in contracts still answers null for a host it cannot record in clear (contracts cannot hash, IPB-12-05); products should call the `audit` helper (guide §7es). Owner question #199. No new port, adapter, setting, migration, role, grant or algorithm (SHA-256 is PL1-C-01's).

### 3.186 A narrower read grant on an inbox's JWS (`tenancy.restrict_ecosystem_inbox_jws`, `tenancy.eco_inbox_jws`, `app.roles`, `EcosystemInbox.jwsOf`, `tenancy/0028`; PR-UDF-084, R1-D-280)

Extends §3.177. A changed data flow: on an inbox whose product restricted it, the verified JWS leaves the database only through a SECURITY DEFINER function, to a transaction holding one of the inbox's registered reader roles in the row's own tenant. A new kernel setting, `app.roles`, carries the verified context's roles into the database.

- **I (the point: a proof read by anyone who can read the row):** after `restrict_ecosystem_inbox_jws('<schema>', roles)`, app_rw and app_ro hold SELECT on every column of `<schema>.eco_inbox` but `jws` (the table-level grant is revoked, the column list comes from the catalog), so `select jws` and `select *` fail with 42501 for every principal; `tenancy.eco_inbox_jws` returns the value only when `app.roles` holds a registered role, refusing anyone else with 42501 before the event is looked up, and `EcosystemInbox.jwsOf` maps that to `IPB-UX-011` with no role names and nothing about the event. `list` omits the value for a non-reader. The definer filters on `app.tenant_id` explicitly besides the table's forced RLS (its owner may bypass RLS), so a reader role held in another tenant finds nothing (tested). Residual: opt-in per inbox, so an inbox the product has not restricted keeps §3.177's grant; a column added to a restricted inbox later is not readable until `refresh_ecosystem_inbox_jws_grants()` runs (fails closed).
- **E (`app.roles` forged):** set only by the kernel in `applySettings` from the verified context, with the other `app.*` settings; the statement guard refuses callback SQL that sets any `app.*` (`set_config` or `set local`; tested), so it has exactly the trust of `app.tenant_id`. Only well-formed role names of at most 128 characters reach it, so no comma or quote can widen the list. The registry and the grant functions are app_migrate's (no grant to app_rw or app_ro, tested); the definers are allow-listed in the RLS lint, run with `search_path = pg_catalog`, validate the schema name and require `create_ecosystem_inbox`'s marker on the table, so they cannot be pointed at another table. Residual: the roles are what the verified context says; a product that grants a reader role too widely widens the read.
- **T, R:** unchanged: the column stays written once (the 0026 trigger, tested on a restricted inbox) and every receipt and processing step is ledgered as before. A read of the JWS is not ledgered (INTERNAL data, no boundary crossed; owner question #200).
- **D:** a connector service without a reader role fails closed on a restricted inbox: a redelivery and the handler's event fail with 42501 and the event counts an attempt (up to `failed`), so the product must give its connector a reader role (guide §7et). One definer call per handled event and per listed row.
- **S:** no new identity; the definers run as the migration identity, which must be able to read the product's inbox (true when one identity runs every migration); otherwise the read fails closed. No new port, adapter, setting, environment variable, algorithm or runtime dependency.

### 3.187 A partner's original signed body beside the mapped inbox event (`EcosystemInbox.receive` `original`, `eco_inbox.original`, `tenancy.eco_inbox_original`, `EcosystemInbox.originalOf`, `tenancy/0029`; PR-UDF-083, R1-D-281)

Extends §3.177 and §3.186. A changed data flow: a product that maps a partner's message from the partner's own data format now passes the partner's original envelope to `receive` with its JWS; the inbox verifies the JWS over the original and keeps it, written once, in a new nullable `jsonb` column beside the mapped event, instead of the product keeping both in a table of its own.

- **T (a mapped event stored under a proof that does not cover it):** before the JWS is checked and before anything is stored, the original must parse as an Ecosystem envelope and equal the mapped event in every attribute but `data` (same key set, same values; tested for a changed, added or missing attribute), so the stored event and its proof can differ only in `data`, the part the product maps; otherwise IPB-API-018 `original-mismatch` (or `original-malformed`). The JWS is verified over the original as stored (after a JSON round trip), so the proof re-verifies from the row; a JWS over the mapped event with an original given is refused (tested). The column is written once (BEFORE UPDATE trigger, 42501 for every principal and the migration identity; tested) and the database refuses an original without a JWS, a non-object and one over the bound (tested). Residual: the platform does not check that the mapping of `data` is right; that stays the product's.
- **I (the original's class):** the original carries the same lender data as the mapped `envelope` (`REGULATED`). `tenancy/0029` tagged it `INTERNAL`, the class first ordered; on owner answer #201 (1) (24 Nov 2026, R1-D-283) `tenancy/0030` retags it `dataclass:REGULATED` on every inbox where 0029's `INTERNAL` tag stands and `add_ecosystem_inbox_original` tags new inboxes `REGULATED` (tested), so exports, masking and AI routing treat it as `envelope`. Residual: a product that copied the original elsewhere under INTERNAL must retag its own copy (guide §7eu). On a restricted inbox app_rw and app_ro select neither `jws` nor `original` (`select original` and `select *` fail with 42501; tested), the original is read only through `tenancy.eco_inbox_original`, which has `eco_inbox_jws`'s reader check, explicit tenant filter and `search_path` (another tenant gets null; tested), and `list` omits it for a non-reader. The ledger records `original: true`, never the content (tested). Residual: on an inbox not restricted, every principal that may read the row reads the original, as it reads `envelope`.
- **D (an oversized body):** refused at 262,144 octets of its `jsonb` text in the inbox before verification (`original-too-long`) and by the column check; the count matches PostgreSQL's (tested at the boundary and on escapes, Unicode and exponent numbers). A malformed original is refused, never stored.
- **R:** every receipt and processing step is ledgered as before; a redelivery answers `duplicate` with the original stored first. A read of the original is not ledgered (owner question #201).
- **S, E:** no new identity, role, setting, port, adapter, algorithm or runtime dependency; the new definer is allow-listed in the RLS lint, executable by app_rw and app_ro only, and the migration functions are app_migrate's (tested).

### 3.188 A scoped break-glass grant under the tenant's own control (`BreakGlassTenantApproval`, `tenancy.breakglass_tenant_approval`, `tenancy.breakglass_tenant_pending`, `PgKernelOptions.requireTenantApprovedBreakGlass`, `tenancy/0031`; PR-FBX-55, R1-D-284)

Extends the scoped break-glass of R1-D-75 and the support access of R1-D-76. A new data flow: the tenant a scoped grant names now sees the grant (who asked, why, which modules, read or read-write, how long; never another tenant's grants) and decides on it in its own tenant; the kernel reads that decision before, and again inside, every transaction the grant runs in that tenant.

- **E (the platform side alone, or one tenant person alone, opening a lender's data):** with `requireTenantApprovedBreakGlass` a scoped grant runs in its tenant only while the tenant's approval is live: one ORG_OWNER or ORG_ADMIN for `read`, two different ones for `read_write` (the same one twice is `IPB-TRUST-005`; tested), never the grant's platform requester or approver, a principal holding a platform or service role, an agent, a support principal, a break-glass context, an impersonation or the platform tenant (tested). The database holds the same rules: checks for the maker-checker and the window, and a trigger that refuses any write not made by the acting manager in their own name (`app.actor_id`, `app.roles` with a manager role and no `PLT_`, `AGT_` or `SVC_` role, no `app.breakglass`, not a platform scope), so a scoped read-write grant cannot approve itself in its tenant and a product's code cannot forge a manager's approval (tested). Residual: the option is off by default, so a product that does not set it admits an undecided grant as before; a product that grants ORG_ADMIN too widely widens who approves.
- **T (a decision rewritten):** the trigger allows only forward steps (awaiting → approved, refused or revoked; approved → revoked) and never rewrites the first approval; refusals, revocations and expiries are final; app_rw and app_ro hold no DELETE (tested). The window is at most the grant's duration from the final approval, ≤ 240 minutes by a check.
- **R:** every decision is ledgered in the tenant (`security.breakglass_tenant.*`) in its own transaction, and every refusal the kernel makes for it is ledgered there as `security.breakglass.scope_refused` with reason `tenant_approval` (tested), and is not recorded as a use. Residual: a use the preflight recorded before a revocation that landed mid-request (then refused inside the transaction; tested) stays recorded, which over-reports, never under-reports.
- **I:** the tenant reads only its own decisions (forced RLS; another tenant's app_rw and app_ro see none, and a context with no tenant sees nothing; tested); the pending list is a SECURITY DEFINER with `search_path = pg_catalog`, an explicit `app.tenant_id` filter and nothing in a platform scope, allow-listed in the RLS lint (tested), showing a grant's reason (CONFIDENTIAL, as in `breakglass_use`) only to the tenant it names. A grant the tenant cannot see answers 404 to every call, so its existence is not disclosed. The refusal reason is CONFIDENTIAL and is not in the events.
- **D:** a tenant's refusal or revocation, always enforced, stops platform staff from using a scoped grant in that tenant during an incident: by design the lender's call; an unscoped grant (IPB-02-06) is unaffected and stays the platform's emergency path. One extra function call per break-glass transaction in its tenant.
- **S:** no new identity, role, setting, port, adapter, algorithm or runtime dependency; two internal events (`BreakGlassTenantApproved`, `BreakGlassTenantRevoked`) in `contracts`. Owner question #203.

### 3.189 Two tenant approvers for a scoped `read` grant (`PgKernelOptions.breakGlassTenantApproversForRead`, `tenancy/0032`; owner addition (A) to #203, R1-D-286)

Extends §3.188. No new data flow: the same rows, read by the same kernel, with one more rule.

- **E (one tenant person alone opening a lender's data for read):** with `breakGlassTenantApproversForRead: 2` a scoped `read` grant, like a `read_write` one, needs two different ORG_OWNER or ORG_ADMIN approvers; never the same one twice, the grant's platform requester or its platform approver (`IPB-TRUST-005`; tested). The kernel decides at use, before and inside the transaction: a `read` approval held by one manager is `awaiting_second_approval` and, under `requireTenantApprovedBreakGlass`, refused (`IPB-SEC-005`, `tenant_approval`; tested), however the row was written, so a product's own SQL cannot make a single approval count. `BreakGlassTenantApproval` takes the kernel's value and refuses a different one given beside it (tested).
- **T (an approval lengthened):** `tenancy/0032`'s guard admits one more forward step, a second, different manager's own approval on a live `read` approval held by one, only when it neither lengthens the window nor moves the expiry later (tested: both refused, a second approval in another manager's name refused, a third approver refused). On review 0032's guard also holds at the table what 0031 left to the service: every approval and ending is timed `now()`, a first window is at most the grant's duration, a second approval never widens the window and its expiry is at most the window from it, an approval carries no ending, and neither the grant's platform requester nor its platform approver approves in the tenant (tested, each written as a product's own SQL in a tenant manager's transaction). Two of 0031's checks are loosened so that a `read` row may wait for or hold a second approver; `approved` still needs both for `read_write`, and the expiry still runs at most the window from the final approval.
- **R:** unchanged: every step is ledgered in the tenant; a refusal is ledgered as `security.breakglass.scope_refused` with `tenant_approval` `awaiting_second_approval`.
- **I, D:** unchanged from §3.188. With 2 an incident needs two of the lender's managers to read: by design the lender's choice; an unscoped grant is unaffected.
- **S:** no new identity, role, setting, port, adapter, algorithm, table or dependency; one kernel option, default 1 (today's behaviour). Owner question #204.

### 3.190 The ESP's return URL (`returnUrlProblem`, `Signer.returnUrl`, `aadhaarEsign`/`dscSign` `returnUrl`; PR-UDF-086, R1-D-287)

Extends §3.173. A new data flow: a page address of the product travels to the ESP (Digio in the hosted page's own `redirect_url` parameter; Leegality per invitee at creation) and the ESP sends the signer's browser back to it.

- **S, T (the return taken as a result, or forged):** the return is never a result: no adapter reads anything from it, and the envelope's state is read back from the vendor as before (webhooks stay triggers only). A forged return to the product's page proves nothing.
- **I (personal data in the address):** the URL is INTERNAL and must name the page by an opaque id; no query string, no fragment and no `@` are admitted, so a phone number, e-mail address or name cannot ride in parameters or user info (tested); a path segment cannot be checked in general, which the guide states (§7ex). A refusal names the problem, never the URL (tested), so it does not reach logs.
- **E, redirection abuse:** https only, a host required, printable ASCII, at most 2,048 characters (tested); the adapter adds no query of its own beyond the vendor's redirect parameter, so a product cannot be made to inject vendor parameters. Choosing an https host is the product's own configuration; the signer returns to it.
- **R, D:** unchanged. Leegality fixes the address at creation, so a session's different one is refused (`return_url_fixed`), not silently ignored.
- **S (supply):** no new dependency, port, adapter, setting or algorithm. Owner question #205.

### 3.191 An unsigned partner original in the inbox (`receive({ original })` without `jws`, `originalSigned`, `originalRecordOf`, `tenancy/0033`; PR-UDF-085, R1-D-288)

Extends §3.187. A new data flow: a partner's unsigned original, in the partner's own data format, is kept beside the mapped event instead of in a product's own table.

- **S (an unsigned original taken as proof):** unsigned is the row having no JWS, and both columns are written once, so it can never later look signed (tested); a redelivery with a JWS answers `duplicate` with the unsigned original stored first, never upgraded (tested). Every reader says which (`originalSigned`, `originalRecordOf().signed`; tested); the receipt is ledgered `original_signed: false`, never `signed` or `kid` (tested). An unsigned original proves only what the partner sent over the connection the connector authenticated.
- **T:** the same checks as a signed one before anything is stored (equal to the mapped event outside `data`, at most 262,144 octets; tested); written once (tested).
- **I:** the column's class is REGULATED (0030) and, on a restricted inbox, it has the JWS's reader roles (tested); nothing of its content is ledgered (tested). Its retention is the inbox's, as for a signed original.
- **R, D, E:** unchanged. 0033 drops 0029's original-with-JWS check (a catalogue change; no row is read, rewritten or deleted; tested on an existing inbox).
- **S (supply):** no new dependency, table, column, port or setting. Owner question #206.

### 3.192 A local stack per product and the realm's redirect lists on a re-run (`scripts/local-stack.mjs`, `applyRealm` `localOnly`, `realmRedirectProblem`; DEV-LOCAL-01, R1-D-290)

Changes the local stack's layout (local only, never a deployment) and one data flow of the realm as code: `applyRealm` now writes the API client's redirect, post-logout and web-origin lists on every run.

- **S (a redirect to an attacker's host):** with `localOnly` (what `dev:up` passes) or the opt-in `strictRedirects` (off by default, so existing deploy specs keep working; owner question #207), every URI is an absolute `https` URL, or `http` to loopback only, with no `*` anywhere, no fragment, no user info and no duplicate; a web origin is an origin only, never `*` or `+`; `localOnly` (what `dev:up` passes) admits loopback hosts only; refused before any call to Keycloak (tested on the recorded Admin API, and on Keycloak 26 in the contract leg). The lists are exactly the spec's: a re-run narrows them as well as widens them, so a URI added by hand outside the spec is removed (tested).
- **T, R:** a refusal names the field, index and problem, never the URI (tested). The client's other settings are kept (tested).
- **I (another product's data):** each product's stack is its own Compose project, so `dev:down --volumes` removes only that project's volumes, and `dev:down` alone removes none (the `compose` CI job keeps decoy volumes of another project and of the old shared project through both). Generated secrets stay in the git-ignored `.env.local` and are never copied by the scaffold (tested); seeds refuse `prod`, `dr` and `pre-prod`, and `dev:up` refuses them before anything starts.
- **D:** ports in non-overlapping blocks per product (tested), so two products' stacks no longer fight for ports.
- **E:** unchanged; the apps still run read-only, as UID 10001, with every capability dropped (tested in the generated file).
- **S (supply):** no new dependency, port, table, column, setting or algorithm. Owner question #207.

### 3.193 The upload pipeline after the AV scan (`releaseUpload`, `UploadRoute`, the upload corpus, `presignAttachment`; PR-FBX-56, R1-D-292)

A new step in the upload data flow: after the AV scan and before the bytes are stored, untrusted files are parsed (PDF names and object streams, zip directories and parts) and re-encoded.

- **S/T (a file read as something else):** the bytes' type must match the declared one and the route's list (tested). Markup in a raster is a polyglot and is refused (tested). Only a CLEAN scan of exactly these bytes releases (tested).
- **E (active content reaching a viewer):**
  - Raster images are re-encoded by MEDIA (tested).
  - SVG is refused unless sanitised by the allow-list sanitiser, or rasterised from its output.
  - PDF active names are found anywhere in the file and in every decoded stream, behind `#xx` escapes, predictors, fake `stream` keywords and spoofed dictionaries (each a test), and refused, or flattened and checked again (tested).
  - Office macros are found by part name, content type and relationship (tested); legacy OLE is refused.
  - Served downloads are attachments (tested).
- **D (decompression bombs, parser cost):** inflation is capped at 256 MiB per upload and 200:1 per part or stream. An over-limit, encrypted or undecodable input is refused, never passed (tested).
- **I:** a refusal and `findings` carry labels only, never content (tested). With `keepOriginalAsEvidence` the original is stored unchanged, metadata included, as the record. Products serve only `viewing` and keep the original behind their download route.
- **R:** the result names every step taken and both hashes, for the product's ledger entry.
- **S (supply):** no new dependency (`node:zlib`, the existing optional `sharp`). No reference PDF flattener yet. Owner question #208.

### 3.194 Content codings the runtime would decode with an affected zstd (`refuseZstdBodies`, `refuseZstdFetch`; LDC-68, CVE-2026-124851, R1-D-294)

Two existing data flows decoded attacker-chosen zstd with the zstd 1.5.7 that Node.js 24.22.1 bundles: request bodies (body-parser, before any guard) and outbound responses (Node's `fetch`).

- **I (process memory read back):** a zstd request body gets 415 before any parser or guard, and its body is never read (tested: no zstd decoder is built, and a broken zstd body gets 415, not body-parser's 400, so a change of middleware order fails the test). Outbound, zstd is never offered, and a zstd answer is refused with its body cancelled unread (tested for `createEgress`, injected fetches and the wrapper). Residual: a sender that ignores `Accept-Encoding` can make undici's decoder start on the first bytes, but that output reaches no caller, store, log or sender. The governed egress and partner mTLS clients already refused every coding but identity, gzip, deflate and br.
- **D:** the 415 closes the connection rather than drain an unread body.
- **T/S:** the problem carries a fixed label and the path only (no query string); no coding the client sent is echoed.
- **Products:** they register the same middleware first in their own Nest apps (guide §7fb) and wrap injected fetches. The Debian `libzstd1` finding is cleared by Debian's fixed package (28 Nov 2026, §3.200); the bundled zstd 1.5.7 is not, so both guards stay.

### 3.195 The local-file SECRETS adapter (`LocalFileSecrets`; LDC-65, R1-D-299)

A new SECRETS adapter whose store is a file on a developer's machine or a test runner.

- **E (a local adapter reaching a shared environment):** the adapter refuses every `APP_ENV` but `local` and `test` (tested for all nine). The routing check also refuses it in staging, pre-prod, prod and dr, because `sandbox-status.json` lists it unproven, off by `int.secrets.local_file.enabled`.
- **I (secrets on disk):** values are plain text, protected by file permissions only: the file is 0600 in a 0700 directory (tested). Its default place `.infrabyx/` is git-ignored, and the pre-commit guard refuses `local-secrets.json` anywhere (tested). A corrupt file is refused without echoing its content (tested). Only synthetic seed secrets belong there.
- **T/D (two writers):** writes take a lock file and replace the file whole by rename, so a seed run and a service never interleave or leave a half-written store (tested with concurrent writers). A stale lock is taken over after 30 s.
- **R:** every operation, reads included, is in the store's audit list (the last 10,000).

### 3.196 Files a connector writes itself (`writeScanned`; BUREAU `cibil`, AA_FIU `setu-aa`; PR-FBX-57, R1-D-304, R1-D-310)

A credit bureau's report and an account aggregator's FI payloads are vendor bytes the platform stores and products later parse: untrusted input like an upload (IPB-02-44).

- **T/E (malware or a parser exploit through a vendor's answer):** each file is written to QUARANTINE, scanned through FILE_SCAN, and promoted to REGULATED only when CLEAN. EICAR in the answer is refused `IPB-SEC-011` with nothing at the clean key and nothing `ready` (contract case, both legs). A reader checks `assertScannedClean(ref.scan, ref.sha256)` before parsing (guide §7ff).
- **D/T (the scanner down or wrong):** `ERROR`, a scanner that throws, or a scan of other bytes is `IPB-SEC-015`; nothing is promoted, and a retry scans again (contract case). The promoted bytes are the ones read back from quarantine, checked against the scanned hash.
- **E (an adapter built without a scanner):** in 1.x `scan` is optional, but every write then refuses `scan_required` and stores nothing, in every environment (tested), and the constructor warns outside local and test. Required in 2.0.0.
- **T (a promotion that did not land):** the promoted copy is read back after the write; only a SHA-256 equal to the scanned one is `ready`. A read-back that fails or differs refuses `IPB-SEC-015` (`promotion_unverified`) and keeps both copies (contract case, both legs; R1-D-310).
- **I (a second copy of personal and credit data; owner answer #216, R1-D-309):** the quarantined copy stays under the same named key reference as the clean one (R1-D-240). With `removal` it is deleted once the promotion is verified, and an audit entry (`promoted_clean_copy_removed`: both keys and the SHA-256, no content) is written in the same transaction; a failed delete rolls the entry back, refuses `quarantine_not_removed` and keeps the copy (contract cases). INFECTED and ERROR copies are never deleted. Without `removal` (1.x) the copy is kept and the adapter warns at start-up. The refusal names the quarantine key, never the content; the scan record holds the verdict, engine, time and hash only.
- **R (the deletion):** the entry is on the hash-chained ledger in the file's tenant, under the adapter's service principal; a context naming another tenant is refused before anything is deleted. Residual risk: a commit that fails after a successful delete leaves the deletion without its entry; the port's delete is a soft delete (tombstone), so the copy is recoverable, and a later retry writes a fresh entry for its own copy (#220).
- **R:** the clean object carries its scan as tags, and the ref carries the scan record.
- **The Connector Agent** stores no file today (JSON bodies only); a test fails if a STORAGE write appears in the accounting connector without `writeScanned`.

### 3.199 The DOCGEN template adapter (`docxtemplater`; regulatory templates item (c), R1-D-314)

A product's tagged `.docx` template is filled with its data, often personal.

- **T/E (code in a template):** `{field}` and loops only. A raw-XML tag (`{@…}`) is refused, because it would insert caller-controlled markup. So are inverted sections and any name outside `[A-Za-z_][A-Za-z0-9_]*`, so there are no expressions, filters or conditions (owner answer 6). Lookups read own properties only, so `{constructor}` cannot reach a prototype (tested).
- **T (a value as markup):** values are XML-escaped; a value holding `<w:p>` reads back as text (contract case).
- **I/E (a template that reaches out):** macros, ActiveX, OLE embeddings, `altChunk` and external relationships other than https hyperlinks are refused, and so are INCLUDETEXT, INCLUDEPICTURE, DDE, DDEAUTO, LINK, IMPORT and DATABASE fields (one contract case each), before every render as well as in `validateTemplate`.
- **T/E (the same thing written in another way; R1-D-766):** the check reads every XML part of the file with a strict reader of its own, not with patterns: both kinds of quotes, any prefix, entities, and the instruction of a field put together from its pieces. A part that is not plain, well-formed XML in UTF-8, or that has a DOCTYPE, is refused, because another program could read it differently. Pictures and drawings that name an address are refused. The filled document is checked once more before it leaves.
- **T (a template swapped in STORAGE):** it is read by reference and refused unless its bytes have the referenced SHA-256.
- **I (an empty field mistaken for a value):** a missing binding is refused, naming the field; nothing is rendered or stored. Errors carry tag names, never data values.
- **D:** a 10 MiB template cap; Gotenberg's egress caps the PDF (50 MiB).
- **Supply chain:** `docxtemplater` 3.71.1 and `pizzip` 3.3.0 (MIT), past the 7-day rule, pinned exactly, imported only in `connectors/src/docgen`. The library's own inspector is not loaded, because it asks for `lodash` without listing it (PR-OH-47): a package that nobody lists is in no BOM and no scan. `pnpm listed:check` refuses this for every library.

### 3.200 Debian 12's fixed packages installed in the runtime images (`infra/docker/debian-fixes.sh`; CVE-2026-124851, CVE-2025-6020, CVE-2026-109518; R1-D-319)

A change to the build supply chain: each runtime stage now runs apt once at build time, before npm, corepack and yarn are removed. No runtime data flow changes.

- **T (a substituted package):** apt verifies the archive's signed `InRelease` with the base image's Debian keyring, over plain HTTP in CI as Debian publishes it, or over HTTPS through a session proxy whose CA is passed as a build secret. Every version is pinned exactly and checked after install; another version fails the build. The versions were confirmed in Debian's own Packages index (amd64 and arm64), not only in the scanner's database.
- **I (a CA or token left in the image):** the script and the CA are bind or secret mounts, and the script's temporary copy of the CA is removed in the same layer; apt's lists and caches are cleared.
- **E:** nothing changes at run time: UID 10001, no capabilities, a read-only root; apt is still never run there.
- **Residual:** Node.js 24.22.1's bundled zstd 1.5.7 is unchanged, so `refuseZstdBodies` and `refuseZstdFetch` (§3.194) stay. The base findings without a Debian 12 fix (zlib1g CVE-2026-76844, util-linux and others) stay waived as before. **16 Dec 2026 (R1-D-477):** `dpkg` 1.21.23 CVE-2026-91094 (HIGH, `fix_deferred`; symlink traversal when unpacking quilt-format source packages) joins them for 30 days: the images never run `dpkg` or `dpkg-source`, install nothing at runtime and unpack no source packages, as UID 10001 with a read-only root and no capabilities. **19 Dec 2026 (R1-D-502):** `libc6` and `libc-bin` 2.36-9+deb12u15 CVE-2026-146838 (HIGH, `affected`, no fixed version; `MB_CUR_MAX` wrongly 1 for the CP1255 character set only) joins them by the owner's dated waiver to the earlier of Debian's fix or 15 Jan 2027: no image sets a CP1255 locale (they run with the C/POSIX default), so the multibyte length is never read for that charset.
- **30 Nov 2026 (R1-D-354):** `zlib1g` 1:1.2.13.dfsg-1+deb12u1 joins the pinned set on the same controls (CVE-2026-85091, CVE-2026-27171).
- **9 Dec 2026 (R1-D-407):** `libc6` and `libc-bin` 2.36-9+deb12u15 join the pinned set on the same controls (CVE-2026-136270, a privilege escalation through `OUTPUT_CHARSET` in set-user-ID programs; also CVE-2026-115819, CVE-2026-121758, CVE-2026-126765). Before the fix the exposure was low: the images run as UID 10001 with every capability dropped and `allowPrivilegeEscalation: false` (Helm) or `no-new-privileges`, so a set-user-ID program cannot raise privileges; no waiver was taken.
- **16 Dec 2026 (R1-D-481):** `login` and `passwd` 1:4.13.1+dfsg1-0+deb12u1 join the pinned set on the same controls (CVE-2026-150246, a local privilege escalation in shadow-utils). Before the fix the exposure was low: the images run as UID 10001 with every capability dropped and `allowPrivilegeEscalation: false` (Helm) or `no-new-privileges`, so a set-user-ID program from shadow cannot raise privileges, and no runtime image runs an account service; no waiver was taken.

### 3.201 zstd refused in a Next.js 16 proxy (`refuseZstdInNextProxy`, `nextProxyZstdContractCases`; PR-UDF-089, R1-D-320)

The §3.194 refusal for the products' Next 16 proxies; no new data flow.

- **I (process memory read back through a zstd body):** the proxy answers 415 before any other handling, health probes included, and never reads the body (the contract cases check `bodyUsed`). Next 16.4.5 itself decodes no request content coding (checked in its server source: its only decoders are the image optimizer's, for upstream image responses), so the guard protects whatever the product's handlers do with the body.
- **T/S:** the problem carries a fixed label, the path without its query string and the trace id only; no coding the client sent is echoed.
- **Residual:** behind Next the 415 carries no `Accept-Encoding` (Next strips it from proxy responses; RFC 9110's "should"), which is a usability gap, not a security one. The platform's own Next apps (public, console, reference web) do not take the helper: they would need `@infrabyx/connectors` and its adapters' dependencies in their images, and nothing in them decodes a request coding.

### 3.202 Issuing documents (`DocumentIssuer`, `workflow.document_issue`; templates item 2, R1-D-321)

A new data flow: a rendered document through review or approval, signing and the archive, and a new table.

- **I (template data or signer details at rest):** the table holds references and SHA-256 hashes only. It keeps the canonical JSON digest of the data and of the signer list, never the values (tested on the raw row). The ledger keeps digests of what each entry names. The table is tenant-scoped with RLS enabled and forced (tested across tenants), and every column is data-classed.
- **T (a substituted or altered file):** the render is read back and hashed before it is recorded. The signed file is read back and must hash to what ESIGN returned. Before archiving, each source must hash to its recorded value, and each archived copy is read back, hashed and proved immutable. A mismatch is recorded `failed` and nothing more is archived (tested). The database refuses an archived signing template without a signed hash, and an archived hash that is not the file's.
- **E (a document escaping its rule):** a signing template can never be archived unsigned, in code and in a check constraint (both tested). An unsigned one needs a review by a person other than its issuer, or a checker's approval. The approval's executor checks that the request's payload is this record's render, so an approval cannot be replayed onto another document. An agent never reviews, and without an approval it never sends for signature.
- **R:** every step is a kernel mutation with a ledger entry naming the record; a step that loses a race is ledgered as stale.
- **D (duplicate envelopes or archive copies):** the envelope is created with the record's idempotency key, and a losing envelope is cancelled. The archive keys are recorded before any write, so a retry cannot leave a second retained copy (tested).
- **Residual:** the retention date is the product's input (with a floor of now). It is never shortened here, but a wrong long date is the product's to prevent.

### 3.203 Register definitions and their export (`contracts/registers`, `registerExport`; templates item (a) part 1, R1-D-322)

New code over existing data flows: no new store, port or network call.

- **T (a file that does not match its register):** an upload's layout must equal the definition exactly (names, order, sheets); every difference is refused and named, and nothing is guessed or re-mapped. Every row is checked against its typed columns before any file is written.
- **I (formula injection, wrong class):** CSV is formula-neutralised. The xlsx and ods writers neutralise as before. Every column carries a data class and SECRET is refused, so the row store (part 2) can keep each value's class.
- **D:** exports are bounded (100,000 rows by default); the reader that checks an upload's layout is the bounded XLSX reader.
- **Residual:** the definition's column defaults from the filed index (CONFIDENTIAL text) are a starting point; a product that lowers a class owns that choice.

### 3.204 The register row store (`@infrabyx/registers`, `registers.row_version`; templates item (a) part 2, R1-D-323)

A new package, schema and data flow: register rows a product writes and lists.

- **I (cross-tenant reads):** the table is tenant-scoped with RLS enabled and forced, which the suite tests across tenants (list and get). `data` keeps values up to CONFIDENTIAL; a REGULATED column is sealed apart (§3.207) and refused at `define` without field encryption. The ledger keeps digests and the row id only.
- **T (rewritten history):** a version's content is immutable and its state moves forward only, enforced by a trigger for every role; a correction is a new version with its own ledger entry. The approval binds the version's data SHA-256, so an approval cannot be replayed onto other data.
- **R and E (deleted records):** a delete before `retain_until` and any truncate are refused by triggers, whoever runs them. The application role has no delete grant, and there is no purge job.
- **E (self-approval):** the approvals engine refuses the maker as checker (tested).
- **D:** rows are at most 64 KiB of `jsonb`, pages at most 200 rows, and at most 8 filters; the cursor is checked and refused when malformed.

### 3.205 Product roles on seed personas (`seedAdapters.personaRoles`; LDC-69, R1-D-325)

A change to what non-production seeds grant; seeds still never run in prod, dr or pre-prod (`SEED_REFUSED_ENVS`).

- **E (a seed granting more than a product role):** only `<PRODUCT>_<NAME>` roles are accepted, so `ORG_`, `PLT_` and other products' roles are refused (tested). No role is ever added to a platform-tenant persona, and an unknown persona key is refused. All of this is checked before any vault, IdP or file write.
- **R:** the credentials file lists every role a persona has, and `checkCredentialsFile` fails when the file and the roles disagree.

### 3.206 Checklists with evidence and sign-off (`ChecklistService`; templates item (d), R1-D-326)

A new data flow: checklist answers, reasons and evidence references, and two new tables.

- **E (one person completing both signatures, or an agent signing):** the checker is never the maker, in code and in a check constraint (both tested); an agent never signs; each signature needs a fresh multi-factor session (tested with no MFA and with a stale one).
- **T (evidence swapped after the fact):** evidence is kept as STORAGE key and SHA-256; with STORAGE given, the file is read and hashed when attached, and a mismatch is refused (tested). A signed run never changes.
- **I:** reasons and evidence references are CONFIDENTIAL; the tables are tenant-scoped with RLS enabled and forced (tested); inbox follow-ups carry the checklist code and item id only.
- **R:** every start, mark and signature is ledgered with the run id as a business id.

### 3.207 Sealed REGULATED register values (`registers.row_sealed`; R1-D-330)

A new data flow: identity numbers (KYC identifiers, UCICs, PANs as a product classes them) in register rows. Cryptography is only the approved C-items: the field envelope (PL1-C-04, AES-256-GCM, per-tenant data keys; C-14 KMS context; C-15 tenant key) through `FieldCrypto`, and the blind index (PL1-C-05) through `BlindIndexer`.

- **I (a value in clear):** a REGULATED value never reaches `row_version.data`, the ledger or the approval payload. The suite scans every table's text for the synthetic identifiers after writing, correcting, approving and revealing, and finds none. A version's digest is over its CONFIDENTIAL data and the SHA-256 of each ciphertext, so no digest of a low-entropy identifier is stored.
- **I (who sees it):** `reveal` opens named columns only when the product's `revealRule` says yes; without a rule it is refused. Platform roles and agents are always refused (IPB-SEC-004 for an agent). A refused reveal opens and records nothing; every reveal is ledgered with the columns and purpose, never a value (tested).
- **T (a ciphertext moved):** the AAD binds tenant, table, column and `<row id>/<version>`, so a ciphertext copied to another row, column or version does not open (tested by a superuser copy past the trigger). Another tenant's key and context cannot open it (tested).
- **I (cross-tenant reads and joins):** the sealed table is tenant-scoped with RLS enabled and forced (tested). Blind indexes are keyed per product, scope and tenant, over `<code>.<key>:<value>`, so they do not join across tenants or columns; only current versions are matched.
- **R and E (deleted or rewritten values):** sealed values are immutable and kept until the version's `retain_until`, which a trigger copies from the version; a delete before it, any update and a truncate are refused, and the application role has no update or delete grant (tested).
- **Residual:** equality of one column's values within a tenant is visible to whoever holds the blind-index key, by design of a lookup (IPB-02 §02.4.3.2); only `lookup` columns get one.

### 3.208 The QUARANTINE bucket (`infra/terraform` object_storage; PR-FBX-59, R1-D-331)

New infrastructure: the bucket where an upload waits for its scan, and the two policies that split who may touch it. No environment is applied by the platform; production configuration stays the owner's.

- **E (an unscanned file read or served):** only the API's and the AV engine's workloads get a policy; the bucket is private (public access blocked, owner-enforced, Entra ID only, uniform access) and TLS only, as every bucket. The AV engine may only read. The API may write and remove; it also holds object read, because S3, Blob Storage and GCS authorise the metadata read the STORAGE adapter makes before a delete with the object read permission (owner question #229).
- **T (the bucket's controls changed by a workload):** neither policy grants a bucket-level action (no policy, ACL, lifecycle, versioning or lock change) or a version delete, so a workload cannot erase the bucket's history (tested per cloud).
- **I (copies left behind):** the bucket is versioned, so a removed upload leaves a non-current version; since R1-D-338 a lifecycle rule expires it after 30 days (§3.212).
- **I (keys):** the bucket uses the platform key or a named tenant key; on AWS the API may only generate data keys with it and the AV engine only decrypt, on that key alone (tested); on Azure and GCP the storage service encrypts through its own identity.
- **D:** no Object Lock or retention policy, so a removal is never blocked by retention; nothing is replicated to DR, so a quarantined file never leaves the primary region.

### 3.209 The KFS's loan terms (`KFSIssued.loan_terms`; PR-UDF-090, R1-D-332)

An optional field on an existing regulated message; no new flow.

- **T (terms that do not match the signed KFS):** `KFSIssued` stays a regulated message with a detached JWS over its payload, so the terms are signed with the rest; consumers verify before use.
- **T (a misread term):** the object is strict and every value is typed (integer basis points, a fixed vocabulary, an ISO date), so a misspelt or extra term is refused rather than ignored.
- **I:** loan terms carry no identifier of the borrower beyond the message's existing ids.

### 3.210 Obligation tasks (`ObligationLibrary`; templates item (e), LDC-71, R1-D-333)

A new data flow: imported obligation lists, their tasks and evidence references, and two new tables.

- **T (a wrong due date from a guessed frequency):** a filed frequency is mapped only through the product's reviewed table; anything missing refuses the import and is named (tested), and business days are refused without a calendar rather than counted as calendar days (tested).
- **E (an agent or the wrong person closing a compliance task):** an agent never completes a task (IPB-SEC-004, tested); the inbox task goes to the role the reviewed table names.
- **T (evidence swapped):** evidence is kept as STORAGE key and SHA-256 and, with STORAGE given, read back and hashed; a mismatch is refused (tested). A completed task never changes (`task_done`), and a check constraint requires evidence on every completed task.
- **I:** filed rows, notes and evidence references are CONFIDENTIAL; both tables are tenant-scoped with RLS enabled and forced (tested); inbox titles carry the list code, `Sr.` and the filed action text only.
- **R:** every import, schedule, event, raise and completion is ledgered. There is no delete grant.
- **D:** at most 2,000 rows per import and 16 KiB per row; one open task per obligation (a unique index), so scheduling cannot flood the inbox.

### 3.211 The template library (`TemplateLibrary`; templates item (f), R1-D-334)

A new data flow: files going to tenants and filled copies coming back, and two new tables.

- **T (a changed or swapped template):** a template is published only at the SHA-256 its stored file has (read back, tested), a version is immutable (a trigger, tested), and each download returns the SHA-256 so the person can check the file.
- **I/E (a link that lasts or leaks):** downloads are presigned GETs of at most 300 s (IPB-02-15, tested), served as attachments (R1-D-292), and ledgered.
- **T/E (active content in a filled copy):** a submission must be the upload pipeline's released result (a CLEAN scan of exactly those bytes, the office checks; a macro document refused, tested), and the stored bytes must be the released ones (tested). It is kept CONFIDENTIAL under the tenant's own prefix only (tested).
- **E (self-approval):** the approvals engine refuses the maker as checker (tested); the approval binds the submission's SHA-256 and key.
- **E (approval switched off by a product; owner answer #230, R1-D-339):** every template's filled copies need approval unless the owner has marked it exempt. `publish` refuses `approvalRequired: false` for any other code (tested). The exempt list is a frozen platform constant, empty, with no option a product can pass. A version stored without approval under 1.2.0 is read as needing it (tested).
- **I:** submissions are tenant-scoped with RLS enabled and forced (tested); only the platform context can publish. There is no delete grant.
- **Residual:** the STORAGE write comes before the database insert; a failed insert leaves a retained, unreferenced object (no data exposed).

### 3.212 The QUARANTINE lifecycle rule (`infra/terraform` object_storage; owner answer #229, R1-D-338)

A change to a retention control: the leftovers of removed uploads are now deleted automatically. The owner approved the policy (#216; DPDP Act s. 8(5), 8(7)).

- **I (personal data kept too long):** the noncurrent versions a removal leaves go 30 days after they became noncurrent on AWS and GCP. On Azure they go 30 days after their data was written, then stay in the 30-day soft delete. Before, every version was kept indefinitely.
- **Repudiation and evidence (a file under review lost):** no rule has an action on a current object (AWS: no expiration days or date; GCP: noncurrent state only, no age sent; Azure: no `base_blob` action; tested per cloud). An INFECTED or ERROR copy stays until the AV owner deletes it, and a deleted one stays recoverable for at least 30 days on every cloud.
- **T (the period shortened):** the 30 days are a fixed local in each module, not a variable a product can pass (tested at 30). Neither workload policy grants a lifecycle change (§3.208).
- **Residual:** on Azure a version written more than 30 days before it became previous enters soft delete at the next daily run; it stays recoverable for 30 days. Incomplete multipart uploads on AWS are not aborted by the rule.

### 3.213 A support refusal's reason and the decided break-glass grants (`tenancy`; PR-FBX-73, R1-D-355)

A new field on an existing data flow and a new read; no new port.

- **I (the reason shown to someone else):** the reason is CONFIDENTIAL, on the tenant's own row under RLS, as the request's reason; the support principal sees its own grants only (`list`), and the ledger keeps its digest, not its text. `decided` is for the tenant's own managers only; its definer function returns only grants scoped to the transaction's own tenant that the tenant decided, nothing outside a tenant context or for the platform side (tested for `app_ro` and `app_rw`).
- **T (a reason rewritten or put on another state):** a check keeps a reason to `refused` rows; a refused grant cannot change state again. The reason is one line of at most 500 characters.
- **R:** the reason is covered by the refusal's ledger digest, so a later change to the row shows against the entry.

### 3.216 The principal's `tenancy.user` id (`uid` claim, `principalUserId`, `linkSeedSubjects`; PR-EQ-010, R1-D-378)

- **S/E (acting as another user):** a token's `uid` makes `principal.id` that `tenancy.user` id, so whoever controls the claim acts as that user, with their memberships and roles in a product's own checks. Controls: the claim comes from the IdP user attribute `user_id`, which only an administrator can set. Keycloak's unmanaged-attribute policy is `ADMIN_EDIT`, as for `tenant_id` (IPB-02-13); Zitadel takes it from user metadata written by the management API, as for `tenant_id`. The claim is inside the signed token, and `uid` must be `usr_<ULID>` or the token is refused. Revocation, logout and impersonation still key on `sub`.
- **T (a seed relinking a real user):** `linkSeedSubjects` changes `idp_subject` only on a row that still holds the seed's `seed:<usr_id>` placeholder (or already the same subject). Seeds never run in `prod`, `dr` or `pre-prod` (PL1-D-06). Each change is ledgered (`seed.user.link`) with its before and after.
- **I (a lookup across tenants):** `principalUserId` reads `tenancy.user` under the caller's RLS. It finds only a user with a membership in the context's tenant (any user in a platform context), only an active one, and only for a `user` principal (`principal-user.int.test.ts`).
- **R (who did it):** from a token with `uid`, the ledger's actor is the `usr_` id, which joins to `tenancy.user`. Earlier entries keep the Keycloak id, which `idp_subject` maps once linked.

### 3.217 `pnpm dev:up`'s build secrets (scaffold; PR-OH-13, R1-D-379)

- **I (the registry token in an image or on disk):** the `npmrc` build secret is the user's npm config with its `${VAR}` references expanded in memory. It reaches Compose only through an environment variable of the compose child process, is mounted at build time (`--mount=type=secret`), and is never written to a file or kept in a layer, as PR-FBX-08 requires. The `ca` secret is a CA certificate, not a secret, and is declared only when `CA_FILE` names a file. Local development only: production images are built in the products' CI with their own secret handling.

### 3.218 A product's own test image for a named service (`testing`; PR-FBX-76, R1-D-384)

Test harness only; nothing runs in production. `startService` can now start an image the caller names (`image`) or the environment names (`IPB_TEST_<NAME>_IMAGE`) instead of the platform's pin.

- **T (a mutable or substituted image):** the reference must be pinned by digest (`isPinnedImage`: `repository[:tag]@sha256:<64 lower-case hex>`, at most 512 characters, nothing after the digest), so a re-pushed tag cannot change what runs; a reference with extra text cannot smuggle arguments.
- **E (an image the platform has not scanned):** the product owns that pin and its seven-day age (PL2-D-32), as it owns its local stack's. The JVM mitigation still applies by name, and the override cannot be combined with `build`.

### 3.219 SMS exclusion of `OPS_*` roles by pattern (`contracts`, `connectors`; PR-OH-20, R1-D-386)

- **E (a new operations role signing in with SMS alone):** with `smsExcludeOps`, an `OPS_*` role a product adds later is SMS-excluded without being listed; the option only tightens (`mfaFloor` still never removes a role), and without it the behaviour is as before. A value that is not a boolean is refused at boot.

### 3.221 The inbox's break and repositioning entries (`tenancy`; PR-UDF-131, R1-D-394)

- **R (a gap that is never recorded):** a gap still open after the replay now becomes a ledgered break in the same transaction as the parked events' state; before, the ledger refused the entry and the whole transaction rolled back, so nothing showed the gap. An integration test runs it against the real ledger.
- **I (identifiers in the ledger):** the `resource_id` is a SHA-256 of the source and subject; the subject is in the entry, as before, under the ledger's own controls.

### 3.222 The returns kernel and its format packs (`@infrabyx/returns-kernel`, `@infrabyx/returns-packs`; ADR-0018, R1-D-401, R1-D-403 to R1-D-406)

Two pure packages: no I/O, no clock, no randomness, no settings, no logging. They have no data flow of their own: a product passes a return's source rows (personal and financial data of borrowers, CONFIDENTIAL or above) and receives the file's bytes and findings, all in memory. Both publish at 1.0.0 once slice 1's exit is met (owner approval R1-D-401 (1)).

- **T (a wrong format: a field moved, a date in force at the wrong CIC):** each format version is a pack with its citation and effective dates. The kernel checks every pack's schema (numbering, the segment identifier, flags, effective windows) and refuses a pack whose RFC 8785 SHA-256 differs from the manifest (`pack_invalid`). Selection refuses a reference date with no pack in force or with two (`pack_not_in_force`), so an overlap or a gap in the packs is never resolved silently. Packs are generated by a script from the guides' tables, never edited by hand, and a pack change is a packs release reviewed like code; the release attestation covers distribution (no pack signing, R1-D-401 (6)).
- **T (the digest function):** the kernel imports no cryptography (IPB-12-05); the caller passes `@infrabyx/crypto`'s `canonicalDigest`, and the kernel checks it against a known answer before trusting it, so a stub that returns a constant cannot pass a changed pack.
- **T (a wrong file byte):** the writers are tested byte for byte against golden fixtures produced by the owner's tools on fictitious inputs, from a copy changed only in its rounding (half-up, R1-D-401 (2)); the fixtures are checked against their `SHA256SUMS`, and their README gives the SHA-256 of the original and changed tool. The owner's tools are not committed to this public repository.
- **I (findings):** a finding carries the code, line, segment and field, never the value (R1-D-401 (5)), so a findings report stored or logged by a product holds no borrower data. The fixtures use fictitious members and borrowers only.
- **T (an incremental file drops an account; R1-D-404):** an account open in the previous file and absent now is an `account_missing` error, never a silent drop, and the month-end cycle is refused for an incremental file (para 10(2)(ii)). A row with data and no account number is refused rather than skipped.
- **T (a borrower without a facility; R1-D-405):** the commercial writer keeps the borrower in the file, as the format filed and accepted, and reports `borrower_segment_missing` with severity error on its BS line; a product blocks the file's approval on any error finding until the data is fixed at source, so nothing is dropped silently and nothing defective is approved.
- **T (the consumer file; R1-D-406):** a record with an error is left out of the file and listed in `rejected`, an identical one written once and listed in `duplicates`, and every cleaning step is a `corrections` entry (record, field, action), so a product can show what was changed and what was not filed. The writer is byte-identical to the owner's tools on fictitious data, but no CIC has accepted a test upload of its output: every result carries `liveUse: "unproven"` (R1-D-401 (7)) until each CIC does. The file is ASCII; any other character becomes `?`, as in the tools, and names are cleaned first.
- **I (identifiers in the consumer file):** the consumer format admits a UID (Aadhaar) identifier and the kernel maps an `aadhaar` or `uid` column to it, holding it in memory only, as it holds every other identifier. Products under the no-Aadhaar rule (PR-UDF-042) pass none. The fixtures and the contract cases' golden data hold no Aadhaar number and are swept by `aadhaar-scan` in CI. Corrections and findings name the field, never its value.
- **T (contract cases drift from the fixtures):** `@infrabyx/testing`'s golden data is generated from the fixtures by a script and carries the SHA-256 of their `SHA256SUMS`; the kernel's own test fails if the two differ, so a product's contract run cannot test against stale outputs.
- **D:** every loop is bounded by the input rows; the kernel holds one file in memory, as the product's upload limit allows.
- **Supply chain:** no new runtime dependency: `decimal.js` 10.6.0 and `zod` are already pinned in `regcalc` and `contracts`.

### 3.223 The rules time limit measures the engine's work (`connectors` `rules`; PR-FBX-900, R1-D-412)

No new data flow: the change is to how §3.13's time limit is measured. ZEN reports the time its native evaluation took
(its `performance` figure); `compiled()` compares that with `rules.eval.timeout_ms`, not the wall clock from the call,
which counted the wait for a libuv pool thread and event-loop stalls.

- **T (a decision defaults to allow):** unchanged. A work figure over the budget, an engine error and no answer within
  the wait ceiling (ten budgets, at least 1 s) are all `UNDETERMINED`. An engine that gives no figure (`json-rules`, or
  a ZEN figure that does not parse) is timed by the clock as before.
- **D (a runaway rule, or a loaded host):** a runaway rule still overruns its own work and is refused. A stalled host
  no longer refuses valid actions, but a caller may now wait up to the ceiling for an answer (2 s for a 200 ms budget)
  where it was refused at the budget before. **Residual:** the figure is ZEN's own; a ZEN that under-reported its work
  would be decided late, bounded by the ceiling.

### 3.280 Searching as the person types (`ui` minor, `contracts` patch; PR-FBX-1000, PR-FBX-1002, R1-D-537)

- **I (a protected identifier in a URL, a log or history):** `FilterBar` puts the search text in the URL, which
  `TopSearch` does not. The same check runs before anything is sent, and an identifier is cleared from the field. Text
  that may be part of one is not sent by a pause; Enter sends it only after the full check. Without script the field's
  `pattern` refuses it. The browser tests record every request and URL for each class.
- **I (an identifier in a link someone else made):** the server component repeats a refused value neither in the field
  nor in a chip's link, and `listQuery` answers `undefined` for it. A product that reads the parameter itself skips
  this; the guide says to use `listQuery`.
- **I (digits of other scripts):** `searchRefusal` now reads the digits of the Indian scripts and Arabic digits, so such
  an identifier is refused in every search and saved view.
- **T (a link built from the query):** `filterHref` encodes every key and value and starts with the page's own
  `action`, so a parameter cannot change where a chip goes.
- **I (the finder's search text):** `TypeAheadList` puts each row's `text` in the page. It is the product's, trimmed to
  what the caller may see. **Residual:** four digits may be sent by a pause, and a number that passes no check (a
  mistyped card number, say) is sent on Enter, as in `TopSearch`.

### 3.285 What an archive says about legal holds (`export` minor; PR-OH-24 of 23 Dec, R1-D-546)

- **R (a false statement in a signed archive):** the README and the signed manifest said that nothing was held, without
  asking. They now repeat the product's answer, or say that there is none. **Residual:** the answer is as good as the
  product's register, and a hold placed after packaging is not shown. Archives made earlier keep the old sentence.
- **T (a hold passed off as none):** a function that fails or does not answer makes no archive, a package an earlier
  version staged without asking is made again, and a dataset name the export map does not
  have is refused.
- **I (who learns of a hold):** the archive names datasets only, never a person, a matter or a reason. Whoever may open
  the archive learns that a hold exists.
- **Clean-up jobs:** closed by §3.286.

### 3.286 Clean-up jobs ask the product what it holds (`contracts`, `consent`, `cms`, `feedback`, `trust`, `ai`, `export`, `testing` minors; PR-OH-24 of 23 Dec, R1-D-547)

- **T (a held record destroyed by a retention job):** each job asks the product in the transaction of the delete and
  leaves what it names. It can only delete less: the retention periods, PostgreSQL's delete rules and the platform's own
  holds still apply. **Residual:** a product that gives no function is not protected, and a hold placed after the
  question and before the commit comes too late for that batch.
- **T (a hold on a person that is missed):** a record that names a person twice (a user and a visitor cookie) gives both.
- **T (a held page changed by a delete beside it):** the parent of a held page stays, so its place is not cleared.
- **T (a failure read as "nothing is held"):** a function that throws, answers with no list or names a record it was not
  asked about rolls the batch back and fails the job. The shared cases refuse a function that hides its register's error.
- **T (a consent that reads as given because its withdrawal was deleted):** a held consent record keeps the same person's
  later ones, and a held grant keeps its withdrawal.
- **R:** a purge's ledger entry counts the held records its batch passed over. A run in which everything was held writes
  none, and the export sweep, which records each deleted archive by itself, counts none.
- **I (who learns of a hold):** the function runs as the job's service principal in one tenant and is given ids and, where
  the record names one, the person. No reason or matter comes back.
- **D (held records that stop the job):** they are passed over and never fill a batch or use up a limit. **Residual:** a
  function that does not return holds the job's transaction open.

### 3.287 The database guard on settings (`config`, `tenancy` patches; PR-EQ-030, R1-D-548)

New table `config.setting_rule` (no tenant data; RLS forced; the application role reads it, only `app_migrate` writes it)
and a trigger on `config.setting_value`. No new port, host or dependency.

- **T / E (the application role writes a setting past the service):** a locked key takes no value. A value of a key under
  maker-checker, and its removal, needs the scope's active version to carry it and to name a request approved by enough
  checkers for the same key, scope and value, after its cooling-off delay and its approved instant. An approval that
  another version or a recorded change names is refused.
- **T (a forged version read as in force):** reads count a due scheduled version before the activation job stores it, so
  a version meets the same rules when it is scheduled or becomes active.
- **D (one refused version stops the sweep):** the other due versions are still activated, and then the error is thrown.
- **E (the guard is switched off):** the application role can neither write the rules nor alter the trigger.
- **D (a legitimate write refused):** the rules are loaded by the product, so an upgrade refuses nothing. The service's
  own order (version, then value) passes. A copy of the app older than `config` 1.29.0 is refused: load after rollout.
- **Residual:** the guard trusts the approval tables. A process that can forge or rewrite a request and its decisions there passes;
  those tables' own rules (§3 on approvals) are the defence. An unloaded or stale rule set refuses less than the
  registry says; `settingGuardStatus` shows it. Stored values are not checked again. For a setting where only switching
  off needs a checker, the stored value can be removed without one, as in the service (OWNER-QUESTIONS #338 (3)).

### 3.405 Images without a shell or a package manager (`infra/docker`; PR-LD-63, R1-D-734)

- **What changes:** an image holds Node.js, the app and six Debian packages. A person who can run code in a container finds no shell, no Perl, no `apt` and no `tar` to go on with.
- **What stays:** Node.js itself can do much of the same. The rest of the hardening is therefore unchanged: UID 10001, no capabilities, `no-new-privileges`, a read-only root, code that belongs to root.
- **A finding nobody sees:** a package copied without its entry would be unknown to the scanner. `lean-root.sh` writes the entries, and the hardening test counts them.
- **Versions nobody tested:** `pnpm deploy --legacy` looked them up while the image was built. They now come from the lock file.
- **Looking inside:** an extra container beside the app (`kubectl debug`) has the tools that the image lacks. The right to start one is given to nobody by default (guide §7ou).

### 3.288 util-linux in the Debian 12 base (images only; PR-OH-26, R1-D-549)

`infra/docker/debian-fixes.sh` pins Debian's fixed util-linux packages (CVE-2026-53613), and six waivers go. No new port,
host, dependency or data flow.

- **E (a flaw in `mount` or `nsenter` inside the container):** fixed in the image. The controls the waivers relied on stay:
  UID 10001, no capabilities, no-new-privileges and a read-only root.
- **T (another version is installed):** versions are pinned exactly, and the build fails on any other.
- **Residual:** the base findings without a Debian 12 fix keep their waivers and expiry dates.

### 3.289 Six defects of 23 Dec 2026 (`tenancy`, `notify`, `consent`, `config`, `ui` patches; R1-D-550, R1-D-551)

New table `consent.purge_report` (counts per tenant; RLS forced; insert and read only). No new port, host or dependency.

- **D / I (consent records kept past their life):** records that must stay filled the purge's batch. The job now picks due
  records; the restrictive delete policies still decide, so a wrong pick deletes nothing.
- **T (a first large delete surprises the product):** each tenant's first run only counts, and the ledger has the
  counts. A run within the next hour deletes nothing either.
- **T (a held choice reads as still standing):** later choices of the same person stay with one under the platform's hold.
- **T (an inbox position goes back and events run twice):** the position row is locked while it moves, a lower number is
  refused, and a worker still in its handler cannot undo the move.
- **D (events stay in `break` after the gap fills):** they are released in the transaction that fills it, and ledgered.
  A break is marked under the position lock, so it cannot be missed; one left from before is found by the next `drain`.
- **Residual:** the platform's hold on a visitor's cookie keeps the later choices linked to it directly, not those
  linked only through another record. Hold the person as well.
- **T (a form posts unchecked values):** `formNoValidate` skips the browser's check only, which was never a control.

### 3.290 Sign out of every device, keeping the account (`contracts`, `connectors` minors; PR-EQ-013, R1-D-552)

`CustomerIdentityPort.signOutEverywhere`. No new table, host, setting or dependency.

- **E (a lost or copied device stays signed in):** the customer ends every session at once; each device is revoked in the
  store and in the session revocations, then deleted.
- **D (one failing device keeps the others signed in):** each is tried, and the call throws at the end.
- **S (someone signs another person out):** the product passes the verified claims of the request. The effect is a new
  sign-in; nothing is disclosed or lost.
- **Residual:** a sign-in finished with a valid code while the call runs stays signed in.

### 3.291 Consent evidence and itemised notice sets (PR-EQ-008; R1-D-553)

- **R (a consent cannot be shown later):** a record can name the notice set, the words on the screen by SHA-256, the
  channel and who said yes. The database computes each hash. Sets and words cannot change and are not deleted.
- **E (one person publishes a notice that needs two):** whether two approvals are needed is fixed on the draft. CHECKs
  hold that both are there, are two people, and that neither is the maker. The option can only tighten the rule.
- **S (someone poses as a guardian):** a guardian's consent without a method and time of verification is refused, also by
  the database. **Residual:** the platform records what the product states; it does not verify the guardian.
- **I (evidence leaks):** the guardian's reference, the details and the consent manager's reference are CONFIDENTIAL. The
  audit entry has the method and channel, never those values. Forced RLS keeps each tenant to its own rows.
- **T (an expired consent is relied on):** `consentState` and the CONSENT port's `latestByPrincipal` compare with the database clock.

### 3.292 A recent sign-in, extra claims and names (PR-OH-25, PR-OH-14, PR-FBX-108; R1-D-554)

- **E (an old session does something sensitive):** `assertRecentSignIn` counts from `auth_time` and refuses a session
  that has none. A silent renewal does not make it younger.
- **S (a claim is trusted that was never checked):** extra claims come only from a verified token, each meets the
  product's schema or the token is refused, and none may take the name of a claim of the platform.
- **I (names of other tenants):** `displayNamesOf` checks each person's tenant at the identity service and leaves the
  others out without saying so. It answers names only, for at most 100 ids, and refuses an id that is not a plain token.

### 3.293 A person's own factors, sessions and sign-in history (PR-EQ-007, PR-EQ-015; R1-D-555)

- **E (a stolen session weakens the account):** removing a factor needs a sign-in of the last 300 seconds, checked in the
  adapter, never by the caller. The last factor of a role on the floor stays, with the product's roles and the identity
  service's both counted. If two removals meet, the person is asked for a new factor.
- **E (someone else's session):** a session or factor is found only in the person's own list; any other id answers
  `not_found`. Claims with `act` are refused.
- **D (locking oneself out):** the last password or passkey cannot be removed.
- **I (IP addresses):** Keycloak stores one with each kept event, for at most 30 days, and only where the product turned
  it on. The adapter never returns it. The admin client can read events only then.
- **T (a session outlives its end):** the revocation is recorded before the identity service is called.

### 3.294 Proving a contact point, and handing over a client secret (PR-EQ-012, PR-EQ-025 (3); R1-D-556)

- **S (a code for one thing is used for another):** contact codes carry their own purpose; sign-in, step-up and login
  change refuse them, and the other way round. The message says what the code is for, or is not sent.
- **S (a code is used elsewhere):** it is bound to the person, their session, the channel and the address.
- **D (messages to a stranger; lock-out):** codes are counted per person and per address. These guards are apart from
  sign-in. Someone can use up an address's codes for a while; that stops only its verification.
- **I (the client secret):** the value goes to SECRETS and nowhere else. An adapter's error is replaced, because it could
  quote the value. It is in the product's memory for a moment, and in a request log if the product writes bodies there.
- **E (another tenant's secret):** a handed-over reference serves only the tenant and provider in its path. Otherwise a
  tenant could name another's reference beside its own token address, and be sent the secret.
- **T (a secret changes after approval):** each ticket has a new path, and the database lets it be used once.
- **R / D (guessed tickets):** 256 random bits; a wrong ticket writes nothing, so nobody can fill the ledger.

### 3.295 A second login on one customer account (`connectors/0019`; PR-EQ-013, R1-D-557)

| Threat                                                           | Control                                                                                                                                                                                                              |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Someone with a borrowed, signed-in phone adds their own login    | A code to a login the account already has is needed as well; both logins get a notice; staff and acting staff are refused                                                                                            |
| Someone takes over another person's account by linking its login | A login that has an account is refused at the end and never merged. The row stays pending, and leads nowhere, until the IdP has been asked again; an account that a racing sign-in opens after that is closed unused |
| Finding out who is a customer by trying logins                   | `login_taken` is said only after the code sent to that login was right; sends are limited per account and per new login                                                                                              |
| Someone who holds one login removes the other                    | The code goes to the login that stays, on an active device bound by its key; the last login cannot be removed; both logins get a notice                                                                              |
| Reading logins from the table                                    | Only a SHA-256 of tenant and login, and a masked hint. A phone number's hash can be guessed, so the column is CONFIDENTIAL; RLS is forced per tenant; the ledger names neither login nor hash                        |
| A code asked for before a login was removed, entered after it    | Every sign-in checks, after its device exists, that the login still leads to the account; otherwise the device is signed out and the sign-in refused                                                                 |
| Rows deleted outside the flow                                    | A trigger allows a delete only in the kernel actions that remove or replace a login; the only update is the one confirmation of a pending row                                                                        |

**Residual.** Whoever holds one of the two logins **and** a signed-in device can remove the other login. The notice tells
the person, and support can act on it. An older replica does not know second logins, hence the order in the guide.

### 3.296 The lender's events on a booked loan (`contracts/events`; R1-D-558)

Schemas, a fake and contract cases; no new port, store or transport.

| Threat                                                               | Control                                                                                                                                                                                                              |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A forged transfer notice sends a borrower's money to another account | The event is not a signed one in the Specification. The guide says that a product shows its payment instruction only from a message whose signature verified; signing it always is proposed (PR-073)                 |
| A link in a lender's text leads a borrower to a false payment page   | Texts for borrowers refuse web and payment links                                                                                                                                                                     |
| Personal data in an event                                            | Text, references to people and unknown fields are searched for an Aadhaar number, PAN, e-mail and phone number. A fixed list of bank and lender references is not, so a product must not put a person's number there |
| A mandate that pays the LSP                                          | `beneficiary.kind` is the lender or a co-lender escrow, nothing else                                                                                                                                                 |
| Amounts and PAN of a certificate in event logs                       | The schema refuses such fields; they stay in the signed document                                                                                                                                                     |
| A replayed or changed message                                        | The keys of the Specification; the fake refuses another body under the same key, so products test it                                                                                                                 |

### 3.297 The sealed store (`tenancy/0042`, `SealedStore`, `SealedFieldCrypto`; PR-EQ-027, R1-D-559)

- **I (the application, or a fault in it, reads sealed rows):** the schema's rights belong to `sealed_<store>` alone, which no application or service role is a member of; the store has its own login and pool. Values are sealed under a key of their own, whose policy can name one service. **I (the ledger gives a complaint away):** the entry has a fixed action and an opaque access id, without digest, business id, store or purpose; the detail is in `tenancy.sealed_access`, read only by the store's role through a purpose declared for it. What remains: the actor and the time, the time of a related core row, and PostgreSQL's row statistics.
- **E (staff, support, an agent or a borrowed session):** refused before the database is reached; a purpose names the roles that may use it, never a platform role. **E (the boundary is opened later):** `rls-lint` checks grants, role memberships, views, definer functions and capture against every registered store, and registration refuses a role of that name with more rights.
- **R (a read nobody sees):** the store builds the statement from declared names, writes the log row and the ledger entry in the same transaction, and answers rows only after the commit. The log is append-only, for one store and one actor.
- **T/D (the second key is missing):** refused with `IPB-KMS-001` at once, since no data key is kept; no other key is tried and none is made.
- **Out of scope:** the database's owner, the KMS's administrator, and a person who may read a row and copies it.

### 3.298 Staff elevation (`tenancy/0043`, `StaffElevation`, `requireStaffElevation`; PR-EQ-028, R1-D-560)

- **E (one administrator elevates alone):** the database takes the approver from the transaction's actor and refuses the requester, by user and not only by id, and anyone whose membership does not say `PLT_SUPER_ADMIN` now. Two administrators and a DPO must exist. **Residual:** a person who can write platform memberships can name a second administrator; that change is ledgered and has its own approval.
- **S (a stolen session):** asking, approving and opening each need `aal3` used in the last five minutes, by the same person as the context, and `hwk` among the methods of the session's last sign-in, so a password sign-in that renews the session does not count. **Residual:** a copy of the opened context works until it ends; it must stay on the server.
- **E (more than was approved):** one tenant, named modules, read or read-write, checked by the kernel on every transaction; what was asked never changes. Read-write never covers the schemas whose content would outlast the grant. **T (it outlives its end):** checked by the wall clock at the start and before the commit; a statement already running is not cut off, and its result is rolled back.
- **R (nobody knows):** each step is in the platform's ledger, the opening also in the customer tenant's, before the first read; the DPO's event is written with the approval. **Residual:** a product must deliver that event.
- **Residual:** the option is off by default, so a product that builds a tenant context for staff by itself is refused only once it turns it on. Break-glass asks for the same passkey since § 3.307.

### 3.299 An order's expiry and the checkout's host (PR-UDF-120, R1-D-561)

- **S (a customer sent to somebody else's payment page):** the router compares a checkout URL's scheme and exact host with the adapter's own list before the caller sees it; a user name, a password or a port in the URL is refused, and so is any URL from an adapter that lists no host. **R (a late payment lost):** nothing on the webhook or reconciliation path reads the expiry, so a capture after it is always reported; a contract case per gateway proves it. **T (paying an old price):** an expired order opens no checkout. With Razorpay a page already open can still pay until Checkout's `timeout`, and the product sees it as a late payment. **E:** a refund of a late payment still needs its approved request.

### 3.300 Expired idempotency keys kept as a log (PR-FBX-23, R1-D-562)

- **I (answers kept longer than needed):** off by default; where a product turns it on, the stored answers stay in the tenant's own rows under the same forced RLS, for at most 3650 days, and the days belong in that product's retention schedule. **T (a kept key answering a new request):** an expired key never answers; a new request deletes and replaces it, as before.

### 3.301 A server's DPoP keys, local mail and recorded messages (PR-EQ-011, 014, 017, R1-D-563)

- **I (a session's signing key leaking):** the private key is not a property of `DpopKey`, so it is in no log or JSON, and it leaves the module only sealed (AES-256-GCM, a sub-key of its own) with the session id as associated data: a sealed key copied to another session does not open. **S (a stolen token used without the key):** as in the verifier, a proof is for one method, URL, token and `jti`. **I (codes sent in the clear or kept in memory):** the plain SMTP adapter and the recording fakes refuse every environment but local, dev and test, and the adapter resolves its host first and refuses any public address. **T (script injection through JSON-LD):** `ldJson` is the same escaping `ldScript` uses, tested on the same hostile input.

### 3.302 Refused setting changes and digest entries (PR-UDF-143, PR-FBX-1005 (b), R1-D-564)

- **R (a try below a regulatory floor that nobody sees):** the refusal is in the hash-chained ledger with the person, the key, the scope and the limit. **I (a secret in the ledger):** the entry never has the value. **D (a flood of entries):** only a principal who may write the key reaches the check, and each try is one row under that person's name. **I (another person's digest):** `digestEntries` reads by the caller's own id under forced RLS; another person's message id answers an empty list.

### 3.303 Approval notices and the review of emergency access (PR-OH-22 (1), PR-OH-23 of 23 Dec, R1-D-565)

- **R (emergency access nobody reviewed):** a grant shows whether its review was done, when and by whom, to the platform and to each tenant it touched; the requester cannot review their own, and neither can anyone before it ended (service and database). **I (another tenant's grants):** `breakglass_tenant_log` is a definer function that answers only the grants scoped to, or used in, the transaction's own tenant, and nothing in a platform context; the full list is for the tenant's owner and administrators. **I (an approval's content by email):** the notice carries the action and the request's id only. **E:** a notice gives no right to decide; `decide` checks the checker again.

### 3.304 DigiLocker attributes (PR-EQ-021, R1-D-566)

- **I (more personal data than needed):** a product gets only the attributes it names, and no document unless it asks. A number leaves the adapter as its last four characters; a reply with an Aadhaar-like number in an answered field is refused before the session is used. Attributes are not stored, logged or ledgered; the pull record holds hashes and references. **T (an unverified value taken as verified):** what the vendor does not report is listed in `missing`, never guessed or read from the file. **S (a session used twice):** the single-use claim is shared with `digilockerPull`, and a key is good for one request only.

### 3.305 Keycloak's pages and the `aal3` level (PR-EQ-031, R1-D-567)

- **S (a software key that names an allowed model):** the realm asks for the maker's attestation. Keycloak refuses no attestation, self attestation, a maker it does not trust and a model not on the list; a live contract case covers each except the untrusted maker, which was tried by hand. **S (an old touch passed off as new):** the level has no lifetime, so each `aal3` sign-in asks for the key; a password sign-in through another client renews `auth_time` but removes `hwk`, which the elevation check needs.
- **T (a half-built sign-in flow):** the flow is built whole and read back before it is bound; one that was changed is replaced, and meanwhile the realm signs people in without `aal3`.
- **S (markup in the realm's name):** the display name is plain text and the HTML variant is emptied. The theme loads nothing from another site; its two scripts only name fields and buttons.
- **Residual:** a signed-in staff person can enrol a further key of a listed model without an administrator; § 3.308 announces it. An elevation still needs a second administrator. **Residual:** the product's `brand/` folder is trusted content of its image build.

### 3.306 Business numbers and sanction lists (PR-EQ-023, PR-EQ-024, R1-D-569, R1-D-570)

- **I (a person's PAN by the company door):** the port refuses a PAN whose fourth letter is `P`, and a business PAN's answer repeats neither the PAN nor the name held. A sole proprietor's GSTIN still holds the PAN, so it is CONFIDENTIAL and never sent to a source that may take less. **S / R (a sanctioned person read as clear):** an answer counts only when every required list is named with a date that can be read and is recent; anything else is `incomplete` and is asked again. **I (names in logs):** the re-screening job counts a failed call and does not pass its error on, since a provider may quote the name. **D (a provider that is down):** five failures in a row end the run, and the customers stay due. **E:** the job has no way to act on a customer. **Residual:** the lists' dates are the provider's word; no provider is connected, and choosing one needs its own check.

### 3.307 Break-glass with a hardware passkey, and a warning before a lock-out (`tenancy`; owner answer #342, R1-D-578)

- **S (a stolen session opens emergency access):** asking and approving each need `aal3` and `hwk` of the last five minutes from that very person, checked before anything is written. **R (the DPO learns late or never):** the notice is written in the transaction of the approval, and the service does not start without an outbox. **Residual:** a product must deliver the event, and with no DPO appointed nobody is told; the readiness check says so.
- **D (everyone locked out in an emergency):** `staffAccessReadiness` says beforehand, at start-up and in the admin area, when too few people hold a passkey, when the keys were never or not lately read, and when there is no DPO. There is no way round the passkey. **Residual:** while the identity provider is down nobody can show a passkey, so break-glass waits for it, as every sign-in does.

### 3.308 New keys on staff accounts (`tenancy/0045`, `StaffKeys`, `passkeysOf`; owner answer #343, R1-D-579)

- **S (somebody adds their own key to a staff account and keeps it):** the job reads the keys of every member of the platform tenant, and a new one is in the ledger and announced to the security officers and the other administrators, never only to the person. An elevation reads the asker's keys at that moment and shows their dates to the approver, so a key added a minute ago is seen; break-glass reads them too, but does not wait for the identity provider. A listing that a later read has overtaken is dropped. **T (hiding a key):** the application's role can delete no row and change no date. A key added and removed between two reads is found from the events (§3.319). **Residual:** the platform announces a key, it does not stop it.
- **I (what is kept):** the credential's id, its kind and its dates; never the key, its public half or the name the person gave it. The rows are the platform tenant's own under forced RLS. **E (reading another person's factors):** `passkeysOf` is for the job, checks the tenant and has no route.

### 3.309 Removing a value that keeps a setting on (`config/0011`; owner answer #338 (3), R1-D-575)

- **E (switching a guarded setting off by removing it):** where only switching off needs a checker, removing a stored `true` needs one too, unless what takes over is certainly on. The service and the database guard hold the same rule; a doubt (a plan, an entity, a branch or another unit that is off, or a store that cannot say) asks for the checker.

### 3.310 Closing an account nobody ever used, to link its login (`connectors/0020`, `holdsNoRecord`; owner answer #340 (2), R1-D-581)

- **T (a real account closed):** only positive evidence counts. A row says that the account was opened and never signed in to; PostgreSQL deletes it with the first device, whichever version of the application writes that, and an account without a row counts as used. Keycloak must show no sign-in method, session, link or personal data, and the product must answer that it holds no record. **Residual:** the product's function is trusted; one that overlooks a table closes an account that table names. The account is disabled, not deleted, so it can be found again.
- **E (a sign-in under way during the closing):** a claim comes first. It and the first device wait for each other on the row, so either the sign-in stands and the link is refused, or the sign-in fails. An abandoned claim lapses after three minutes. **I (finding out which logins have accounts):** nothing is asked or said before both codes were right.

### 3.284 The provider claim, the factor request, a product's token set, and seeded roles (`connectors`, `contracts`, `ui`, `seed` minors; PR-EQ-019, 025 (1), 029, R1-D-545)

- **S (a claimed provider):** `idp` comes from the signed token and is returned only after the tenant guard has matched
  a managed provider to the account's tenant. A provider configured by hand, or removed since, is never named.
  **Residual:** a sign-in through a hand-configured provider is still accepted, without `idp`; absence proves nothing.
- **E (asking for a factor as a way in):** `requireSecondFactor` assigns no role and removes no factor. It refuses a
  person of another tenant (`IPB-IDN-001`) and only adds an enrolment action. **Residual:** the first factor is set up
  by whoever holds the password, as at any first sign-in; the API's own floor refuses the role until then.
- **T (style injection through a token set):** the values are the product's code, not input. A shape value that could
  close the rule is refused, colours must be six-digit hex, and a set below a contrast floor is refused.
- **E (a role that stays):** a seed run no longer resets a persona's roles, so a role granted by hand in a seeded
  environment stays until it is removed. Seeds never run in `prod`, `dr` or `pre-prod`.
- **I (the credentials file committed from a worktree):** the file is excluded in git's common directory, before it is
  written. It was written first, and the exclusion failed.

### 3.283 Tenant sign-in providers: hidden, and only at public addresses (`connectors`, `contracts` minors; PR-EQ-025, PR-EQ-027, R1-D-544)

- **I (one tenant's provider shown to another's visitors):** the realm's own sign-in page named every tenant's provider.
  The Keycloak adapter now hides each one it saves; a contract case reads the page of a running realm. **Residual:** a
  provider saved by an earlier version stays listed until it is saved again (guide §7ka).
- **S, I (server-side request forgery through a tenant's address):** the identity service fetches the discovery or
  metadata document and later calls the endpoints in it. Both are checked with the EGRESS guard's address list, and one
  private answer refuses the save. **Residual:** the identity service resolves the name again, so a name that changes
  its answer afterwards, or a redirect it follows, is stopped only by the realm's own egress rules; a name this service cannot resolve is passed on.
- **S (a step-up that never ages):** `iat` is renewed without the person; `auth_time` is not, and is now on the verified
  claims. **Residual:** a product that still counts from `iat` accepts an older sign-in.

### 3.282 One worker per delivery, fifteen checkers, and the forms checks (`notify`, `tenancy`, `ui` minors; R1-D-542, R1-D-543)

- **T, R (one message sent twice by two workers):** a delivery is claimed in a committed, ledgered transaction before any
  vendor call, and an in-app message is unique per delivery. **Residual:** a worker that stops after the vendor took the
  message and before the outcome is stored leaves a claim that runs out, and the message is sent again with the same
  idempotency key, as before.
- **D (a claim kept by a stopped worker):** a claim lasts ten minutes and is given up at once on an error.
- **D (a person who turns off the last working channel):** a channel switched off by its kill flag no longer counts for a
  mandatory class.
- **E (approvals):** the wider check on `required_checkers` only lets a stricter request be stored; who may check, and how
  many must, is still decided by the engine.
- **T (a browser check taken for the real one):** the date and card-group checks help the person; the server's check still
  decides, and nothing typed is changed or dropped.

### 3.281 The client's address behind trusted proxies (`tenancy`, `testing` minors; PR-EQ-016, R1-D-539)

- **S, D (a rate limit avoided with a forged header):** neither `clientAddress` nor `clientLimitKey` lets an entry the
  client wrote decide the key. The contract cases send forged headers through a product's own wiring, and fail for the
  usual first-entry reading. The public site's form key no longer holds the first entry or the User-Agent.
- **D (a rate limit avoided within one IPv6 subscriber's range):** the key is the /64 (R1-D-541). An IPv4-mapped address
  counts as its IPv4 address, so it is not a second identity.
- **D (a shared key):** when no trusted proxy names the client, all such requests share one key and may be limited
  together. That is the safe side; the site logs a warning without an address, at most once in ten minutes.
- **S (a wrong proxy count):** from staging upwards the site does not start until `APP_TRUSTED_PROXIES` is set. With 0
  the header is ignored; the socket's address comes from Node itself and overwrites any header of that name a visitor
  sent, and is not read when that hook is absent.
- **Residual:** a count set too high trusts the client's text again; the guide says how to count. A subscriber with
  more than a /64 has one key for each /64.
- **I:** the address is personal data. `RateLimiter` stores only a keyed hash of it; the helpers log and store nothing.

### 3.279 A prefix on `Field` and choice groups in `ValidatedForm` (`ui` minor; PR-FBX-983, PR-FBX-1001, R1-D-536)

- **T (a cleared error taken as a passed check):** changing a choice removes the server's error from the page, not from
  the server: the next post is validated as before, and nothing the person typed or chose is changed.
- **S (a prefix read as part of the value):** `prefix` is shown and never posted, so a server that does not add it
  stores the number without it, never a wrong one.
- **I:** the new tokens and props carry no data. **Residual:** none known.

### 3.278 `semver` under `bullmq`: GHSA-rfgr-cjwv-66j6 fixed (PR-FBX-1004, R1-D-534)

- **D (crafted version range):** `semver` 7.8.5 parses some ranges in quadratic time (moderate). `connectors` installed
  it through `bullmq` 6.3.17, which only compares the Redis or Valkey server's reported version and parses no range, so
  no user input reached the slow path. Fixed by `bullmq` 6.7.14, which pins 7.8.6. **Residual:** none known; `pnpm audit`
  reports no finding.

### 3.277 A choice of checker roles and a second approval step per setting key (`config`, `contracts` minors; PR-FBX-987, R1-D-533)

- **E (a key that loosens the platform's maker-checker):** a key's `checkerLevels` is passed to the approval request
  as `levels`. The approvals kernel accepts levels only if they tighten the action's rule: level 1's roles must be
  among the action's checker roles, and it must need at least the checkers the risk class asks for. Every checker is
  a different person, never the maker, an earlier checker or an agent. Any rejection ends the request.
  `definitionErrors` refuses the field on a key without maker-checker, so a definition cannot use it to add a checker
  where none was required.
- **T (a level edited after the request):** the levels are stored with the request when it is raised. A later
  registry change does not alter a pending request.
- **Residual:** who holds a role is the tenancy's grant. A tenant that grants both roles of a two-level key to one
  person still needs two different people, because the kernel refuses the same checker twice.

### 3.275 The compact top bar and `ipb/no-native-date-input` (`ui`, `testing` minors; R1-D-530)

- **No new data flow, port or secret.** The bar moves existing parts; the search sheet is the same `TopSearch` form
  (POSTed, never in a URL, its protected-identifier guard unchanged). The sheet and the drawer are native popovers;
  the one script added only moves focus into the search field when the sheet opens.
- **S/T:** none new. The lint rule reads source text only, at lint time.

### 3.274 Event trace IDs from request IDs; sectioned page tabs (`config`, `ui` minors; PR-FBX-984 to 986, R1-D-528)

- **R (traceability):** before, a change whose context carried a request ID rather than a W3C trace ID failed, so a
  product worked around it by rewriting the context, and the ledger lost the ID it was sent. Now the ledger keeps the
  ID as sent, and the event carries a derived trace ID: the first 32 hex digits of SHA-256 over `trace:<id>`, the same
  for the same request. The digest is a correlation ID, not a control. It hides nothing that needs keeping secret,
  since the request ID is already in the ledger.
- **I (disclosure):** none new. The derived ID carries no more than the request ID. The `ui` changes render labels
  the product already passes.

### 3.273 PRODUCT, BRANCH and ROLE setting levels (`contracts`, `config` minors; PR-FBX-15 part (1), R1-D-525)

- **E (wider write reach):** three new levels a value can be stored at. Each is opt-in per key (no key declares one
  yet), tenant-scoped under the existing RLS policy, and written only by a role in the key's `change` list through
  the mutation kernel and ledger. BRANCH writes are limited to the caller's branches. **Residual:** PRODUCT and ROLE
  writes take any well-formed id of the caller's tenant (owner answer #324 accepted it, 22 Dec 2026; R1-D-526).
- **T (loosening):** a write is tighten-checked against TENANT and ENTITY, and every read re-applies the floor and
  tighten rules at each step, so a PRODUCT, BRANCH or ROLE row can never loosen a stricter level, and one role cannot
  loosen another's tighter value.
- **I:** `explain` reports which scope supplied the value and the scopes read; these are ids the caller passed or
  holds, from its own tenant.

### 3.272 The commercial code lists (`returns-packs`, `returns-kernel` minors; PR-FBX-101, R1-D-522)

- **T (source document):** the lists come from a guide downloaded from a CIC's member page; the generator refuses
  any file whose SHA-256 is not the cited one, and the generated packs are covered by the manifest digests and the
  release attestation as before. **Residual:** the 3.10 lists are derived, not read (`[VERIFY]`).
- **I (findings):** `checkCommercialCodes` reports line, segment and field only, never the value (R1-D-401 (5)).
- **No new data flow:** the packs are static data; the check is a pure function over lines the product already holds.

### 3.271 `parse5` in `cms`: GHSA-wp8c-jm64-5g84 fixed (PR-FBX-1003, R1-D-520)

- **D (crafted HTML):** `htmlToPortableText` parses imported or pasted HTML with `parse5`; 8.0.1 could spend
  excessive work on an incorrect low-surrogate pair (HIGH). Fixed by pinning 8.1.1. The input comes from
  signed-in editors and import files, never from the public API. **Residual:** `htmlToPortableText` sets no size
  limit of its own on the HTML before parsing; the caller's request body limit bounds it.

### 3.276 Keycloak base: CVE-2026-149235 in NSS (waived by the owner on the narrower condition; R1-D-531, R1-D-532)

**Ended on 30 Dec 2026 (R1-D-767):** Keycloak 26.8.4-2 carries the fixed `nspr` and `nss` packages. The waiver, the proof script and its CI step are gone. What follows is the record.

- **The finding:** CVE-2026-149235 (HIGH) in UBI 9 `nspr` 4.39.0-5.el9_6 and `nss`, `nss-softokn`,
  `nss-softokn-freebl`, `nss-sysinit`, `nss-util` 3.124.0-5.el9_6 of `infrabyx/keycloak-customer` (Keycloak
  26.8.2-5). Trivy reports it "affected", with no fixed package.
- **The owner's condition (#326, 22 Dec 2026):** waive to the earlier of 15 Jan 2027 or 7 days after an image with a
  fixed `nss` is out, once the running Keycloak's Java process is shown to load no `libnss3`, `libsoftokn3` or
  `libfreebl3` and to have no SunPKCS11/NSS provider configured.
- **The proof (the `containers` job of #724, 22 Dec 2026, on the CI-built image).** Keycloak was started with
  `start-dev`, the bootstrap admin signed in once, then the live JVM (pid 1) was read:

  ```
  $ docker exec <kc> grep -E 'libnss3|libsoftokn3|libfreebl3|libnspr4|libnssutil3|libsmime3|libssl3|libj2pkcs11|libsystemconf' /proc/1/maps   (paths, de-duplicated)
  /usr/lib/jvm/java-21-openjdk-21.0.13.1.2-1.2.el9.x86_64/lib/libsystemconf.so
  /usr/lib64/libnspr4.so
  /usr/lib64/libnss3.so
  /usr/lib64/libnssutil3.so
  $ docker exec <kc> grep -E '^(security\.provider|fips\.provider|security\.useSystemPropertiesFile)' $JAVA_HOME/conf/security/java.security
  security.provider.1=SUN … security.provider.11=JdkSASL
  security.provider.12=SunPKCS11
  fips.provider.1=SunPKCS11 ${java.home}/conf/security/nss.fips.cfg … fips.provider.7=XMLDSig
  security.useSystemPropertiesFile=true
  $ docker exec <kc> jcmd 1 VM.system_properties | grep -iE 'java\.security|fips|pkcs11|nss'
  java.security.egd=file\:/dev/urandom
  $ docker exec <kc> cat /proc/sys/crypto/fips_enabled
  absent
  ```

  A second run with `JAVA_OPTS_APPEND=-Dcom.redhat.fips=false` mapped the same four libraries.

- **What it shows:** `libnss3` **is mapped**. Red Hat's OpenJDK loads it through `libsystemconf.so`, which it uses to
  read the system's FIPS mode at start-up. `libsoftokn3` and `libfreebl3` are not mapped. `SunPKCS11` is in the
  provider list with no configuration file, so it is not configured over NSS; FIPS mode is off, so the
  `fips.provider` list (SunPKCS11 over `nss.fips.cfg`) is unused. The first part of the owner's condition fails, so
  **nothing is waived**. Owner question #328 asks how to go on.
- **Waived on the narrower condition, 22 Dec 2026 (owner answer #328 (a), R1-D-532).** The waiver ends on the earlier
  of 15 Jan 2027 or 7 days after an image with a fixed `nss` is out, and is not renewed without the owner. It holds
  only while `infra/docker/keycloak-nss-proof.sh` passes in `containers` before the scan. That script fails if
  `libsoftokn3`, `libfreebl3` or `libj2pkcs11` is mapped, if a PKCS#11 provider is configured, or if FIPS mode is on.
  No Java runtime setting is changed.
- **Before the waiver:** the required `containers` check failed on every PR that changed code. **Residual:** NSS code is in the Keycloak process's memory. Only the FIPS-mode query calls
  it, at start-up, on no input from a request.

### 3.270 Keycloak base: two FTS5 `sqlite-libs` findings (waived by the owner to 15 Jan 2027; R1-D-517)

**Ended on 30 Dec 2026 (R1-D-767):** both are fixed in Keycloak 26.8.4-2, and the waivers are gone.

- **T and D (a crafted SQLite database with an FTS5 index):** CVE-2026-154739 and CVE-2026-154740 are heap
  overflows in UBI 9 `sqlite-libs` of the Keycloak 26.8.2-3 base and of `infrabyx/keycloak-customer`, with no
  fixed build; the newest 26.8.2-5 carries both. Keycloak keeps its state in PostgreSQL, opens no SQLite
  database and builds no FTS5 index, so no input reaches either path (as §3.112). Waived to 2027-01-15 by the
  owner (#319), with the other Keycloak waivers; removed with the first Keycloak image carrying a fixed
  `sqlite-libs` once 7 days old (PL2-D-32), and never extended without the owner's yes. **Residual:** none beyond
  the waiver window while the image opens no SQLite file.

### 3.269 Per-user UI preferences (`config`, `ui`; PR-FBX-15 plan §6.3, R1-D-512)

A new table `config.ui_preference` (migration `config/0008`), read and written by `UiPreferences`; no port,
adapter or dependency.

- **I (what is stored):** a page's own choices (section ids in an order, flags), `INTERNAL`. Every string in a
  value is checked against the search refusals (Aadhaar, card and PAN patterns, `IPB-UX-003` with the class only),
  so no protected identifier is kept; values are at most 4 KiB, four levels deep and 50 keys per surface.
- **I/T (another person's choices):** forced RLS on `app.tenant_id` and `app.actor_id` for every read and write; no
  administrator path. The one exception is erasure: a delete (and the read it needs) of a person's rows once their
  `setting_erasure` row exists in the same tenant.
- **R:** each change is ledgered (`ux.preference.set`, digests of the old and new value); a no-op writes nothing.
- **E:** people only; agents, services and the platform scope are refused (`IPB-SEC-005`).
- **D:** bounded size and count per person and surface; the primary key serves every query.

### 3.268 Notifications for settings and approvals, and mark read (`notify`, `config`, `workflow`, `ui`; PR-FBX-15 plan §6.4, R1-D-511)

No new table, port, adapter or dependency. Three catalogue classes, a write to `notify.inapp_message.read_at`, a
version observer in `config` and two server-rendered `ui` components.

- **I (what a notification carries):** the settings classes carry the version id, key and effective date, the
  approval class the action, request id and outcome; never a setting's value or a payload. Recipients are people
  only (`usr_` references): a service or agent named as maker or owner member gets nothing.
- **T/E (marking another person's messages):** `markRead` and `markAllRead` update only rows whose `user_ref` is the
  caller, under RLS in the caller's tenant; ids are checked against the `inm_` form and capped at 100; a service
  principal is refused (`IPB-UX-011`). Each change is ledgered (`notify.inapp.read`, with the count); a call that
  changes nothing writes nothing.
- **R (an action item missed):** in-app cannot be turned off for maker-checker classes, on the server
  (`IPB-NTF-001`) as well as in the form, so a checker's queue and a maker's outcome always reach the list.
- **D (a flood):** one `approval.decided` per request and outcome, and one settings notice per version and class,
  through idempotency keys; settings notices are digest-first.
- **S (the centre's links):** each item's link is the product's own route, rendered as text in a link; the
  "Mark all read" form posts to the product, which checks its CSRF token (the form carries it when given).

### 3.267 Setting metadata, the regulatory floor and the attention reads (`config`, `contracts`; PR-FBX-15 parts (3) and (4), R1-D-509)

No new table, port, adapter or dependency. A new read, `SettingsService.attention`, over `config.setting_version`
(metadata only) and `config.setting_value` (whether a TENANT value exists), and new controls on the write path.

- **E (relaxing a regulator's limit):** a `REGULATORY_FLOOR` key's floor binds every tier, PLATFORM included, on
  write (`IPB-UX-015`) and on read, so a value written past it (by an older release or by hand) is never in force;
  moving the floor is a reviewed registry change. **E (FIXED):** a person's write is refused even with a role.
- **S/E (step-up):** a `stepUp` key's write by a person needs an MFA step-up within 300 seconds, as an export
  approval; the claims come from the verified session token, never from the request body. Services are exempt by
  type, as everywhere in config.
- **E (checker role):** `checkerRole` is sent as approval level 1; the approvals engine refuses a level whose
  roles are not among the action's checkers, so it can only narrow who checks.
- **I (attention):** under RLS in the caller's tenant (the query also filters on the tenant), refused to agents
  and external principals; another user's USER-tier versions are left out; no value or reason is selected, so no
  sealed or CONFIDENTIAL value leaves the table. **D:** at most 1,000 open versions per call, on the
  `(tenant_id, key)` index.

### 3.266 The EMAIL adapter `smtp` (`connectors`, `config`; PR-FBX-998, R1-D-507)

A new adapter and data flow: NOTIFY's rendered email (addresses, subject, body, attachments) to a mail provider's
SMTP submission service the owner picks later, over TLS; credentials from SECRETS. Off by default
(`int.email.smtp.enabled`) and unproven in `sandbox-status.json`, so the routing check refuses it above staging.

- **S (a server posing as the relay):** TLS 1.2 or later from the first byte (`implicit`) or after STARTTLS, the
  certificate verified against the configured host name; a failed handshake refuses the send before any credential
  or address is sent.
- **T (STARTTLS stripping and response injection):** with `starttls`, a server that does not offer STARTTLS is
  refused, nothing but EHLO is sent before it, and any byte received after the STARTTLS reply and before the
  handshake refuses the send, so no plaintext is read as a reply inside TLS; the contract suite covers both.
- **I (credentials):** read from SECRETS on every connection and never kept; AUTH only inside TLS; a refused login
  is reported without the server's text. Message content is not logged.
- **I/E (SSRF):** the host is resolved once and every address must be public (IPB-02-43); the socket connects to
  the checked address.
- **T (header injection):** addresses are checked by the port's schema; subjects and names that are not ASCII are
  encoded (RFC 2047), attachment names are restricted ASCII, and the body is base64, so no line of the message
  begins with a dot.
- **D:** a connect timeout (10 s) and a whole-send deadline (60 s); a reply above a size cap closes the connection;
  the server's SIZE limit is checked before the message is sent. No health probe unless `healthProbe` is set.
- **Residency:** `IN` by default; `GLOBAL` requires a DPA reference (IPB-DEV-05).

- **ZeptoMail settings (R1-D-513):** the relay is ZeptoMail India by default (`int.email.smtp.host`, `.port`,
  `.tls`); the SSRF and TLS checks above apply to whatever host is set. The credential is only ever a SECRETS
  path (`int.email.smtp.credential_path`, lower-case segments under the prefix and environment), so no setting
  can carry it. **S (a tenant mailing as another):** each tenant's From comes from its own TENANT settings
  (`int.email.sender.*`, set by the platform super-administrator once the domain is verified at the relay), read
  for the call's tenant; an address off its domain is refused before connecting.

### 3.265 DPoP proofs signed in the browser (`crypto`; PR-FBX-999, R1-D-506)

New data flow: a customer's browser holds a DPoP signing key and signs a proof for each request (RFC 9449). No new
port, adapter, host or primitive (WebCrypto ES256, the C-11 profile the verifier already checks).

- **S (stolen token):** an access token bound to the key's thumbprint (`cnf.jkt`) cannot be replayed without a
  proof from that key. The private key is generated non-extractable, so script on the page (including an XSS
  payload) can ask the browser to sign while it runs but cannot copy the key out; the CSP and the existing XSS
  controls remain the defence against that, and a short token life limits it. A stored key that is extractable or
  not P-256 is refused.
- **T/R (replay, retargeting):** each proof has a fresh 16-byte `jti`, `iat`, `htm`, `htu` and `ath`; the verifier
  claims each `jti` once and keeps its 60 s window.
- **I (disclosure):** IndexedDB holds `CryptoKey` objects of this origin only; nothing is sent but the public key
  and proofs. Sign-out deletes the key, so the next session's tokens bind to a new one.
- **D (denial):** without IndexedDB the key lives in memory for the page (`persistent: false`) instead of failing;
  a reload then needs a new sign-in.

### 3.264 Effective-dated settings (`config`, `contracts`; PR-FBX-15 part (2), R1-D-503)

New table `config.setting_version` (migration `config/0007`; tenant-scoped, RLS enabled and forced) and a new data
flow: a setting's value is held as a version before it is in force. No new port, adapter, host or dependency.

- **S/E (who writes):** a version is written only through `SettingsService`, with the key's changer roles and
  maker-checker class unchanged; the insert policy requires `created_by` to be the context's actor and the tenant to
  be the context's (a null tenant only in a platform context). Submitting is the maker's alone; the checker
  approves the value, the instant and the reason together, and `applyApproved` re-checks the payload against the
  stored version (key, scope, value digest, instant, request id), so an altered payload is refused (`IPB-UX-014`).
  Activation and the backfill run only as a service principal.
- **T (tampering):** a trigger keeps each row append-and-transition only: the value, scope, maker, reason and
  `backfilled` never change; the instant and the approval request are set once; only the lifecycle's moves are
  allowed and closed rows are immutable, even for the table owner. Every move is ledgered (`settings.setting.
propose|submit|schedule|activate|supersede|reject|withdraw|backfill`) with digests, never the value.
- **R (repudiation, retroactivity):** a change cannot take effect before its approval or its notice
  (`IPB-UX-013`); the value in force at any instant is readable, with the version and approval that carried it.
- **I (disclosure):** `value` and `reason` are CONFIDENTIAL (column comments); tenants read only their own rows and
  the platform tiers; the ledger keeps digests only. A person's USER versions are erased with their USER values
  (the config/0004 rule), and the erasure entry counts them.
- **D (denial):** activation and the backfill are batched (1–1,000) and idempotent; reads overlay a due version, so
  a stalled sweep delays no read. Two versions for one instant are refused by a unique index.

### 3.263 Every export in a Next.js page; `ClickToLoad`'s template markup (`ui`; PR-FBX-995 (a), R1-D-498)

No new port, adapter, host, table, dependency or data flow. `ClickToLoad` now writes the provider's iframe into its
`<template>` as markup (`dangerouslySetInnerHTML`) instead of as React children, so the page hydrates.

- **T/E (markup injection):** the markup is built from the embed URL, which is only ever an allowed
  privacy-enhanced host with a video id checked against `^[A-Za-z0-9_-]{4,40}$` (unchanged), and from the title,
  the one free-text value; every attribute value is escaped (`& " ' < >`), and a unit test renders a title with
  quotes and tags and finds them escaped. The template is still inert until a click and consent (IPB-04-54).
- **I:** unchanged: no provider request before consent; the poster stays first-party.
- **D:** before 1.14.1 a page with `ClickToLoad` failed hydration and React rendered the page again in the browser;
  the fixture test now fails on any hydration error in every exported component.

### 3.262 The search fields' check in the browser (`ui`; PR-FBX-997, R1-D-497)

Changed data flow: a search query that matches a protected identifier pattern (Aadhaar, VID, PAN, card number) no
longer leaves the browser when script runs. No new port, adapter, host, table or dependency; the browser runs the
server's own `checkQuery` (`@infrabyx/contracts/search-refusal`).

- **I (disclosure of identifiers):** before 1.14.1 a refused identifier reached the product's server, its access and
  error logs, proxies and any request tracing before `globalSearch` refused it. Now it is cleared from the field and
  no request carries it (browser test: every request the page makes is recorded with its body). **Residual:** without
  script, or before hydration, the form posts as before and the server refuses first, as it always has; the server
  check stays the control of record, the browser check removes the common path.
- **T (bypass):** a person can disable the check in their own browser; that only sends their own query to the
  server, which refuses it. The check never widens what is searched.
- **R/D:** none new. The alert text is the catalogue's; it never echoes the query.

### 3.261 Charts and domain icons (`ui`; PR-FBX-988, R1-D-494)

No new port, adapter, host, table, dependency or data flow: server components that draw SVG, a stylesheet and
static icon data.

- **I (what a chart shows):** a chart renders only the figures the product passes; its table, tooltips and the marks'
  names carry the same figures, so nothing is hidden in the markup that the page does not already show. Labels are
  React text, never HTML.
- **E (segment links):** a segment's link is only a URL the product chooses; the page it opens checks the person's
  access and filters by tenant as every list does. A chart never decides what a person may see.
- **T (icons):** the icon data is static and generated from the owner's set with each source file's SHA-256 kept;
  no SVG is parsed or injected at run time.
- **D (client code):** none added; the new strings grow the base catalogue within the size allowance.

### 3.260 The inbox's maker and amount, DataTable cards and the drawer (`workflow`, `ui`, `export`; PR-FBX-994, R1-D-495)

New data flow: a Work Inbox item now holds who it is from (`maker_id`, a principal id) and an optional amount
(`amount_minor`, CONFIDENTIAL; `amount_currency`), and a read asks the product's `makerNames` lookup for display
names. No new port, adapter, host or dependency.

- **I (names):** no name is stored in the inbox; the lookup is the product's and runs as the caller (same `ctx`),
  so it returns only names the caller's directory would show. A lookup that fails fails the read, never returns
  another tenant's names: the ids it is given are those of rows RLS already let the caller see.
- **I (amount):** the amount is CONFIDENTIAL. It is read only through `list`, under the same visibility rule as the
  item (assignee, role, RLS by tenant), and the audit row records it as an after-digest, as every inbox change. It
  leaves the tenant only in its own full-tenant archive (`REF-EXPORT-1.10`), with the data class in the dictionary.
- **T (values):** `raise` refuses a negative, fractional or unsafe amount and a currency that is not three capital
  letters before any query; the table checks the same and refuses half a pair.
- **D (lookups):** one lookup per page of at most 500 items, after the read's transaction, so a slow directory never
  holds a database connection in a transaction.
- **S/E (drawer and cards):** presentation only. The drawer's focus-out close runs only on the client and changes no
  access; a card's link is the row's `rowHref`, which the product chooses and its page authorises.

### 3.258 The session's own display name (`contracts`, `connectors`, `ui`; PR-FBX-989, R1-D-492)

A new read on the IDENTITY port (`displayNameOf`); no new adapter, host, table or dependency.

- **I (disclosure across tenants):** the read takes `sub` and `tid` from the request's verified claims and refuses
  when the IdP user's tenant is not `tid`, so a product cannot read a name across tenants by passing a forged
  pair from its own claims; it returns the display name and nothing else (no email, roles or MFA state).
- **I (minimisation):** the name is read when the shell needs it, not put in the access token, so the services that
  receive the token do not receive the name; the platform stores no copy.
- **E (misuse inside a tenant):** a product could call it with another user's `sub` of the same tenant; the
  contract and the guide say to pass the session's own claims only, and the name is shown to colleagues anyway.
- **D:** one or two IdP admin reads per call; the guide tells products to cache it with the session.

### 3.257 What a server wrapper hands to a client component (`ui`; PR-FBX-991, R1-D-491)

No new port, adapter, host, table or dependency at run time (`next` is a dev dependency for a test).

- **D (availability):** a function passed from a server component to a client component makes Next.js answer 500
  for the whole page; `ui` 1.8.0 to 1.11.0 did so on every page with the top bar's Create or account menu. The
  wrappers now pass data only; a Next.js build test and a test on client modules' exports catch the class before
  release.
- **I (what reaches the browser):** the menus now receive the catalogue's templates for four keys (counts and the
  switcher's labels) in the page's server-component payload. They are interface text, the same the page already
  shows; no tenant or personal data is added.

### 3.256 The rest of the components sheet (`ui`; PR-FBX-988, R1-D-489)

No new port, adapter, host, table, dependency or data flow: server components and two small client pieces.

- **T/E (a confirmation or Approve shown is not authorization):** `ConfirmDialog`, `ChangeReview` and the Vidhi
  proposal only post forms the product defines, with its CSRF token; the product's server checks the act, the
  maker-is-not-checker rule (IPB-07-15) and the locked actions (IPB-03) on every post. `viewerIsMaker` only explains.
- **I (toasts and timelines):** text is rendered as React text, never as HTML; a toast carries no data the page does
  not already show, and errors stay on the page as well as in the toast.
- **S (AI label):** the AI label, data class and autonomy are rendered in text in every theme and style (the
  stylesheet keeps them visible), so the panel cannot pass AI output as a person's.
- **T (uploads):** `FileDrop` is a native file input; `accept` only filters the chooser. The product checks the type
  and size on the server and scans every file before use; the component only shows the scan state it is given.
- **D (client code):** the dialog's and toasts' client pieces and R3's strings add about 1.8 kB gzipped to the root client graph and use no
  storage, network or inline styles.

### 3.255 The full DataTable, bulk actions and small screens (`ui`; PR-FBX-988, R1-D-488)

No new port, adapter, host, table or data flow. New dependency: TanStack Table 9.3.1 and TanStack Virtual 3.14.34
with `@tanstack/table-core`, `@tanstack/store`, `@tanstack/react-store`, `@tanstack/virtual-core` and
`use-sync-external-store` (MIT, npm provenance), in the `@infrabyx/ui/virtual-table` subpath only.

- **T (supply chain):** exact pins past the 7-day rule, lockfile integrity, published with provenance; the size check
  lists the packages each subpath may reach.
- **T/E (bulk actions on records the person may not act on):** the bulk form posts ids chosen in the browser; the
  product checks each id against the person's rights and the tenant on the server, as for a single action (the guide
  says so). A `GET` bulk form would put ids in the URL; the bar posts by default.
- **T (a state-changing action from a row):** the row link only navigates; actions are the product's own buttons in
  `rowActions` or the bulk form (with its CSRF token).
- **S (a close link pointing elsewhere):** `closeHref` is built by the product from its own route; the fragment added
  for focus return is only ever used to focus an element inside the table on the same page.
- **I (personal data in URLs):** sort and density links carry the product's own parameters; row ids in fragments are
  record ids the list already shows. Products keep personal data out of both.
- **I/T (CSP):** the virtual table sets sizes through the CSSOM; no inline style attributes (tested under
  `style-src-attr 'none'`).
- **Accessibility as a control (IPB-08):** axe clean in four themes, two products and both styles on the list, the
  drawer, the virtual table, the sheet and the sidebar drawer.

### 3.254 Form controls and the first library widget (`ui`; PR-FBX-988, R1-D-487)

No new port, adapter, host, table or data flow. New dependency: React Aria Components 1.23.0 with
`@internationalized/date` 3.12.4 and their own packages (Apache-2.0; `clsx`, `aria-hidden`, `use-sync-external-store`
MIT), in the `@infrabyx/ui/date-picker` subpath only.

- **T (supply chain):** exact pins, past the 7-day rule, in the lockfile with integrity hashes; the size check lists
  the packages each subpath may reach, so a new transitive package fails it. React Aria is published without npm
  provenance, so `trustPolicy: no-downgrade` cannot hold it to earlier evidence; Renovate's updates are reviewed as
  for any dependency.
- **T (client checks taken as authoritative):** `ValidatedForm`, `AmountField` and `BusinessDatePicker` check in the
  browser for the person's sake only; a product validates every posted value on the server (`parseAmountInr` for
  amounts, its business-day calendar for dates), as the guide says. `parseAmountInr` refuses signs, exponents,
  letters, a third decimal and values beyond the safe-integer range, with string arithmetic (no floating point).
- **T (double submission):** a `loading` or `disabledReason` button is `type="button"` with no name or value, so it
  posts nothing; idempotency on the server (IPB-01) is unchanged.
- **I/T (CSP):** React Aria's server markup carries inline `style` attributes; under a CSP without
  `'unsafe-inline'` for style attributes they are dropped and the stylesheet carries the same rules (a browser test
  checks the field under `style-src-attr 'none'`). No script or style source is added.
- **I (messages):** validation messages are the product's own strings in `data-msg-*` attributes and React-escaped;
  no value typed by the person is written into markup or a message.
- **Accessibility as a control (IPB-08):** axe clean in four themes, two products and both styles with errors, the
  calendar and the popover open; Esc and focus return tested.

### 3.253 Whole-block components and the shared lint rules (`ui`, `testing`; PR-FBX-988, R1-D-483)

No new port, adapter, host, table, dependency or data flow: server-rendered components, CSS and three lint rules.

- **S/T (a click landing on the wrong target):** each block has exactly one primary target and the secondary controls
  are separate elements above it; `ipb/no-nested-interactive` fails on a control nested inside another, so a click on
  "Approve" cannot also open the record (or the reverse). Browser tests click a block's corner, a fact, a date and a
  secondary action and check where each went.
- **T (a state-changing action from a link):** a block that acts is a `<button>` posting `name=value` with the
  product's form (and its CSRF token); a link only navigates.
- **I (filter values in URLs and logs):** filter chips put the product's own filter parameters in the URL, as the
  product's list already does; `ui` adds no parameter. Products keep personal data out of filter values.
- **S (a drawer's close link pointing elsewhere):** `closeHref` is built by the product from its own route.
- **Accessibility as a control (IPB-08):** the ring around the whole block is 2 px at 3:1 in four themes; axe clean in
  four themes, both styles, drawer open and closed.

### 3.252 The opt-in shell style (`ui`; PR-FBX-988, R1-D-480)

No new port, adapter, host, table or data flow: a stylesheet scoped to `data-ibx-style="workbench"`, three derived
colour tokens and server-rendered shell components. The one new client view (`LinkMenu`) is the menu button the
module switcher already used.

- **I (a search query in a URL or a log):** `TopSearch` POSTs, as the command palette does (§3.61), and never writes a
  query back into the page; the product's route applies `checkQuery` refusals before any search provider runs.
- **T (a cross-site POST from the top search):** the form carries the product's CSRF token when one is passed, as the
  palette does; the product's route checks it.
- **S (a menu entry pointing elsewhere):** Create and account menu entries are links the product builds; `ui` renders
  them as given and adds no script, so their targets are the product's to restrict to its own routes.
- **I (a count or badge disclosing work):** counts are numbers the product supplies for the signed-in person; `ui`
  stores nothing and reads no data.
- **Accessibility as a control (IPB-08):** focus ring 2px at 3:1 on every state background in the four themes, axe
  clean with menus open and closed; the derived tokens fall back to the surface rather than break a contrast pair.
- **Supply chain:** `playwright-core` 1.64.1 and `@infrabyx/a11y` (workspace) become dev dependencies of `ui` for the
  browser test; neither is in the published package.

### 3.251 `ui` keeps the error catalogue and `zod` out of the browser (`ui`; PR-FBX-96, R1-D-476)

No new port, adapter, host or data flow: a module split inside `ui`, a `sideEffects` declaration and a size test.

- **I (code shipped to every visitor):** the browser no longer receives the platform's error catalogue (codes, titles
  and statuses, public by design) or `zod`; less code in the browser, not a new exposure.
- **T (the ceiling no longer checked):** `IPB-UX-002` is still checked wherever `ModuleSwitcher` renders, on the server
  as before; the client menu it renders is not exported, so a product cannot render it unchecked through `ui`'s exports.
- **Supply chain:** `esbuild` 0.28.2, already in the lockfile, becomes a dev dependency of `ui` for the size test; it is
  not in the published package.

### 3.250 What LAS needs of the collateral ports (`contracts`, `fakes`, `testing`, `connectors`, `config`; PR-FBX-978, R1-D-474)

No new port, adapter or host: optional fields on the pledge and lien records and statement lines, helpers in
`contracts`, a flag on `MarginCallRaised` and two TENANT settings. The adapters stay stub-shaped and off (§3.229).

- **I (personal data in a returned agreement number):** the agreement number a statement line returns is kept only
  when it holds no PAN, Aadhaar number, e-mail address or phone number; otherwise it is dropped, as names are. The
  request side already refuses such a value before sending (§3.246).
- **T (a stale price read as today's):** `exactPriceSnapshot` refuses a file of any other date `not_found`, so a
  valuation never uses a price carried forward. The port's `snapshot` is unchanged.
- **T (a release read back wrong):** `lastAction` is checked against the port's schema (known kinds, a request id of
  the usual shape, no other fields); an answer outside it is the provider's error. Where the provider omits it, the
  adapter fills it from the request it sent, never from a guess.
- **T (a margin call's deadline):** `due_immediately` allows only a deadline equal to the call; any other deadline at
  or before the call is still refused, so the flag cannot backdate a deadline.
- **E (settings):** the two settings are TENANT keys changed by `ORG_ADMIN` and read by the product only; a wrong value
  names an account the provider refuses or answers for, and the statement shows only that account's pledges.
- **S, R, D:** unchanged from §3.229 and §3.246.

### 3.249 The WD/LD monthly files (`returns-packs`, `returns-kernel`; PR-FBX-14c-WDLD, R1-D-469)

No new port, adapter, table or network call: a pack of data and a pure writer (no I/O, clock or logging); the product
uploads the bytes as it uploads its CIC files today.

- **T (a pack altered in the package or in transit):** the pack's RFC 8785 SHA-256 is in the manifest and checked on
  every load, as for the UCRF packs; the annex PDFs it was read from are cited by their SHA-256.
- **I (borrower and director data in a report or log):** findings name the record, line and field, never the value;
  the file itself is REGULATED and stays with the product's existing handling of CIC files.
- **T (a cell read as a formula when the file is opened in a spreadsheet):** a value starting `=`, `+`, `-` or `@` is a
  `formula_lead` warning; the value is not changed, since the CIC receives the data as given. Control characters are
  replaced by a space with a warning; cells holding a comma or quote are quoted (RFC 4180).
- **Residual:** the layout is the platform's reading (`unproven`): a file a CIC refuses is uploaded again once its pack
  is corrected; nothing is sent automatically.
- **Owner's additions (R1-D-472, pack 1.1.0):** Annex I's ₹1 crore is checked on a threshold amount the product
  supplies, unrounded, so a borrower is not reported, or left out, by field 9's rounding; an asset class outside its
  file's codes is an error and the row is kept, never dropped silently. No new data leaves the product: the threshold
  amount is not written to the file. Annex II's applicability by layer and its SFTP delivery stay with the product.

### 3.248 Named product roles and their floor (`contracts`, `tenancy`, `ui`, `connectors`, `seed`; PR-FBX-945, R1-D-463, R1-D-468)

No new port, adapter, table or network call: a product declares its roles in code (`defineProductRoles`), the IdP
assigns them as it assigns `ORG_*` roles, and they arrive in the verified token. The new control is the floor rule.

- **E (a product role widening a platform control):** every declared role names an `ORG_MEMBER`, `ORG_MAKER` or
  `ORG_CHECKER` floor (never `ORG_OWNER` or `ORG_ADMIN`), and a kernel given the catalogue refuses a context holding the
  role without the floor (`IPB-UX-011`) on every `mutate` and `read`, before a connection is taken. Platform controls
  keep naming `ORG_*` roles and functions; a product role counts only where the product lists it on an action. Maker ≠
  checker and "agents never check" are enforced by the approvals engine whatever roles are held (tests with a product
  checker role). The prefixes `PLT`, `ORG`, `OPS`, `AGT` and `SVC` are refused for a catalogue.
- **S (a role claimed without MFA):** an `ORG_CHECKER` floor requires `mfa: true`; every `mfa` role joins the realm's MFA
  floor and the adapter's (`realmMfaFloor`), so the marker composite and the API guard (`IPB-SEC-001`) both apply.
  Zitadel forces MFA for every user already.
- **I (a workspace shown to the wrong person):** `navForRoles` hides a catalogue workspace unless a role opening it is
  held with its floor; navigation is not authorisation, so the product's AUTHZ policy still decides each screen and
  action. Residual: a role the catalogue does not declare is not checked by the kernel (the product's policy owns it).
- **Repudiation:** assignment is an IdP change, audited by the IdP's own admin events as for `ORG_*` roles; the
  platform stores no assignment.

### 3.247 The AA's identity, the signed consent artefact and signature results (`contracts`, `fakes`, `connectors`, `testing`; PR-FBX-92, R1-D-462, owner question #291)

New data on an existing flow: an `AaConsent` may carry the AA's id (`aaId`), the signed consent artefact as received
(`artefactJws`, a compact JWS of at most 64 KiB) and a `SignatureCheck` (`artefactSignature`); an `FiPayload` may carry
`fipSignature`. No new port, adapter, network call or key. The platform verifies no signature: ReBIT's RS256 [VERIFY] is
not on the approved allow-list (ES256, PS256; PL2-C-02, PL2-D-48), so every platform result is `NOT_VERIFIED` by `NONE`
(`ALGORITHM_NOT_APPROVED`) until the owner decides #291 (b).

- **S (an artefact taken for proof):** an unverified artefact is evidence of what the AA sent, never proof that the AA
  signed it; anyone on the path (the TSP, a compromised AA endpoint) could supply one. The result says so in data:
  `NOT_VERIFIED` must carry a reason, `VERIFIED` and `FAILED` must name who checked and when, and the contract cases
  refuse any platform result of `VERIFIED` by `PLATFORM`. A `PROVIDER` result is the provider's word only. Guide §7ii
  tells products to show "not verified by the platform". `aaId` is the handle's suffix, asserted by the customer's
  request, not by a registry lookup.
- **T (a changed artefact or result):** the artefact is kept exactly as received and the same on every read-back; it is
  never decoded, parsed or normalised, so what a product stores is what arrived. Nothing detects a change before the
  owner approves verification; a product that keeps its own fingerprint (RFC 8785 SHA-256 of the read-back) can show
  that its copy has not changed since receipt, not that the AA signed it.
- **T/D (a malformed or oversized artefact):** only a compact JWS of three non-empty base64url segments, at most 64
  KiB, is carried (`isCompactJwsShape`, a linear check); anything else is left out (the fake answers `NO_SIGNATURE`).
  The `keyId` is at most 128 characters without control characters; the `alg` is a short token and is never acted on.
- **I (what the artefact discloses):** the consent artefact holds the consent's terms and the customer's AA handle, as
  the consent already does; it is REGULATED with the rest of the AA flow and stays `IN`. It is not personal data beyond
  that and is not logged or put in an event by the adapters. The contract cases leave it out of the Aadhaar text scan
  (opaque base64url, where a digit run is noise) and check its shape instead; a product must not decode it into logs.
- **E:** none; the fields grant nothing.
- **Residual:** until #291 (b) is decided, a forged artefact relayed by a TSP is indistinguishable here from a real one.
  Verification would need RS256 as a new C-item, the AA Central Registry's keys and their rotation, and its own threat
  model.

### 3.246 The pledgee's daily statement of every pledge and lien (`contracts`, `connectors`, `fakes`, `testing`; PR-FBX-928, R1-D-460)

New data flow, off like the rest of the ports (§3.229): once a day a product asks the depository for every pledge in
force in its pledgee account, and the registrar or MF Central for every lien in force under its lienee reference,
instead of one holdings statement per loan. The answer is CONFIDENTIAL: pledge and lien references, the pledgors'
demat account ids or folios, ISINs or scheme codes and units.

- **I (more than the pledgee's own book):** the query names one pledgee account or lienee reference; the contract cases
  prove another pledgee's pledges never appear. The mapping keeps only ids and units; a pledgor's or investor's name in
  the answer is dropped, and no PAN, Aadhaar number or address has a field. **Residual:** the pledgors' account ids and
  folios are themselves CONFIDENTIAL identifiers, now listed together for the whole book; the product holds them as it
  already does per loan.
- **I (personal data in the query):** the query is checked as every body is (the class at most CONFIDENTIAL, a PAN or
  Aadhaar number refused `IPB-PORT-003`) before anything is sent.
- **T (a wrong or partial statement):** each entry is checked against the port's schema (states in force only, an ISIN
  with its check digit, units as decimals, each pledge and ISIN once, a pledgee never its own pledgor); an answer
  outside it is the provider's error. More than 10,000 entries is refused `unsupported`, never cut short, so a
  reconciliation never reads a part as the whole. The provider's statement reference is carried so a run can be traced
  to the statement it read.
- **T (a statement of a day not yet ended):** a date after today in India is refused before anything is sent.
- **R:** a read; nothing is written at the provider or here.
- **D:** one call a day per account; an answer over the egress client's 4 MiB cap fails closed, never read in part.
- **S, E:** unchanged from §3.229 (one configured host, token from SECRETS, flags changed only by `PLT_SUPER_ADMIN`).

### 3.245 A legal entity's ecosystem id (`tenancy`; PR-FBX-920, R1-D-459)

New data flow: a tenant manager enters the `reid` (or `lnd_` id) the Operations Hub assigned to a legal entity; products
read it to fill a CloudEvent's `reid`. New table `tenancy.entity_ecosystem_id` (`tenancy/0039`, INTERNAL).

- **T/S (a wrong id misroutes regulated messages, or impersonates another RE):** set only by an R3 maker-checker request
  (ORG_OWNER or ORG_ADMIN; the maker never approves; no agent, no platform context), ledgered at request and at
  execution; the form (`re_` or `lnd_` + ULID) and its lender type are checked in code and by the database. Consumers
  still check `reid` against their own tenant map (Spec §3.2): the id here is a producer's claim, not an authorisation.
- **R (which id did an earlier event carry?):** a correction supersedes the current row; a trigger refuses a delete and
  any change but superseding once, and `app_rw` has no delete grant.
- **I (another tenant reads it):** RLS enabled, forced, by tenant; another tenant sees nothing. The id is INTERNAL, not
  personal data.

### 3.244 `NOCIssued` and `ReconciliationBreakRaised` schemas (`contracts`; PR-FBX-916, PR-FBX-921, R1-D-456)

New data flows between products on the Ecosystem feed: `NOCIssued` (§6.3, lender to the distributor) and
`ReconciliationBreakRaised` (§6.16, any detector to the data's owner, the counterpart and LawDocsComply). Schemas only;
the producers' outboxes carry them.

- **I (personal data on the feed):** both schemas take references, codes, dates, counts, paise and a SHA-256; every
  string in the data, unknown fields included, is read for an Aadhaar number, a PAN, an e-mail address or a phone number
  and refused. The NOC itself never travels: its reference and its SHA-256 do.
- **T (a NOC replaced after issue):** the receiver keeps `document_sha256` and compares it with the copy it fetches; a
  reissue is sent under the same key (`loan_id`) and so is visible as a changed hash.
- **R (a break raised twice or lost):** the key (`recon_run_id`, `break_id`) makes a repeat a no-op at the consumer; the
  detector's run is the record of what it compared.
- **Residual:** neither event is a regulated message (§3.6), so neither is signed; their integrity is the feed's own
  (outbox, `seq`, hashes). A forged break could send an owner looking for a difference that is not there, which costs
  time, not data.

### 3.243 A DPoP test device and an in-memory customer IdP (`crypto`, `testing`, `connectors`; PR-FBX-906, R1-D-454)

New test and dev tooling, no production data flow. `@infrabyx/crypto/dpop-test` (`dpopTestDevice`, re-exported by
`@infrabyx/testing`) signs DPoP proofs with a throwaway P-256 key; `FakeCustomerIdentity` (`@infrabyx/connectors/identity`)
is a customer IdP held in memory under the unchanged `CustomerIdentityBase`.

- **S (forged sessions in a real stack):** the fake refuses to construct when `appEnv` is `prod`, `dr` or `pre-prod`
  (`PROD_GUARD_ENVS`); its tokens are 256-bit random strings known only to its own in-memory table, never an unsigned
  or self-signed JWT, so nothing it issues verifies at any other verifier, and they die with the process.
- **E (staff roles for customers):** the base's rule stands: customer accounts get product roles only, refused at
  construction otherwise; a customer token is never MFA.
- **I (codes):** codes are random six digits from `@infrabyx/crypto`; the fake keeps the last code per login for the
  test to read (`lastCode`), in memory, outside production only.
- **T (signing outside `crypto`):** the device's signing stays in `packages/crypto` (IPB-12-05); a product's tests import
  it instead of `node:crypto`. It only signs proofs with a key made in the process; it never verifies or holds a
  platform key.
- **Residual:** a stack mislabelled as `dev` in production would run the fake; the same holds for seeds, and
  `APP_ENV` is checked by the deployment's own guards (PL1-D-06).

### 3.242 Delivering an archived document by deep link (`workflow`; PR-FBX-69, owner answer #280 (i), R1-D-453)

New data flow: `DocumentIssuer.deliver` sends a NOTIFY message about an archived (REGULATED) document, and
`openDelivery` presigns the archived copy when a person clicks. New tables `workflow.document_delivery` and
`workflow.document_delivery_presign` (`workflow/0011`, INTERNAL; the document's SHA-256 CONFIDENTIAL).

- **I (a file link in a mailbox or a vendor's logs):** the message carries only the product's signed-in route with the
  delivery id (`:deliveryId`), checked against NOTIFY's deep-link shape; no URL of the store is made at send. NOTIFY's
  `vars` stay INTERNAL (its own rule, IPB-02-15 unchanged).
- **S/E (someone else opens it):** at the click the person must be one of the delivery's named principals (`usr_…` or a
  `party_ref`; an address is refused), or the product's `deliveryAccess` must answer `true`; anyone else, and another
  tenant (RLS), is answered as not found (IPB-02-14). An agent never opens a delivery. A forwarded message is useless
  without the recipient's sign-in.
- **I (a presigned URL that outlives its use):** presigned at the click for the template's `deliveryTtlSeconds`, at most
  300 seconds (IPB-02-15), refused above at registration; a GET of a REGULATED object signs `attachment` and the no-cache
  overrides (IPB-02-44, PR-UDF-060). The URL is returned once and stored nowhere: the presign row keeps its expiry and
  who asked, the ledger the same.
- **T (a changed file is served):** the archived copy is proved immutable (`assertImmutable`, attributes only) and its
  recorded SHA-256 must equal the delivery's before each presign.
- **R:** each delivery, its send and each presign are ledgered in the transaction that writes the row; a delivery moves
  once from `pending` to `sent` and neither table allows update of anything else, delete or truncate (triggers; no
  delete grant).
- **D/duplicates:** the row is written before NOTIFY is called and NOTIFY's idempotency key is the delivery id, so a
  retry with the caller's key completes the same delivery and never sends twice; the same key with another message is
  refused (`delivery_key_reused`).
- **Residual:** the deep link never expires; a recipient's later click is checked afresh, so an old message gives a
  stranger nothing, but a recipient keeps access to the archived copy for as long as the product's route and
  `deliveryAccess` allow. A product that admits too widely in `deliveryAccess` widens who can open the document.

### 3.241 The template source on an issued document (`workflow`; PR-UDF-095, R1-D-449)

New data on an existing record: each `workflow.document_issue` may name the filed template's code and version and the
approval of its text (`workflow/0010`, INTERNAL). The approval is read through the product's reader at each issue.

- **E (issuing from an unapproved text):** a policy that names a source is refused at issue unless the reader answers
  `approved` for that exact code and version (`template_unapproved`); a policy naming a source without a reader is
  refused at registration.
- **T (rewriting where a document came from):** the three columns are all or none, format-checked, and a trigger refuses
  any change after insert; the ledger entry is written in the same transaction.
- **I:** codes and an approval id only; no template text or personal data.
- **Residual:** the reader is the product's; a reader that answers wrongly would let an unapproved text through, as
  before this change.

### 3.240 Checklist drafts from a filed `.docx` (`export`, `workflow`; PR-FBX-68, PR-UDF-096, R1-D-449)

New data flow: a `.docx` the user uploads is parsed in-process by `readDocxTables` and turned into a checklist draft
that is returned to the product, not stored.

- **D (a ZIP or XML bomb):** file 20 MiB, 1,000 entries, 64 MiB per part, 128 MiB in all, compression ratio 200, and
  limits on tables, rows, columns and cell text; each refused as IPB-SEC-013 before the next part is read.
- **E (active content):** a macro project, ActiveX part, DOCTYPE or entity declaration is refused (IPB-SEC-012); no
  external reference is followed and nothing is executed.
- **T (a draft that differs from the file):** the draft carries the file's SHA-256 into the definition's `source`, so a
  reviewer can match it to the filed copy; the draft still goes through `ChecklistService` and its approvals.
- **Residual:** the cell text is the user's own and is shown back to them; the product renders it as text.

### 3.239 Register evidence on `EvidenceSubmitted` and the RE customer document codes (`contracts`; PR-FBX-70, PR-UDF-093, R1-D-448)

New data on an existing flow: `EvidenceSubmitted` (any product to LawDocsComply, Ecosystem §3.4) may carry a `register`
block naming a register, sheet, period, row count, definition version and the export's SHA-256. No rows ride along.
`RE_CUSTOMER_DOCUMENT_TYPES` adds spellings only; no data moves.

- **I (register contents leaking to the consumer):** the block is strict, with only counts, codes, dates and a hash, so a
  producer cannot attach rows or free text through it; the file stays an artefact the consumer fetches under its own
  access.
- **T (a hash the consumer cannot check):** `export_sha256` must equal one of the event's artefact hashes.
- **S (an older consumer misreading the event):** the block is optional and the payload stays open, so a consumer on
  the earlier schema ignores it.
- **Residual:** the row count and period tell the consumer how large a register is; that is the purpose of the block.

### 3.238 Source-fed registers (`registers`, `contracts`; PR-FBX-66, R1-D-445)

New data flow: a product's own records read by a `RegisterSource` inside the caller's transaction and merged, in
memory, with the manual rows the store keeps. New data: `row_version.source_id`, the record's id (CONFIDENTIAL).

- **I (another tenant's records):** the source reads in the caller's transaction, so the product's RLS applies; the
  store keeps no record, only its id on the manual row.
- **T (two manual rows for one record, or a moved id):** one current or pending row per record, checked on write and
  held by a partial unique index; `source_id` is immutable under the version guard.
- **T (a source overriding manual data):** a source row with a manual or unknown column is refused, as is a manual write
  of a source column.
- **D (an unbounded source):** at most `maxRows` rows per sheet, refused beyond.
- **I (sealed values):** a merge never opens a sealed manual value; `reveal` stays the only way, ledgered.
- **Residual:** the record's id is kept in clear; the id column cannot be REGULATED.

### 3.237 Keyed pseudonyms in EXTERNAL register exports (`export`, `contracts`, `crypto`; PR-FBX-72, C-33, R1-D-441, R1-D-444)

New data flow: a register export that leaves the tenant (`registerExportExternal`), with each value of an `identifies`
column replaced by a pseudonym made through `KmsPort.mac`. Nothing is stored.

- **I (a person or party named in a file that leaves the tenant):** each identifying value is HMAC-SHA-256 under the
  tenant's KMS-held MAC key, cut to 128 bits; the key never leaves the KMS, and the function takes a key id, never key
  bytes. A REGULATED column without `identifies`, and a derived column whose expression reads an identifying column,
  is refused (IPB-EXP-004, `export_unmasked`) before any MAC.
- **I (linking recipients):** a fixed label and the export's scope are in the MAC input, so the same value has a
  different pseudonym in another scope and never equals a feed pseudonym (PR-FBX-90) under the same key.
- **I (guessing):** a recipient without the key cannot test a guessed name or number against a token, as the MAC is
  keyed; 128 bits leave no useful collisions.
- **S (another tenant's key):** the key id comes from the product's tenant record; the KMS role's key policy is the
  boundary. A platform-kept export key per tenant is a possible later minor (owner question #275).
- **Residual:** a CONFIDENTIAL or INTERNAL column of free text that names someone is the product's to mark
  `identifies`; the platform cannot detect it.

### 3.236 Restricted folders, delivery to a tenant's storage and archive retention (`export`, `contracts`, `config`; PR-FBX-903, R1-D-441, R1-D-443)

New data flows: HR, legal and collections datasets sealed in an inner archive whose key is wrapped by the tenant's KMS
key; that key unwrapped once and handed to a person; archives copied to storage the tenant owns (an SFTP directory or
an S3 bucket in India) through the `STORAGE_TARGET` port (§3.235), including a regulator's submission target.

- **S (who asks and who approves):** a restricted folder is included only through `submit`, by a signed-in requester who
  holds the tenant function `FN:EXPORT_RESTRICTED_<CLASS>` for each class (assigned by the tenant under maker-checker),
  and only after another holder of it, or an ORG_OWNER, approves (R3, one level per class); the maker never
  (`IPB-EXP-001`). A whole-tenant export with restricted folders also needs every approver's MFA step-up of at most 300
  seconds (§3.230).
  A key release is asked by the export's requester only and approved by another person (`IPB-EXP-015`). A target is
  registered by an ORG_OWNER and approved by another (R3); a regulatory delivery is a person's request that another
  ORG_OWNER approves and the requester then sends (`IPB-EXP-014`); an agent, a schedule or a retry cannot make or send
  one (`consumeIn` refuses agents; a job may not name a regulatory target).
- **T:** the inner archive is sealed with AES-256-GCM (C-14 purpose `export`) under a fresh 256-bit data key per class
  and archive, bound by its AAD to the archive id, folder and class; the outer, signed manifest (C-22) carries the
  key's SHA-256, the plaintext's and the inner manifest's, so a swapped folder or key fails the verifier. A target's
  purpose, adapter and tenant cannot change after registration (a database trigger). Each delivery is written once
  (`If-None-Match` or Object Lock on S3, never-replace on SFTP), read back by `head` and compared with the archive's
  SHA-256; an object already there with other bytes is a failure, never overwritten.
- **R:** requests, approvals, the archive's restricted folders (class and key fingerprint), each key release (with the
  key's SHA-256, never the key), each target registration, activation (residency basis, canary SHA-256) and disabling,
  and each delivery's request, start, result and failure are in the ledger.
- **I (who can read restricted data):** the plaintext key exists only in memory while the package step seals the
  folder and while `releaseKey` answers; it is zeroed afterwards and never stored, staged or logged; only the
  KMS-wrapped key is kept (`export.restricted_folder`). The outer archive, its download links and any delivered copy hold
  the restricted data only sealed; the verifier needs the released key. Before every delivery the target's residency is
  checked again and the archive's highest data class must be one the target is registered for (never SECRET).
  **Residual:** while a job runs, the staged snapshot and rendered parts of a restricted dataset are CONFIDENTIAL objects
  in the tenant's STORAGE prefix, deleted when the job ends (as for every staged part, §3.230). Whoever receives a
  released key can open that folder of that archive; a key is released once, per archive and class.
- **D:** a failed delivery is recorded (`export.delivery.fail`) and does not fail the job; it is asked for again by a
  person. KMS unavailability stops a restricted job at the package step (three attempts, then `IPB-EXP-009`).
- **E:** no new platform role; the restricted functions are tenant functions under the tenant's maker-checker. The
  retention setting (`dat.export.archive_retention_days`, 7 to 3,650 days) is changed by an ORG_OWNER under R4
  maker-checker; a value outside the range stops the archive from being made rather than keeping it shorter or longer.

### 3.235 The STORAGE_TARGET port: delivery to a tenant's own storage (`contracts`, `connectors`, `fakes`, `testing`, `config`; PR-FBX-904, R1-D-442, ADR-0020)

New data flow: archive bytes leave the platform to an SFTP directory or S3 bucket the tenant owns; nothing is stored by
the port. Both adapters are off (`int.storage_target.<adapter>.enabled`) and unproven.

- **S (a look-alike target):** SFTP: the host on the port's own allow-list, every resolved address public, the host key
  pinned by SHA-256 (no trust on first use), an Ed25519 client key from SECRETS (FILE_TRANSFER's client, ADR-0014). S3:
  the tenant's bucket and region named at registration, the tenant's access key from SECRETS, never the platform's
  STORAGE role.
- **T (bytes changed on the way or at rest):** the SHA-256 is checked before the put, sent to S3 as
  `x-amz-checksum-sha256` (S3 refuses a differing body) and checked again by `head` after the write (SFTP reads the
  file back); a mismatch is `hash_mismatch`. Write-once never replaces an object (SFTP exclusive create, S3
  `If-None-Match`), and a COMPLIANCE lock keeps a delivered object for its retention even from the tenant's own account.
- **I (data leaving India, or the wrong class):** S3 residency is the provider's answer (`GetBucketLocation` must equal
  the configured Indian region); SFTP residency is declared (the allow-list entry must say `IN`, the operator's record
  of the tenant's signed attestation, §12.2), because an SFTP server cannot name its country: a false declaration is
  the residual risk, held by the attestation. A class the target is not registered for, and SECRET always, are refused
  before anything is sent. Refusals carry fixed labels: never a host, an address, a bucket, a key or a provider message.
- **D:** one connection per SFTP call with a deadline; a put carries at most 256 MiB.
- **E:** the port takes no path from a caller outside the target's root (safe segments only); the canary is written
  under a fixed prefix.

### 3.234 The register period lock and checker levels (`registers`, `contracts`; PR-FBX-67, PR-UDF-097, R1-D-440)

New data: one row per tenant, register and sheet with the last closed day, and a `post_close` flag on each version.

- **T (backdating into a closed period):** a write whose row, or whose current row, is dated on or before the close
  needs an approval of at least R3 with a checker other than the maker; it is flagged, and the flag is in the approval
  payload the checker approves and in the ledger. A write and a close take the sheet's transaction lock (shared and
  exclusive), so a close cannot slip in under a write.
- **T (reopening a period):** the database refuses a move back, a delete and a truncate of `registers.period_lock`, to
  every role; the version guard keeps `post_close` immutable.
- **E:** checker levels only tighten: the engine refuses a level outside the action's checker roles, and the maker never
  decides.
- **I:** the lock holds codes, sheet names, a date and a principal id (INTERNAL); RLS is enforced and forced.

### 3.233 Derived register columns (`regcalc`, `registers`, `contracts`, `export`; PR-FBX-65, R1-D-439)

New data flow: a register row's own columns into an expression that the definition holds, and its result into the
same row; constants from the product's settings.

- **T (expression injection):** an expression is parsed into a tree by a closed grammar: `{key}` names a column of the
  same sheet, `@name` a constant, and only the listed functions exist. There is no `eval`, `INDIRECT`, other sheet, other
  row or external reference, and parsing refuses anything else when the definition is registered. Nesting is capped at
  64 and length at 2,000 characters, so a definition cannot exhaust the parser.
- **T (stale or forged figures):** a value given for a derived column is refused, every write recomputes it, and an
  export recomputes it as of the export's date, so a stored figure is never trusted.
- **I:** an expression reads only its own row, under the caller's RLS. A derived column may not read a column of a
  higher data class than its own (refused at `define`), so an expression cannot copy a REGULATED value into the
  unsealed `data`; a derived REGULATED column is sealed like any other. A refusal names the column and the error code (`#DIV/0!`), never a value.
- **D:** WORKDAY and NETWORKDAYS stop after 10,000 days without a working day.

### 3.232 The Keycloak login driver in the test kit (`testing`, `connectors`; PR-FBX-901, R1-D-438)

No new data flow: test code moved from `connectors` to `@infrabyx/testing`, which is published but never deployed.

- **S/I:** the driver posts a password and one-time codes to the issuer it is given, over whatever scheme that URL
  has; it is for test realms with test users only, and the guide says so. It stores cookies in memory for one
  login and nothing on disk.
- **Cryptography:** TOTP's HMAC-SHA-1 comes from `node:crypto` under one marked lint exception in that file; no
  production package can import it through `@infrabyx/crypto`, which still offers no SHA-1.

### 3.231 A legal-entity scope for checklists and obligations, and the KMS-held tenant feed key (`tenancy`, `workflow`, `contracts`, `connectors`, `crypto`, `testing`; PR-FBX-91, PR-FBX-90, R1-D-436)

New data flows: checklist and obligation rows of one legal entity of a tenant; a MAC of an internal id computed in the
KMS under a per-tenant key; the key's id per epoch in `tenancy.feed_key`.

- **S:** a rotation, the first epoch and a bring-your-own-key registration are R3 requests: an ORG_OWNER or ORG_ADMIN
  raises one, another decides it (the engine refuses the maker, IPB-SEC-007), and it is applied once, only for the epoch
  it was approved against and within 7 days. A BYOK key is accepted only if the KMS answers a MAC with it, at request
  and again at apply, if its id names one key version (never an alias), and if no tenant already uses it (a key id is
  unique across tenants).
- **T:** a row's legal entity is written once (a trigger refuses a change), and a feed-key epoch may only be retired,
  once; neither table has a delete grant, and `tenancy.feed_key`'s trigger also refuses a delete. Pseudonyms are
  checked against `RISK_PSEUDONYM` before they are returned.
- **R:** each rotation, registration and its request is ledgered with the epoch and source, never the key id or a MAC;
  each checklist start names its entity.
- **I (entity isolation):** a restrictive policy on each of the four `workflow` tables, `tenancy.entity_allowed`, shows a
  row of an entity only in a context of that entity, and refuses a write of another entity's row; a context without an
  entity sees only rows without one. The entity comes from the verified token (`app.entity_id`), never from a request
  body. **I (pseudonyms):** the MAC key never leaves the KMS (`GenerateMac`, Transit `hmac`); the platform stores its id
  only, and keeps no table from pseudonym to internal id, so a pseudonym cannot be reversed by its readers.
  **Residual:** a reader who holds candidate internal ids and the tenant's KMS permission could compute their
  pseudonyms; KMS permission on the MAC key is the control. A Work Inbox item for an entity's obligation carries
  only the list code and `Sr.`, as the inbox is not scoped by entity. Rows without an entity stay visible to every entity of the
  tenant, by design.
- **D:** a rotation's key is made only once its request is approved and current; a failure after that leaves an unused
  KMS key (**residual**, rare: the apply is refused before the key when the request is stale). One KMS call per
  distinct id in a batch; a message over 4 KiB or empty is refused before the call. An
  unavailable KMS fails closed (`IPB-KMS-001`); no local fallback key exists.
- **E:** no new role; an idempotency key cannot reach another entity's run (the index includes the entity), and a reuse
  with another subject is refused (`IPB-PORT-004`).

### 3.230 Export jobs as of an instant, the incremental chain, the second approver and single-use links (`export`, `contracts`; PR-FBX-913, R1-D-435)

New data flows: a job's parts staged in STORAGE between steps; incremental archives that hold only what changed after
their predecessor; download links handed to another person in the tenant.

- **S (an approver who is not who they say):** a `FULL_TENANT` export runs only after a second ORG_OWNER, never its
  maker (`IPB-EXP-011`), approves it with an MFA step-up of at most 300 seconds from their verified session
  (`IPB-EXP-010`). The step-up is recorded per checker (`export.approval_step_up`) and the approval's executor checks it
  again inside the approving transaction, so a caller who goes to the approvals engine directly is refused and the
  approval rolled back. A DATASET scope naming every dataset of the map is treated as `FULL_TENANT`, at request and
  at submission. A job held for an approval runs only once the approval is executed, not while it waits out a delay. No one exports the
  whole tenant alone any more. **Residual:** the step-up is as strong as the identity provider's MFA claim and its
  `auth_time` (or `iat` where it has none), which the product passes from the verified token; a DATASET scope of all but one dataset is not a full-tenant
  export and needs no second approver.
- **T (archives and chains):** every archive stays signed (C-22), and a 1.1 manifest also signs its kind, window
  (`since`, `as_of`, `snapshot_at`), position (`chain_seq`) and its predecessor's archive id and pack SHA-256. The offline
  verifier's `--chain` refuses a gap, a reorder, a mixed tenant or scope, or a changed predecessor
  (`export_chain_broken`), and the row counts of `changes/` and `reversals/` must match the signed control totals
  (`export_control_total_mismatch`). Staged parts are written once under fresh keys and read back only by the job that
  wrote them; the archive is built from them and signed afterwards, so a changed staged part would be signed into the
  archive. **Residual:** staged parts rely on STORAGE's own access control and SHA-256 check while a job runs.
- **R:** each step of a job, each part's completion and failure, each approval step-up, link creation, redemption and
  download is in the ledger.
- **I (who can read an archive):** a download link's token is 32 random bytes, shown once and stored only as its SHA-256;
  it works once, for 7 days and never past the archive's own 30 days, only for a signed-in user of the same tenant
  (another tenant's user is answered not found), and each redemption is ledgered with the archive's SHA-256. Staged parts
  are CONFIDENTIAL objects in the tenant's own prefix, deleted when the job ends (delivered, failed, cancelled), and by the sweep if a crash left one behind.
  **Residual:** anyone in the tenant who is given a token can redeem it once; the link is meant to be handed on.
- **D:** a part failing three times ends the job (`IPB-EXP-009`), which then does not run again; jobs hold a 600-second
  lease with a fresh token per claim, checked by every step, part and delivery in its own transaction, so a dead or
  stalled worker's job is taken over by the sweep and its late writes are refused; an approved job not started in
  24 hours expires. The per-requester limits (5 open, 20 a day) are unchanged.
- **E:** no new role; incrementals and as-of exports are open to the same roles as before, and a past as-of over a table
  that changes in place is refused (`IPB-EXP-007`), so no archive claims a past state it cannot show.

### 3.229 The pledge, lien and price-feed ports (`contracts`, `connectors`, `fakes`, `testing`; PR-FBX-909, R1-D-433, ADR-0019)

Three new ports and eight adapters, all off (`int.<port>.<adapter>.enabled` false) and unproven: no call leaves CI, and
none can until the owner opens an account or names a source and the adapter is proven. The data flows they will carry:
a product to a depository (pledges of demat securities, holdings), to a fund registrar or MF Central (liens on units,
folio statements) and from public price files and a bond valuer (prices).

- **S (a host posing as the depository, registrar or source):** each adapter calls only its one configured host through
  the egress client (TLS, allow-list of that host, public addresses only); the token is read from SECRETS on every call.
  **Residual:** the depositories' and registrars' authentication is stub-shaped (`[VERIFY]`), a bearer token, until an
  account shows the real scheme (which may add mTLS or signed requests).
- **T (state and amounts):** a pledge or lien moves only along the port's arrows (Part 7.3), refused `invalid_state`
  otherwise; an accepted pledge cannot be cancelled by the pledgor (`not_cancellable`); an invocation or redemption
  beyond the units held is refused. A price snapshot holds only prices read from the file, with the file's SHA-256
  and own date, so a valuation can be traced to its file and a stale file is visible (`priceSnapshotAge`); the freeze
  on an old file is the product's credit decision.
- **R (resends):** every pledge, lien, closure, invocation and revocation is keyed by the product's request id, so a
  resend through an outage answers the same record; the same id with another body is `IPB-PORT-004`.
- **I (personal data):** the ports are at most CONFIDENTIAL. Every body is scanned for an Aadhaar number or VID, a PAN,
  an e-mail address or a phone number before anything is sent; the demat account and folio fields are exempt from the
  scan because a 16-digit account id holds 12-digit runs a checksum cannot tell from an Aadhaar number, and the schemas
  hold those fields to their exact shapes. A holder's or investor's name in an answer is dropped by the mapping. The
  borrower's OTP is entered at the depository or registrar and never passes through the port; a consent reference
  passes through and is not stored. **Residual:** the account and folio ids are themselves CONFIDENTIAL identifiers
  and travel to the depository or registrar that issued them.
- **D:** price files are capped at 32 MiB a read and ten days of look-back; pledge and lien answers at 4 MiB.
- **E:** no new privilege; the flags are platform settings changed only by `PLT_SUPER_ADMIN` (R4).

### 3.228 Schemas for the §6.5 collateral events and APIs (`contracts`; PR-FBX-908, R1-D-432)

No new data flow: FinbyxCl and Udofin already exchange these events and calls under §6.5; the platform now holds their
data schemas and an OpenAPI fragment generated from them.

- **I (personal data in collateral payloads):** holdings, pledges and valuations are CONFIDENTIAL. Every schema refuses
  an Aadhaar number or VID, a PAN, an e-mail address or a phone number in any string, unknown fields included, and takes
  parties only as references; a security list item is closed (no folio or holder name rides in it). The figure fields
  (units, weights, prices, ratios) are not read as text. **Residual:** a producer's own unknown top-level text field is
  its responsibility.
- **T, R:** `CollateralPledgeCreated`, `MarginCallRaised`, `CollateralInvoked` and `CollateralReleased` stay regulated
  (signed); the schemas do not change signing. An ISIN's check digit is verified, so a mistyped security is refused
  before it reaches a pledge or a valuation.
- **T (the OpenAPI fragment):** generated from the zod schemas, so the shapes a Pact suite checks cannot drift from the
  producer's; the cross-field rules are enforced by the zod schemas only, which the producer runs.

### 3.227 E-mail patterns read a long value in linear time (`ai`, `cms`, `connectors`, `contracts`, `crypto`, `notify`; R1-D-429)

No new data flow. Found while building OWNER-KMS-SIGN-01: a contract case with a 64 KiB field timed out in CI.

- **D (a crafted value that stalls a check):** seven e-mail patterns (the AI scrubber, the telemetry scrubber, the
  staff-notification and risk-payload personal-data checks, the provisioning detail check, the C-23 address
  normaliser and the CMS form and gated-download checks) took time quadratic in the length of a value that held no
  address, about three seconds for 64 KiB on one core. Each runs before any audit write, on text a caller or a
  producer controls, so one request could hold a worker. Control: each pattern now starts a match only where a run of
  address characters starts, or checks the domain once with a lookahead; a 1 MiB value is read in milliseconds. The
  addresses found and the values accepted are unchanged (a fuzz comparison of the old and new patterns found no
  difference), and each package has a 1 MiB case. **Residual:** the request body limits still bound the input; other
  patterns are reviewed as they change.

### 3.226 KMS signing of regulated events and approvals (`contracts`, `connectors`, `crypto`, `testing`; OWNER-KMS-SIGN-01, R1-D-426, R1-D-427)

No new algorithm, port or data flow: ES256 through KMS (C-14, C-22) and the regulated-message JWS already existed. The
change adds a version-pinned key id, a length bound on `sign`, a startup check and the cases that prove both adapters.

- **S, T (a verifier that trusts a key name across a rotation):** before this change a Vault Transit signature named
  only the key, and `getPublicKey` returned the newest version, so a message signed before a rotation failed for a
  product's verifier, and a verifier holding a key by name could be handed a different public key after a rotation.
  Control: `KmsPort.pinSigningKey` answers an id that always names one public key (AWS the key ARN, Vault
  `<name>:v<n>`), the product uses it as the JWS `kid` (`kmsRegulatedSigner`), and the adapters sign, verify and give
  the public key of that version only; an unknown version is refused (`key_version_unknown`). **Residual:** a
  verifier must still keep the old pinned key in its ring for the overlap (`notAfter`), as C-22 already requires.
- **D, T (an oversized message):** `sign` accepts up to 1 MiB (`KMS_SIGN_MAX_BYTES`) and refuses a longer one with
  `IPB-PORT-003` `message_too_large`; no adapter truncates. Both real adapters hash a long message (AWS locally,
  `MessageType: DIGEST`; Vault the input).
- **E (signing without a production key):** every adapter fails closed: an unknown, symmetric or disabled key, or a
  missing pinned version, throws a `PortError` and never answers an empty or unsigned value. `assertSigningKey` lets a
  product refuse to become ready at boot above staging when its key is missing, not P-256 or cannot round-trip a
  fixed message; `LocalKms` stays refused by `@infrabyx/config` in staging and above. **Residual:** where the product
  calls the check is the product's (R1-D-426 (d)); without it the first signature is still refused.
- **R (approvals):** an approval is made durable by the signed event it publishes; a product that also signs the
  approval record uses `signRecord` with the same pinned key over the record's JCS form, verifiable with the public
  key alone (contract case 4).
- **Infrastructure:** the Terraform `signing_keys` are optional and empty by default; the key policy stays with the
  deployer. AWS does not rotate an asymmetric key, so a rotation is a new key and a new `kid`.

### 3.311 Change roles per tier, and requests that end (PR-EQ-039, 041, 046; R1-D-585)

- **A role list for one tier opens another:** `changeAt` applies only at its own tier. A UNIT or BRANCH value stays limited
  to the caller's own units or branches, also when reading its history; the tenant's value keeps `change`. Tests cover both.
- **A tier list avoids a control:** maker-checker, `tighten`, the regulatory floor, `locked` and `stepUp` do not read it.
  It is refused at start-up on a key only the pipeline or system changes, and at a tier the key is not settable at.
- **A closed request leaves a version that can still be applied:** the version closes in the request's own transaction and
  the approved path accepts only a PENDING_APPROVAL version.
- **Denial by a failing hook:** an `onClosed` that always throws keeps a request open. An expired one still cannot be
  approved, because `decide` checks the time itself.
- **A write for someone else through `setIn`:** a USER value is accepted only for the signed-in person, as in `set`.

### 3.312 One entity's officer at a level, and a delayed run in its approver's name (`tenancy/0046`, `0047`; PR-OH-22, PR-OH-24, R1-D-582, R1-D-583)

- **S, E (a product claims a function or an entity):** at a level that names an entity the engine ignores the context's functions and its entity, and reads `tenancy.function_assignment` for exactly that entity in the deciding transaction. The maker is compared by user id and by subject. A trigger repeats the check, so an older process cannot approve on a claimed function. **Residual:** who holds a function is as good as its maker-checker assignment; the product chooses which entity a level names.
- **E (the timer borrows a person's authority):** only the timers' service may ask for it. The approver is stored by the approving decision itself, never worked out later. The person's context is built from the platform's rows, the roles the product's own source gives now, and four scope keys picked by name; a tenant, a platform scope, a break-glass or an elevation cannot be added. Everything is checked twice, the second time with the rows locked in the transaction that makes the change. **Residual:** `approverNow` is trusted, as sign-in is; a role removed at the identity provider after that second read is not seen.
- **T (a stopped change revived):** the stop is stored on the request, once, and nobody can clear it. Every way to run the request asks for an eligible person, and a trigger refuses to mark it executed for a service, an inactive user or its maker, even from an older process or after the option is removed. **Residual:** if the write that records a stop after the second check is lost, the next attempt checks again from the start, and could pass if the person was reinstated in between.
- **R:** the ledger holds the check, the stop with its reason, and the run in the person's name with the trigger and the service that fired it. **D (a silent failure):** an executor's conflict is no longer taken for "already done"; it is retried and reported.

### 3.318 Markup from outside read differently by a check and by a browser (`notify`, `brand`, `cms`; R1-D-592)

- **S, T (a hidden link, image or style sheet in an approved template or logo):** the email check splits a tag only at HTML's own
  space characters and refuses character references that a browser reads as something else, links with spaces inside and
  backslashes. The logo cleaner checks a style only after everything but its text is gone, and refuses CSS escapes and every
  function or rule that loads a file. The CMS parses with a standard HTML parser and writes out only what it checked.
- **D, R (messages that stop in silence):** a refused tenant template tells the person who proposed it and the administrators, at
  most once a day per version, and is ledgered. The notice holds the class and channel, never the message or the address.
- **Who could have done it:** a tenant's own maker, with that tenant's second person approving.
- **One corpus** (`markupCorpusCases`) runs against the email check, the logo cleaner, the CMS import and the policy renderer.

### 3.313 The register of data principal requests (`consent/0009`; PR-EQ-026 (1), #345, R1-D-587)

New flow: a person writes about their own data; the tenant's desk reads it, asks, replies, and may let them see a summary.

- **I (the person's words):** every entry is sealed with the tenant's field key and bound to its row. The ledger, events,
  inbox and queue carry ids and kinds only; the queue shows six characters of the reference. Opening a request is in the
  ledger. An Aadhaar-like number is refused. **Residual:** other personal data in free text is the person's own choice.
- **I (the summary):** only the person fetches it, after a step-up, for seven days, never after a sign-in with a one-time code
  alone. Parts that may name others are held until the desk releases them. **Residual:** what a part returns is the product's
  responsibility; the platform cannot see that it holds somebody else's data when the part is not marked `review`.
- **E (answering one's own request, or an agent answering):** only a user with a desk role answers. The person is compared by
  user id, by subject and by the product's `isSelf`; the table refuses a close by the person's own reference. **Residual:**
  staff who are customers under another reference are recognised only when the product names `isSelf`.
- **T, R (an erasure claimed but not done):** closing as done needs the product's own completed erasure of that person,
  approved by somebody else; the table keeps the reference and the approvers and refuses an approver as closer. Nothing here
  erases. **Residual:** the product's look-up is trusted to tell the truth.
- **T (dates):** the outer date is fixed at the request, at most 90 days, and no path moves it. A closed request and its
  entries cannot change, and nothing can be deleted.
- **D:** one open request of a kind per person, 100 entries at most, 4,000 characters each.

### 3.314 A tenant's typeface, portal name and PNG logo (`brand/0004`; PR-EQ-033, 034, 047, R1-D-588)

- **S (a portal that reads as a court or a regulator):** a name is refused when it holds a word for a court, a regulator or
  government in English or Hindi, whatever its case, accents, dots or spacing, or a letter of a look-alike alphabet, or an
  invisible character. It is checked at the draft, the proposal, the approval and each time it is served. **Residual:** a word
  filter misses other languages and new phrases; the tenant's second person reads each name, and the product adds words.
- **T, I (an uploaded PNG):** only the MEDIA port's own output is stored, so metadata and hidden chunks are gone; size and
  pixels are limited before decoding; the object is tagged and its checksum compared at the proposal and the approval.
- **I (a page calling out for a font):** a layer holds an id from the product's list, never a name, a file or an address.
- **E (a change without a second person):** a draft is never served, and proposing it runs every guard again. A withdrawal
  is its maker's alone and closes the approval in the same transaction.
- **S (mail without a verified sender):** the exception covers only a default pack with no identity at all, and only when the
  product says it sends no e-mail.

### 3.315 Links to other websites, typed confirmations and the client address on its own (`ui`, `tenancy`; PR-EQ-042, 045, 048, R1-D-589)

- **S (a page opened in a new tab reaches back):** every `newTab` entry has `rel="noopener"`, and says that it leaves the page.
- **T (an act confirmed without the word):** the browser's check can be skipped by anyone who posts by hand, so the product's
  server repeats it with `confirmWordMatches`. The word is a guard against a slip, not an authority; the kernel still decides
  who may act. The same holds for a bulk action shown as off.
- **S (a forged client address):** the new import path is the same function with the same trusted-proxy rule; only the database
  driver is left out.

### 3.316 Link variables, logos and drafts in tenant email templates (`notify`; PR-EQ-040, R1-D-590)

New data: `notify.template_draft`, tenant-owned under forced RLS. A draft is never sent.

- **S (a variable turns the tenant's email into phishing):** a variable is a link only as the whole quoted `href`, and only
  where the product names the hosts. The value is checked at every delivery and preview: https, a named host or one under it,
  no user name, port, backslash or character a browser drops. The delivery fails closed.
- **I (a one-time link in an error or a log):** the refusal names the class and the variable, never the address.
- **S (a notification replaces the logo):** `brand_logo` is reserved and filled only by the product; it cannot be a link or
  text. The logo address must be https. Loading it tells the image's host that the mail was opened: products should serve it
  from their own host.
- **T (a draft skips the checker):** `proposeDraft` goes through `requestChange` with the same checks and approval, and the
  draft is removed in the same transaction, so it is proposed once.

### 3.317 Publishing rules: a product's check and versions dated ahead (`rules`; PR-EQ-043, R1-D-591)

- **E (a product widens who may publish):** the product can name platform staff roles only; read-only, support and finance
  roles are refused at start-up. The maker is still refused and the R4 delay stays.
- **T (two versions in force at once, or none):** a new version must take effect after the last one published, checked again
  under a lock when it is published; each window ends where the next begins.
- **T (a product's check that allows):** it can only refuse, after the platform's own checks, inside the same transaction.
- **I (personal data in simulation results):** answers go back only to the caller, who gave the inputs; the run and the ledger
  keep neither.

### 3.319 Staff keys known only from events, and off without a checker (`tenancy/0048`, `config/0012`, `passkeyEventsOf`; owner answer #347, R1-D-594)

- **R (a key added, used and removed between two reads):** the job reads the identity provider's own events and announces an "added" event that no known key accounts for. One key accounts for one event, of its own kind and at its own date, and keeps that event's id, so two keys added within the same seconds are still two. **S (an event that names an older key):** the browser sends the key id of an "added" event unchecked; it is neither used nor passed on. **D (events turned off, or a flood of them):** a realm that keeps none is told apart from one where nothing happened; the job says so and the readiness warns. A failing event store never stops the listing, so a key that stays is announced all the same. A person who makes thousands of events (password changes write the same type) only slows the reading of their own: it goes on from where it stopped, and the result names them until it is through. Events deleted before they were read are named as a gap. **Residual:** somebody who administers the realm itself can turn the events off or delete them; the readiness then warns, but what was deleted is lost.
- **I:** Keycloak keeps an IP address with each event, for 7 days or the realm's own period; the platform copies the event's id, kind and dates only.
- **E (switching a guarded setting off alone):** where nothing was stored, `false` was free although the setting was on by its default, so removing the stored `true` first went round the checker. The service and the database guard now ask whenever the setting is on or may be on there: stored, by default, by a wider scope, by another role or unit, or by a version that is due although the sweep has not run. The initial settings of a new tenant refuse such a `false`. A due version that keeps a setting on cannot be taken back by SQL either. **Residual:** the guard judges one row at a time, so the application's own database role could still mark a version as active without writing its value; the ledger and the version history show it. Rules loaded before `config/0011` name no default, which then counts as off until they are loaded again.

### 3.320 A tenant's legal entities, and scripts on Keycloak's account page (`LegalEntities`, theme `infrabyx`; PR-EQ-049, 052, R1-D-595)

- **E (adding or renaming an entity without the right):** a named ORG_OWNER or ORG_ADMIN in the tenant only, checked also when the caller opened the transaction; row-level security keeps another tenant's entity out, and it answers 404. **R:** each change writes its ledger entry, with the old and the new name, in the same transaction. **S (a name that reads as another):** one line, no control or direction characters. **Residual:** one person can rename an entity; the name decides nothing, and approvals and the ecosystem id refer to its id.
- **I (the account page's script):** it wraps the page's own `fetch` to count the realm's languages from one answer. It reads no other answer, keeps nothing and sends nothing; it is served from the image, like the rest of the theme.

### 3.321 Text of an uploaded PDF that reads differently from the page (`pdf-text`, `checkPdf`; PR-LD-26, R1-D-597)

| Threat                                                                                                      | Control                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A file hides a number from a check on its text: parts placed so that they are glued to others or torn apart | Each text is placed by the page's own matrices; only the clearly next place on the same line joins two texts; a place that is no number separates; the order by place is offered for a second search     |
| A font's table says other characters than its glyphs show                                                   | The glyph's own name is taken when the two contradict each other, and the page is `needsOcr`. A font whose names say nothing cannot be checked this way: OCR remains the only proof of what a page shows |
| A small file makes the upload check use much memory                                                         | A worker for each file with 640 MiB (unpacked bytes measured too) and 10 seconds, two files at once in a process, by default in the package. Names are read from the bytes, without a copy as text       |
| A deep `q` stack or a long filter chain                                                                     | 1,024 states and 8 filters; the worker's memory and time limits stay                                                                                                                                     |

### 3.329 Transactions that wait for each other's connections (`contracts/db-pool`, `PgKernel`; LDC-84, R1-D-609)

- **Denial of service.** Anyone who may call an endpoint that reads again inside its transaction could freeze a process with as many simultaneous calls as the pool is wide. Now each level of nesting has a reserve of its own, so the innermost always goes on, and every wait has an end (`IPB-DB-003`).
- **Too many connections.** The reserves are bounded: a quarter of the pool at each level, at most eight levels, opened on first use. A deployment near PostgreSQL's `max_connections` must count them (guide §7mb).
- **Isolation.** A reserve's connection gets its role, tenant and settings with `SET LOCAL` in each transaction as any other; nothing is shared between the open transaction and the inner one. The product's `connect` listeners run for it too.
- **Disclosure.** The report holds counts, times and fixed words: no query, tenant or connection string.
- **Residual.** A transaction that waits for work of another request, and a product's own `pool.connect()`, are ended by the time limit only.

### 3.322 One-time codes for customers: limits by who asks (`CustomerAuthStore.reserveSend`; PR-LD-18, R1-D-598)

| Threat                                                          | Control                                                                                                                                                         |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Somebody uses up the codes or tries of another person's account | Three tenths of each limit are kept for a device whose key signed in to the account before; its DPoP proof shows the key                                        |
| The division lets an attacker try more codes                    | What one part has used is taken off the other: the account's total never passes the IPB-02 limits. A lock caused by the account's own device holds for everyone |
| One source uses all that is left to the others                  | With `source`, one source has five of the seven. The product gives the address from its trusted proxies, never the header's text                                |
| The limits tell whether an account has a signed-in device       | The part for others is the same with or without one                                                                                                             |
| The address of a person is kept                                 | Only a SHA-256 of the account and the source, removed with the guard rows' retention                                                                            |

**What remains:** many sources together can still use up the part of the others. A person on a new device then waits for the window or the
lock to end; a device they used before is not affected.

### 3.323 A full export without a second person (`personalWorkspace`; PR-LD-21, R1-D-599)

| Threat                                                                | Control                                                                                                                        |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| An owner of a company removes the others and exports everything alone | The product says from the workspace's opening that it is a personal one; the number of members alone never opens the exception |
| A product says so of the wrong tenant                                 | The platform also reads its own table: one membership, the asker's, with `ORG_OWNER`. A disabled member counts                 |
| A stolen session exports everything                                   | MFA at most 300 seconds old, checked by the service                                                                            |
| Nobody notices                                                        | `export.job.sole_member` in the ledger; the job, its archive and each download are ledgered as before                          |
| A stranger in the person's session takes everything unnoticed         | The person is told by e-mail and in the app, whatever they switched off. Without a recorded notice there is no export          |

### 3.324 Dispute events (PR-UDF-144; R1-D-602)

- **A dispute sent to an institution nobody agreed to.** The referral's schema refuses a clause that names another institution, a consent given before
  the dispute or after the referral, and any referral that a gate blocks.
- **The borrower's product learns the lender's settlement limits, claim file or a neutral's disclosures.** Its views are strict and have no such field;
  an event that carries one is refused by name and is not kept.
- **A forged referral, consent or outcome.** The three are regulated messages (detached JWS). The other four are not signed (§6.9), so a product must not
  change money or rights on one of them alone.
- **Personal data or a link in the text a borrower reads.** Shown fields take letters, digits and simple marks; phone, e-mail, PAN and Aadhaar patterns
  are refused; a hearing with an address in it is refused.
- **Not covered:** whether the evidence behind a clause or consent is true. The hash is kept and the lender answers for it.

### 3.325 Search index, and the ports for scans, translation and marketing (PR-LD-08, PR-LD-09, PR-OH-32; R1-D-604)

- **A search shows a record to somebody who may not see it.** RLS keeps every query in its tenant. A document with an access list is found only with one of its marks, and a
  caller who gives none does not find it. Answers are ids, and the product checks each record again.
- **An erased record stays findable.** `deleteIn` runs in the erasing transaction, and a rebuild that began earlier cannot bring it back (a note of the removal, and a lock).
  The note holds the id for seven days.
- **The index leaks the text.** It holds the words with their places, so a CONFIDENTIAL document could in part be read from it by somebody with the database. It is not
  sealed, because sealed words cannot be searched; REGULATED text is refused for that reason.
- **A query that breaks out of the search language.** Query words hold only letters, marks and digits, and every value is a parameter.
- **A very long query or document used to slow the server.** At most 20 words, 500 documents at once and 5 million letters each. A search reads all documents of one collection
  in one workspace, so a product limits searches per person as it does other reads.
- **A scan that hides a virus, or an answer about another page.** Only a CLEAN scan of exactly these bytes is read; `ocrTextProblem` refuses pages not asked for. A page that could not be read is its own outcome, so a missing word is never proof that it is not there.
- **A wrong translation taken for the original.** Every answer is marked as a machine's, and lost terms are named.
- **A person written to after saying no.** Consent is needed for each channel, and a "no" outlives a second upload and the person's removal at the provider.

### 3.326 Exports with opened values, files and own maps (PR-LD-25, PR-LD-27, PR-OH-35; R1-D-605)

- **One person takes readable copies of sealed values.** An export that opens any needs a second person with a fresh second factor. The ledger names the opened columns, never a value.
- **A map opens what must stay sealed.** SECRET and unclassified columns are refused when the export runs, against the live database.
- **What was approved is not what runs.** A job that opens values stops when the map's version changed. A job of an own map that is gone fails; it never runs under another map.
- **Another subject's or another tenant's records.** RLS keeps the tenant, and the subject is a condition on every entity of the map; a map where one entity has none is refused at start-up. Tested with two tenants and two subjects.
- **A record points at another tenant's file.** Only keys under the tenant's own prefix are read; the rest are listed as left out.
- **A file changed since it was recorded.** Its SHA-256 is compared when the archive is packed and again when it is written.
- **A file name that escapes its folder or hides its type.** Path signs, control and direction characters are removed, and each file lies in a folder of its record's id.
- **A malicious file reaches the customer.** Files in quarantine are left out. The archive does not scan: the product attaches only files that passed its upload check. Residual, and in the guide.
- **Something is missing and nobody notices.** Every file left out is listed with its reason and counted on the job. A value that cannot be opened stops the export.
- **Memory.** Files are held in memory while the archive is written; the limits are 256 MiB by default and 1 GiB at most.

### 3.327 The stage board (PR-OH-29; R1-D-606)

- **A forged or refused move.** The board posts an ordinary form with the product's CSRF token. What it offers is no permission: the product checks the person, the stage and the version again.
- **A drag that does what the menu would not.** A drop presses the button in the card's own menu; a stage without a button takes no drop.

### 3.328 Self-service workspaces and settings approved by a product (24 December 2026; R1-D-608)

- **Many workspaces opened by a program.** `openSelfServe` needs a platform principal, so only the product's own service calls it, after its checks of the person and its limit. It is idempotent per workspace.
- **Personal data in the event.** The payload is closed; `plan` and `segment` take codes only.
- **A product's approval used to pass the platform's checkers.** `scheduleApproved` refuses a locked key, a key under maker-checker and a key that people change; agents are refused. The database guard is unchanged.
- **A change without its notice.** A key with notice days no longer changes at once by any path but a tenant's first values.
- **A provider's limit used up.** `EndpointLimits` counts in one process; a limit shared by all pods is `RateLimiter`.

### 3.330 PDF: a line on every page of a copy (`pdf-mark`, PR-UDF-139, R1-D-611)

- **Hostile file:** it is read by the parser of §3.129 in the same worker, with the same limits on size, objects, inflated bytes, memory and time. A file whose cross-reference data is damaged is refused, never repaired and written back. The new bytes are only ours: objects copied from the file are written out again by type, with names and strings escaped.
- **Swapped file:** the bytes read must match the reference's SHA-256.
- **Injection through the text:** the text reaches the file as glyph numbers, never as PDF syntax; control characters are refused.
- **False comfort (accepted, told to products):** the line can be removed and the original's bytes are still in the copy. The guide forbids using it to hide anything.
- **`toPdfA`** sends the file to the Gotenberg in the cluster through the DOCGEN egress guard, with its switch, size limit and timeout. Nothing leaves the cluster.

### 3.331 Export: a sealed bundle of files (`sealBundle`, PR-FBX-105, R1-D-612)

- **Another tenant's file:** every key must be under the caller's tenant, as for files carried in an archive (§3.326); the output prefix too.
- **Changed file:** the bytes must match the SHA-256 recorded when the file was accepted, and they are read and checked a second time when the ZIP is written.
- **A bundle replaced or shortened:** written once under a compliance lock. A second run with the same id answers the stored bundle only when its manifest is byte for byte the same.
- **A lock set by mistake (cannot be undone):** only the two classes meant for it, never a date in the past, and none further than 10 years ahead unless the product says so. The guide forbids ordinary customer files, which could then not be erased.
- **Personal data:** the ZIP holds the files and their names, so it has the class of its bucket. The manifest never shows a STORAGE key.

### 3.332 Fields that a tenant adds (`cst.custom_fields.*`, PR-LD-07, R1-D-614)

- **Personal data collected without control:** every field has a class, and a change needs a checker. A new tenant's initial settings cannot bring in a field with personal data (`IPB-CST-001`).
- **Protection taken away later:** a class can only rise, and a field is retired, not removed, on the request and again on the approval.
- **Aadhaar numbers by the back door:** refused as a field's key or label and as a value. A number written in words or split over two fields is not found.
- **Hostile definitions:** plain text only, drawn by React as text. No patterns, so no slow regular expression; bounded counts and lengths; unknown properties are refused.
- **Values that skip the form:** the server checks with the same definitions; an unknown or retired key is a fault, never stored.
- **Left to the product:** sealing the values it is told are personal, and naming them in its export map and its erasure.
- **E (personal data filed as none, to pass without a checker; R1-D-619):** words and example values in the key, label, hint, translations and options refuse the class `none`; the guard compares every field with another class, and one with no class, with what is stored. **Residual:** a harmless name in a field that people fill with personal data, and words in languages other than English and Hindi.

### 3.333 A tenant's own files, read against a template (`@infrabyx/contracts/intake`, PR-FBX-104 step 1, R1-D-616)

- **Hostile files:** one pass from left to right, bounded in size, rows, columns and cell length. A quote in the wrong place refuses the
  file; nothing is guessed. A product's own expression is tried on a bounded text only, but it stays the product's to write safely.
- **Personal data in messages:** a refusal and a finding name the row and the column, never the value.
- **Aadhaar numbers:** the file is refused whole, also when the number stands in a row that has too many cells. `otherNumber` lets a column
  through; it is a decision in the product's code, not in the file.
- **Formulas:** cells are text and nothing runs them. A product that writes them into a spreadsheet uses `neutraliseFormula`.

### 3.225 Schemas for the risk, grievance and portability events (`contracts`; PR-FBX-86, 88, 902, 905, 911, R1-D-414, R1-D-431)

No new data flow: the products already planned these events (FinbyxCl's WP7, WP8, Phase 15 and 15b); the platform now
holds their data schemas.

- **I (personal data in the risk feed to LawDocsComply):** §6.22 allows aggregates and pseudonymised references only.
  Control: every `risk` schema refuses an Aadhaar number or VID, a PAN, an e-mail address or a phone number in any
  string, unknown fields included, and takes a counterparty or group only as a `ps_` pseudonym. **Residual:** a name
  cannot be recognised in general; the reference patterns keep names out of the schema's own fields, and a producer's
  unknown text field is its own responsibility.
- **I (grievance text):** the grievance events carry the complaint, its attachments by reference and a rating text,
  between the borrower's product and the host. They are not scanned for personal data; the host stores them as the
  complaint record (CONFIDENTIAL and above).
- **T, R:** `LimitBreached` and `CapitalRatioComputed` are regulated (signed); the schemas do not change signing. A
  storage target can never allow the `WELLNESS` class (§6.26).
- **I (the four unsigned risk events, PR-FBX-911):** `KriBreached`, `LossEventRecorded`, `StressTestCompleted` and
  `RiskSnapshotPublished` keep the same rule: every string read for raw personal data, unknown top-level fields
  included, and references by pattern, never names. An individual borrower's loss is a band, never an amount, so a
  small loss cannot point to one borrower's account. A snapshot's metric item is closed, so no free text rides in it.
  Metric figures are not read (a long amount is not a phone number); they are numbers by pattern, not text.
  **Residual:** a producer's own unknown top-level text field is its responsibility, as before.
- **T (unsigned):** the four are not regulated messages (§6.22); their integrity on the feed is the envelope's
  `contenthash` and `prevhash` chain, built in PR-FBX-912. No new data flow: the products already planned these events.

### 3.224 Officer functions assigned inside a product's executor (`tenancy`; PR-FBX-77 to 79, R1-D-413)

A new entry to an existing data flow: `assignIn` and `revokeIn` write `tenancy.function_assignment` in a product's
transaction instead of through a `tenancy.function.assign` request.

- **E (an assignment no checker approved):** the platform cannot see the product's approval, so a product calling
  `assignIn` outside an approved executor would bypass its own maker-checker. Control: the call needs a tenant
  transaction (never platform), a well-formed request reference, a maker and an approver who differ, and an approver
  who is not the assignee (`IPB-SEC-006` and 0011's check constraint). **Residual:** the product's approval route is
  trusted, as it is for any `ApprovalsEngine` executor.
- **R:** the same ledger actions as an approved request, with `via: "product"` and the product's request reference,
  so an auditor can tell which route approved a designation. A backfilled time is recorded as given and cannot be in
  the future; an end cannot come before its start.
- **T (two holders of one officer post):** the single-holder index (0014) is unchanged. 0035 lets one person hold a
  per-entity function for two entities, still once per entity. A tenant-wide function stays once per person.
- **I:** none new. The two new functions (`FN:WHOLE_TIME_DIRECTOR`, `FN:MD_CEO`) are names, INTERNAL like the others.
- **T, E (an attribute read as a permission; two heads) (PR-FBX-82, R1-D-421, 0036):** an assignment may carry one
  attribute its function's policy declares (for example `HEAD` on the ALCO). It is a label, not a permission: rights
  still come only from roles and functions (`withFunctions` adds the function, never the attribute). An undeclared
  attribute is refused; a `unique` one is carried by at most one active holder per tenant or entity, checked in the
  application and backed by a partial unique index; both columns are written once (the 0013 guard, replaced by 0036),
  so a head moves only by a revocation and a new assignment, each ledgered with its attribute. **Residual:** none new.

### 3.220 Running headers and footers in the PDF export (`export`; PR-LDC-72, R1-D-391)

A product's text (for example a reader's name or a print time) now also reaches every page's margin, in the in-process writer and in the HTML that DOCGEN prints.

- **T (CSS or HTML injection in the DOCGEN route):** a running text is written into a CSS `content` string with every character other than a letter, a digit or a space as a CSS escape, so it cannot end the string, the rule or the `<style>` element; the page's CSP still forbids every fetch and script. Tested with `"}</style><script>`.
- **D (a page the text cannot fit, or a very long text):** each part is at most 200 characters on one line with no control character; parts that would overlap are refused (`block_invalid`); the writer's byte and page caps still apply.
- **I (personal data on every page):** what a product puts in a running text is its own choice and data class, as with the body; the platform adds nothing to it.
- **Accessibility (IPB-06-26):** tagged output marks them as pagination artifacts, so assistive technology does not read them in the body's order; veraPDF's PDF/A-2b and PDF/UA-1 profiles pass in CI.

### 3.214 Idempotent seed credentials (`seed`; PR-FBX-75, R1-D-368, R1-D-371)

An existing data flow, now read back: `generateCredentials` reads the git-ignored `SEED_CREDENTIALS.md` (0600), or with `--no-file` the seed vault, to keep a current record instead of writing new passwords. No new port; refused in `prod`, `dr` and `pre-prod` and without `SEED_ENABLED`, as before.

- **I (a kept password reaching a log):** the console still prints counts only (`Kept n credentials in <path>; created m missing users`); a test checks no password reaches the output or `onGenerated`.
- **T (a hand-edited file trusted):** a file is kept only when `checkCredentialsFile` accepts it (exactly the product's personas, roles and tenants) and every persona has a password; anything else regenerates every password and resets each existing user, so an edited file cannot add a persona or a role. The file's passwords are only ever sent to the local IdP for users it creates.
- **E (a reset of someone else's user):** `setPassword` is called only for the product's own seed personas, only after the IdP answered IPB-PORT-004 for that email, and only in the seed environments.
- **Residual:** a password changed on the IdP by hand is not detected by a keeping run; `--rotate` resets it.

### 3.215 Inbound calls and keep-until dates on TELEPHONY (`contracts`, `fakes`, `testing`; PR-FBX-74, R1-D-372)

A new data flow on the TELEPHONY port: a vendor's delivery about an inbound call to a conveyed line, and its recording into the tenant's STORAGE. No vendor adapter exists yet; the rules below bind the first one.

- **S (a forged delivery):** an adapter verifies the vendor's signature on the raw body before it parses anything (`IPB-API-018` on failure) and refuses a line it was not configured for (`IPB-PORT-003`). The fake checks its own marker so the contract cases exercise both refusals.
- **I (the caller's number):** `InboundCall.from` is CONFIDENTIAL and handed to the product only; the port never stores it, and a contract case checks it is not in the stored recording's key.
- **I (recording without notice):** as for outbound calls, nothing is kept unless the line's disclosure played (contract case).
- **T/R (retention shortened):** `recordingLock` refuses a keep-until date before the call plus the class floor (at least 1 day, or the tenant's `minRetentionDays`) or more than 3650 days after the call; the object is written once with a compliance-mode lock to the end of that day (IPB-01-29), so it cannot be deleted earlier.
- **Residual:** the floor comes from the request or line configuration, i.e. from the product's retention schedule. Each product must pass its retention class's minimum as `minRetentionDays` (owner answer #245, guide §7go); one that sets none gets the port's 1-day floor.

### 3.198 The OpenDocument writers (`toOds`, `toOdt`; regulatory templates item (b), R1-D-313)

- **T/E (active content or a formula in an exported file):** no macro, script, field, image or embedded object is written, and ODS writes no formula at all (a formula cell is refused). Every string passes `neutraliseFormula`, so a cell never starts with `=`, `+`, `-` or `@` (contract case). Caller text is XML-escaped and stripped of characters XML 1.0 cannot carry, so it can never add an element or an attribute.
- **I (a link out):** the only external references are https hyperlinks with no credentials, checked as `toDocx` checks them.
- **T (a control lost in conversion):** an XLSX-only control (validations, protection and the rest) is refused `ods_unsupported`, never silently dropped (#222).
- **D:** the same row and column limits as `toXlsx` and the `maxBytes` cap on the uncompressed parts.

### 3.197 The regulated calculations package (`@infrabyx/regcalc`; LDC-66, PR-FBX-58, R1-D-305)

A pure package: no I/O, no clock, no randomness, no settings, no logging, and no `@infrabyx/*` runtime dependency (a test enforces it). It has no data flow of its own; products pass loan terms and receive figures.

- **T (a wrong regulated figure: an APR, an instalment, a limit):** every amount is a decimal (a JavaScript number is refused at every input), and every module reproduces every output cell of the owner's worked examples. The harness opens a workbook only at its filed SHA-256, so a changed stored result fails before it can move an oracle, and it fails on any formula cell no test reached.
- **T (parameter packs):** limits and thresholds ship in the package as versioned data with citations and effective dates. A product's stricter pack is checked against the regulatory floor and a looser one is refused (`rule_pack_invalid`). A pack change is a package release, reviewed like code.
- **D:** iterative solvers (the APR's rate) have a bounded number of steps and refuse `no_solution` rather than loop or return `NaN`. Since R1-D-341 a long loan's solve is about ten times faster, so a 360-instalment KFS check no longer takes seconds of a request.
- **T (the faster solve changes a figure; PR-UDF-091, R1-D-341):** the bisection's midpoints and decisions are unchanged. A decision is read from the located root only where the midpoint is further from it than a bound on f's 40-digit rounding error. The root is checked by sign at 80 digits, and anything uncertain falls back to evaluating f. An equivalence test against 1.0.0's solver asserts the same Decimal to all 40 digits.
- **T (the APR on actual dates; PR-FBX-60, R1-D-340):** `aprNominalOnDates` is tested against FinbyxCl's golden cases on flows from its own schedule engine (a hashed fixture, synthetic loans) and against RBI's 17.07 % on the Annex loan.
- **Supply chain:** one new runtime dependency, `decimal.js` 10.6.0 (MIT, past the 7-day rule), pinned exactly.
- **T (`applicability`: a wrong "does not apply"; R1-D-311):** an answer the decision needs and the profile leaves blank gives `needs_answer`, never "No" (the workbooks read a blank as "No"); a condition no rule could express gives `check_condition`. The default packs are generated from the filed models, each source checked against `SHA256SUMS` first, and a test rebuilds every pack line's formula from the pack and compares it with the filed workbook's, so a pack edited by hand or drifting from the model fails. A product's own pack is checked for its schema and for every code a rule names (`rule_pack_invalid`).
- **The contract cases (`@infrabyx/testing`, R1-D-312):** they carry the worked examples' inputs and stored results (fictitious entities only), generated from the filed workbooks at their SHA-256, never computed by the package they test. A lender's calculator is tested against the owner's figures, not against `regcalc`'s.
- **T (a cure cut short by a holiday; PR-FBX-61, R1-D-345):** the share-loan cure counts the working days of the calendar the caller passes; without one it counts Monday to Friday, as the model does. A calendar is a caller's function: regcalc calls it only with ISO dates, refuses an answer other than true or false, and stops after 10,000 days, so a faulty calendar cannot hang or mislead a result silently.
- **T / E (rules as data; PR-FBX-62, R1-D-346):** RATIO-M01's rules are evaluated by a parser of a closed language (figures, profile names, arithmetic, comparisons and six functions) into a tree, never by `eval` or `Function`; an unknown name, item or profile value is refused when the pack is checked, a division by zero is refused, and every expression is capped at 2,000 characters. The default pack is generated from the filed rules at their SHA-256 and checked against the master workbook's formulas. The securitisation pack refuses a rate, period or band looser than the Directions.
- **T (the oracles of the sector engines):** the filed sector masters hold no stored result, so their oracles are synthetic copies recalculated by LibreOffice Calc. The fixtures are hashed (`src/__tests__/fixtures/SHA256SUMS`) and hold synthetic data only. LibreOffice and openpyxl run only in the script that makes them, never in the package, a build or CI.
- **T (a corrected default pack; PR-FBX-64, R1-D-343):** where a filed model departs from the regulation, the correction is a listed row in `scripts/app-packs.mjs` with its citation, never an edit of the owner's filed workbook. The oracle test checks every workbook cell against the filed rows the corrections replace, then proves the shipped pack differs only in those rows, and fails once the refiled workbook carries the corrected formula (so the correction is dropped, not kept twice). A corrected return reads a blank asset size as `needs_answer`, never as below ₹500 crore.
- **T (a blank threshold read as 0; owner #234 (2), R1-D-349):** a breach-list entry whose limit or trigger is blank returns `null` with status `NOT_SET` and gives no RAG band, never 0, so a blank Board limit cannot read as a breach of a limit of 0 or hide an AMBER band. The workbook's 0 is listed as a model difference in the contract case, which fails a calculator that shows 0.
- **T (a wrong exposure or liquidity result; PR-FBX-71, R1-D-351):** EXP-M01 and ALM-M01 reproduce every formula cell of both worked examples; a single party, group, infrastructure-room or IPO figure, a regulatory mismatch limit, an LCR haircut, factor or minimum looser than the Directions is refused rather than taken, and a blank regulatory mismatch limit is refused. Names match without case, as Excel does; a name with a wildcard character matches only itself. **Residual:** exemptions and offsets the Concentration Directions allow are not computed (the caller enters exposure net of them, as in the model).
- **T / D (a reverse stress that understates the loss; PR-FBX-63, R1-D-352):** capital after stress and the closed-form reverse stress reproduce ST-M01 on all three scenarios; the bisection is bounded (at most 400 steps, an upper end beyond all capital and a year's profit) and refuses `no_solution` rather than return a figure that does not reach the floor; it is tested against the closed form. A minimum CRAR or Tier 1 below the Directions is refused.

### 3.109 Tenant entitlements (`tenancy/0020`; PR-FBX-43, #123, R1-D-107)

- **E (a tenant licensing itself, or one person licensing a tenant):** a version is written only on the platform's approved path: the insert policy needs a platform context and the action `tenancy.entitlement.change`, the service checks two different platform people (requester PLT_SUPER_ADMIN or PLT_FINANCE; approver a different PLT_SUPER_ADMIN or PLT_SECURITY_OFFICER), refuses services, support roles, tenant users and impersonations, and the table refuses a row whose approver is its requester. R4 (60-minute delay) in production. **R:** versions and notices are insert-only; both steps are ledgered in the tenant. **D (a licence lapsing mid-work):** a lapse or revocation refuses writes only; every record stays readable until the product's detach workflow, and the tenant is told of each grant, revocation and lapse. **I:** the tenant reads only its own licences and notices (forced RLS); of the two SECURITY DEFINER functions, `entitlement_status` reads only the transaction's own tenant and `entitlement_lapses_due` (the sweep's cross-tenant list) returns nothing outside a platform context; both are on the RLS lint's reviewed list.

### 3.334 The text in pictures and scans (`tesseract`, PR-OH-39, R1-D-620)

- **E (a hostile file attacks the reader):** PDFium and Tesseract are C++ and open what strangers send. They run as WebAssembly in a thread of its own with an empty environment, one for each file. A
  fault in them stays in their own memory: the host gives them no file, no network and no process. Residual: such a fault can falsify the answer for that same file.
- **D (a file that never ends or eats the memory):** each page and each file has a time limit, after which the thread is ended from outside, and each program a memory limit set in the host. The page is
  `UNREADABLE` and the next pages are read in a new thread. Two files at once in a process by default; the others wait, then are told to come back.
- **T (a failure looks like an empty page):** the outcomes are three types; a white page is `BLANK` only when it holds nothing that could have been drawn, and the adapter throws when the reader fails.
  Tests hold each of these. Residual: part of a page that was read can be missing; the guide says what a product may claim.
- **T (instructions hidden in a picture):** the text is data of the person who sent it. An agent gets it only as a data block (IPB-03-34).
- **T (supply chain):** four packages, pinned with their hashes, without install scripts and without dependencies. No scanner lists the faults of the C++ inside them, so their updates are read by hand
  with the 7-day policy.
- **I (the content in logs or left behind):** nothing is logged and nothing is written to a disk.

### 3.335 A mailbox as an intake (`imap`, `MailboxIntake`; PR-OH-38, ADR-0021, R1-D-621)

- **S (a forged sender):** the verdicts come only from the topmost `Authentication-Results`, and only when it names the server that the product has named; anything else is unknown, never a pass. A
  signature by another domain counts for nothing. Residual: a mail server that writes no such header while the product names it lets a sender write one; the guide says how to look.
- **T (the platform changes a mailbox):** the port has no method that writes, and the adapter opens the folder read-only and sends a few fixed commands (tested, also that a message stays unread).
- **S / I (another server, or a listener):** TLS from the first byte, version 1.2 or newer, the certificate checked against the name; no STARTTLS. The host must be on the platform's list as in India, and
  its addresses public; the address that was checked is the one connected to. The password goes out only after that.
- **D / T (a hostile mail server):** limits on each line, literal and number of lines, one deadline for the call. A literal is never read as protocol text. An answer that cannot be read is an error and not
  an empty mailbox.
- **D (a hostile message):** the limits of an inbound reply (§3.123) and its reader, whose time grows only with the size. A message that cannot be read or taken is set aside and does not block the next.
- **R / D (a message twice, or lost):** its row, the product's work, the place in the mailbox and the ledger entry are one transaction; the row is unique by the SHA-256 of the bytes. A message that is not
  handed over is given to a person in the same way, and if that fails the reading stops with an error.
- **I (mail in logs):** tables, ledger and errors hold hashes, sizes, times and verdicts, and no address, subject or word (tested). Errors name no host and repeat nothing the server said.
- **E (a file or a text that attacks the reader's user):** attachments pass the virus scan; the text is plain, without control characters or marks that turn its direction. Instructions in it are data.
- **Open:** nothing deletes mail at the provider. How long it stays there is the product's and the provider's rule.

### 3.336 A request altered between the maker and the executor (PR-LD-33, R1-D-625)

- **T (somebody with write access to the table changes what was approved):** the payload is compared with its digest at the approval and before the executor, sealed or not; the digest, the action, the
  classes, the maker, the checkers, the delay and what a checker is shown cannot be updated (trigger, `tenancy` 0049). Tested on PostgreSQL for an approval, a run, a run in the approver's name,
  `consumeIn` and a mandate.
- **R:** a refusal is a ledger entry written after the refused transaction; not for `consumeIn` and calls inside an ambient transaction, where the caller sees the error. The error names the request and
  nothing of its content.
- **D:** an altered request stays open until a person rejects or cancels it; its timer stops after five tries and tells the checkers.
- **Residual:** a write to `state` or `expires_at` is not caught here, and the owner of the tables can remove the trigger. Both need more than a product's own code has reason to do; the ledger holds no approval for
  such a request.

### 3.337 Tries at a one-time code at the same moment, and codes to a stranger (PR-LD-30, R1-D-626)

- **S (guessing a code with many tries at once):** a try is admitted and counted in one transaction under the row locks of the guard, so the back-off and the lock hold for tries at the same moment. Tested
  on both stores with twenty at once.
- **D (an outage locks customers out):** a try that the identity provider does not answer is taken back. A lock caused by a try whose code is right ends with it; another try's lock stays.
- **D (codes to a stranger from many accounts):** contact verification counts an address over all workspaces, ten codes in ten minutes. The count is under a hash in the platform's tenant.
- **D (using up a stranger's codes):** one asker can take the ten of a window; the owner of the address waits until it ends. The interval between two codes is not shared, and a refused asker takes none.
- **I:** the hash of a mobile number can be tried out by somebody who reads the platform tenant's rows or its ledger, which keeps it with the time; the ledger also names the principal of the product's
  context, so a product gives a neutral one.
- The codes of sign-in, a login change, a second login and an e-mail address follow in 3.340. While old and new processes run side by side, the old ones keep the fault.

### 3.338 A stricter approval rule dropped by a fault (PR-EQ-054, R1-D-627)

- **E (approving under a looser rule while the settings cannot be read):** only an unregistered key means that the tenant has no rule; any other failure refuses. Tested with the real engine: a checker whom
  the tenant's rule leaves out is refused by the rule, and by the fault when the rule cannot be read.
- **D:** approvals stop while the settings cannot be read. The same database holds both, so there is little that would have worked. One tenant's unreadable rule does not stop the timers of others.
- A tenant's list that names none of the action's own roles: 3.341.

### 3.339 Platform scope for one approved run of the timer (PR-EQ-056, R1-D-628)

- **E (the timer as a way into platform scope):** the timer has no platform role. The engine opens a context for one approved request, which the kernel knows by identity, with the `tx.ctx`
  of its transactions; any other copy, and all of them after the run, are refused. Only a service with `SVC_WORKFLOW` may ask, and only for a request of the platform's own tenant.
- **E (an approval inside the tenant used for a platform change):** the database records the scope of each decision from the transaction that makes it; one approval without platform scope is enough for the
  run to have none.
- **R:** the run's ledger entry names the service, the scheduled action and the platform scope.
- **Residual:** code that holds the application's database role can set the scope of its own transaction, as before; an executor runs with platform scope for as long as its transaction lasts, so it is
  reviewed like any code that platform staff run.

### 3.340 One address over all workspaces, for every kind of code (R1-D-629)

- **D (codes to a stranger from many workspaces):** every one-time code to an address is counted under its hash in the platform's tenant: thirty sign-in codes in ten minutes, ten of all other kinds together.
- **D (locking a customer out by asking for codes):** a device the customer has used before is counted but not refused by this count. On a new device the customer waits until the window ends.
- **I (does the address have an account, and where):** the count is made whether or not the account exists and with the same refusal, tested for an address with an account, without one, and with accounts in
  other workspaces.
- **Residual:** as in 3.337, the hash of a mobile number can be tried out by somebody who reads the platform tenant's rows. Somebody who asks from several workspaces can use up the codes of an address, so its
  owner waits for the window on a device that is not known yet. The two counts are apart: at most forty codes in ten minutes reach one address.

### 3.341 A list of checkers that shuts out every checker (R1-D-630)

- **E (approving under a looser rule than the organisation believes in):** the list is refused when it is saved. Where one is stored, requests, decisions, further levels and delayed runs of the action are refused;
  nothing falls back to the default roles.
- **R:** the refusal is ledgered in a transaction of its own (`approvals.checker_list.refused`), and `ORG_ADMIN` and `ORG_OWNER` get one task for each action. Inside a product's own transaction both share its fate; the refusal itself does not.
- **D:** the action stops until the list is put right. A list for the approval of settings blocks its own repair (OWNER-QUESTIONS #360).

### 3.342 A protection dropped because a setting could not be read (R1-D-631)

- **E / D (a fault of the database, or a stored value that is not usable, turns a limit off):** one shared reader tells "not set" from "cannot be read". Eight packages refuse or take the stricter side, the stops of the AI gateway included; the table is in
  guide §7mq. Each package has tests that fail with the old code.
- **E (an agent's action approved in the Work Inbox while a stop is on):** the executor of a Vidhi approval looks at the stops itself, so the way the approval came in does not matter.
- **I:** the log line has the key and what was done, never the value, the tenant or the message of the error.
- **D:** while the settings cannot be read, these calls stop. The same database holds the settings and the data, so there is little that would have worked. Mandatory messages still go out.
- **Residual:** a product's own code that catches the error and goes on is outside the platform's reach.

### 3.343 A step-up through a tenant's own provider (PR-LDC-86, R1-D-635)

- **S (an old session at the provider passes for a fresh sign-in):** Keycloak asks the provider for the age and refuses an answer whose signed `auth_time` is missing or older. One in the future passes
  Keycloak and is refused by `assertRecentSignIn`.
- **T (the person changes the request in the browser):** the request is pushed by the server; what is then put into the link beside the reference changes nothing. With `requirePushedRequests` any other request is refused.
- **E (the provider vouches for a second factor):** its `acr` and `amr` are not used. The level comes from the realm's own code or passkey, asked in that very sign-in.
- **E (a factor added by somebody who has only the provider's session):** the flow offers no enrolment.
- **E (a level given by a flow that is only half built):** `applyRealm` marks the flow as whole last, after reading it back, and a connection is bound to a whole flow only.
- **E (an earlier step-up passes for a new one):** `amr` keeps the factor for the session, as at the platform's own sign-in; the level does not, and is asked for anew each time.
- **D (guessing codes):** the realm's lockout counts here too, so somebody who can sign in at the provider as a person can lock that person out for a while, as at the platform's own page.
- **Residual:** the provider's word on when the person signed in is the tenant's own trust decision; one that lies about it weakens the first factor only. A product that counts the time of a sign-in for
  which it asked no age counts Keycloak's own time; guide §7ms says so.

### 3.344 A customer's second factor (PR-LD-12, PR-LD-28, R1-D-636)

The stranger here can read the codes to a person's address (a stolen SIM, a read mailbox), so can sign in as that person. Off by default.

- **E (a stranger adds a factor of their own to an account that has one):** every further factor, a removal and a new recovery code need a factor of the account, shown on the same device within five minutes.
- **E (a stranger leads the account, and its notices, away):** with a factor on the account, a login change, a second login and a verified email need a fresh factor too, at the start and again when the codes are entered.
- **E (a stranger uses the way back):** the recovery code is needed, or a colleague whom the product allows, with a factor that is older than the request, and then a wait of at least 24 hours. The person is told at every address at each step,
  and any factor of the account shown meanwhile ends the request. PostgreSQL refuses a shorter wait, a wait dated back and one's own confirmation.
- **E (a stranger is quicker than the person right after a recovery):** for seven days only the device that recovered the account may add the first factor or move the login. This is written down before the factors go, and it is
  taken back when nothing was recovered, so that wrong codes leave nothing behind. Only the device that asked for a reset can finish it.
- **E (two first factors at once):** a first factor is added alone. Of two at the same moment at most one stays.
- **E (Keycloak's own account pages remove a factor):** a session by code could do that at the realm's `account` client, without a notice and without a line in the ledger. `applyCustomerRealm` now switches that client and
  `account-console` off in every customer realm. A realm applied before this release has them on until it is applied again.
- **E (support staff switch a factor off):** no call of the platform does it for them; for somebody alone, two people of the platform confirm the person's own request (§3.364). Each acts for the customer whose device key signed it, and a session with an actor (`act`) is refused.
- **S (a passkey answer made for another site, person, tenant or moment):** Keycloak checks the site name and origins of the realm, the person's verification, the signature and the counter. The platform makes the challenge from 32 random
  bytes, binds it to the tenant, the purpose, the account and the device key, and takes one answer, right or wrong.
- **S (a passkey removed while it signs in):** the passkey and the account are looked at again once the session exists; it is taken back if either is gone.
- **E (a code alone, or a passkey alone, passes as MFA):** the platform sets `mfa` itself, only with both on one session and while the factor is young enough. The identity provider's own word is dropped.
- **D and T (guessing):** wrong factors count on a guard of their own: five in a row lock the factors for an hour, and a right code to the login clears nothing. The codes keep working. Keycloak's own guard stands behind it.
- **I (does an account exist):** the challenge of a sign-in names nobody and each refusal is the same. The ledger has hashes of accounts, and neither codes nor secrets. The secret of an app and the recovery code are shown once. Keycloak
  keeps the recovery code as a hash and the app's secret in clear in its database, as it does for staff: protect and encrypt that database as before.
- **D (a stranger with the codes stops the person's way back):** they can cancel a request, use up the three requests of a day, or lock the factors for an hour with wrong answers. They could also put a request of their own in its place and hope that it is confirmed: whoever confirms compares the code that only the person's own screen shows (§3.364). Two wrong answers within one second also
  make Keycloak refuse every sign-in to that account for a minute, as two wrong sign-in codes do today.
- **D (the platform's database fails after Keycloak made a change):** the answer still goes out, with the recovery code and the notices; `signedOut: false` says that something was not written down.
- **R:** every factor shown, request, confirmation and end is in the ledger.
- **Residual:** (1) An account without a factor is as strong as its address; the stranger can then add the first one, and the notice is what tells the person. (2) A colleague who is talked into confirming, with a person who ignores the notices for a day, gives a
  stranger the account. (3) Keycloak's administrators can remove a credential in its own console: keep that role under the staff rules. (4) The table of reset requests is kept until the owner decides on its deletion (OWNER-QUESTIONS #363).

### 3.345 A browser that signed out stays known (PR-OH-40, R1-D-637)

After an ordinary sign-out the thumbprint of the browser's key stays for up to 30 days, so that a stranger's requests do not use up the person's codes.

- **E (the kept key as a way in):** it signs nobody in. It only decides on which part of the limits a request for a code counts, and the request must be signed with the private key, which does not leave the browser.
- **I (more is kept than needed):** the thumbprint, the account and the day of the sign-out, in a table of its own. The row with the label, the session and the hash of the refresh token is deleted in the same transaction, or alone when the key
  cannot be kept.
- **T (it is kept longer than allowed):** the setting only shortens the 30 days, and an older key counts as a stranger's even before the job has deleted it. "Remove this device", "sign out everywhere", a revocation for a security reason, a
  change of login or factor and the end of the account delete it at once.
- **S (the next user of a shared browser):** gets the known device's part of the codes for that account, not the account. Nobody is told that the browser is known.
- **S (a session that outlives the sign-out; PR-FBX-1013, R1-D-652):** a browser that signed in twice has one key and two sessions. A sign-out and "remove this device" end every live session on that key; if one cannot be ended, the call fails instead of saying that it is done.
- **R:** every deletion is in the ledger with a hash of the account.

### 3.346 More kinds of evidence, and files inside files (PR-EQ-055, R1-D-638)

An evidence route can now take pictures from phones and scanners, text, recordings, e-mails and ZIPs. They are stored as they came, so the check has to find what is wrong with them; it cannot rewrite it away.

- **S (a file that says it is another):** the content is read against the declared type. Inside a ZIP or an e-mail the name gives the type, all names of a part must agree, and the sender's word counts only where there is no ending. Kept pictures, recordings and e-mails that hide a ZIP or a PDF are refused.
- **T (two programs read one file in two ways):** the readers here refuse what is ambiguous instead of choosing: a ZIP whose list and entries differ, bytes between or behind its entries, an e-mail with two types, two encodings, a type or a boundary that is not written in the plainest way, or a boundary that ends early. What is scanned is then what the person's program shows.
- **T (names that lead elsewhere):** absolute paths, `..`, drive letters, `\`, links, device names and names that differ only by case are refused; marks that turn a name round are reported.
- **D (a small file that becomes a large one):** entries, unpacked bytes, depth and pixels are counted together over every level, before the work is done. Every limit has a hostile file in the shared corpus. The structure is walked, not searched, so the time grows with the size only.
- **E (malware inside):** every file inside, and every part of an e-mail, goes to the same scanner as the upload. No scanner, no answer or an answer about other bytes refuses the whole file, also where refused attachments are only reported. A file that holds others is known by its content first, then by name and type; if it was not opened, nobody has scanned what is in it, and the e-mail is refused.
- **I (a place that the person did not know of):** a place in a picture or a recording that is kept as evidence is shown first; without the person's answer nothing is stored. It is never taken out in silence. Places and names inside are personal data: they are in the answer, and in no log or finding.
- **R:** the SHA-256 of the file as it came is the evidence; the ledger gets the steps and labels.

**Accepted:** nothing here can draw a HEIC, so its picture is not decoded, only its structure is read, and the person who opens it relies on their own program. Places in a camera maker's notes and in pictures inside PDF and Office files are not looked for.

### 3.347 Pages as pictures (PR-LD-29, R1-D-643)

A new adapter opens a file, which can be a stranger's, draws its pages and stores the pictures.

- **I (what was hidden is still in the file):** the copy is made of pictures only. Text under a blacked-out place, pages that were left out, attachments, scripts and names are not in it; a comment is, when it shows on the page. The place is black in the dots before anything is encoded, with one dot more on each side. Tests search the copy for the words.
- **I (the wrong place is blacked out):** places are parts of the page as it is seen, turned pages too. Another unit, a page that is not there or not in the copy, a place without size, a number given as text, and an empty list are refused.
- **I (a mark that shows too much):** the guide asks for the masked address.
- **R (who passed it on):** the mark is in the picture, across every page and at its foot. It is a deterrent, not a proof: it can be painted out, and a screen can be photographed. The guide says so.
- **T, E (a file made to attack the reader):** the program that opens it (PDFium) is WebAssembly in a thread of its own, without file, network or environment. A fault in it stays in its own memory.
- **D:** limits on bytes, pages, dots, time for a page and for the call, memory, the pictures of a call together, and files at once in the process. The thread is ended after each call. A page that cannot be drawn refuses the whole call.
- **T (a copy that lacks something in silence):** the program leaves out what it cannot read and says nothing. So the platform's own parser first looks for pages that the file does not count, drawings that are lost, fonts that are not in the file, and pictures too large to hold; each refuses the call. The program's own refusals of memory are watched too.

**Accepted:** a damaged picture inside a page is drawn as an empty place without a word from the program, and so is a form nested over 35 deep. A file with a password that opens without one is not looked through first, because that parser reads no encrypted file. The copy cannot be read by a screen reader.

### 3.348 A company's values in a register row (PR-LDC-75, R1-D-641)

A derived column can read a value that the tenant set.

- **I:** the value is read in the row's own transaction with the tenant's context, so row-level security answers with its rows only.
- **T (a value changed after the fact):** the values used are kept with the version. The version guard refuses to change them, and the approval and the ledger hold their digest.
- **I (a secret among the values):** they are kept in clear with the version; the guide forbids secrets there.
- **D:** a value that cannot be read refuses the row; the shared value is never taken in its place in silence.

**Search words (PR-LD-31).** A case number and the GSTIN of a company may be searched, a GSTIN with a person's PAN may not. A number with other marks between its groups is now seen as well. A person's number that the rule does not know can still be typed; the search text is not stored.

### 3.349 Staff copied from the staff realm (PR-LDC-83, R1-D-640)

`StaffRegister` writes who has platform roles from Keycloak into the platform's own tenant.

- **E (a realm administrator gives themselves a role):** they could already, where a product takes platform roles from the token. The job makes them an approver of emergency access too, so it is opt-in, and the guide says for whom. Every entry and change is in the ledger, and a new passkey on a staff account is announced as before.
- **E (a person of another tenant):** only accounts whose `tenant_id` is the platform's count, only people, and only roles that the platform knows.
- **D (everybody is taken out):** a list that cannot be read to the end, that leaves no administrator of today, or that lacks more than half of the staff, changes nothing until a person accepts it.
- **T (two runs at once):** the realm is read under the same lock as the writing, so an older list never overwrites a newer one.
- **E (somebody who left still approves):** a person who left keeps no platform role, also where the history of a named function keeps the row; the answer names the function to be ended.
- **T (somebody whom the platform disabled comes back):** a user who is disabled or deleted here is never entered again by the job.

### 3.350 Content of one tenant (PR-UDF-147, R1-D-642)

Texts that a tenant writes for its customers are in `cms.tenant_content`, apart from the website's items.

- **I (another tenant reads it):** the table has no rule that shares rows, as the website's tables have. The public pages do not read it.
- **E (one person publishes alone):** the approvals engine refuses the writer, and so does the database.
- **T (another text than the approved one is published):** the approval holds the digest of the text; a text never changes after it was written.
- **S (platform staff speak for a tenant):** platform roles, agents and services can neither write nor approve; the engine refuses them for every action with `peopleOnly`.
- **T (script in a text):** it is kept as portable text with a fixed list of marks and safe links; anything else refuses the text.
- **An old text misleads:** each has sources and a review day of at most 366 days; from that day readers are told, and assistants leave it out.

### 3.351 Payment pages, settlements and refunds looked up at Razorpay (PR-OH-41, PR-OH-43, R1-D-645, R1-D-646)

- **S (a page of somebody else):** the address must be HTTPS on `rzp.io`, and the router checks it again. The host is published only while pages are on. Razorpay's short host serves every merchant, so an address is only taken from Razorpay's own answer to our key, never from a person.
- **T (another amount, or two pages):** one amount, no part payments, a reference made from the idempotency key; a repeated one answers the same page or is a conflict. The amount in the answer must be ours. A page that was made but whose answer we do not take is unknown, never "not made".
- **R (paid or not):** a browser that returns proves nothing. The state comes from Razorpay's own record or a signed webhook.
- **T (a refund paid twice, or called "not made"):** the whole list of the payment's refunds is read first and again after a refusal. A refusal about a used reference, or a conflict, without a refund to show is an unknown outcome, which goes to a person. An answer without its list is an error, never "none". **Accepted:** `findRefund` can say `absent` while a refund is still on its way; the contract and the guide say that this is never a reason for a new key.
- **T (a figure made up):** a settlement line exists only when its entries add up to what was paid out. A list that does not end is refused, never cut.
- **I:** no name, phone number or address of the payer goes to Razorpay; the description is the caller's and is said to be public.
- **E:** off by default, refused with a live key; `kill.payments` stops new pages. Nothing here moves money: refunds keep their two people.
- **Not yet proven:** the vendor's own behaviour [VERIFY], until a run with its test account.

### 3.352 Billing events between the Hub and the products (PR-OH-42, R1-D-644)

- **I (a loan or a person in a bill):** strict shapes: an unknown field is refused by who sends and who receives. References are read for a PAN, Aadhaar number, phone number and e-mail. **Accepted:** a GSTIN holds a PAN, a person's own in a sole proprietorship; a tax invoice must have it. A quantity and an invoice number are not read, because a count of ten digits looks like a phone number; both have a strict form.
- **S, T:** the three signed types are regulated messages (§3.6); an entitlement also carries the Hub's own signature. The shapes check the form, and the receiver checks the signature.
- **T (counted twice):** each has the Specification's key, with the tenant where it has it. A plan's revenue has a meter that ends with the plan, because that key has no plan.

### 3.353 A checker reads the values of a request (PR-FBX-115, R1-D-651)

Until now a checker saw the names of the changed fields only. The values are of any class, up to SENSITIVE.

- **I (somebody reads who may not decide):** the rule is the one of `decide`, in the same transaction: pending, not over, this level, this person's roles and entity now, not the maker under the user's id or the subject, not somebody who has decided. A tenant reads its own requests only.
- **E (an agent, a service, a session with borrowed rights):** refused before anything is read.
- **R:** the entry is written and committed before the values are given back; inside an ambient mutation (`kernel.ambient`) the call is refused, because that one could still be undone. The entry holds no value.
- **T:** the payload is checked against the hash the request was made with, as in `decide`.
- **Accepted:** a checker who may decide can read, and then decide nothing. The ledger shows it.

### 3.354 A product's own approval in front of the settings guard (PR-FBX-1011, R1-D-648)

Changes §3.287 in one point: the guard's list of accepted actions is no longer one fixed name.

- **E (an action nobody meant):** only a key's rule names actions, 1 to 8. The rules come from the registry and are written by the migration role; the application role cannot write them.
- **T (a request about something else):** key, tier, scope and value are compared with the payload, as before. For a named action a sealed payload is refused, because the database cannot read it, and so is one that leaves out any of the four: a missing value is not an approved removal. The service checks the action too, for a database whose rules are not loaded yet.
- **T (the same approval twice, too early or with too few people):** unchanged: each request once, after its delay, with its approvals.
- A key under no maker-checker, or a locked one, cannot have such a list.

### 3.355 The changes of one row, read with the capture's own rights (PR-FBX-116, R1-D-650)

`audit.row_changes` is `SECURITY DEFINER`: row-level security keeps PostgreSQL from using the index for a JSON key.

- **I (another tenant's changes):** the function takes no tenant. It uses the transaction's, in the words of the table's own policy, and without one it gives nothing. Only `app_rw` and `app_ro` may call it, who read the same rows before.
- **E:** a fixed search path, one query, no dynamic SQL, no write. It is on the reviewed list of `infrabyx-rls-lint`.
- **D:** at most 500 changes in a call.

### 3.356 Events of returns and bureau files (PR-FBX-112, PR-FBX-114 (1), R1-D-649)

- **I (a borrower in an event):** the known fields are checked by form; an unknown field passes, as for the other Ecosystem events. A bureau event also refuses fields named for an account number, a name, an address or an identity number, at any depth, and values that read as PAN, Aadhaar, phone number or e-mail. **Accepted:** a loan account number under a harmless name cannot be told from a reference.
- **T (a revised return dropped as a copy):** entity and run join the key of `ReturnStatusUpdated` when they are given.
- **R:** `BureauFileSubmitted` is a regulated message (§3.6).

### 3.357 An incident at the provider and its notices (PR-FBX-111, R1-D-653)

- **I (a tenant learns whom else it affects):** the incident, its tenants, what waits, its request and the reason of a rejection are the platform tenant's and are read only in a platform context, by row-level security. A notice is read by its tenant and by the platform tenant. **Accepted:** a writer can name another customer in the text; the form warns and the second person reads it first.
- **I (personal data in the text):** an Aadhaar number or a PAN is refused; a name cannot be recognised. The text waits sealed and is never in the ledger, the inbox or the event.
- **S, E (a false notice):** two people of the provider, in person; an agent, a job, impersonation, break-glass and an elevation are refused, in the service and again in the executor, however the approval is given. The executor compares the user's id and the subject of both people, and sends only a request that `requestNotice` wrote. PostgreSQL refuses a notice outside a platform context and one with the same writer and approver.
- **T, R (a notice changed later, a late one hidden):** every row is written once, also for the owner of the tables. The due time is two hours after detection and `late` follows from the times, both by a check in the database. **Accepted:** one operator alone can withdraw a tenant that was told nothing. The list and the ledger keep it with the person and the reason.
- **D (nobody is told):** `due` lists what is late or soon late; the alarm is the product's. If the product's hook fails, the notice is not sent, and the request stays to be approved again. The notice and the end of its request are two transactions; the request's id is unique among the notices, so a repeat sends nothing twice.

### 3.358 Keys and backups in the recovery region, and small sizes (PR-FBX-110, PR-FBX-113, R1-D-654)

- **I (a deleted tenant that can still be read):** with `replicaRegion` a tenant's key is in two regions of India; others are refused. A deletion finds every copy from the key itself, tries each, and fails while one is left, also when the copy it was given refuses or is gone already. **Accepted:** disabling a key by hand, or changing its policy later, reaches one region only.
- **T (an alias that names another key):** refused, never moved. **Accepted:** if both regions make the same new tenant's key at the same moment, each may get its own, and every later call is refused until a person removes one. No key is given out in that state; only one region makes tenant keys. The copy gets the policy of the original, not AWS's default.
- **S (the login to Vault):** the service account's token goes only to the configured host. The client token stays in memory, is replaced before it ends, and is in no log, error or printed object. A failed login fails closed.
- **T (two versions with one label):** only a number or a lower-case UUID enters the label of a blind-index key, so no version can name another tenant.
- **I (the copied backups):** encrypted under the platform key's replica and kept as long as the originals. Production cannot switch the copy off between the two reference regions.
- **D (a small environment):** a size changes capacity only; a value that takes a redundancy away is refused when the plan is made. **Accepted:** burstable types slow down, or cost more, under a long load.

### 3.359 A stored hash of a value that can be guessed (PR-EQ-064, PR-OH-44, R1-D-656)

- **I (a reader of the ledger or of a table finds the number behind a hash):** the ledger gets no hash of an address, a login or a visitor, also not from the clean-up. The digest of a rule's decision covers sealed inputs by their ciphertext. The rows of codes, second logins, idempotency keys and issued documents hold an HMAC under the tenant's key once the product gives one, and so does the id of a new ZITADEL account. **Accepted:** without `hasher`, and in its first deployment, those rows and the ids of new ZITADEL accounts are plain hashes as before, and the ledger names such an account by a hash of its id; entries already in a ledger and the ids of earlier ZITADEL accounts stay; digests of settings and ledger entries keep the form that IPB-02 checks. The digest of a sealed approval is in §3.375.
- **S (one login on two accounts, held under two forms):** every form is looked up before a link and once more after its row is written; the later one is undone. The key is given in two deployments, so that every replica knows every form before one writes it. **Accepted:** a product that leaves the first one out has this gap for the length of its deployment; the guide says so.
- **D (a lost or replaced key):** an idempotent retry is refused, never run twice. A second login moves to today's key at a proven sign-in; one that was not used since its key was dropped is not found, and a sign-in with it opens a new account. The counters of codes start again with each key.
- **E (the row of a second login moves while something else happens to it):** a removal looks again until the row is gone, and a change of the first login is made only when the identity provider confirms that login, and is taken back when it cannot be finished.

### 3.360 A database connection that is lost (PR-LD-44, PR-UDF-159, R1-D-657)

- **D (one closed connection ends a whole process):** each lent connection and each pool has a listener. The transaction fails and rolls back; the connection never returns to the pool.
- **I:** the log line and the metric hold a fixed text, the depth and the server's code; no query, tenant or address.

### 3.361 Erasing a stored file (PR-EQ-060, R1-D-658)

- **T, E (a file is erased that must stay):** off by default. Retention in either mode, the store's legal hold and the audit bucket refuse, for every version and in both regions, before the first removal; S3 refuses once more by itself. **Accepted:** the port does not know the product's holds or approvals; the guide says so, and the erasure run of the plan checks them.
- **I (a copy that stays unseen):** older versions, delete markers and the replica are removed, and a second listing proves it. A copy to a bucket the adapter does not know, by a rule that is switched off now too, and one still on its way, refuse. **Accepted:** a copy that somebody made outside these buckets, one made under a rule that was deleted since while another replica is named, and the database's backups are not reached.
- **R:** the caller writes the ledger entry; the answer has only counts.
- **E:** the rights go to the job that erases, not to the API.

### 3.362 The owner's answers on sign-in (#361, #363, #365, R1-D-659)

- **E (a customer's passkey used by somebody else counts as two factors):** the passkey is accepted only when the device checked the person, by PIN or biometrics, in this one sign-in. **Accepted:** somebody who knows the device's PIN passes as the person; a bank card with a PIN has the same limit.
- **R (a reset request is gone when it is asked about):** 90 days after its end only, held by PostgreSQL, and the ledger keeps who asked and who confirmed, as hashes. **Accepted:** when the account closes, the request goes at once.
- **S (a one-time code of a staff member seen by somebody else):** it is valid for up to 30 seconds longer, works once and only with the password. Five wrong ones lock.

### 3.363 Removing a list of checkers that blocks its own repair (#360, R1-D-660)

- **E (the platform changes who may approve in an organisation):** only one key, only to nothing, and only while nobody can approve with it; checked at the request, at the approval and by the settings guard of the database. Two different people with different roles, in person. **Accepted:** the two of them together can do it without the organisation's letter; the reference is in the ledger, and the owners are told at once.
- **T (a request with another payload under the same action):** the executor compares key, tier, organisation and value, and the guard compares them once more.
- **R:** the request, both people and the removal are in the organisation's own ledger.

### 3.364 Second factors reset by the platform, for somebody alone (#362, R1-D-661)

- **S (a stranger who reads the person's codes asks for the reset and talks the platform into it):** the request alone does nothing. One person checks who is asking by a way that does not run through the login, another confirms, the person is told at every address, and 72 hours pass; a factor shown meanwhile ends the request, and so do the person and either of the two. **Accepted:** a stranger who holds the login, passes the identity check and whose notices nobody reads for three days gets in.
- **S (a stranger puts a request of their own in the place of the person's):** whoever reads the codes can cancel the person's request and make another one, and the real person would then pass the check for it. Each request has a code of eight letters that only the device that asked shows; `check` refuses without it, and the platform's list never shows it. The same code is there for a colleague who confirms, where the product shows it to both.
- **E (one of the platform's people alone):** two different people with two roles, in person and from the platform; one person under two ids is refused in the code, and PostgreSQL ties each step to the role and the id of the sign-in (`connectors/0026`). They never see or set a factor. **Accepted:** the database compares ids; that two ids are one person is known to the code only.
- **E (used where a colleague could have confirmed):** the product says who is alone and is asked at every step.
- **T (a shorter wait):** a table constraint holds 72 hours from the moment of the confirmation, and that moment must be now.
- **I:** the row and the ledger hold a case reference and how the check was made, never a document number; the screen says so.
- **D (notices that fail):** the request keeps whether the person was told at every address, every later look shows it, and the screen asks to send again. Either person can stop an open request at any time.

### 3.365 Small functions for the products (PR-EQ-057, 059, 061, PR-UDF-151 to 154, 160, PR-LD-39, 40, 42; R1-D-662)

- **E (`reassignFor` used to give an item to the person it excludes):** refused, and nothing of that call stays. Who may hand items over is the product's own check before it calls; row-level security keeps the call inside the tenant.
- **T (`publishCheck` moves a date before the approved one):** refused with `IPB-RULE-003`, in the publishing transaction.
- **E (`makerRoles` names a platform or agent role):** refused when the service starts. The approval by another person stays.
- **S (a link in a consent text leads elsewhere):** `consentTextParts` takes a path of the site or an https address, never `javascript:` or `//host`.
- **T (a consent text shown with a gap):** a missing name is refused, so the ledger's version is what the person saw.
- **I (new event fields):** the loan events still refuse amounts, a PAN and personal data; `total_repayable` is in the offer, which holds amounts already.
- **I (`accountLogin` tells a full phone number or address; R1-D-669):** only for the tenant and person of verified claims, never to somebody who acts for the person. **Accepted:** whoever holds the person's device session can read it, as they can read the person's data in the product; a session alone still cannot change it, that needs both codes.
- **I (`listOwn` shows somebody else's exports; R1-D-669):** the query names the asking person, the page marker too, and row-level security keeps it inside the tenant.

### 3.366 Papers joined, a PDF that is not kept, and the look of a paper (PR-EQ-063, PR-OH-45, PR-UDF-156, PR-LD-43; R1-D-663 to 665)

- **D/E (a prepared file attacks the joiner):** the files are from people nobody knows. They are read in the worker of `pdf-text`, with its limits on time, heap, objects and unpacked bytes, and after the AV port. Pages, files, bytes and joins at once have limits too. A picture is refused by its stated size before it is unpacked.
- **E (a paper brings a script, link or program into the file that a judge or a lender opens):** a new file is written from a list of the entries that draw a page, for every kind of object. An entry that is not on the list is not there. Tests look for scripts, attached files, addresses, form values and authors.
- **I (something that was cut off or hidden becomes visible):** each page's content is a drawing cut to what was visible, and so is a mark that goes past that edge. Layers stay hidden, also one that does not say what it is, and one that only the page has a name for. A photograph loses its place, time and owner.
- **R (something that was visible is missing in the joined file):** a filled field or a text note without a drawing of its own is refused, with the number of the file. Fields and marks with a drawing become a part of the page, so that programs which know no form show them too. So is content that is not there or is packed in an unknown way.
- **S/T (a joined file is taken for the signed original):** signatures are not taken over, and the guide tells products to keep each paper as it was sent. `stamp` adds to a file without changing its bytes, so a reader shows an earlier signature as "changed after signing".
- **S (a paper imitates the strip or an index link):** the strip stands below each page and is drawn before the paper's content, which is a closed drawing cut to the page. Open strings, layers, pictures and clips, and content packed in old ways, are tested against it with two drawing programs. Links count only in the file that the product names as its index, and lead only to pages. A mark without a drawing is measured by its points, not by the box that it states.
- **D (a paper draws the page from inside the page, or has lists without end):** the names of the page's drawings hold a hash over all the papers. The lists of a mark have a limit in length and depth.
- **I (a pay slip lies in the storage unsealed):** `renderHtmlBytes` never calls the storage. A contract case counts the writes, against the real renderer as well.
- **T/I (a style sheet ends its element, or fetches an address that tells who reads):** `<`, backslash, `@import`, `image-set()`, `src()` and addresses other than `data:` are refused, and the page's CSP still forbids every fetch. The colour is six digits, a typeface's name is letters and digits, the words of the logo are escaped.
- **D (a logo that unpacks to gigabytes):** at most 1 MiB and 4 million dots, checked before unpacking, and unpacking stops at the stated size.
- **T (a page's content hides a stamp or a watermark that is added to it):** open text and layers are closed first. Content that programs may read in more ways than one becomes a closed drawing before the mark is added, and content is written as it was read here, not as a stream that another program may unpack differently. Layers that the page's drawings may leave open are closed, or the page is refused where they cannot be counted. Of a file with layers, and of one with signs that programs may find other objects in it, every object that the document reaches is written again as it was read here. Such signs are also a reference to an object that no table lists, an object that one table lists twice, and a later copy of an object that a program would find if it searches the file. Two drawing programs were tried on thousands of random pages.
- **S (a page draws the stamp by itself, larger or in another place):** the names of what a stamp adds hold a hash over the file, so no page can know them. Their object numbers are none that the file refers to.
- **Remaining:** what a paper shows is not judged. White text, or words drawn as a picture, go through as they are. Drawing programs differ in rare cases that this reader does not know. Such a difference stays inside the paper's own drawing. A paper's own mark that covers its whole page also covers a stamp that is added later.

### 3.367 Menus that post, a website's menu, and drawings by name (PR-EQ-058, PR-UDF-150, 155, 157, 158, PR-LD-35 to 38, 41; R1-D-666)

- **S/T (another site signs a person out, or uses a menu's form for something else):** an entry that changes something posts a form and carries the product's token as a hidden field. The part has no default address and no default token. The product checks the token on the server, as for every form.
- **T (a name of a drawing brings script or an address into a page):** the name is checked as letters, digits and hyphens when the content is saved. The platform never makes an address or markup from it.
- **D (a panel that cannot be closed covers the page):** without script the panel's own button closes it. Esc never closes a layer below another one that is open.
- **I:** nothing new is read or sent. Counts and texts come from the product.

### 3.368 A database nobody checked, an address in the consent record, and the platform's own clean-up (PR-LD-45, 50, 51; R1-D-668)

- **S, I (somebody between the app and its database):** from staging up an app does not start unless it declares and sets `verify-full`, for `DB_URL` and for any other variable that holds a PostgreSQL address. `databaseConnection` checks the certificate and the name, sends nothing before that, and is not turned off by `NODE_TLS_REJECT_UNAUTHORIZED` or `PGSSLMODE`. **Accepted:** an app that declares the settings and then opens the database in its own way is not seen; a review looks for `new pg.Pool(` without `databaseConnection`.
- **T (TLS turned off in the address):** `sslmode`, `ssl` and the like in the address are refused at the start and by the function.
- **I (an e-mail address that outlives the request it came with):** the consent record holds the keyed address hash C-23, or a name used once. **Accepted:** the same hash is in NOTIFY's suppression list, so who reads both tables sees that they are one person, not who. Records from before keep the address until their end (#373).
- **I (counters and codes of the platform's own tenant that stay for ever):** the sweep runs for it without a row.

### 3.370 The functions that look past row-level security, on a managed database (R1-D-671)

- **D (nobody gets in when it matters):** where the owner is no superuser, emergency access and staff elevation were always refused. The functions behind them now belong to `svc_access_reader`, whose policies let it read those tables. All database tests run with such an owner.
- **E (an application role that becomes the reader):** the role cannot sign in, no role of the platform holds it, and `rls-lint` names one that does. Its functions answer what they answered before: a live access of the caller's own, or a list for the caller's own tenant.
- **E (the owner of the database):** it holds the role, since it created it, and so reads those tables without a tenant. It could always change their policies. Its login is for migrations only.
- **T (a table retired with rows in it):** the owner lifts the force from its own table to count, under a lock that keeps everybody else out, and puts it back before the drop. Rows still refuse the retirement.

### 3.369 What every erasure shares, switched off (PR-LD-17, 20, 24; R1-D-667)

- **E (one person, an agent or a service erases):** the setting and the code name the same decision. A user asks, others approve with a fresh proof, one of them closes and starts. PostgreSQL checks the number of people, the waits, the 30 days and the order again. Two accounts of one person count once, by user id and by subject. **Accepted:** two accounts with different subjects are known to be one person only where the product says so (`samePerson`).
- **E (who opened the switch uses it):** everybody who changed, prepared or approved a value of the setting is refused.
- **T (a hold that comes a moment too late):** placing a hold and each batch take the same lock, and the checks are asked again before each batch. **Accepted:** a product that places a hold without `lockErasures` can lose this race by one batch.
- **T, R (the register is changed or loses a file):** its files are signed, chained and under a compliance lock. An empty register, a gap or a file that cannot be read is "not known", and then nothing starts. The entry is written after the start and before the first deletion, so it always means a purge that nobody can cancel. A new signing key reads the old files only when the old key is named.
- **D (a restore lets erased data come back):** after `mark` nobody but two named officers signs in until the erasures have been repeated. A repetition touches nothing newer than the cut-off. Meanwhile nothing lapses, starts or is cancelled, and what the register holds wins over a restored database that says cancelled. PostgreSQL repeats only what the register holds, with enough approvals in it, and only while a restore is marked; the service compares each entry with its signed file. **Accepted:** whoever can write SQL as the app role in the name of a security officer could mark a restore and write a false entry. Both are in the ledger. **Accepted:** a restore step that forgets `mark` is noticed only where the register is ahead of the database.
- **D (a storage that does not answer locks everybody out):** what a process found before still counts. A process that starts while the storage is down lets nobody in but the officers, and only in a product that erases.
- **D (one erasure that fails keeps everybody out after a restore):** each is repeated by itself. A purge that fails is held and stays closed, and the others sign in. **Accepted:** one whose data cannot even be closed again keeps everybody out until its cause is mended.
- **R (a refusal leaves no trace):** each refused step of a person is in the ledger, with the reason in its name and the id of who tried.
- **I (personal data in the evidence):** ledger, report and register hold ids, counts, places and reasons, never a name or an address. Ids still point to people, so the register is personal data and few may read it.

### 3.371 Erasing a customer's account at the identity provider, switched off (PR-LD-17; R1-D-672)

- **T, D (the wrong account is deleted):** the adapter reads the account first and throws unless it belongs to the tenant of the erasure. An account made after the start of the purge stays, with its rows. No answer, or an unclear one, stops everything; a bare 404 is unclear.
- **S (a sign-in that passes the closing):** each row of a session or a login takes a lock that the closing takes alone, and PostgreSQL refuses the row afterwards. The session made at the provider is ended. The platform's own revocation does not wait for the provider.
- **S (somebody gets the id of an erased account, and with it what was left under it):** a hash of the id stays, and an id with that mark is never given again, from the start of the purge on.
- **T (another way uses the erasure's rights):** the delete rights hold only inside a batch of a started erasure that is not held, and only for an account whose removal at the provider is noted. The mark is written only by the closing, a repetition after a restore or a batch, and only for an account that the erasure names.
- **D (an account of the list that somebody has begun to use):** it is looked at again under the lock of a first sign-in. Any session, record, link, code that still works, or doubt leaves it as it was.
- **I (who asks for a code learns that an account is being erased):** before the purge the answer is the usual one until the code is right. **Accepted:** from the start of the purge until its end, usually minutes, the request for a code is refused, because the row would be new personal data.
- **I (what the identity provider keeps):** ZITADEL's event store keeps the phone number or address of a deleted account. The report names it and never says "done" there (OWNER-QUESTIONS #375). Keycloak's database is not searched after the deletion; its backups and logs are the product's to name.
- **I (what stays):** the id in the request, the register and the ledger entries of what the person did; the hash of the id; counts of codes under a hash until the daily clean-up. The hash of an id has no key; the id is random, or at ZITADEL itself a hash of the login. **Accepted:** who holds the login and ZITADEL's organisation id can find out that this account was erased.
- **R (a place that nobody named):** the handler is not made without the product's answer, and the guide lists what the other packages keep. **Accepted:** the platform does not find a table that the product forgot; PR-LD-20 looks for tables by their tenant column.

### 3.372 Erasing stored files, switched off (PR-LD-24; R1-D-673)

- **E, T (a file of another tenant):** every key is checked against the tenant of the erasure at each step, besides the adapter's own check.
- **T (a file that must be kept):** Object Lock in either mode, the store's hold and the audit bucket refuse at the request and again at each removal, and S3 itself refuses last. Only the versions that the closing noted are removed, and in a repetition after a restore only what is older than the first start; newer content stops the erasure of that file, at the start too.
- **R (a report that says more than is true):** every file is listed again before the product's rows go and again at the end, in both regions, open uploads in parts included. When the store gives no clear answer, no report is signed and the next round asks again. A noted bucket that is not looked at any more stops it.
- **D (one locked file holds up the rest):** it is passed by with its reason and tried again later; the erasure is held, not ended. The database gives the time of a try, so nobody can put it off for good. A wrong mark "erased" is found by the last look, and the file is tried again.
- **I (what stays):** the hash of a key and two times; the request and the register hold the keys. A key has no name or address in it.
- **Accepted:** the store is called inside a transaction that holds the lock of all erasures of that tenant: 20 files at a time while files go, and all of them (up to 500, ten at once) at the request, the closing, the start and the end. A copy that an earlier replication rule made is not found. A legal hold that is placed at that moment waits for it.

### 3.373 Erasing a whole workspace, switched off (PR-LD-20; R1-D-674)

- **E, T (rows of another workspace):** a role of its own deletes. It cannot sign in and bypasses nothing: its row policies show it the transaction's own workspace alone. Its two functions take the name of a table from a list that only a migration writes, and refuse outside a batch of an erasure of that workspace that a person has started. A test fills every table for two workspaces and compares the other one before and after. A foreign key acts for the table's owner, whom no row policy stops: a row of another workspace that points here by mistake stops the erasure. In a table with partitions a row is found by its place and its partition together, and every rule is asked again for the row that goes.
- **T (a row that must stay goes along):** a row goes only while no row of the workspace holds it, so `on delete cascade` never reaches a kept row. **Accepted:** `on delete set null` empties the reference in a kept row; a product that needs it gives the parent a rule. The request stops when a table with kept rows points to one without a rule.
- **T (a guard that is passed by):** the rules that forbid a deletion stay for everybody else; they let this one role by. A trigger that was always on, or off, stays so, also in one partition. A rule with a condition of its own is refused in the migration, so nobody weakens it by accident.
- **I (a table that nobody thought of):** the request stops at a table without a name in the list. A new table of a package or a product is therefore named, or no workspace can be erased.
- **D, S (work in a closed workspace):** the database is asked in every transaction, also for the service readers and the relay. Only code that takes `inClosedWorkspaces` goes on. Reviewed uses: the erasure, its repetition after a restore, the consent, trust and model-log clean-ups, holds, and the checks of the ledger.
- **T (a file that must stay):** a lock with a date and the store's hold are refused by the store; a file that a kept row needs is named by the product for each batch.
- **R (a report that says more than is true):** each part of the workspace is given or has a reason; the reasons, the locked files and what lies elsewhere stand in the signed report. A place ends after a whole pass that found nothing.
- **Accepted:** counting the files of a workspace lists all of them, at the request, and at the end. The list of tables cannot say whether a product's reason is true; a person reads it with the request. A person's account at work stays, and the platform cannot see whether another product uses it. The database's owner can change the list, as it can change everything.

### 3.374 Taking in a tenant's own files, switched off (PR-FBX-104; R1-D-675)

- **I (a clear file that stays behind):** the file is read and checked in memory first. A clear copy is in quarantine for the scan only, its place is noted before it is written, and it is erased with all versions once the sealed form was read back with the same hash. A job settles what a stopped process left, one after the other also when some fail, and looks again for a day. Taking a file inside a product's own transaction is refused, because that could take the note back. A store without versioning is refused before the first copy. **Accepted:** until then, about an hour, the copy lies in the encrypted quarantine bucket; without the job it stays.
- **I (a value in a message):** findings, errors, the log and the ledger hold file, row number, column and code. A code of the product's own rules has a fixed shape and no room for a value; the product is told not to put one in.
- **I (guessing a row or a file from its hash):** hashes of files and ids have a key for each tenant and batch.
- **T (a sealed row that is moved or changed):** each is bound to its file and number (AES-256-GCM). A missing row stops the reading.
- **E (somebody reads without a reason, or an agent does):** an agent is refused. The purpose and the rows are logged and committed before anything is opened, and never inside a transaction that could still fail. **Accepted:** the store does not know who may open rows in a product; the product checks that. A person with a purpose can open a whole file, and the log shows it.
- **T (a harmful file):** the scan must release the very bytes that were sealed. Cells are text and never run. Size, rows, and time of the dry run have limits.
- **R (an old result for new files):** a file that comes in during a dry run makes its result void, and one that comes later removes it. **Accepted:** the application's role can mark a batch as checked in SQL; the result decides nothing by itself.
- **T (rows deleted too early, or not at all):** the database lets sealed rows go only for a refused file or a deletion that is noted, and for the erasure of the whole workspace. A deletion needs a closed batch, its days, no clear copy left, and a used approval for this batch: the database looks at each. The code adds the hour and the legal hold. **Accepted:** the application's role can write a false approval in SQL, as for every approval; the ledger does not show one then. A deletion that stopped goes on.
- **D (large files):** 18 MB and 200,000 rows for a file, one file for each template. **Accepted:** the whole file is in the memory of the process while it is taken in.
- **Accepted:** real data in a rehearsal cannot be recognised; the person who opens the batch says that it is invented.

### 3.375 The digest of a sealed approval, and a session answered from memory (PR-FBX-1015, PR-LD-52; R1-D-678, R1-D-681)

- **I (a reader of the requests or the ledger finds a sealed value by trying):** the digest of a sealed payload is taken with 256 random bits that are sealed with it. Whoever cannot open the payload cannot check a guess. When the tenant's key is destroyed, the digest says nothing any more. **Accepted:** requests and ledger entries from before keep the plain digest.
- **T (a payload altered in the table):** as before, the digest is compared when the payload is opened, before it runs and before a checker sees it. The executors of documents, templates, tenant content and registers compare the payload that the engine has checked with their own record, so an approval cannot be used for another one.
- **I (`covers` used to guess):** it is a method for code that makes the payload again from its own record, and no endpoint of ours offers it. Its description says that a person's guess must not reach it.
- **S (an older session after a new sign-in):** a change clears the kept answer of its key and stops a read under way from being kept. On another replica an answer from before the token, or up to 75 seconds after it, because the clock of the identity provider may be behind, is read again. **Accepted:** with a clock further behind, the older session is answered for up to 15 seconds, as before.
- **D:** during a deployment an old replica cannot run a sealed request of a new one; nothing runs. A person can decide again. A run after a delay is given up after five tries, some eight minutes, and is then started by the product with `ApprovalsEngine.execute`. The guide says so.

### 3.376 Duties of a record, QR codes, several resets at once (PR-LD-53, PR-LD-54, PR-LDC-87, PR-UDF-162; R1-D-682 to R1-D-685)

- **I (a duty shows what somebody may not see):** every list and every step asks the product who may see the record. A record or a duty that the caller may not see answers as not found. The new owner must be able to see the record. The inbox item has no word of the duty. **Accepted:** the product's answer is as good as its own rule. An owner who loses the right to the record keeps an item that is there already, with its day and its link, until somebody assigns the duty anew; no new one is raised, and the daily job names the duty. The cursor of a list names only a duty of the page.
- **I (another workspace or legal entity):** forced row-level security on both tables, as for the obligations.
- **R (a closed duty altered later):** the database refuses a change to a closed turn and to an ended duty. There is no right to delete, except for the erasure of the whole workspace. Every step is in the ledger, without title or note.
- **T (two people close the same turn, or a former owner does):** the duty is locked, and both are looked at again under the lock.
- **E (an agent closes a duty):** agents are refused in every step that changes one.
- **T (a day that is wrong because a list is missing):** a year without a list is never read as a year without holidays; the turn says that it waits. **Accepted:** a wrong list gives a wrong day; the product says where its list came from.
- **T (a QR code that leads elsewhere):** the text comes from the product and is drawn as it is. The page has no script, and the code is drawn as an image inside it. **Accepted:** nobody can see on paper what a code says before scanning it; the product checks its source.
- **D (many QR codes, or a long list):** one code is at most 177 by 177 modules and a document has at most 100. A list reads 200 duties at a time until its page is full. **Accepted:** for somebody who may see hardly anything in a very large workspace that takes a while; the guide asks for `until` or `ownerId`.
- **I (`openResetsOf`):** it reads inside one tenant and checks no right of the caller; the product passes only accounts that the caller may see. At most 1,000.
- **T (the day of a report):** only names of the IANA list are taken as a zone, and the value is a parameter, never part of the SQL text.

### 3.377 The account of an invited person, and a lost second factor (PR-LDC-92; R1-D-687)

- **S (somebody claims an address that is not theirs):** `emailVerified` is false unless the product says that it proved the address. A directory cannot say so: `scimSync` stores false whatever it sends. **Accepted:** the port takes the product's word.
- **I (who has an account):** `findUser` answers inside one tenant and refuses an address of another one, without its tenant or id. An account without a tenant is refused too. **Accepted:** the refusal says that the address is in use somewhere; the guide asks for the proof of the address first, and for one answer to every visitor.
- **E (`resetFactors` as a way around the second factor):** whoever holds the password sets up the new factor. The port cannot see an approval, so its description and the guide ask for one by two people, neither of them the person, and for a message to the person. It refuses a person of another tenant. **Accepted:** a product that calls it without an approval weakens its own sign-in; the call is optional and no endpoint of ours offers it.
- **E (a moment without a factor):** the new factor is asked for before the old ones go. The sessions end last, also when a removal failed, so a sign-in with an old factor meanwhile ends too.
- **T (an old password chosen again):** the password and its history stay; a live test on Keycloak looks at both.
- **D (nobody can sign in any more):** refused where neither a password nor a linked provider would be left.
- **T, E (an old answer decides; R1-D-695):** Zitadel's lists of users, role grants and sessions can lag behind a change. The adapter now brings each list up to date before it decides about a password, an account, a role or a session. For the providers linked to an account Zitadel has no such read, so an answer from the first ten seconds of a token is not kept. **Accepted:** in the moment after the very first sign-in through another tenant's provider, the link may still be missing; the next request refuses the token.
- **T, E (an old copy written back; R1-D-695):** Keycloak takes a whole account, so a change also sent back "on", the open actions and the proof of the address as they were read before. A directory update that changed the roles and switched the person off could leave the account on. These three are now written only when they are what changes, and a live test looks at the account afterwards.

### 3.378 External access, engineering and proof, and the risk feed (PR-UDF-168, 164, 163, PR-OH-46; R1-D-688)

- **I (a name in a message):** the seven shapes refuse a field that they do not know. Persons are references, and the scope of a grant is a list of codes. Texts with an Aadhaar number, a PAN, a telephone number or an e-mail address are refused. **Accepted:** a reference that is itself a name without a space (`a_person`) cannot be recognised.
- **I (the risk feed):** the same check runs before anything is sent through the GRC port. The figures (`value`, `threshold`, amounts) are not read, because an amount of twelve digits looks like an Aadhaar number. **Accepted:** a number that a product puts in such a field on purpose passes, as in the schemas since R1-D-430.
- **T (a message under another one's key):** the key is the Specification's, and another body under it is refused. A revoked certification and an extended grant have keys of their own (`result` and `valid_to`; `grant_version`), so neither is dropped as a repetition (#377).
- **R (who approved, who looked):** a change that is not from the catalogue names its approvers, and decided evidence names its reviewer. The two messages that open and close an access are signed (§3.6).
- **D (a 503 that is repeated for ever):** `IPB-PORT-001` has no `Retry-After`; the guide tells a client to read the code.
- **I (a 404 for a setting):** it says that a key does not exist. The keys are in the public package.

### 3.379 The words of a product on a notice, and the name of the reader (PR-LDC-91; R1-D-690)

- **S (a stranger's link in a mail of the organisation):** people choose their own name. A name with an address, a link, markup or more than 80 characters is replaced by the product's word, and what is written is escaped in the HTML part.
- **S (a button that leads elsewhere):** the link of a notice stays a path of the product, and the address of a button is held against the allowed hosts at each delivery, as before.
- **I (what leaves in a mail):** the product answers the words, INTERNAL only, by the rule for every value of a notice. The words of a staff class are checked for personal data. The name of the reader goes to the reader alone and is not stored. **Accepted:** the platform cannot tell a confidential sentence from another one.
- **I (between tenants):** `describe` reads through the transaction of the notice, so row-level security holds.
- **D (a notice that cannot be described):** an error fails the transaction that writes it. **Accepted:** silence would send a mail with a gap; the guide says so.

### 3.380 A cover page, statuses and the running texts of a DOCX (PR-LDC-90; R1-D-691)

- **T (a text that becomes markup):** the texts of the new blocks are one line each, refused with a control character, and escaped in HTML, Word and ODF. The numbers of the pages in Word are fields that the platform writes; `{page}` is the only word of a caller that becomes one.
- **T (a status read wrongly):** the word is the caller's, and the sign, the pattern and the colour follow from `tone`. **Accepted:** the platform cannot tell a word that does not fit its tone.
- **D (a large document):** the same limits on blocks, pages and bytes hold for the new parts. Equal running texts of a DOCX share one file.
- **I (a picture in a page):** the logo in the head of the HTML page is a `data:` address, under the same content rule as before. Nothing is loaded from outside.

### 3.381 The folders, Excel files and cover page of an archive (PR-UDF-165; R1-D-692)

- **T (a changed log that is not found):** the verifier in the archive is told the name of the audit folder, and a test changes an entry and finds it there. The name has letters, digits and a few signs only, and its dots and brackets are escaped, so that it cannot change the rule it is put into. The verifier is under the signed manifest, as before.
- **I (a restricted table in clear text):** the Excel file of a table in a restricted folder is only inside the encrypted file; a test looks for it outside.
- **T (a cell that runs as a formula):** a text in an Excel file is never a formula, by the rule of `toXlsx` since PR-LDC-28. The CSV keeps the exact value, as before, and the README warns.
- **I (what the cover page tells):** the name of the organisation, the ids and the folders, which the README has too. No person is named.
- **R (a table that is missing in Excel):** the README names it, and its CSV and JSONL are complete.
- **S (a link in the foot of a site):** the notes are texts and links of the product, written as text nodes. No markup of a caller is taken.

### 3.382 Reading back from a tenant's target, and files in parts (PR-UDF-166; R1-D-693)

- **T (a file changed at the target passes a restore test):** the bytes are compared with the size and the SHA-256 of the object at the end of the stream, and `readStorageTarget` gives nothing before that. Who can change the object can change its metadata too, so a restore test compares with the SHA-256 in the product's own ledger, not only with the target's.
- **T (a file that is not the one that was named):** S3 checks each part, the adapter the whole, and the object appears only after both. A test sends too few bytes, too many and others.
- **D (a source without an end, or parts that stay):** the adapter stops at the size named, before it sends the part that passes it, and gives the upload up after any failure and after an abort. A process that dies in the middle leaves parts: the guide asks for a rule of the bucket.
- **E (a locked file is replaced):** the rule of `put` holds, and the lock is looked at after the write.
- **I (a class that the target is not for):** checked before anything is sent, and SECRET never.
- **I (a wider right for the platform):** to read back needs `s3:GetObject`. It is the lender's choice; without it only the restore test is refused.

### 3.383 No fixed lock on CONFIDENTIAL, and the answer to an invitation (PR-085, PR-086; R1-D-694)

- **T and D (a customer's file is destroyed by an application or a stolen role):** before, a lock of one year stopped it. Now the bucket keeps versions, a copy stays in the second region, and on AWS the bucket's own policy refuses `s3:DeleteObjectVersion` to everybody but the roles that a product names as its erasure role; none is named by default. **What is left:** an administrator who may change the bucket's policy can remove the refusal first. On Azure and Google Cloud the modules grant no right on the bucket, and the product must not give the right to delete a version to a workload. The owner accepted this in the answer to #372, because a lock keeps a person's paper after they asked for its deletion.
- **T (a file that a law requires is put into the bucket without a lock):** a write with a date to a bucket without a lock is refused and stores nothing, so the promise of a lock is never lost in silence. Which files a law requires is the product's rule; the guide says how to choose.
- **T (a lock is taken away from evidence):** `AUDIT` and `REGULATED` keep it. The policy tests of the three clouds name exactly which buckets have one, and `health()` is `down` when one of these two has none.
- **S and R (an answer that the borrower did not give):** the message is signed, and an unsigned or wrongly signed one is refused. It names the person, the time and the version of the words they saw. Silence is never sent. A second, different answer is refused, so a later message cannot turn a no into a yes.
- **I (more than the answer travels):** references only; personal data in any field is refused, as in the other dispute events.

### 3.384 What a borrower asks of the lender, and the answers (#386; R1-D-697)

- **S and T (a forged answer):** a false `CANCEL` stops a borrower's payments, and a false "due diligence done" lifts a limit that the KYC Directions set. Both are signed, as are the other answers and the data protection request. `mandateRevocationAllows` binds the answer to the mandate and the moment of the request, so an old `CANCEL` does not serve for a later request.
- **I (personal data in transit):** requests and answers hold references, and personal data in any field is refused. `CustomerDueDiligenceCompleted` takes no unknown field at all. The complaint is the borrower's own record and holds their words, as before.
- **T (a payment link in the lender's name):** a link in the lender's words is refused.
- **R (what was asked, and when):** the same request again changes nothing; another content under the same key is refused.
- **What is left to the products:** who may raise a request, its proof of identity and its time limits. **Accepted:** a request from the LSP to the lender without a signature is as safe as the signed HTTP request around it (§3.6 names the messages that need more).

### 3.391 A notice by the id of an account (PR-LD-56; R1-D-708)

- **I (the address reaches a product that decided to keep none):** no call returns it. It leaves the adapter sealed, prints as "[address]", and NOTIFY opens it at the moment of sending. A test looks for it in every table after a notice.
- **I (an id of another tenant):** the adapter looks at the tenant of the account; another tenant's id finds nobody. With `accountOf` the product decides who a recipient is, so it must check that the person still belongs to the organisation.
- **I, R (a notice after the account is closed or being erased):** both are asked at each sending, and the delivery fails with `no_address`.
- **D (the identity provider is down):** the delivery is tried again later, as for a resolver of the product.
- **Accepted:** code in the same process can open the seal; and an adapter for a channel, also one of the product, gets the address, because it sends to it.

### 3.392 The review of one row of a decision table (PR-LD-58; R1-D-710)

- **T (a row is changed after its review):** the review counts for the row's fingerprint only. A changed row does not answer until somebody has read it again.
- **E (one person releases a row alone):** the release is an R4 approval of `rules.ruleset.publish`, which its maker cannot decide. An agent, a service or a person in another's name enters none. The database starts each review as waiting and lets nothing but its state change.
- **E (somebody removes `review: true` to pass by):** that is a changed table, published by two people; the summary says how many rows no longer need a review.
- **T (an ended review comes back):** a review that was entered before a later one, or before a person ended one of the same row, is not released any more. One lock per rule set puts releases and endings in order.
- **T (a reviewed row takes over the cases of an earlier one, in a `first` table):** its review stays, as the request asks. The summary for the checkers names such rows. Accepted by the owner (#389, 29 Dec 2026).
- **R (nobody knows who read the law):** the review names the reviewer and the place of the signed answer; the ledger entry of a decision names the review's id.
- **I (the reviewer's name and enrolment number):** `CONFIDENTIAL`, in a table of its own that only the rule set's own tenant can read. Every tenant reads of the platform's reviews the id, the row, the days and the state.
- **D (a review ends unseen):** the row becomes undetermined and goes to the human queue, and never to another answer. `missing` shows it before.
- **D (an app of an older release)** refuses a table with the mark, and every row of it is undetermined there. The guide says to publish the first such table after the deployment.

### 3.393 A product's own roles for the erasure of one account (PR-UDF-170; R1-D-711)

- **E (the app gives itself the right):** the names are in a table that the app can only read. A migration writes it, and a role of the platform is refused.
- **E (one person alone, or a role taken on for the purpose):** the rules of 3.369 stay: two people, matched by both ids, a role held before the request, a fresh proof. The service and PostgreSQL read one list.
- **I (a wider view):** such a person sees the erasures of one account and no other kind.
- **D (an account erased against the customer's wish):** the waits, the messages to the person, the cancellation and the three checks are the same. The switches stay off.

### 3.389 A second server behind the "?" of a database address (PR-LD-55; R1-D-706)

- **S, I (the app calls another database than the one its setting shows):** `pg` puts `host`, `port` and `user` behind the "?" above the address itself. They are refused at the start from staging up and by `databaseConnection` everywhere, with the names that only libpq obeys and `options`, by which some hosts choose the database. TLS alone did not stop this: the second server can have a valid certificate of its own.
- **T (an address that our check cannot read and `pg` can):** an address without a server, such as `postgres://app@/db?host=…`, is refused and no longer passed over.
- **I (the refusal in a log):** it names the parameter, never the address.
- **Accepted:** who can change `DB_URL` can still change the server in it, but in plain sight. An app that opens its database without `databaseConnection` is covered by the guard only (see 3.368). The command-line tools obey the address that the operator types.

### 3.390 The address of an account, and the checksum of an archive (PR-LDC-93, PR-LD-57; R1-D-707)

- **S, E (an account moved to an address of somebody else):** the port cannot see the proof. The product proves the new address with a code or a one-time link first, tells the old one and writes its ledger. Another tenant's account is refused, and so is an account whose address a linked provider, a directory or SCIM keeps.
- **S (the old address still opens the account):** user name and address change together and are read back. A realm that keeps names fixed refuses, and nothing is changed.
- **S (two accounts with one address):** address and user name are looked up first, in every tenant, and Keycloak's own refusal of a double one is taken as the same answer.
- **I (`tenantOf` tells who is a customer of whom):** the answer goes to the server alone. The guide asks for one sentence and one time for every case and for a limit of tries. An account that is switched off gives nothing.
- **I (the checksum of an archive):** only the person who asked for the archive reads it, and `download` gave it already.
- **Accepted:** sessions stay open after a change of address; the person proved the address inside one of them.

### 3.385 A lender's role in place of an access key (PR-UDF-166 (2), #385; R1-D-699)

- **S (another customer has the platform use this lender's bucket):** the role asks for an external id that the platform made for this one target, 256 random bits. `testWrite` asks for the role without it and refuses the target if AWS gives it.
- **E (a target without credentials uses the platform's own role):** a target with neither `credentials` nor `role`, or with both, is refused when it is made.
- **I (the credentials of the role):** they live in the memory of the process and end after one hour. Nothing is stored, and there is no key of the lender to lose.
- **I (what a refusal tells):** a fixed label. The account, the role, the external id and AWS's words are not in the error; a test looks for them.
- **T (STS outside India, or a false one):** the address is named in every call, in `ap-south-1` or `ap-south-2` and over HTTPS, so that an environment variable cannot change it.
- **D (the lender takes the role back):** the next call says `auth_failed`, and the health of the target is down.

### 3.386 Archives that only the lender can open (PR-UDF-166 (3), #384; C-34, R1-D-700)

- **I (somebody at the lender's storage reads an archive):** the file is AES-256-GCM under a new key each time, and that key is under the lender's certificate by RSA-OAEP. The platform keeps neither.
- **S (a false certificate, or none, so that somebody else reads the archives):** the request begins with SEALED and the fingerprint, or with NOT SEALED, and the target's free name stands in quotes after it. A second ORG_OWNER approves the fingerprint, which the guide has them compare with the lender by another way. The certificate cannot change afterwards: a trigger refuses it, and the sealing compares the fingerprint each time.
- **D (a lost or a false key makes every archive unreadable):** no archive is sealed before the lender has opened a test file and given the code that is only in it. The risk of a key lost later stays with the lender; the guide says so first, in plain words.
- **T (a changed archive):** the tag of AES-GCM fails and OpenSSL ends with an error. It leaves a false file behind, which the guide tells the lender to delete.
- **E (an app of an older release sends an archive as it is):** a trigger refuses a delivery to such a target without the certificate's fingerprint, from its request on.
- **S (the code is guessed):** 128 random bits, kept only as a SHA-256.
- **R (what was sent):** the SHA-256 of the sealed file is in the ledger before it leaves. A file that is there already counts only if its SHA-256 is one that was sent from here.
- **I (the size of an archive)** is seen by whoever sees the file. Accepted.

### 3.387 Signed transfer messages and the lender's charge (PR-073, #379; R1-D-701)

- **S, T (a false message tells the borrower to pay somebody else):** `LoanTransferred` and `ServicerChanged` are regulated messages now: a JWS of the lender over the whole event. A consumer refuses one without it.
- **S (a false charge makes the borrower pay):** `ChargePosted` is signed, comes only from the lender, and has no link in any text. It is no demand: the guide forbids to start a payment, a mandate or a reminder from it.
- **R (a charge that nobody explains):** the clause and the notice are required, and each version stays.
- **T (an old version arrives late and brings back a reversed charge):** the highest version counts, whatever the order.
- **D (one side changes before the other):** an unsigned transfer message is refused until the lender signs. The note asks both products to change on the same day; no real data exists yet.

### 3.397 The rows of every branch for a whole tenant's job (PR-FBX-117; R1-D-721)

- **T, R (an archive that is not complete and says that it is):** the export's context sees every branch, and the job fails with the table's name when the database would hide rows from it by branch.
- **D (work that is never done):** a sweep's job and a timer's handler see every branch too. Before, they found nothing and reported success, the job of the erasures included.
- **I (a service sees more than before):** only inside its own tenant, which row-level security still enforces. No person and no agent gets this context; who may ask for an archive is decided before.
- **Accepted:** a product's policy that hides rows by role, grant or legal entity is not recognised. The guide asks for a test.

### 3.400 The group's consent key has one place, and can be changed (PR-OH-49; R1-D-725)

- **T (a refusal is not found, and a person who said no is written to):** one path and one loader for every product; `localConsentKeys` in place of a key made at the start. While the key changes, NOTIFY looks under every key it is given, for blocks, answers and replies.
- **I (addresses are found again from their hashes):** at least 32 random bytes, from SECRETS alone; the public local key is refused there. Only the key's path and version stand in the ledger.
- **E (a product moves the blocks of others):** each tenant moves its own rows; the blocks that count for everybody need a platform context, as lifting them does (row-level security).
- **R:** each move is in the ledger with its numbers and no address.
- **Accepted:** all products share one key, so who has it can test an address in all of them. A refusal whose address nobody holds stays under the old key, which must be kept for it.

### 3.394 The signed file before everybody has signed (PR-LD-59; R1-D-716)

- **S (a signature is shown as somebody else's):** the certificate and the place in the file come from signatures bound to the bytes they cover. They are tied to people by the envelope's order or by distinct signing times, and only when there are exactly as many as people who have signed. Else the call refuses and writes nothing.
- **T (a signature made between the status and the file):** the status is read first, so there is one signature too many and the call refuses.
- **R (a half-signed file is used as the signed document):** it is a call of its own; the answer carries `state` and those who are still to sign. `downloadSigned` refuses until everybody has signed, as before.
- **I (one more copy of a regulated file):** it is written as the signed file is: `REGULATED`, under the tenant's key when the product names it, and never logged.
- **D (a product asks again and again):** each call writes a file that is locked for years. The guide says to call once after each signature.
- **Accepted:** the names in the certificates are not checked against the signers' names. The product does that with `signerCertificate.subjectCommonName`.

### 3.396 The two messages of the directory of professionals (PR-OH-48, part 1; R1-D-719)

- **I (a professional's address and telephone number reach a product that has no use for them):** the class is `CONFIDENTIAL`, and §6.29 names the receivers. The shape has no field for an Aadhaar number or a PAN and refuses them inside a text.
- **I (why somebody was suspended becomes known):** one of four classes and no words.
- **T (an old entry opens a suspended person again):** the highest `version` counts, and only a higher one opens the entry.
- **E:** neither message gives a product a right in another. That waits for question #391.

### 3.395 Files that live for days (PR-UDF-169; R1-D-717; question #390)

- **D (a file that had to stay is deleted):** each purpose names why no copy is missed, and the reason is kept with each file. A legal hold is asked for by the job at every run and by the store again before each removal. An unknown file, a check that throws and an answer that is not `false` all mean that it stays.
- **D (a way around the question):** a file is written once, because the bucket ends an older version and asks nobody. A file whose copy could not be made in `REGULATED` is not taken in. The job goes on in a workspace that an erasure has closed.
- **D (the bucket's own rule):** it cannot ask. The job copies a held file to `REGULATED` as soon as it sees the hold, and `failed` names what it could not copy. **Accepted (owner, 29 Dec 2026):** when the job stands still for all the days until day 31, a held file goes with the others; the guide asks for a watch on the job.
- **T (the copy is not the file):** the store copies it, checks the hash and the lock, and the service compares the hash with the one that was noted before the file was written.
- **I (a file is read after its life):** the store refuses by the last day kept with the file, whether the job has run or not. A link lives for at most 300 seconds and never beyond the last day. No replica, no soft delete on Google Cloud and Azure.
- **I (another tenant):** forced RLS on the table, the tenant in every key, and the tenant's own key for every file.
- **R (nobody can say what was deleted):** a row stays for each file, and each step has a ledger entry with the hash, the purpose and the dates. The database refuses a longer life, another reason and a second life.
- **E (it is turned on by a product):** three switches, and the platform's setting is changed by two people of the platform. An agent removes nothing.

### 3.398 One place for the security headers (C1; R1-D-723)

- **T, I (an injected script runs):** a new nonce for each request with `'strict-dynamic'`, no list for scripts, and no way to pass `*`, `http:` or `'unsafe-inline'` to the function. The nonce of a visitor's own request header is overwritten.
- **T (a policy is widened through a value):** each origin must be a full one; a space, a semicolon, a quote or a path is refused, so a value cannot add a directive.
- **S (the page is shown inside another one):** `frame-ancestors 'none'` and `X-Frame-Options: DENY`, unless the product names who may.
- **D (HSTS on a customer's domain shuts out the customer's other names):** the choice has no default, and the check reports `includeSubDomains` where `host` was meant.
- **I (a signed-in page stays in a cache or a search engine):** `no-store` and `noindex` for `kind: "app"` and for an API.
- **Accepted:** styles and pictures may come from origins that a product names. The browser's reports go only where the product says; the platform has no receiver.

### 3.399 Working days and lists of holidays (C5; R1-D-724)

- **T (a wrong holiday moves a legal day):** a list has its source and its date, a second person releases it (R2), and the ledger and the history of the setting keep every version. A list that nobody has confirmed is named as such.
- **T (a missing year reads as a year without holidays):** refused, in the functions, in the reader of the settings and in `workflow`.
- **R (why did the day move):** `lastDay` gives the counted day and the moved one; `asOf` reads the lists of a day in the past.
- **D (a calendar without a working day):** the search ends after a year of closed days; a count is at most 100,000 days.
- **I:** lists hold no personal data.
- **Accepted:** whether a list is right is for the people who enter and release it; the platform compares it with nothing.

### 3.401 Keeping periods, legal holds and the lock of files (C3; R1-D-726)

- **T (records are deleted although they must stay):** a hold takes the lock that a batch of an erasure holds, so none runs past it. `keepingOf` never says `ended` while an event is missing or a period is not confirmed. An erasure stops at any open hold.
- **E (one person lifts a hold, or locks files for years):** two people for the end of a hold and for the start and the end of a lock, matched by user id and by the subject of the sign-in; for a lock with a fresh sign-in, and a role held before the request. Services, agents, break-glass and people from outside take no part. Triggers hold the rule of two people against SQL of the app role.
- **D (data that nobody can delete):** a lock is off by default, refused while a period is not confirmed, and 366 days long at most. It goes on only while the time runs, an event is missing or a hold stands.
- **T (a lock ends unnoticed):** the list is written before the file; the job lengthens 60 days ahead and names every file that it could not lengthen.
- **I:** holds and facts hold ids and days. Addresses and spaces are refused as ids. Row-level security for each tenant.
- **Accepted:** a hold that a product does not connect stops nothing (guide §7om). A person with database rights above the app role can change the tables; the lock in the store stays.

### 3.406 Rows that an archive leaves out (`contracts`, `export`; PR-LD-61, R1-D-735)

- **An archive that says less than it should:** a rule could hide rows from the person who takes the archive. The archive therefore names every rule with its number and its reason, also a rule that met no row, and the list stands in the signed manifest.
- **An archive that says too much:** the list gives numbers and the reason, never an id.
- **A rule that takes out more than it names:** it compares one column with fixed values; an empty column never matches. The values go to the database as parameters, and the name of the column is checked.
- **The audit trail** cannot have a rule.

### 3.402 A setting's value for one client (C6; R1-D-727)

- **E (one person gives a client better terms):** a key can have it only with maker-checker, and the guard of the database asks for the approved request at this tier too.
- **T (a value outside what is allowed):** a key needs a range, checked at each write and each read. A regulatory floor holds as before.
- **T (a change that reaches back):** a day in the past and an approval after its day are refused. The database compares the day with its own clock.
- **I:** the row holds the client's id, under the row-level security of the tenant. An address or a name with a space is refused as an id; the guide asks for ids only.
- **Accepted:** a read that names no client gets the company's value. That is a product's mistake which the platform cannot see (guide §7on).

### 3.403 The restore drill and the crowd test (C2; R1-D-728)

- **I (a copy of everything, elsewhere):** the drill writes nothing to the disk but a password file of mode 0600 in a folder of its own, removed at the end, also after a failure. Reports hold names of tables, ids, counts and hashes; the tools' lines that may quote a row (`DETAIL`, `CONTEXT`) and the text of a failed test are left out. The guide says where a copy may stand and who removes it.
- **T (a drill that writes over data):** a target that holds any table or any file under the prefixes is refused. The source is read in one read-only transaction. An address with a second server behind the "?" is refused.
- **T (a drill that passes though something is lost):** row-level security that hides a row is an error, never a part. Rights, policies, triggers and disabled triggers are compared, not the rows alone.
- **D (the crowd test is used against somebody else):** only the origin of `baseUrl` is asked, at most 2000 visitors for an hour; a host that is not this machine must be named a second time; the test stops when more than half of the answers are wrong. It is a development package and in no image.
- **Accepted:** the fingerprint finds loss and mistakes, not a person who changes the copy on purpose; the ledger's chain is what shows that.

### 3.404 The record of an incident (C4; R1-D-729)

- **R (somebody changes afterwards what was known, or when):** two tables that only grow; a change, a removal and a truncation are refused by triggers, also for the owner of the table. The database sets the time of an entry and accepts only the one who acts as its author. Each entry is in the audit ledger too.
- **T (a clock is stopped or stretched quietly):** the time of noticing only becomes earlier; an incident keeps the clocks that it was opened with; a clock ends when somebody is told, or when two different people say that it does not count, which a trigger checks as well. An incident with an open clock cannot be closed.
- **I (the record tells too much):** the entries are CONFIDENTIAL and seen by few roles of the same tenant; the ledger, the errors and `onEntry` get ids, codes and times. A text with an Aadhaar number or a PAN is refused.
- **S (the software reports in somebody's name):** it cannot send. A draft names what is missing and invents nothing.
- **Accepted:** whom a person told, and when, is what that person writes down. A name in a free text is not found.

### 3.407 One product asks another (PR-OH-48 part 2; owner answer #391; R1-D-738)

- **S (somebody poses as a product):** there is no shared secret. The product signs with a KMS key, and the other side holds the public key. An assertion lives 60 seconds and is used once, at the identity provider and with each call.
- **S (a token is stolen):** it is of no use without a proof signed by the same product for exactly this call: method, path, query, body, company and token.
- **E (a machine passes as a person, or the other way round):** a machine's token has an audience of its own, which no other route accepts, and `MachineGuard` accepts no other. It has no role and no tenant.
- **E (a product asks about a company that never agreed):** no link, no answer. Two people make a link, for at most 90 days; a trigger holds this for SQL that goes round the service. Which product may have which right is code, not a setting.
- **R:** each answer is written to the ledger in the transaction that reads it, and each refusal before the caller gets it.
- **I (the refusal tells who is a customer):** no link, an ended link and the switch give the same answer.
- **D:** a product with a valid key can fill the ledger with refusals. One of our own products is behind it, and switching off its client ends it.
- **Accepted:** the public keys are pinned in the set-up of the product that is asked, so a change of key needs both sides. A deploy job that changes the client deletes and makes it again; for that moment nobody gets a token.

### 3.408 A product's own check of a decision (`tenancy`, `workflow`; LDC-95, R1-D-740)

- **E (the check lets somebody decide who may not):** it is asked last, and its answers are "refuse" or "go on". What is neither refuses.
- **T (the check changes what is decided):** it runs in a read-only part of the transaction that is always undone; a write fails and nothing is decided.
- **D (a fault in the check):** nothing is decided, and a list fails with an error instead of leaving requests out in silence. A delayed run is tried again.
- **I:** the refusal's text goes to the person who tried to decide. The guide's example names no value of the request.
- **Accepted:** a role that is told of a request in the Work Inbox may learn only when deciding that the product refuses.

### 3.409 A setting that needs two people in one organisation (`config`; PR-LD-67, R1-D-741)

- **E (one person changes what the organisation put under two):** every way to write a value asks for the mark, planned changes included, and the database refuses a value without an approved request of exactly this key, scope and value (`config/0018`).
- **E (one person takes the mark off):** switching it off or removing it needs a second person, in the service and in the database.
- **T (an old approval takes off a newer mark):** each mark is a setting of its own.
- **D (an organisation of one person locks itself out):** accepted; the guide tells products to ask first.
- **Accepted:** after the migration and before the rules are loaded again, only the service holds the mark.

### 3.410 Reviewed rows, asked by a product's trigger (`rules`; PR-LD-66, R1-D-742)

- **S (a tenant's own table answers for the platform's law):** the caller names the owner of the rule set; the function never looks for one.
- **T (a version says it is the wording that was reviewed):** the fingerprints of its rows are written with the body and cannot change once it has left the draft. The application computes them, as it already does those of the reviews.
- **I (reviewers become known):** the functions answer a state and a day. They run as the caller, so another tenant's rule set does not exist for them.
- **E (an unknown state counts as a yes):** no rule set, no row, no fingerprint and no row named all answer no.
- **I (an answer that is held back gives its content away):** `rowsFound` names rows and reasons, never what a row would have answered.

### 3.411 A letter with a secret link, and its code, by account id (`notify`, `connectors`; PR-LD-65, R1-D-743)

- **I (the secret lies in the database):** the stored variables hold `[redacted]`; a class with a secret cannot go out by the calls that keep them, and a second variable that contains the secret is refused. A test reads every table of `notify`, `audit` and `tenancy`.
- **I (the product or its log learns the address):** NOTIFY and the code sender open it themselves; answers and errors name neither it nor the secret.
- **S (the code of one letter opens another, or a sign-in):** a code counts for one account, one letter and browser, one purpose and once; a changed address ends it.
- **T (a header is smuggled in through the secret):** printable characters without a space only.
- **D (somebody makes the platform write to an account again and again):** the code has the limits of customer codes, for the account and its address; the letter itself is the product's to limit.
- **Accepted:** link and code go to one mailbox. The vendor of the email sees the link.

### 3.412 A signed request between products, and the sender of messages (`crypto`, `connectors`; PR-OH-50, PR-FBX-C01, R1-D-744)

- **S (somebody calls as another product):** Ed25519 over the method, the whole address, the digest of the body, the content type and the idempotency key. The keys are pinned for each product; no key is read from a request. The private key never leaves the KMS.
- **T (two readers understand one signature in two ways):** a closed profile. A second signature, a repeated header, an unknown parameter or a component with a parameter is refused; the address of the receiver is a setting and never comes from a header.
- **S (a request is sent again):** `created` counts for five minutes, and a request that changes something is taken once. The replay store must be shared by all instances. A read may be repeated within the five minutes.
- **E (a signature is taken for a permission):** the answer names the product and nothing else. What it may do comes from the link and the token (3.407).
- **E (one key for two uses):** a key of the audit chain cannot sign a request, nor the reverse; the adapters refuse it by the type of the key.
- **I (the sender is led to an inner address):** it uses the mutual-TLS client: named hosts, public addresses only, no redirect. Its answers name no address, header or event.
- **R (a regulated message goes out unsigned):** it is refused without its own detached JWS.
- **D (a receiver is down):** one attempt of ten seconds, waits that grow with a spread, an end after 72 hours, and a closed address (410) is reported at once.
- **Accepted:** an Ed25519 key in AWS KMS has not been tried against AWS.

### 3.413 Messages about a recovery, a court case and a withdrawn consent (`contracts`; PR-UDF-1001, PR-UDF-1002, PR-FBX-C03, R1-D-745)

- **I (the borrower's product learns the lender's side):** the full messages hold the sacrifice, the approver and the strategy. The short form for that product is a separate subject and is not built yet (PR-094); the guide says that the full message never goes there.
- **I (personal data in a message):** people are references; every text and unknown field is searched for an Aadhaar number, a PAN, an e-mail address and a phone number.
- **T (a payment link in the lender's words):** instructions, reasons and consequences with a link are refused.
- **S (a notice counts as served because an app showed it):** an event of the borrower's product with a day of service is refused.
- **R (a settlement, notice, receipt or order is denied later):** these are signed messages (§3.6); the sender refuses them without their JWS (3.412).

### 3.414 A module in parts (`contracts`; PR-UDF-1003, R1-D-746)

- **E (a tenant uses a part it has no licence for):** each part has its own licence and its own manifest; no capability is in two parts, and no two parts share a licence. The guard still checks the licence on every write.

### 3.415 The currency of an order, and the ESCROW and FX ports (`contracts`, `connectors`, `fakes`; ADR-0022; PR-EQ-1001 to 1003, R1-D-747)

- **T (100 dollars are booked as 100 rupees):** an event names its currency when it is not INR, and an adapter refuses a currency it does not take before any call. Razorpay and Cashfree take INR only.
- **T/E (escrow money goes to a third person):** an instruction names no receiver, only RELEASE or RETURN. The two sides are fixed when the account is opened.
- **T (the same money is paid twice):** the number of an instruction makes it happen once; a lost answer is looked up under the same number.
- **E (an agent or one person alone moves money):** an agent is refused, and an approved request is needed. No adapter exists; the first one must also check the approval itself.
- **R (nobody can prove the rate):** a rate carries its day, its source, its time and the hash of the source's bytes.

### 3.416 A hold that more clean-ups obey, and the owner of an incident (`contracts`, `tenancy`, `connectors`; PR-FBX-919, PR-FBX-922, R1-D-748)

- **T/R (a job deletes evidence under a hold):** each clean-up asks in its own transaction, before it deletes. When the question fails, nothing is deleted.
- **I (a hold makes hashed rows readable):** the rows name no person; a hold names the class or the row.
- **Accepted:** codes, counters and index copies are not held, because they are no records.

### 3.417 Jobs with a time of day (`workflow`; PR-FBX-932, R1-D-749)

- **D/T (two workers run the same job):** a run is claimed by a unique key; a second claim gets nothing. A lost run may be repeated, and the guide says that a job must stand that.
- **I (a customer's data in the record of a run):** only counts and an error code are stored.
- **E (a job runs after it was switched off):** the switch is read before each run, for each tenant and company.

### 3.418 A file that a person uploads (`export`; PR-FBX-929, R1-D-750)

- **R (nobody can say what was filed):** the SHA-256 of each version, and who recorded which upload, are kept and never changed.
- **T (an old file is filed after the records changed):** the file is made again in the same transaction and compared; a different one is refused.
- **S (a job or an agent records an upload):** only a person can.

### 3.419 Reference data about securities (`contracts`, `fakes`; ADR-0023; PR-FBX-930, PR-FBX-931, R1-D-751)

- **T (a wrong corporate action moves a pledged balance):** the port reads only, and its arithmetic explains a balance and books none.
- **I (the source learns who holds what):** no call names a client, an account or a holding. The list of ISINs asked for can still tell a source which securities a lender takes.

### 3.420 A file's fingerprint in the browser (`crypto`, `ui`; PR-FBX-944, R1-D-752)

- **I (the file leaves the device):** the file field has no name, so it is never posted; only 64 characters are.
- **S (a person names a file that they never had):** possible, and said in the guide: the value names a file and proves no possession.

### 3.421 A caller from outside with a bound token (`contracts`, `connectors`, `tenancy`; PR-FBX-940, PR-FBX-94, R1-D-753)

- **S (a stolen token):** it works only with the key or the certificate that it is bound to. A bound token that comes as a plain bearer is refused; so is a token that is bound to nothing.
- **S (a repeated call):** a DPoP proof is for one method and one address and is taken once, in a store that all instances share.
- **S (anybody names a certificate in a header):** the proxy must take that header out of requests from outside. This is a duty of the deployment and stands in the guide.
- **E (a caller reaches another tenant or company):** the token names one tenant and one company, and the list of links is asked in that tenant. A route that takes another tenant gets no answer.
- **E (a right that nobody gave):** rights stand in the product's code with who may hold each; two people make the link, for at most 90 days.

### 3.422 A tenant's own key (`contracts`, `tenancy`, `connectors`, `export`; PR-FBX-917, PR-FBX-918, R1-D-754)

- **E (a tenant registers a key that another one granted: the confused deputy):** a key is taken only when it works for this tenant and refuses the same call for another tenant. When that cannot be seen, it is refused.
- **D (one person makes a tenant's data unreadable):** two people with a fresh sign-in choose a key. With a key of its own account the tenant itself can always end it; that is the purpose. It cannot end a key made from material that it brought, because that key is in the platform's account.
- **I (data opens after the grant was taken back):** no value opens more than 60 seconds after the last time that the KMS was asked, and no other key is tried. The bytes of a data key can stay in the memory of the process for longer.
- **I (the platform sees brought material):** the tenant wraps it for AWS. The wrapped form goes on at once; neither it nor the token is stored or logged.
- **I (a part of the data stays under our key and nobody says so):** the guide names each place that takes the key. An export that waits for a tenant's key does not start without the key for its restricted folders. Signatures, the audit chain, blind indexes and sealed stores are never under it.
- **R:** each step is an entry in the ledger and an event that the tenant sees.
- **Not proven:** against AWS itself, because LocalStack checks no grant. Off until then.

### 3.423 LibreOffice as a process (`connectors`; PR-UDF-094, R1-D-755)

- **E (a letter runs code or reads a file):** templates with macros, outside links or fields that read files are refused before LibreOffice sees them. The worker has no way to the network and an empty environment.
- **T (a letter loses text):** the result is read back and refused when a character is missing, in the body, the notes, or a header or footer that is shown. The look is not compared.
- **E (LibreOffice reads the file differently from the check):** it gets a file that is written anew from the parts that were checked. Anything in the result that names an address and is no link is refused.
- **D (a file that never ends):** a time limit ends the whole group of processes, and sizes are limited.

### 3.424 Certificate pins of a phone app (`crypto`; PR-UDF-101, R1-D-756)

- **S (a certificate from an authority that was tricked):** only the named authorities are accepted.
- **D (a wrong or lost pin shuts everybody out):** two different pins are needed, a day between 90 and 731 days ahead, and a step of the release compares them with the real server.
- **T (somebody loosens the network rules of the app):** a build that allows any connection, or that has another such file, stops.
- **Accepted:** a person with full control of their own phone can still look into the traffic.

### 3.425 A file under a counterparty's OpenPGP key (`contracts`, `connectors`; ADR-0023; PR-FBX-114 (2), R1-D-757)

- **I (somebody swaps the key and reads the files):** a caller names a recipient and never brings a key. Two people change the setting, and the whole fingerprint is compared at each use.
- **I (weak algorithms by the recipient's wish):** the platform makes the AES-256 key itself, so preferences in the recipient's key change nothing. Weak keys and SHA-1 signatures in them are refused.
- **T (a changed file):** the format's own integrity check is always on. It uses SHA-1 inside, as RFC 9580 says for the packet that GnuPG reads; a signature by the sender can be added.
- **I (names and sizes tell something):** no file name and no compression in the file; an error carries no text of the library.
- **T (the library changes):** exactly one version is loaded; another one is refused, and Renovate is held.
- **D (a large file stops everything):** at most 256 MiB, in pieces, and the guide puts it into a worker.

### 3.426 A second vendor for a PAN, a face and a photo (`connectors`; R1-D-758)

- **I (a second company sees PAN, name and photo):** off, and with a choice in the settings only the chosen vendor gets the call: it goes to no second one after a failure. No Aadhaar number is sent or read. What the vendor keeps is marked unknown until it says so in writing.
- **S (an answer that says less than another vendor's is read as "no"):** the date of birth and the link to Aadhaar are missing in the answer, not `false`.
- **I (a vendor's text in our logs):** an answer that is not JSON is refused without a word of it, for every adapter.
- **D (paid for and refused):** all photos of a check are read and compared before the first is sent.
- **T (a wrong host or a redirect takes the credentials):** the two hosts are fixed in code, and redirects are not followed.

### 3.427 The frame of the credit bureaus (`connectors`; R1-D-759)

- **I (a confidential document reaches this public repository):** none is needed here. How a bureau is called comes from the lender product's private repository as one object, and the stand-in speaks an invented form.
- **E (one lender's enquiry under another's membership):** each dialect reads the lender's own credentials at each call. The platform has none.
- **R (a second enquiry that nobody agreed to):** the adapter never repeats an enquiry, and a pull never moves to another bureau by itself. It does not know the caller's key, so the product asks once and keeps the pull id; the guide says so. A pull is recorded before its answer is judged, so an unreadable answer loses no enquiry.
- **T (a report asked for at the wrong bureau):** the pull's record names its bureau.
- **S (a false "your report is ready"):** an event is only a hint. The report is read back from the bureau.

### 3.428 The choice of a vendor in the settings (`connectors`, `config`, `ui`; R1-D-760, R1-D-761)

- **T, E (one person sends people's data to another company):** the form and `assertConnectionChoice` take only vendors that the platform knows, and a name stored by another way chooses nobody. The setting needs an owner or administrator, and a second person approves. A vendor's switch belongs to the platform, so a choice cannot turn one on.
- **I (credentials on a page):** the page gets names, states and times. No field for a credential exists, and a test never shows a text of the vendor.
- **D (a choice that leaves nobody):** the call is refused with its reason. There is no quiet way to a vendor that nobody chose.
- **D (the test button as a hammer):** one call to a vendor in ten seconds; the product checks the role.
- **R (the same thing done, or paid, twice at two vendors):** a failed call stays with its vendor. The KYC router asks who has a key before it reads the choice, so a retry goes back there although the choice has changed. A second step needs the first vendor's name.
- **S (a green test of a vendor that nobody asked):** the page says that this vendor answers no test.

### 3.429 A file of entries for TallyPrime (`contracts`, `connectors`; R1-D-764)

- **T (text that breaks out of its field):** every name and narration is escaped, control characters and signs that XML cannot carry are refused, and all other characters are written as numbers. A test reads the file back with the agent's strict reader.
- **T (books that do not balance, or an entry twice):** each voucher is checked to the paisa, one journal and one id cannot be in the file twice, and each voucher has the agent's own id. TallyPrime's behaviour on a second import comes from its help pages and is still to be tried (#128).
- **R (who loaded it):** the file has a SHA-256, and `PreparedFiles` records the person. The platform cannot see what TallyPrime did with it.
- **I (a file with names and amounts on a desk):** it is the product's own export, under its own roles. The function keeps nothing.
- **E (an agent that writes books):** refused, as for a posting.

### 3.430 The channel to another of our products (`connectors`, `contracts`, `fakes`, `tenancy`; PR-LD-68; R1-D-771)

- **S (somebody else in the name of a product):** a message needs a registered client certificate, the `whsec_` signature and an RFC 9421 signature with a key of that very product, and its `source` and environment must fit. One of them alone is not enough. A regulated message without its JWS is refused, and the inbox checks that JWS against the pinned key.
- **T, R (an old request again):** the signatures live five minutes and count once, in a store that all instances share. **Accepted:** with a store in memory and two instances one request counts twice; the guide says so, and the inbox still knows the message.
- **I (messages of another organisation through the question for missed ones):** the receiver says who asks, not what they may have. The product answers only for the tenants that a link in force names. **Accepted:** a product that forgets this gives too much; the guide has it in bold.
- **I (a regulated message without its proof):** it is never in a page. It goes again by itself, with its signature.
- **E (a page as a way in):** what comes back is checked in size and shape, each message must come from that product and be of a type that was asked for, and redirects are not followed.
- **D (a counterpart that is away, or answers "later" for ever):** pauses grow for 72 hours, then the row is parked and somebody looks. A wish for a longer pause counts up to one hour. One message that fails does not hold up the messages of other tenants.
- **I (people in the four new messages):** references only. Texts and unknown fields are searched for an Aadhaar number, a PAN, an address and a telephone number. The completed signing request takes no unknown field.

### 3.431 A licence from the Operations Hub, and a trial (`tenancy`, `contracts`, `crypto`; PR-LD-69; R1-D-772)

- **S, E (a licence that the Hub never gave):** two signatures are checked, the message's and the licence's own, against pinned keys. The licence's names the tenant and every field, so a licence of one workspace does not fit another, and a limit cannot be changed. The table is written only by the action that handles a message of the inbox.
- **T (an old licence comes back):** the highest version counts. The same version with other content is refused.
- **E (one person licenses a workspace):** the Hub is the only way without a second approval. The platform's own licences still need two people, and they cannot say anything about a SKU that the Hub has decided.
- **E (a trial without end):** one row for each workspace, ever, with an end of at most 90 days, in PostgreSQL. Two people at the same moment start one. Staff of the platform and support access cannot start one.
- **D (a workspace loses its work with its licence):** an ended licence refuses new writes, never a read or an export. **Accepted:** it ends on its day even when the Hub is away; 30 more days come with the first connection to the Hub (#406).
- **R:** each version is kept with its signature, and each start and each notice is in the ledger.

### 3.432 An archive in parts, the answer before the start, and a PDF's number (`export`; PR-LD-70, PR-LD-71; R1-D-773)

- **T, R (a part is changed, or missing, and nobody sees it):** the signed manifest names each part with its size and SHA-256, and the checker finds a part by its content under any name. **Accepted:** `verify.mjs` alone does not look at the parts; the archive's own README names the second command.
- **I (a part for somebody who may not have the archive):** a part has the same rules as its archive, for the download, the link and the list. It is deleted with it.
- **D (a job that eats the memory or the disk):** a part has at most 1 GiB, one after another, and the number of files has a ceiling. After a stop the job goes on behind the last stored part.
- **I (numbers about files before an approval):** `checkFiles` gives a count and a sum, to those who may ask for that export, and no name.
- **E (a product's check allows an Aadhaar-like number):** `refuseNumber` can only refuse more. After 1,000 refusals the PDF fails, so it cannot run for ever.

### 3.433 An account that stays closed for years, switched off (`tenancy`; PR-UDF-172; R1-D-774)

- **D, T (the account opens again because time passed):** with this option nothing opens a closed account but two people with fresh proofs. PostgreSQL checks the roles and that they are two accounts; the service also checks the proofs and that both are not one person.
- **E (an approval of last year erases today):** an approval grows old. Then the plan is counted again and one person more than the first time approves, after which the 72 hours run anew. The role must have been held before the round began. Earlier people may be among them, so a small workspace is not locked out. **Accepted:** the same people may approve again; each gives a fresh proof.
- **T (the product gives a day that is too early):** the day is asked again as it comes near and at the start, and never lies before the 30 days. **Accepted:** if the product itself says too early each time, only its three checks stop the purge.
- **D (a check that is never clear keeps the data for ever):** the day moves by a week each time, in the ledger, and the people are told. **Accepted:** a person must look; nothing is erased against a check.
- **R (who opened it):** the first of the two people, the second one and the time are in the ledger, and an asked cancellation is forgotten after 14 days.
- **D (a restore brings an old state back):** a repetition after a restore keeps the round and its approvals (3.369).
- **E (the rule for a cancellation let one case pass):** the PostgreSQL rule now also refuses where the asker's subject is not known. The service refused it already.

### 3.434 CKYC through the lender's own server, switched off (`connectors`, `contracts`; R1-D-776)

- **I (a workspace sends its secret, or our server's calls, to a host of its choice):** the address belongs to the tenant, so the product fixes the list of hosts in code. HTTPS only, no redirect, no name or password in the address, checked before the secret is read into a call.
- **I (a whole Aadhaar number comes back):** the reading of the pictures is never asked and its field is dropped. Every other text and number of the record is masked before it is stored. **Accepted:** a picture of a card can still show the number; the guide gives that step to the product.
- **I (personal data in a log):** no error carries the vendor's text, the number or the name. The way back to a begun download holds two random ids and not the CKYC number. A telephone number that comes back unmasked is not given out.
- **E (a download without the customer's consent):** the registry decides. Another way than the one asked is refused, and a held consent is said as such. The product's own receipt is a field that must be there. **After the first consent the registry gives the record again without asking:** then only the product's own check stands before a download, and the guide says so.
- **S (the record of another person):** several records are listed and none is chosen.
- **R (a refusal is read as "this person has no record"):** it is an error, because the vendor does not publish how "nobody" looks.
- **T (a file with malware from outside):** nothing is stored as clean without a scan; the kind of a picture is read from its bytes.
- **D (paid twice, or two codes):** no call is repeated by itself.

### 3.435 A second provider for account aggregators, switched off (`connectors`, `contracts`; R1-D-777)

- **R (we say "revoked" and the consent is open):** Cashfree has no call for it. Nothing more is fetched here, the state stays the reported one, and `stillOpenAtAa` says it. **Accepted:** until the customer ends it, the aggregator would still answer the lender's own requests made elsewhere.
- **E (data for another purpose than the customer sees):** the request has no field for it, so only purposes that the product has listed as confirmed are taken.
- **I (more than was agreed):** only deposit accounts are stored; an account of another kind in the answer is left out.
- **R (data that is missing reads as "no account"):** an account without its data keeps the answer at PENDING, never COMPLETED. The open request is written down before it is sent, so a crash or a scanner that is down costs the customer no new consent.
- **R (a wrong key reads as "no such consent"):** Cashfree answers both with 400; its error code tells them apart.
- **T (a reader takes one form for another and gets a wrong income):** `schemaVersion` names the provider's form and is no version of ReBIT.
- **S (a forged notice, or a consent page of somebody else):** a notice only names a consent, which is read back. The page's host must be on the product's list.
- **I (who sees it):** Cashfree sees the mobile number and the account data. It is off, and what it keeps is a question to it.

### 3.436 A product's own people change licences (`tenancy`; PR-UDF-177; R1-D-778)

- **E (a customer's administrator licenses the own workspace):** the role alone is not enough. The person must be signed in to the product's own organisation, which the product names in its configuration. The platform's tenant is refused there, and so are roles of the platform, the Hub, services, agents and guests.
- **E (one person does both steps):** the asker is compared by id, by subject and through the table of users, before the engine's own check of two people. No setting turns it off.
- **E (the step in platform scope is used for more):** nobody gets a role. The step runs with a mark that is no role's name and that no sign-in can carry; only the request, its decision and its application run in it.
- **S (a session that was left open):** each step needs a fresh sign-in, checked against the verified claims of the same person.
- **T (a withdrawal for a later day is taken for one of today, or the other way round):** the database and the code decide by the same column. What was recorded before keeps its meaning.
- **R:** both people, the reason and the approval are in the version and in the ledger, as before.
- **Accepted:** the product's configuration decides who its organisation is. Whoever can change that can change licences. One human with two separate user accounts there counts as two people; the product's own user administration must prevent that.

### 3.437 Closing an open order (`connectors`, `contracts`; PR-UDF-175; R1-D-779)

- **R, D (an order counts as closed and is paid later):** `closed` only when the gateway says so. After a refusal the order is read again; an answer that is not understood is an error.
- **T (an order is closed while the customer pays):** the gateway decides. A paid order is refused with `order_paid`, and the payment comes by the webhook as always.
- **E:** the call moves no money. It is off until the product turns it on, and the product decides who may press it.
- **I:** only the order's number is sent.
- **Accepted:** at Razorpay an order cannot be closed. The product refunds a late payment.

### 3.438 An erasure that leaves the sign-in alone (`connectors`, `tenancy`; PR-UDF-176; R1-D-780)

- **D (the new account of a person loses its sign-in through the erasure of the old one):** the product is asked at the request, at the closing and before the removal, each time in the transaction of the step.
- **I (something stays and nobody notices):** the plan that two people approve, and the report, name the places that stay and why.
- **D (a sign-in stays closed for ever):** when it turns out only at the removal that it is in use, the mark is taken away again. If a broken removal has already switched it off at the provider, the erasure is held until a person switches it on; it never ends as done.
- **T, I (a repeated erasure after a restore ends a sign-in that was left, or leaves rows that were erased):** the closing's decision, yes or no, is kept outside the database that is restored, and followed without asking again. An account that the provider no longer has is never "left".
- **Accepted:** the answer comes from the product. A wrong "in use" keeps an account at the identity service that could go; a wrong "not in use" ends a sign-in, and the person signs up again.

### 3.439 Money out of an account, through Cashfree Payouts (`connectors`, `contracts`; R1-D-782)

- **E (one person pays, or pays something else than was approved):** two people approve the account that pays, the receiver, the amount, the way, the purpose and the key. The adapter compares all of it before anything leaves. An agent is refused.
- **T, R (one payment is made twice):** the record of the approval is written first, in our database, and an approval belongs to one record. Cashfree is asked before anything is sent; one caller alone may send. After a lost answer nothing is sent again for 15 minutes, and later only when the product asks and Cashfree does not know the number. Once Cashfree knew it, it is never sent again, whatever Cashfree says later. The record is refused inside another transaction, whose end could take it back while the money is on its way.
- **R (a payout counts as failed and is paid, and two people approve a second one):** a refusal counts only when the published pages list it, it has a code, and Cashfree does not know the number. "Seen before" (`DUPLICATE_TRANSFER`, `DUPLICATE_FAILED`), an unclear or unreadable answer, a wrong secret after the sending: all of it is "open", for a person. No switch turns "open" into "not paid".
- **R (two calls with one key at one moment; one is refused, the other has sent):** the refused one reads the record again and says "open".
- **R (a payout counts as paid and is not):** only `COMPLETED` with the bank's reference is paid. A return after it is shown.
- **S (a forged or old notice):** the signature and its time are checked, and then the state is asked for.
- **T (Cashfree's answer is about another payout):** number, amount, receiver and account are compared with the record.
- **S, E (another workspace's account pays):** one adapter has one account and its workspace. The caller's workspace must be the same.
- **I:** the record and the ledger have ids and the amount, no name and no account number. The number of a receiver is random, not a hash of the account. Cashfree sees the receiver's name, account and amount.
- **D:** `kill.payouts` stops new payouts at once; it does not stop looking after the old ones.
- **Accepted:** the 15 minutes are ours, and for how long Cashfree refuses a repeated number is not published. Before test money this is the first question to Cashfree. Off until then.

### 3.440 Limits, the checked receiver and the stop of payouts (`connectors`, `config`; R1-D-783)

- **E (two people are deceived or work together, and empty the account):** three limits, for one payout, for a day and for a receiver. Above each is a ceiling in the code that no setting passes; all are zero until the owner names them. A test compares the settings' maximum with the ceilings.
- **T (two payouts at one moment, both under the limit):** the sum is taken under a lock for each account, in the transaction that takes the right to send.
- **S (a letter in the customer's name asks for another account):** the bank's name for the account must be the receiver's. A changed account waits a day at least, by the database's own clock, whichever account pays and at whichever vendor. The old one is over at once at this vendor. Going back is a change too.
- **T (many accounts for one person, or one account under many names):** the limit of a receiver counts all bank accounts that the person ever had here, for each account that pays. An account that is active for two receivers waits for both, and stays payable while one of them has it.
- **E (a receiver is added at Cashfree by hand):** only one that was checked here is paid.
- **D, E (the stop):** any person of the product who sees the button may press it. From then on nobody gets the right to send, also not for what was approved before. One that had it a moment earlier may still leave; nothing slow stands between the two. The release needs an approved request for this one stop. An agent does neither.
- **R:** receivers, stops and releases are in the ledger. Nobody deletes or changes them.
- **I:** a receiver is a hash of the product's reference. No name and no account number is kept.
- **T (a machine with a wrong clock ends a wait or starts a new day):** the database's clock counts, and a machine that is more than two minutes off is refused.
- **Accepted:** code of the product can call the store's own methods without a check or an approval; the guide forbids it. A product that gives the same person a new reference for each account loses the waiting time. The very first account of a person does not wait: the two people see it. `kill.payouts` can be released by one person of the platform; the stop of the account still holds.

### 3.441 The daily comparison of payouts with the bank's statement (`connectors`, `contracts`; R1-D-784)

- **R, E (money leaves past this software: with the vendor's own screen, with stolen keys, or by its error):** every debit that no payout explains is told. So are a second debit, however late and also when the first one came without a reference, another amount, and a debit of a payout that the vendor calls failed. A debit without a reference that can belong to a payout of the same amount waits until that payout is five days old, and is told then.
- **T (a day is left out, by a mistake or to hide something):** the first statement begins with the first payout, and each later one five days before the last day compared. It must be whole by its product's word. A run is noted with its days and counts, in the ledger too; the database takes no day that is not over.
- **R (somebody clears a difference away):** a person closes it, with a reason of a short list; who and when stay. Nobody deletes or changes it, and a job cannot close it.
- **D (the vendor is silent):** its last answer counts, and a payout about which it never said anything is told after five days. Silence about one payout hides no debit of another amount.
- **D (the message to a person is lost):** a difference is noted as told only after the message went; until then each run tells it again.
- **I:** no text of the statement is kept, because it can hold names: only the bank's number of the line, its day and amount, and the reference of a payment.
- **Accepted:** the statement comes from the product; whoever can change it there can hide a line. A payout is asked for during 30 days: a return that the vendor reports later, and whose money never comes, is told by the vendor's notice only. A line without the bank's reference and without our number is an `unknown_debit`, and its payout is `paid_but_missing` as well: two entries for one payment.

### 3.442 The payout screens (`ui`, `hlp`; R1-D-785)

- **S, E (somebody approves the own payout or release, or approves twice):** the screen shows no button to who asked and to who approved already. It decides nothing: the approvals engine refuses it too.
- **R (a payout that may have left is read as "not paid" and paid again):** everything that is not known is "Unclear", with a warning and no button: also an approval without an answer, and a payout with an open difference. A return says first to look for the money.
- **T (a click on another site approves):** each form posts with the product's CSRF token.
- **I:** the screens show the receiver's name and the end of the account, to the people whom the product lets in.

### 3.443 Two ways to Claude, and a limit for each caller (`connectors`, `ai`; PR-OH-52; R1-D-787)

- **I (data leaves India through Bedrock):** a model id with its maker, or a profile that begins with `in.`; anything else is refused before a request. For a profile AWS is asked where it leads, and a target outside the two Indian regions stops the call.
- **I (AWS keeps what was sent):** AWS is asked for the account's data retention in both regions, at the start, every 15 minutes and for every new key (it may lead to another account); a call is sent with the key that was checked. Only `none` in both lets a call through. No answer counts as "keeps data".
- **I (more than internal data goes to Anthropic's own API):** three independent barriers: the residency of the model record, the tenant's permission for AI across the border, and the class that the adapter itself carries (INTERNAL), which the router now checks for every adapter. The adapter is off.
- **I (personal data in a batch):** the scrubber's marks cannot be put back a day later without storing what they stand for. So a batch with anything the scrubber found is refused.
- **I (a caller's key names a person):** the form of the key allows no spaces, capitals or addresses, and the guide says what it is for.
- **S, E (a stolen or old key):** keys come from SECRETS for each call and are in no error, log or record.
- **D (cost without a limit):** cost is added in millionths, so many cheap calls reach a limit; open batches count with their estimate, whenever they were submitted, and two at once are checked one after the other; cached tokens without a price of their own cost the full price; a refused answer is not repeated.
- **T (a refusal or half an answer taken for a result):** both are named as such, have no tool calls and are never taken as valid JSON or kept as a notebook's output; an end that the adapter does not know counts as half an answer. A batch with a schema gives its answers only with that schema.
- **R:** prices are changed in the ledger with their day and page; each item of a batch becomes one run, also when two collections run at once.
- **Accepted:** between two checks, at most 15 minutes, a changed retention at AWS is not noticed. A batch whose submission broke off may still run at the provider and be billed. An estimate in tokens is about four characters each.

### 3.444 The calculation of returns (`returns-kernel`, `returns-packs`; PR-OH-53 with PR-LDC-64; R1-D-788)

Pure functions: no network, no file, no clock, no setting. The caller holds the data.

- **T (a rule changed by somebody):** each pack is checked against its SHA-256 and a strict form; a rule with an unknown word is refused. A pack is chosen by the day, and none is used outside its time.
- **T (a filed file that is not what it seems):** a NIL return is carried forward only from a file that says it is NIL, is of the right return and holds no table, no amount and no field about a borrower; a comment says nothing. A document type declaration is refused, so no entity is read. Days change only as the whole text of a field or in the name of a period, and the result is read and checked again.
- **T (a wrong day or name):** a wrong, same or earlier date, a day of signing before the period ends, and a stray sign in a field of the signatory are refused.
- **I (borrower data in a report):** findings name the row, the account and the field, never a name, PAN, number or amount. The account number is needed to find the row, so treat a report as borrower data all the same.
- **D (a mapping that runs as a pattern):** a mapping names one of the known patterns; its own text is never compiled.
- **D (a file built to be slow):** a NIL file has at most 1 MB and is cut into its tags in one pass.
- **T (one borrower's data in another's record):** a ledger matches an account number only as a word of its own; a record with two facilities is refused; nothing that belongs to one borrower is copied into a new loan, and what is copied is named for a person.
- **R (half an import filed):** `openImportLines` names what still needs a person, and an answer without a reason is refused where one is needed.
- **I (this repository is public):** companies, borrowers and figures in the tests are invented; the tool, its masters and every file of a client stay outside.
- **Accepted:** every part is `unproven`. The rules are the owner's reading of RBI's Directions and can be wrong; a person files.

### 3.445 Small requests of the products (`connectors`, `fakes`; R1-D-789)

- **I (a value in a refusal):** an SMS refused for its tag names the template, the place and the tag, never the value; it can be a code.
- **S (a receipt nobody sent):** each recording fake signs its receipts with a key of its own object and refuses a wrong signature. The fakes are refused outside `local`, `dev` and `test`.
- **T (a payment that never was):** `remember` is a method of the fake alone; no reference adapter has it.

### 3.446 The OpenAPI document from the contracts (`contracts`, `tenancy`; PR-FBX-47; R1-D-790)

- **I (the document shows a route that is not for clients):** a route marked `internal` is left out; every other route is meant to be public. The document names fields and scopes, no data and no address of ours.
- **I (an error repeats what was sent):** an error has the place and the rule. The names of unknown fields are the sender's own words, so they are not repeated either.
- **I (a stranger learns the fields from errors):** the check runs after the guards.
- **E (the document names a scope that nobody asks for):** the guard of the product reads the scope from the same contract; the guide says that the platform does not do it for the product. A handler without a contract is found by `contractsOf`.
- **D (a large request makes a large answer):** at most a hundred errors.

### 3.447 A token set of a product (`ui`; PR-UDF-148; R1-D-791)

- **T (CSS in a token):** the typefaces of a language go through the same check as every other value, and the tag of the language has a strict form.

### 3.448 The last question, the review of a text, and sources out of a notebook (`notify`, `vidhi`; PR-EQ-1011, PR-OH-51; R1-D-793)

- **T (a message goes out though the product's rule changed):** the product is asked last of all, after the switches, the block list and the consent. Only a plain `true` lets it go; an error sends nothing.
- **D (the question holds up everything):** a delivery that could not be asked about waits five minutes behind the others. A security message is not asked about, so a product cannot keep one back.
- **I (a name in the reason):** the product's code is kept only in the form of a code; anything else reads `refused_by_product`.
- **E (a named channel goes around a choice):** it only narrows. The organisation's routing, the person's choice, the channels a class never uses, and quiet hours apply as before.
- **S (a review that nobody gave):** it needs a role of the organisation, never comes from the maker or from the platform, holds the digest of the text, and is never changed. The approval by another person stays.
- **T (an SMS or WhatsApp text that is no longer registered):** the registered texts are read at every delivery; one that was withdrawn fails closed.
- **I (a source that is not for this person):** its text reaches neither the AI nor an output for others; an output made from it is refused. A notebook of another organisation shows no source at all.
- **T (a source is taken out while the AI writes):** the output is marked old when it is stored, under a lock on the sources.
- **T (orders in a paper):** they are taken out, or the paper is refused whole. The patterns are English and no guarantee; the text stays a data block without tools in both cases. Accepted, as before.
- **Accepted:** the sealed text of a source that is out stays until the workspace is erased (question #418).

### 3.449 A call that an AI holds, letters by hand, the borrower's step, and an address for a sealed text (`contracts`, `connectors`, `crypto`; PR-EQ-1008, PR-EQ-1010, PR-UDF-1005 (2), PR-FBX-2002; R1-D-794)

- **E (an agent calls people by itself):** a call names a person's decision and an approved script by its hash; an agent as the one who orders is refused.
- **S (somebody else answers and the AI goes on):** no tool runs for another person or a machine, nor before it was said that an AI is speaking. "Answered" is the person's own word and proves no identity; the guide says so.
- **E (the person talks the AI into something else):** it has only the tools of the request, each with a permission that the product checks and that ends with the call. What it hands over is a claim.
- **I (a voice or its text stays at the provider):** a provider that keeps something, or does not say, gets no call. An event cannot carry words. **Accepted:** the provider hears the call while it lasts; no provider is chosen (question #419).
- **S (an event nobody sent):** each delivery is checked for the provider's signature.
- **S, I (somebody else opens the borrower's step):** its address stands on the record only while the code is awaited, is https without a password in it, and is never logged. The code is entered at the depository.
- **I (an address of a sealed text is passed on):** it opens for one signed-in client and at most 15 minutes. The table holds the hash of its random part only, and every refusal looks the same.
- **T (other bytes are served than were shared):** their SHA-256 is compared before they leave.
- **R, T (a letter by hand that nobody posted):** only a person writes down a step, with their id, in the order of time; the receipt is a scan with its SHA-256, added once and never replaced. **Accepted:** what they write is their own word until somebody asks the post with the number (question #419 (5)).
- **T (another letter is printed than was approved):** the document is given only while it has the SHA-256 of the request.
- **I (addresses of people in a list):** the list is for the people of the tenant who post letters: the product guards the page. A document and its scans of two tenants are refused.

### 3.450 A secret in a letter that waits, and what an identity error says (`notify`, `connectors`; LDC-97; R1-D-799)

- **I (a link or code is read in the database, a copy of it or an export):** it waits only in `notify.waiting_secret`, sealed under the tenant's key and bound to its delivery, so it cannot be opened for another letter or tenant. The read-only role has no right to the table, and the dispatcher's own role sees no sealed value.
- **I (it stays after it was used):** the statement that settles the delivery removes it, and every run of the dispatcher removes what has run out. Copies of the database made in between hold the sealed value; the key is not in them.
- **I (it gets out on the way):** the ledger, the held item, the product's last question and the notice about a refused template are made from the notification, which holds `[redacted]`.
- **T (a link that has run out is sent):** the end is checked before the sealed value is opened.
- **D (the key service is down, or a worker has no key):** the letter waits five minutes at a time, the others go on, and the secret is not lost.
- **I (an address in an error text or a log):** the sentence is made of the path without its query. Zitadel's answer is reduced to its error id. **Accepted:** the id of an account stays in some sentences; it says nothing outside the identity provider.

### 3.451 The virus scanner in the cluster (`infra/helm/infrabyx-app`, kind `scanner`; PR-LD-73; R1-D-800)

- **S, I (anybody in the cluster sends files or stops `clamd`):** it speaks plain TCP and has no sign-in, so the chart does not render until the pods that may ask are named; all others are refused by the network rule.
- **T (false signatures):** ClamAV signs its sets, and `freshclam` tests a new one before it is taken. `clamd` can read them and never write them.
- **E (a crafted file takes over the scanner):** no secret, token or variable is in the pod; it runs without root and without capabilities on a read-only disk, and it reaches only DNS and the place of the signatures. **Accepted:** with ClamAV's own servers that is port 443 to anywhere, because a network rule cannot name a host; a mirror of your own closes it.
- **D (signatures get old, or `clamd` is down):** the adapter answers `ERROR` and the file stays closed. Two pods in prod.
- **I (a scanned file stays behind):** it goes through the pod's own `/tmp`, which ends with the pod.

### 3.452 The class of a signed file (`connectors` ESIGN; PR-LD-74; R1-D-801)

- **I (a signed file in a weaker place):** only `REGULATED` and `CONFIDENTIAL` can be chosen; both have their own key, take a tenant's own key and give no download that a browser keeps.
- **T, R (a signed file without a lock is changed or removed):** the adapter never set a lock. Every download returns the SHA-256 of the file for the product to keep, and the signatures in it show a change. A product that must keep a file sets the period itself.

### 3.453 Files whose period is over (`tenancy` erasures; PR-LD-75; R1-D-802). Off

- **E, D (staff erase a workspace's files that nobody gave up):** two people of the staff, each with a hardware passkey and a role held before the request; the product's check says for every file that a person deleted it and that its period is over, in the transaction of every step and batch. Every owner is told at the request and two days before each step, and cancels alone during 72 hours and 30 days.
- **E (turned on by a change in code alone):** the platform setting names the same decision, and that decision is for this way alone; whoever changed the setting takes no part.
- **T (SQL that goes round the service):** PostgreSQL takes such a request only from the staff and only for files, takes no approval of the workspace's people for it, and never changes the mark. It cannot check that a period is over; whoever writes SQL as the app role still needs two people's sessions, the waits and the messages.
- **R (a restore forgets which way it was):** the register holds the mark, and a repetition has to match it.

### 3.454 Two people release `kill.payouts` (`config` flags; R1-D-803)

- **E, T (one person lets payouts run again after a stop):** the release is a request that another person approves. `config/0019` refuses the change of the row without a request that was made and approved after the switch was last turned on, so an old request, an old approval, a change of the row alone and a changed time do not help. `FlagAdmin` keeps that row also when the flag itself is in Unleash or a file.
- **D (nobody can release it):** without an approvals engine it stays on. That is the safe side: no payout leaves.
- **Left:** the guard trusts the approval tables, as that of the settings does: code of the product that writes invented approvals with SQL of its own can release it. Who may change the flag in Unleash's own screen is set there. A role that owns the table can switch the trigger off, as with every guard in PostgreSQL.

### 3.455 A bank asks a payment back (`connectors` PAYMENTS; PR-EQ-1007; R1-D-804)

- **S (somebody sends an invented message):** the signature of the provider is checked first, as for every webhook.
- **I (who paid is seen in the message):** name, telephone number, e-mail, the free text and the proof are not passed on.
- **T (an unknown word is read as won):** it is `unknown`, and a person looks.
- **R (the last day passes unseen):** the message has that day; the product makes a task of it. The guide says so.
- **Left:** if the product is not subscribed to these events at the provider, nothing arrives.

### 3.456 The clean-up of messages and sent envelopes (`tenancy`, `notify`; PR-UDF-179; R1-D-806). Off

- **I (telephone numbers and words of messages pile up for ever):** the reason for it. Until it is on, they stay.
- **T, D (the app deletes messages that are still needed):** the app has the right to delete in these tables now. A rule of PostgreSQL lets go only what is older than the days of the tenant's report and 30 more, 72 hours after that report. The days are 365 at least, and the time of the report is the database's own. Without a report nothing goes. A trigger keeps the times that count: the moment of sending is the database's own, and no change makes a message older.
- **I (a file that a person sent with a reply stays behind and nobody can find it):** the product deletes it through `removeFiles` before the message goes. Without that function the message stays.
- **D (the clean-up holds the lock of the erasures for long):** each batch is short, with an index for every look; 40,000 messages took 7 seconds in a test.
- **E (one person shortens the days):** the setting needs two people, and the code has to say the same. Other days begin with a new count and 72 hours.
- **R (nobody knows what went):** one line in the ledger for each batch, and one for the count before.
- **T (a hold that is placed while a batch runs):** both take one lock. A product that places a hold without `lockErasures` can be passed; the guide says so.
- **Left:** code of the product that writes SQL of its own can delete what is due already without asking for holds. It is a year old at least, and the switch does not stop that code. The job itself always asks.

### 3.457 An exit request names its payment (`contracts` origination; PR-FBX-2011; R1-D-813)

- **R (the borrower's second exit request is lost as a repeat of the first):** the payment is part of the key when it is named, so a request for a new payment is a new one.
- **T (one request is answered twice, once with the field and once without):** the lender keeps one exit for each payment, and `FakeLender` shows it. The contract case checks that the same request twice is still one.
- **S, E (an LSP names a payment of another loan):** the lender looks for the UTR among the payments of that `loan_id` and refuses any other.
- **I (one more place holds a UTR):** the LSP has it already from `LoanDisbursed`. It is not shown in full.

### 3.458 The record of a sign-in for up to 400 days (`connectors` IDENTITY; PR-UDF-181; R1-D-816). Default as before

- **I (a year of hashes and session tokens lies in the table):** above 720 hours the daily job takes them out and leaves the record. One line in the ledger says how many.
- **I (a year of sign-ins shows how a person lives):** the row names the account by its id, never the number or the address. It is under RLS and goes with the account when that is erased.
- **S, E (a browser counts as known for a year and gets the known device's part of the codes):** no. The known days stay at 30 at most and are asked for apart from the record.
- **D (the job reads a year of rows every day):** an index holds only the rows that still have something to take out.
- **T (somebody shortens the time to lose the record):** both settings need the security officer and a second person (R4), and the ledger has the change.
- **R (a record is deleted while a court wants it):** the job asks the product's hold check before it deletes the record of a code. If the check fails, nothing goes.
- **Signing out everywhere, removing a device and erasing an account:** see 3.459.

### 3.459 The locked record of a sign-in (`connectors` IDENTITY; #423; R1-D-817). Off unless a product keeps the longer record

- **I (somebody of the product, or a report, reads the records of a person who has left):** PostgreSQL shows a row only in the transaction of the opening, of the daily job and of an erasure. `app_ro` has no right to the table. The name of the action comes from the kernel; code of the product that names it falsely can still read, as with every rule of this kind, so review such code.
- **I (the opening is used out of curiosity):** only a person can open, with a ground and a reference, and each opening is in the ledger. For a legal hold the product's own check must name the record.
- **I (the lock keeps more than the record):** no hash of a code or login, no session and no address is moved. A test reads the whole row.
- **T, R (a record is changed or deleted early):** nobody has the right to change one. Only the daily job deletes, by the settings that need two people, and it asks the hold check first.
- **S (a locked browser still counts as known):** no. Nothing in the sign-in reads the table.
- **R (a person is told that everything was erased):** the report of the erasure names what stays, how many and why; the product's privacy notice says so (guide §7rd).

### 3.460 A licence that is over without an end, and a renewed token of the secret store (`tenancy`, `contracts`, `crypto`, `connectors`; PR-OH-55, PR-OH-57; R1-D-819)

- **T (somebody ends a client's licence, or opens it again):** `state` is one of the fields under the Hub's signature. A message with the field and a signature without it is refused, and so is the reverse.
- **D (a licence is ended by mistake):** new writes stop, reads and exports go on, and a higher version opens it again. The ledger has each version.
- **E (a meter is left out and nobody notices that it has no ceiling):** the guide says it, and a product may choose 0 for such a meter.
- **I (the token of the secret store in a log):** the provider's error is not passed on, and no error names the token. A token is read at each call and not kept.

### 3.461 The messages of Specification 1.8 (`contracts`; R1-D-820)

- **S, T (somebody tells a borrower that a debt is back, or that a pledge will be sold):** `LoanReopened`, `PaymentReversed` and `CollateralSaleNoticeGiven` are signed messages. An unsigned one is refused and never shown.
- **T, I (a borrower is told a wrong cost, or reads who decided):** the share of the borrower goes with `HALF_EACH` only, and no message asks for a payment (R1-D-827). A review names a role by its code, never a person, and one that is later than its message is found.
- **I (a lender's recovery system gets what the borrower wrote, where they are or whom they know):** each kind of the feed has a closed list of fields. A kind agreed with a lender takes no sentence. Both are searched for telephone numbers, e-mail addresses, PAN and Aadhaar numbers.
- **I (an audit message names a customer):** samples are masked references, the scope is codes, and the words of a finding do not travel.
- **T (a daily file is changed on its way):** the manifest is signed and has the hash of the bytes. A file that does not agree with itself is found before it is compared.

### 3.462 A workspace that has left (`tenancy`; PR-UDF-180; R1-D-822)

- **S, E (a member of the staff erases a client that never left):** three people with a hardware passkey, who held their roles before the request; nobody who ever changed the switch; the client's written yes with its hash; the product's own check that the exit is complete. The owners are told at the request, before the closing and before the purge, and any of them stops it alone.
- **T (a court's order comes after the client has left):** the platform's security officer or data protection officer records the hold from outside. PostgreSQL then refuses every step and every batch, even when the product's own check is wrong. The client's people cannot lift it.
- **T (the exit is opened again while a batch runs):** the product takes the client's lock from the platform's workspace; the batch ends first and the next one sees the change.
- **T (an old yes is used again after the client said no):** refused by its hash.
- **Left open:** PostgreSQL does not see an open request of a person, because another module keeps it. The product's check answers for it.
- **E (a role named for this approves or carries out something else):** PostgreSQL refuses it for every erasure that the workspace asked for. The named roles see these erasures alone.
- **T (the written yes is changed later):** its key, hash and day are fixed in the request, in the ledger and in the signed register. A repetition after a restore must have the same.
- **D (what the checks read is erased in the middle):** the erasure is held and says `exit`; nothing more goes.
- **E (the visit becomes a way into the workspace):** it names one erasure and at most two steps, and every rule of the step is checked again. It gives no context and no read. A product that makes an ordinary session of it would still be refused by the kernel, because the workspace is closed.

### 3.463 An outside reader: branches and the audit ledger (`tenancy`, `audit`; PR-FBX-2004; R1-D-823)

- **I (the reader sees another branch):** the kernel takes the branches from the approved grant in the same transaction and overwrites the caller's. The restrictive policy of the table counts as well.
- **I (the ledger shows more than the grant covers):** closed unless the grant says `audit_trail`. A line names no legal entity, so a grant that leaves one out sees nothing without branches. A legal entity that is added later closes it by itself.
- **I (an address, a browser or a short content is guessed from its hash; old values):** no right on any hash, and none on the edit log.
- **E (a grant becomes wider after its approval):** the database refuses a change of what a grant covers, of its person and of its days. An empty list of branches no longer means all.
- **T, R:** the role only reads, and every read is a line in the ledger.

### 3.464 Texts carried to another environment (`cms`; PR-EQ-1012; R1-D-824)

- **T (the file is changed on the way):** a hash for each text and one over all, and the reader must give the approved hash from another source. A file with new hashes is another file and is refused.
- **T (script or a strange link in the file):** every text goes through the same schema and the same sanitiser as one that is typed, and the file has a strict shape with limits.
- **E (the file goes round the second person):** it makes drafts and proposals only, by the Studio's own methods, with the roles of the reader. A service or an agent is refused.
- **I (something unpublished or a person's id leaves):** only published revisions and policies in effect are read; no ids of people; the parameters of policies only on request.
- **R:** both sides have a line in the ledger with the hash and the counts.

### 3.465 The end of the ledger's oldest part (`audit`; PR-UDF-178; R1-D-826)

- **T, R (somebody removes lines that speak against them):** a cut takes whole days from the oldest side only, never a line younger than eight years, and needs two people of the platform with a hardware passkey, a count, and 72 hours. Every step is a line of the same ledger, and the cut begins only when the ledger names both people with what they decided on.
- **T (the app or a person with the app's rights deletes directly):** only `svc_ledger_cutter` can delete; nobody signs in with it. Its one function takes only the lines of a cut that has begun, never under an open legal hold, only in a transaction that sees a hold committed just before, and counts them. PostgreSQL compares the lanes of a cut with the anchor and with the lines that are there, and counts what would go. The guard of the ledger checks the eight years once more for each line.
- **T (a false cut hides a deletion):** the row of the cut is signed and holds the anchor's signed file. `verify` checks both signatures and compares them with the row of the anchor, which nobody can change. If one does not fit, the chain is broken and `LedgerChainBroken` is raised. The job checks the same before each batch, a new cut before it is asked for, and the anchors pass a false cut over. So nobody can put an honest cut on top of a false one. A row in a form that no cut has is a break too, not an error, in `verify`, in the anchors and in the restore drill.
- **T (a line that a hold keeps is changed or goes missing during a cut that stopped):** these lines are checked from the first one that is left up to the signed head, in `verify`, in the check with the anchor files and in the restore drill. Before the job goes on they are checked again, so a changed line does not go. The number of lines here, the count in the row and the last line of the ledger about the cut must agree, so a missing line at the front and a deletion that nobody wrote down show too.
- **T (half a day goes):** refused when the anchor was signed before its day was over, or when a line of that day lies behind it or a later day's line before it.
- **S (an anchor signed with another key of the same KMS):** only the anchor key of today and the named retired ones count.
- **R (a break is cut away):** the lines that would go are checked against the anchor before the request and again before the first deletion.
- **D (evidence that a court or a client needs is gone):** any legal hold in the workspace stops it, also between two batches: those of the platform's packages (`LegalHolds`, `consent`, `trust`) in the code and in PostgreSQL, the product's own through `stays`. Each package answers for its own holds with a function; if that is missing, the job fails and nothing goes. The product says from which day on something must stay. No answer means that nothing goes.
- **Left over (1):** PostgreSQL does not know the holds that a product keeps in tables of its own, and it cannot check a signature or tell who a person is: for that it relies on the app. What the app does wrongly here shows in `verify` and in the lines of the ledger. Products place a hold with `LegalHolds`, so that PostgreSQL knows it. **(2)** A false cut stays as a break for good, and no later cut is possible in that workspace until the platform offers a way to set it aside. Lines then stay longer than planned; nothing is lost. **(3)** The owner of the database can switch every guard off. Then the signed files of the anchors still show what was there. Their lock in the bucket ends after eight years; the row of the cut keeps the file of its own anchor. **(4)** A restore can bring back an open cut that was cancelled, or lose a hold. The guide says what to do before the switch goes on again.

### 3.466 The short form of a recovery message, and the calls of a facility (`contracts`; PR-130; R1-D-828)

- **I (the lender's side reaches the borrower's product):** the short forms are closed at every level, so the sacrifice, the approver, a reserve price or another party's details are refused. A test tries them on each form.
- **I (personal data in a free field):** every text and unknown field is searched for an Aadhaar number, a PAN, an e-mail address and a phone number.
- **T (a drawdown to another account):** the request has no field for an account, and one that brings such a field is refused.
- **S (a false picture of a loan, or a false list):** both are signed by the lender. The schema does not check the signature; the guide says to do that first.
- **T (an old picture takes a payment away):** it carries the number of the last message, and the consumer refuses an older one.

### 3.468 Staff without an address, and a passkey that can be proved (`contracts`, `connectors`; PR-OH-58; R1-D-830)

- **S (a password passes for a passkey):** the word `hwk` is given by a step that Keycloak runs only after a passkey, and a later sign-in with a password in the same browser takes it away. Both are tried on a real server. `applyRealm` compares the conditions of the flow and builds it anew when somebody changed one.
- **E (the flow is half built):** it is bound to the realm only when it is whole, and the realm goes back to Keycloak's own flow while it is built anew. Without the step `amr` says less, never more.
- **E (a recovery code opens a protected role):** the token says `recovery`, which is on no list of second factors, so the role is refused.
- **S (somebody gives themselves the address of another person):** in a realm of accounts without an address only an administrator can set one, and nobody signs in with one. A user name has no `@`.
- **I (a first password that stays in use):** it always works once only; the adapter leaves no other choice.
- **D (a passkey is not found at the next sign-in):** Keycloak now gives the browser the word it knows, so that the key is kept with its account.
- **Left over:** `hwk` does not tell a hardware key from a passkey that syncs; `hardwarePasskeys` does.

### 3.467 A loss guarantee, and what no licence takes away (`contracts`, `tenancy`; PR-UDF-1006, PR-OH-59; R1-D-829)

- **T (a loan is put into the set afterwards):** the message carries the number of loans and a hash over them, and the guide says to compare it at each renewal. The package does not keep the set.
- **R (a guarantee outside the law is hidden):** a schema does not refuse it, so it reaches a person; the calculator names the breach.
- **I (personal data in a free field):** every text and unknown field is searched for an Aadhaar number, a PAN, an e-mail address and a phone number. An address on the web with a user name or a password in it is refused.
- **T (somebody shows a payment of the guarantee as one of the borrower):** the message says it is a share between lender and provider; the guide forbids it on the borrower's page.
- **D (a licence that ended locks a client out of its data):** `mayIn` answers yes to reading and to both exports without looking at a licence. It gives no right by itself: role and row-level security decide as before.

### 3.470 Texts that give the AI orders, and the class of a waiting call (`ai`, `vidhi`; PR-OH-60; R1-D-832)

- **E (a text of somebody else steers the AI):** the guard knows more wordings and looks through signs that nobody sees. It stays a first filter: texts of others are data blocks, a tool outside the manifest stops the task, and a locked action waits for a person.
- **D (an ordinary question is blocked):** sentences of daily work with the same words are in the test texts and must pass.
- **I (a text stays open in an approval because its tool was marked too low):** each call is checked. Anything else than ids, codes, numbers, dates and hashes, and everything that looks like a person's number or address, brings back the class of the skill, sealed. A single name without a blank cannot be recognised; the guide says so.

### 3.469 The messages for the later loans (`contracts`; PR-UDF-1007; R1-D-831)

- **S, T (somebody makes up a yes, or another payee):** the question and the answer are regulated messages, with a signature that is kept. The answer repeats the role and the amount that the borrower saw, and the guide says to compare them.
- **T (the question is changed after the yes):** another payee or amount needs a new number. A schema cannot see the earlier message; the product refuses a changed repeat of the same key, as for every message.
- **E (silence becomes a yes):** no answer in time is a no, and a yes is no order to pay.
- **R (two messages about one fact differ):** a step that a message of §6.5 tells is refused, so a release is told by the signed message alone.
- **I (personal data in a text):** texts take no link; an Aadhaar number, a PAN, an e-mail address and a telephone number are refused everywhere outside the references, and any long number in the name of a payee. A name cannot be recognised. The answers of the household are personal data: they go with the borrower's consent for one lender.
- **T (a wrong price of gold):** it feeds an indicative figure only; the lender decides by its own test of the metal.

### 3.471 Licences as applied, and a dispute about a count (`contracts`; PR-FBX-2013, PR-FBX-2014; R1-D-833)

- **I (data of borrowers or users reaches the Hub):** every shape is closed; an unknown field is refused, and so is a text with a telephone number, an address of mail, a PAN, an Aadhaar number or a link. A name in a text cannot be recognised; a product may send a code in its place.
- **S, T (a made-up answer to a dispute):** the message is not signed for evidence. It changes no licence, no count and no invoice: a count changes only by a new statement of the product.
- **I (one client reads the licences of another):** the question names one client, and the door is the product's own, for the Hub's machine alone; the guide gives the shape and no door.
- **D (a dispute without an end):** a refused dispute has an answer now, and it says why.

### 3.388 The consent hash with the group key (PR-018, #381; R1-D-702)

- **I (a telephone number is found from the hash in a message or a log):** the hash needs the group consent key now. Before, all numbers could be tried in minutes.
- **I (one product loses the key):** then its holder can try numbers again, for every product. The key is in SECRETS only. A new key means new hashes in every product on one day.
- **The same for `contact_hash` of `LeadCaptured` and `candidate_hash` of `CareerApplicationReceived`** (#393, R1-D-720). A lead with another key or the old hash is refused by the receiver, because the hash does not fit the fields that it fetches. Nobody is written to by mistake.
- **R, D (a withdrawal is lost because one product has another key or the old hash):** nothing fails there, so the guide has every product compare a value before the change. The person's opt-out in the product where it was given always holds.
- **T (a message of the old form):** it has 64 hex characters too and cannot be told apart. It finds nobody; it never opts out a wrong person.

### 3.472 The platform's own line in production (`tenancy`; PR-OH-61; R1-D-834)

- **Somebody makes themselves staff of the platform with it:** the call writes the line of the tenant alone, no membership and no role. It needs platform scope in `tnt_platform`, which the kernel gives to `PLT_*` principals only.
- **A customer's owner reaches the register of models:** not possible. `ORG_OWNER` has no platform scope, and the promotion still needs `PLT_SECURITY_OFFICER` and two people.
- **Several starts at the same time:** one line, and each start that wrote or met it is in the ledger.
- **A line with the same id that is not the platform's, or is suspended:** the call stops. It repairs nothing by itself.

### 3.473 The application named in a status (`contracts`; PR-UDF-183; R1-D-835)

- **S, T (a lender names the application of another lender's borrower):** the service provider looks only among the applications that it sent to this lender, and never replaces a number that is there. The guide says both.
- **I (a reference tells something about the borrower):** it is the provider's own reference, which the lender holds already. It carries no personal data.

### 3.474 The Operations Hub does not answer (`tenancy`, `config`; PR-124; R1-D-836)

- **D (silence stops a client's work):** nothing reads this table to decide about a licence. It only tells the product's own staff.
- **S, T (somebody hides the silence):** the line is written in platform scope in `tnt_platform` only, which row-level security holds too, and each write is in the ledger. A product that calls `answered` without an answer of the Hub hides it, so the call belongs behind a checked signature or a good reply.
- **R (nobody was told):** the ledger has each notice. If the notice fails, nothing is recorded and the next run tells again.
- **I:** three times, no client and no person.

### 3.475 Societies, groups of borrowers, and the catalogue of fees (`contracts`; PR-UDF-1008 to PR-UDF-1010; R1-D-837)

Shapes only. Nothing is sent or stored by the platform.

- **A surety whom nobody asked:** `SuretyOffered` and `SuretyAnswered` are regulated messages with a detached signature. The offer names the person's consent and the digest of the text that they read.
- **A member number in logs:** it travels in the body of the call, not in the address. The answer has facts for an active member alone, and the guide says to show one neutral sentence for every other status.
- **What people learn about each other:** no message says why a surety was not taken, why a member left, or what anybody paid in a meeting. `SuretyAnswered`, `GroupMemberLeft` and `CentreMeetingHeld` refuse every other field.
- **Identity numbers:** every open shape refuses what looks like an Aadhaar number, a PAN, a mail address or a telephone number. A name in free words cannot be recognised.
- **A false list of prices:** a product checks the signature before it reads the document, and never takes an older one, or one with a module that it does not know. A price of an unknown model is not shown.
- **Left:** a name inside `place`, `purpose` or the reason of a refusal. The producer looks at these.

### 3.476 Files in a sealed folder, and archives that carry changes (`export`; LDC-1001, LDC-1002, LDC-1004; R1-D-838)

- **A file of a restricted folder outside its seal:** these files are collected apart from the others. They, their names and the list of those left out go into the inner archive before it is sealed, and never into a numbered part, which has no encryption. A test searches the whole outer archive for their names and words.
- **More people who can read them:** none. Who may ask for the folder, the second person, the fresh key and its single release are the same as before. Without the class asked for, the datasets and their files stay out.
- **A sealed folder exchanged while it waits:** it is stored already encrypted, and at delivery its SHA-256 has to be the one of the manifest.
- **A file of another workspace or from quarantine:** the same checks as for every other file.
- **Too much memory:** one limit for the files of all restricted folders of an archive (256 MiB at most).
- **A deletion that nobody notices:** an incremental names the ids of all rows there are. The ids are in the archive only for a dataset that the archive holds anyway, and the rows that `leaveOut` keeps back are not among them.
- **A wrong table in `standsFor`:** it would put false lines into the list of relationships. The database has to confirm that the view reads the table.
- **Left:** a row changed without its time being set is missing until the next full archive.
