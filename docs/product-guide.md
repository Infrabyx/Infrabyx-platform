# Product guide — building a product on the platform

For the teams of LawDocs, LawDocsComply, Equator, Finbyx, Udofin and Operations Hub. It collects what a product repository does to adopt the `@infrabyx/*` packages and the shared infrastructure, and the owner decisions behind each step (`docs/DECISIONS.md`). The spec of record stays `docs/ipb/` and `docs/ecosystem/`.

## 1. Start the repository

1. From this repository at a release commit, after `pnpm install --frozen-lockfile` here (the scaffold refuses to start without it): `pnpm scaffold --product <code> --name "<name>" --out <dir>` (PL6-D-14). It writes the five apps with your product code in place of the reference default (`LD`), the toolchain, CI, CLAUDE.md, STATUS, DECISIONS, the local stack, the chart values and the OpenTofu stacks; each `.env.example` is already what `infrabyx-env example --product <code>` writes (R1-D-07).
2. Create the GitHub repository from that folder, ask the owner to grant it read access to every `@infrabyx` package (§7gk; CI installs with `GITHUB_TOKEN`), keep a `read:packages` token for Renovate and developer machines only, and apply your ruleset (the shape of `infra/policy/github/rulesets.json`: squash merges only, signed commits, linear history).
3. Copy from this repository on day one: the git hooks (`lefthook.yml`, `infra/policy/hooks/`, `.gitleaks.toml`, `commitlint.config.mjs`), the secret scan, and the integration, NN, container, compose and a11y CI legs as your code grows.

## 2. Install and upgrade the packages

**Still on the releases of early December 2026** (`ui` 1.4.x, `contracts` 1.62 to 1.64)? Follow `docs/adoption/early-december.md`: every step in one page.

The committed `.npmrc` names the registry only (ADR-0002); CI writes the token through `actions/setup-node`, developers once with `pnpm config set "//npm.pkg.github.com/:_authToken" <token>`. Pin exact versions and move every `@infrabyx/*` dependency together; Renovate proposes the bumps (the 7-day minimum release age exempts `@infrabyx/*`). Each release lists what a product must change (migrations through `infrabyx-migrate`, settings, environment variables) in the gate report and STATUS.

**Running the platform CLIs.** Call them by name: `pnpm exec infrabyx-migrate …` (or a `package.json` script), `infrabyx-env`, `infrabyx-rls-lint`, `infrabyx-migration-lint`, `infrabyx-seed` and the others. Before the patch release that carries platform request PR-UDF-005 (STATUS, "Releases after 1.0.0"), ten of the fourteen CLIs exited 0 without running when started through a `node_modules` symlink: `pnpm exec` with linked packages, npm's `.bin`, and `node node_modules/@infrabyx/<pkg>/…` as the chart's migration job runs it. A CI step built on them passed without checking anything. Once on that release, remove any wrapper that runs a CLI by its real path (Udofin's `scripts/platform-cli.mjs`, and `scripts/env-example.mjs` calling `generateEnvExample` directly) and call the CLI itself; a run prints its usage or its findings, never nothing.

## 3. Images

The platform does not publish images (owner answer #67(3)). Build your own from the shared Dockerfiles, `infra/docker/node` (api, worker) and `infra/docker/next` (web, public, console), with the base images pinned by digest as they are here (`@IPB-01-AT-01`, `@IPB-01-AT-15`). Push them to your own registry by digest, then sign each image and attest its CycloneDX SBOM from your release workflow (section 6).

## 4. OpenTofu state

Compose your cloud's `platform` module in `infra/terraform/envs/<product>/<env>/`, from `infra/terraform/envs/example/preview`. State is SECRET class: some provider-generated secrets live in it, for example the Memorystore AUTH string on GCP (PL6-D-06). So:

- **Client-side state encryption is on from the first apply** (owner answers #71, #72; PL6-D-16). The example stack's `encryption` block encrypts state and plans with AES-GCM and sets `enforced = true`, so OpenTofu refuses to write either unencrypted. Supply the key at run time, never in a file: `TF_VAR_state_passphrase` (at least 16 characters) from your CI secret store, or replace the `pbkdf2` key provider with your cloud's KMS (`aws_kms`, `gcp_kms`) or OpenBao (`openbao`) key provider once the key exists.
- The scaffolded stacks reference the platform modules by git (`git::https://github.com/Infrabyx/Infrabyx-platform.git//infra/terraform/modules/…?ref=<commit>`), which works without a credential while the platform repository is public. If it is made private later, `tofu init` needs a read token for it (a fine-grained token with contents read on that repository, supplied through the git credential helper or `GIT_ASKPASS` in CI, never in the module source).
- Keep the state in the cloud's locked remote backend (S3 with `use_lockfile`, GCS or Azure Blob), with the bucket's own encryption and versioning.
- Losing the passphrase or the key makes the state unreadable: keep it with the break-glass material, and rotate it with a `fallback` block (the old key) for one apply.

## 5. Admission policies

Apply `infra/policy/kyverno` to every cluster. `verify-images` refuses an unsigned or unattested image (owner answer #67(1)):

- **Enforce** in every namespace except those labelled `infrabyx.dev/env` = `local`, `dev`, `test` or `preview`, where the same check only audits. Staging, demo, pre-prod, prod, dr and an unlabelled namespace are enforced. Label each namespace when you bootstrap the cluster.
- Add your registry path to `imageReferences` and your release workflow to the attestors' `subjectRegExp` (for example `^https://github\.com/Infrabyx/<repo>/\.github/workflows/release\.yml@refs/heads/main$`), or replace the keyless attestors with your KMS public key if you sign with a key (section 6).

## 6. Signing and its privacy cost

The platform signs its BOM and attests every published package with cosign keyless signing (GitHub OIDC, Fulcio certificates, the public Rekor transparency log). Verify a platform release with:

```sh
ID='https://github.com/Infrabyx/Infrabyx-platform/.github/workflows/release.yml@refs/heads/main'
cosign verify-blob --bundle bom.cdx.json.sigstore.json --certificate-identity "$ID" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com bom.cdx.json
npm pack @infrabyx/tenancy@<version>
cosign verify-blob-attestation --type cyclonedx --bundle infrabyx-tenancy-<version>.tgz.cdx.sigstore.json \
  --certificate-identity "$ID" --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  infrabyx-tenancy-<version>.tgz
```

The bundles are attached to each package's GitHub release.

**The bundle is the proof; the search is a convenience.** `verify-blob-attestation` checks the log's signed proof that the bundle carries, and needs no search. The log's search by SHA-256 is an index beside the log, and it can miss an entry that the log holds. The platform's release job ends only when that search finds every tarball (PR-EQ-044), and attests a tarball again when it does not. A product's gate should rest on the bundle, and treat an empty search as a question to raise, not as a missing signature.

**Keyless signing from a private repository is public.** Every signature writes a certificate to Rekor, a public, append-only log that cannot be redacted. The certificate names the repository, the workflow file and the ref (for example `https://github.com/Infrabyx/<repo>/.github/workflows/release.yml@refs/heads/main`), and the log entry carries the artefact's digest and the time. For a private product repository this discloses the repository's name and release cadence. A product that must not disclose them signs with a KMS key instead: `cosign sign --key awskms:///<key-arn>` (or `gcpkms://`, `azurekms://`, `hashivault://`), with `--tlog-upload=false` if nothing may reach Rekor, and lists the key's public key in its Kyverno attestors (`keys:` instead of `keyless:`).

## 7. Before go-live

- Wire the real adapters for every port you use; the fixtures refuse to start from staging up (`APP_FIXTURE_ADAPTERS`, PL6-D-08).
- **Outbox relay:** from the minor after 1.0.0, run the platform `OutboxRelay` (`@infrabyx/tenancy`) in the worker as the `SVC_OUTBOX_RELAY` service reader (owner answer #74(e), R1-D-01). Add `select tenancy.register_outbox('<schema>');` to a migration of each module that has an outbox: it grants the relay only that table's relayed columns and fails if the table lacks forced RLS or a needed column. The relay reads pending rows across tenants (ledgered in each tenant), then delivers and marks each batch in that tenant's own context with one `<schema>.outbox.dispatch` ledger entry. The reference worker shows the wiring; retire any per-tenant relay of your own then.
- **Websites:** product editors will not edit JSON; the visual block editor for pages (PR-038) must be in place before the first product website goes live.
- Run `pnpm exit-runbook --routing <your production routing file>` and keep the runbook younger than 180 days; generate the BOM with each release (IPB-01-38, IPB-01-40).

## 7a. Consuming Ecosystem events

A module that consumes Ecosystem events keeps its own inbox (Spec §3.5). Its migration calls `select tenancy.create_ecosystem_inbox('<schema>');`. The worker then uses `new EcosystemInbox({ kernel, audit, schema, environment: "live" })`:

1. **Receive.** In the webhook handler, after the delivery signature verifies, call `inbox.receive(ctx, envelope, { businessKey })` in the consuming tenant's context, then answer 2xx. The business key is the event's idempotency key from Spec Part 6. A duplicate is acknowledged and never processed again.
2. **Process.** Call `inbox.drain(ctx, handle)` from the worker. `handle(tx, event)` runs in the event's own transaction, in `seq` order per subject. Events ahead of a gap wait.
3. **Sweep.** Call `inbox.sweep(ctx, { handle, replay, raiseBreak })` every few minutes:
   - `replay` fetches the missing events from the producer's `GET /v1/events?after=…` and passes each to `receive`;
   - `raiseBreak` publishes `ReconciliationBreakRaised` through the module's outbox in the transaction it is given.
4. **Reconcile.** After a break, an operator reconciles the subject from the owner's snapshot (`GET /v1/[aggregate]/{id}`) and calls `inbox.setPosition(ctx, source, subject, lastSeq)`.

## 7b. Signing and verifying regulated messages

For an event that `isRegulatedMessage(type)` names (Ecosystem Spec §3.6):

- **Producer:** sign it with `signRegulatedMessage({ event, kid, sign })`. `sign` is the KMS port's `sign` with the product's ES256 regulated-message key, and `kid` is that key's id. Store the returned JWS with the event and send it as the event's `signature` attribute.
- **Consumer:** check it with `verifyRegulatedMessage(event, jws, { keys, replay })` before `EcosystemInbox.receive`:
  - `keys` is a `RegulatedKeyRing` of the producer's published keys;
  - `replay` is a shared `ReplayStore` when several instances verify.
  - A failure answers 401 and is logged with its reason, never with the event.
  - From the next `tenancy` minor the inbox can verify it and keep it beside the event instead: `receive(ctx, envelope, { jws })` with the `regulated` option (§7eh).
- **Rotation:** add the new key to every consumer's ring first, then sign with it, and finally set the old key's `notAfter` to the end of the overlap.

## 7c. Scheduled per-tenant jobs

A job that must run for every tenant (the IPB-02-51 chain verification weekly, the anchor daily, or a product's own) lists the tenants through `TenantSweep` and runs once per tenant in that tenant's context:

```ts
const sweep = new TenantSweep({ kernel, audit: sink }); // after infrabyx-migrate (tenancy/0005)
const audits = new AuditSweep({ service: auditService, tenants: sweep });
const weekly = await audits.verifyAll(); // weekly.broken: tenants whose chain broke
const daily = await audits.anchorAll(yesterdayUtc); // daily.failed: tenants to retry
const own = await sweep.run((ctx) => myJob(ctx)); // ctx: tenant scope, svc_tenant_job
```

- The list is a ledgered `SVC_TENANT_SWEEP` read (`id`, `status` only); every tenant's ledger shows it.
- A job runs as `svc_tenant_job`, or as your own service principal passed as `jobPrincipal`, never as the reader.
- Schedule the calls in your worker (Temporal schedule or cron), and alert on `broken` and `failed`.
- **A timer per record (PR-UDF-035, PR-FBX-13 (1); R1-D-49).** Run `infrabyx-migrate` (`workflow/0003`). Register your kind with its handler first: `timers.on("udf.journey.abandon", async (ctx, t) => …)`. Kinds are `<product>.<area>.<name>` in lower case. Then, in the transaction that opens the record, call `timers.schedule(tx, "udf.journey.abandon", journeyId, at)`; cancel it with `timers.cancel(tx, journeyId, ["udf.journey.abandon"])`. References have 1 to 64 letters, digits, `_` or `-`. The handler runs as `svc_workflow_timers` in the timer's tenant, is retried with back-off up to 5 times, and must re-check the record's state and return `"stale"` when it moved on. Udofin can retire the daily idle-journey sweep (UDF-D-125); Finbyx can expire an external-access grant at its `valid_to` (AU7.2).

## 7d. Customer sign-in (one-time codes and DPoP)

End users who are not staff (borrowers, clients, parties) sign in with a one-time code in a **customer realm** of your product (R1-D-19). Never put customers in a staff realm.

1. **Run Keycloak with the extension.** Build `infra/keycloak/customer-otp` (`docker build -t <you>/keycloak-customer:26.8.2-3 infra/keycloak/customer-otp`) and run that image instead of the stock one. Apply the realm in your deploy job: `KeycloakCustomerIdentity.applyCustomerRealm({ baseUrl, masterAdmin, spec: { realm: "<product>-customers", apiClientId, adminClientId, audience, customerRoles: ["<P>_CUSTOMER"] } })`. It refuses a Keycloak without the extension. Keep the two client secrets it returns in SECRETS. On Zitadel, `ZitadelCustomerIdentity.applyCustomerOrg(...)` creates the customer organisation, application and login client.
2. **Wire the adapter.** Use `new KeycloakCustomerIdentity({ ..., store, replay, revocations, sender, customerRoles, settings })`:
   - `store` is a `PgCustomerAuthStore` (`connectors/0004`, applied by `infrabyx-migrate`);
   - `replay` is a `RedisReplayStore` on your Redis, so a proof replayed to another replica is refused. Build it with `RedisReplayStore.fromUrl(url, { password, prefix })` (PR-UDF-032, R1-D-47): the platform holds the Redis client, so you import none. Take the AUTH token from SECRETS, use `rediss://` above development and call `close()` on shutdown. A claim throws while Redis is down, so sign-in then fails closed. Udofin can end its 503 outside fixtures (UDF-D-119);
   - `sender` is `notifyOtpSender({ notify, classes: { sms: "security.sign_in_code", email: "security.sign_in_code" }, context })`. Add that class to your catalogue: category `security`, mandatory, urgent, with your DLT SMS template, the WhatsApp `authentication` template and an email template. Its first variable is the code.
   - `settings` comes from `readCustomerIdentitySettings((k) => settings.get(ctx, k))`. The `int.identity.customer.*` keys hold the limits and lifetimes; they can only be tightened.
3. **The app's device key.** On first launch the app makes a P-256 key pair in the platform keystore (Secure Enclave or StrongBox, not exportable). Every call carries a DPoP proof (RFC 9449, ES256) made with it:
   - sign-in and refresh proofs target `port.signInProofTarget` (the IdP's token endpoint; publish it to the app);
   - API proofs target the API URL and carry `ath`.
4. **Sign-in.** The app sends the login and a proof to your API. Your API calls `startChallenge({ tenantId, channel, login, dpopProof })`, then `verifyChallenge({ tenantId, challengeId, code, dpopProof, deviceLabel })`. The code must be verified by the key that asked for it. Return the `CustomerSession` to the app.
   - `IPB-SEC-019` carries `meta.retryAfterSeconds`; show it to the customer.
   - `IPB-IDN-001` with `meta.reason` `code` or `challenge` means a wrong or expired code.
5. **Requests.** The API guard calls `verifyRequest({ authorization, dpopProof, method, url })` and gets `VerifiedCustomerClaims` (`tid`, `sub`, product roles, `deviceId`, `mfa: false`). `url` must be the URL the app called, as the public sees it. A Bearer token is refused.
6. **Refresh and sign-out.** Call `refreshSession({ tenantId, refreshToken, dpopProof })`; each refresh token works once. A current refresh token sent with another key signs the device out. `listDevices` and `revokeDevice` back the app's "signed-in devices" screen. A revoked device is refused everywhere within 15 s.
7. **Upgrade note.** Rebuild the image whenever the platform moves the Keycloak pin. It moved to Keycloak's 26.8.2-5 rebuild on 21 Dec 2026 (R1-D-519, guide §7jm): `keycloak/keycloak:26.8.2-5@sha256:8671e6d0…`, which clears CVE-2026-136270 and four `sqlite-libs` findings. Before it, it moved to the 26.8.2-3 rebuild on 1 Dec 2026 (R1-D-375, guide §7gp): `keycloak/keycloak:26.8.2-3@sha256:7e66a96e…`, with Red Hat's fixed OpenJDK. Before it: `26.8.2-0@sha256:3879c623…` (12 Nov, R1-D-134). Pin it by digest, not by the `26.8.2` tag, which Keycloak has since moved to later rebuilds. Rebuild now, and run the IdP with the same digest wherever you pinned 26.8.1-2. Before that it moved to the 26.8.1-2 rebuild on 7 Nov 2026 (R1-D-110). The rebuild clears CVE-2026-91415; four base-image findings stay waived to 20 Dec 2026 by the owner (#124, R1-D-109; CVE-2026-91403 is an accepted risk, see the threat model) until a Keycloak or UBI release carries their fixes (`infra/docker/trivyignore.yaml`), so carry the same waivers in your own image scan.
8. **Retention (#86).** Schedule `new CustomerSignInRetention({ store, settings }).sweep(tenantSweep)` daily (`connectors/0005`, R1-D-23). It deletes challenges 24 hours after they expire, guard counters once their lockout window ends, and devices 12 months after last use (`int.identity.customer.retention.*`). Call `forgetDevices` when a customer closes the account: it signs out and deletes every device at once. The database refuses to delete live state (restrictive policies keep a floor below the settings).
9. **Changing or retiring a login (PR-UDF-034, R1-D-51).** For a signed-in customer, call `startLoginChange({ tenantId, userId, channel, currentLogin, newLogin, dpopProof })`. It sends one code to each number; the new number must belong to no account. Then call `confirmLoginChange({ …, challengeId, oldCode, newCode, dpopProof })` with a proof by the same device key. The account keeps its id, devices and subject, and the old number can open a new account. When a number is reported recycled or an account closes, call `retireLogin({ tenantId, userId, channel, login })`: its devices are forgotten, the account is disabled and the number is free. Use the same NOTIFY class as sign-in codes. Udofin can retire its successor link (`borrower_idp_successor`, UDF-D-123).

## 7e. KYC and video calls

`KycPort` and `VideoMeetPort` are defined in `@infrabyx/contracts/ports` (R1-D-21). Build your flows on the interfaces, and test them with `FakeKyc` and `FakeVideoMeet` from `@infrabyx/testing`:

- Pass files as STORAGE references with their SHA-256. Store the evidence each result returns (`vendorRef`, `modelVersion`, `checkedAt`), and for V-CIP the manifest, in your ledgered records. Never store an Aadhaar number: results give its last four digits only.
- Create a V-CIP room with a REGULATED `RoomPolicy` (see `VCIP_ROOM_POLICY`): `participantCountries: ["IN"]`, your tenant's official networks, recording on to the tenant's target, `providerRetention: "none"`. Resolve each joiner's country and proxy status with your GEO check, and pass it to `joinToken`.
- Keep `kyc.vcip.enabled` off until the owner revisits per-tenant STORAGE routing to a tenant-owned bucket (#83, deferred to before Phase 6, which Finbyx has now passed) and Digio's account exists.
- **Digio** (`@infrabyx/connectors/kyc`, `DigioKyc`, R1-D-24) provides `digilockerPull` and `verifyAadhaarOffline`; every other method is `unsupported`, so routing picks another adapter for it. It is off (`int.kyc.digio.enabled`) and `unproven` until the owner's Digio account exists (#147). There is no KYC alternative yet (#91).
- **LiveKit** (the VIDEO_MEET reference, #88) is built under C-26 (#89; §7s).
- **V-CIP in your LiveKit room (M24, R1-D-55).** Build `new VcipConductor({ meet, scorer, store, enabled })` from `@infrabyx/connectors/kyc`: `meet` is your VIDEO_MEET, `scorer` is `kycMethodRouter` with Digio first and IDfy second for `liveness` and `face_match`, and `store` is your `VcipStore` table. Create the room with `VCIP_ROOM_POLICY`, then call `startVcip`. During the call the official calls `assess` with frames from the call, the document photo and the customer's geo-tag; only frames leave for the scorer. The official ends it with `complete({ by, decision })`: an approval needs both checks passed, the customer in India and a recording the provider does not keep, and a rejection needs a reason. Use `drop` when the call breaks. The manifest lists every artefact by hash. Only the session's official may act; keep the official's own sign-in and MFA on that action.

- **IDfy as the second KYC source (R1-D-45).** `IdfyKyc` provides `verifyPan`, `faceMatch` and `livenessCheck`; it is off (`int.kyc.idfy.enabled`) and `unproven` until the owner's IDfy sandbox exists. Give it the account id and API key from SECRETS and your tenant's face-match and liveness pass marks.
- **One KYC port, several vendors.** Wrap your adapters in `kycMethodRouter({ adapters: [digio, idfy], order: { pan: ["idfy-kyc"], digilocker: ["digio-kyc", "idfy-kyc"] } })` and use the result as your `KycPort`. A method goes to the first adapter in its order that has it; the next one is tried only when the first is off, unavailable or lacks the method. A customer-level refusal is final.
- **Finbyx (PR-FBX-24).** Replace the "missing methods are refused above staging" shim with the router: Digio first for DigiLocker and Aadhaar offline, IDfy for PAN, face match and liveness. Keep both vendor flags off until the owner's accounts exist.

## 7f. Books of account: statutory capture, branches and external auditors

For the Companies Act audit trail on books of account (PR-FBX-10), use the database-level capture rather than an application log (R1-D-25):

```sql
-- in a product migration, run by the database owner after infrabyx-migrate (audit/0003)
select audit.register_capture('books.journal_line');
```

- The table needs `tenant_id` and forced RLS. From then on every insert, update and delete is captured with its before and after values, the actor, branch, trace, action and reason from the kernel, the database login and role, the transaction id and the time, in a per-tenant hash chain. Nothing in the application can switch it off, and a registered table cannot be dropped or have its triggers removed.
- Pass `{ action, reason }` to `kernel.mutate` for corrections, so the reason is captured.
- Schedule `auditSweep.verifyCaptureAll()` daily with the other per-tenant jobs and alert on `broken`; auditors read the trail with `StatutoryCapture.query`, and the daily anchor signs its head.

**Branches (R1-D-26).** Build the context with `branchId` (the branch of this change), `branchIds` (the branches the user may see) or `allBranches` (head office). Add `and tenancy.branch_allowed(branch_id)` beside the tenant condition in each branch-scoped table's policy (`tenancy/0007`). It denies by default. The ledger and the capture record the branch.

**External auditors and inspectors (R1-D-29).** An ORG_OWNER or ORG_ADMIN requests an external grant with `ExternalGrants.request` (grantee, kind, purpose, entities, branches, period, days); a different one approves it. Then:

```sql
grant select (id, entity_id, branch_id, booked_on, amount) on books.journal_line to app_external;
create policy journal_line_external on books.journal_line as restrictive for select to app_external
  using (tenancy.external_allows(entity_id, branch_id, booked_on));
```

- Serve the grantee's requests with `new ExternalReads({ kernel, audit }).read(externalContext(tenantId, granteeId, grantId), "books.journal_line", sql)`. Each read is ledgered; a revoked or expired grant is refused (`IPB-TRUST-003`). rls-lint fails a table `app_external` can read without the restrictive policy.

## 7g. Idempotent API calls and break-glass notices

- **`Idempotency-Key` (IPB-10-07, R1-D-27).** Register `IdempotencyKeyInterceptor` (`@infrabyx/tenancy/nest`) on your API. In each POST or PATCH handler, wrap the change: `kernel.mutate(ctx, (tx) => idempotent(tx, req.idempotency, work, { audit }))`, where `work` returns `{ status, body }`. A replay returns the first response; another body under the key is 409. Schedule `new IdempotencyExpiry({ kernel, audit }).sweep(tenantSweep)` daily (`tenancy/0008`).
- **Services that open their own mutation (PR-UDF-033, PR-FBX-21; R1-D-48).** Use `kernel.ambient(ctx, (tx) => idempotent(tx, req.idempotency, work, { audit }), { action })` in place of `kernel.mutate`. Every `kernel.mutate` your services and the platform's engines make inside `work`, on the same `PgKernel`, then joins that transaction in a kernel savepoint. Each joined call keeps its own action, reason and ledger check. A joined call that throws rolls back alone, and the handler decides. Joined calls must be the same tenant and person, and run one at a time (no `Promise.all`); from the next `tenancy` minor another person of the tenant joins as themselves, another tenant runs on its own and a `Promise.all` is queued (§7dq). Reads keep their own read-only transaction, so they do not see the handler's uncommitted writes, unless the handler passes `joinReads: true` (§7cm). Run `infrabyx-migrate` (`tenancy/0015`): keys now belong to the person who first used them. `IdempotencyKeyInterceptor` hashes the route parameters too, so a request in flight across the upgrade may get 409 instead of a replay.
- **Udofin and Finbyx.** Udofin can retire `AmbientKernel` (`apps/api/src/ambient-kernel.ts`) and its principal-in-hash shim (UDF-D-122). Finbyx can retire `FbxKernel`'s first-mutation claim, `respondFrom` and `IdempotentScope`'s path re-hash (PR-FBX-21).
- **Break-glass in your tenants (R1-D-28).** Every use of a platform break-glass grant on a tenant is recorded there (`tenancy/0009`). Schedule `new BreakGlassTenantNotices({ kernel, audit, outbox, product }).sweep(tenantSweep)` every few minutes; on `BreakGlassUsed`, notify the tenant's administrators. Show `list` on the tenant's security page.

## 7h. The application shell: search, workspaces, saved views and page templates

For the shared shell parts of PR-FBX-09 (R1-D-32), use the platform's components and store, and keep only your catalogue and copy:

- **Search and the palette (IPB-07-17).** Post the query (never put it in a URL) to a server action that calls `globalSearch(q, ctx, providers)` from `@infrabyx/ui/search`. Write one `SearchProvider` per source: navigation (`staticProvider` over your filtered menu), settings, shortcuts, then each module's SEARCH index. Each provider returns only what the caller may open. Run `checkQuery` in the browser before sending. Log only `paletteEvent(result)`. Render `CommandPalette` with the result, and bind Ctrl+K in your `ShortcutRegistry` to focus `#palette-query`. A PAN lookup for `kyc.search_by_pan` is a KYC screen of your own; the palette refuses PANs for everyone.
- **Workspaces.** Keep the catalogue and the role or membership map in the product. Pass the assigned workspaces, each with the route that records the choice, to `resolveWorkspace(assigned, cookie)` and `WorkspaceSwitcher`.
- **Saved views and columns (IPB-07-13).** Run `infrabyx-migrate` (`config/0002`). Build `new SavedViews({ kernel, audit, settings })`. Pass the caller's verified team ids as `viewer`. List with `list` and `defaultView`, save with `save`, and keep the column chooser with `layout` and `setLayout`. Render `SavedViewPicker`, `ColumnChooser` and `DataTable` with `applyColumns(columns, layout.columns)` and `density`. Sharing with roles or the tenant is for ORG_ADMIN or ORG_OWNER, and the tenant setting `ux.tables.saved_views_shared` switches it off. A filter holding an Aadhaar number, card number or PAN is refused (`IPB-UX-003`).
- **Pages.** Build list, detail, wizard, approval-queue and dashboard screens on `ListPage`, `DetailPage`, `WizardPage`, `ApprovalQueuePage` and `DashboardPage`, with a `PageState`: `empty` (the purpose sentence from your `hlp.` entry, the first action, a tutorial), `loading` (a skeleton), `error` (what failed, whether it saved, the trace id, a retry) and `denied` (the code, the reason, the screen that fixes it). Every dashboard widget names its evidence class and source.
- **Keyboard map (IPB-06-29).** Render `KeyboardMap` at `Settings › Accessibility › Keyboard shortcuts` from `registry.list()`, each entry tagged with its group.

## 7i. Searchable sealed values: blind-index keys (PR-FBX-25)

- **The key (R1-D-37).** Put one root key per environment in SECRETS at `blindIndexSecretPath(appEnv, product)` (`secrets/<env>/kms/blind-index/<product>`): 32 random bytes, hex or base64url (`generateWebhookSecret()` makes one), with integer versions (`1`, `2`, …). At start-up, `loadBlindIndexRoot(secrets, { appEnv, product })`; below staging use `localBlindIndexRoot()` instead. Build one `BlindIndexer({ product, scope, current })` per indexed field (`scope` such as `cif` or `pan`).
- **Writing and searching.** Store `index(tenantId, value)` as two columns: the value and its version. Search with `candidates(tenantId, value)` (`where (bi, bi_v) in (…)`). Index only high-entropy identifiers (PAN, Aadhaar reference, account numbers), never a date of birth or a pincode.
- **Rotation.** Write a new version of the secret, then build the indexer with `current` the new root and `previous` the old one. Run a batched, idempotent re-index over rows where `needsReindex(row)` (decrypt, `index`, update), then drop `previous`.
- **In AWS (owner answer #94, R1-D-57).** Keep the root in a Secrets Manager secret encrypted with a customer-managed KMS key. Only the runtime role may read it (`secretsmanager:GetSecretValue` and `kms:Decrypt` on that key, nothing broader). Rotate it yearly by the steps under Rotation. A KMS-backed HMAC is revisited before the second tenant goes live.
- **Finbyx.** The label `<product>/<scope>/v<n>/<tenant>` equals the shim's `fbx/cif/v1/<tenant>`, so existing local indexes stay valid. Replace the shim with `BlindIndexer`, and lift the refusal above staging once the secret exists.

## 7j. Consent to your own purposes (PR-FBX-26)

- **Purposes and notices (R1-D-38).** Run `infrabyx-migrate` (`consent/0003`). Build `new PurposeConsents({ kernel, audit, product, outbox, purposes })` with your purposes in code (`fbx.kyc.processing`, `fbx.kyc.ckyc_download`, …). Each tenant writes its notice per purpose and language: an ORG_OWNER, ORG_ADMIN or ORG_MAKER calls `draftNotice`, and a different ORG_OWNER, ORG_ADMIN or ORG_CHECKER calls `approveNotice`. A change is a new version; `retireNotice` stops offering one.
- **Recording.** Show `currentNotice(ctx, purpose, language)`, then `grant(ctx, { subjectRef, purpose, noticeId, method })` with the id of the notice shown. `withdraw` must be as easy as giving consent. Gate every processing step on `consentState(ctx, subjectRef, purpose)?.granted`. Use your customer id as `subjectRef`, never a PAN or Aadhaar number.
- **Finbyx.** Replace `kyc.consent` and the draft notices in `kyc/notices.ts`. Existing rows can be imported with `method: "IMPORT"` once each notice text is approved in the tenant.

## 7k. Named tenant functions (PR-FBX-20)

- **Functions (R1-D-39).** Run `infrabyx-migrate` (`tenancy/0011`). Build `new TenantFunctions({ kernel, audit, approvals, functions: ["FN:PRINCIPAL_OFFICER", …] }).register()`. After verifying the token, call `ctx = await functions.withFunctions(ctx)` once per request. Assign through `requestAssign` (an ORG_OWNER or ORG_ADMIN; a different one approves in the approvals queue), list with `assignments` and end with `revoke`. Require a function on an action with `engine.register(action, { checkerFunctions: ["FN:CRO"] })`; a tenant can add `FN:` entries to `mc.checker_roles.<action>`.
- **Finbyx.** The CRO vets a product (`checkerFunctions: ["FN:CRO"]`) and the CCO approves it (`["FN:CCO"]`). This replaces the "any checker" shim of OWNER-QUESTIONS #20. The executor's three-different-people rule stays in Finbyx.
- **Officers per legal entity (PR-FBX-31, R1-D-46).** Run `infrabyx-migrate` (`tenancy/0013`, then the no-transaction `0014`). Pass `policies: { "FN:CRO": OFFICER_POLICY, "FN:CCO": OFFICER_POLICY, "FN:COMPLIANCE_OFFICER": OFFICER_POLICY }`. Then `requestAssign` needs `entityRef` (your legal entity id, which must be in the person's membership `entity_ids` when that list is set) and `registerRef` (your officer-register row). Only one person holds each function per entity. Set `ctx.entityId` before `withFunctions`, so the function counts only in its entity. Give AUTHZ `principal.attr.functions` from `authzAttributes(ctx)`. End an officer with `requestRevoke` (a second person approves); `revoke` is refused for these functions. To stop a compromised officer at once, suspend their sign-in while the request waits.
- **Finbyx.** `org.compliance_officer` (migration 0065, `modules/org/compliance.ts`) can move onto `FN:COMPLIANCE_OFFICER` with `registerRef` naming the `org.entity_officer` row. The executor's check for the write-off policy confirmation (#66 (b)) then reads `FN:COMPLIANCE_OFFICER` from the session. That closes PR-FBX-31 (P9-25).

## 7l. External grants from your own approvals (PR-FBX-22)

- **External grants from your register (R1-D-40).** Run `infrabyx-migrate` (`tenancy/0012`). In the executor of your own approved access request, call `grants.fromApproved(tx, { …grantee, kind, entityIds, branchIds, periodFrom, periodTo, days, piiLevel, exportAllowed, sourceApprovalId, makerId, checkerId })`, and `revokeFromApproved(tx, sourceApprovalId, by)` when your register revokes. Map your grantee types onto the six kinds. In restrictive policies or views, read `tenancy.external_pii_level()` to choose masked or clear columns. Gate exports on `tenancy.external_export_allowed()`. External reads still go only through `ExternalReads`.
- **Finbyx.** AU7 (P2-D9) can move from `app_ro` to `app_external`, keeping its CCO-or-nominee maker, its CISO or MD & CEO checker and its second approval for full PII or export. That closes PR-FBX-22 and Finbyx OWNER-QUESTIONS #24.

## 7m. Retention you can only extend (PR-FBX-27)

- **Writing (R1-D-42).** Write a recording or any record under a retention date with `storage.putWithRetention(key, body, retainUntil, meta)`. That is one single-part write with the COMPLIANCE lock and a SHA-256 checksum, so an encrypt-only tenant key is enough.
- **Extending.** Call `storage.extendRetention(key, laterDate)` when a hold or a longer floor applies; an earlier date is refused (`IPB-STOR-003`). Read the current date with `retentionOf(key)`.
- **Proving.** `assertImmutable(key)` checks the lock and the stored checksum without reading the body. Finbyx can replace `kyc/retention.ts`'s write path with these calls.

## 7n. Batches in one transaction (PR-FBX-30)

- **Units (R1-D-41).** Inside `kernel.mutate`, run each item as `await tx.unit!(async (u) => { …; await audit.record(u, …) })`. A failed item returns `{ ok: false, error }` and rolls back alone, with its ledger entries and outbox rows; the others stay. Do not issue `SAVEPOINT` yourself.
- **One entry per step.** After the step, call `sink.recordBatch(tx, { action, run, step, resourceType, resourceIds })` with the ids that succeeded, up to 100,000. Run `infrabyx-migrate` (`audit/0005`). `verifyBatch(tx, ledgerId)` proves the member list later.
- **Finbyx.** COB pass A can group loans into transactions of a few thousand units each, instead of one transaction per loan. Keep a per-loan entry where the loan's own history needs one; use the batch entry for the step.

## 7o. Credit bureaus and Account Aggregators (PR-FBX-28)

- **Interfaces now, adapters later (R1-D-43, ADR-0003).** The ports are IPB-01's `BUREAU` and `AA_FIU`. Build your bureau and AA flows on `CreditBureauPort` and `AccountAggregatorPort` from `@infrabyx/contracts/ports`, with `FakeCreditBureau` and `FakeAccountAggregator` from `@infrabyx/testing` below staging. Above staging, refuse with `IPB-PORT-001` until a platform adapter lands; vendor adapters wait for the owner's sandbox accounts.
- **Consent first.** Record the customer's consent with `PurposeConsents` (§7j) before every pull or AA consent request, and pass its receipt id as `consentRef`; a pull without one is refused. Choose `soft` for pre-qualification and `hard` only for an application.
- **Storage, not payloads.** Pass a `reportPrefix` or `dataPrefix` under the tenant's own prefix. Keep the returned STORAGE reference and SHA-256 with the application, and read the normalised summary (amounts in integer paise) for the BRE. Read a `pending` pull back with `status` or through its webhook.
- **Finbyx.** Replace `los/ports.ts`'s shim ports and fixture adapters with these interfaces and fakes; run `creditBureauContractCases` and `accountAggregatorContractCases` against any adapter you build meanwhile.

## 7p. An index on an existing table (PR-UDF-031)

- **No-transaction files (R1-D-44).** Put `-- infrabyx:no-transaction` on the first line, then `SET lock_timeout` and a `statement_timeout` long enough for the build, then `CREATE [UNIQUE] INDEX CONCURRENTLY IF NOT EXISTS …`. `infrabyx-migrate` sends each statement on its own. The file is not atomic: keep it to the index builds, and if a run fails, check `pg_index.indisvalid` and drop an invalid index with `DROP INDEX CONCURRENTLY IF EXISTS` before the next run.
- **Udofin.** Uniqueness can move back onto the existing table; `u03_identity.borrower_idp_link` (UDF-D-113) may stay as it is.

## 7q. CAPTCHA and device attestation (PR-UDF-029, PR-UDF-028)

- **CAPTCHA (R1-D-50, ADR-0004).** Build `new TurnstileCaptcha({ enabled, secret })` from `@infrabyx/connectors/captcha`, with the secret from SECRETS (`secrets/<env>/captcha/turnstile/secret_key`). Wrap it in `new CaptchaGate({ captcha, underAttack })`, reading `int.captcha.under_attack`. Render the widget when `gate.required()` is true, in Turnstile's managed or invisible mode (no puzzle, IPB-06-40). In the handler, call `await gate.check({ token, expectedAction, expectedHostname })`; it refuses with 429 IPB-SEC-019 while the switch is on. Send the vendor nothing but the token. Turn on `int.captcha.turnstile.enabled` once the owner's site key and secret exist; `HCaptchaCaptcha` is the alternative.
- **Device attestation.** Build your device registration on `DeviceAttestationPort` from `@infrabyx/contracts/ports`, with `FakeDeviceAttestation` from `@infrabyx/testing` below staging. Bind each check to a nonce your server issued or to the DPoP key's `jkt`. Keep the `AppAttestKeyRecord` with the device and store the returned counter. The Google and Apple adapters wait for OWNER-QUESTIONS #99; until then, keep failing closed above test fixtures.
- **The `native` adapter (#99, R1-D-59).** Build `new NativeDeviceAttestation({ replay, keys, playIntegrity, appAttest })` from `@infrabyx/connectors/device-attestation`. Its options:
  - `replay`: a shared `ReplayStore` such as `RedisReplayStore`;
  - `keys`: your device table's `has` and `add` for App Attest key ids;
  - Play Integrity: the service-account key from SECRETS (`secrets/<env>/device_attestation/play_integrity/service_account_key`, scope Play Integrity only) and your signing-certificate digests per package;
  - App Attest: nothing to configure. Apple's root is pinned.

  The app passes your nonce or DPoP `jkt` as Play Integrity's `requestHash`, and as the App Attest challenge (the client data it hashes). Turn on `int.device_attestation.play_integrity.enabled` and `int.device_attestation.app_attest.enabled` once the owner's Google Cloud project and Apple account exist. Keep the returned `AppAttestKeyRecord` and store each new counter.

- **Udofin.** Replace the product-local CAPTCHA port of UDF-D-111 and UDF-D-124 with these, and mark PR-UDF-029 met. PR-UDF-028 is met by the `native` adapter (R1-D-59): replace UDF-D-124's product-local port with it, off until the owner's accounts exist.

## 7r. Stamps, documents, payouts and mandates (PR-FBX-29)

- **Interfaces now, adapters later (R1-D-52).** Build on `EstampPort`, `PayoutsPort`, `DocgenPort`, `PdfPort` and `MandateLifecycle` from `@infrabyx/contracts/ports`. Use `FakeEstamp`, `FakePayouts`, `FakeMandates`, `FakeDocgen`, `FakePdf` and `FakeEsign` from `@infrabyx/testing` below staging. Above staging, refuse with `IPB-PORT-001` until a platform adapter lands. The payout adapter waits for the pilot lender's disbursement bank; the mandate and DDE adapters are in §7x, off (OWNER-QUESTIONS #100).
- **Money-moving calls.** Run the action through your maker-checker first. Pass its approved request as `authorisation.approvalRef`, with the person or service that executes it, an idempotency key derived from that request, and the amount in paise. Never call these from an agent. Book a disbursement only when `getStatus` (or the webhook read-back) says `settled`, and keep the UTR and value date.
- **Documents.** Every input and output is a STORAGE key with its SHA-256 under your tenant prefix. `renderHtml` replaces an HTML-to-PDF shim, and `PdfPort.toPdfA` gives archival copies. NeSL DDE runs after the stamp: `purchase`, then `ddeRegister` with the certificate, then `ddeDownloadExecuted` once every executant has signed.
- **Finbyx.** Replace `dms/ports.ts` and `dsb/ports.ts` (`EstampPort`, `DdePort`, `PayoutPort`, `MandatePort`, `DocumentRenderPort`) and the `FakeEsign` shim with these interfaces and fakes. The signing evidence of P8-D5 reads `espTransactionId` and `signerIp` from `SignatureRecord`.

## 7s. Video calls on LiveKit (M15)

- **Running it (R1-D-53).** Run LiveKit self-hosted in India with its egress worker. Keep its API key and secret (≥ 32 random bytes) in SECRETS, one per deployment. Locally, `pnpm dev:up -- --profile video` starts it on loopback. Turn on `int.video_meet.livekit.enabled` only once your server runs.
- **Rooms and joins.** Create rooms through the VIDEO_MEET port from `@infrabyx/connectors/video-meet` with a `RoomPolicy`, and provide a durable `LiveKitRoomStore`. Pass the caller's resolved origin to `join`. Tokens last at most 300 s for one room and one identity, so issue one per join.
- **Recordings.** Give REGULATED rooms a recording target in the tenant's STORAGE. Each recording is written once, locked and checksummed, and the egress disk copy is removed; keep the manifest with the case.
- **Webhooks.** Route LiveKit webhooks to `handleWebhook` with the raw body and the `Authorization` header; anything unsigned or foreign is refused.

## 7t. SMS and WhatsApp template variables (PR-UDF-025)

- **Name the order (R1-D-54).** In your notification catalogue, list each SMS template's variables in the DLT template's order: `templates.sms.vars: ["reference", "re_name", "help_link"]`; do the same for `templates.whatsapp.vars`. A notification missing one of them fails its delivery instead of sending the wrong text. Without a list, names sort naturally, so `v01`, `v02` (Udofin's UDF-D-97 shim) keep working; Udofin can return to named variables.

## 7u. Many writers per tenant: chain lanes (PR-FBX-32)

- **What changes (ADR-0005, R1-D-58).** Run `infrabyx-migrate`: `audit/0006` (briefly locks `audit.ledger` and `audit.capture`; run it in a quiet window), then the no-transaction `audit/0007`. A tenant's ledger and statutory capture become 32 lanes each. Up to 32 of a tenant's transactions now append at once, so more workers raise throughput. Each tenant's existing chains continue as lane 0 at its first write after the upgrade.
- **`seq` is no longer a count.** It is a global sequence: unique, increasing within a lane, with gaps. Count entries with `count(*)`. Page with a snapshot read (`kernel.read(ctx, fn, { snapshot: true })`), not by `afterSeq` across transactions. Order a lane by `lane_seq`.
- **Verifying.** `verify`, `verifyCapture` and the sweeps follow each lane and compare its end with the stored lane head. A break names its `lane` and `laneSeq`. Anchors are format 3: every lane head of both chains, under `head_hash` and `capture_head_hash` as roots. `verifyAgainstAnchor` and `verifyCaptureAgainstAnchor` accept formats 1 to 3.
- **Exports.** The reference map is `REF-EXPORT-1.4`: `audit_event` carries `lane` and `lane_seq`, and the archive's `verify.mjs` checks the trail lane by lane. A product map that exports `audit.ledger` adds both fields in its own minor bump.
- **Keep each transaction's writes in one order.** Write the change first, then its ledger entry. A transaction holds one ledger lane and one capture lane until it ends.
- **More lanes.** If you run more concurrent writers than lanes, raise them in your own migration: `select audit.set_chain_lanes('ledger', 64); select audit.set_chain_lanes('capture', 64);`. Lanes are never lowered.
- **Finbyx.** COB can claim partitions with several workers and batch loans per transaction with `tx.unit` and `recordBatch` (§7n). See `docs/adoption/finbyx.md`.

## 7v. Temporal 1.25.0 and two transitive fixes (R1-D-60)

- **Temporal.** `@infrabyx/connectors` now pins `@temporalio/*` 1.25.0 (core-bridge with Rust `zip` 9.0.5). Move every `@infrabyx/*` together and drop any SEC-01 override of your own that raised Temporal (Finbyx PR-FBX-14); your image scan then clears CVE-2026-115905, -115907, -115908 and -115909.
- **body-parser and multer.** express 5.2.1 still resolves body-parser 2.3.0, and `@nestjs/platform-express` 11.2.x pins multer 2.4.0. Add the same overrides as the platform's `pnpm-workspace.yaml` (`body-parser@2.3.0: 2.4.0`, `multer@2.4.0: 2.5.0`) until their parents carry the fixes, then drop the waivers for CVE-2026-111181 and CVE-2026-113872.

## 7w. The first bureau and AA adapters (owner answer #97)

- **What exists (R1-D-61).** `CibilBureau` from `@infrabyx/connectors/bureau` (TransUnion CIBIL) and `SetuAccountAggregator` from `@infrabyx/connectors/aa-fiu` (Setu FIU). Both are built against stubs, off behind `int.bureau.cibil.enabled` and `int.aa_fiu.setu.enabled`, and `unproven` until the owner's sandboxes exist. Keep using the fakes (§7o) until then.
- **Wiring.** Pass your tenant's STORAGE, the credentials from SECRETS (`secrets/<env>/bureau/cibil/member_id` and `api_key`; `secrets/<env>/aa_fiu/setu/client_id`, `client_secret` and `product_instance_id`) and a small durable store: CIBIL's `pulls` (keyed by the pull id) and Setu's `consents` (keyed by the consent id). Read the flags on every call, as the adapters do.
- **CIBIL.** A pull for another CIC is refused; route Experian, Equifax and CRIF to their adapters when they come. A `pending` pull completes through `status` or the webhook; route CIBIL's event to `handleWebhook` with the raw body, and keep the result, not the event.
- **Setu.** Show the customer the page from `approvalUrl(consentId)` after `requestConsent`. `fetch` polls the data session a few times and may answer `PENDING`; ask again later under the same consent. Revoking some FI types stops the platform fetching them; revoking all revokes at Setu.
- **Finbyx.** Swap `FakeCreditBureau` and `FakeAccountAggregator` for these only above test environments, once the owner turns the flags on after the sandbox legs pass.

## 7x. Mandates on Digio and NeSL DDE (owner answer #100)

- **Off until the accounts exist (R1-D-62).** `DigioMandates` (`@infrabyx/connectors/payments`) and `NeslDde` (`@infrabyx/connectors/estamp`) are built against stubs and `unproven`. Keep `int.payments.digio_mandate.enabled` and `int.estamp.nesl_dde.enabled` off until the owner's Digio mandate account (with the sponsor bank's configuration) and NeSL account exist and their sandbox legs pass.
- **Mandates.** Wire `DigioMandates` as PAYMENTS' `MandateLifecycle` beside your payment aggregator. Give it a durable `MandateKeyStore` (one row per idempotency key: request digest, mandate id, claim time) and a `debtor` resolver that turns your `customerRef` and verified `debtorAccountRef` into the name, e-mail or mobile, account number, IFSC and account type. Nothing it resolves is returned or stored. Route Digio's callback, with `ipb_token` on its URL, to `handleWebhook`; it returns the mandate read back from Digio. eNACH (net banking, debit card, Aadhaar) and UPI AutoPay only.
- **Money calls (R1-D-52).** As in §7r: your maker-checker first, then `registerMandate` or `cancelMandate` with the approved reference, the initiator and an idempotency key derived from that request; amounts in paise. An `in_flight` answer means the first call's outcome is still unknown: ask again later with the same key, never a new one.
- **The approval the adapter consumes (R1-D-66; `contracts`, `tenancy`, `connectors` minors).** Raise each mandate's maker-checker request on `MANDATE_APPROVAL_ACTION` (`payments.mandate.change`, from `@infrabyx/contracts/ports`) at R3 or above, with exactly a `MandateApprovalSubject` as its payload: `{ operation: "register", mandate: <the registration's idempotency key>, maxAmountMinor }`, or `{ operation: "cancel", mandate: <the mandate id>, maxAmountMinor: <its current ceiling> }`. The engine registers the action itself and never executes it on approval; you may narrow its checkers with `register(MANDATE_APPROVAL_ACTION, { checkerRoles })`. Pass `DigioMandates` `approvals: engine.mandateVerifier((tenantId) => <your service principal's context in that tenant>)` and `tenantId: () => <the call's tenant>` (both required). The adapter has the engine consume the approval before Digio is called; any refusal (`IPB-UX-004` with `meta.reason`: `not_found`, `consumed`, `not_approved`, `other_mandate`, `other_amount`, `other_operation`, `risk_class`, `expired`) sends nothing. A retry that reads the first mandate back consumes nothing; a call that must be made again after an unknown outcome or a vendor failure needs a fresh approval. In tests use `MemoryMandateApprovals` from `@infrabyx/testing` (`acceptAny` only for the shared contract cases).
- **DDE.** Register the stamped PDF with its certificate (`ddeRegister`), follow `ddeStatus` or the callback (`handleDdeWebhook`), then `ddeDownloadExecuted` once every executant has signed. Give it a durable `DdeRecordStore`. Stamp duty is not bought through this adapter.

## 7y. Creating a tenant for a provisional id (PR-LDC-12; R1-D-67)

- **`TenantBootstrap` (`@infrabyx/tenancy`; `tenancy` and `config` minors).** Construct it with your kernel, audit sink, `APP_ENV` and your `SettingsService` (for initial settings). `bootstrap(platformCtx, { tenantId, product, name, residency?, orgId?, planRef?, brandId?, settings?, onCreated? })` creates the `tenancy.tenant` row, writes each initial tenant-tier setting through `SettingsService.setInitial` (validated, tighten-checked and ledgered as `set` is; a setting under maker-checker is refused, so set it once the tenant exists), runs `onCreated(tx)` for your own first rows, and writes the tenant's first ledger entry (`tenancy.tenant.bootstrap`), all in one transaction with RLS on. Settings you do not pass resolve to their registry defaults.
- **Idempotent per provisional id.** The same request again returns `{ created: false }` and writes nothing but a `tenancy.tenant.bootstrap.replay` entry; another request under the id is refused.
- **Where it runs.** `platformCtx` is a platform context with a PLT_* role (the kernel checks it). `bootstrap` is refused in `prod`, `dr` and `pre-prod` (`IPB-SEED-001`, the seed rule PL1-D-06): use it for local, test and trial environments and replace your tests' direct tenant inserts with it. In every environment the Operations Hub provisioning adapter (§7z) calls `provision`, the same path, after verifying the signed `TenantProvisioned`; its ledger entry names the provisioning request.

## 7z. Tenants from the Operations Hub (PR-LDC-11; R1-D-68)

- **`OperationsHubProvisioning` (`@infrabyx/connectors/provisioning`; `connectors`, `contracts` minors).** It consumes the signed `TenantProvisioned` (Ecosystem Spec §6.29) and creates the tenant through `TenantBootstrap.provision` (§7y), once per `provisioning_request_id`. Give it your module's Ecosystem inbox (a migration with `select tenancy.create_ecosystem_inbox('<schema>')`), a `TenantBootstrap`, a platform context with a PLT_* service principal, your product code, this deployment's environment (`SANDBOX`, `UAT` or `PRODUCTION`), the Hub's pinned signing keys (`RegulatedKeyRing`) and a durable `ReplayStore`, a `proofs.save(eventId, jws)` that keeps the JWS beside the event, and `onProvisioned(tx, tenant)` for your own first rows (it runs in the tenant's creation transaction, so it commits or rolls back with the tenant).
- **A second administrator (minor of `contracts` and `connectors`; R1-D-737).** `TenantProvisioned` may carry `second_admin_email`, checked as `first_admin_email`: an address, and only with `legalbasis = CONTRACT_PERFORMANCE_VENDOR`. Send an invitation to each in `onProvisioned`. The platform does not compare the two, so check that they are two people if your product needs two for PRODUCTION. The Hub need not send it.
- **Receiving.** Call `receive(event, jws)` from your webhook route and answer 2xx only when it returns. It refuses (`IPB-API-005` with `meta.reason`, or `IPB-API-018` for the JWS) an event not from the Hub, of another type, product or environment, with a JWS that does not verify or was replayed, a PRODUCTION request without the MSA, DPA and OUT clause-matrix refs (`regulatory-guard`), and a first-admin email without `legalbasis = CONTRACT_PERFORMANCE_VENDOR`. A second event for the same request is acknowledged as `business_duplicate` and never processed.
- **Processing.** Run `drain()` from your worker (as for any inbox). The tenant id is the request's `provisional_tenant_id` when the Hub sends it (PR-040, v1.3), else one derived from the request id, the same on every retry. A failing `onProvisioned` rolls the tenant back and the inbox retries it. Report `READY` to the Hub by `PUT /v1/provisioning-requests/{id}` yourself. LawDocsComply replaces its inbox `TenantProvisioned` consumer and `TrialService.provisionIn` with this.

- **Asking the Hub for a tenant (Spec v1.3; R1-D-70).** Give the adapter `outbox: { writer: new PgOutbox(), schema: "<your schema>" }` (a module outbox registered for the relay), `signer: { kid, sign }` (your ecosystem signing key in KMS) and `onFailed`. In your sign-up's own ledgered transaction in the provisional tenant (`tnt_` + ULID), call `request(tx, { provisionalTenantId, planId, modules, homeCell, orgName, orgRef?, consentRef, firstAdminEmail? })`: it writes `ProvisioningRequested` to your outbox and returns the request id (a UUIDv7; pass `provisioningRequestId` to resend the same request, which is then a no-op; the same id with another payload is refused with `IPB-PORT-004`). In the relay's `deliver`, call `signForDelivery(event)` and send the JWS with the event (the JWS lives 5 minutes, so it is made at delivery). Hold at most one live provisional id per org reference or work-email domain, product and environment (Spec v1.3).
- **When the Hub refuses (Spec v1.3).** `receive` also takes `ProvisioningFailed` (the same checks as `TenantProvisioned`; personal data in `detail` and a `retryable` that contradicts the reason are refused), and `drain` calls `onFailed(tx, failure)` once per request with `reasonCode`, `retryable`, `failedAt` and `purgeBy` (`failedAt` + 30 days). One request has one outcome: whichever of `TenantProvisioned` and `ProvisioningFailed` is stored first wins, and the other is acknowledged as `business_duplicate` (log it as a conflict). By `purgeBy`, purge the provisional tenant's rows and its first-admin contact data, ledgered, unless a retry under a new request id is open (Spec v1.3 retention rule; DPDP Act 2023 s.8(7)). LawDocsComply then retires its own outbox `ProvisioningRequested`.

## 7aa. Per-tenant templates and delivery reports by vendor reference (PR-FBX-33, PR-LDC-15; R1-D-69)

- **Per-tenant templates (`notify`, `contracts` minors).** Pass `templates: (ctx, cls, channel, locale) => …` to `NotifyService`. NOTIFY calls it at every delivery, `dispatchDue` included, in the delivering tenant's context. Return `{ channel: "sms", dltTemplateId, senderId, dltEntityId, vars? }`, `{ channel: "whatsapp", name, lang, vars? }` or `{ channel: "email", key }` to use the tenant's own template; `undefined` to use the catalogue's; `null` to fail that delivery closed (nothing is sent, the delivery is `failed` with `IPB-PORT-001`, reason `template_missing`; IPB-04-28). `vars` is the template's positional order, as in the catalogue (PR-UDF-025). Finbyx removes its AsyncLocalStorage `TenantSms` and `TenantEmail` wrappers and can turn WhatsApp on.
- **Delivery reports by vendor reference.** A vendor webhook carries no tenant. Call `routeEmailEvents(adapter, events)`, `routeSmsReports(adapter, reports)` or `routeWhatsappEvents(adapter, events)` after verifying the webhook. The dispatcher's service reader finds each reference's tenant (ledgered in every tenant it read) and the reports are applied there, bounces and complaints still suppressed platform-wide. They return `{ routed, unknown, ambiguous }`: a reference no delivery of that channel and adapter carries is dropped and counted, and so is one found in two tenants. Run `infrabyx-migrate` for `notify/0003` (a column grant and a concurrently built index). LawDocsComply's deliveries then move past `sent`.

## 7ab. CEL string functions (PR-LDC-13; R1-D-71)

- **String functions in rule rows (`connectors` minor).** A row's `when` can use `s.startsWith(x)`, `s.endsWith(x)`, `s.contains(x)` and `s.matches("re")` on every engine (`zen`, `json-rules`, `memory`). The receiver is a declared `string` input; the argument of the first three is a string literal or another `string` input. A `date` input, a literal receiver or a non-literal pattern is refused (`cel_unsupported`); a non-string receiver or argument is a type error (`cel_type`). Matching is case-sensitive, and an empty argument always matches.
- **`matches` patterns.** A pattern is a string literal (a CEL raw string, e.g. `code.matches(r"^L\d{5}[A-Z]{2}\d{4}(PLC|PTC)\d{6}$")`) and an unanchored search, as in CEL: anchor it with `^` and `$`. It is checked when the draft is saved, so before it can be submitted for publication; one outside the subset is `IPB-RULE-001`, reason `cel_pattern`. Allowed: at most 256 characters; literals in the Basic Multilingual Plane; `\d`, `\w`, `\b`, `\t`, `\n`, `\r`; escaped punctuation; `^`, `$`; positive classes with ranges (escape a literal `-` as `\-`); `|`, `(...)`, `(?:...)`; `*`, `+`, `?`, `{n}`, `{n,}`, `{n,m}` up to 1000, lazy or not. Refused: back-references, look-around, atomic, named and flag groups, possessive or stacked quantifiers, a quantified group holding a quantifier or an alternation (`(a+)+`, `(a|aa)+`), `.`, negated classes, `\D`, `\W`, `\s`, `\S`, `\B`, `\x`, `\u` and `\p`. Use a positive class instead of `.` or `[^…]`.
- **Inputs.** A string input over 4096 characters, or one that is not well-formed UTF-16 (a lone surrogate), is `UNDETERMINED` with `input_invalid` on every engine (a small tightening). `evaluateCel` (Vidhi's event conditions) returns `limit` for a `matches` outside the subset and `eval` when an input string is over 4096 characters.
- **LawDocsComply** moves its `classificationInput` booleans and the `classification.ts` rows into a `@infrabyx/rules` rule set (versioned, published through maker-checker, with an explain trace).

## 7ac. Platform purpose notices and the consent purge sweep (PR-LDC-14, #95; R1-D-72)

- **Platform purpose notices (`consent`, `contracts` minors).** Register a purpose with `tier: "platform"` in `PurposeConsents` (e.g. `{ code: "ldc.account.terms", description, tier: "platform" }`). Its notices belong to the platform: a PLT_DPO drafts them (`draftNotice`) and a different PLT_LEGAL_REVIEWER approves and retires them (`approveNotice`, `retireNotice`), in the platform context (`scope: "platform"`, `tnt_platform`). In every tenant, `currentNotice(ctx, purpose, language)` returns the approved platform version, and `grant(ctx, { subjectRef, purpose, noticeId, method })` records consent against it as against a tenant notice (notice id, version, language and SHA-256 kept). No tenant can draft, approve, change or retire a platform notice; PostgreSQL refuses any tenant-scope write to one (`consent/0004`). A platform purpose never cites a tenant notice, nor the reverse (`IPB-WEB-002`). Tenant-tier purposes are unchanged.
- **`latestByPrincipal`.** `ConsentPort.latestByPrincipal(principalRef, { tenantId })` returns one entry per purpose for that principal in that tenant only (`purpose`, `granted`, `receiptId`, `recordedAt`, `shown`, `noticeSha256`, `platformNotice`), over both the Ecosystem purposes of ledger records and the product purposes of purpose-consent records. `pg_local` and `@infrabyx/testing`'s fake provide it; `oh_ledger` answers `IPB-PORT-001` (`unsupported`). The member is optional, so your own fake still compiles.
- **The #95 purge.** Run `new ConsentPurge({ kernel, audit }).sweepPurposes()` daily from one worker, beside `sweep()`. Deletion is on the locked list, so the later of #95's two clocks applies (OWNER-QUESTIONS #108): a purpose-consent record and its notice version go only once the relationship has ended, reported with `ConsentSubjects.endRelationship(ctx, subjectRef, endedAt)` when a loan or account closes, and 8 years have passed since the later of that end, the record and any withdrawal of that purpose at or after it. A withdrawn consent is kept while the relationship continues; until you report an end, none of the person's purpose-consent records is purged; `setRelationship(ctx, ref, true)` clears a reported end. Nothing is deleted under a legal hold (`ConsentSubjects.legalHold`, PLT_LEGAL_REVIEWER). Each tenant batch writes one `consent.purpose.purge` ledger entry with counts only; a retired notice version goes once no record in any tenant cites it. The 8 years are fixed in PostgreSQL; no setting changes them.
- **Run** `infrabyx-migrate` for `consent/0004` (policies, triggers, one nullable column and column grants; no data change). No new settings or environment variables.

## 7ad. Field encryption over the KMS port (PR-LDC-16; R1-D-73)

- **`fieldCryptoForTenant` (`@infrabyx/tenancy`; `tenancy` minor).** Build one per tenant: `fieldCryptoForTenant(kms, tenantId)`, with the configured KMS adapter and the caller's verified tenant (`tnt_` + ULID). It returns a `TenantFieldCrypto`, the existing `FieldCrypto` bound to that tenant, so it fits wherever a `FieldCrypto` is taken (`encryptField`, `decryptField`, `decryptFieldText`, `rewrapField`). A call naming another tenant is refused before the KMS is called; a malformed tenant id is refused (`RangeError`), and so is an adapter without a key-id convention (`IPB-PORT-001`). You never pass a key id.
- **The key-id convention.** `tenantFieldKeyId(kms, tenantId)` names the key exactly as the adapter's `createTenantKey(tenantId)` creates it (C-15): `local:tenant:<tenant id>` on `LocalKms`, `alias/ipb/tenant/<tenant id>` on `aws-kms`, `tenant-<tenant id>` on `vault-transit`. Each data key is wrapped under the C-14 context `{ tenant_id, purpose: "field" }`, and the ciphertext is bound to tenant ‖ table ‖ column ‖ row. Store `<col>_enc`, `<col>_key_id` and `<col>_alg` as for any field (PL1-C-04).
- **Development and tests.** `new LocalKms()` from `@infrabyx/crypto` or `fakeKms()` from `@infrabyx/testing`; `@infrabyx/config` refuses the `local` adapter in staging, demo, pre-prod, prod and dr (IPB-11-17).
- **In AWS (key policy as §7i).** Create each tenant's key once, when the tenant is created: `kms.createTenantKey(tenantId)` from `onCreated` (§7y) or `onProvisioned` (§7z); it is idempotent through its alias, rotates yearly and is tagged `ipb:tenant_id`. A seal for a tenant without a key fails closed. The key policy lets only the runtime role (`arn:aws:iam::<account-id>:role/<runtime-role>`) call `kms:GenerateDataKey` and `kms:Decrypt`, and only with `kms:EncryptionContext:tenant_id` = the tenant id and `kms:EncryptionContext:purpose` = `field`; key administration (`kms:CreateAlias`, `kms:UpdateAlias`, `kms:ScheduleKeyDeletion`) belongs to the deployment role, never the runtime role. Deletion is scheduled only, 30 days ahead, after the R5 approval (C-15). Each tenant key is a recurring AWS cost; whether CONFIDENTIAL-only tenants may use the platform key instead is OWNER-QUESTIONS #107 (default: the tenant's own key).
- **Rotation.** Key material rotates yearly under the same key id, so stored fields stay readable; data keys rotate inside the envelope (at most 5 minutes or 2^20 uses); format-1 fields are upgraded with `rewrapField`.
- **LawDocsComply** seals each mobile number with `encryptField(tenantId, "CONFIDENTIAL", mobile, { table, column, rowId })`, keeps the blind index (§7i) beside it for search and the masked form for display.

## 7ae. Reacting once to an approved setting change (PR-LDC-18; R1-D-74)

- **No new API.** Give `SettingsService` its `outbox` option (`config.outbox`, registered for the relay). Every committed change of a TENANT, ENTITY or PLATFORM key then writes `in.<product>.settings.SettingChanged.v1` (`key`, `tier`, `scope_id`, `old`, `new`, `actor`, `mc_request_id`) in the change's own transaction, so a rejected or expired approval writes nothing, and an approved one writes exactly one event, carrying its approval request id. USER changes write `UserPreferenceChanged` instead.
- **Consuming it.** The outbox relay delivers each event at least once to your queue; consume it with `PgInbox.firstSeen(tx, schema, consumer, eventId)` in your handler's transaction, so each change is acted on once. LawDocsComply then stops polling its own change history.

## 7af. More external grantee kinds and a scoped break-glass (PR-LDC-07, PR-LDC-08 (c); R1-D-75)

- **Grantee kinds (`@infrabyx/tenancy`; `tenancy` minor; `tenancy/0016`).** `EXTERNAL_GRANTEE_KINDS` adds `nhb`, `nabard`, `ifsca`, `roc_inspector`, `rcs_inspector`, `crcs_inspector`, `secretarial_auditor`, `tax_auditor`, `concurrent_auditor` and `cooperative_auditor`; `ExternalGrants.request` and `fromApproved` accept them. The database check is widened, so existing rows still pass; the rest is unchanged (at most 90 days, a second ORG_OWNER or ORG_ADMIN approves, read-only through `ExternalReads`).
- **A scoped break-glass.** `BreakGlass.request(ctx, reason, minutes, { tenantId, modules?, access? })` narrows a grant to one tenant, optionally its modules (PostgreSQL schemas, 1 to 50), and `read` (the default) or `read_write`. Before each transaction the kernel reads the active grant's scope and refuses (`IPB-SEC-005`) another tenant, a platform context, a `mutate` under `read`, and any statement naming a schema outside the list; under a module list it also refuses statements that could reach another module without naming it (`SET`/`RESET`, `set_config`, `search_path`, `DO`, `PREPARE`/`EXECUTE`, `COPY`, `CALL`, the `*_to_xml` functions). The ledger append and `pg_catalog` are always allowed. Each refusal is ledgered in the tenant touched (`security.breakglass.scope_refused`), even when your code catches it. A grant without a scope behaves exactly as IPB-02-06 does today.
- **Give the kernel its audit sink:** `new PgKernel({ pool, audit })`; without it a scoped grant's context is refused. `BreakGlassTenantNotices.list` shows each grant's scope to the tenant.
- **Migrate:** `infrabyx-migrate --require-all` (`tenancy/0016`), then `infrabyx-rls-lint` (`tenancy.breakglass_scope` is on its default allow-list).

## 7ag. Tenant-consented support access (PR-LDC-08 (a), (b), PR-LDC-20; owner answer #104; R1-D-76)

- **A separate grant, not break-glass** (IPB-02-06 is unchanged). `PLT_SUPPORT` is a new platform role in `@infrabyx/contracts` (`SUPPORT_ROLE`; MFA required, as for every `PLT_*` role). Map your own support role onto it with `supportContext(tenantId, principalId)`: the context holds `PLT_SUPPORT` and nothing else, and is refused in the platform tenant, in a platform context, and with impersonation, break-glass or an external grant. The kernel accepts no product-defined platform role.
- **The flow (`SupportAccess`; `tenancy/0017`).** (1) `request(supportCtx, { reason, modules, access?, hours?, ticketRef? })`: read-only by default, at most 24 hours from activation (default 4); a read-write grant may not list `tenancy` or `audit`; one open request per principal and tenant. (2) `consent(adminCtx, id)` by the tenant's ORG_OWNER or ORG_ADMIN, never an agent: a `read` grant is then active. (3) A `read_write` grant also needs `approve(otherAdminCtx, id)` from a second, different ORG_OWNER or ORG_ADMIN (the database enforces it). (4) `refuse` and `revoke` (at once) belong to the tenant. `SupportAccessRequested`, `SupportAccessGranted` and `SupportAccessRevoked` go to the tenant's outbox, so you can notify its admins.
- **Using it.** Without a live grant in the tenant a support principal sees nothing (`IPB-TRUST-003`). It reads only through `SupportReads.read(ctx, "<schema>.<table>", sql, params)`, each read ledgered (`platform.support_read`) and recorded for the tenant; it writes only under a read-write grant with ordinary `kernel.mutate`. Every statement names only the grant's modules (§7af's guard; refusals ledgered as `security.support_access.scope_refused`).
- **The tenant's view.** `SupportAccess.list(adminCtx)` and `SupportAccess.reads(adminCtx, { grantId? })` (who, which table, how many rows, when): show both on the tenant admin's security page. **Migrate:** `tenancy/0017`, then `infrabyx-rls-lint`; the kernel needs its `audit` option.

## 7ah. Refresh-token grant with reuse detection (PR-LDC-03; R1-D-77)

- **`refreshSession` (`@infrabyx/contracts`, `@infrabyx/connectors`; minors).** Call `identity.refreshSession({ refreshToken })` on the workforce IDENTITY adapter instead of the IdP's token endpoint. It returns `{ accessToken, idToken?, refreshToken, expiresIn }` with a new refresh token every time: store it and drop the old one.
- **Refusals.** `IPB-IDN-001` with `meta.reason: "refresh_reused"`: a spent token was presented again; the session is revoked first (its access tokens are refused within 60 s, IPB-02-05, and its current refresh token is dead), so sign the user out. `"refresh_invalid"`: expired, revoked, unknown or another client's token; send the user to login. `IPB-IDN-002`: the IdP is unreachable; retry later. Two parallel refreshes with one token look like a reuse, so serialise refreshes per session in the client.
- **Keycloak.** `ipbRealm` already sets `revokeRefreshToken: true` and `refreshTokenMaxReuse: 0` (re-apply the realm if it was configured by hand). On a reuse the adapter records the session's `sid` in the revocation store, then ends the session through the Admin API.
- **Zitadel.** It rotates but reports a spent token only as invalid, so the adapter keeps a `RefreshTokenLedger` of SHA-256 hashes (`MemoryRefreshTokenLedger` by default). With several API replicas pass one shared `refreshLedger`; without it a reuse on another replica is still refused (`refresh_invalid`) but does not revoke the session.
- Never log, store in clear or put in an error a refresh token. Tests: `FakeIdentitySessions` and `identityRefreshContractCases` from `@infrabyx/testing`.

## 7ai. Tenant SSO: identity-provider brokers and domain discovery (PR-LDC-09; R1-D-78)

- **API (`IdentityBrokerAdmin` on the IDENTITY port; `contracts`, `connectors`, `testing` minors).** `upsertIdentityProvider(spec)`, `removeIdentityProvider(tenantId, alias)`, `listIdentityProviders(tenantId)` and `discoverIdentityProvider(email)`. `IdentityProviderSpec` is strict: `tenantId`, `alias`, `displayName`, `enabled`, `domains: [{ domain, verifiedAt }]`; OIDC adds `discoveryUrl` (`…/.well-known/openid-configuration`), `clientId`, `clientSecretRef` (`secret://<adapter>/<path>#<key>`; a literal secret fails the schema) and `scopes`; SAML adds `metadataUrl`. URLs must be https. Pass the adapter `resolveSecret` (e.g. `secretsResolver` from `@infrabyx/config`); without it OIDC brokers are refused (`IPB-PORT-001`).
- **Maker-checker.** Every upsert or remove is an R3 maker-checker request in your product; call the adapter only after approval, with the approved spec.
- **Domains and aliases.** Verify the tenant controls each domain (e.g. a DNS TXT record) before you list it; only listed domains route, one domain to one broker (`IPB-PORT-004` `domain_taken`). An alias belongs to one tenant (`alias_taken`, also for a hand-configured IdP). `discoverIdentityProvider(email)` returns `{ tenantId, alias }` or `null` from a 30-second cache; rate-limit it on public login pages; start the login with `kc_idp_hint=<alias>` (Keycloak) or the IdP id (Zitadel).
- **Linking only, on both IdPs.** A brokered login reaches only an account you have already provisioned (`provisionUser` or SCIM) in the broker's tenant, after its user has signed in to that account; no account is ever created through a broker (that would need the owner's word). Keycloak: set `identityBrokers: true` in the realm spec and re-apply it; `applyRealm` creates (and restores if edited) the first-login flow `ipb-broker-link-only` (find the existing account, refuse an unknown one, re-authenticate before linking), adds an `idp` access-token claim and grants the admin account `manage-identity-providers` and `view-identity-providers` only; `trustEmail` stays off. Zitadel brokers allow linking only.
- **Tenant guard.** A session from a broker of another tenant than its account is refused (`IPB-IDN-001` `idp_tenant`): Keycloak by the `idp` claim, Zitadel while the account is linked to another tenant's broker. Sign such a user out and remove the stray link.
- **Tests.** `FakeIdentityBrokers` with `FAKE_BROKER_SIGN_IN`, and `identityBrokerContractCases` (your legs provide `brokerSignIn`, and `brokeredSession` where they can).

## 7aj. Company data by CIN or LLPIN (PR-LDC-02; R1-D-79)

- **`CompanyDataPort` (`@infrabyx/contracts/ports`; `contracts` minor).** `lookupCin(cin)` and `lookupLlpin(llpin)` return a `CompanyRecord` (kind `company` or `llp`, name, normalised `status` and the register's `statusText`, `listed`, class, incorporation date, RoC, registered office, authorised and paid-up capital or an LLP's contribution in integer paise, last AGM and balance-sheet dates) or `null` when the register does not know it. `getDirectors(companyId)` lists directors or designated partners (DIN, name, normalised `designation` and `designationText`, `appointedOn`, `ceasedOn`); `getCharges(companyId)` lists charges (id, holder, amount in integer paise, `open` or `satisfied`, created, modified and satisfied dates). A malformed CIN or LLPIN is refused before any source is called; an unknown company makes `getDirectors` and `getCharges` throw `IPB-PORT-001` (`not_found`).
- **Freshness.** Every result carries `asOf` (the register date it reflects) and `stale` (a cache served after the source failed). Show `asOf` beside the data and treat `stale: true` as needing a re-check.
- **No adapter yet.** None is built until the owner chooses a data source (OWNER-QUESTIONS #102); direct MCA21 scraping is forbidden (IPB-01). Keep the public-list snapshot and manual CIN entry with document evidence meanwhile, and keep the port refused above staging.
- **Development and tests.** `FakeCompanyData` from `@infrabyx/testing` (a fictional register: a private company, a listed company and an LLP; `COMPANY_DATA_FAKE_FIXTURES`), and `companyDataContractCases(fixtures)` for your own wrapper. Director names and DINs identify people: never log results in full.

## 7ak. Collections through the sponsor bank and settlement lines (PR-FBX-34 (1), (2); R1-D-80)

- **`DisbursementRailPort` (`@infrabyx/contracts/ports`; `contracts` minor; ADR-0006).** The collection half of IPB-01's `DISBURSEMENT_RAIL` (§01.4.4.3), now a registered port (tier 1, `int.disbursement_rail.`).
- **`presentDebitBatch(batch)`.** A batch has `batchRef`, `channel` (`NACH` or `UPI_AUTOPAY`), `debitDate` and up to 10,000 `items`; each item `itemRef`, `mandateRef` (UMRN or UMN), `amountMinor` in integer paise, `attempt`, `purposeRef`, `idempotencyKey` and `authorisation` (approval reference and a user or service initiator). `assertDebitBatch` runs first: `assertMoneyCall` on every item (an agent is `IPB-SEC-004`; a missing approval or key is `IPB-UX-004`), the schema, and a key or item reference repeated in the batch (`IPB-PORT-004`); any failure refuses the whole batch. A key is presented at most once: the same item again is `replayed` with its first `presentationId`; another item under the key is `IPB-PORT-004`. `submitted` is never final; after an unknown outcome use `lookup("presentDebit", key)`.
- **`readPresentationResponse(file)`.** Each result is `paid` (settlement reference and date) or `returned` (`returnCode`, `returnReason`, `returnClass` `re_presentable` or `final`, `codeKnown`). Codes are classed by `classifyReturnCode` over `NPCI_RETURN_CODES`, a small `[VERIFY]` table; an unknown code is `final` with `codeKnown: false`. A re-presentation is a new item: a fresh key, `attempt + 1` and a fresh approval. A file naming an unpresented item, another amount or a result contradicting one already read is refused (`IPB-PORT-001`); reading the same file twice is harmless.
- **`statementLines({ from, to })`.** The collection account's lines with `valueDate` in the inclusive range (`lineId`, `amountMinor`, `direction`, `reference`, `narration`).
- **PAYMENTS.** `reconcile(range)` may return `settlementLines` (`SettlementLine`: `settlementId`, `source` `gateway` or `npci`, `utr`, `grossMinor`, `feesMinor`, `taxMinor`, optional signed `adjustmentsMinor`, `netMinor` = gross − fees − tax + adjustments exactly, `settledOn`). Optional: existing adapters are unchanged and do not fill it yet. Three-way reconciliation matches settlement lines to statement lines by UTR and amount, and both to your ledger.
- **No adapter.** None until a tenant names its sponsor bank and the owner gives the word (money movement, as #100); your maker-checker approves each debit before the call (the approvals engine does not consume debit approvals). **Fakes:** `FakeDisbursementRail` (its `respond(batchId, outcomes)` plays the bank's file; paid items credit its statement), `FakeSettlements`; contract cases `disbursementRailContractCases`, `settlementLineContractCases`.

## 7al. Daily external-read summary (PR-LDC-10; R1-D-81)

- **`AuditService.externalReadSummary(ctx, day)` (`@infrabyx/audit`; `audit` minor).** A tenant context and a UTC day (`YYYY-MM-DD`). India's day: `{ timeZone: "Asia/Kolkata" }` (§7nm). Read from the `platform.external_read` entries `ExternalReads` writes, in the tenant's context under the ledger's RLS. Returns `reads`, `firstReadAt` and `lastReadAt` for the day; `byGrantTable` (grant, grantee principal id, `schema.table`, reads, first and last read); `byGrantee`; `byTable`.
- **No personal data.** Ids, counts and times only: never the grantee's name, IP or user-agent hashes, trace ids or digests; join `ExternalGrants.list` in your own report for names. Each entry holds its row count only inside a digest, so the summary counts reads, not rows.
- **Refusals.** An external principal is refused (`IPB-SEC-005`); a day that is not a calendar date is a `RangeError`. LawDocsComply builds its daily report from this and drops its own ledger scan.

## 7am. Setting change history (PR-LDC-17 in part; R1-D-82)

- **`SettingsService.history(ctx, key, scope, { limit?, cursor? })` (`@infrabyx/config`; `config` minor).** Each change of one key at one scope, newest first, 1 to 100 per page (default 50; pass `nextCursor` on). Each change: `actorId`, `at`, `old`, `new`, `version`, `approvalRequestId` (null for a direct change) and `ledgerId`, the `settings.setting.change` entry whose before and after digests match `{ value: old }` and `{ value: new }`.
- **Migration.** Apply `config/0003_setting_change.sql`: the insert-only `config.setting_change` table under forced RLS, written in the same transaction as each change. History starts at that migration; earlier changes are in the ledger as digests only.
- **Who may read.** USER scope: its owner only. TENANT and ENTITY: a role that may change the key, or ORG_OWNER, ORG_ADMIN or ORG_AUDITOR_RO. PLATFORM, PLAN and BRAND: a platform role in a platform context. Agents and external principals are refused (`IPB-UX-011`). Values come back as `get` returns them (secret-bearing keys hold `secret://` references only). Retention of the history is OWNER-QUESTIONS #110 (default: kept, as the current values are).
- **Scopes below ENTITY** wait for PR-042. LawDocsComply reads change history here instead of its `cfg` module; its migration 0010 stays for the lower scopes.

## 7an. Breached-password list on Keycloak (PR-LDC-04; R1-D-83)

- **Per realm, opt-in.** Apply the realm with `passwordBlacklist: KEYCLOAK_PASSWORD_BLACKLIST` in `KeycloakRealmSpec` (`@infrabyx/connectors/identity`; `connectors` minor); the policy becomes `length(12) and notUsername and notEmail and passwordHistory(5) and passwordBlacklist(ipb-common-passwords.txt)`. Setting a listed password answers `IPB-PORT-002` (400).
- **The list.** The customer Keycloak image (`infra/keycloak/customer-otp`) carries it read-only at `/opt/keycloak/data/password-blacklists/`: the first 10,000 distinct lower-cased passwords of 12 or more characters from SecLists (MIT, notice vendored; source, derivation and SHA-256 in its README). Nothing is called at runtime or build time (owner approval for LDC-04, R1-D-65).
- **Use the customer image.** Keycloak refuses a realm whose list it does not hold, so set the option only on realms served by the customer image (or a Keycloak with the file mounted at that path); without it the policy is unchanged. LawDocsComply sets it and drops its length-and-history-only fallback.

## 7ao. Bureau EMI, the DDE signer trail and not-stampable DDE (PR-FBX-35; R1-D-84)

- **EMI on each tradeline (BUREAU; `contracts`, `connectors`, `testing` minors).** `Tradeline.emiPaise` is the instalment the bureau reports for the account, in integer paise, or `null` when it reports none (a card, an overdraft, an empty field). The `cibil` adapter maps CIBIL's `emiAmount` (whole rupees; stub-shaped, `[VERIFY]`); a missing, empty, zero, negative or malformed value becomes `null`, never `0`. In FOIR treat `null` as unknown: impute the obligation under your credit policy or refer the case; never count it as zero.
- **The DDE signer trail (`DdeRecord.signers`).** One `DdeSignerEvidence` per signed executant, in the order of `executed`: `signerRef` (your party reference, never a name), `signedAt` (UTC), `method` (ESIGN's `SigningMethod`: `AADHAAR_OTP_ESIGN`, `AADHAAR_BIO_ESIGN` or `DSC`), and `espTransactionId` and/or `signerIp` (at least one). The type is ESIGN's `SignatureRecord` fields, so one evidence table holds both; keep `signerIp` CONFIDENTIAL. `nesl-dde` fails closed: a signed executant without a time, with an unknown method, or with neither an ESP id nor an IP makes the record a vendor error (`IPB-PORT-002`), never a partial trail.
- **Not-stampable registration (`DdeRegistration.notStampable`).** `ddeRegister({ document, notStampable: { reason, note? }, executants, outputPrefix }, idempotencyKey)` with `reason` `NOT_AN_INSTRUMENT` (e.g. a sanction letter), `ACKNOWLEDGEMENT` (e.g. a KFS acknowledgement) or `OTHER` (a `note` of 3 to 500 characters, no personal data). No `certificateId`, no duty quote, no e-stamp: a registration with `notStampable` and a certificate or duty, or with neither path, is refused before anything leaves; a key replayed with another stamping is `IPB-PORT-004`. The record carries `notStampableReason` (`null` for a stamped document). Whether a document bears duty is your decision (your RULES, by instrument and state); the platform records the code. The stamped path and its money-call rules are unchanged.
- **Still off.** `cibil` and `nesl-dde` stay behind `int.bureau.cibil.enabled` and `int.estamp.nesl_dde.enabled`, `unproven`, until the owner's sandboxes confirm the field names.

## 7ap. Rule parameters, publish checkers, as-of evaluation and compiling ahead (PR-LDC-21, 22, 25; R1-D-86, R1-D-88)

- **Parameters (`rules`, `contracts`, `connectors` minors).** Declare tenant parameters in the rule set: `parameters: [{ name, type, setting, default, min?, max?, values? }]` (types `integer`, `number`, `string`, `boolean`, `date`). A row compares an input with a parameter as with a literal (`score >= minScore`, `segment.startsWith(prefix)`, `filedOn < cutOff`, a boolean parameter alone); two parameters cannot be compared, and a parameter is never an input (sending it is `input_invalid`). Register each `setting` key in your `settings-tree.yaml` and pass your `SettingsService` as the `settings` option: a draft naming an unregistered key is refused, and a tenant changes a value through settings' maker-checker and history, with no republish. Each evaluation binds the tenant's value (else the default); a value outside the type, bounds or allowed values makes the decision `UNDETERMINED` (`parameter_invalid`). `Decision.parameters` and `explain(...).parameters` (with `source`: `setting` or `default`) record what was used.
- **Publish checkers (#109).** `new RulesService({ ..., publishCheckerRoles: ["TEN_CCO", "TEN_ADMIN"] })` lets those tenant roles check `rules.ruleset.publish` besides ORG_CHECKER, ORG_ADMIN and ORG_OWNER. Platform, agent, service and operations roles are refused when the service is built; maker ≠ checker, the R4 delay, your tenant's `mc.checker_roles.rules.ruleset.publish` narrowing, any second sign-off you require for statute, regulator or SRO layers, and the ledger entry of every publish are unchanged.
- **Publish event.** `in.<product>.rules.RuleSetPublished.v1` (rule set, key, version, digest, approval id, `effective_from`) is written to your outbox in the transaction that executes the publish, which is the cut-over: pass `outbox` to `RulesService` and subscribe; no polling.
- **As-of evaluation.** `evaluate(ctx, { ruleSetId, asOf }, input)` evaluates the version that was in force at that past instant (published or since retired); never with `version`, never in the future (`IPB-RULE-001`); none in force then is `IPB-RULE-002`. Parameters take the tenant's current values; the decision records `asOf` (migration `rules/0002`).
- **Compiling ahead (PR-LDC-25).** Call `rulesService.prepare(ctx)` at start-up and when `RuleSetPublished` arrives from another instance: it warms the engine and compiles the in-force versions with the tenant's parameters, so the 50 ms evaluation budget covers matching only. An executed publish compiles its own version in the approving instance. Drop the long-budget authoring instance.

## 7aq. Form-layout accessibility lint (PR-LDC-24; R1-D-90)

- **Lint (`a11y` minor).** Describe each form as a `FormLayout` (`FormLayoutSchema`): `id`, optional `title`, `headings` (`id`, `level`, `text`) in DOM order, `groups` (`id`, `legend` or `labelledBy`), `texts` (`id`, `text`) for hints, and `controls` in DOM order (`id`, `kind`, `label`, `labelledBy`, `ariaLabel`, `placeholder`, `describedBy`, `errorId`, `errorText`, `errorMessage`, `invalid`, `required`, `requiredIndicator`, `autocomplete`, `personalData`, `tabIndex`, `group`). `lintForm(layout, { parentHeadingLevel? })` throws a `ZodError` for a non-layout and otherwise returns `{ rule, sc, severity, subject, message, source: "lint" }` findings in a deterministic order. `FORM_RULES` lists each rule with its WCAG 2.2 criterion; `isValidAutocomplete` and `formControlName` are exported.
- **What it checks.** Accessible name (4.1.2), placeholder as the only label (3.3.2), name only from `aria-label` and label in name (warnings), duplicate names (2.4.6; allowed only across groups with distinct legends), error messages associated by `aria-describedby` or `aria-errormessage` (3.3.1), required marking (1.3.1, 3.3.2), positive `tabIndex` (2.4.3), heading levels and empty headings (1.3.1, 2.4.6), radio and checkbox grouping with a legend (1.3.1), autocomplete tokens on personal-data inputs (1.3.5), dangling `labelledBy`, `describedBy` and `errorMessage` ids, duplicate ids, and a missing submit (warning).
- **Rendered form.** `axeFormScan(page.locator("form#apply"), { order })` from `@infrabyx/a11y/playwright` runs axe on that form only, with the gate's WCAG tags plus `heading-order` and `label-content-name-mismatch`, and returns the same finding shape (`source: "axe"`, every violation an error).
- **Adopting.** Replace your `lintForm` in `cfg/form.rules.ts`: map your form config onto `FormLayout`, fail CI on `severity === "error"`, and add `axeFormScan` to the form's Playwright test. No migration, setting or environment variable.

## 7ar. XLSX and DOCX exports (PR-LDC-28; R1-D-90)

- **Workbooks (`export` minor).** `toXlsx(sheets, { created?, title?, creator?, maxBytes? })` returns XLSX bytes. Each sheet is `{ name, columns: [{ header, type, key? }], rows }` (types `string`, `number`, `integer`, `boolean`, `date`, `datetime`; rows as arrays or objects). Sheet names follow Excel's rules (1 to 31 characters, none of `[]:*?/\`, unique). Strings are written inline and no cell is ever a formula: text starting with `=`, `+`, `-`, `@`, tab or CR gets a leading apostrophe (`neutraliseFormula`). Dates are UTC Excel serials with a `yyyy-mm-dd` or `yyyy-mm-dd hh:mm:ss` style. The header row is bold and frozen. Limits: Excel's grid, 32,767 characters a cell, 255 sheets, 64 MiB uncompressed (`maxBytes`, up to 1 GiB); past any limit the call throws `OfficeExportError` with a `reason`.
- **Documents.** `toDocx({ title?, blocks }, { created?, creator?, maxBytes? })` returns DOCX bytes (A4, Calibri 11). Blocks: `heading` (1 to 6), `paragraph` with runs (`{ text, bold?, italic?, underline?, href? }`), `bulletList` and `numberedList` (one nested level), `table` (header plus plain-text rows), `pageBreak`. Links must be `https:` without credentials (`link_invalid` otherwise). No macros, fields, images or other external parts.
- **Both.** All text is XML-escaped and characters XML 1.0 cannot carry are dropped. Pass a fixed `created` time (default 1980-01-01T00:00:00Z): the same input gives the same bytes.
- **CSV.** `toCsv(columns, rows, { neutraliseFormulas: true })` applies the apostrophe rule to a CSV meant for a spreadsheet; it is off by default so archive datasets keep exact values.
- **Retire the shim.** Drop the CSV-in-ZIP fallback. PDF follows in wave 7 after the dependency review (R1-D-87).

## 7as. Tenant brand layer (PR-LDC-26; R1-D-90)

- **What a tenant may set (`brand` minor).** `TenantBrandLayers` adds a tenant's own layer over its product's pack: the colour tokens the pack defines (`primary`, `accent`, `surface`, `on_surface`), a logo and favicon (SVGs stored through the sanitiser with `uploadSvg`; PNG favicons when a MEDIA port can rasterise), a letterhead (PDF, PNG, JPEG or a sanitised SVG in the tenant's own storage), an email identity (from-name and from-address), a domain, and a login message (plain text, at most 280 characters, no markup). The legal entity, terminology, policy set, consent and everything else stay the pack's.
- **Maker-checker.** An ORG_ADMIN or ORG_OWNER calls `propose(ctx, layer)` in the tenant (never an agent or a platform context). Every pack guard runs: contrast on the resulting colours (`IPB-BRD-003`), sanitised SVGs under the tenant's keys (`IPB-BRD-001`, `IPB-STOR-001`), the letterhead type (`IPB-SEC-010`), a verified email domain through the NOTIFY hook (`IPB-BRD-005`), a domain that is neither a pack host nor another tenant's (`IPB-BRD-002`). It raises `brand.tenant_layer.change` at R3; a tenant checker (never the maker) approves; the executor runs the guards again and applies the version, ledgered in the same transaction. `revert(ctx, version)` proposes an earlier version again; `history` and `current` read the versions.
- **Resolution.** `resolveForTenant(ctx)` and `resolveHost(platformCtx, headers)` return the pack with the layer applied and run the contrast guard again (colours a later pack change makes fail are dropped and reported as `tenant_colours_dropped`). `BrandStudio.resolve` now resolves a verified tenant domain to its base pack and returns `tenantId`; `X-Forwarded-Host` never selects a tenant.
- **Wire.** `emailIdentityVerified` (NOTIFY), `domainVerified` (EDGE `verifyDomain`; without it a domain is recorded but never selects the layer), optionally `enabled` (the white-label plan). Apply `brand/0002` before upgrading (`BrandStudio.resolve` reads the new table). Remove the `cfg.brand_layer` shim.

## 7at. Tenant notification templates (PR-LDC-27; R1-D-90)

- **The store (`notify`, `contracts`, `connectors`, `testing` minors; `notify/0004`).** Build `new TenantTemplateStore({ kernel, audit, catalogue, registry, lint?, fallback? })`, pass `store.resolver.resolve` to `NotifyService` as `templates`, and call `store.registerApprovals(approvalsEngine)` once. Each tenant keeps versions per class, channel and locale (proposed, active, superseded; never deleted). Delivery and `dispatchDue` use the active version for the notification's locale, then its language, then the class's first locale; with none, or after a revert, your `fallback` resolver and then the catalogue.
- **Email.** `requestChange(ctx, approvalsEngine, { class, channel: "email", locale, subject, text, html? })` with `{{name}}` placeholders, only from the class's `variables` (declare `variables: [...]` in your catalogue). Plain text is required; subject 150, text 20,000, HTML 100,000 characters. HTML stays within an allow-list: no script, style, iframe, form, embedded content or comments, no `on…` attributes, links only `https:`, `mailto:` or `tel:` (optionally limited to `lint.linkHosts`), images only inline PNG, GIF, JPEG or WebP data, variables only in text. A refusal is `TemplateLintError` (422) with every finding. Security classes keep the catalogue's email.
- **SMS and WhatsApp select, never write.** `{ channel: "sms", dltTemplateId }` or `{ channel: "whatsapp", name, lang }` must name a template your `TemplateRegistry` returns for the tenant; free text is refused; a selection later withdrawn fails the delivery closed (`template_missing`).
- **Maker-checker.** `notify.template.change` is R3 (locked, no delay): makers ORG_OWNER, ORG_ADMIN or ORG_MAKER; checkers ORG_CHECKER, ORG_ADMIN or ORG_OWNER, never the maker, never a platform context. Approval re-checks the digest, the base version and the lint, supersedes the previous version and ledgers `notify.template.activate`; `{ ..., revert: true }` returns the key to the catalogue.
- **Preview.** `notifyService.previewTemplate(ctx, class, channel, locale, vars)` returns exactly the message delivery would send (no address); pass `{ template: await store.resolvedOf(ctx, templateId) }` to preview a proposed version.
- **Adapters.** `ses` and `brevo` send tenant content (`EmailMessage.content`, `capabilities.content: "native"`); an EMAIL adapter without that capability fails tenant overrides closed (`content_unsupported`). Emails now carry the tag `notify_class` (the class id with `-` for `.`). Remove `cfg.notification_template`.

## 7au. Sandbox tenants (PR-LDC-29; R1-D-90)

- **The flag (`tenancy`, `contracts` minors; `tenancy/0018`).** `tenancy.tenant.sandbox` (default false). Set it when the tenant is created, `TenantBootstrap.bootstrap/provision(ctx, { ..., sandbox: true })` (part of the request, so a retry with another value is a conflict), and change it only under maker-checker (§7az). The database refuses any other change, a tenant's own update of its row included.
- **Reading it.** The kernel reads the flag once per read and mutate transaction into `tx.ctx.sandbox`, replacing whatever your context carried; a tenant without a `tenancy.tenant` row reads as not a sandbox. Never set `sandbox` on a context and never trust it outside `tx.ctx`; use `isSandboxed(tx.ctx)` from `@infrabyx/contracts/kernel`, true unless the kernel read the flag as false (a transaction it did not read fails closed).
- **NOTIFY (`notify` minor; `notify/0005`).** In a sandbox tenant, email, SMS, WhatsApp and push deliveries are recorded and ledgered as `sandboxed` and never reach an adapter: `send`, `dispatchDue`, digests and `sendOneTimeCode` alike (the OTP sender refuses with `IPB-NTF-003`). In-app messages are still written.
- **AI gateway (`ai` minor).** In a sandbox tenant a chat or embedding call above INTERNAL (the stated class, or the one the scrubber raises it to) is refused with `IPB-PORT-003` and recorded as `sandbox_refused`; PUBLIC and INTERNAL calls run as usual.
- **Remove** the `cfg.sandbox` guard and your wrapped senders.

## 7av. A shorter approval expiry (PR-LDC-19; OWNER-QUESTIONS #106; R1-D-89)

- **Setting (`config`, `tenancy`, `workflow` minors).** `mc.expiry_hours.{action}` (TENANT tier, 1 to 168 hours, tighten-only, changed by ORG_OWNER under R4) shortens the platform expiry of that action's requests: 72 hours for R4, R5 and financial R3, 7 days otherwise. `settingsApprovalPolicy` reads it as `TenantApprovalPolicy.expiryHours`, and `ApprovalsEngine` clamps it to [1 hour, the action's platform period], so it never lengthens the platform period; a value above 168 hours is refused when it is set. `expiryHoursFor(risk, financial, tenantHours?)` and `APPROVAL_MIN_EXPIRY_HOURS` are exported.
- **Remove** LDC's own expiry of its requests.

## 7aw. Setting history in the tenant export, and erasing a person's USER settings (#110; R1-D-95)

- **Export (`export` minor).** `REF-EXPORT-1.5` adds `01 Data/setting_change.csv` and `.jsonl` (who changed which setting at which scope, when, from what to what, and the approval request). `REF-EXPORT-1.4` is still emitted beside it for the 90-day dual run. A product map adds the same entity in its own next map version.
- **Erasure (`config` minor; `config/0004`).** On a DPDP erasure request, call `settings.eraseUser(ctx, userId, { requestRef, reason })` from your erasure workflow (a service principal) or as ORG_OWNER or ORG_ADMIN, in the person's tenant. It deletes their USER values and USER change history in one ledgered transaction (`settings.user.erase`: counts and the request reference, never a value). Other tiers are untouched; the history accepts no other delete.

## 7ax. Setting scopes below ENTITY (PR-042, PR-LDC-17; R1-D-95)

- **Declare (`config`, `contracts` minors; `config/0005`).** Add `unit_override: true` to a TENANT, ENTITY or USER key in your `settings-tree.yaml` (`SettingDef.unitOverride`). No platform key declares it.
- **Context.** Put the caller's units in `KernelContext.unitIds`, outermost first (an organisation unit, then a department or function), at most 8, built server-side from your organisation model and the verified principal, never from a request body.
- **Resolution.** ENTITY, then each unit outermost first, then USER: the innermost unit wins. A UNIT write needs the key's change role and the unit in the caller's own chain, is tighten-only against the tenant, the entity and the outer units, and goes to the change history (`history(ctx, key, { tier: "UNIT", scopeId })`).
- **Remove** LDC's `cfg` module (its migration 0010) once its keys are moved.

## 7ay. PDF export (PR-LDC-28; #117; R1-D-95, R1-D-96, R1-D-97)

- **`toPdf(doc, { creator, created, maxBytes })` (`export` minor)** renders the `toDocx` block model as a PDF 1.7 file, A4, with no new dependency (review: `docs/phases/R1-pdf-dependency-review.md`). From wave 8 it embeds Noto Sans (OFL; `export/fonts/FONTS.md`), so it shows Latin (including Latin Extended-A), the usual punctuation, the euro and **the rupee sign**, and the text stays searchable and copyable. A character the fonts lack is refused with `char_unsupported`; nothing is ever replaced.
- **Vernacular documents (Devanagari, Gurmukhi and the other Indic scripts).** They need shaping, which `toPdf` does not do: it refuses them with `shaping_required`. Render them with `renderPdf(doc, { docgen, lang, outputPrefix })`: a document with Indic text goes to your DOCGEN adapter's `renderHtml` (Gotenberg's Chromium, with Noto Sans Devanagari and Gurmukhi installed in its image) as the self-contained page `blocksToHtml(doc, { lang })` writes; anything else is rendered in process. Pass `lang` as the document's language (`hi`, `pa`, …). Bind the platform's Gotenberg adapter (§7be) as `docgen`. `pdfNeedsShaping(doc)` tells you which path applies.

## 7az. Sandbox changes under maker-checker (#115; R1-D-95)

- **`tenancy` minor.** Build `new TenantSandbox({ kernel, audit, approvals, appEnv })`. In a production deployment (`prod`, `dr`, `pre-prod`, or when `appEnv` is not given) a change is R4: it can be applied only 60 minutes after its approval (`IPB-SEC-008` before then), in either direction (#118); elsewhere R3. A PLT_SUPER_ADMIN raises `request(platformCtx, tenantId, true | false, reason)`; a different PLT_SUPER_ADMIN or PLT_SECURITY_OFFICER calls `decide(platformCtx, tenantId, requestId, "approve" | "reject", reason?)`; a PLT_SUPER_ADMIN then calls `apply(platformCtx, tenantId, requestId)`, which uses the approval once and sets the flag, ledgered with the reason and the request id. `set` is refused (`IPB-SEC-005`). Setting the flag at tenant creation is unchanged.

## 7ba. Whose return it is (PR-FBX-36; R1-D-97)

- **`contracts` minor.** `classifyReturnCode(channel, code).attribution` and `PresentationResult.returnAttribution`: `BORROWER` (NACH 04, 01, 06; UPI Z9) or `NOT_BORROWER` (NACH 07, 09, every other code and any unknown code). Levy a bounce charge only when `bounceChargeable(result)` is true. The table is the owner's platform floor (#119), `[VERIFY]` against your sponsor bank's specification; to apply a tenant's narrower list, pass it as `classifyReturnCode(channel, code, { borrowerCodes })`: it can only remove codes, never add one.
- **Remove** `pay.return.borrower_codes` as a source of truth; if a tenant keeps one, pass it as `borrowerCodes` (narrowing only).

## 7bb. The purpose-consent purge per tenant, dry run first (PR-FBX-37; R1-D-97)

- **`consent` minor; `consent/0005`.** For each tenant from `purge.tenantsWithPurposesDue()`: `const r = await purge.dryRunPurposes(tenantId)`, keep or show the report (ids, purposes, counts, SHA-256), then `purge.purgePurposesFor(tenantId, { dryRunId: r.runId })` within 72 hours. The live run deletes only what the dry run listed, and every record deleted has its own `consent.purpose.purge.record` ledger entry. The 8-year rule is unchanged.
- **Remove** Finbyx's dry-run table, its per-record ledgering and the hold on relationship-end reports.

## 7bc. The TELEPHONY port (PR-FBX-38; ADR-0007; R1-D-97)

- **`contracts`, `testing` minors.** Program against `TelephonyPort`: `clickToCall({ initiatedBy, agentLine, to, purpose, subjectRef, recording, maxMinutes, idempotencyKey })` (never from an agent), `callOutcome`, `storeRecording` (only when you named a disclosure and the adapter played it; stored under your `outputPrefix` in the tenant's STORAGE with `retentionDays`) and `cancel`. Use `FakeTelephony` below staging and refuse above it until an adapter exists; calling hours and consent to be called stay your rules.
- **Remove** the product-local `TelephonyPort` and its fake.

## 7bd. The detached JWS in `X-Infrabyx-JWS` (Ecosystem Spec v1.4; M61; R1-D-96, R1-D-97)

- **`contracts`, `connectors` minors.** On delivery, send `await hub.deliveryHeaders(event)` (a fresh JWS per attempt). On receipt, call `hub.receiveHttp(body, request.headers)`: a missing, repeated, comma-joined, over-long or malformed header is refused as `signature-invalid` (`IPB-API-018`) before anything is verified. For other regulated messages, read the header with `regulatedJwsFromHeaders(headers)` from `@infrabyx/contracts/events`.

## 7be. The Gotenberg DOCGEN adapter (#120; R1-D-100)

- **`connectors` minor (`@infrabyx/connectors/docgen`).** Run Gotenberg 8.39.0 in your cluster (the pinned image in `infra/docker/TEST_IMAGES.md`; it carries the Noto fonts for Devanagari and Gurmukhi) behind HTTPS, with no egress. Build `new GotenbergDocgen({ baseUrl, storage, enabled })`, `enabled` reading `int.docgen.gotenberg.enabled` (off by default; turned on by PLT_SUPER_ADMIN under R4), and pass it to `renderPdf(doc, { docgen, lang: "hi" | "pa", outputPrefix: "tenant/<id>/<module>" })`. The PDF (or PDF/A-2b with `format: "pdfa"`) lands in the tenant's STORAGE with its SHA-256 and page count. Templates are not offered by this adapter.
- **Remove** your own DOCGEN or HTML-to-PDF adapter for vernacular documents.

## 7bf. Retiring a captured table (#122; `audit/0008`; R1-D-102)

- **`audit` minor; install `audit/0008` as the database owner, as `audit/0003`.** To drop a table registered for statutory capture that you no longer use, empty it first (every delete is captured), then, in one migration applied by the platform runner (`@infrabyx/tenancy` migrate, at this release or later): `select audit.retire_capture('<schema>.<table>'); drop table <schema>.<table>;`. It is refused outside a migration, to any role but `app_migrate`, and while the table has a row. The retirement is a chained capture entry (`audit.capture.retire`) in the platform chain and in each tenant's chain that holds capture rows of the table, every capture row is kept, and the commit fails if the table is not dropped in the same transaction. Every other drop of a registered table is still refused.

## 7bg. The tenant-id rule (PR-FBX-40; `tenancy/0019`; R1-D-103)

- **`tenancy`, `contracts` minors.** A tenant id is `tnt_` followed by 1 to 60 lower-case letters and digits, or a ULID (`TENANT_ID_REGEX`, `isTenantId` in `@infrabyx/contracts/ids`). Every such id fits every port's storage prefix. `tenancy/0019` stops, naming up to ten ids, if an existing tenant breaks the rule: rename them (and every row that carries the id) in your own migration before upgrading, then run it again.
- **Remove** any guard that refused a port call because the tenant id could not name a storage prefix.

## 7bh. The DISPATCH, COURT_DATA and ODR ports (PR-FBX-41, 42, 44; ADR-0008 to 0010; R1-D-104)

- **`contracts`, `testing` minors; interfaces and fakes, no adapters yet.** `DispatchPort`: `dispatch({ initiatedBy, channel, document, addressee, purpose, subjectRef, evidencePrefix, idempotencyKey })` (never from an agent; the document by its SHA-256), `status`, `storeProof(id, "booking_receipt" | "proof_of_delivery" | "proof_of_return")` into your tenant's STORAGE, `cancel` before booking; `FakeDispatch` below staging. `CourtDataPort`: `lookupCase` by CNR or court, type, number and year, `hearings`, `orders`, `fetchOrder` into your STORAGE, `causeList`; every result names its source and time and is not a verified record; `FakeCourtData`. `OdrPort`: `disclosure`, `modes`, `refer` (who chose the provider, never a default; the basis by reference; the provider's disclosure version as shown, required when it has one), `status`, `withdraw`, `outcome` into your STORAGE; `FakeOdr` and `equatorOdrStub()` ("Equator Resolution is an Infrabyx group company"). Show Equator among the other configured providers, never pre-selected (Spec 6.9).
- **Remove** your product-local `DispatchPort`, `CourtDataPort`, `OdrProvider` and their fakes and stubs.

## 7bi. Module lifecycle and tenant entitlements (PR-FBX-43; #123; R1-D-107)

- **`contracts`, `tenancy` minors.** Describe each attachable module with `AttachableModule` (Spec §11.1: `requires`, `retentionClass`, `licenceSku`, …) and move it along `MODULE_EDGES` (`canMoveModule`); emit `ModuleAttached` on ENABLED and `ModuleDetached` on entering READ_ONLY with the schemas in `@infrabyx/contracts/events`, and `LegalHoldChanged` for holds. Licences: `new TenantEntitlements({ kernel, audit, approvals, appEnv, onNotice })`; `request` (PLT_SUPER_ADMIN or PLT_FINANCE), `decide` (a different PLT_SUPER_ADMIN or PLT_SECURITY_OFFICER), `apply` once approved (after the 60-minute delay in production). In every write your module guards, call `assertWritableIn(tx, sku)` (or require `tenancy.entitlement_status('<SKU>') = 'ACTIVE'` in the table's write policy); never refuse reads. Show `forTenant(ctx)` on the tenant's admin page, send the notice from `onNotice`, and run `recordLapses` daily from your platform service. Map PLT_FINANCE in your identity provider.
- **A licence that the Operations Hub sends, its limits and a trial:** §7py.
- **Remove** the product-local entitlement table and service and the licence half of your module guard; keep your own module state machine on the platform's states.

## 7bj. Platform outboxes are relayed (PR-LDC-35; R1-D-112)

Every platform package now registers its outbox for `OutboxRelay` (one `<package>/00nn_register_outbox.sql` each). Run `infrabyx-migrate`; the relay's next pass delivers every event the platform packages have written so far (for example `RuleSetPublished`, approval, notification and workflow events), including rows written before the fix. Keep consumers idempotent on the event id. Register each of your own module outboxes the same way: `ipb-check` style checks in your repository should refuse an outbox without `select tenancy.register_outbox('<schema>')`.

## 7bk. A scheduled cut-over for a rule set (PR-LDC-34; R1-D-113)

`rules.publish(ctx, ruleSetId, version, { effectiveFrom })` takes the instant the version comes into force, now to 366 days ahead; compute it yourself (for example 00:00 in the entity's time zone). The checker sees it in the R4 request. On approval the previous version stays in force until the cut-over (or the new one applies at approval, if that is later), `RuleSetPublished.effective_from` carries the instant, and as-of reads on either side of it return the right version. Only one cut-over per rule set may be pending; `listRuleSets` shows `scheduledVersion` and `scheduledFrom`.

## 7bl. Scanning uploads: the AV port and ClamAV (PR-LDC-41; R1-D-117)

IPB-02-44 makes the upload scan a platform control. Write every upload to the `QUARANTINE` bucket class, then call `FileScanPort.scan({ storageKey, sha256 })` and act only on `scanDecision(result)`: `release` (copy or move the object to its normal class), `reject` (`IPB-SEC-011`; keep the quarantined copy for the security log) or `quarantine` (`IPB-SEC-015`; schedule a re-scan). Never treat `ERROR` as clean.

- **Adapter (`@infrabyx/connectors/av`, `ClamavFileScan`).** Run clamd in your cluster (ClamAV 1.5.x; the test pin is in `infra/docker/TEST_IMAGES.md`) with `freshclam` updating its signatures daily, and a network policy that admits only your scanning service. Pass `host` (a Service name or private address; public addresses are refused), `port` (3310), your `storage`, and `enabled` from `int.av.clamav.enabled` (off by default, R4). Keep `maxBytes` at or below clamd's `StreamMaxLength` (25 MiB by default).
- **Tests.** `FakeFileScan` and `fileScanContractCases(storage)` from `@infrabyx/testing`; `EICAR` is the standard test file.
- **Shim removed (LawDocsComply):** its local ClamAV client.

## 7bm. Cancelling an approval inside your transaction (PR-LDC-37; R1-D-120)

`approvals.cancelIn(tx, requestId, reason)` withdraws a pending or approved request in the same transaction as the change that made it unnecessary: if your write rolls back, the request stays pending. The rules are `cancel`'s (the maker, ORG_OWNER or PLT_SECURITY_OFFICER; never an expired or executed request), the reason is required (1 to 500 characters) and an agent may not cancel. The checker's inbox item closes in the same transaction. `cancel(ctx, id, reason?)` also accepts a reason. Run `infrabyx-migrate` (`tenancy/0022` adds the nullable `cancel_reason` column).

## 7bn. Writing a setting inside your transaction (PR-LDC-42; R1-D-121)

`settings.setIn(tx, key, { tier: "TENANT" | "UNIT", scopeId }, value)` writes a setting in the same transaction as your own records. It makes every check `set` makes: register your keys in your settings tree with the roles that may change them (`change`), and those roles are what authorise the write; platform keys keep the platform's roles. A maker-checker key still answers `pending` and raises its request in your transaction. PLATFORM, ENTITY and USER values go through `set`.

## 7bo. Business ids on the ledger (PR-LDC-30; R1-D-125)

Pass `businessIds` (1 to 16 ids such as an obligation or matter id; never names or personal data) to `audit.record`, and read every entry for one id with `auditService.history(ctx, businessId)` (actor, time, action, before and after digests; paged by `afterSeq`). The ids are part of the entry's hash when present; older entries verify unchanged. Run `infrabyx-migrate`: `audit/0010` adds the column and `audit/0011` builds its index concurrently (writes continue; on a large ledger allow it time).

## 7bp. Workbook forms: widths, validations, named ranges, protection (PR-LDC-31 writer; R1-D-128)

`toXlsx` columns take `width` (1 to 255 characters), `validation` and `editable`; a sheet takes `validationRows` (rows below the header the validations cover, so a template can carry empty validated rows) and `protection`; the options take `namedRanges: [{ name, sheet, range }]`. Validations are typed values only: `list` with `values` (at most 255 characters joined, no comma or double quote) or `namedRange` (one of your `namedRanges`, for a list kept on another sheet), `whole` and `decimal` with `min`/`max`, `date` with ISO `min`/`max`, `textLength` with `max` (and `min`); each may carry a `prompt` and an `error` message. There is no custom-formula validation and no formula text from the caller. `protection` locks every action you do not allow (`sort`, `autoFilter`, `formatCells`, `formatColumns`, `formatRows`, `insertRows`, `deleteRows`) and unlocks only `editable` columns; it never takes a password, because Excel's sheet password is a UI guard, not a control: anything that must not change is checked again when the workbook comes back. A workbook that uses none of these is byte-for-byte what it was before. Refusals are `OfficeExportError` reasons `columns_invalid`, `validation_invalid`, `named_range_invalid`, `protection_invalid`. **Shim removed:** the writer half of an ExcelJS `WorkbookPort`; the bounded reader follows in wave 14 (M84).

## 7bq. Arrows in PDFs (PR-LDC-36; R1-D-129)

`toPdf` now draws the Arrows block (U+2190 to U+21FF: →, ⇒, ↔, ↩ and the rest) from a bundled Noto Sans Math subset, glyph by glyph where Noto Sans has no glyph, so status flows such as “Filed → Accepted” render and stay searchable. The font is embedded only when a document uses an arrow; arrows in bold or italic text are drawn regular. Any other character outside the fonts is still refused with `char_unsupported`. **Shim removed:** replacing arrows with `->` before `toPdf`.

## 7br. Posting to the books: the ACCOUNTING sink (PR-FBX-46; R1-D-130)

`AccountingSinkPort` (`@infrabyx/contracts/ports`) posts a `JournalBatch` (`journalId`, `initiatedBy` a user or your service, `entries` of vouchers with `voucherType`, `date`, `reference` and balanced `lines` in integer paise) and answers `ACKNOWLEDGED` (with the ledger's reference per voucher), `REJECTED` (with a `reasonCode`) or `PENDING`. Post again with the same batch and you get its current result; a changed batch under the same `journalId` is refused (`IPB-PORT-004`), so give a corrected batch a new id. `replay(journalId)` resubmits a pending or rejected batch unchanged; `trialBalance(asOf)` reads balances to reconcile. Run `assertBalancedBatch` in your own code before you queue a batch: the adapter runs it again. Test against `FakeAccountingSink` and `accountingContractCases` (`@infrabyx/testing`). The TallyPrime adapter follows in wave 15; SAP and Zoho Books only when a tenant needs them. **Shim removed:** your own `AccountingSink` interface and fake (keep your TallyPrime file adapter until the platform's ships).

## 7bs. Calendars: the CALENDAR port (PR-LDC-53; R1-D-131)

`CalendarPort` connects a person's own calendar (`beginConnect` with a PKCE S256 challenge, a session-bound `state` and the callback `https://{your console host}/oauth/calendar/{provider}/callback`, then `completeConnect` from that callback) and keeps your entries in it by your external id (`upsertEntry`, `deleteEntry`). Choose each entry's `detail`: `busy` (time only), `title`, or `full` (description and location too); only `calendarPayload(entry)` ever reaches the provider. Only the person connects or disconnects; your service may write entries; agents never write. A disconnected or revoked calendar refuses writes with `IPB-PORT-003` and shows `token_revoked`. Test against `FakeCalendar` and `calendarContractCases`. The Microsoft 365 and Google adapters stay off until the owner registers their OAuth applications (`docs/runbooks/calendar-oauth-apps.md`); keep your ICS export until then. **Shim removed:** none yet (the ICS export goes when an adapter is proven).

## 7bt. A product MFA floor and step-up (PR-LDC-55; R1-D-135)

Build your floor once at boot: `const floor = mfaFloor({ roles: ["<PRODUCT>_PARTNER", ...], smsExcludedRoles: [...] })` (`@infrabyx/contracts`). It holds the platform's roles plus yours and cannot drop one; every SMS-excluded role must be on it. Guard with `assertMfaForRoles(claims, floor, { stepUp: { acrValues: "<your IdP's MFA acr>" } })` (`@infrabyx/connectors/identity`) and map the error with `stepUpChallenge(e)`: when it returns a challenge, answer 401 with its `www-authenticate` header, and your BFF re-runs sign-in with `acr_values=requiredAcr`; otherwise the error keeps its 403. For SMS-excluded roles the IdP must report the factor in `amr` (`otp`, `hwk`, `webauthn`, …); SMS alone, or an `mfa` claim without the factor, is refused. List your routes with `{ path, mfaFloor }` and call `assertStepUpReachable(routes)` in a boot test: it fails when a sign-in callback, MFA enrolment, session refresh or sign-out route is behind the floor (mark a false match `stepUp: false` and say why in review). **Shims removed:** LawDocsComply's product MFA floor; Finbyx's `assertStaffMfa`.

### The realm half (PR-FBX-49; R1-D-182)

Give the IdP the same floor, so it challenges your staff for a second factor instead of the API refusing them:

```ts
const floor = mfaFloor({
  roles: ["<PRODUCT>_MAKER", "<PRODUCT>_AUDITOR"],
  smsExcludedRoles: ["ORG_CHECKER"],
});
await KeycloakIdentity.applyRealm({
  baseUrl,
  masterAdmin,
  spec: { ...spec, productRoles, mfaFloor: floor },
});
const identity = new KeycloakIdentity({ ...options, mfaFloor: floor });
await identity.requireMfaEnrolment(); // once after a new or wider floor; ledger the counts
```

- **Keycloak:** every role on the floor carries the MFA marker role, and a user who gets one (on creation or through a sync) gets the MFA enrolment action; applying the realm again adds missing roles and markers to a realm that already exists (never removes one). A floor role the realm does not have fails `ipbRealm` (add it to `productRoles`). `requireMfaEnrolment()` gives the action to users who already hold a floor role and have no OTP or WebAuthn credential, and returns `{ checked, flagged }`. For an SMS-excluded role the enrolment action is always TOTP or WebAuthn (`KEYCLOAK_NON_SMS_ENROLMENT_ACTIONS`); Keycloak itself offers no SMS factor. Tokens report RFC 8176 `amr` (`pwd`, `otp`, `hwk`).
- **Zitadel:** every organisation forces MFA for every user, so every floor role is covered, and the only second factors are TOTP and U2F (`readSettings()` reads them back; never SMS or email OTP). The adapter now keeps Zitadel's own `amr` values (`otp`, `user`, plus `webauthn` for `user`), so an SMS-excluded role signs in with TOTP or a security key; with `connectors` 1.19 and earlier every such session was refused (fail closed).
- **Local stacks:** staff who enrolled a factor by hand keep it; re-apply the realm and run the sweep once.
- **Assign floor roles directly (owner answer #138 (4)).** The platform assigns realm roles to users directly, and `requireMfaEnrolment()` reads only direct holders of a floor role: a role granted through a Keycloak group is not seen by the sweep. Do not grant a floor role through a group until the platform's sweep walks groups (a backlog item, built before any tenant needs it).

## 7bu. Ordered approval levels (PR-LDC-38; owner answer #125; R1-D-136)

Pass `levels` with `approvals.request(tx, { ..., levels: [{ checkerRoles: ["ORG_CHECKER"] }, { checkerRoles: ["<PRODUCT>_PARTNER"], checkers: 2 }] })`: up to five levels, decided in order. Level 1's roles must be among the action's checker roles; its checkers are at least what the risk class asks. Every checker is a different person: never the maker, never someone who decided at an earlier level, never an agent. A rejection at any level ends the request, and the delay window starts only when the last level approves. `ApprovalRecord.currentLevel` and `currentLevelApprovals` show progress; the Work Inbox gives each level's checkers their item when that level opens. Run migration `tenancy/0023`. **Shims removed:** chaining one request per level (LawDocsComply, Finbyx).

## 7bv. Projections without decision records (PR-LDC-49; R1-D-139)

Create a rule set for forecasts and what-if views with `createRuleSet(ctx, { key, ownerModule, purpose: "projection" })`, publish it as usual (R4), and run `rules.project(ctx, { ruleSetId }, inputs)` for up to 1,000 inputs: you get `{ outcome, outputs, reason }` per input, no decision id, no decision record, no ledger entry and no review item. A projection set cannot be evaluated as a decision, and a decision-grade set cannot be projected (`IPB-RULE-003`), so anything you act on still comes from `evaluate` and is recorded. Run migration `rules/0004`. **Shim removed:** evaluating decision-grade sets in a loop for forecasts (and the decision records it left).

## 7bw. A shared rate limit (PR-LDC-54; owner answer #129; R1-D-149)

For a public or token-authenticated route, build one `RateLimiter({ pool, product, root })` per process (`root` is your blind-index root: `loadBlindIndexRoot(secrets, { appEnv, product })`, `localBlindIndexRoot()` below staging) and call `limiter.consume({ tenantId }, "ldc.public_read", token, { limit, windowSeconds })` before the work. It counts in PostgreSQL, so every pod shares the window; it throws 429 `IPB-SEC-019` past the limit (`rateLimitHeaders(result)` gives `Retry-After` and the `RateLimit-*` headers), and `hit` returns the result without throwing. Read `limit` and `windowSeconds` from settings you register (IPB-07). The key is stored only as a keyed hash, and a hit writes no ledger entry. Schedule `new RateLimitSweep({ kernel, audit }).sweep(tenantSweep)` daily: it deletes only counters whose window has ended and writes one ledger entry per tenant and run. Run migration `tenancy/0024`. **Shim removed:** your in-process counter.

## 7bx. Item bounds on list settings (PR-LDC-56; R1-D-145)

A `string[]`, `enum[]` or `cidr[]` setting may declare `minItems`, `maxItems` and `uniqueItems` (in `settings-tree.yaml`: `min_items`, `max_items`, `unique_items`; in a product's own `SettingDef`, the camel-case names). "At least two different approvers" is `minItems: 2, uniqueItems: true`. Every write path checks them (`set`, `setIn`, the execution of an approved change), a stored value that breaks them is ignored on read like any invalid value, and a registry whose definition puts bounds on a non-list type, inverts them or has a default outside them fails when it is built, so the mistake shows at boot. There is no `validate(value)` hook: product code does not run inside the settings write path. **Shim removed:** your own approver-list check.

## 7by. Rules over a history: prepared facts (PR-LDC-58; R1-D-147)

The rule engines evaluate only the declared inputs a decision records, so replay, `explain`, simulation and as-of evaluation give the same answer later. A rule never reads a history itself: CEL list functions such as `filter` or `size` are refused when the draft is validated. Instead, derive each fact from your own records **as of the decision date** and pass it as an input: for example `late_filings_12m` (integer), `open_filings` (integer) and `facts_as_of` (date), each declared with its data class (above INTERNAL it is sealed in the decision log). Compute the facts once per decision, in the same read that loads the record, and pass the same `asOf` to `evaluate`. Name them for what they count and over which window (`_12m`, `_90d`), never reuse a name with a different window, and keep the derivation in one tested function. `packages/connectors/src/rules/__tests__/prepared-facts.test.ts` is a worked example on all three engines.

## 7bz. The obligation feed (spec v1.5; PR-LDC-33; R1-D-151)

A consumer of `in.infrabyx.grc.ObligationPublished.v1` validates with `obligationPublishedProblems(envelope)` (an empty list means valid), processes each `(obligation_ref, version)` once, stores a lower `version` that arrives after a higher one without applying it, and pulls the obligation's text, citations or owner from `GET /v1/grc/obligations?updated_since=` when it needs them. The event carries ids and keys only (`dataclass = INTERNAL`); anything else, including text, is refused. The producer emits it under the canonical type, never `in.lawdocscomply.cnt.ObligationPublished.v1` (spec §6.17).

## 7ca. Letterhead text, a cover and a subdomain (PR-LDC-43; R1-D-153)

The tenant brand layer takes three more optional fields, proposed and approved like the rest (R3): `letterhead_text: { header?, footer? }` (plain text, at most 2,000 characters each, new lines allowed, no markup and no `javascript:` or `data:` links), `cover` (an asset in the tenant's storage: PDF, PNG, JPEG or an SVG from `uploadSvg`), and `subdomain` (one label, for example `acme`, served as `acme.<your pack's app host>`). `resolveForTenant` and `resolveHost` return `letterheadText`, `cover` and `subdomain`. Your deployment keeps the wildcard DNS record and certificate for the app host; the subdomain resolves once the app host is verified. Reserved labels (`www`, `api`, `admin`, `login`, product codes and similar) and `xn--` labels are refused. **Shim removed:** your letterhead-text, cover and subdomain tables.

## 7cb. Reading an uploaded workbook (PR-LDC-31 reader; R1-D-154)

After the upload passes the AV scan, call `readXlsx(bytes, limits?)` (`@infrabyx/export`) to get `[{ name, rows }]`, where each row is an array of `string | number | boolean | null` (dates as `YYYY-MM-DD`, or a full ISO time when the cell has one). `xlsxRecords(sheet)` keys rows by the header row. Formulas are never returned, only their cached values. Raise or lower the limits for your use (defaults: 25 MiB file, 100,000 rows, 1,024 columns, 32,767 characters a cell). Map `IPB-SEC-013` to "the file is too large", `IPB-SEC-012` to "macros or active content are not accepted" and `IPB-SEC-010` to "this is not a readable workbook". **Shim removed:** the reader half of your `WorkbookPort`, so ExcelJS is no longer needed.

## 7cc. Evidence and provider-incident payloads (PR-LDC-45, PR-LDC-51; owner answer #131; R1-D-155)

Validate `in.infrabyx.grc.EvidenceSubmitted.v1` with `EvidenceSubmittedData` and `in.infrabyx.platform.ProviderIncident.v1` with `ProviderIncidentData` (`@infrabyx/contracts/events`). Evidence carries `https` or `storage:` references with their SHA-256, never files. A provider incident is `dataclass = INTERNAL` and never carries a tenant id.
**Severity scale** (`PROVIDER_INCIDENT_SEVERITIES`; the Specification names none, the owner fixed this one). Choose by the impact on your callers when you emit, and emit again with the same `incident_id` when it changes:

| Severity                                                                                                    | Meaning                                                                                 |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `SEV1`                                                                                                      | A capability is unavailable and no adapter is serving it (no failover)                  |
| `SEV2`                                                                                                      | The capability works for few callers, or a failover is serving it with reduced function |
| `SEV3`                                                                                                      | Partial or intermittent degradation; the capability works for most callers              |
| `SEV4`                                                                                                      | No caller-visible impact: a failover with full function, or a precautionary block       |
| This is not the `CRITICAL` to `LOW` scale of `VulnerabilityRecorded`, which rates a finding, not an outage. |

## 7cd. Storage compartments for board papers and sealed material (PR-LDC-60; R1-D-158)

Put an object in a compartment with `storage.put(key, body, { bucketClass: "CONFIDENTIAL", compartment: "BOARD_CONFIDENTIAL" })` (or `SEALED`; either in `CONFIDENTIAL` or `REGULATED`, which keep their lock and retention rules). `get` returns the compartment in `meta`, `presign(key, "put", ttl, { bucketClass, compartment, contentType })` gives an upload URL bound to it, and an object never moves between compartments or out of one.

- **Configure** each compartment you use: `compartmentBuckets` (setting `int.storage.bucket.{class}.{compartment}`) and, on `s3`, `compartmentKmsKeyIds`. Every compartment bucket and key must differ from every other bucket and key, or the adapter refuses to start. A write to a compartment you have not configured is refused (`IPB-PORT-001`), never sent to the class bucket.
- **Tenants with their own CMK:** `tenantKmsKeyId(tenantId, { bucketClass, compartment })` must return a separate key for each compartment. If it returns the tenant's general key, no key, or a key another compartment uses, the write is refused. A single-argument function written before compartments therefore fails closed for compartment writes and works as before for the rest.
- **Infrastructure:** turn on the locations you use with the `platform` module's `storage_compartments` input (AWS, Azure and GCP alike; default `[]`, nothing created), for example `storage_compartments = [{ class = "CONFIDENTIAL", compartment = "BOARD_CONFIDENTIAL" }]`. Each location gets its own bucket (Azure: storage account with the container `objects`) with its class's lock, retention, DR copy and access controls, under its own key, never the platform key. The output `storage.compartments` maps `"<CLASS>.<COMPARTMENT>"` to `{ bucket, key_id }`: write `bucket` to the setting `int.storage.bucket.<class>.<compartment>` (lower case, for example `int.storage.bucket.confidential.board_confidential`) and, on AWS, `key_id` to `compartmentKmsKeyIds[<COMPARTMENT>][<CLASS>]`. On Azure and GCP the key is the account's or bucket's default encryption and the adapter needs no key id. Creating them in an environment is your production configuration (and adds a key and a bucket per location to the bill). Limit each compartment key's policy to the workloads that handle that material.

## 7ce. An accessible data grid (PR-LDC-32; R1-D-159)

`DataGrid` (`@infrabyx/ui`, a client component) edits rows on the WAI-ARIA grid pattern. Pass `id`, `label`, `columns` and `rows` (each row has a stable `id`). A column has `key`, `header` and a `type`: `text` (`maxLength`), `number` (`min`, `max`), `date` (ISO `YYYY-MM-DD`, `min`, `max`), `enum` (`options`) or `boolean`, plus `required`, `readOnly`, `rowHeader` and an optional `validate(value, row)` that returns a message to refuse the value. `onCellChange(rowId, columnKey, value)` receives typed, valid values only; a refused edit stays open with its message linked to the editor (`aria-invalid`, `aria-describedby`) and announced politely. `selection` (`"single"` or `"multiple"`) with `onSelectionChange` adds row selection. Only a window of rows is in the DOM (`viewportRows`, default 10, plus `overscan`, default 5), with `aria-rowcount` and `aria-rowindex` giving the full size, so 10,000 rows stay fast. Server code can check a posted value with the same rules through `checkCell(column, draft, row, t)`.

- **Keyboard:** one tab stop; the arrows move a cell; Home and End go along the row, Ctrl+Home and Ctrl+End to the first and last cell; PageUp and PageDown move a page; Enter or F2 edits, Enter saves and Escape cancels; Space selects the row and Ctrl+A every row (multi-select). Tab out of an editor keeps a valid value and drops a refused one with an announcement.
- **Column mapping:** `ColumnMapper` (`sources`, `targets`, `defaultMapping`, `onMappingChange`) maps file columns to fields by drag and drop, and never only by dragging (WCAG 2.2 SC 2.5.7): each field has a `<select>` of every column (with `name`, the selects post as `<name>.<field key>` without script); on a column, Space picks it up, the arrows choose the field, Enter drops and Escape cancels; or click a column and then the field's "Map ... to ..." button. A column feeds one field at most, and `unmappedRequired(mapping, targets)` lists the required fields still empty.
- Labels come from the `ui.grid.*` and `ui.mapper.*` catalogue keys (en-IN, hi-IN); pass `locale` from a server component, or `t`. Validators and callbacks are functions, so pass them from a client component.

## 7cf. Text from uploaded PDFs (PR-LDC-39; R1-D-160)

After the upload passes the AV scan, call `extractText({ file, scan, limits? })` on `PdfTextExtractor` (`@infrabyx/connectors/pdf`, built with your tenant's STORAGE), where `scan` is the `FileScanResult` that `FileScanPort.scan` returned for the same file. You get `{ pages: [{ index, text, needsOcr }], pageCount, truncated? }`: `index` counts from 1, lines end with `\n`, and a page with no readable text layer (a scan, an image, a filter other than FlateDecode) is `needsOcr`, for the OCR port when it comes. `truncated` means the text limit was reached and later pages are missing. Lower the limits for your use if you like (defaults: 25 MiB file, 500 pages, 30 s; the platform caps every limit). Map `IPB-SEC-011` to "this file contains malware", `IPB-SEC-015` to "the file has not been scanned yet, or changed since", `IPB-SEC-013` to "the file is too large or too complex" (`meta.reason` is `limit`, `timeout` or `memory`) and `IPB-SEC-010` to "this is not a readable PDF" (`meta.reason` `encrypted` for a password-protected one). Test against `new FakePdf(storage)` with `pdfFixture(pages)` and `pdfTextContractCases(storage)` (`@infrabyx/testing`). **Shim removed:** your local PDF text parser.

## 7cg. Showing a CONFIDENTIAL input in "Why this?" (PR-LDC-59; owner answer #130; R1-D-173)

`explain` still returns values for PUBLIC and INTERNAL inputs only. To show one CONFIDENTIAL input of one decision to a person your own access policy allows (for example a board secretary reviewing a classification), register your rule once and ask for a grant each time:

```ts
const rules = new RulesService({
  ...options,
  revealRule: {
    id: "ldc.board.reveal", // your rule's stable id, recorded in the ledger
    allows: async (ctx, { decisionId, input, purpose }) => myPolicy.canSee(ctx, decisionId, input),
  },
});
const grant = await rules.entitleReveal(ctx, {
  decisionId,
  input: "score",
  purpose: "board review",
});
const why = await rules.explain(ctx, decisionId, { reveal: grant }); // inputs[i].revealed === true
```

- **What is refused** (`IPB-RULE-004`, `meta.reason`): REGULATED, INTERNAL or undeclared inputs, a decision whose inputs were not recorded, another tenant's decision, agents, platform contexts and `PLT_*` roles, break-glass, impersonation and external principals, a purpose outside 3 to 200 printable characters, your rule saying no or throwing; and at `explain`, a grant that is reused, older than 60 seconds, from another service instance, for another decision or principal, or a copy of a grant.
- **Grants are in-process objects.** Do not send one to a browser or store it; ask and use it in the same request, on the same instance.
- **Ledger:** each reveal writes `rules.decision.input_revealed` with the decision, grant, `input:<name>` and `rule:<id>` as business ids (`AuditService.history`), and the purpose under the entry's digest. Keep the purpose text in your own record of the request if you need it readable. Never put personal data in the purpose.
- **Nothing is written back:** show the value and drop it; do not store it unsealed. Test your wiring with `defineRulesRevealContract` from `@infrabyx/testing`.
- **LawDocsComply:** wire `revealRule` to your board-paper access policy, and use it only where a CONFIDENTIAL input is needed in the classification trace.

### The purpose code and refused reveals (owner answer #132 (4), (5); R1-D-187)

Take the `contracts`, `audit`, `rules`, `config` and `testing` minors after 1.35.0, 1.10.6, 1.5.4, 1.18.1 and 1.21.0, and run `infrabyx-migrate` for `audit/0012`. A service with `revealRule` now needs the security record and the alert, or it refuses to start:

```ts
import { PgSecurityEvents } from "@infrabyx/audit";
import { RateLimiter } from "@infrabyx/tenancy";

const rules = new RulesService({
  ...options, // with `outbox`
  revealRule: {
    id: "ldc.board.reveal",
    purposeCodes: ["board_review", "internal_audit"], // optional; default REVEAL_PURPOSE_CODES
    allows: async (ctx, { decisionId, input, purposeCode }) =>
      myPolicy.canSee(ctx, decisionId, input, purposeCode),
  },
  securityEvents: new PgSecurityEvents({ pool }),
  refusalCounter: rateLimiter, // your shared RateLimiter
  revealRefusalAlert: {
    threshold: await settings.get(platformCtx, "rules.reveal.refusal_alert_threshold"), // 5
    windowMinutes: await settings.get(platformCtx, "rules.reveal.refusal_alert_window_minutes"), // 15
  },
});
await rules.entitleReveal(ctx, {
  decisionId,
  input: "score",
  purpose: "board review",
  purposeCode: "board_review",
});
```

- **Purpose code.** Every request names a code from your list (`^[a-z][a-z0-9_]{2,31}$`; the platform list is `customer_request`, `complaint`, `dispute`, `internal_audit`, `external_audit`, `regulatory_request`, `legal_proceedings`, `fraud_review`, `quality_review`). A missing or unlisted code is refused `purpose_code_invalid`. The reveal's ledger entry carries `purpose:<code>` as a business id, readable in `AuditService.history`; the free text stays under the digest.
- **Refused reveals.** Every refusal (`IPB-RULE-004`) is kept in `audit.security_event` (kind `rules.reveal.refused`): who, when, which decision and input, the reason, the purpose code and your rule's id; never the value or the purpose text, and no business-ledger row. Read it in the tenant's context (RLS); nobody can change or delete a row.
- **Repeated refusals.** The refusal that reaches the threshold for one principal within the window raises one internal event `in.<product>.security.RevealRefusalsRepeated.v1` (principal, count, window, last reason), once per window, ledgered as `rules.reveal.refusals_repeated` by `svc_rules_security`. Route it to your security on-call as you route `BreakGlassGranted`.
- **Your own contract tests** (`defineRulesRevealContract`) now send `purposeCode: "internal_audit"`; a fixture with its own `purposeCodes` must include that code.

## 7ch. Dated, cited and locked rule parameters (PR-LDC-57; R1-D-146, R1-D-175)

A threshold fixed by an instrument (a statute, a regulation, a circular) is not a tenant choice. Declare it as a **dated parameter**: it names a platform parameter schedule instead of a setting, and takes the entry in force on the decision's day.

```ts
// In the rule set body: no `setting`, no `default`.
parameters: [{ name: "auditThreshold", type: "integer", schedule: "stat.companies.audit_threshold", min: 0 }],
```

**Publishing a schedule (platform staff, a platform context).**

```ts
await rules.createSchedule(platformCtx, { key: "stat.companies.audit_threshold" });
const { version } = await rules.saveScheduleDraft(platformCtx, "stat.companies.audit_threshold", {
  format: "ipb.parameter_schedule.v1",
  type: "integer",
  entries: [
    {
      value: 1000,
      effectiveFrom: "2025-04-01",
      citation: { instrumentRef: "…", section: "…", url: "https://…" },
    },
    { value: 2000, effectiveFrom: "2026-04-01", citation: { instrumentRef: "…", section: "…" } },
  ],
});
const { approvalId } = await rules.publishSchedule(
  platformCtx,
  "stat.companies.audit_threshold",
  version,
  {
    effectiveFrom, // optional cut-over of the version, as for rule sets (§7bk)
  },
);
// A second platform checker approves `rules.ruleset.publish` (R4); it executes after the delay.
```

- **Entries:** 1 to 500, in strictly ascending `effectiveFrom` (YYYY-MM-DD) without overlap; each value of the schedule's `type`; each with `instrumentRef` (1 to 128 printable characters) and `section` (1 to 64), `url` https only. An entry is in force from 00:00 IST on its date until the next entry's date; the last one is open-ended.
- **Corrections:** a published version never changes. Save a new version with `reason` (required from version 2 on); the type cannot change. A rejected request is returned to draft with `reopenSchedule`.
- **Keys:** dotted lower case under your own prefix; never a product or tenant name in platform code.

**Evaluating.** `evaluate(ctx, { ruleSetId, asOf })` takes the entry in force on `asOf`'s calendar day in India time (or today), from the schedule version in force at that instant, so an old decision replays with the value known then. The parameter is locked: a setting of the same name is never read and there is no default. With no entry in force the decision is `UNDETERMINED` with reason `parameter_not_in_force` and goes to the human queue. A schedule version applies only from its publication, so an `asOf` before the schedule's first publication is `parameter_not_in_force` (as a rule set before its first publication is `IPB-RULE-002`). If you work in another time zone, pass `asOf` at your own midnight.

**"Why this?"** `explain` returns, for each dated parameter, `{ name, value, source: "schedule", schedule: { key, version, effectiveFrom, citation } }`. Show the citation beside the value.

**Drafting a rule set** that names a schedule is refused (`IPB-RULE-001`, `meta.parameter`, `meta.schedule`) when the schedule is unknown or has no published version, is of another type, or has an entry in force now or later outside the parameter's `min`, `max` or `values`. Read schedules with `listSchedules(ctx)` and `getSchedule(ctx, key, version?)` from any context.

**LawDocsComply:** move your dated parameter table into platform schedules under your own key prefix, declare those parameters with `schedule`, and remove the shim once every rule set reads them (PR-LDC-57). Migration `rules/0005` comes with `rules` (run `infrabyx-migrate`); no setting or environment variable is added.

## 7ci. Web snapshots as evidence (PR-LDC-40; R1-D-176)

Keep a dated, hashed copy of a public page (a regulator's circular, a notice) with `PlatformWebSnapshot` from `@infrabyx/connectors/web-snapshot`, over the `governed` EGRESS adapter (`@infrabyx/connectors/egress`), your STORAGE and AV adapters and the shared `RateLimiter`:

```ts
// readSetting: your product's read of a registered setting (SettingsService) for the tenant.
const egress = new GovernedEgress({
  enabled: () => readSetting(null, "int.egress.governed.enabled"),
});
const snapshots = new PlatformWebSnapshot({
  kernel,
  audit,
  egress,
  storage,
  av,
  rateLimiter,
  enabled: () => readSetting(null, "int.web_snapshot.enabled"),
  allowHosts: (tenantId) => readSetting(tenantId, "int.web_snapshot.allow_hosts"),
  perHour: () => readSetting(null, "int.web_snapshot.per_hour"),
});
const s = await snapshots.archive(ctx, {
  url: "https://www.example.gov.in/notification/123",
  outputPrefix: `tenant/${ctx.tenantId}/evidence`,
  reference: obligationId, // ledger business id
});
// s.state: RELEASED, QUARANTINED (scan ERROR: call rescan later) or REJECTED (infected)
const { body, headers } = await snapshots.open(ctx, s.id); // serve exactly these headers
```

- **Allow-list first.** Nothing is fetched until the tenant's ORG_ADMIN lists hosts in `int.web_snapshot.allow_hosts` (exact names or `*.suffix`; R4 maker-checker). Seed the regulator hosts your product needs per tenant. Both switches (`int.egress.governed.enabled`, `int.web_snapshot.enabled`) are off by default and PLT_SUPER_ADMIN turns them on under R4, once the deployment's network policy for egress is in place.
- **What is kept.** Only HTTP 200, only HTML, XHTML, plain text, PDF, PNG, JPEG, GIF or WebP (a binary type must start with its signature), at most 10 MB and 20 seconds by default (`limits`, capped at 25 MB and 60 seconds), up to 5 redirects. The record holds the requested and final URL, the redirect chain, the media type, charset, encoding, size, SHA-256 and `fetchedAt`; `fetchedAt` is the evidence time.
- **Serving a copy.** Always use the headers `open` returns (an attachment, `nosniff`, a sandboxing CSP, `no-store`); never render the HTML inline on your origin.
- **Retention.** The platform sets none. Pass `retainUntil` for a write-once copy under your retention schedule.
- **Who.** A tenant user or service in its own tenant. Agents, impersonation, external principals, break-glass and platform staff are refused.
- **Migration and export.** Run `infrabyx-migrate` for `connectors/0006`, and add `connectors.web_snapshot` to your product's export map (the copies themselves are in your tenant's STORAGE).
- **Tests.** `defineWebSnapshotContract` and `FakeWebSnapshot` from `@infrabyx/testing`.
- **Shim removed:** your own fetch-and-store.

## 7cj. Inbound email replies (PR-LDC-50; R1-D-177)

Invite a reply by email and receive it as a ledgered, scanned record. Ask for replies on the notification, wire the inbound route, and read each accepted reply:

```ts
// 1. Ask for replies: each email delivery carries reply+<token>@<ntf.reply.domain>.
await notify.send(ctx, {
  class: "matter.note_requested",
  to: [{ ref: userId }],
  vars: { matter: "M-42" },
  deepLink: "/matters/M-42",
  idempotencyKey: `note-${noteId}`,
  reply: { threadRef: matterId },
});

// 2. The inbound webhook route (SES receiving through its own SNS topic).
const ses = new SesEmail({
  ...sesOptions,
  inbound: { topicArn, bucket: { name, region: "ap-south-1" } },
});
app.post("/hooks/email/inbound", async (req, res) => {
  const messages = await ses.verifyInbound(req.rawBody, req.headers); // throws if unverified: answer 400
  const r = await notify.receiveReplies(messages); // { accepted, duplicate, dropped }
  res.status(200).end();
});

// 3. React to the outbox event NotificationReplyReceived { reply_id, thread_ref, recipient_ref, attachments }.
const reply = await notify.getReply(ctx, replyId); // { threadRef, recipientRef, text, attachments[] }
```

- **Wiring.** Pass `replies: { storage, av, onDrop }` to `NotifyService` (attachments are quarantined in your tenant's STORAGE and scanned; `onDrop(reason)` feeds your metrics). Without `replies`, a reply with an attachment is dropped.
- **Settings (per tenant, off by default).** `ntf.reply.enabled` and `ntf.reply.domain` (ORG_ADMIN, R4 maker-checker); `ntf.reply.token_days` (30, 1 to 90). Each address accepts at most 50 replies.
- **DNS and SES (your production configuration).** Point the reply subdomain's MX at SES receiving in ap-south-1 (`inbound-smtp.ap-south-1.amazonaws.com`), add a receipt rule for that domain with an SNS action (messages up to 150 KB) or an S3 action into a bucket in India (up to 10 MiB), and publish to an SNS topic of its own, never the delivery-events topic. The adapter refuses the events topic for inbound.
- **What is accepted.** One reply address among the recipients; a live token in the tenant whose `ntf.reply.domain` it names; the original recipient as the only `From`; DMARC pass from SES's signed verdict (or, where the sender's domain has no enforcing policy, aligned DKIM and SPF on the sender's own domain); the size bounds. Everything else is dropped and counted; nothing of it is stored.
- **What you get.** The reply's own text (quoted history and signature removed, HTML converted to text, at most 20 000 characters) and its attachments with their scan state: only `RELEASED` attachments may be offered for download; `QUARANTINED` ones are rescanned by you later, `REJECTED` ones never served. Treat the text as untrusted input: never render it as HTML.
- **Migration and export.** Run `infrabyx-migrate` for `notify/0007`, and add `notify.reply` and `notify.reply_token` to your export map. The platform sets no retention on replies; that is your retention schedule.
- **Brevo.** Brevo sends with the reply address, but has no inbound route (owner question #135).
- **Tests.** `FakeInboundEmail` and `defineEmailInboundContract` from `@infrabyx/testing`.
- **Shim removed:** your own inbound mailbox parser.

## 7ck. Posting to TallyPrime through the agent (PR-FBX-46; R1-D-137, R1-D-178)

Post journal batches into a tenant's TallyPrime books and read the trial balance back, through an agent the tenant runs next to TallyPrime. The agent dials out to your API; nothing dials into the tenant's office.

```ts
import {
  TallyAccountingSink,
  TallyAgentGateway,
  TallyAgentService,
} from "@infrabyx/connectors/accounting";

// 1. Enrolment (people only): R3 maker-checker, then a one-time code shown once to an admin.
const agents = new TallyAgentService({ kernel, audit, approvals });
const { approvalId, agentId } = await agents.requestEnrolment(ctx, { name: "Head office", company: "Acme Finance Pvt Ltd" });
// … a different person approves approvalId in the Work Inbox …
const { code, expiresAt } = await agents.issueCode(adminCtx, agentId); // show once; 30 minutes

// 2. The agent API, mounted under your own API (raw body, lower-case headers).
const gateway = new TallyAgentGateway({
  kernel, audit, pool,
  enabled: (tenantId) => settings.get(tenantCtx(tenantId), "int.accounting.tally.enabled"),
  pollTimeoutSeconds: () => settings.get(platformCtx, "int.accounting.tally.poll_timeout_seconds"),
});
app.all("/v1/accounting/agent/*", async (req, res) => {
  const r = await gateway.handle({ method: req.method, path: req.path, headers: req.headers, body: req.rawBody });
  res.status(r.status).set(r.headers).send(r.body);
});

// 3. The port, as any ACCOUNTING sink.
const sink = new TallyAccountingSink({ kernel, audit, enabled: (t) => settings.get(…, "int.accounting.tally.enabled") });
const r = await sink.post(batch); // PENDING until the agent reports; then ACKNOWLEDGED with TallyPrime's GUIDs
await sink.status(batch.journalId);
await sink.trialBalance("2026-11-30"); // in paise
```

- **What the tenant runs.** The image built from `infra/docker/tally-agent/Dockerfile` (build, sign and attest it in your own release, as for your other images), with `config.json` mounted read-only at `/etc/infrabyx-tally-agent/config.json` (`{"platformUrl": "https://<your API>", "tallyUrl": "http://<TallyPrime host>:9000"}`; TallyPrime must be on a loopback or private address), a volume of its own at `/data`, and the one-time code written to `/data/enrol-code`. It listens on no port. No Windows installer is shipped (owner answer #128).
- **Scheduler.** Call `sink.expireStale(ctx)` per tenant daily: postings no agent took within `int.accounting.tally.job_expiry_days` (7) are rejected `agent_unreachable`, so people see them.
- **Outcomes.** `REJECTED` carries a reason code: `ledger_unknown`, `voucher_type_unknown`, `period_closed`, `company_not_open`, `duplicate_voucher`, `remote_mismatch` (a different voucher already has the REMOTEID), `remote_duplicate` (two do), `tally_unreachable`, `tally_error`, `agent_unreachable`. Fix the cause and `replay(journalId)`: vouchers already in TallyPrime are found and acknowledged, never created twice. Nothing is ever altered or deleted in TallyPrime.
- **Settings.** `int.accounting.tally.enabled` (TENANT, off, ORG_ADMIN, R4); `int.accounting.tally.poll_timeout_seconds` (25, 1 to 55); `int.accounting.tally.job_expiry_days` (7, 1 to 30).
- **Revocation and rotation.** `agents.revoke(ctx, agentId, reason)` refuses the agent's next call; enrolling again replaces the active agent (one per tenant).
- **Migration and export.** Run `infrabyx-migrate` for `connectors/0007`, and add `connectors.tally_journal`, `connectors.tally_read` and `connectors.tally_agent` to your export map.
- **Not yet proven.** No real TallyPrime runs in CI: the adapter is tested against a TallyPrime stub and stays off until a sandbox company exists (#128). Run your own pilot against a test company before you turn it on.
- **Tests.** `TallyPrimeStub` from `@infrabyx/tally-agent/stub` (in this repository) and `accountingContractCases` from `@infrabyx/testing`.

### The agent's key (owner answer #136 (4); R1-D-184)

Take `contracts` and `connectors` (the minors after 1.34.0 and 1.19.0), run `infrabyx-migrate` for `connectors/0008`, and build agent 1.1.0. Show the agent's `warnings` and `rotationDue` (from `TallyAgentService.list` or `get`) in your console: `key_unencrypted` when the agent keeps its key in a file, a rotation notice from day 80, `key_expired` from day 90, when the gateway refuses the agent until it is enrolled again. Give tenants `docs/runbooks/tally-agent.md`: on Windows run the agent as a service under its own account so DPAPI protects the key, re-enrol before day 90, and revoke at once if the machine is lost or compromised.

### Key notices and re-enrolment (owner answer #139 (1); R1-D-186)

Take the `contracts`, `connectors` and `notify` minors after 1.35.0, 1.20.0 and 1.4.2, run `infrabyx-migrate` for `connectors/0009`, and build agent 1.2.0.

```ts
const agents = new TallyAgentService({
  kernel,
  audit,
  approvals,
  notify,
  agentLink: (id) => `/accounting/tally/agents/${id}`,
});
// Daily (or hourly), per tenant, as the job's own service principal:
await new TenantSweep({ kernel, audit }).run((ctx) => agents.sendKeyNotices(ctx));
```

- **Notices.** On day 80 and again on day 85 of an active agent's key, the tenant's active ORG_ADMIN and ORG_OWNER members (`adminRoles`) get `accounting.agent_key_expiring` (mandatory; in-app and email; variables `id`, `name`, `day`, `expires_on`), once each. Add the email template `accounting.agent_key_expiring` (en, hi) and the in-app title `ntf.accounting.agent_key_expiring.title` to your templates. The view's `keyNoticeDay` is the latest notice sent. Without `notify`, `sendKeyNotices` refuses (`IPB-UX-004`, `notify_missing`).
- **The 403.** From day 90 the refusal's `detail` tells the agent's operator how to re-enrol; agent 1.2.0 logs it.
- **Re-enrolment in place.** Agent 1.2.0 takes a new code from `<stateDir>/enrol-code` while it runs; no restart and no deleting of `agent.json`.

## 7cl. Runtime fakes without the test kit (PR-FBX-48; R1-D-181)

The fakes you wire in a fixture environment (below staging) now come from `@infrabyx/fakes`, a package with no `vitest`, Testcontainers or database driver in its tree. `@infrabyx/testing` re-exports the same objects, so test files change nothing.

1. Take `@infrabyx/fakes` 1.0.1 (its first published version) and `@infrabyx/testing` 1.21.0.
2. In runtime code, change `import { MemoryStorage, FakeKyc, … } from "@infrabyx/testing"` to `from "@infrabyx/fakes"`.
3. Put `@infrabyx/fakes` in `dependencies` and move `@infrabyx/testing` to `devDependencies`. If a Next.js app lists server-only packages in `next.config`, list `@infrabyx/fakes` there instead of `@infrabyx/testing`.
4. Run `pnpm audit --prod --audit-level high`: the `@infrabyx/testing > vitest > picomatch` path (GHSA-fc5q-39xc-vjpf) is gone, so the time-boxed audit exception for it can be removed.

Contract cases (`kycContractCases`, `defineContractSuite`, …), the NN suites, `startPostgres` and the vendor stubs stay in `@infrabyx/testing`.

## 7cm. Reads that see the handler's own writes (PR-UDF-037; R1-D-188)

From `tenancy` 1.21.0, `kernel.ambient(ctx, fn, { action, joinReads: true })` makes every `kernel.read` inside `fn` join the handler's transaction, so a later read sees an earlier call's uncommitted write. Without `joinReads` nothing changes.

- A joined read runs read-only, as the kernel's read role, with its own `app.*` settings, in a savepoint that is always rolled back: a write inside it fails (`25006`) and the handler's transaction carries on as it was.
- Joined reads run one at a time with the joined mutations, as joined mutations already do: no `Promise.all` of reads inside a `joinReads` handler (the second is refused with "one at a time"; queued from the next `tenancy` minor, §7dq). A read inside a joined mutation is fine.
- A `snapshot` read, a read for another tenant, person, scope or break-glass grant, and a support, external or platform service read keep their own transaction.
- **Udofin:** with `joinReads: true` on the handlers that need it, `AmbientKernel` (UDF-D-142) can go.

## 7cn. Refusal codes and retry waits in problem responses (PR-UDF-038; R1-D-189)

From `contracts` 1.37.0, `toProblem` adds two RFC 9457 extension members, and leaves the rest of `meta` inside the platform as before:

- `reason`: the error's `meta.reason` when it is a fixed snake-case label (`hash_mismatch`, `purpose_code_invalid`), so a client can branch on it. Anything else (a value, a sentence) is left out.
- `retry_after_seconds`: on a 429 or 503 whose `meta.retryAfterSeconds` is a whole number of seconds from 1 to 86400 (for example `IPB-SEC-019` from the customer sign-in limits).
- `problemHeaders(problem)` returns `{ "Retry-After": "<n>" }` when the wait is set. Set it on the response with the status, as the reference API's `ProblemFilter` now does.
- **Udofin:** its own `ProblemFilter` additions (UDF-D-146) can go; keep only the call to `problemHeaders`.

## 7co. The Aadhaar Secure QR beside the Offline e-KYC ZIP (PR-UDF-039; R1-D-190)

From the `contracts` minor that carries PR-UDF-039 (its version is in the STATUS release record), `kyc.verifyAadhaarOffline({ kind, file, shareCode })` names the form: `xml_zip` (the default, with its four-digit share code) or `secure_qr` (no share code; one is refused). The result's `kind` says which was verified.

- The adapter checks the stored object's SHA-256 against `file.sha256` before it parses or sends anything, and refuses a mismatch (`meta.reason: "hash_mismatch"`). No result field carries more than the last four digits (`aadhaarLast4`).
- **Secure QR is not verified by any platform adapter yet:** Digio and IDfy refuse it with `meta.reason: "unsupported"`, so keep offering the ZIP. `FakeKyc` accepts both forms, so a product can build the Secure QR path below staging now.
- **Udofin:** no shim to remove; offer the Secure QR only once an adapter verifies it.

## 7cp. OpenJDK images and CVE-2026-114938 ("Java4Shell"; owner answer #143, R1-D-192)

CVE-2026-114938 is memory corruption in HotSpot's Base64 intrinsic on x86-64 CPUs with AVX-512 VBMI, in unpatched OpenJDK 17.0.6 and later (21 and 25 included). Keycloak decodes Base64 from requests before authentication, and pre-authentication remote code execution on Keycloak has been demonstrated (Red Hat RHSB-2026-018; keycloak.org advisory of Nov 2026). No fixed Red Hat OpenJDK build was published on 19 Nov 2026. The mitigation is to turn the intrinsic off with `-XX:-UseBASE64Intrinsics` on **every** host, whatever its CPU: never decide by CPU type, because a node can be rescheduled onto another CPU.

1. **Keycloak:** run the platform's customer image (`infra/keycloak/customer-otp`, rebuilt from this release). Its entrypoint appends the flag last on every start, refuses `_JAVA_OPTIONS`, `JDK_JAVA_OPTIONS` or `JAVA_TOOL_OPTIONS` values that name it, and its build fails without it. Keep the image's entrypoint. If you run the stock Keycloak image, or must replace the entrypoint, set `JAVA_OPTS_APPEND` so that it **ends** with `-XX:-UseBASE64Intrinsics` on every node: cluster members, failover nodes, rolling-update replacements, and the job or init container that runs `kc.sh build`.
2. **Gotenberg** (its pdftk is a JVM): set `JAVA_TOOL_OPTIONS=-XX:-UseBASE64Intrinsics`. **OpenSearch**: append the flag to `OPENSEARCH_JAVA_OPTS` (it ignores `JAVA_TOOL_OPTIONS`). The platform's Compose file and test harness already do both, and LocalStack's in tests.
3. **Check the running JVM**, not only the definition: `jcmd <pid> VM.flags -all | grep UseBASE64Intrinsics` must print `false {command line}` (Keycloak, OpenSearch) or `false {environment}` (`JAVA_TOOL_OPTIONS`). For Gotenberg, whose JVM lives for one request, see `infra/docker/jvm-mitigation.e2e.test.mjs`.
4. **Check your own scans.** OWNER-WAIVER-CRIT-01 ended on 1 Dec 2026: Keycloak's 26.8.2-3 rebuild carries Red Hat's fixed OpenJDK, and the platform waives no CRITICAL (§7gp; R1-D-375). Remove any copy of that waiver and of CVE-2026-114939 to 114942 once your image is on 26.8.2-3; a scan that still reports them means your image is not.

## 7cq. DigiLocker start, document evidence and keyed pulls (PR-UDF-040; R1-D-193)

From the next release (`contracts`, `fakes`, `testing` and `connectors` minors; versions in the STATUS release record), the KYC port starts a DigiLocker session for you and makes the pull safe to retry.

- **Start:** `kyc.startDigilocker({ docTypes, returnUrl }, call)` returns `{ consentSession, signInUrl, expiresAt }` with the usual evidence (`vendorRef`, `adapter`, `modelVersion`, `checkedAt`). Send the customer to `signInUrl`; once they are back at `returnUrl`, call `digilockerPull` with `consentSession`. The method is optional on the `KycPort` type (an implementer outside the platform does not break), but every platform adapter and `FakeKyc` have it; IDfy refuses it `unsupported`, and `kycMethodRouter` routes it with `digilockerPull` (the `digilocker` entry of its `order`).
- **Return address:** `https:`, no user name or password, no 12-digit run, and its host exactly one of the hosts you give the adapter: `new DigioKyc({ …, digilockerReturnHosts: (tenantId) => hosts, digilockerTemplate: (tenantId) => "<the tenant's Digio template with the DigiLocker step>" })`. Anything else is refused `IPB-PORT-001` with `meta.reason: "return_url_not_allowed"`; without a template the start is `not_configured`. Both default to nothing, so starts are refused until you set them.
- **Each document** now carries `evidence` (the pull's vendor reference, adapter, model version and time) and `signatureValid` (the issuer's signature as the vendor checked it, or `null` when the vendor does not report it: record "not reported"). Both are optional in the type and always set by the platform's adapters and the fake. Documents are in the STORAGE the adapter was built with, under the call's tenant, REGULATED; no storage key or issuer carries a 12-digit run.
- **Retries:** pass `call.idempotencyKey` on `digilockerPull`. A retry with the same key and request within 24 hours returns the documents the first pull stored, with no new vendor pull, instead of `consent_used`; the same key with another session or other document types is `IPB-PORT-004` (`meta.reason: "idempotency_conflict"`). `consent_incomplete` does not use the session up: retry it while the session lives.
- **Production store:** give the Digio adapter `pulls: new PgDigilockerPullStore({ kernel, audit, context: (tenantId) => <your KYC service context for the tenant> })`, so a retry on another instance finds the first pull (the default is an in-memory store of the adapter instance). The table comes with the `connectors` migration `0010_kyc_digilocker_pull.sql`; run your migrations. Call `purgeExpired(tenantId)` from a daily job, as for the idempotency records.
- **Tests:** `FakeKyc` starts sessions that stay incomplete until `fake.completeDigilocker(consentSession)`; `kycContractCases` gains the start, evidence and retry cases, and `KycFixtures.digilockerReturnUrl` (optional, default `DIGILOCKER_CONTRACT_RETURN_URL`) names a return address your adapter allows.
- **Udofin:** `DigilockerConsentPort` can call `startDigilocker` and pass its idempotency key to `digilockerPull`; record `signatureValid: null` as not reported (UDF-D-151). The Digio adapter stays off until the sandbox confirms its DigiLocker request and gateway address.

## 7cr. Aadhaar OTP e-KYC for a notified RE (PR-UDF-041; R1-D-194)

From the next release (`contracts`, `fakes`, `testing` and `connectors` minors; versions in the STATUS release record), the KYC port can run Aadhaar OTP e-KYC through the adapter's KUA, for a reporting entity notified under PML Act s.11A only.

- **Off unless you say so:** build the adapter with `notifiedEntity: true` (`new DigioKyc({ …, notifiedEntity: true })`, the same on `IdfyKyc` and `FakeKyc`). Without it every call is refused `IPB-PORT-001` `meta.reason: "not_configured"` before anything is sent. Set it only where the RE is notified (KYC Directions 2025 para 23 proviso (i); check the paragraph against the Directions as published). The adapters are also behind their `int.kyc.<vendor>.enabled` flags, off by default.
- **Step one:** `kyc.aadhaarOtpRequest({ uid, uidKind: "AADHAAR" | "VID", consent: { version, textHash, at } }, call)` returns `{ txn, expiresAt }` with the evidence. `uid` is digits only: strip spaces and hyphens first; a malformed number (12 digits, first 2 to 9, Verhoeff; 16 digits with Verhoeff for a VID) is `uid_invalid` before any vendor call. `aadhaarUidValid(uid, kind)` in `contracts` is the same check. Never log the number; the platform does not keep it.
- **Step two:** `kyc.aadhaarOtpVerify({ txn, otp }, call)` returns `{ ekyc, signatureValid, uidLast4 }` with the evidence. `ekyc` is UIDAI's signed e-KYC response, unchanged, in the adapter's STORAGE under the call's tenant, REGULATED, with its SHA-256; `signatureValid` is `null` when the KUA does not report it. A response that carries a full Aadhaar number or VID is not stored and is refused `ekyc_holds_number` (it would belong in your Aadhaar Data Vault).
- **Refusals,** all definite (do not retry the same request): `uid_invalid`, `mobile_not_linked` (ask for another method), `otp_invalid` (ask for the code again), `otp_expired` (expired, used or unknown: request a new OTP), `not_configured`.
- **Retries:** pass `call.idempotencyKey` on `aadhaarOtpVerify`. A retry with the same key, transaction and code within 24 hours gets the first answer (the result, or the `otp_invalid` or `otp_expired` refusal) with no vendor call; the same key with another code or transaction is `IPB-PORT-004` (`idempotency_conflict`). Use a new key for each code the resident types.
- **Production store:** give the adapter `aadhaarOtpVerifies: new PgAadhaarOtpVerifyStore({ kernel, audit, context: (tenantId) => <your KYC service context> })` (default: in memory per instance). The table comes with the `connectors` migration `0011_kyc_aadhaar_otp_verify.sql`; run your migrations and call `purgeExpired(tenantId)` daily. `IdfyKyc` gains `currentTenant` for the tenant it stores under.
- **Routing:** `kycMethodRouter` routes both steps as `aadhaar_otp` (a new `KycMethod`); keep one order for both, so the verify reaches the KUA that sent the OTP.
- **Tests:** `new FakeKyc({ notifiedEntity: true })` sends any well-formed number an OTP that `FAKE_AADHAAR_OTP` verifies (the fixtures' `unlinkedUid` has no mobile; `fake.expireAadhaarOtp(txn)` expires one). `KycFixtures.aadhaarOtp` (optional in the type; `syntheticUid(body)` makes test numbers) drives five new contract cases.
- **Udofin:** `AadhaarOtpEkycPort` can call these with the semantics of its UDF-D-152. The vendor request and response shapes are `[VERIFY]` and built against stubs only; both adapters stay off until the sandboxes confirm them.

## 7cs. One no-Aadhaar rule, a scanner and a test-database sweep (PR-UDF-042; R1-D-195)

From the next release (`contracts`, `testing` and `ai` minors, a `connectors` patch; versions in the STATUS release record), the platform has one rule for what reads as an Aadhaar number or a VID, and the tools to keep them out of your fixtures and test data.

- **The rule:** `findAadhaarLike(text, { letters? })` from `@infrabyx/contracts/aadhaar` returns `{ kind: "AADHAAR" | "VID", start, end, masked }[]`: 12 digits with the first 2 to 9 and a valid Verhoeff digit, or 16 Verhoeff digits, plain or grouped in fours (one space, other whitespace character or hyphen per gap), bounded by a non-digit on both sides (a letter or `+` is a boundary; a longer digit run is never split). `masked` is `XXXX XXXX dddd` (or four groups for a VID); nothing returns more digits. `letters: "join"` reads a letter as part of the run, so a hash or base64 run does not count. `holdsAadhaarLike(text)` is the yes-or-no form; `verhoeffValid` now lives here too (the old imports still work).
- **The AI scrubber** uses it: a 16-digit VID is now tokenised as `AADHAAR`, and twelve digits right after a `+` are no longer missed. Expect a few more `<PII:AADHAAR:n>` tokens, never fewer.
- **The e-KYC check** (§7cr) uses it with `letters: "join"`: a grouped number in the response is now refused `ekyc_holds_number` too.
- **Scan your repository:** `infrabyx-aadhaar-scan <path>...` (in `@infrabyx/testing`'s bin) prints `file:line: KIND masked` and exits 1 on a find, 0 on none, 2 on a usage error. It skips `node_modules`, `.git`, `dist`, symbolic links, binary files and files over 5 MiB (`--max-bytes`), naming each skipped file; `--letters boundary` reads letters as the scrubber does. Add it to CI over your fixtures and recorded responses, as the platform's `pnpm aadhaar:scan` does; it also reads log files.
- **Sweep your test databases:** `startPostgres({ beforeDrop: async (admin) => expect(await scanDatabaseForAadhaar(admin)).toEqual([]) })`. `beforeDrop(admin)` runs in `end()` before the database is dropped; if it throws, the database is still dropped and `end()` rejects with its error. `scanDatabaseForAadhaar(admin, { skip: ["schema.table", "schema.table.column"] })` reads every text-like column of every table as the superuser (test databases only).
- **Udofin:** its own detector script and its `startPostgres` wrapper (UDF-D-153) can give way to `findAadhaarLike`, `infrabyx-aadhaar-scan` and `beforeDrop`.

## 7ct. Bank account checks by mode, keyed retries and who funds a penny drop (PR-UDF-043; R1-D-196)

From the next release (`contracts`, `fakes`, `testing` and `connectors` minors; versions in the STATUS release record), you can ask the KYC port for a verification mode, rely on keyed retries, and read who funds a penny drop with each adapter.

- **Mode:** `kyc.bankAccountVerify({ ifsc, accountNumber, name?, mode? }, call)`, where `mode` is `"pennyless"` or `"penny_drop"`. The answer's `mode` is the mode used. An adapter that cannot honour the mode asked refuses `IPB-PORT-002` with `reason: "mode_unsupported"` before anything is sent; it never quietly uses another mode. Without `mode`, the adapter's configured mode is used and reported, so you can require pennyless for an RE by asking for it.
- **The platform's adapters are pennyless only:** `DigioKyc` and `IdfyKyc` now verify bank accounts pennyless (their shapes are `[VERIFY]`, built against stubs; both adapters stay off behind `int.kyc.<vendor>.enabled`) and refuse `penny_drop` `mode_unsupported`, because a penny drop moves money. `kycMethodRouter` routes `bank_account` to the first adapter in its order and moves past one that refuses the mode.
- **Retries:** pass `call.idempotencyKey`. A retry with the same key and request within 24 hours gets the first answer with no vendor call; the same key with another account, IFSC, name or mode is `IPB-PORT-004` (`idempotency_conflict`). An omitted mode counts as the configured one. A keyed penny drop whose first call did not finish is refused `pending_unresolved` rather than sent again: check it with the provider. Reuse a step's key on its retry (as Udofin's UDF-D-154 does) and use a new key for a new account.
- **Production store:** give the adapter `bankAccountVerifies: new PgBankAccountVerifyStore({ kernel, audit, context: (tenantId) => <your KYC service context> })` (default: in memory per instance). The table comes with the `connectors` migration `0012_kyc_bank_account_verify.sql`; run your migrations and call `purgeExpired(tenantId)` daily.
- **Funding:** `kycAdapterFunding(adapter)` (or `KYC_ADAPTER_FUNDING`) from `@infrabyx/contracts/ports` returns `{ pennyDrop: "provider" | "tenant" | "unknown", source }`. Digio and IDfy are `unknown` until the provider's documentation and your agreement with it confirm who funds the credit; record what you confirm in your LSP agreement. The platform moves no money.
- **Statuses** are unchanged: `valid`, `invalid`, `closed`, `not_found` (`BANK_ACCOUNT_STATUSES`). No field of an answer carries the account number or an Aadhaar-like number.
- **Tests:** `new FakeKyc({ bankAccountModes, bankAccountMode })` honours both modes by default (pennyless when none is asked) and counts `bankAccountVendorCalls`; nothing is credited. `KycFixtures.bankAccount` (optional in the type) drives four new contract cases; keep test account numbers non-Aadhaar-like (for example a leading 0), or the sweep will flag them.

## 7cu. Liveness by mode, the threshold applied, keyed retries and what the vendor keeps (PR-UDF-044; R1-D-197)

From the next release (`contracts`, `fakes`, `testing` and `connectors` minors; versions in the STATUS release record), you can ask the KYC port for a liveness mode, read the threshold each score was judged against, rely on keyed retries for both scoring methods, and read whether each vendor keeps a face template.

- **Mode:** `kyc.livenessCheck({ frames, mode? }, call)`, where `mode` is `"passive"`, `"active_gesture"` or `"active_voice"`. The answer's `mode` is the mode used. An adapter that cannot honour the mode asked refuses `IPB-PORT-002` with `reason: "mode_unsupported"` before anything is sent; it never quietly uses another mode. Without `mode`, the adapter's configured mode is used and reported, so ask for the mode your RE requires (a non-blink check) rather than relying on configuration.
- **What the platform's adapters do:** `IdfyKyc` honours `passive` only (IDfy's photo liveness; `[VERIFY]` against its sandbox) and refuses an active mode; `DigioKyc` has no liveness or face-match path (both `unsupported`). `kycMethodRouter` sends `liveness` to the first adapter in its order and moves past one that refuses the mode, so an active check goes to an adapter that offers one, or is refused.
- **Threshold and score:** every `ScoreResult` from `livenessCheck` or `faceMatch` carries `threshold` (the pass mark applied; set with `IdfyKyc({ livenessThreshold, faceMatchThreshold })`, 0.8 by default, each from 0 to 1) and `passed` (`score >= threshold`). `score` is always a finite number from 0 to 1 (`kycScoreValid`); a vendor score off its known scale is refused `IPB-PORT-003` (`reason: "score_out_of_range"`), never clamped. If IDfy's sandbox reports 0 to 100, build the adapter with `scoreScale: 100`.
- **Retries:** pass `call.idempotencyKey` (for example the step's key plus `.liveness` and `.face`, as Udofin's UDF-D-155 does). A retry with the same key and request within 24 hours gets the first answer with no vendor call; the same key with other frames, another mode or other images is `IPB-PORT-004` (`idempotency_conflict`). An omitted mode counts as the configured one, frames count in order, and a key is scoped to its method. A call that failed at the vendor is asked again on its retry. With a key, the router does not move the check to another adapter when one is unavailable: retry later.
- **Production store:** give the adapter `scoreChecks: new PgKycScoreCheckStore({ kernel, audit, context: (tenantId) => <your KYC service context> })` (default: in memory per instance). The table comes with the `connectors` migration `0013_kyc_score_check.sql`; run your migrations and call `purgeExpired(tenantId)` daily. It keeps no image, template, embedding or file reference in clear, only the key's hash, a keyed binding and the answer.
- **What the vendor keeps:** `kycAdapterRetention(adapter)` (or `KYC_ADAPTER_RETENTION`) from `@infrabyx/contracts/ports` returns `{ template: "none" | "kept" | "unknown", source }`. Digio and IDfy are `unknown` until each vendor gives a written statement; record what you obtain in your own records. The statement changes nothing that is sent or kept.
- **Tests:** `new FakeKyc({ livenessModes, livenessMode, livenessThreshold, faceMatchThreshold })` honours every mode by default (`passive` when none is asked), counts `livenessVendorCalls` and `faceMatchVendorCalls`, and `offScaleNext()` makes its next score off the scale. `KycFixtures.scores` (optional in the type) drives seven new contract cases.

## 7cv. The RE-hosted V-CIP launcher and its signed hand-off (PR-UDF-045; R1-D-198)

From the next release (`contracts`, `fakes`, `testing` and `connectors` minors; versions in the STATUS release record), an LSP can hand a customer to the RE's V-CIP without hosting any V-CIP component, and V-CIP manifests carry reason codes and the liveness mode.

- **As the LSP:** build a `VcipHandoffContext` (`tenantId`, `reId`, `lspId`, `customerRef`, `journeyId`, `issuedAt`, `expiresAt` at most 15 minutes later, and a fresh `nonce` of 22 to 64 base64url characters; ids and times only, never a name or a number), sign it with `signRegulatedMessage({ event: context, kid, sign })` from `@infrabyx/crypto` under your KMS key, right before you hand over (the signature must be presented within five minutes), and call `kyc.launchVcip({ context, jws }, { tenantId })`. Send the customer to the answer's `launchUrl` before `expiresAt`, and keep only `vcipId`. A hand-off is single use: to retry, sign a new context with a new nonce. Refusals are `IPB-PORT-001` with `reason` `handoff_invalid`, `handoff_replayed` or `handoff_expired`.
- **As the RE (on `VcipConductor`):** build it with `handoff: { reId, issuers: { [lspId]: new RegulatedKeyRing([...the LSP's public keys]) }, replay: <a durable, shared ReplayStore>, launchBaseUrl: "https://<your V-CIP page>/" }`. `launchVcip` schedules a session (state `scheduled`, `sessionId` the LSP's journey id) and answers `launchBaseUrl` plus its id. Your official starts it with `startVcip({ …, vcipId })` (the hand-off's tenant and customer only) and then runs the call as before (`assess`, now with an optional liveness `mode`, then `complete` or `drop`). A session no official starts before the hand-off lapses reads `expired` (`launch_expired`).
- **What the platform's adapters do:** `DigioKyc` and `IdfyKyc` refuse `launchVcip` `unsupported` (no RE-hosted launcher is known at either, `[VERIFY]`); `kycMethodRouter` routes it under `vcip` and never moves a launch to another adapter.
- **Reading the session:** `kyc.vcipStatus(vcipId, { tenantId })` now takes the call; another tenant's session is not found. Read `reasonCode` (one of `VCIP_REASON_CODES`) for why a session was rejected, dropped or expired, and `liveness.mode` for the mode used. The old free-text `reason` is deprecated: never show it to anyone. On the conductor, pass `reasonCode` to `complete` and `drop` (defaults `official_rejected` and `connection_lost`); a rejection reason holding an identity number is refused `reason_unsafe`.
- **Tests:** `FakeKyc` takes hand-offs signed with `signFakeVcipHandoff(fakeVcipHandoffContext())` (a development key, `FAKE_VCIP_HANDOFF`) or, with `new FakeKyc({ vcipHandoff: { reId, issuers, replay, launchHosts } })`, your own; it counts `vcipLaunchVendorCalls`. `KycFixtures.vcipLaunch` (optional in the type) drives three new contract cases.

## 7cw. V-CIP webhooks verified without a vendor call (PR-UDF-046; R1-D-199)

From the next release (`contracts`, `crypto`, `fakes`, `testing` and `connectors` minors; versions in the STATUS release record), a V-CIP webhook can be verified cheaply, recorded and acknowledged, and read back later from the queue.

- **In the webhook handler:** call `kyc.verifyWebhook(rawBody, headers)` with the raw request bytes (at most 64 KiB; refuse a larger body at the gateway too) and the request headers. On `IPB-API-018` (`reason` one of `body_too_large`, `signature_invalid`, `timestamp_stale`, `event_replayed`) answer 401 and log the label; never log the body. On success the receipt is `{ eventId, vcipId, receivedAt }` only: record `eventId` in your module inbox (`PgInbox.firstSeen`), enqueue `vcipId` on QUEUE_PORT, and answer 2xx within 2 s (IPB-10-27). A verified event that names no session is `IPB-PORT-001` `malformed_event`: acknowledge it and drop it.
- **In the queue worker:** read the session with `kyc.vcipStatus(vcipId, { tenantId })` and act on that, never on the event's own claims. A provider's retry of an event verifies again (same `eventId`, new timestamp); the inbox has it already, so skip it. `handleWebhook` still works and now verifies first, then reads back in the request.
- **What the platform's adapters do:** the platform verifies Standard Webhooks only (`webhook-id`, `webhook-timestamp`, `webhook-signature` with `v1` HMAC-SHA-256, five minutes). `DigioKyc` and `IdfyKyc` refuse `verifyWebhook` `unsupported` until each provider's V-CIP webhook scheme is known (`[VERIFY]`); RFC 9421 is not offered yet (#150). For a provider that signs with Standard Webhooks, build the method with `standardWebhookKycVerifier({ adapter, secrets: () => [current, previous], replay: <a durable, shared ReplayStore>, vcipIdOf: (body) => … })` from `@infrabyx/connectors/kyc`, the secrets read from SECRETS. Send each provider's webhooks to its own adapter, not through `kycMethodRouter`.
- **Tests:** `FakeKyc` verifies Standard Webhooks with `FAKE_KYC_WEBHOOK.secret`, or `new FakeKyc({ webhook: { secrets, replay } })`; sign a delivery with `signFakeKycWebhook(body, { id?, at? })`. Its `handleWebhook` now refuses an unsigned event, so sign the bodies your tests post. `vcipStatusVendorCalls` counts read-backs. `KycFixtures.webhook` (optional in the type) drives two new contract cases.

## 7cx. The approvals a checker may check, paged (PR-UDF-047; R1-D-200)

From the next release (`tenancy` minor; versions in the STATUS release record), a checker can find the requests they may decide without being given an id.

- **Listing:** `engine.listCheckable(ctx, { limit?, cursor? })` answers `{ items, nextCursor }`: the tenant's pending, unexpired requests that the signed-in principal may decide now, oldest first. A request is left out when the principal made it, has already decided it, or `decide` would refuse them its checker rule (the action's checker roles after your tenant's `mc.checker_roles.<action>`, its checker functions, and for a levelled request the open level's roles). An agent gets an empty list.
- **Each item:** `id`, `action`, `summary`, `riskClass`, `makerId`, `createdAt`, `expiresAt`, `currentLevel` (null for a single-level request), `requiredCheckers` and `approvals` (given so far, at every level). It never carries the payload, its digest or data class, or the diff: open the request with `get(ctx, id)` or your own screen to show the change, and decide with `decide` as before (it checks everything again).
- **Paging:** `limit` 1 to 100 (default 25); pass `nextCursor` back as `cursor` until it is null. The cursor is opaque: do not build or change one. A bad cursor or limit throws a `RangeError` before any read: answer it with a 400.
- **Migration:** run `infrabyx-migrate` for `tenancy/0025` (a partial index built concurrently; no table or column, so your export map is unchanged).
- **Work Inbox:** `InboxService` is unchanged and takes no other sources; your checkers' approval items still come from `ApprovalWorkflow`. For a page of requests to check (Udofin's Approvals page), call `listCheckable` directly, and retire any list you keep of your own held decisions.

## 7cy. Bank statement analysis behind a port (PR-UDF-048; R1-D-202)

From the next release (`contracts`, `config`, `fakes`, `testing` and `connectors` minors; versions in the STATUS release record), a product analyses a borrower's bank statements through `STATEMENT_ANALYSIS` instead of calling an analyser itself.

- **Call:** put each statement in STORAGE in the REGULATED class (AA_FIU's payloads already are), then `port.analyse({ subjectRef, inputs: [{ fiType, storageKey, sha256 }], reportPrefix }, { idempotencyKey })`. The inputs and `reportPrefix` must be in one tenant; `subjectRef` is your own reference, never an identity number. The answer is `{ analysisId, state, report?, failureReason?, adapter, method, vendorRef, checkedAt }`: on `COMPLETED`, `report` is a STORAGE reference in the REGULATED class with its SHA-256 (verify it when you read); on `FAILED`, `failureReason` is `unreadable_input`, `unsupported_input` or `vendor_failed`; on `PENDING`, call `status(analysisId, { tenantId })` later. Keep the answer in your own records: the platform keeps its record 24 hours.
- **Retries:** reuse the idempotency key: the same request answers the same analysis with one analyser call; the key with other statements, subject or prefix is `IPB-PORT-004`.
- **Refusals** (`meta.reason`): `residency` (`IPB-PORT-003`: an input outside the REGULATED class, or a `dataClass` other than REGULATED), `input_missing` and `hash_mismatch` (fix the reference or the digest), `adapter_disabled`, `adapter_unconfigured`, `unknown_analysis`, `tenant_mismatch`, `unsupported`. Nothing reached an analyser when any of these is thrown.
- **Adapters:** `platform-statement` (`PlatformStatementAnalyser`, the reference) runs in the platform with no vendor: its report is a checksum summary of the statements (FI type, digest, length, format), not a credit analysis. `http-statement` (`HttpStatementAnalyser`) is a vendor-neutral HTTP client whose shapes are not yet confirmed against any vendor. Both are off (`int.statement_analysis.platform.enabled`, `int.statement_analysis.http.enabled`, and `int.statement_analysis.http.host` for the HTTP host); no analyser is chosen yet (owner question #152), so build against `FakeStatementAnalysis` (a statement holding `FAKE_STATEMENT_ANALYSIS.pendingMarker` answers PENDING until `settle`).
- **Webhooks:** the real adapters refuse `handleWebhook` `unsupported`; poll `status` for a pending analysis. The fake's notifications are signed (`signFakeStatementAnalysisNotification`) and only the state read back is trusted, which is what a real adapter will do once its vendor's scheme is approved.
- **Wiring:** `@infrabyx/connectors/statement-analysis`; give the adapters `PgStatementAnalysisStore` (run `infrabyx-migrate` for `connectors/0014`, `connectors.statement_analysis`) and route the port as `IN`, REGULATED. Your adapter's contract: `statementAnalysisContractCases(fixtures)` from `@infrabyx/testing`.

## 7cz. Your own consent artefact beside the bureau consent receipt (PR-UDF-049; R1-D-203, owner answer #153)

From the next release (`contracts`, `fakes`, `testing` and `connectors` minors; versions in the STATUS release record), a bureau pull can carry your own purpose-consent artefact beside the platform's `cpr_`. `consentRef` itself is unchanged: still the required `cpr_…` string, so nothing you or an outside adapter wrote breaks.

- **Call:** `port.pull({ …, consentRef: "cpr_…", consentArtefact: { kind: "udf.purpose_consent", id: "<your artefact id>" } })`. Without `consentArtefact` a pull works exactly as before. `kind` is a label of one to four dot-separated lower-case segments (3 to 64 characters; `cpr` and `cns` are reserved); `id` is 3 to 128 characters of letters, digits, `.`, `_` and `-`. Use your ledger's own opaque id (a prefixed ULID is ideal), never a mobile, account, Aadhaar, VID or PAN number: a standalone run of 10 or more digits, an Aadhaar-like number or a PAN-shaped run is refused before anything leaves (`CONSENT_ARTEFACT_REFUSALS` lists the labels; `consentArtefactProblem(kind, id)` tells you which).
- **What the platform checks:** the artefact's shape only. It cannot see your ledger, so passing the artefact is your assertion that it is granted, for this purpose and RE, unexpired and not withdrawn: check that first, as you check a `cpr_` with `PurposeConsents` today.
- **Answer:** `BureauReport.consentRef` is your `cpr_` as asked, and `consentArtefact` is your `{ kind, id }` when you passed it. Record both with the pull in your own ledger entry. CIBIL's pull record keeps them side by side; `consentInForce(req)` gives the one an adapter keys by (the artefact when present, else `consentRef`).
- **Implementers:** an adapter outside the platform needs no change to keep working; to support artefacts, keep and echo `consentArtefact` with `consentEcho(req)` and run `creditBureauContractCases` again (it covers calls with and without an artefact and the refusals; `contractConsentArtefact` and `malformedConsentArtefacts` are exported for your own tests).

## 7da. The AA consent's FIU check, approval link and your own consent artefact (PR-UDF-050; R1-D-204)

From the next release (`contracts`, `fakes`, `testing` and `connectors` minors; versions in the STATUS release record), an AA consent request can name the FIU it is for, the consent answers the AA's approval page, and your own purpose-consent artefact can go beside the `cpr_`.

- **FIU:** pass `fiuId` (your RE's FIU id as registered in the AA ecosystem) in `requestConsent`. The consent answers `fiuId` as the AA reports it. If the AA reports another FIU, or none, the call is refused `IPB-PORT-001` with `meta.reason: "fiu_mismatch"` and nothing is kept or returned: do not retry with the same RE, raise it with the AA. A consent you asked with a FIU is checked again on every `consentStatus`, `revoke`, `fetch` and notification, with the same refusal. Without `fiuId` nothing is compared (as before), so always pass it.
- **Approval link:** while the consent is PENDING, `approvalUrl` is the AA's page where the customer approves it (`https:`, on the adapter's approval hosts; an AA's UUIDs in it are accepted whatever their hex digits, an all-digit last group included, while any other 12-digit run is refused); it is absent in every other state. Send the customer there and do not log it or put it in an event. With Setu, list the host Setu's sandbox shows for its links in the adapter's `approvalHosts` if it is not `fiu.setu.co` or `fiu-sandbox.setu.co` (still to be confirmed); a link elsewhere is refused `approval_url_not_allowed` before anything is kept. Replace calls to the deprecated `SetuAccountAggregator.approvalUrl(consentId)` (§7w) with the consent's `approvalUrl`.
- **Consent reference:** `consentRef` is unchanged (the required `cpr_`); pass your own artefact as `consentArtefact: { kind, id }` as in §7cz (the same rules and refusals). Neither is sent to the AA.
- **Testing:** `FakeAccountAggregator({ fiuId, approvalHost })` reports its own FIU (`fake-fiu` by default), so a request naming another is refused; `reportFiu(consentId, fiuId)` plays the AA reporting another FIU later. Your adapter's contract: `accountAggregatorContractCases(fixtures)`, with `fiuId` (and, for a stub, `reportFiu`) in the fixtures.

## 7db. Snooze, ordering and the by-record list in the Work Inbox (PR-LDC-46; R1-D-206)

From the next `workflow` minor (version in the STATUS release record; migration `workflow/0005_inbox_snooze.sql`, applied by `infrabyx-migrate`), the Work Inbox snoozes an item for one person, orders by due time or severity, and lists one module or record. Remove your own inbox overlay.

- **Snooze:** `inbox.snooze(ctx, itemId, until)` hides the item from the caller only, until `until` (a `Date`, in the future, at most `INBOX_SNOOZE_MAX_DAYS` = 30 days ahead, and no later than the item's `dueAt`, else `RangeError`). Other holders of a role item still see it. The caller must see the item (`NotFoundError` otherwise, as `markRead`). An escalated item, an escalation and an item past its due time are refused `ConflictError`. Snoozing again replaces the time; `inbox.unsnooze(ctx, itemId)` clears it. Map `RangeError` to 400, `ConflictError` to 409, `NotFoundError` to 404.
- **Reappearing:** nothing to schedule. Reads compare the time with the clock, so the item is back once its time passes, and once it is escalated or falls due even before that. `InboxItem.snoozedUntil` is the caller's active snooze (null when none).
- **Reads:** `list(ctx, { productModule, recordRef, orderBy, snoozed })`: `orderBy` is `newest` (default, as before), `due` (soonest due first, none last, then severity) or `severity` (critical first, then due time); `snoozed` is `exclude` (default), `include` or `only` (a "Snoozed" tab). `badgeCount` leaves the caller's snoozed items out.
- **Audit:** `inbox.item.snooze` and `inbox.item.unsnooze` ledger entries, in the same transaction.

## 7dc. Layout and formula cells in `toXlsx` (PR-LDC-52; R1-D-207)

From the next `export` minor (version in the STATUS release record; no migration, no setting), `toXlsx` lays a register out the way your own ExcelJS code did. Remove that code; nothing changes for a workbook that uses none of it (the bytes are the same).

- **Freeze and filter:** `freezeColumns: n` keeps the first n columns in view beside the frozen header row; `autoFilter: true` adds filter buttons over the header and data rows.
- **Grouping and fills:** `rowLayout[i] = { outlineLevel, fill }` for data row i (0 is the row under the header; levels 0 to 7), `outlineSummary: "above"` when the group's summary row is above it; `headerFill` and a column's `fill` take six hex digits (`"FFF2CC"`), and a row fill wins over a column fill. Dates keep their format when filled.
- **Printing:** `page: { paper: "A4", orientation: "landscape", fitToWidth: true, repeatHeader: true, printArea: true }` (`printArea` may also be a range such as `"A1:F200"`).
- **Conditional formats:** `conditionalFormats: [{ column: "due", when: { op: "lt", value: { today: 0 } }, style: { fill: "F8CBAD", bold: true }, wholeRow: true }]`. `column` is a key or header; comparisons take a value of the column's type (a number, a `yyyy-mm-dd` date or `{ today: n }`, text, a boolean); also `between`, `notBetween`, `containsText`, `blank`, `notBlank`. There is no free expression: if a rule you need is missing, raise a platform request.
- **Formulas:** put `xlsxFormula("SUM(D2:D200)", { result: 1234 })` in a cell (no leading `=`). Never build the formula text from user input without quoting it yourself; external references, any `|` outside a string literal (DDE), and `WEBSERVICE`, `IMAGE`, `HYPERLINK`, `INFO`, `CELL` and the other `XLSX_BLOCKED_FUNCTIONS` are refused `formula_invalid`. Formula text is yours alone: user text goes in ordinary cells, where the writer's formula-injection protection stays on. A string such as `"=SUM(A1)"` from your data is still written as text with a leading apostrophe.
- **Refusals:** `OfficeExportError` with `layout_invalid`, `conditional_format_invalid` or `formula_invalid` (and `cell_invalid` for a cached result of the wrong type).

## 7dd. glob and minimatch on their fixed majors (PR-FBX-50; R1-D-216)

The platform's own tree is clear of GHSA-3g3m-2fjr-6pw4 (glob) and GHSA-g3hv-75wg-m249 (minimatch) from the next release, through three `pnpm` overrides; the published `@infrabyx/*` packages keep their dependency ranges, so **your lockfile resolves the old majors until you add the same overrides** (overrides are not inherited from a dependency). In your `pnpm-workspace.yaml`:

```yaml
overrides:
  unleash-client>make-fetch-happen: ^16.0.1
  archiver-utils>glob: ^14.0.3
  "minimatch@>=7.0.0 <11.0.1": ^11.0.8
```

- `make-fetch-happen` 16 is the same HTTP client on `cacache` 21, whose glob is 14; the FEATURE_FLAG `unleash` contract leg passes on it. `archiver-utils` (under `testcontainers`, tests only) calls glob's `sync`, which glob 14 still exports for CommonJS.
- Run `pnpm install` and `pnpm audit`; both advisories should be gone. Finbyx can then drop its SEC-08 waiver.
- Each override goes once its parent ships the fixed major (`unleash-client` on `make-fetch-happen` 16, `testcontainers` on `archiver` 8); the STATUS release record says when the platform drops them.
- The same release moves `fast-uri` to 3.1.9 (four advisories, via `ajv`); a lockfile refresh (`pnpm update fast-uri`) does the same for you.

## 7de. The origination contract and the mock lender (PR-UDF-051; R1-D-217)

From the next release (`contracts`, `crypto`, `fakes` and `testing` minors), `@infrabyx/contracts/events` carries the loan journey of Ecosystem Specification §6.2 and §6.3, and `@infrabyx/fakes` a mock lender that plays Finbyx's side of it.

- **`EligibilityCheck` is a synchronous call** (`POST /v1/eligibility-checks`, `EligibilityCheckRequest` and `EligibilityCheckAnswer`), with an `Idempotency-Key` header and a 3 s budget (`ELIGIBILITY_CHECK_BUDGET_MS`); past it, treat the lender as unavailable (`ELIGIBILITY_LENDER_UNAVAILABLE`). There is no event pair (owner question #157).
- **Events, v1:** `ORIGINATION_EVENTS` gives each type, its data schema, the Specification's idempotency fields and its direction. Money is integer paise, rates `apr_bp` (basis points), hashes SHA-256 hex, applicants `applicant_ref` only. `BorrowerAccepted` needs `explanation_acknowledged: true`.
- **Regulated:** `DecisionMade`, `KFSIssued`, `SanctionLetterIssued` and `LoanDisbursed` (`ORIGINATION_REGULATED`) come with a detached JWS (`X-Infrabyx-JWS`); verify each with `verifyRegulatedMessage` against the lender's key ring before you act on it, and store the JWS with the event.
- **Testing:** `new FakeLender()` answers `eligibilityCheck`, takes `submitApplication(ApplicationSubmitted)`, `accept(BorrowerAccepted)`, `coolingOffExit(CoolingOffExitRequested)`, and `disburse(applicationId)`; read what it sent with `outbox()` and verify with `fake.keys`. `script({ decision, infoRequest, latencyMs, outcome })` steers the next calls. Build your own messages with `lspEvent(name, data)` from `@infrabyx/testing`, and run `lenderContractCases()` against any lender client you write.
- **KFS loan amount (R1-D-229):** `KFSIssued` may carry `loan_amount_paise`, the "Loan amount" of the RBI KFS format (Annex A, Part 1) in integer paise (the owner's `loanAmount`; Ecosystem payloads are snake case). It is the loan's amount, not the net disbursed amount (`LoanDisbursed.amount_paise`, less any upfront fees). It is optional: read it when present, never assume it. A fractional, zero or negative value is not a valid message. `FakeLender` sends it, equal to the sanctioned amount.
- **Offer fields (R1-D-231):** an offer (`OriginationOffer`, in `EligibilityCheckAnswer.offers` and `DecisionMade.offers`) may carry `monthly_instalment { amount_paise, frequency }` (`INSTALMENT_FREQUENCIES`), `penal_charges` (at most 20 `{ basis, rate_bp | amount_paise, description }`: exactly one of the rate in basis points or the amount in paise; a penal charge, not penal interest, never capitalised) and `kfs_link { document_id, version? }`. All are optional: show them when present, never assume them.
- **Penal-charge basis:** `basis` is a code; `PENAL_CHARGE_BASES` lists `PER_INSTANCE`, `PER_MONTH_ON_OVERDUE`, `FLAT` and `OTHER` ([VERIFY] against RBI's Penal Charges in Loan Accounts directions), and another code is not refused, so handle an unknown one as `OTHER`.
- **KFS link:** a document reference, never a URL (a value starting `https:`, `storage:` or `www.`, or a `url` beside it, is refused). Fetch the KFS through `GET /v1/documents/{id}` (§7df). `FakeLender` links its sanctioned offer to the KFS it shares right after the decision; its eligibility offer has none.
- **Udofin:** `u21_connector/port.ts` can import these types instead of its local copies.

## 7df. Documents, eSign and eStamp evidence and the execution pack (PR-UDF-053; R1-D-219)

From the next release (`contracts`, `crypto`, `fakes` and `testing` minors), building on §7de:

- **Documents travel by reference** (§6.13): `DocumentShared` (`in.infrabyx.documents.DocumentShared.v1`, `DocumentSharedData`, keyed by `document_id` and `version`) carries the type, `sha256`, retention class, legal hold and a **document JWS**. Verify it with `verifyDocumentJws(jws, { document_id, version, sha256 }, producerKeys)` before you fetch, then check the bytes' SHA-256 against `sha256`. Sign your own with `signDocumentJws` (your KMS key; C-22, `typ: ipb-document+jws`).
- **Fetching:** `GET /v1/documents/{id}` answers `DocumentRetrieval`: an India-hosted `https` URL valid at most 15 minutes, with the hash and JWS. Treat the URL as a secret: never log it or put it in an event.
- **Execution evidence:** `ESignCompleted` and `EStampCompleted` are in `ORIGINATION_EVENTS` (UD → FX, regulated, so `ORIGINATION_REGULATED` now has six). Send each with its detached JWS (`X-Infrabyx-JWS`). `ESignCompleted` needs the ESP transaction id, the certificate summary and the signed hash; a bare "signed" flag is not a valid message.
- **The execution pack:** `ExecutionPackManifest` lists the documents to execute (kind, hash, execution mode, stamp requirement, signers by role), the stamp details, the page of the loan agreement with the KFS summary box, the covenant declaration and the countersignature rule. Until the Specification names a carrier (PR-047), the lender shares it as a document of type `EXECUTION_PACK_MANIFEST` whose bytes are the JCS form of the manifest; parse it with `ExecutionPackManifest.parse(JSON.parse(text))`.
- **Testing:** `const lsp = lspSigner(); const lender = new FakeLender({ lspKeys: lsp.keys })`. After a sanction, `lender.sharedDocuments()` lists the shared documents (`outbox()` is unchanged), `getDocument(id)` and `fetchDocument(url)` serve them, `executionPack(applicationId)` returns the manifest, and `eSignCompleted(event, await lsp.sign(event))` and `eStampCompleted(...)` take your evidence. Run `lenderContractCases({ lsp })` against any lender client you write.
- **Disbursement clause (R1-D-229):** `ExecutionPackManifest` may carry `disbursement_clause: { document_id, page_or_clause_ref, amount_stated_paise }` (the owner's `disbursementClause { documentId, pageOrClauseRef, amountStated }`): the pack document (it must be one of `documents`) and the page or clause (`p.3`, `cl.4.2`; 1–64 characters) that states the amount to be disbursed, in integer paise. Compare it with `LoanDisbursed.amount_paise` before you book the loan. `FakeLender` points it at its loan agreement with the application's amount.
- **Stamp evidence (R1-D-231):** a pack document may carry `stamp_evidence { mode, state, certificate_number, duty_paise, stamped_document_sha256, vendor_ref? }` (`StampEvidence`; `mode` `ESTAMP`, `PAPER` or `FRANKING`). The pack-level `stamp.mode` keeps `E_STAMP`, `PHYSICAL_PAPER` and `FRANKING`; map with `STAMP_EVIDENCE_MODE_OF`. Check `stamped_document_sha256` against the document's `sha256` and the State and duty against the pack's `stamp`.
- **Not stampable:** `not_stampable: true` needs `not_stampable_reason` (1–200 characters); such a document is never `stamp_required` and carries no `stamp_evidence`. `FakeLender` stamps its loan agreement (`ESTAMP`) and marks its KFS not stampable.

## 7dl. Per-lender keys in STORAGE (PR-UDF-058; R1-D-227)

From the next release (`contracts`, `connectors`, `fakes` and `testing` minors), a STORAGE write can name one of its tenant's own keys, so a vault keeps each lender's files under that lender's KMS key, including a key in the lender's own account. Nothing changes for a write that names none.

- **Write:** `storage.put(key, body, { bucketClass: "REGULATED", keyRef: "lender:lnd_01…" })` (also `putWithRetention`, and `presign(key, "put", ttl, { bucketClass, contentType, keyRef })`). A reference is a name, `[a-z0-9][a-z0-9_.:-]{2,63}` (`isValidStorageKeyRef`), never a key id: an ARN, `mrk-…` or UUID is refused. Named keys are allowed in `CONFIDENTIAL` and `REGULATED` (`NAMED_KEY_CLASSES`), and from PR-UDF-066 in `QUARANTINE` (§7dt).
- **Configure** the `s3` adapter with `tenantNamedKmsKeyIds(tenantId, { bucketClass, compartment })`, returning `{ [keyRef]: keyId }` for that location, and optionally `tenantKeyRefPrefixes(tenantId)`, returning `{ [prefix]: keyRef }` (each prefix under `tenant/<tenantId>/`): a write that names no reference takes the longest matching prefix's, and one that names another is refused, so a lender's prefix holds that lender's files only. The reference resolves in the object key's tenant only. No setting is involved.
- **Refusals** (fail closed, never the class key; `meta.reason` reaches the problem response as `reason`): `IPB-PORT-003` for `key_ref_invalid`, `key_ref_class`, `key_ref_prefix_conflict`, `key_ref_changed` (an overwrite must keep the reference, or its absence) and `key_ref_tenant_cmk` (a tenant with its own CMK keeps it on every object, C-17); `IPB-PORT-001` for `key_ref_unknown`, `key_ref_prefix_invalid` and `key_ref_shared` (a named key equal to a class or compartment key, to another reference's key, or in a compartment to the same reference's key elsewhere; one reference may use one key across `CONFIDENTIAL` and `REGULATED`). `minio` refuses any reference with `IPB-PORT-001` `unsupported` (capability `put.keyRef`).
- **Read:** `get` returns `meta.keyRef` (the reference, never the key id), so audit and export can show which key protected a file; `get` and presigned gets work as before. A key that is disabled, scheduled for deletion or no longer granted to the platform answers `IPB-KMS-001` (503) with `reason: "storage_key_unavailable"` for an object under a named key: tell the user the lender's key is unavailable, do not retry blindly (a transient KMS error stays `IPB-PORT-002`, and objects under platform keys fail as before).
- **Uploads:** a presigned upload URL under a named key signs the `x-amz-server-side-encryption-aws-kms-key-id` header (as for a compartment), so the uploader sends `x-amz-server-side-encryption: aws:kms`, that header with the key id, and `x-amz-server-side-encryption-bucket-key-enabled: true`; the reference is signed into the URL.
- **Replication and DR:** `replicateTo` carries the reference, so the target must have the same named key (an AWS multi-Region key or the lender's DR key), or the copy is refused.
- **A lender-controlled key:** the lender creates the key in its own account and grants the platform's STORAGE role `kms:GenerateDataKey` and `kms:Decrypt` on it (key policy or grant); revoking that grant stops reads and writes of that lender's files (after S3's bucket-level data key expires, as S3 Bucket Keys stay on). Revocation also makes retained files unreadable while Object Lock still keeps them: agree that in the lender contract. Creating keys or grants in an environment is your production configuration. **Testing:** `new MemoryStorage(undefined, { keyRefs: (tenantId) => [...], keyRefPrefixes })`; with no `keyRefs`, every reference is unknown.
- **Bucket Key switch (R1-D-229, #165 (3)):** a value of `tenantNamedKmsKeyIds` may also be `{ keyId, bucketKey: false }` (the string form is unchanged and keeps S3 Bucket Keys on, the default). With `bucketKey: false`, `put`, `putWithRetention` and presigned uploads under that reference send `x-amz-server-side-encryption-bucket-key-enabled: false` (an uploader sends that header with `false`), so revoking the lender's grant stops access at once and CloudTrail records each object's KMS call. The cost: every object read and write then makes its own KMS request, a recurring KMS charge that grows with traffic. Decide it per lender, with that lender's key policy; leave it on otherwise.

## 7dg. The GRC port and the §6.15 events (PR-FBX-51; R1-D-220)

From the next release (`contracts`, `config`, `connectors`, `fakes` and `testing` minors), a product reports to its GRC system of record (LawDocsComply, Finbyx's embedded module, or a regulated entity's own tool) through one port on the Ecosystem Specification §9.2 generic connector contract.

- **Events, v1** (`@infrabyx/contracts/events`): `ControlTestResultPublished`, `ComplianceIssueRaised`, `ReturnStatusUpdated`, `PolicyAttested` and `SecurityIncidentNotified`, listed with `EvidenceSubmitted` and `ObligationPublished` in `GRC_EVENTS` (type, schema, the Specification's idempotency fields; `grcIdempotencyKey`). People travel as `user_ref` or an owner role code, samples as masked ids (`ln_XXXXXXXX4821`), evidence as a `storage:` key or https URI with its SHA-256. Every schema refuses an Aadhaar-like number or a PAN anywhere in the data. Severity is `SEV1` (most severe) to `SEV4`, as for `ProviderIncident`. Send OH13 its incident copy with `securityIncidentClockCopy(data)`.
- **The port** (`GrcPort`, `@infrabyx/contracts/ports`): `listObligations({ updatedSince, cursor, limit })` returns pages of obligations (references, `text_sha256`, dates; never the text); follow `nextCursor` until it is absent, with the same query. `publishControlTestResult`, `submitEvidence`, `raiseIssue`, `notifyIncident`, `updateReturnStatus` and `recordPolicyAttestation` take the event data and answer a `GrcReceipt` (the GRC system's `ref`). Each POST is keyed by your `call.idempotencyKey` or, if you pass none, the event's own key, so a resend is safe; the key with a changed body is refused `IPB-PORT-004`. Send incident updates in `update_seq` order: a lower one is refused `out_of_order`. Calls above CONFIDENTIAL are refused.
- **Adapter:** `@infrabyx/connectors/grc` `GenericGrc` (`generic-grc`), off until `int.grc.generic.enabled` is true and `int.grc.generic.host` names the GRC system (India-resident); its token comes from SECRETS (`secrets/<env>/grc/generic/token`). Its REST paths and answers beyond what §9.2 fixes are stub-shaped until the first counterparty's sandbox confirms them (owner question #159), so keep it off outside development until then.
- **CERT-In fields (R1-D-229, #159 (a)):** `SecurityIncidentNotified` may carry `cert_in_category` (`CERT_IN_INCIDENT_CATEGORIES`: codes for the incident types of Annexure I of the CERT-In Directions of 28 April 2022 under IT Act s.70B(6), with `OTHER`; the list is marked `[VERIFY: current Annexure list]`) and `cert_in_report_by` (RFC 3339). `certInReportBy(noticedAt)` gives noticed + 6 h; a `cert_in_report_by` later than `detected_at` + 6 h is refused. Both are clock fields with no personal data and travel in `securityIncidentClockCopy`.
- **Before staging (R1-D-229):** the `generic-grc` bearer token is acceptable only while the adapter is off and unproven. The §9.2 mTLS-bound client credentials are a blocking condition before any connection from staging or above; do not enable `int.grc.generic.enabled` there until the platform ships them.
- **Testing:** `new FakeGrc()` (`@infrabyx/fakes`) holds what you send (`records`, `accepted`) and serves seeded obligations (`seedObligations`); `grcContractCases()`, `grcSamples` and `grcObligations()` from `@infrabyx/testing` check any GRC client you write.
- **Finbyx:** replace the product-local shim with the port; keep the evidence in your own STORAGE and send only its reference and hash.

## 7dh. Staff and RE-administrator notifications (PR-UDF-052; R1-D-222)

From the next release (`contracts` and `notify` minors; no migration, no setting), NOTIFY reaches staff by role in a tenant: "the RE's admins", a named function such as the compliance officer, or your operations team.

- **Declare a staff class** in your notify catalogue: `audience: staff`, channels `inapp` and `email` only, `variables` (required) and `subject_variables` (the only variables the subject and titles may carry; default none). A staff class is never marketing. Make it `mandatory` only for operational messages people must not switch off (IPB-07-25: they can still be routed with `ntf.org.routing`); otherwise each person's `ntf.user.channels` applies. Digest-first, quiet hours, `kill.msg.*` and suppression apply as for any class.
- **Send by role:** `notify.notifyStaff(ctx, { class, roles: ["ORG_ADMIN"], vars, deepLink, idempotencyKey, exclude? })`, or `enqueueStaff(tx, …)` inside your own transaction (sent by `dispatchDue`). NOTIFY finds the active people (never agents or service accounts) who hold a role in the context's tenant at send time, plus the current holders of a function for `FN:<CODE>`; `exclude` drops the person who acted. Roles may be `ORG_*`, `OPS_*`, your product roles or `FN:<CODE>`; `PLT_*`, `SVC_*` and `AGT_*` are refused. One call never reaches another tenant.
- **No personal data:** variables are references and codes. NOTIFY refuses (`IPB-NTF-007`, 422, with `meta.reason`) an undeclared variable, any value with an e-mail address, a phone number, a PAN, an Aadhaar number or VID, and a subject variable that is not a reference or code (no spaces, no run of 10 or more digits). Your in-app titles for a staff class may use only `subject_variables` (checked when `NotifyService` starts), and so may a tenant's own email subject (checked when the template is saved and at every delivery). Keep your vendor email template's subject to the same variables; put everything else behind the deep link.
- **Nobody holds the role:** the result is `outcome: "no_recipients"` with no delivery; it is recorded and ledgered, and the same key replays it. To fall back (for example to your operations team), send again with a new key.
- **Receipt:** `notify.deliveryReceipt(ctx, notificationId)` gives each recipient's deliveries (state, attempt, adapter, error code, time) and `reached` (any `sent` or `delivered`); vendor reports update the states as before. `send` and `enqueue` refuse a staff class.
- **Addresses:** your `ContactResolver` resolves `usr_…` references to the person's work e-mail at delivery, as for approval reminders; nothing is stored.
- **Your operations team:** give them `OPS_*` roles in your operator tenant and call `notifyStaff` in that tenant's context, carrying only references to the RE's record (owner question #160).

```ts
const r = await notify.notifyStaff(ctx, {
  class: "udf.re_admin.lender_action_needed",
  roles: ["ORG_ADMIN"],
  vars: { application: app.id, count: 3 },
  deepLink: `/applications/${app.id}`,
  idempotencyKey: `udf.re_admin.lender_action_needed:${app.id}`,
  exclude: [{ ref: ctx.principal.id }],
});
if (r.outcome === "no_recipients") await escalateToOperations(app.id);
```

## 7di. Borrower email with attachments and the verified email (PR-UDF-055; R1-D-224)

From the next release (`contracts`, `config`, `connectors`, `notify` and `testing` minors; migrations `notify/0008` and `connectors/0015`, both expand-only), a borrower email can carry stored documents byte-identical, with a receipt, and a signed-in borrower can prove an email address. Both are **off** until you turn them on.

- **Attach documents:** turn on `ntf.email.attachments.enabled` for the tenant, give `NotifyService` your tenant STORAGE (`attachments: { storage }`), and send with `attachments: [{ storageKey, sha256, filename, mediaType }]` (at most 10; PDF, PNG or JPEG; a plain file name whose extension fits the type). The class must be `urgent` and not marketing: attachments go with the immediate email only, never a digest. In-app, SMS, WhatsApp and push carry the deep link as before.
- **What NOTIFY checks at send**, before the vendor: the EMAIL adapter declares `attachments: "native"` (`ses` and `brevo` do; otherwise the email fails `IPB-PORT-001` `unsupported`); each key is in your tenant; the object is `GENERAL` or `PUBLIC_ASSETS`, outside any compartment; its stored type and its first bytes are the declared type; its SHA-256 is the one you sent; 10 MiB together at most. Any failure fails that email (`IPB-PORT-003`) and nothing is sent. The bytes go to the adapter as read, and the adapter checks the SHA-256 again over the bytes it hands to the vendor: no decoding, re-encoding or re-rendering.
- **The receipt:** `deliveryStatus(ctx, notificationId)` gives the email delivery's `state`, `adapter`, `vendorRef` (the vendor's message id) and `attachments: [{ sha256, bytes }]`, in order. Delivery reports (`delivered`, bounces) update the same record. Show the borrower the document's SHA-256 beside the download so the copy can be checked.
- **Loan documents (KFS, sanction letter):** these are `CONFIDENTIAL`, and IPB-01 sends CONFIDENTIAL content by secure link, never inline. They are refused as attachments; send the email with the deep link. The platform setting `ntf.email.attachments.confidential` (off) would allow them only to an EMAIL adapter that is `IN` and carries CONFIDENTIAL, which none does today (owner question #161).
- **The verified email:** turn on `int.identity.customer.email_capture.enabled` (platform, security officer) and pass `emailCapture: await readCustomerEmailCapture((k) => settings.get(ctx, k))` to `KeycloakCustomerIdentity` or `ZitadelCustomerIdentity`. From the signed-in borrower's request, call `startEmailVerification({ tenantId, userId, email, dpopProof })` (the proof is for `signInProofTarget`, as at sign-in, made with the key of the device the borrower is signed in on; any other key is `IPB-IDN-001` `device`); the code goes through your `notifyOtpSender`'s `email` class, so word that template for both sign-in and verification. Then `confirmEmailVerification({ tenantId, userId, challengeId, email, code, dpopProof })` returns `{ email, verifiedAt }` and records it on the account (a later proof replaces it). The sign-in code rules apply: `int.identity.customer.otp.*` tries per code, resend interval, back-off and lockout (`IPB-SEC-019`); a wrong code or another address is `IPB-IDN-001`.
- **Send only to the verified address:** have your `ContactResolver` answer a borrower's `email` with `verifiedEmail(tenantId, userId)` (null means no email). A `PgCustomerAuthStore` needs `connectors/0015`; a store of your own needs `saveVerifiedEmail` and `verifiedEmail`, or the capture is `unsupported`.
- **How long the address is kept (owner answer #161 (3)):** while the account is open, replaced by a later proof. It is **deleted** when the account is closed (`retireLogin`) or on the borrower's erasure request (`eraseVerifiedEmail`), each deletion ledgered without the address (§7do).
- **Testing:** the SES and Brevo stubs record each attachment's `sha256` over the bytes they decoded, so a test can compare it with the stored object's.

## 7dm. No-cache presigned downloads (PR-UDF-060; R1-D-230)

From the next release (`contracts`, `connectors`, `fakes` and `testing` minors; no setting, no migration), `storage.presign(key, "get", ttl)` for an object in `REGULATED` or `CONFIDENTIAL` (`NO_CACHE_PRESIGN_CLASSES`, compartments included) signs S3's response overrides `response-cache-control=no-store, private` and `response-expires=Thu, 01 Jan 1970 00:00:00 GMT`, so S3 and MinIO answer the download with `Cache-Control: no-store, private` and an `Expires` in the past, and iOS, Android webviews and browsers keep no copy of the document. Nothing changes for `GENERAL`, `PUBLIC_ASSETS`, `AUDIT` and `QUARANTINE`, or for upload URLs. The headers follow the bucket the URL reads from, so nothing you pass can drop them; the URL is longer by about 110 characters. S3 has no `Pragma` override: `Cache-Control: no-store` supersedes it for HTTP/1.1 clients, and if a client of yours needs `Pragma: no-cache`, serve the bytes through your own endpoint instead of handing out the URL. Your app's own download code must not copy the file to a cache directory either. `MemoryStorage` puts the same two parameters on its `memory://` URLs, so a test can check them.

## 7dn. Udofin's `udf_ext` v1 fields in the origination contract (PR-UDF-061; R1-D-232)

From the next release (`contracts`, `fakes` and `testing` minors; no setting, no migration), every item of the `udf_ext` v1 list is an optional field of `@infrabyx/contracts/events`, or the new `CoolingOffExitAnswered`. Move each field out of your extension as you adopt the release; a lender that does not send a field is still valid.

| Your extension field                                                                                                  | Now                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Offer `monthly_instalment_paise`                                                                                      | `OriginationOffer.monthly_instalment_paise` (agrees with `monthly_instalment` when both are sent)                                                                            |
| Offer penal charges text and list `{ basis, rate_or_amount, description }`                                            | `penal_charges_text`; `penal_charges[]` with exactly one of `rate_bp` or `amount_paise`                                                                                      |
| Offer `kfs_url` or KFS document ref                                                                                   | `kfs_url` (`https` only) or `kfs_link { document_id, version? }`                                                                                                             |
| Two-character `product_code`                                                                                          | Taken (`PRODUCT_CODE_PATTERN`)                                                                                                                                               |
| `ApplicationSubmitted` chosen offer, request, profile, household, KYC, credit modes, consent purposes                 | `offer_ref`, `product_code`, `request`, `economic_profile`, `household.monthly_household_income_paise` and `is_microfinance`, `kyc`, `credit_data_modes`, `consent_purposes` |
| `BorrowerAccepted` application ref, KFS version and hash, acknowledgement time, device ref                            | `lsp_application_ref`, `kfs_version`, `kfs_sha256`, `acknowledged_at`, `device_ref`                                                                                          |
| `CoolingOffExitRequested` application ref                                                                             | `lsp_application_ref`                                                                                                                                                        |
| The lender's answer to an exit request                                                                                | The new event `CoolingOffExitAnswered` (`in.infrabyx.servicing.CoolingOffExitAnswered.v1`, key `(loan_id, exit_ref)`)                                                        |
| Status text, reason texts                                                                                             | `ApplicationStatusChanged.status_text`; `DecisionMade.reason_texts[]`                                                                                                        |
| KFS issue time, language, document ref, tenor in days, cash flows, charges, cooling-off days, exit terms, Annex items | `KFSIssued.issued_at`, `language`, `document_ref`, `tenor_days`, `cash_flows`, `charges`, `cooling_off_days`, `exit_terms`, `nodal_gro`, `co_lending`, `lsp_recovery_agent`  |
| Sanction letter document ref                                                                                          | `SanctionLetterIssued.document_ref`                                                                                                                                          |
| `LoanDisbursed` application id and time                                                                               | `application_id`, `disbursed_at`                                                                                                                                             |
| Manifest `stampEvidence`, `notStampable`, `disbursementClause`; no-cache presigned GETs                               | Already in 1.40.0 (§7df, §7dm)                                                                                                                                               |

**What to do with them:**

- Show the lender's words (`status_text`, `reason_texts`, `penal_charges_text`, `exit_terms`, `payment_instruction`) as text, never as markup, and say they are the lender's.
- `CoolingOffExitAnswered` is not signed until the Specification lists it (owner question #166; signed from the next minor, §7dp). Take it only from the lender's authenticated channel, show the amount and instruction to the borrower, and never collect the money into an account of your own (CF para 10). The instruction never carries a link.
- `kfs_url` is a link for the borrower's browser. Do not fetch it from your servers; fetch the KFS bytes through `GET /v1/documents/{id}` with `kfs_link` or `document_ref`, and check them against `document_sha256`.
- Send `economic_profile` and the household figures only under the purpose consent that `consent_purposes` names; `device_ref` is your own reference, never an IMEI, advertising id or other device identifier.
- Send `kfs_version` and `kfs_sha256` on acceptance: the lender refuses an acceptance of a KFS other than the one it issued (`kfs_mismatch`).

## 7do. Deleting the verified email at account closure or on erasure (owner answer #161 (3); R1-D-235)

From the next release (`contracts` and `connectors` minors; migration `connectors/0016`, expand-only; no setting), the borrower's verified email (§7di) is deleted when the account closes or the borrower asks for erasure.

- **Run the migration:** `connectors/0016` (with the rest of the platform migrations). It grants `app_rw` DELETE on `connectors.customer_verified_email` only, and adds a trigger that lets a row go only inside the platform's deletion (kernel action `identity.customer.verified_email.delete`). Your own SQL cannot delete the row; call the methods below.
- **Account closure:** nothing new to call. `retireLogin({ tenantId, userId, channel, login })` now deletes the address after forgetting the devices and before the IdP frees the login, ledgered with reason `account_closed`. A retry after an IdP failure is safe.
- **Erasure request:** from your erasure workflow, call `eraseVerifiedEmail({ tenantId, userId, requestRef })` on the customer IDENTITY adapter. `requestRef` is your erasure request's reference (1 to 128 of `[A-Za-z0-9_.:-]`, no personal data). It returns `{ erased }`, false when there was nothing to delete; every call is ledgered with reason `erasure_request` and the reference (`found: false` on a repeat), so the request's handling is on the record. It works with the capture setting off. Erase the borrower's settings (`SettingsService.eraseUser`) and your own copies in the same workflow.
- **A store of your own:** add `deleteVerifiedEmail(tenantId, userId, reason, requestRef?)`. A store with `saveVerifiedEmail` but without it makes `retireLogin` and `eraseVerifiedEmail` refuse with `IPB-PORT-001` `unsupported` before anything changes. A store that keeps no address retires as before.
- **After an erasure** the borrower can prove an address again; that records a fresh row.

## 7dp. The signed execution pack, the v2 document JWS and per-subject envelopes (PR-UDF-061 items 12 to 17; R1-D-236)

From the next release (`contracts`, `crypto`, `fakes` and `testing` minors; no setting, no migration, no environment variable). The owner approved PR-047 (Ecosystem Spec v1.6 proposal) on 20 Nov 2026: products adopt the Specification text when the owner's process publishes it in `docs/ecosystem`, and the signed behaviour below applies from this minor.

**Install:** bump `@infrabyx/contracts`, `@infrabyx/crypto`, `@infrabyx/fakes` and `@infrabyx/testing` to the release's minors together (the mock lender and the contract cases expect the new contracts).

**What changes for a consumer (Udofin):**

- **Two more regulated messages.** `ExecutionPackIssued` and `CoolingOffExitAnswered` are in `REGULATED_MESSAGE_EVENTS`, so `isRegulatedMessage` is true for them: verify `X-Infrabyx-JWS` with `verifyRegulatedMessage` before your `2xx`, store it beside the event (`EcosystemInbox` does both, §7eh; to limit who reads it, §7et; for a generic lender's message you map to the shared schema, keep its signed original beside the mapped event, §7eu), and refuse an unsigned one with `signature-invalid`. `payment_instruction` still carries no link; show it as the lender's words and never collect the money yourself (CF para 10).
- **Take the pack from `ExecutionPackIssued`** (`in.infrabyx.origination.ExecutionPackIssued.v1`, key `(pack_id, version)`; parse with `ExecutionPackIssuedData`). Execute only the latest version, within the KFS validity, and check `kfs_version` and `kfs_sha256` against the KFS your borrower accepted. The interim `EXECUTION_PACK_MANIFEST` document and `ExecutionPackManifest` stay for now, unchanged; move off them, they go in a major.

| Your PR-UDF-061 item (12)                                          | Field of `ExecutionPackIssuedData`                                                                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| The accepted KFS's version and `kfs_sha256`                        | `kfs_version`, `kfs_sha256` (a `KFS` document in the pack has that hash)                                                             |
| `items[].instrument_code`, `enclosure_code`                        | `documents[].instrument_code` (required when executed; never eSign or DSC for `IT_ACT_FIRST_SCHEDULE_INSTRUMENTS`), `enclosure_code` |
| `covenant { business_purpose, declared }`, conditional declaration | `covenant` (strict); `covenant_declaration` present exactly when `declared`, which a business purpose requires                       |
| `enclosure_list { code, clause_ref }`                              | `enclosure_list` (each code furnished by exactly one document's `enclosure_code`)                                                    |
| Per-document `stamp_evidence { channel, certificate_no, … }`       | `documents[].stamp_evidence` (`PackStampEvidence`; `channel` in `STAMP_MODES`; duty paid at least `stated_duty_paise`)               |
| `not_stampable { document_id, reason }`                            | `not_stampable[]` at pack level                                                                                                      |
| Signers as an enum                                                 | `documents[].signers` in `PACK_SIGNER_ROLES`, each once                                                                              |

- **Documents.** `DocumentShared` may carry `language`; `application_id` is on every document of a loan application. Lenders now sign a **v2 document JWS** that also binds `type`, `media_type`, `size_bytes` and `application_id`: keep calling `verifyDocumentJws(jws, data, keys)` with the `DocumentShared` data or the `GET /v1/documents/{id}` answer as they are (both carry the fields), check the downloaded bytes' length against `size_bytes` as well as their hash, and pass `{ requireV2: true }` once your lender signs v2. A producer signs with `signDocumentJwsV2`.
- **`KFSIssued` and `SanctionLetterIssued`** name their file by `document_ref` and `document_version`: fetch that document and check it against `document_sha256`.
- **Envelopes (§3.2).** The `subject` is the aggregate id (`originationSubject(name, data)`; `ORIGINATION_EVENTS[name].subject` names the field, `subjectFallback` the fields used when it is absent) and `seq` counts per subject from 1. The lender's origination events for one application (status changes, info requests, decision, KFS, sanction letter, execution pack) are one stream on `application_id`; `LoanDisbursed` and the cooling-off events are on `loan_id`; `DocumentShared` is on `document_id`. Order, park gaps and replay per `(source, subject)`, never across a producer. Your own outbox puts `ApplicationSubmitted` and `BorrowerAccepted` on your `lsp_application_ref` (send it on `BorrowerAccepted`; without it the subject falls back to `kfs_id`), `ESignCompleted` and `EStampCompleted` on `application_id` (send it; else `document_id`) and `CoolingOffExitRequested` on `loan_id`; `lspEvent` in `@infrabyx/testing` already does.

**Tests against `FakeLender` that change:** its envelopes' `subject` and `seq` (above); its documents are small real PDFs, so a hash is over PDF bytes, not a string; the KFS and the sanction letter are shared after the sanction, while the agreement, terms and conditions, product summary, privacy policy, e-stamp certificate, `ExecutionPackIssued` and the interim manifest follow `BorrowerAccepted` (`executionPack()` is refused `pack_unknown` before it); `CoolingOffExitAnswered` carries a JWS. A request purpose starting `BUSINESS` gets the covenant declared.

## 7dq. Another person, another tenant and `Promise.all` inside `kernel.ambient` (PR-UDF-062; R1-D-237)

From the next `tenancy` minor (no migration, no setting, no type change), three things that `kernel.ambient` refused now work. A call that was accepted before behaves as before.

| Inside `kernel.ambient(ctx, fn, opts)`                               | Before                         | Now                                                                                                                                                                                                                              |
| -------------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kernel.mutate` by another person of the same tenant                 | Refused ("ambient mutation's") | Joins in a savepoint as that person: its own `app.*` settings, so RLS and the ledger see that person, and its ledger entries name them. The handler's settings come back after it, whether it succeeded, threw or failed in SQL. |
| `kernel.read` by another person of the same tenant, with `joinReads` | Its own transaction            | Joins as that person, read-only, as the read role (§7cm)                                                                                                                                                                         |
| `kernel.mutate` or `kernel.read` for another tenant                  | Refused (`mutate`)             | Runs in its own transaction, as if no ambient mutation were open: it commits or rolls back on its own, and neither tenant sees the other's uncommitted rows                                                                      |
| `Promise.all` of joined calls                                        | Refused ("one at a time")      | Queued: they run one at a time, in the order made. A call made inside a running joined call runs at once.                                                                                                                        |

**What to know:**

- Still refused: another person when they or the handler hold a break-glass grant or support access, an external person or a service reader, another scope (platform or tenant), and a role other than the app role. Their own transactions check a grant that a joined call would skip (owner question #169).
- While a joined call runs, the handler's own `tx.query` and `tx.unit` wait for it, so no statement runs under another person's settings.
- Another tenant's call needs a free pool connection: with a pool of one it waits for ever. Never `await` a sibling that was queued after the call doing the waiting; it waits for ever too.
- Do not leave a call or statement running after the joined call that started it has returned: it is refused ("has ended").
- If a joined call's settings cannot be put back (a broken connection), the whole handler fails and rolls back, even if you caught the error.
- **Udofin:** work you kept outside `kernel.ambient` for these three cases can move inside it.

## 7dr. Partner mTLS client certificates and the Standard Webhooks receiver (PR-UDF-064; R1-D-238)

From the next release (a `crypto` minor; no setting, no migration), partner calls authenticated by client certificate and inbound Standard Webhooks are verified the same way in every product.

**Partner mTLS.**

1. **Configure the edge** as `docs/platform/mtls-edge-header.md` §3 says: verify the client certificate, strip any client copy of `X-IPB-Client-Cert`, forward the verified leaf in it (percent-encoded PEM), only on the partner mTLS routes, and make the edge the only way to your partner listener. Check the nginx, ALB or Envoy lines marked [VERIFY] against your edge version.
2. **Read it** in your partner-API guard: `readClientCertificate({ header: req.headers["x-ipb-client-cert"] })` (Envoy: `req.headers["x-forwarded-client-cert"]` with `format: "xfcc"`; your own TLS listener: `{ socket: req.socket }`). On `ok: false` answer `IPB-API-009` (401) and log the `reason` only, never the header.
3. **Authorise on `certificate.x5tS256`**, looked up in your partner registry; never on `subject`. For an RFC 8705 token, compare `cnf["x5t#S256"]` with it. Register a partner's next certificate's `x5tS256` before its rotation.
4. **Optional, defence in depth:** pass `trust: PinnedCaSet.fromPem([partnerCaPem], { intermediates })`, built once at start-up. It accepts only ECDSA P-256 / SHA-256 issuer signatures today; a partner CA that signs with RSA is refused `issuer_algorithm` until the owner answers #170, so leave `trust` out for such a partner and rely on the edge's verification.
5. **Tests:** `mtlsTestAuthority()` from `@infrabyx/crypto/mtls-test` issues throwaway client certificates, and `edgeHeaderValueForTest(pem)` makes the header value.

**Standard Webhooks.** For a sender that signs with Standard Webhooks v1 (`webhook-id`, `webhook-timestamp`, `webhook-signature`), use one receiver per endpoint:

```ts
const receiver = new StandardWebhookReceiver({
  name: "partner-events",
  secrets: () => secrets.read("partner-events/webhook"), // current and, during a rotation, previous whsec_
  replay: redisReplayStore, // RedisReplayStore.fromUrl(…) from @infrabyx/connectors/identity
});
const r = await receiver.receive(rawBody, req.headers); // the raw bytes, before JSON parsing
if (!r.ok) return reply.status(401).send(); // log r.reason only
// then: inbox.firstSeen(tx, schema, "partner-events", r.id), queue the work and answer 2xx (IPB-10-27)
```

The default replay key is the delivery (id and signed timestamp): a captured delivery sent again is refused `replayed`, while the sender's signed retry verifies, so de-duplicate by `r.id` in your module inbox. A module without an inbox for these events passes `replayKey: "event"`. Use `MemoryReplayStore` only in tests or a single instance.

## 7ds. Checking a lender's key before you use it (PR-UDF-068; R1-D-239)

From the next release (`contracts`, `connectors`, `fakes` and `testing` minors; no setting, no migration), `storage.keyRefStatus?.(tenantId, keyRef, { bucketClass, compartment?, describeKey? })` tells you whether a write naming that reference (§7dl) would resolve, without writing anything. Call it when you onboard a lender and before you accept an upload into that lender's vault.

- **Answer:** `{ status: "resolves" }`, or `{ status: "refused", reason }` with the label the write would be refused with: `key_ref_invalid`, `key_ref_class`, `key_ref_prefix_invalid`, `key_ref_unknown` (also for another tenant's reference), `key_ref_shared` or `key_ref_tenant_cmk`. Labels only: the key id or ARN never appears in the answer or in an error. `key_ref_changed` and `key_ref_prefix_conflict` concern one object and are still checked by the write.
- **Key state:** with `describeKey: true`, the `s3` adapter also reads the key's state with one read-only KMS `DescribeKey`: `Enabled` answers `{ status: "resolves", keyState: "Enabled" }`; any other state (`Disabled`, `PendingDeletion`, …) answers `{ status: "refused", reason: "storage_key_unavailable", keyState }`, the same reason a read or write of that lender's files gets (`IPB-KMS-001`). Show the user that the lender's key is unavailable; do not retry blindly. A key the platform role may not describe also answers `storage_key_unavailable`, so a lender key policy must grant the platform's STORAGE role `kms:DescribeKey` as well as `kms:GenerateDataKey` and `kms:Decrypt` (your production configuration). A throttled or failed KMS call throws `IPB-PORT-002`. Without `describeKey` no KMS call is made: the answer is the configuration alone, and a disabled key still resolves.
- **Errors, not answers:** a tenant other than the caller's, a malformed tenant id or class, or a compartment outside its classes throws `IPB-PORT-003`; a location without a bucket throws `IPB-PORT-001`, as a write would.
- **Adapters:** `minio` declares `keyRefStatus` `unsupported` (`IPB-PORT-001`), since it refuses every named key. `MemoryStorage` resolves the references in its `keyRefs` option and, with `describeKey`, reports `Enabled` or the state its new `keyStates(tenantId, keyRef)` option gives (only the status uses it). The method is optional on `StoragePort`: call it as `storage.keyRefStatus?.(…)`, or require it of your adapter.
- **Ledger:** the check is a read of configuration and is not ledgered; when your product decides something on it (a lender onboarded, an upload refused), ledger that decision in your own transaction. An answer is valid at the moment it is given: a key disabled later still fails the write with `storage_key_unavailable`, so keep that handling.

## 7dt. Named keys in QUARANTINE, and the AV engine's grant (PR-UDF-066; R1-D-240)

From the next release (`contracts`, `connectors` and `testing` minors; no setting, no migration), `NAMED_KEY_CLASSES` includes `QUARANTINE`, so a lender's upload is under the lender's key (§7dl) from its first byte: `storage.put(key, body, { bucketClass: "QUARANTINE", keyRef })`, a presigned upload with `keyRef`, or no `keyRef` under a prefix of your `tenantKeyRefPrefixes` (before this release such a put was refused `key_ref_class`). `AUDIT`, `GENERAL` and `PUBLIC_ASSETS` still refuse a reference; compartments are unchanged.

- **Configure** `tenantNamedKmsKeyIds(tenantId, { bucketClass: "QUARANTINE" })` to return the lender's reference. The same key may serve `QUARANTINE` and the clean class, or you may give the reference a separate key there (one more KMS key per lender, a recurring cost); a named key equal to the `QUARANTINE` class key is refused `key_ref_shared`. `keyRefStatus(tenantId, keyRef, { bucketClass: "QUARANTINE" })` (§7ds) checks it.
- **Promote** a clean upload with `get` then `put` and build the clean write's meta with `promotedObjectMeta(quarantined.meta, { bucketClass: "REGULATED" })`: it carries the reference (and the content type, SHA-256 and tags), so the copy is re-encrypted under that reference's key at the clean location, or refused (`key_ref_unknown` if the reference has no key there, `key_ref_class` for a class without named keys). It never lands under the clean class's key. If you build the meta yourself, keep `keyRef`: outside a prefix map, a put without it is written under the class key. A prefix map that covers both the upload's key and the clean key gives both writes the reference without naming it. Delete the quarantined object afterwards as you do today.
- **The AV engine needs the decrypt grant.** The ClamAV adapter reads the object through STORAGE and streams it to clamd, so the IAM role of the workload that runs the AV adapter (clamd itself never touches S3 or KMS) needs `kms:Decrypt` on every named key used in `QUARANTINE`; if that is your app's own STORAGE role, it already has it. Without the grant, or once a lender revokes or disables its key, the read is `IPB-KMS-001` `storage_key_unavailable` and the scan answers `ERROR` (`unavailable`): the file stays quarantined and is never released.
- **Key policy statement** (your production configuration, in each lender's key policy, alongside the platform STORAGE role's `kms:GenerateDataKey` and `kms:Decrypt`): allow the scanner's role `kms:Decrypt`, with the conditions `kms:ViaService` = `s3.<region>.amazonaws.com` and `kms:EncryptionContext:aws:s3:arn` = the quarantine bucket's ARN (S3 Bucket Keys on, the default) or `StringLike` the bucket ARN followed by `/*` (a reference with `bucketKey: false`). The condition keeps the scanner from decrypting that lender's clean files when the lender uses one key for both classes; give the scanner's role `s3:GetObject` on the quarantine bucket only. The reference OpenTofu modules provision no `QUARANTINE` bucket, scanner role or per-lender key, so nothing there changes: add the statement where you manage the lender's key.
- **Risk:** every workload with that grant can read the lender's uploads while they wait for a scan, and a lender-controlled key means the lender can stop scanning (and so the release) of its own uploads by revoking the grant. Keep the scanning workload separate and its network policy tight (threat model §3.113, §3.164).
- **Testing:** `MemoryStorage` accepts a reference in `QUARANTINE` as in the other named classes; the STORAGE contract case covers the upload and its promotion.

## 7du. Text from a PDF under a revoked lender key (PR-UDF-067; R1-D-241)

From the next release (`connectors` minor, `contracts` patch; no setting, no migration), `PdfTextExtractor.extractText` (adapter `pdf-text`) no longer reports a file whose named lender key is disabled, deleted or no longer granted (§7dl) as a storage outage.

- **Was:** `IPB-PORT-002` (`reason: "unavailable"`) for any STORAGE read failure.
- **Now:** `IPB-KMS-001` (503) with `reason: "storage_key_unavailable"` when the read was refused for that key, and nothing else about the key (no key reference, key id or vendor error). Tell the user the lender's key is unavailable and do not retry blindly, as for a direct `storage.get` (§7dl).
- **Unchanged:** any other read failure is still `IPB-PORT-002` `unavailable` (retry as before); a corrupt, unreadable or encrypted PDF is still `IPB-SEC-010`; the size, time and memory limits `IPB-SEC-013`; an unscanned or swapped file `IPB-SEC-015`.
- **Adopt:** if you mapped `IPB-PORT-002` from `extractText` to a retry, add a case for `IPB-KMS-001` with `reason: "storage_key_unavailable"`. The AV scan of such a file still answers `ERROR` with `reason: "unavailable"` (R1-D-241 (4)).

## 7dv. The no-Aadhaar sweep's gaps closed: named fields, every column, look-alikes by choice (PR-UDF-063; R1-D-242)

From the next release (`contracts` and `testing` minors; no setting, no migration), the sweep of §7cs is stricter by default; nothing is looser unless your product asks.

- **Named fields.** A column or JSON field named like an Aadhaar carrier is a find whenever it holds a value, whatever the value (a checksum is not needed): `aadhaar` or `aadhar`, alone or with `_no`, `_num`, `_number`, `_id`, `_uid`, `_vid`, `_virtual_id`, `_token`, `_card`, `_card_no` or `_card_number`; `uid`, alone or with `_no`, `_num`, `_number` or `_token`; in any case and with any separators (`aadhaarNumber`, `UID_TOKEN`). Not `aadhaar_last_digits`, `uid_kind` or `user_uid`. `isAadhaarFieldName` and `findAadhaarNamedFields(json)` in `@infrabyx/contracts/aadhaar` give you the same check for your own data. The sweep reports it as `kind: "FIELD"`, `masked: "(value withheld)"`, with `field` the JSON key path when it is inside a document. Booleans, nulls, blank strings and empty arrays or objects hold nothing. If you use `uid` for a user id, rename the column or skip it (`skip: ["schema.table.uid"]`); there is no Aadhaar vault token format on the platform to exempt.
- **Every column.** `scanDatabaseForAadhaar` now reads every column of every type of every table (numbers, arrays, `json` as written, `jsonb`, composites, `bytea` as hex and decoded), in batches, and rejects instead of passing: `AadhaarScanEmptyError` when it read no table or no row (`allowEmpty: true` if your suite's database is legitimately empty at the end), `AadhaarScanLimitError` past `maxRows` (default 100 000). Expect new finds where a numeric column holds twelve-digit values. `sweepDatabaseForAadhaar` returns `{ finds, tables, rows }`.
- **UUIDs.** A UUID is blanked only when it stands alone; digits glued to a UUID-shaped string (a letter or digit next to it, or a four-digit group joined to it by one space or hyphen) are read as the rule reads them.
- **The CLI fails closed.** `infrabyx-aadhaar-scan` exits **0** when every file was read and nothing found, **1** on a find, and **2** when nothing is proven: a usage error, no file read at all (empty directories, only `node_modules`/`.git`/`dist`, or every file skipped), or a file that could not be read. Before, an empty scan exited 0 and a read error 1: check your CI step treats 2 as a failure (any non-zero does). `--help` lists the options and codes.
- **Look-alikes, your choice.** By default `+91` and ten digits (`+91dddddddddd`) and digits next to a decimal point (`0.dddddddddddd`, `dddddddddddd.50`) are finds when they pass the Aadhaar check. If your data holds Indian E.164 phone numbers or long decimals, you may let them through: `findAadhaarLike(text, { allow: ["e164_in", "decimal"] })`, the same `allow` on the scan functions and `beforeDrop` sweep, and `--allow e164_in,decimal` on the CLI. Only the ungrouped forms pass; `91dddddddddd` without the `+` is still a find, and an unknown name is refused. The risk is yours: an Aadhaar number written as `+<number>` or next to a `.` is then missed, so allow only what your data needs, record the choice in your decisions log, and keep the default in the scans over fixtures that come from vendors or borrowers.
- **`TestDatabase.end()`** is idempotent: a second call, later or at the same time, returns the first call's promise (rejecting the same way if the hook failed), so `beforeDrop` and the drop run once. An `afterAll(() => db.end())` beside an explicit `end()` is now safe.
- **Udofin:** the request's six items are covered; drop any wrapper that guarded `end()` against a second call.

## 7dw. The fake AA's FI payloads in STORAGE, for statement analysis (PR-UDF-065; R1-D-243)

From the next release (`fakes` and `testing` minors; no setting, no migration), `FakeAccountAggregator.fetch` stores each FI payload the way `setu-aa` does, so you can wire the AA to statement analysis in a fixture environment or a test with no adapter of your own.

- **Share one STORAGE:** `const storage = new MemoryStorage(); const aa = new FakeAccountAggregator({ storage }); const sa = new FakeStatementAnalysis({ storage });`. Each payload is a synthetic ReBIT-shaped JSON object (`fakeFiPayload`) in the `REGULATED` class under `<dataPrefix><ULID>.json` (an IPB-01-27 key), and `payload.sha256` is the SHA-256 of exactly those bytes.
- **Analyse by reference:** pass `inputs: result.payloads.map(({ fiType, storageKey, sha256 }) => ({ fiType, storageKey, sha256 }))` with a `reportPrefix` in the same tenant as the fetch's `dataPrefix`. Never copy the payload's content into your own records or events.
- **Without `storage`** the fake keeps its own `MemoryStorage` (read it as `aa.storage`), so existing tests run unchanged, except a test that matched the old key shape (`<dataPrefix><sessionId>-<fiType>.json`) or the old digest: read the payload from `storage` instead.
- **Your own adapter's tests:** `accountAggregatorContractCases` now checks that every payload key is IPB-01-27's; give `storageOf: (p) => yourStorage` in the fixtures to have each payload read back (REGULATED, bytes matching the SHA-256). `aaStatementAnalysisJoinCases({ storage, dataPrefix, reportPrefix, calls })` runs your STATEMENT_ANALYSIS adapter against the fake AA over the same STORAGE: a tampered or removed payload, one outside `REGULATED` or a key outside IPB-01-27 must be refused before any analyser call.

## 7dx. A step-up for sensitive borrower actions (PR-UDF-056; R1-D-244)

From the next release (`contracts` and `connectors` minors; migration `connectors/0017`, expand-only; no setting), a sensitive borrower action can require a fresh one-time code on the borrower's current device session, and every verified customer request says how strong and how old its authentication is. Nothing changes until you declare a policy.

- **Run the migration:** `connectors/0017` adds `step_up_at` and `step_up_acr` to `connectors.customer_device`. Run it before upgrading; a store of your own needs `recordStepUp(tenantId, deviceId, acr, at)` (without it the step-up refuses `IPB-PORT-001` `unsupported`).
- **Claims:** `verifyRequest` now answers `acr` (`"otp"`) and `auth_time` (epoch seconds) on `VerifiedCustomerClaims`: the later of the device's sign-in and its last step-up. A refresh does not change it. `acr` is the platform's level, not the IdP's value.
- **Declare your policies once, at boot:** `const STEP_UP = customerStepUpPolicies({ "document.original.download": {}, "loan.agreement.view": { maxAgeSeconds: 900 } })`. The default is `{ acr: "otp", maxAgeSeconds: 300 }`; `maxAgeSeconds` is 60 to 3600. A bad name or value throws at start.
- **On the sensitive route:** `const claims = await customer.verifyRequest({ authorization, dpopProof, method, url, fresh: true })` (`fresh` reads the device past the 15 s cache, so a step-up made through another replica counts at once), then `assertCustomerStepUp(claims, STEP_UP["document.original.download"])`. On `IPB-SEC-001` answer `customerStepUpChallenge(e)`: status 401 with `WWW-Authenticate: DPoP error="insufficient_user_authentication", …, acr_values="otp", max_age=300, algs="ES256"`. The refusal names only the level and max age; do not add the session's age to your problem body.
- **Your step-up routes** (keep them outside the step-up check; `assertStepUpReachable` flags `otp` paths): start with `startStepUp({ tenantId, userId: claims.sub, deviceId: claims.deviceId, channel, login, dpopProof })`, where `login` is the borrower's **registered** login (the platform checks it is this account's) and the proof is the app's usual sign-in proof (`signInProofTarget`) by the device key. The borrower gets a six-digit code through NOTIFY. Finish with `confirmStepUp({ tenantId, userId, deviceId, challengeId, code, dpopProof })`, which returns `{ deviceId, acr, authTime }`; then the app retries the action.
- **Refusals:** `IPB-IDN-001` with `meta.reason` `device` (the proof is not by that signed-in device, or it was signed out), `login`, `challenge` (expired, used, another account's or another device's), `code` (wrong), `dpop_*`; `IPB-SEC-019` (the account's sign-in code limits, shared with sign-in: the resend interval, 10 codes per 10 minutes, 5 tries per code, back-off and lockout).
- **Scope:** a step-up holds for that device session only (other devices, and a new sign-in, start from their own sign-in) and for every sensitive action whose max age it meets. The codes are never sign-in codes. No IdP, Keycloak extension or realm change is needed.

## 7dy. Recording paid stamps, and the NSDL eSign shell (PR-UDF-054; R1-D-245)

From the next `contracts`, `config`, `fakes`, `testing` and `connectors` minors (no migration, no environment variable). Four new adapters, **all off by default and `unproven`**; nothing changes for a product that does not switch them on. None buys stamp duty, stamp paper or an e-stamp, and none adds cryptography.

| Adapter        | Port and setting                          | What it does                                                                                                                       |
| -------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `shcil-estamp` | ESTAMP, `int.estamp.shcil.enabled`        | Records an e-stamp you bought through your own SHCIL channel and checks it with SHCIL (number, State and issue date only are sent) |
| `digio-estamp` | ESTAMP, `int.estamp.digio.enabled`        | Records an e-stamp Digio already issued to you, by Digio's id; never orders or affixes one                                         |
| `manual-paper` | ESTAMP, `int.estamp.manual_paper.enabled` | Records physical stamp paper or franking you hold; calls nothing outside                                                           |
| `nsdl-esign`   | ESIGN, `int.esign.nsdl.enabled`           | Keeps Aadhaar eSign envelopes locally; cannot sign yet (the request signature needs the owner's approval, #177)                    |

**Recording a stamp** (`recordCertificate(record, idempotencyKey)`, optional on ESTAMP): `channel` (`E_STAMP`, `FRANKING`, `PHYSICAL_PAPER`), `state` (`MH`), `instrument` (the Stamp Act article), `certificateNumber`, `dutyMinor`, `statedDutyMinor?`, `issuedAt`, `purchaser`, `stampedDocument` (STORAGE key and SHA-256), and for paper and franking `vendorLicence` and `certificateDocumentId` (the scan); `vendorCertificateId` for Digio; `recordedBy` (a user or a service). Then `stampEvidenceOf(certificate)` gives the execution pack's `stamp_evidence` (§7dp).

**What to know:**

- `purchase` on these adapters is refused with `purchase_not_permitted`; buy through your own channel, then record.
- A certificate number is recorded once per State and channel; a second instrument with the same stamp is refused (`certificate_reused`). Give your stamp table a unique index on State, channel and number, implement `StampRecordStore`, and write the record inside your `kernel.mutate`, so the ledger entry is in the same transaction.
- Refusals: `deficient_stamping` (duty below the stated duty), `hash_mismatch` (the stored document changed), `certificate_mismatch`, `certificate_not_found`, `certificate_not_usable` (cancelled), `channel_unsupported`, an agent recorder (`IPB-SEC-004`).
- Vendor shapes are to be confirmed against each sandbox: keep the adapters off until the owner's accounts exist. Whether a manually keyed stamp needs a checker before it enters a pack is the owner's question #177.
- **Udofin:** keep Leegality or Digio for eSign until #177 decides NSDL's request signing.

## 7dz. Checking a PDF's embedded signature locally (PR-UDF-059; C-28, R1-D-246, R1-D-272)

From the next `crypto` minor (no migration, no setting), `@infrabyx/crypto` verifies a PDF's embedded PAdES/CMS signatures without an ESP call. It only verifies; it never signs.

```ts
import { verifyPadesSignatures } from "@infrabyx/crypto";

const result = verifyPadesSignatures(pdfBytes, {
  revocation: { crls, ocsp }, // optional DER you fetched; nothing is fetched for you
  requireTimestamp: true, // optional (default false): refuse a signature without a verified timestamp
});
if (!result.valid) {
  // result.outcome: "invalid" | "incremental_update_after_signature" | "no_signature" | …
}
```

- **Read the bytes yourself** (from STORAGE, after the AV and hash checks you already run). Files up to 32 MiB by default (`maxBytes`, at most 64 MiB) and 16 signatures.
- **`result.valid`** is true only when every signature is valid and one covers the whole file. Per signature you get `outcome` (a fixed label, `PADES_OUTCOMES`), `signer` (subject, serial, issuer, certificate SHA-256), `signedAt` with `timeSource` (`timestamp`, `signing_time_attribute`, `signature_dictionary` or `verification_time`), `timestamp`, `chain`, `chainSha256` (the SHA-256 of each certificate on the path, signer first, CCA root last; null when no path was found), `timestampChainSha256` (the same for the timestamp authority when `timestamp` is `valid`), `revocation` (`good`, `revoked` or `not_checked`) and `algorithm`. Keep `chainSha256` with the signature record as evidence of the path used. Do not log the signer block with document identifiers if your privacy notice does not cover it.
- **Trusted against CCA India (from the `crypto` minor of R1-D-272):** `CCA_INDIA_TRUST` pins the two existing CCA India roots, CCA India 2022 and CCA India 2022 SPL (owner answer #178); the expired 2014 and 2015 SPL roots are not pinned. Only the roots are pinned: the licensed CA's and sub-CA's certificates must be in the signature's CMS certificate set (eSign providers include them), and they are accepted only when the whole path validates to a pinned root (names, signatures, validity at the signing time, `cA` and `keyCertSign` with a keyUsage extension, path length, at most 6 certificates, no unknown critical extension). A file whose CMS lacks an intermediate is `chain_untrusted`. Path building is bounded (16 carried certificates, 32 signature checks), so a hostile file cannot make it slow.
- **`requireTimestamp: true`** refuses a signature without a verified B-T timestamp (none, or an untrusted TSA) with `timestamp_required`. It is checked last: a signature with another fault reports that fault. Without it, an untimestamped signature's time is the signer's own claim (`timeSource` says which time was used); set it where a backdated signature would matter.
- **What you must do:** nothing beyond adopting the minor. Results gain the two fingerprint fields and, only if you set `requireTimestamp`, the `timestamp_required` label (`PADES_OUTCOMES`); if you `switch` over `PadesOutcome` exhaustively, add it.
- **Revocation** is `not_checked` unless you pass CRLs or OCSP responses for every certificate below the root; a listed certificate makes the signature `certificate_revoked`.
- **B-LT and B-LTA files** (a DSS or document timestamp added after signing) report `incremental_update_after_signature` (or `unsupported_subfilter` for the document timestamp); treat them as needing review.
- **Tests:** `@infrabyx/crypto/pades-test` (dev only) gives `padesTestAuthority()`, which signs any classic-xref PDF (for example `pdfFixture`'s) and makes timestamps, CRLs and OCSP responses; pass its `trust` (results then say `trustStore: "custom"`). Never use it outside tests.

## 7ea. PDF/A-2b from `toPdf`, the same bytes on every render (PR-FBX-52; R1-D-248)

From `@infrabyx/export` 1.9 (a minor; no migration, setting or environment variable), `toPdf` can write PDF/A-2b with a tagged structure. It is opt-in: without `pdfa`, every byte is as in 1.8.5.

```ts
const pdf = toPdf(statement, {
  created: statementDate, // a fixed instant: it becomes /CreationDate, /ModDate and the XMP dates
  creator: "Finbyx",
  pdfa: "2b",
  lang: "en-IN", // BCP 47; default "en"
  pdfua: true, // optional: also claim PDF/UA-1
});
```

**What you get:** XMP metadata (PDF/A-2 part 2, conformance B) consistent with /Info; an sRGB output intent (bundled CC0 profile); every font embedded (as before); printable link annotations; and tags for IPB-06-26: /Lang, headings H1 to H6, paragraphs, lists with labels, tables with column headers, links, reading order, and rules and repeated table headers as artifacts. The same blocks, options and `created` give the same bytes in any process, on any day: hash a statutory statement once and re-render it to prove it (master prompt Part 7C AC3.1 step 6). veraPDF 1.30.3 passes the files as PDF/A-2b, and as PDF/UA-1 with `pdfua`.

**What to know:**

- Pass `created` from the statement's own date, never `new Date()`: the bytes, the ids and /ID all follow from it.
- `pdfua: true` needs a title and headings that start at level 1 and skip no level; otherwise `block_invalid`. Write link text that makes sense on its own (the annotation is described by its URL).
- New refusal `pdfa_invalid`: an unknown `pdfa` value, a `lang` that is not a BCP 47 tag, or `pdfua` without `pdfa`. A title or creator with characters XML cannot carry is `block_invalid`.
- The title, creator and language are written twice (/Info and XMP): if you redact metadata, redact both, or keep personal data out of them.
- `renderPdf` passes `pdfa` and `lang` to the in-process path; documents with Indic text still go to DOCGEN (§7ay), whose PDF/A is not byte-deterministic.
- **Adopt** with all `@infrabyx/*` pins moved together. To check your own templates, run the pinned veraPDF image the way `packages/export/src/__tests__/pdfa.int.test.ts` does (`TEST_IMAGES.verapdf`, `withJvmMitigation("verapdf")`, `--flavour 2b`, and `ua1` with `pdfua`).

## 7eb. Calling a partner over mTLS (PR-UDF-069; R1-D-250)

From the next `connectors` and `crypto` minors (no setting, migration or environment variable), one class makes an outbound call to a partner with the platform's client certificate: `PartnerMtlsClient` from `@infrabyx/connectors/egress`. The inbound side is §7dr.

```ts
import { PartnerMtlsClient } from "@infrabyx/connectors/egress";

const lender = new PartnerMtlsClient({
  hosts: ["api.lender.example"], // exact names; no wildcard
  clientCertificateRef: "secret://vault/partners/lender/mtls#certificate", // PEM, leaf first
  clientKeyRef: "secret://vault/partners/lender/mtls#key", // unencrypted P-256 PEM
  resolveSecret: secretsResolver(secretsAdapters), // from @infrabyx/config
  serverCa: lenderServerCaPem, // optional: pin the partner's server CA
});
await lender.checkCredentials(); // at start-up: dates and x5tS256, no partner call

const res = await lender.request({
  method: "POST", // or PUT; nothing else
  url: "https://api.lender.example/v1/disbursement-requests",
  body: JSON.stringify(payload),
  idempotencyKey: requestId, // required; reuse it on a retry
  headers: { authorization: `Bearer ${token}` }, // optional (RFC 8705 token)
  signal, // optional; the 15 s deadline applies as well
});
if (res.status >= 400) /* the partner's answer: decide */ ;
```

**What it enforces:** https on port 443 to the configured hosts; DNS once, every address public, the socket pinned to it, the server certificate verified against the host name (and your pinned CA); TLS 1.2 or later; no redirect followed (any 3xx is `IPB-SEC-018` `redirect`); the answer capped at 1 MiB (`maxResponseBytes`, up to 16 MiB; `IPB-SEC-013`); a body of at most 1 MiB (`maxRequestBytes`). Every refusal is a `PortError` with a fixed `meta.reason`; log the reason, never the URL's query or the body.

**What to know:**

- **The client key must be ECDSA P-256, in SECRETS.** RSA and P-384 keys are refused `key_type`, and a KMS-held key cannot be used (Node's TLS signs with an in-memory key only), until the owner answers #180. Ask the partner to issue the platform's client certificate on a P-256 key, and register its `x5tS256` (from `checkCredentials()`) with the partner.
- **Rotation:** the certificate and key are re-read from SECRETS every 5 minutes (`credentialTtlMs`, up to an hour) and at the certificate's notAfter; call `forgetCredentials()` after a rotation to use the new one at once.
- **Timeouts and aborts** are `IPB-PORT-002` with `reason` `timeout` or `aborted` and `meta.maybeSent`. When `maybeSent` is true the partner may have the request: retry with the same `idempotencyKey`, or reconcile.
- **Record the call** in your module's own kernel mutation (the ledger entry is yours, as for every adapter call), with the partner, the idempotency key and the status; never the body or the certificate.
- **Tests:** run a local `node:https` server with `requestCert: true` and certificates from `mtlsTestAuthority()` (`@infrabyx/crypto/mtls-test`), and pass the test-only `resolve`, `testAllowLoopback` and `testConnectPort` options, as `packages/connectors/src/egress/__tests__/partner-mtls.test.ts` does. Never set those options in a deployment.

## 7ec. ESIGN: the signer's certificate on each record, the fake in STORAGE, multi-document envelopes (PR-UDF-070; R1-D-251)

Minors of `contracts`, `crypto`, `fakes`, `testing` and `connectors`; no migration, setting or environment variable. Nothing changes for a caller that does not read the new fields.

**The signer certificate.** `downloadSigned` records may now carry `signerCertificate`:

```ts
const { signatures } = await esign.downloadSigned(envelopeId);
for (const s of signatures) {
  s.signerCertificate; // { serialNumber, issuer, notBefore, notAfter, sha256, subjectCommonName? } | undefined
}
```

- `leegality` and `digio` read it from the signed PDF's own signatures, so it is the certificate the ESP actually signed with. It is set only when each signature can be tied to one signer for certain (sequential: envelope order; parallel: the ESP's distinct signing times); otherwise it is absent, never guessed. `nsdl-esign` sets nothing until it can sign (#177).
- It names the certificate; it does not say it is trusted. To decide, run `verifyPadesSignatures` on the stored file (its `signer.serial`, `signer.issuer` and `signer.certSha256` equal `serialNumber`, `issuer` and `sha256`).
- `subjectCommonName` is usually the signer's name: keep it with your signing evidence (CONFIDENTIAL, like `signerIp`) and out of logs.
- For a certificate you hold yourself (an ESP response, a PEM file), `signerCertificateSummary(derOrPem)` from `@infrabyx/crypto` gives the same shape; `padesSignerCertificates(pdf)` lists the certificate of each signature in a PDF.

**The fake.** `new FakeEsign({ storage })` (from `@infrabyx/fakes` or `@infrabyx/testing`) reads your document from STORAGE (put it there first, with an IPB-01-27 key; a wrong SHA-256 is refused `hash_mismatch`), signs it with a real PAdES signature per signer, and on the first `downloadSigned` writes the signed PDF and each signer's PEM chain to STORAGE as REGULATED objects under the document's tenant (`certChainRef` is the chain's key). Verify its files with `verifyPadesSignatures(body, { trust: fake.trustStore() })`. Hooks: `signedObjects()`, `failNextDownload()`, `setSignerCertificate(ref, cert)` (a `pades-test` `TestSigner` signs; DER or PEM bytes are only named, to test a mismatch), `decline()`, `signDocument()`. `new FakeEsign()` without storage behaves as before; signing twice for the same signer is now a no-op.

**Multi-document envelopes.** Where an adapter supports them (today only the fake; the vendor adapters refuse `unsupported` until verified, so check `descriptor.capabilities.createMultiDocumentEnvelope`):

```ts
const { envelopeId } = await esign.createMultiDocumentEnvelope!(
  [
    { doc: loanAgreement, fields: [] },
    {
      doc: keyFactStatement,
      fields: [{ signerRef: "usr_b", page: 1, x: 40, y: 60, width: 160, height: 48 }],
    },
  ],
  signers,
  "sequential",
);
const { documents } = await esign.downloadSignedDocuments!(envelopeId); // after `completed`
```

One to ten documents, unique ids and storage keys. **All or nothing:** a signer is `signed` only after signing every document, the envelope completes only when every document is signed by every signer, a decline declines the whole envelope, and nothing downloads before completion (`not_completed`). `getStatus(...).documents` shows each document's progress; `downloadSigned` on several documents is refused `multi_document`.

## 7ed. Why a pack document needs a physical step, and the lender's instructions (PR-UDF-061 item 18; R1-D-252)

From the next `@infrabyx/contracts` minor (no migration, setting or environment variable), each document of an execution pack may carry two optional fields, in both carriers: `ExecutionPackManifest.documents[]` (the interim `DocumentShared` manifest) and `ExecutionPackIssuedData.documents[]` (the signed `ExecutionPackIssued` event).

| Field             | Values                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| `physical_reason` | `REGISTRATION_REQUIRED` or `NOTARISATION_REQUIRED` (`PACK_PHYSICAL_REASONS`)                                       |
| `re_instructions` | The lender's words: plain text, 1 to 1,000 characters (`PACK_RE_INSTRUCTIONS_MAX`), no control characters, no link |

```ts
{
  document_id: "doc_mod_0001",
  kind: "MORTGAGE_DEED",
  execution_mode: "WET_INK", // required with a physical_reason
  physical_reason: "REGISTRATION_REQUIRED",
  re_instructions: "Bring the signed deed and two photo IDs to the Sub-Registrar office on a working day.",
  // … the document's other fields as before
}
```

**What is refused:**

- A `physical_reason` on a document whose `execution_mode` is not `WET_INK` (eSign, DSC or `NONE`), on `documents[i].physical_reason`.
- Any other `physical_reason` value.
- `re_instructions` that are empty, longer than 1,000 characters, carry a control character other than tab or a line break, or contain a link (a URL with a scheme, `www.`, `upi:` or a domain with a path): the same rule as `CoolingOffExitAnswered.payment_instruction` (R1-D-232).

**What to know:**

- Both fields are optional and independent: `re_instructions` may be sent without a `physical_reason`, on any execution mode. A pack valid before stays valid.
- Show `re_instructions` as the lender's words, escaped as text, never as HTML or Markdown; the schema refuses links but not every way of naming a place or a number.
- The mock lender (`@infrabyx/fakes`) sets neither field today.
- **Adopt** with all `@infrabyx/*` pins moved together.

## 7ef. Files over SFTP: the FILE_TRANSFER port (PR-UDF-071; R1-D-254)

From the release that carries PR-UDF-071 (minors of `contracts`, `crypto`, `config`, `fakes`, `testing` and `connectors`; no migration, no environment variable), `@infrabyx/connectors/file-transfer` has an SFTP client behind the FILE_TRANSFER port, for a counterparty's server: a credit information company's submission server (Finbyx's `BureauSubmitter`), a lender's file drop (Udofin), the Ecosystem Spec §3.11 file fallback. It is off and unproven until you use it against the counterparty's test server.

```ts
import { SftpFileTransfer } from "@infrabyx/connectors/file-transfer";

const cic = new SftpFileTransfer({
  enabled: () => settings.get("int.file_transfer.sftp.enabled"),
  allowHosts: () => settings.get("int.file_transfer.sftp.allow_hosts"),
  target: () => ({
    host: "sftp.cic.example.in", // exact host name or IP literal, on the allow-list
    port: 22,
    username: "member0042",
    hostKeySha256: ["SHA256:…"], // from the counterparty, `ssh-keygen -l -E sha256` form; 1 to 4
    clientKeySecret: "secrets/prod/file_transfer/sftp/cic", // OpenSSH ssh-ed25519 private key
  }),
  secrets, // your SECRETS port
});

const sent = await cic.put(`upload/${name}`, bytes, { ifAbsent: true }); // { path, size, sha256 }
const acks = await cic.list("download"); // { entries: [{ name, type, size, modifiedAt }], truncated, skipped }
const ack = await cic.get(`download/${acks.entries[0]!.name}`, { maxBytes: 8 * 1024 * 1024 });
```

**What you configure:** the platform allow-list `int.file_transfer.sftp.allow_hosts` (json, PLATFORM, R4): `[{ "host": "sftp.cic.example.in", "residency": "IN", "attestation": "<your reference>" }]`, one entry per server, residency `IN` only on the strength of the tenant's signed attestation of the server's location (§12.2). Per counterparty, in your own configuration: the target and its host-key pins. In SECRETS: the client key, made with `ssh-keygen -t ed25519 -N ''` (or `generateSshEd25519KeyPair` from `@infrabyx/crypto`), whose public half you register with the counterparty; rotate it yearly (§12.2) by registering the new public key, then swapping the secret.

**What the adapter enforces:** the host on the allow-list and every resolved address public (no private, loopback or metadata address); the host key pinned (no trust on first use; a second pin for rotation); the client key an unencrypted OpenSSH `ssh-ed25519` key, public-key authentication only; curve25519 key exchange, AES-256-GCM or ChaCha20-Poly1305 only; `put` never overwrites (`exists`, `IPB-STOR-003`, even when two workers race) and removes its own half-written file on failure; `get` never reads past `maxBytes` (`too_large`, default 32 MiB, at most 256 MiB); one connection per call, a 120 s deadline, a 15 s handshake timeout and your `signal`. Refusals carry fixed labels only (`FILE_TRANSFER_REFUSALS`): `not_allowed`, `address`, `host_key_mismatch`, `residency`, `client_key`, `auth_failed`, `invalid_path`, `not_found`, `not_a_file`, `exists`, `too_large`, `timeout`, `aborted`, `unavailable`, `dns`, `adapter_disabled`, `adapter_unconfigured`, `data_class`.

**What to know:**

- Paths are relative to the account's home, in segments of `A-Z a-z 0-9 . _ -`; there is no mkdir, rename or delete. A file name in the §3.11 shape comes from `fileExchangeName({ producer, reid, layoutId, major, date, seq, ext })`; check a received manifest (after verifying its C-22 detached JWS) with `checkFileExchangeManifest(manifest, { fileName, sha256, count?, controlTotals? })`.
- The calls are REGULATED by default; `SECRET` is refused. Keep the bytes you send and receive in your STORAGE: the platform keeps nothing.
- A server with only RSA or ECDSA host keys, or without these ciphers, is refused; ask the owner (#184) before widening.
- Tests: `FakeFileTransfer` and `fileTransferContractCases` from `@infrabyx/testing`; `startSftpServer()` runs the pinned OpenSSH image with keys made per run.
- **Adopt** with all `@infrabyx/*` pins moved together; `ssh2` arrives as a dependency of `connectors` (no native build under pnpm 10; do not add it to `onlyBuiltDependencies`).

## 7eg. Telling which application a `LoanDisbursed` is for (PR-UDF-061 finding (i); R1-D-256)

From the next `@infrabyx/contracts` minor (no migration, setting or environment variable), `LoanDisbursedData` takes an optional `lsp_application_ref`: the LSP's own application reference, as on `CoolingOffExitAnswered`.

```ts
{
  loan_id: "ln_0001", // still the envelope subject (R1-D-236)
  utr: "FAKE0123456789AB",
  // … amount, value date, beneficiary, kind, cooling-off end as before
  application_id: "app_0001", // the lender's id (optional, R1-D-232)
  lsp_application_ref: "lspapp_0001", // the LSP's own reference (optional, new)
}
```

**What to know:**

- Neither reference is required by the schema: `application_id` was optional, and requiring it (or one of the two) would refuse a payload valid before. A lender sends one or both; the lender contract cases in `@infrabyx/testing` require at least one, each naming the application.
- **An LSP** matches `lsp_application_ref` against its own application first, else `application_id` against the id the lender gave in `ApplicationStatusChanged`; with neither, it holds the disbursal for review rather than guessing from the amount.
- The mock lender (`@infrabyx/fakes`) sends both.
- **Adopt** with all `@infrabyx/*` pins moved together.

## 7eh. The inbox keeps the verified JWS beside the event (PR-UDF-073; R1-D-257)

From the next `@infrabyx/tenancy` minor (migration `tenancy/0026`; no setting, no environment variable). §7dp says to store a regulated message's `X-Infrabyx-JWS` beside the event; `EcosystemInbox` now does it for you, in the same row and transaction as the event.

```ts
const inbox = new EcosystemInbox({
  kernel,
  audit,
  schema: "lending",
  environment: "live",
  regulated: { keys: lenderKeys, replay: sharedReplayStore }, // RegulatedKeyRing, durable ReplayStore
});
const h = regulatedJwsFromHeaders(req.headers); // refuse !h.ok with signature-invalid (§7dp)
const r = await inbox.receive(ctx, body, { businessKey, jws: h.jws }); // then answer 2xx
// r.jws: the JWS stored with the event
await inbox.drain(ctx, async (tx, event) => keepProof(event.envelope, event.jws));
```

**What you get:**

- `receive(ctx, raw, { jws })` checks the value against the envelope's own limits (one compact detached JWS, at most 1,024 octets, as `X-Infrabyx-JWS`), verifies it with `verifyRegulatedMessage` and your `regulated` keys and replay store, and only then stores the event with it in the new nullable `jws` column. A JWS that fails is refused with IPB-API-018 (`meta.reason` `signature-invalid`, `meta.jws` the reason) and nothing is stored. Without `regulated`, a `jws` is refused rather than stored unverified.
- The handler (`drain`, `sweep`) and `list` get it as `event.jws`; `null` for an event received unsigned.
- A redelivery of a stored event is a `duplicate` whose `r.jws` is the JWS stored at the first receipt: its own fresh JWS must still verify; the very same JWS again (its `jti` already claimed) is a duplicate too, in the same tenant only.
- The column is written once: the database refuses any later change of it, even from null to a value, and any value over 1,024 octets or not in compact detached form.

**What to change:**

1. Run `infrabyx-migrate`: `tenancy/0026` adds the column to every inbox `tenancy.create_ecosystem_inbox` made, and new inboxes get it.
2. Pass the `X-Infrabyx-JWS` value to `receive` instead of calling `verifyRegulatedMessage` yourself first: a JWS you already verified with the same replay store has its `jti` claimed and is refused as `replay`.
3. Keep refusing an unsigned regulated message yourself (`isRegulatedMessage`, `regulatedJwsFromHeaders`); `receive` without `jws` stores the event with none, as before.
4. If you kept the JWS in a table of your own, you can read it from `event.jws` instead; rows received before 0026 have `null` (nothing is backfilled).
5. To limit who reads the stored JWS to named roles, see §7et.

## 7ei. Pack evidence: e-stamp system, not-stampable codes, page and clause, the JWS profile (PR-UDF-075; R1-D-258)

From the next `@infrabyx/contracts` and `@infrabyx/crypto` minors (no migration, setting or environment variable). Every field is optional; a pack valid before stays valid.

| Where                                                  | New                                                                                                                         |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `PackStampEvidence` and the manifest's `StampEvidence` | `estamp_system`: `SHCIL`, `STATE_PORTAL`, `NESL_DDE` or `GRAS` (`ESTAMP_SYSTEMS`), only with an e-stamp                     |
| `ExecutionPackIssuedData.not_stampable[]`              | `reason_code`: `NOT_AN_INSTRUMENT`, `ACKNOWLEDGEMENT` or `OTHER` (`NOT_STAMPABLE_REASON_CODES`); `reason` is still required |
| Manifest item                                          | `not_stampable_reason_code`, the same codes, only with `not_stampable: true`                                                |
| `disbursement_clause` (both carriers)                  | `page` (1 to 2000) and `clause_ref` (`4.2`, `4.2(a)`, no `cl.`), beside the still-required `page_or_clause_ref`             |
| `verifyDocumentJws` with `reportProfile: true`         | the success names `profile: "v1" \| "v2"`; without the option the result is unchanged                                       |

**`page_or_clause_ref` forms** (read by `parsePageOrClauseRef`, case-insensitive): `p.3`, `p 3`, `pg.3`, `page 3`; `cl.4.2`, `cl 4.2(a)`, `clause 4.2`; or both in either order, separated by a space, `,`, `;` or `/` (`p.3 cl.4.2`, `cl.4.2, p.3`). Other text is still accepted and not read. When it is readable, a `page` or `clause_ref` beside it must name the same page or clause, else the pack is refused on `disbursement_clause.page` or `.clause_ref`.

**`certificate_document_id`** names the stamp certificate as a document the lender shared (`DocumentShared`, type `ESTAMP_CERTIFICATE` by convention) **for the same application**: check that its `application_id` is the pack's before you file it. It need not be listed in the pack's `documents`; when it is, it is not stamp-required and carries no stamp evidence. It is never the stamped document (refused).

**Verifying a v2 document JWS from a `DocumentShared` announcement:**

```ts
const data = DocumentSharedData.parse(event.data); // the announcement as it arrived
const r = verifyDocumentJws(data.jws, data, lenderKeys, new Date(event.time), {
  requireV2: true,
  reportProfile: true, // opt-in: the success names the profile
});
if (!r.ok) refuse(r.reason); // malformed, wrong_typ (a v1 JWS), unknown_key, signature_invalid
// r.profile === "v2": type, media_type, size_bytes and application_id are bound as announced
```

Pass the parsed data as it is (it carries the v2 fields; a v2 JWS without `media_type` or `size_bytes` on the event is `malformed`), and the event's `time` so a key rotated since still verifies a document announced while it was valid. Until your lender signs v2 everywhere, drop `requireV2`, keep `reportProfile` and log `r.profile` to see which documents are still v1. After the download, check the bytes' SHA-256 against `sha256` and their length against `size_bytes`.

**What to know:**

- Without `reportProfile` the result is exactly as before (`{ ok: true, kid }`, no `profile` key), so existing tests are unaffected; `DocumentJwsResult` values built by hand still type-check (`profile` is optional there).
- No `physical_marks` list: the pack is issued before execution, so a notary's seal or a registration endorsement does not yet exist; use item 18's `re_instructions` (§7ed) for where the lender wants it (owner question #187).
- The mock lender sends `estamp_system: "SHCIL"`, `reason_code: "NOT_AN_INSTRUMENT"` and `clause_ref: "4.2"`.
- **Adopt** with all `@infrabyx/*` pins moved together.

## 7ej. Executed documents, real files from `FakeDocgen`, and reading a PDF's PDF/A and PDF/UA claim (PR-UDF-077; R1-D-259)

From `@infrabyx/contracts`, `@infrabyx/fakes`, `@infrabyx/testing` and `@infrabyx/export` minors (no migration, setting or environment variable).

**Document type codes.** Spell the shared codes with their constants: `EXECUTED_DOCUMENT_TYPE` (the lender's document as the eSign Service Provider returned it, signatures included), `EXECUTION_EVIDENCE_SUMMARY_TYPE` (the human-readable record of how it was executed; it summarises the signed `ESignCompleted` and `EStampCompleted` events and never replaces them) and `PRIVACY_POLICY_LSP_TYPE` (an LSP's privacy policy; no `application_id`). `SHARED_DOCUMENT_TYPES` lists them with `EXECUTION_PACK_MANIFEST_TYPE`. `type` stays an open code.

**The link from an executed file to the lender's document is `ESignCompleted.signed_sha256`.** Share the executed file as a `DocumentShared` of type `EXECUTED_DOCUMENT` whose `sha256` is the `signed_sha256` of the `ESignCompleted` of the **last** signature (earlier signatures name intermediate files); that signed event's `document_id` is the lender's document. Optionally add `source_document: { document_id, version }` (the lender's document and its version, which `ESignCompleted` does not carry) for filing; an `EXECUTION_EVIDENCE_SUMMARY` names the document it covers the same way. A consumer verifies both signatures, then:

```ts
const problems = executedDocumentMismatches(shared, esign); // [] when they agree
// labels: "type", "sha256", "source_document", "application_id"
```

`source_document` is not signed by the document JWS: treat it as a pointer that must agree, never as proof.

**Real files from `FakeDocgen`.** Pass STORAGE and the renderers (fakes cannot depend on export, so you wire them):

```ts
import { FakeDocgen, FAKE_TEMPLATES, MemoryStorage } from "@infrabyx/testing";
import { toDocx, toPdf } from "@infrabyx/export";

const storage = new MemoryStorage();
const docgen = new FakeDocgen(FAKE_TEMPLATES, { storage, renderers: { pdf: toPdf, docx: toDocx } });
const r = await docgen.render({
  templateId: "kfs",
  data,
  format: "pdfa",
  outputPrefix: "tenant/tnt_a/docs",
});
// r.file.storageKey = tenant/tnt_a/docs/0<25 hex>.pdf; r.file.sha256 = SHA-256 of the stored bytes
```

`pdfa` is PDF/A-2b claiming PDF/UA-1, `pdf` plain PDF, `docx` needs the `docx` renderer, `html` writes the escaped page. The layout is a fake's: the template and version as title and heading, one paragraph per data field in key order (for `renderHtml`, the page's title and block text), with text outside printable ASCII and the rupee sign shown as `?`. The same request gives the same key and bytes. The prefix must be `tenant/<tenant>/<module>` (one module segment). Without the second argument the fake behaves as before. Your own DOCGEN adapter can run `docgenStorageContractCases(storage)` from `@infrabyx/testing`.

**Reading the claim.** `pdfIdentification(bytes)` from `@infrabyx/export` returns what the catalog's XMP metadata claims, for example `{ pdfa: { part: 2, conformance: "B" }, pdfua: { part: 1 } }`; `pdfUaClaimed(bytes)` is `true` when PDF/UA is claimed. It is a claim, not a validation: a file can claim what it does not meet, so gate a statutory acceptance on veraPDF (§7ea), not on this. It reads files up to 64 MiB by default (`maxBytes`; over it `too_large`), follows a catalog in an object stream and FlateDecode metadata, ignores page, image and font metadata, and answers `{}` for anything else, including a damaged file. Read the bytes from STORAGE after your AV and hash checks, as for any upload.

## 7ek. ESIGN: the signed file under the lender's key (PR-UDF-074; R1-D-260)

Minors of `contracts`, `connectors`, `fakes` and `testing`; no migration, setting or environment variable. Nothing changes for a download that names no key.

```ts
const out = await esign.downloadSigned(envelopeId, { keyRef: "lender:lnd_01…" });
(await storage.get(out.storageKey)).meta.keyRef; // "lender:lnd_01…"
// multi-document envelopes: esign.downloadSignedDocuments!(envelopeId, { keyRef })
```

- **What happens:** the adapter writes the ESP's signed PDF to `REGULATED` at `tenant/<tenant of the original>/esign/<ULID>.pdf` with `put(…, { bucketClass: "REGULATED", keyRef })`, so it is under that lender's key from its first byte (§7dl). `leegality`, `digio` and the fake support it; `nsdl-esign` still refuses `downloadSigned`.
- **Fail closed:** a malformed reference is refused `IPB-PORT-003` `key_ref_invalid` before the ESP is called. Any STORAGE refusal fails the download with that error and its `reason` (`key_ref_unknown`, `key_ref_prefix_conflict`, `key_ref_shared`, `key_ref_tenant_cmk`, or `IPB-KMS-001` `storage_key_unavailable` for a disabled or revoked key): nothing is written and nothing falls back to the class key. The envelope stays `completed`, so download again once the key is fixed. Check the key first with `storage.keyRefStatus?.(tenantId, keyRef, { bucketClass: "REGULATED", describeKey: true })` (§7ds) if you want to tell the user before the ESP is called.
- **Or the prefix map (no code change):** yes, a `tenantKeyRefPrefixes` entry `{ "tenant/<lender>/esign/": "lender:<lender>" }` (where your tenant is the lender) already puts every signed file of that tenant under the lender's key, today and without `keyRef`, and a download naming another reference is then refused `key_ref_prefix_conflict`. Use it when every signed file of the tenant belongs under one key. The ESIGN key has no lender segment, so when one tenant holds files for several lenders, name the key on each download instead (or as well: the same reference passes).
- **Not through QUARANTINE:** the signed file is the contracted ESP's answer over its authenticated API, so it goes straight to `REGULATED`, as KYC, bureau, AA and e-stamp files do; the scan of IPB-02-44 is for uploads. If your policy also scans it, run `FileScanPort.scan({ storageKey, sha256 })` on the stored key, or write it to `QUARANTINE` yourself and promote it with `promotedObjectMeta` (§7dt), which keeps the reference (owner question #189).
- **Testing:** `new FakeEsign({ storage })` over `new MemoryStorage(undefined, { keyRefs })` writes the PDF and the chains under the reference (`signedObjects()[i].keyRef`); an unknown reference fails as STORAGE does. The fake writes once, so a second download naming another reference (or none) is refused `key_ref_changed`. `esignFakeStorageCases(storage, { keyRef })` runs the cases.

## 7el. Checking a lender's key in several classes at once (PR-UDF-076; R1-D-261)

Minors of `contracts`, `connectors`, `fakes` and `testing`; no migration or setting. `keyRefStatus` (§7ds) is unchanged.

```ts
const s = await storage.keyRefStatuses?.(tenantId, "lender:lnd_01…", {
  bucketClasses: ["QUARANTINE", "REGULATED"],
  describeKey: true,
});
s?.QUARANTINE; // { status: "resolves", keyState: "Enabled" } | { status: "refused", reason, keyState? }
```

- **One call, one answer per class**, each exactly what `keyRefStatus` would answer for that class: use it when you onboard a lender (the upload class and the clean class) instead of one call per class. One to six distinct classes; a `compartment` applies to each and must be allowed in each. An empty list, a duplicate, an unknown class, another tenant or a bad compartment is `IPB-PORT-003`; a class your adapter has no bucket for is `IPB-PORT-001`.
- **One `DescribeKey` per distinct key:** with `describeKey: true`, the `s3` adapter reads each key once, however many classes use it. A failed read (throttling, network) throws `IPB-PORT-002` for the whole call; retry later.
- **`storage_key_not_described`:** `keyRefStatuses` answers this, status `refused`, when the platform's STORAGE role may not call `kms:DescribeKey` on the lender's key: fix the lender's key policy (your production configuration, §7ds). A disabled, missing or unshared key is still `storage_key_unavailable`. Handle both as "do not use this key now". `keyRefStatus` still answers `storage_key_unavailable` in that case (changing it would be a breaking change); call `keyRefStatuses` with one class if you need to tell them apart.
- **Adapters:** `s3` and `MemoryStorage` provide it; `minio` declares it `unsupported`. It is optional on `StoragePort`, so call it as `storage.keyRefStatuses?.(…)`.
- **Testing:** `new MemoryStorage(undefined, { keyRefs, keyStates, keyStateError })`, where `keyStateError(tenantId, keyRef)` returns `"unavailable"` (the key-state read throws `IPB-PORT-002`) or `"not_described"` (the not-described answer). The built-in STORAGE contract cases include one for `keyRefStatuses`.

## 7em. Recording a refused document-retrieval host (PR-UDF-072; R1-D-262)

> **Superseded in part by §7es (PR-UDF-082; R1-D-279):** every refused host is now recordable. Build the event with `retrievalHostRefusedEventOf` from `@infrabyx/audit` instead of the `if (host) … else log.warn(…)` below, and drop any placeholder host of your own.

From the next release (`contracts` and `audit` minors; migration `audit/0013`; no setting or environment variable), a product that refuses to fetch a partner's document because the retrieval URL (`DocumentRetrieval.url`, §7df) names a host outside its allow-list records the security event `connector.retrieval.host_refused`. The platform has no retrieval client of its own: your fetcher applies the allow-list and records the refusal.

```ts
import { retrievalHostOf, retrievalHostRefusedEvent } from "@infrabyx/contracts/kernel";

const r = DocumentRetrieval.parse(await partner.getDocument(documentId));
if (!allowedHosts.has(new URL(r.url).hostname)) {
  const host = retrievalHostOf(r.url); // bare host: no scheme, credentials, port, path or query
  if (host)
    await securityEvents.record(
      ctx, // your tenant and the principal that made the fetch
      retrievalHostRefusedEvent({
        partner_tenant_id: partnerTenantId,
        document_id: r.document_id,
        version: r.version,
        host,
      }),
    );
  else log.warn({ reason: "retrieval_host_unrecordable", document_id: r.document_id });
  throw new RetrievalRefused("host_refused"); // never fetch, never retry the same answer
}
```

- **The sink:** `PgSecurityEvents` from `@infrabyx/audit`, built on your kernel's pool (its login may `set role svc_security_event`), as for refused reveals (§7cg). It writes in its own short transaction, so the record stays although your transaction rolls back. Apply `audit/0013` with your other platform migrations first; before it, the table refuses the kind.
- **The detail is exactly** `{ partner_tenant_id, document_id, version, host }`: the partner tenant by the platform tenant-id rule, the document id and version as `DocumentRetrieval` gives them, and `host` a bare lower-case DNS name of at most 128 characters. Anything else (a URL, a query, a port, `user:pass@`, upper case, a trailing dot, an extra field) is refused with a `RangeError` that names the field, never its value, before the database is touched. The event targets `document` and the document id.
- **Record the host, never the URL:** a presigned URL's query is a credential. `retrievalHostOf(url)` gives the host the WHATWG parser reads (lower case, punycode), or null for an IPv6 literal, a longer host or text that is not a URL; refuse those fetches the same way and log the refusal without the host (owner question #191).
- **Compare hosts as the parser gives them.** Build your allow-list of exact lower-case host names and compare `new URL(r.url).hostname`; never a prefix or substring of the URL text. Refuse any scheme but `https` (the schema already does).
- **Reading them:** `select … from audit.security_event where kind = 'connector.retrieval.host_refused'` in your tenant (forced RLS), for your security on-call; no export yet (threat model §3.130, §3.181).

## 7en. Event job names, the one queue name rule, and parked outbox rows (PR-FBX-53; R1-D-266)

From the next release (`contracts`, `connectors`, `testing` and `tenancy` minors; migration `tenancy/0027`; no setting or environment variable). **Why:** a relay that enqueues an event under its CloudEvents type (`in.fbx.cms.ContentPublished.v1`) is refused `IPB-PORT-003` by both real QUEUE adapters, because job names are lower case. In-memory fixtures accepted it, so tests passed; on a real queue the refusal rolled the relay's batch back and every pass stopped on the same row, so no event left the outbox.

**1. Name jobs with `eventJobName`, keep the type in the data.**

```ts
import { eventJobName, eventTypeOfJobName } from "@infrabyx/contracts/events";
import { outboxEventJob } from "@infrabyx/tenancy";

eventJobName("in.fbx.cms.ContentPublished.v1"); // "in.fbx.cms.content-published.v1"
eventTypeOfJobName("in.fbx.cms.content-published.v1"); // "in.fbx.cms.ContentPublished.v1"

// In your relay's deliver: name = eventJobName(type); data = ids, the full type, the envelope.
deliver: async (_schema, e) =>
  void (await queue.enqueue("events", outboxEventJob(e), { idempotencyKey: e.id })),
```

- Only the PascalCase event segment changes: each capital becomes `-` and its lower-case letter (none before the first). `KFSIssued` → `k-f-s-issued`, `ESignCompleted` → `e-sign-completed`, `Step2Done` → `step2-done`. Product, module or domain, and version are unchanged. The mapping is exact both ways for every valid internal and Ecosystem type; acronyms are spelt letter by letter so `KFSIssued` and `KfsIssued` stay different names.
- Refused `IPB-PORT-003` with a fixed `meta.reason`: `not_event_type` (not an event type), `job_name_too_long` (over 100 characters, which needs an event name of about 80 letters), `not_event_job_name` (from `eventTypeOfJobName`).
- **Consumers:** match on `job.data.type` (the full type), or on `eventTypeOfJobName(job.name)`; never on the old capitalised name. The reference app's relay now sends `in.<p>.hello.greeting-created.v1`.

**2. Check your own relay and your fixtures.** Search your repository for `enqueue(` near an outbox type, or for a deliver that passes `e.type` as the name: a product relay that copied the reference uses the capitalised type and stalls on a real queue. The rule every adapter applies, now shared from `@infrabyx/contracts/ports`: a queue name is lower case, a letter first, then letters, digits, `_` or `-`, at most 63 characters, no `.` (`<queue>.dlq` is reserved); a job name is the same with `.` allowed, at most 100 characters (`QUEUE_NAME_REGEX`, `QUEUE_JOB_NAME_REGEX`). It sits inside what bullmq (no `:`) and pg-boss (`^[\w.\-/]+$`) both accept. Make your in-memory QUEUE refuse what the adapters refuse, and prove it with the shared cases:

```ts
import { assertQueueJob, assertQueueName } from "@infrabyx/contracts/ports";
import { defineContractSuite, queueNameCases } from "@infrabyx/testing";

// in your MemoryQueue: enqueue/schedule call both; consume, moveToDLQ, replay, stats call assertQueueName
assertQueueName(queue, "memory");
assertQueueJob(job, "memory");

defineContractSuite("QUEUE", () => new MemoryQueue(), queueNameCases(), { leg: "unit" });
```

**3. How parking works (the platform `OutboxRelay`).** Apply `tenancy/0027` with your other platform migrations before deploying the new relay.

- Each row's delivery is its own unit: a failure is counted on that row (`attempts`) and the rest of the batch is delivered and marked dispatched in the same commit. The batch's `<schema>.outbox.dispatch` ledger entry carries `{ dispatched, failed, parked }` when a row failed (`{ dispatched }` as before otherwise).
- After `maxAttempts` failed attempts (constructor option, default 5) the row is **parked**: a row in `tenancy.outbox_parked` in its own tenant with a fixed `reason` (`queue_refused` for `IPB-PORT-003`, `queue_unavailable` for `IPB-PORT-002`, `delivery_failed` otherwise) and the attempt count, and a `<schema>.outbox.park` ledger entry naming the event. A parked row stays undispatched in your outbox and every later pass leaves it out (no read, no transaction, no ledger entry for it).
- Log failures with `onFailure: (f) => log.warn({ reason: f.reason, event_id: f.eventId, attempts: f.attempts, parked: f.parked })`; the error itself is passed for your log and never written to the database.
- An alert on `select count(*) from tenancy.outbox_parked where requeued_at is null` (per tenant, forced RLS) tells on-call that something is parked.

**4. Requeue after the fix.**

```ts
import { OutboxParking } from "@infrabyx/tenancy";

const parking = new OutboxParking({ kernel, audit, requeueRoles: ["ORG_ADMIN", "OPS_SUPPORT"] });
const parked = await parking.list(ctx, { schema: "cms" }); // open parks of ctx's tenant, newest first
await parking.requeue(ctx, "cms", parked[0].eventId); // ledgered `tenancy.outbox.requeue`
```

- Fix the cause first (deploy the mapped job name, or bring the queue back), then requeue: the next pass retries the row with a fresh budget of `maxAttempts`. A park is requeued once; the record stays (nothing is deleted), with `requeued_at` and `requeued_by`.
- Only a person (`principal.type` `user`) holding one of `requeueRoles` (default `ORG_OWNER`, `ORG_ADMIN`) may requeue, in the row's own tenant; a row with no open park answers `NotFoundError` (404).

## 7eo. Every adapter in `sandbox-status.json`, the unproven ones refused above staging (PR-UDF-078; R1-D-268)

From the next release (`connectors` minor; no code path, setting, migration or environment variable), `@infrabyx/connectors/sandbox-status.json` lists every adapter the package publishes. Pass it to the routing check in CI as before:

```sh
infrabyx-routing check infra/routing/<product>/*.routing.yaml \
  --sandbox-status node_modules/@infrabyx/connectors/sandbox-status.json
```

- **`adapters`:** an adapter with a vendor or counterparty sandbox leg, `unproven` until that leg runs green. The check refuses an unproven adapter in `staging`, `pre-prod`, `prod` and `dr` (`IPB-PORT-005`, "adapter … is unproven; not allowed in …"). New entries: `nsdl-esign`, `nesl-dde`, `shcil-estamp`, `digio-estamp`, `manual-paper` (beside `leegality` and `digio`), `digio-mandate`, `idfy-kyc`, `cibil`, `setu-aa`, `http-statement`, `generic-grc`, `sftp`, `tallyprime`, `native` (DEVICE_ATTESTATION), `turnstile` and `hcaptcha`. An entry names its port-contract issue or, until one is opened, `offBy`: the settings, off by default, that keep it off.
- **What changes for you:** a staging or higher routing file that names one of the sixteen now fails the check. Keep it in `dev` and `test` files only, as for `leegality` and `digio`, until its sandbox leg is green and the entry says `proven`. The adapters' own `int.*.enabled` settings are unchanged and still off by default.
- **`hermetic`:** the self-hosted, in-process and composite adapters (`keycloak`, `cerbos`, `vault`, `bullmq`, `temporal`, `clamav`, `gotenberg`, `livekit`, `pdf-text`, `kyc-method-router`, `vcip-conductor` and the rest). They have no vendor sandbox leg and the check does not refuse them for this file. `minio` stays under `adapters` (PL2-D-61).
- A product that reads the file itself should read only `adapters` for refusals; `hermetic` is for completeness. The platform's unit test fails when an adapter is added to the package without an entry.

## 7ep. A tampered file is `IPB-STOR-005`, not an outage (PR-UDF-080; R1-D-269)

Minors of `contracts`, `connectors`, `fakes`, `testing` and `hlp`; no migration or setting. **Behaviour visible:** a STORAGE read whose bytes do not match the SHA-256 recorded at write, or whose checksum as S3 returns it disagrees with them, was `IPB-PORT-002` (503, "adapter unavailable"); it is now `IPB-STOR-005` (500, "Stored object failed its integrity check; read refused", help key `hlp.int.storage_integrity`) with `meta.reason` `hash_mismatch`. An outage stays `IPB-PORT-002`. Neither returns any bytes.

```ts
import type { IpbError } from "@infrabyx/contracts/errors";
import { isStorageIntegrityError } from "@infrabyx/contracts/ports";

try {
  return await storage.get(key);
} catch (e) {
  if (isStorageIntegrityError(e)) {
    // IPB-STOR-005: possible tamper. Do not retry; keep the record blocked; alert security.
  } else if ((e as IpbError).code === "IPB-PORT-002") {
    // Outage: retry later, as before.
  }
  throw e;
}
```

- **Catch it, do not retry it:** a tampered object does not get better. Do not put `IPB-STOR-005` on a retry or back-off path, do not fall back to another copy, and do not treat it as "try again later" in the UI (the help entry says so). The circuit breaker ignores it, so the router does not fail over a read of it to the DR replica.
- **Alert on it as a possible tamper:** raise it to your security or operations alerting with the object's own record id (the error carries no key, bucket or hash, so take them from your own record), and keep the document, case or loan that relies on it blocked until someone has looked. Do not delete or overwrite the object: it is the evidence.
- **The label is unchanged:** match `code === "IPB-STOR-005"` (or `isStorageIntegrityError`); `reason: "hash_mismatch"` is on the error and on the problem response (`toProblem` → `{ status: 500, code: "<PRODUCT>-STOR-005", reason: "hash_mismatch" }`, no `retry_after_seconds`). If you matched `IPB-PORT-002` to retry STORAGE reads, this case now leaves that path, as intended.
- **Through other ports:** `pdf-text` `extractText` now throws `IPB-STOR-005` `hash_mismatch` for such a file (it was `IPB-PORT-002` `unavailable`); the `clamav` adapter and `FakeFileScan` answer `ERROR` with reason `hash_mismatch` (it was `unavailable`), still quarantined. Ports that compare the bytes with the hash you pass (ESIGN, KYC, ESTAMP, STATEMENT_ANALYSIS, PDF text, web snapshots, AV) keep their own codes; a caller that only reads through STORAGE (a workflow input, an attachment) now sees `IPB-STOR-005` from the read.
- **Testing:** `new MemoryStorage(undefined, { readError })`, where `readError(key)` returns `"integrity"` (`get` throws `IPB-STOR-005`) or `"unavailable"` (`get` throws `IPB-PORT-002`). Run `storageIntegrityContractCases({ tamper, outage })` from `@infrabyx/testing` against your own STORAGE fixture or adapter (`tamper(key, bucketClass)` changes the stored bytes beneath it; `outage(key)` gives a store that cannot be read), so a fixture cannot pass what the `s3` adapter refuses.

- **A revoked key at the AV scanner (R1-D-276):** a file whose named key the scanner may not use is now `ERROR` with reason `storage_key_unavailable` (was `unavailable`); it stays quarantined. Use `scanReasonOfReadError(e)` from `@infrabyx/contracts/ports` if you map STORAGE read failures yourself. STORAGE errors no longer carry the SDK error as `cause`; log `code`, `meta.name` and `meta.status`.

## 7eq. The no-Aadhaar sweep: empty carrier columns, longer names, labelled values (PR-UDF-079; R1-D-270)

From the next release (`contracts` and `testing` minors, `ai` patch; no setting, no migration), the sweep of §7cs and §7dv has three more checks, **on by default with no switch to turn them off**. Expect new failures in suites that call `scanDatabaseForAadhaar` / `sweepDatabaseForAadhaar` from `beforeDrop` and in CI steps that run `infrabyx-aadhaar-scan`. Fix the data or the name; do not drop the check.

**1. An empty carrier-named column is a find.** Every column whose name carries an Aadhaar (rule 2) is reported once, as `kind: "COLUMN"`, `ctid: ""`, `masked: "(column)"`, read from the catalogue: it needs no row, and it holds for a table that is empty or all nulls. The platform never stores an Aadhaar number, so a table built to hold one is the find. Two exceptions: a `boolean` column (it cannot hold a number), and a last-four column (`aadhaar_last_digits`, `aadhaarLast4`, `aadhaar_last_4`), which is judged by its values. A sweep that read no row but has finds now returns them instead of rejecting `AadhaarScanEmptyError` (still raised when it found nothing).

**2. Carrier names inside longer names, and `uidai_token`.** `isAadhaarCarrierName` (`@infrabyx/contracts/aadhaar`) splits a name at separators, case changes and between letters and digits, and reads:

| Name                                                              | Carrier? | Why                                                   |
| ----------------------------------------------------------------- | -------- | ----------------------------------------------------- |
| `borrower_aadhaar_ref`, `masked_aadhaar_no`, `borrowerAadhaarRef` | yes      | an `aadhaar` or `aadhar` segment, anywhere            |
| `aadhaar_otp`, `aadhaar_verified_at`, `aadhar_card_copy`          | yes      | the same: strict                                      |
| `user_uid`, `kyc_uid_token`, `borrower_uid_no`, `kycUidaiToken`   | yes      | ends with `uid`, `uid_token`, `uid_no`, `uidai_token` |
| `aadhaar_last_digits`, `aadhaarLast4`                             | if > 4   | last four only: a value with more than four digits    |
| `uid_kind`, `uid_type`, `uid_token_hash`, `uid2`                  | no       | `uid` must end the name                               |
| `uuid`, `guid`, `fluid`, `uidx`, `vid`                            | no       | not a `uid` segment; `vid` alone is too common (#174) |

The database sweep's `FIELD` rule now uses these names for columns and JSON keys (`findAadhaarCarrierFields(json)` for your own data). Files are still not read for keys; their labelled values are (rule 3).

**3. A carrier name followed by a value in free text.** In files, the CLI, text columns and JSON strings, a carrier name, optional label words (`No.`, `number`, `card`, `id`, ...), a separator (`:`, `=`, `#`, `-`, `=>`, `->`, spaces; quotes allowed) and a value of digits, `X`, `x` or `*` is a `LABELLED` find (`masked: "(value withheld)"`, at the label), masked or not and whatever its check digit: `aadhaar: <digits>`, `Aadhaar No. XXXX XXXX dddd`, `"aadhaar_number": "<digits>"`, `uid=XXXX XXXX dddd`. The value needs four characters after a mark or label word for an `aadhaar` or `uidai_token` label, and eight after a bare space or for a `uid` label, so `uid=1000` (a Unix user id) and `Aadhaar 2016` are not finds. A last-four label counts only past four digits (`aadhaar_last_digits: "xxxx-xxxx-dddd"` passes). `allow` and `--letters` do not affect it. The CLI prints `file:line: LABELLED (value withheld)` and exits 1. `findAadhaarLabelledValues(text)` gives you offsets only.

**What may newly fail, and the fix.**

- A column such as `aadhaar_number`, `borrower_aadhaar_ref` or `user_uid`, even empty: drop it in an expand-contract migration, or rename it if it holds no Aadhaar (`user_uid` for a user id: `user_id`). If it must stay and truly holds no Aadhaar (an `aadhaar_verified_at` timestamp), skip it by name, `skip: ["schema.table.column"]`, and record why in your decisions log.
- A log line or fixture that prints a labelled Aadhaar, masked or not (`Aadhaar: XXXX XXXX dddd`): log the last four under a last-four name (`aadhaar_last_digits=dddd`), or no number at all. The platform reworded one golden case of its own (`ai.grounded_answer`, `pii-restore-masked`) for this reason.
- JSON with `uid`-style keys for other identifiers (`user_uid`, `owner_uid`): rename the key (`user_id`).
- **Udofin:** the three checks of your request are the default; drop your own copies of them and keep the shared sweep.

## 7er. Reading other branches inside an approval executor (PR-FBX-54; R1-D-273)

From the next release (`tenancy` minor; no migration, setting or environment variable). **Why:** Finbyx's month-lock approval reconciles loans of branches that are closed, which the checker's context (built per request from the open branches) does not list. Until now the executor needed a separate `kernel.read` with a hand-built context (the interim shim), outside the executing transaction. The kernel now runs that read inside the executor's own transaction, read-only, under a context whose branch scope is exactly the branches named, each of which the checker must hold a grant on.

**1. Tell the kernel where grants live.** Give `PgKernel` a grant source returning every branch the principal holds a grant on, open or closed. It runs on the mutation's transaction under the caller's context; read only.

```ts
import { PgKernel } from "@infrabyx/tenancy";

const kernel = new PgKernel({
  pool,
  audit, // required: every scoped read is ledgered
  readRole: "app_ro",
  branchGrants: async (tx) =>
    (
      await tx.query<{ branch_id: string }>(
        "select branch_id from fbx.branch_grant where user_id = $1 and revoked_at is null",
        [tx.ctx.principal.id],
      )
    ).rows.map((r) => r.branch_id), // or "all" for a head-office grant
});
```

- Return grants, not what the principal happens to see: a branch closed last year that the checker still holds a grant on belongs in the list; a branch they never held does not.
- Without `branchGrants`, the caller's own `allBranches` or `branchIds` are their grants, so a closed branch must then be in the context's `branchIds`.

**2. Call it from the month-lock executor.** The executor's fourth argument is valid during that execution only:

```ts
engine.register("fbx.month.lock", {
  checkerRoles: ["ORG_CHECKER"],
  execute: async (tx, payload, request, kernel) => {
    const branches = payload.branchIds as string[]; // closed ones included
    const open = await kernel.scopedBranchRead(
      { branchIds: branches, reason: `month-lock reconciliation ${String(payload.month)}` },
      async (rtx) =>
        (
          await rtx.query<{ id: string; branch_id: string }>(
            "select id, branch_id from loans.account where status <> 'closed'",
          )
        ).rows,
    );
    // ... reconcile, then write the lock with tx as before (and ledger it: the read's row is not yours)
  },
});
```

- `branchIds`: 1 to 1000 distinct branch ids, each granted to the caller; the read sees exactly those (`app.branch_scope` `listed`, no current branch), not the caller's own branches unless named. `reason`: 1 to 500 characters, one line, no personal data.
- Read-only: an `insert`, `update`, `delete` or DDL inside is refused by PostgreSQL (`25006`) and nothing inside survives (the unit is always rolled back). Catch the error to carry on; uncaught, it fails the executing mutation. Inside the callback use `rtx` only: `tx`, `rtx.unit`, a nested `scopedBranchRead` and product code setting `app.*` are refused while the read is open.
- It works when `decide` or `execute` runs inside `kernel.ambient` (the read takes its turn).

**3. What is ledgered.** In the executing transaction, before the read: `security.branch_scope.read`, resource `approval_request` with the request id (also its business id, so `audit.history(ctx, requestId)` shows it), `after` = the reason, the branch ids, the tenant, the request id and action. It commits or rolls back with the mutation and does not count as the executor's own entry. A refusal is `IPB-SEC-005` with `meta.refusal` one of `principal` (agents, support access, break-glass, service readers, external principals, impersonation, platform scope), `branch_ids`, `reason`, `grants` (the source answered something else) or `ungranted`; it is ledgered `security.branch_scope.read_refused` after the transaction ends, even when you catch it.

**4. Outside an approval executor (a named capability).** For a reviewed job that is not an approval, declare a name when the kernel is built and take the capability once at start-up; nothing a request carries can name one.

```ts
const kernel = new PgKernel({
  pool,
  audit,
  branchGrants,
  scopedBranchReadCapabilities: ["fbx.reconcile"],
});
const reconcile = kernel.scopedBranchReadCapability("fbx.reconcile"); // once; a second call throws
await kernel.mutate(ctx, async (tx) => {
  const rows = await reconcile.scopedBranchRead(tx, { branchIds, reason }, (rtx) => rtx.query(sql));
  await audit.record(tx, { action: "fbx.reconcile.run", resourceType: "run", resourceId: runId });
});
```

Its ledger row names `kernel_capability` and the name instead of a request.

**5. Retire the interim shim.** Once on this release, replace the month-lock's separate `kernel.read` (and the context it built with the closed branches) by step 2, and drop any code that widened `branchIds` for it. The kernel's refusal of product code setting `app.*` is unchanged, so no other path widens a branch scope.

## 7es. Every refused retrieval host recorded (PR-UDF-082; R1-D-279)

From the next release (`contracts` and `audit` minors; no migration, setting or environment variable; `audit/0013` from §7em is still needed). **Why:** owner answer #178 (e) has no exception, but `retrievalHostOf` answered null for an IPv6 literal or a host it could not record in clear, so §7em's code dropped those events. Now every refused URL gives a recordable host, and you never decide whether to record.

```ts
import { PgSecurityEvents, retrievalHostRefusedEventOf } from "@infrabyx/audit";

const r = DocumentRetrieval.parse(await partner.getDocument(documentId));
if (!allowedHosts.has(new URL(r.url).hostname)) {
  await securityEvents.record(
    ctx, // your tenant and the principal that made the fetch
    retrievalHostRefusedEventOf({
      partner_tenant_id: partnerTenantId,
      document_id: r.document_id,
      version: r.version,
      url: r.url, // only its host is recorded; the URL, query and credentials never are
    }),
  );
  throw new RetrievalRefused("host_refused"); // never fetch, never retry the same answer
}
```

- **What `host` holds**, from `retrievalHostRecord(url)` (also exported, if you build the detail yourself): a DNS name of at most 128 characters, as before; an IPv6 literal exactly as the WHATWG parser writes it (`http://[2001:0DB8:0:0::1]/` gives `[2001:db8::1]`); for any other host the parser reads (longer than 128 characters, or with characters the DNS pattern refuses, such as `_`), `sha256:` and the 64 lower-case hex digits of its SHA-256, with its length in a new field `host_length`; for text with no host to read (not a URL, `mailto:`, `file:///x`, over 8192 characters) the fixed host `unparsable.invalid`.
- **Recomputing a digest** to match a suspect URL: SHA-256 of the UTF-8 of `new URL(url).hostname` with one trailing dot removed (lower case, punycode), never of the URL.
- **The detail rule:** `host_length` (an integer, 1 to 1,048,576) is required with a digest host and refused with a name or an IPv6 literal; a mismatch is a `RangeError` naming `host_length`, before the database is touched. `retrievalHostRefusedEventOf` throws only for a bad `partner_tenant_id`, `document_id` or `version`, never because of the URL.
- **Drop your workaround:** remove any placeholder host of your own (such as `unrecordable.invalid`) and the `log.warn({ reason: "retrieval_host_unrecordable" })` branch of §7em; keep your own refusal log if you want one. `retrievalHostOf` from contracts still answers null for a host it cannot record in clear (contracts cannot hash, IPB-12-05), so call the `audit` helper instead.
- **Reading them:** as in §7em. Rows with a digest have `detail->>'host_length'`; `detail->>'host' = 'unparsable.invalid'` marks a URL the parser could not read. Threat model §3.185; owner question #199.

## 7et. Narrowing who reads the inbox's JWS (PR-UDF-084; R1-D-280)

From the next `@infrabyx/tenancy` minor (migration `tenancy/0028`; no setting, no environment variable). **Why:** since §7eh the verified JWS sits in `<schema>.eco_inbox.jws`, readable by every principal that may read the row. You kept these proofs in a table of your own limited to your connector service, the lender tenant's controllers and auditors, and your security role. You can now give the inbox's column the same narrower grant; the rest of the row keeps its grants and its RLS.

**1. Opt in from your own migration.** Nothing changes until you do:

```sql
-- after tenancy.create_ecosystem_inbox('<schema>') and tenancy/0028
select tenancy.restrict_ecosystem_inbox_jws('<schema>', array[
  '<connector service role>', '<controller role>', '<auditor role>', '<security role>'
]);
```

- Role names are your product's roles as the verified context carries them (`UDF_…`, `SVC_…`, `FN:…`; at least one). Calling it again replaces the set and refreshes the column grants; it is idempotent.
- From then on app_rw and app_ro select every column of `<schema>.eco_inbox` **except** `jws`: `select jws` and `select *` on the table fail with `42501` for everyone, readers included. Name the columns you need in your own queries.
- If a later migration adds a column to the inbox, run `select tenancy.refresh_ecosystem_inbox_jws_grants();` after it, or the new column stays unreadable.

**2. Give your connector service a reader role.** The service that runs `receive`, `drain` and `sweep` must hold one of the roles you listed: `EcosystemInbox` now reads the JWS only through `tenancy.eco_inbox_jws(...)`, so without a reader role a redelivery and the handler's event fail with `42501` (the attempt is counted) instead of handing over the JWS. With one, `ReceiveResult.jws` and `InboxEvent.jws` are exactly as before.

**3. Read the JWS where you need it.**

```ts
const jws = await inbox.jwsOf(ctx, source, eventId); // string | null
```

- Allowed when the caller's verified roles, in the event's own tenant, include a registered role; `null` for an event received unsigned or not in that tenant's inbox. Anyone else gets `IPB-UX-011` (403, `meta.reason` `jws_reader`; `INBOX_JWS_REFUSED`), before the event is looked up. A read is not ledgered.
- Readers are roles held **in the row's tenant**: your security role reads a lender tenant's proofs in a context of that tenant (as your controllers and auditors do), not from your own platform context.
- `list` gives `jws` to readers and leaves it out of each event for everyone else.
- In SQL of your own, inside a kernel transaction: `select tenancy.eco_inbox_jws('<schema>', source, event_id) from <schema>.eco_inbox where …` (the kernel sets `app.roles` from the verified context; your callback cannot set it).

**4. Move your own table.** Once your proofs are read from the inbox, retire your separate proofs table; the lenders you serve generically move with PR-UDF-083 (§7eu).

**What to change:** run `infrabyx-migrate` (tenancy/0028) before deploying this version (`EcosystemInbox` calls the new functions on every inbox), then add step 1 to your migrations and step 2 to your connector's roles.

## 7eu. Keeping a generic lender's original signed body in the inbox (PR-UDF-083; R1-D-281)

From the next `@infrabyx/tenancy` minor (migration `tenancy/0029`; no setting, no environment variable). **Why:** a generic (REST or SFTP) lender sends a CloudEvent envelope whose `data` is in its own format, signed with the C-22 detached JWS over that original envelope (§7dp). You map `data` to the shared schema and store the mapped event, so `receive({ jws })` over the mapped event cannot verify, and you kept the JWS and the original in tables of your own. The inbox can now keep both beside the mapped event, written once, and the proof stays re-verifiable from the inbox alone.

**1. Pass the original with its JWS.**

```ts
const h = regulatedJwsFromHeaders(req.headers); // or the JWS from the SFTP file's sidecar
const mapped = { ...lenderEnvelope, data: mapLenderData(lenderEnvelope.data) };
const r = await inbox.receive(ctx, mapped, { businessKey, jws: h.jws, original: lenderEnvelope });
// r.original: the original stored with the event (the first one for a duplicate)
await inbox.drain(ctx, async (tx, event) => handle(event.envelope, event.jws, event.original));
```

- `original` needs `jws` (a `TypeError` otherwise) and the `regulated` option, as in §7eh.
- The mapped event must equal the original in **every attribute but `data`**: `id`, `source`, `type`, `subject`, `seq`, `time`, `dataschema`, `schemaver`, `dataclass` and every optional attribute, the same set of them with the same values. Change only `data`.
- Refused with IPB-API-018 (401) before the JWS is checked or anything is stored: `meta.reason` `original-malformed` (not an Ecosystem envelope), `original-too-long` (over 262,144 octets of its `jsonb` text, your own table's bound; `INBOX_ORIGINAL_MAX_OCTETS`, `jsonbTextOctets`), `original-mismatch` (differs outside `data`). Answer the lender as for `signature-invalid`.
- The JWS is then verified over the original; a JWS over the mapped event is refused as `signature-invalid`. A redelivery answers `duplicate` with the original stored first.
- The handler (`drain`, `sweep`) gets `event.original` (null when none was kept); `list` gives it to readers only, as `jws`. Read one with `await inbox.originalOf(ctx, source, eventId)` (`Record<string, unknown> | null`), refused like `jwsOf` (`IPB-UX-011`).
- Without `original`, `receive` is unchanged; `ReceiveResult` gains `original: null` (update a test that compares the whole result with `toEqual`).

**2. Restrict it as you restrict the JWS.** If you ran `tenancy.restrict_ecosystem_inbox_jws('<schema>', array[…])` (§7et), `tenancy/0029` already keeps `original` to the same reader roles: app_rw and app_ro select neither column, `select *` stays refused, and `EcosystemInbox` reads both through `tenancy.eco_inbox_jws(...)` and `tenancy.eco_inbox_original(...)`. If you have not, do it now from your own migration, as §7et step 1; your connector service needs a reader role (§7et step 2).

**3. Stop writing your own table for new events.** Once your connector passes `original`, stop writing new rows to your own `mapped_event_original` / `lender_event_jws` table; read the proof from `event.jws` and `event.original` instead. Nothing is backfilled: events received before you switch keep their proof in your table, and whether and when that table is retired is the owner's decision.

**Data class:** the column is tagged `REGULATED`, the class of `envelope`, whose lender data it carries (owner answer #201 (1), 24 Nov 2026; R1-D-283). Migration `tenancy/0030` corrects 0029's `INTERNAL` tag on every inbox that has the column, and `add_ecosystem_inbox_original` tags it `REGULATED` from then on; a class you set yourself that is not `INTERNAL` is left as it is. Run `infrabyx-migrate` (0030) with tenancy 1.27.0: nothing else changes, but your export, masking and AI-routing rules that read column classes now treat `original` as they treat `envelope`.

**What to change:** run `infrabyx-migrate` (tenancy/0029) before deploying this version (`EcosystemInbox` inserts and reads the new column on every inbox), then pass `original` from your generic-lender connector.

## 7ev. A scoped break-glass grant under the tenant's own control (PR-FBX-55; R1-D-284)

From the next `@infrabyx/tenancy` and `@infrabyx/contracts` minors (migration `tenancy/0031`; one kernel option; no setting, no environment variable). **Why:** a lender wants vendor access to its data under its own control. A scoped break-glass grant (§7af, R1-D-75) is requested and approved by platform staff in the platform tenant; the tenant it is scoped to now decides on each such grant as a maker-checker in the tenant, and the kernel can admit a scoped grant only while that decision stands. Support access already needs the tenant's consent (§7af, R1-D-76); its grants now carry the same `tenantApproved` flag. Unscoped break-glass is unchanged.

**1. Migrate.** Run `infrabyx-migrate` (`tenancy/0031`) before deploying this version, then `infrabyx-rls-lint` (the new definer `tenancy.breakglass_tenant_pending` is on its default list).

**2. Give the tenant's administrators a page.** In the tenant's context, as a named ORG_OWNER or ORG_ADMIN:

```ts
const approvals = new BreakGlassTenantApproval({ kernel, audit, outbox, product: "FBX" });
const waiting = await approvals.pending(ctx); // scoped grants of this tenant, requested or active
// each: grantId, requesterId, approverId, reason, durationMinutes, modules, access,
//       grantState ('requested' | 'active'), grantExpiresAt, approval, tenantState
await approvals.approve(ctx, grantId, { minutes: 30 }); // read: approved; read_write: first of two
await approvals.approve(otherAdminCtx, grantId); // read_write: a second, different manager
await approvals.refuse(ctx, grantId, "no incident on our side"); // final
await approvals.revoke(ctx, grantId); // at once, final; also blocks an undecided grant
const s = await approvals.status(ctx, grantId); // { tenantApproved, state, expiresAt }
```

- **Who:** a named user (not an agent, service or support principal) holding ORG_OWNER or ORG_ADMIN and no platform role, in a customer tenant's context with no break-glass grant, impersonation or external grant; otherwise `IPB-SEC-005` (an agent `IPB-SEC-004`, a missing role `IPB-UX-011`). The grant's platform requester or approver is refused `IPB-TRUST-005`, and so is the same manager twice on a `read_write` grant.
- **Window:** from the final approval, `minutes` (1 to 240) or by default the grant's duration, never more than it; for `read_write` the smaller of the two managers' minutes. The grant's own expiry applies as well.
- **Refused:** an unscoped grant, a grant scoped to another tenant, a revoked or expired grant, or an unknown one: `NotFoundError` (404), so another tenant's grants are not disclosed. A second decision on a final one: `ConflictError` (409). A refusal reason has 1 to 500 characters on one line.
- **Ledgered in the tenant:** `security.breakglass_tenant.approve`, `.refuse`, `.revoke` (resource `breakglass_grant`, the grant id); with an outbox, `BreakGlassTenantApproved` on the final approval and `BreakGlassTenantRevoked` (`data.state` `refused` or `revoked`), both raised in the tenant: notify the tenant's administrators and the platform's on-call from them.

**3. Turn the kernel on.**

```ts
const kernel = new PgKernel({ pool, audit, requireTenantApprovedBreakGlass: true });
```

- **Always, whatever the option:** a scoped grant the tenant refused or revoked is refused in that tenant from its next transaction (read again inside the transaction, so a revocation landing mid-request still stops it).
- **With the option:** a scoped grant used in its tenant without a live approval (`none`, `awaiting_second_approval` or `expired`) is refused too. Without it, such a grant works as before. **Every product serving lenders sets it** (owner answer #203 (5), 24 Nov 2026; R1-D-285).
- **The refusal:** `IPB-SEC-005` with `meta.reason` and `meta.refusal` `tenant_approval` (`BREAKGLASS_TENANT_APPROVAL_REFUSAL`), `meta.tenant_approval` the decision read and `meta.grant_id`; ledgered in the tenant as `security.breakglass.scope_refused` (`after.reason` `tenant_approval`); not recorded as a use (§7g). It answers as any `IPB-SEC-005` (404); tell the platform's staff, from `meta.refusal`, that the tenant must approve. The kernel needs its `audit` sink, as for any scoped grant.
- Unscoped grants, and scoped grants in another tenant or a platform context (already refused, `meta.reason` `tenant`), are unchanged.

**4. A guard of your own.** Prefer the kernel option: it refuses before the request's first statement. A guard in a tenant manager's context may read `status(ctx, grantId).tenantApproved`; a break-glass context cannot call `status` (its read would itself be a recorded use). For support access, test `SupportGrant.tenantApproved` (active, consented, second-approved for `read_write`, unexpired as read); nothing else about support changes.

**What to change:** run `infrabyx-migrate` (0031); add the tenant page; set `requireTenantApprovedBreakGlass: true` once the page is live and the platform's on-call knows to ask the tenant; handle `meta.refusal === "tenant_approval"` in your problem responses. If you compare a whole `SupportGrant` with `toEqual` in a test, add `tenantApproved`.

## 7ew. Two tenant approvers for a scoped `read` grant (owner addition (A) to #203; R1-D-286)

From the next `@infrabyx/tenancy` minor (migration `tenancy/0032`; one kernel option; no setting, no environment variable). **Why:** a lender may want two of its own managers to approve every vendor access to its data, reads included (Udofin's owner answer #223).

```ts
const kernel = new PgKernel({
  pool,
  audit,
  requireTenantApprovedBreakGlass: true, // every product serving lenders (§7ev)
  breakGlassTenantApproversForRead: 2, // 1 (default): one manager approves a read grant
});
const approvals = new BreakGlassTenantApproval({ kernel, audit, outbox, product: "UDF" });
await approvals.approve(ownerCtx, grantId); // read: awaiting_second_approval under 2
await approvals.approve(adminCtx, grantId, { minutes: 30 }); // a second, different manager: approved
```

- **With 2:** a `read` grant follows the `read_write` rules of §7ev: two different ORG_OWNER or ORG_ADMIN approvers, never the grant's platform requester or approver (`IPB-TRUST-005`), the window the smaller of the two from the final approval, `BreakGlassTenantApproved` raised on the second approval. `pending`'s `tenantState` and `status` report `awaiting_second_approval` until then, and the kernel refuses the grant (`IPB-SEC-005`, `meta.tenant_approval` `awaiting_second_approval`) under `requireTenantApprovedBreakGlass`.
- **Moving from 1 to 2:** a live `read` approval one manager gave earlier is then `awaiting_second_approval` and not admitted; a second, different manager's `approve` completes it without lengthening it (its window and expiry can only shrink), and `BreakGlassTenantApproved` is raised again with both approvers. Or revoke it and let the platform request a new grant.
- **Moving from 2 to 1:** a `read` grant awaiting its second approver keeps waiting for one; the platform may request a new grant instead.
- **The approvals take the kernel's value.** Give `approversForRead` to `BreakGlassTenantApproval` only for a kernel that is not a `PgKernel`; a value different from the kernel's is refused (`RangeError`). Any value but 1 or 2 is refused at construction.

**What to change:** run `infrabyx-migrate` (0032) before deploying; set `breakGlassTenantApproversForRead: 2` if your lenders require two approvers for reads. **Both lender-serving products set 2:** Udofin (its owner answer #223) and Finbyx (its owner answer #322, 25 Nov 2026; corrected from "Finbyx: 1", R1-D-289). Tell the tenant's administrators a read grant now needs two of them.

## 7ex. A return URL on the ESP's hosted signing page (PR-UDF-086; R1-D-287)

From the next `@infrabyx/contracts`, `@infrabyx/connectors` and `@infrabyx/fakes` minors (no migration, setting or environment variable). **Why:** send the signer back to your own page after the ESP's hosted signing page.

```ts
const back = `${webOrigin}/loans/${applicationId}/sign/return`; // an opaque id only
await esign.createEnvelope(doc, [{ ...signer, returnUrl: back }], "sequential", fields);
const { redirectUrl } = await esign.aadhaarEsign({
  envelopeId,
  signerRef,
  method,
  returnUrl: back,
});
// FakeEsign in tests: fake.returnUrlOf(envelopeId, signerRef) === back
```

- **Admitted:** an absolute `https:` URL with a host, printable ASCII, at most 2,048 characters, with **no query string, no fragment and no `@`** (`returnUrlProblem`). Anything else is refused before the ESP is called: `IPB-PORT-001` `return_url_invalid`, `meta.problem` the reason, never the URL.
- **Never personal data:** name the page by an opaque id (the application or envelope id); never a name, phone number, e-mail address, PAN or Aadhaar number, in the path or anywhere.
- **Digio:** the session's `returnUrl`, else the signer's, goes to the hosted page's own `redirect_url` parameter. Digio appends its own parameters on return.
- **Leegality:** give it on `createEnvelope`'s signer. Leegality fixes it then (each invitation's sign URL), so a session's different `returnUrl` is refused `return_url_fixed`.
- **NSDL** (off, `unproven`): checked, otherwise its operator's `responseUrl`.
- **The return is never a result.** Read the envelope's state with `getStatus` (or from the webhook, which is itself read back) as now; a return to your page proves nothing.

**What to change:** nothing unless you want the return. Add `returnUrl` to the signer (and, for Digio, to the session if it differs). If you compare a whole `EsignEnvelopeRecord` in a test, its signers may now carry `returnUrl`.

## 7ey. An unsigned partner original in the inbox (PR-UDF-085; R1-D-288)

From the next `@infrabyx/tenancy` minor (migration `tenancy/0033`; no setting, no environment variable). **Why:** keep what an unsigned partner sent (a generic lender's unsigned events) in the same place, class and retention as a signed original (§7eu), instead of a product-side copy.

```ts
const r = await inbox.receive(ctx, mapped, { original }); // no jws: kept unsigned
r.originalSigned; // false: no JWS, no signature check claimed
const rec = await inbox.originalRecordOf(readerCtx, source, eventId); // { original, signed: false }
// in a drain handler: ev.original, ev.originalSigned (false)
```

- **The same checks as a signed original:** an Ecosystem envelope equal to the mapped event outside `data`, at most 262,144 octets, or `IPB-API-018` (`original-mismatch`, `-malformed`, `-too-long`) before anything is stored. Class REGULATED, written once, and on a restricted inbox (§7et) read only by its reader roles.
- **Never claim a signature for it.** `originalSigned` is `false` on `ReceiveResult` and `InboxEvent`, `originalRecordOf` answers `signed: false`, and there is no JWS to re-verify. `originalOf` returns it as it returns a signed one: check `originalSigned` or `originalRecordOf` before showing an original as verified. A later redelivery with a JWS never upgrades it.
- **Existing rows are not touched** (0033 only drops 0029's check). Moving old product-side copies into the inbox is a retention decision for your owner.

**What to change:** run `infrabyx-migrate` (0033). Pass `original` without `jws` for unsigned partner events if you want them kept. If you compare a whole `ReceiveResult` or `InboxEvent` in a test, add `originalSigned` (`null` with no original).

## 7ez. A local stack of your own, and every web app's callback (DEV-LOCAL-01; R1-D-290)

From the next `@infrabyx/connectors` minor and the scaffold of the same platform commit (no migration, no platform setting, no environment variable a package reads). **Why:** every product copied one Compose project (`infrabyx`) and one set of ports from the scaffold, so stacks clashed and one product's `dev:down` (`down --volumes`) deleted another product's data volumes; a product with two web apps could sign in on only one.

**The product setting** (root `package.json`; the names are stable, align your own copy with them):

```json
"infrabyx": {
  "product": "UDF",
  "local": {
    "apps": [
      { "name": "api", "dir": "apps/api", "kind": "api", "slot": 5 },
      { "name": "worker", "dir": "apps/worker", "kind": "worker", "slot": 6, "api": "api" },
      { "name": "web", "dir": "apps/web", "kind": "web", "slot": 7, "api": "api" },
      { "name": "portal", "dir": "apps/portal", "kind": "web", "slot": 8, "api": "api", "postLogoutPath": "/" }
    ]
  }
}
```

- `product` gives the Compose project `infrabyx-<code>` (for example `infrabyx-udf`) and the port block. `local.project` and `local.portOffset` override them only for a repository that is not a product.
- `local.apps`: what the `apps` profile builds and runs, each with its product code as `APP_PRODUCT` (`product` on an app only where it must differ). `kind` is `api`, `worker`, `web`, `public` or `console`; `slot` 0 to 19 gives the host port 53120 + slot + your offset; `callbackPath` (default `/auth/callback`) and `postLogoutPath` (web, default `/`) are registered on the realm for every web app, and each api's callback for `pnpm start`. An api's own migrations keep the name `reference` when there is one api (as every copy recorded them); `migrationName` sets another.
- A port in `infra/compose/.env.local` (for example `PG_PORT=55633`) still moves one port.

**Port blocks** (every service's default port plus the offset; no two blocks share a port, and a test holds it):

| Product                     | Offset                             | PostgreSQL | Keycloak | Apps (slots 0 to 19) |
| --------------------------- | ---------------------------------- | ---------- | -------- | -------------------- |
| Finbyx (`FBX`)              | 0                                  | 55432      | 58080    | 53120 to 53139       |
| Udofin (`UDF`)              | 100                                | 55532      | 58180    | 53220 to 53239       |
| LawDocsComply (`LDC`)       | 500                                | 55932      | 58580    | 53620 to 53639       |
| Equator (`EQ`)              | 600                                | 56032      | 58680    | 53720 to 53739       |
| LawDocs (`LD`)              | 1200                               | 56632      | 59280    | 54320 to 54339       |
| Operations Hub (`OH`)       | 1300                               | 56732      | 59380    | 54420 to 54439       |
| The platform's own checkout | 1900 (project `infrabyx-platform`) | 57332      | 59980    | 55020 to 55039       |

The platform's checkout has a block of its own (+1900, R1-D-361), clear of every product's, so its reference stack and any product's run on one machine. Its CI reads the same block (`node scripts/dev-up.mjs ports`, which prints the block's ports as `KEY=value`) instead of fixed numbers; `pnpm dev:up` prints the block it uses.

**What `dev:up` and `dev:down` now do:**

- Every Compose call is `docker compose -p <project>` with the block's ports; `docker-compose.yml` has no `name:` and no app services (they are generated into `infra/compose/.apps.local`, git-ignored).
- Each step runs only where its app exists: the public-site seed only with a declared `public` app, each api's migrations, seeds, personas and Cerbos policies only where that api has them.
- The realm `infrabyx-local` gets every declared web app's callback and post-logout URI, localhost only (`applyRealm({ …, localOnly: true })`); a re-run with more or fewer apps changes the lists to exactly the declared ones.
- `pnpm dev:down` stops your project and **keeps** its volumes; `pnpm dev:down --volumes` removes your project's volumes and nobody else's. `node scripts/dev-up.mjs logs` prints your project's logs.
- `dev:up` refuses to run when `APP_ENV` is `prod`, `dr` or `pre-prod`; the seeds' credentials go only to the git-ignored `SEED_CREDENTIALS.md`.
- `infra/compose/.env.example` lists every variable `dev:up`, the migrations and the seeds use, with no values; `.cerbos/`, `*.local` and `SEED_CREDENTIALS.md` stay git-ignored.

**`applyRealm` for deploy jobs too** (`connectors` minor): on a realm that exists, the API client's `redirectUris`, `webOrigins` and, when your spec gives them, `postLogoutRedirectUris` are set to exactly the spec's on every run (a URI added by hand in the console is removed); a missing client is created. Web origins stay `+` unless your spec lists them (with `localOnly`, the exact origins of those URIs). With `localOnly` or the opt-in `strictRedirects: true` (turn it on in your deploy job), a wildcard, a fragment, user info, plain HTTP off loopback, a duplicate or (with `localOnly`) a non-loopback host is refused before Keycloak is called: `IPB-PORT-001`, `meta.reason` `redirect_uri_invalid` with `field` and `problem`, never the URI (`realmRedirectProblem`).

**What to change (migration note):**

1. Take the platform files: `scripts/dev-up.mjs` and `scripts/local-stack.mjs` (copy them as they are, then point the `packages/<name>/dist/` paths at `node_modules/@infrabyx/<name>/dist/` as the scaffold does), `infra/compose/docker-compose.yml` and `infra/compose/.env.example`.
2. Add `infrabyx.local.apps` to your root `package.json` with every app you run locally, a second web app included; keep `infrabyx.product`.
3. Move every `@infrabyx/*` pin together to the release that carries this (connectors minor).
4. Your data: the old stack's volumes belong to the project `infrabyx` (`infrabyx_pgdata` and the rest). Stop the old stack once with `docker compose -p infrabyx down` (no `--volumes`), then `pnpm dev:up` starts a fresh project and re-seeds. Remove the old volumes yourself only when no other product's stack still runs under `infrabyx`.
5. Keep your deploy job's realm spec complete: every redirect URI it needs must be in `apiClient.redirectUris`.

## 7fa. The upload pipeline after the AV scan (PR-FBX-56; R1-D-292)

From the next `@infrabyx/contracts`, `@infrabyx/connectors` and `@infrabyx/testing` minors (no migration, no setting, no environment variable). **Why:** IPB-02-44 asks every upload route for the same steps after the AV scan. Each product would otherwise rebuild them, and Finbyx had only a PDF byte check (its shim).

```ts
import { releaseUpload } from "@infrabyx/connectors/upload";
import { SharpMedia } from "@infrabyx/connectors/media";
import { sanitiseSvg } from "@infrabyx/brand";

const scan = await av.scan({ storageKey, sha256 }); // FILE_SCAN first (§7bl)
const r = await releaseUpload(
  { bytes, declaredType, scan },
  {
    name: "fv.photos",
    accept: ["image/jpeg", "image/png", "application/pdf"],
    maxBytes: 10 * 1024 * 1024,
    raster: { keepOriginalAsEvidence: true }, // evidentiary photos (Finbyx #333)
  },
  { media: new SharpMedia(), sanitiseSvg },
);
if (!r.released) throw new IpbError(r.code, { meta: { reason: r.reason } }); // IPB-SEC-010…015
// r.record: { bytes, mime, sha256 } to store; r.viewing: the re-encoded copy, or null
```

- **Order:**
  1. A CLEAN scan of exactly these bytes (`IPB-SEC-011`; a scan of other bytes is `IPB-SEC-015`).
  2. The route's `accept` list (`IPB-SEC-014`) and `maxBytes` (`IPB-SEC-013`).
  3. The bytes' own type must match the declared one (`IPB-SEC-010`).
  4. Then the type's own step.
- **Raster** (PNG, JPEG, WebP, AVIF; GIF is not accepted):
  - Markup anywhere in the bytes is a polyglot: `IPB-SEC-010`.
  - Otherwise MEDIA re-encodes the image at its size and format, which drops EXIF, XMP, IPTC, ICC and trailing bytes; that copy is the record.
  - With `raster.keepOriginalAsEvidence`, the **unchanged original is the record** (its SHA-256 equals `originalSha256`, the scanned bytes'), and `viewing` holds the re-encoded copy with its own SHA-256.
  - **Evidentiary uploads (Finbyx #333):** for KYC documents, field-verification photos and Board resolutions, use `keepOriginalAsEvidence`. Store both, show users only `viewing`, and keep the original behind the download route.
- **SVG:** refused unless the route sets `svg: { mode: "sanitise" }` (the sanitiser's re-serialised SVG) or `"rasterise"` (a PNG of `size` pixels). Pass `sanitiseSvg` from `@infrabyx/brand`; without it, SVG is refused.
- **PDF:**
  - Every name anywhere in the file is read, and so is every name in whatever each stream decodes to (Flate, ASCII85, ASCIIHex, RunLength, PNG predictors), with `#xx` escapes decoded. An encrypted file, LZW, a Crypt filter, the TIFF predictor or decoding past 256 MiB is refused (fail closed). Because names inside strings count too, a rare ordinary file (a link whose path contains `/Launch`, say) is refused, never the other way round.
  - These are active and always refused: `JavaScript`, `JS`, `Launch`, `RichMedia`, `XFA`, `SubmitForm` and `ImportData`, as `IPB-SEC-012` `pdf_active_content`.
  - `OpenAction`, `AA`, embedded files, `URI`, `GoToR` and `GoToE` are reported in `findings` and refused only if your route lists them in `pdf.refuseAlso`.
  - `pdf: { onActive: "flatten" }` needs a `flattenPdf` you pass. Its output is checked again, and anything active left is refused. **The platform ships no flattener yet** (owner question #208), so a flatten route without one refuses (`pdf_flatten_unavailable`).
- **Office (OOXML):**
  - Refused (`IPB-SEC-012` `office_macros`) if the file has a VBA project under any part name, ActiveX, Excel 4 macro sheets or a macro-enabled type.
  - Legacy `.doc`, `.xls` and `.ppt` are refused as `office_legacy`.
  - `office: { allowMacros: true }` admits both.
  - Every part is inflated within 256 MiB in total and 200:1 per part, so a zip bomb is `IPB-SEC-013`. Encrypted or damaged zips are refused.
- **Never throws for a file.** `findings` holds labels only (a PDF name, an SVG removal), never content.
- **Downloads:** every presigned STORAGE download except `PUBLIC_ASSETS` now signs `Content-Disposition: attachment` (`presignAttachment`), so a browser saves the file instead of rendering it on the store's origin. Inline preview needs a sandboxed origin of your own (IPB-02-44). An `<img>` still shows an image.

**Test your routes** with the corpus (`@IPB-02-AT-16`). A PNG/HTML polyglot, EICAR, an SVG with a script, two PDFs with JavaScript (one hidden in an object stream), two DOCX files with macros and a zip bomb are each refused or neutralised, and a clean file of every type you accept is released:

```ts
import { uploadCorpusContractCases } from "@infrabyx/testing";
for (const c of uploadCorpusContractCases())
  it(c.name, () => c.run({ accepts: route.accept, upload: (f) => myRoute(f) })); // scan + releaseUpload
```

**What to change:**

1. Call `releaseUpload` after the AV scan on every upload route, and store `record` (and `viewing`).
2. Finbyx: remove your PDF byte-check shim once this is in.
3. If you show PDFs inline from a presigned URL, move that to a sandboxed preview origin.
4. Whole-object test assertions on a presigned URL gain `response-content-disposition=attachment`.

## 7fb. Refuse zstd request bodies; never decode a zstd response (LDC-68, CVE-2026-124851; R1-D-294)

From the next `@infrabyx/connectors` minor (no migration, no setting, no environment variable). **Why:** Node.js 24.22.1 and 24.22.3 bundle zstd 1.5.7, which CVE-2026-124851 affects. body-parser 2.x (under `@nestjs/platform-express`) decodes a `Content-Encoding: zstd` request body with it before any guard, and a client that reads back what it sent may recover process memory. Node's `fetch` decodes a zstd response the same way.

```ts
// apps/api/src/app.ts (the reference app has this from now on)
import { refuseZstdBodies } from "@infrabyx/connectors/content-coding";

const app = await NestFactory.create(AppModule, { bodyParser: true });
app.use(refuseZstdBodies); // first: before Nest adds its body parsers at init, and before any guard
```

- **What it does:** a request whose `Content-Encoding` names `zstd` (any case, in a list or a repeated header; `x-zstd` too) gets 415 `IPB-SEC-010` with `reason: content_encoding`, `Accept-Encoding: gzip, deflate, br` and `Connection: close`. The body is never read. gzip, deflate, br and identity pass as before.
- **A product prefix:** `refuseZstdBodiesWith({ productPrefix: "LDC" })` answers `LDC-SEC-010`; `typeBase` sets your help base.
- **Plain Express or another Node server:** register it as the first middleware.
- **Outbound:** every adapter built on `createEgress` (every REST adapter in `connectors`) now refuses a zstd answer with `IPB-SEC-010` and never offers zstd. Wrap any fetch you inject into a platform package, or call yourself, in `refuseZstdFetch`:

  ```ts
  import { refuseZstdFetch } from "@infrabyx/connectors/content-coding";
  const ledger = new OhConsentLedger({ baseUrl, token, fetch: refuseZstdFetch(egressFetch) });
  ```

- **Test assertions:** a whole-object assertion on the headers an injected fetch received gains `accept-encoding: gzip, deflate, br`.
- **Adopt:**
  1. Move every `@infrabyx/*` pin together.
  2. Register `refuseZstdBodies` first in each API, and delete your own copy (ComplyCl's `refuseZstdBodies`, or any other).
  3. Wrap injected and direct fetches in `refuseZstdFetch`.
  4. Clear the `CVE-2026-124851` image finding by installing Debian's fixed `libzstd1` (§7fj), and drop its waiver. Keep `refuseZstdBodies` and `refuseZstdFetch`: Node.js 24.22.1's bundled zstd 1.5.7 is still affected.

## 7fc. SMS values are refused, never cut (PR-UDF-088; R1-D-296)

From the next `@infrabyx/contracts` and `@infrabyx/notify` minors (no migration, no setting). **Why:** NOTIFY cut an SMS value to 30 characters and the list to 10 variables without a word. RBC para 100AA (from 1 Jan 2027) needs the grievance officer's full details in recovery communications, so a cut value would breach it.

```ts
import { SMS_MAX_VARS, SMS_VAR_MAX_LENGTH, smsVars } from "@infrabyx/notify";

await notify.send(ctx, { class: "udf.recovery_notice", to, vars, deepLink, idempotencyKey });
// IPB-NTF-008 (422): meta.reason "sms_var_too_long" (class, variable, position, length, max)
// or "sms_too_many_vars" (count, max); never the value
```

- **When:** at `send`, `enqueue` and `notifyStaff` when an SMS delivery is planned, so nothing is written or sent; in `previewTemplate`; and at delivery, so a notification queued before you upgrade fails rather than sending a cut text.
- **Limits:** `SMS_VAR_MAX_LENGTH` (30) and `SMS_MAX_VARS` (10), also in `@infrabyx/contracts/ports`. Length is `String#length`, so an emoji counts two.
- **Adopt:**
  1. Move every `@infrabyx/*` pin together.
  2. Find every SMS template whose values can pass 30 characters (names, addresses, officer details) and split them across variables in the DLT template, or send that content by email or letter.
  3. Handle `IPB-NTF-008` where you send: it is definite; retrying the same values fails again.
  4. Drop any truncation or length check of your own in front of NOTIFY.

## 7fd. Integration databases from a template (LDC-67; R1-D-298)

From the next `@infrabyx/testing` minor (no migration, no setting). **Why:** each `startPostgres` call migrated a new database from scratch, about 3.4 s with the full platform set; a copy of a migrated template takes about 0.47 s.

- **Nothing to change:** on a shared server (`IPB_TEST_PG_URL`, as CI's service container) the first call for a migration set builds `tpl_<hash>` once; every call copies it. The copy is the suite's own, as before.
- **The set** is every migration file's content (platform and yours). Change, add or remove a file and a new template is built.
- **`template: false`** migrates the database itself: use it in a test of a migration's own behaviour (locks, `no-transaction` files).
- **`TestDatabase.template`** names the template used, or is undefined when the database was migrated itself.
- **Local servers** keep one template per set they have seen. Drop them whenever you like: `alter database tpl_… is_template false;` then `drop database tpl_…;`.

## 7fe. A local SECRETS store without Vault (LDC-65; R1-D-299)

From the next `@infrabyx/connectors` minor (one new platform setting, `int.secrets.local_file.enabled`, default false; no migration). **Why:** every product's local stack needed Vault for `seed:credentials`, or its own stub.

```ts
import { LOCAL_SECRETS_ENVS, LocalFileSecrets } from "@infrabyx/connectors/secrets";

const secrets = LOCAL_SECRETS_ENVS.includes(env.APP_ENV)
  ? new LocalFileSecrets({ appEnv: env.APP_ENV }) // .infrabyx/local-secrets.json
  : yourVaultOrSecretsManager;
```

- **Only `local` and `test`.** Any other `APP_ENV` is refused at construction (`IPB-PORT-001`, `local_only`), and the routing check refuses the adapter in staging and above.
- **The file** is `.infrabyx/local-secrets.json` by default (`file` to move it, `file: null` for memory). It is written 0600 under a lock, so a seed run and your API share it safely.
- **Adopt:**
  1. Point your seed adapters' `secrets` at it in local and test, as the reference app now does.
  2. Add `.infrabyx/` to your `.gitignore` and `local-secrets.json` to your pre-commit guard (the scaffold's copies have both).
  3. Never put a real credential in it.

## 7ff. Bureau reports and AA payloads are scanned before they are ready (PR-FBX-57; R1-D-304)

From the next `@infrabyx/connectors`, `contracts` and `testing` minors and the `fakes` patch (no migration, setting or dependency). **Why:** files from bureaus, account aggregators and the Connector Agent are untrusted input like any upload (IPB-02-44).

```ts
import { ClamavFileScan } from "@infrabyx/connectors/av";
import { CibilBureau } from "@infrabyx/connectors/bureau";
import { SetuAccountAggregator } from "@infrabyx/connectors/aa-fiu";
import { assertScannedClean } from "@infrabyx/contracts/ports";

const scan = new ClamavFileScan({ host: "clamav", storage }); // your FILE_SCAN adapter
const bureau = new CibilBureau({ storage, scan, appEnv: env.APP_ENV /* … */ });
const aa = new SetuAccountAggregator({ storage, scan, appEnv: env.APP_ENV /* … */ });

// Before parsing a stored report or FI payload:
assertScannedClean(report.scan!, report.sha256, "BUREAU");
```

- **Pass `scan`, or pulls refuse.** Without it the adapters still construct (1.x), but every completed pull and every fetch with a payload refuses `IPB-SEC-015` (`scan_required`) and stores nothing. Outside `local` and `test` they warn once at start-up (`warn` routes it to your logger). `scan` is required in 2.0.0.
- **What changes:** each file is quarantined, scanned and promoted to REGULATED only when CLEAN. EICAR is refused `IPB-SEC-011` (kept in quarantine for the AV owner); a scanner outage `IPB-SEC-015` (retry the pull or fetch later).
- **The ref carries the scan** (`report.scan`, `payload.scan`, optional in the type in 1.x, always set by the platform's adapters), and the object carries it as `ipb-scan-*` tags. Whole-object assertions in your tests now see `scan`.
- **Your QUARANTINE class** now receives these files too: grant your AV adapter read there, and keep the same named key references in QUARANTINE as in REGULATED (R1-D-240).
- **Tests:** run `bureauScannedWriteContractCases` / `aaScannedWriteContractCases` against your own adapters and stubs; the fakes attach a CLEAN scan.

**From the next `connectors` and `testing` patches (owner answer #216, R1-D-309, R1-D-310): the quarantined copy is removed once the promotion is verified.** Pass `removal`, the same `{ kernel, audit, context }` you give `PgDigilockerPullStore`:

```ts
const removal = { kernel, audit, context: (tenantId: string) => serviceContext(tenantId) };
const bureau = new CibilBureau({ storage, scan, removal, appEnv: env.APP_ENV /* … */ });
const aa = new SetuAccountAggregator({ storage, scan, removal, appEnv: env.APP_ENV /* … */ });
```

- **What it does:** after a CLEAN promotion the promoted copy is read back; only an equal SHA-256 is `ready`. Then, in one transaction, the ledger entry `connectors.scanned_write.quarantine_removed` (reason `promoted_clean_copy_removed`, both keys and the SHA-256) is written and the quarantined copy deleted. INFECTED and ERROR copies are never deleted.
- **New refusals, both `IPB-SEC-015` (retry later; `meta.quarantineKey` names the copy kept):** `promotion_unverified` (the promoted copy read back failed or different; both copies kept) and `quarantine_not_removed` (the delete or the entry failed and rolled back). `IPB-PORT-001` `tenant_mismatch` if `context` returns another tenant.
- **Without `removal`** the copy is kept as before and the adapter warns once at start-up outside `local` and `test`. `removal` is required with `scan` in 2.0.0.
- **Grant** the adapter's service principal delete on your QUARANTINE class.
- **Tests:** build the adapter with `quarantineRemovalHarness(storage).removal` and pass `removal: harness` (and `storage: harness.storage`) to the scanned-write cases.

## 7fg. `@infrabyx/regcalc` 1.0.0: the regulated lending figures, and their contract cases (LDC-66, PR-FBX-58; R1-D-312)

From the next release: a new package at **1.0.0** (pin it exactly, like every `@infrabyx/*` package), and a `@infrabyx/testing` minor. No migration, setting or environment variable. Runtime dependencies: `decimal.js` and `zod` only.

```ts
import { APP_M01, applicability, kfsApr, dlgMonitor, ewsScores } from "@infrabyx/regcalc";
import { defineRegcalcSuite, regcalcContractCases } from "@infrabyx/testing";

const apr = kfsApr({
  principal: "20000",
  annualRate: "0.15",
  frequency: "monthly",
  instalments: 24,
  oneTimeCharges: [
    { kind: "processing_fee", amount: "240" },
    { kind: "other_third_party", amount: "160" },
  ],
});
apr.disclosed.aprPercent; // "17.08": the higher of the APR on what is paid and on the unrounded instalment

const nbfc = applicability(APP_M01, {
  layer: "Middle Layer",
  cat: "Investment and Credit Company",
  assets: "2280" /* … */,
});
```

- **Numbers are decimal strings** (or `Decimal`s); a JavaScript `number` is refused `input_invalid`. Map a `RegcalcError` (`reason`, `field`, `status: 422`) to your validation problem.
- **Every result carries its basis** (the provision and the owner's model). Show it beside the figure.
- **Applicability never guesses:** a question the decision needs and the profile leaves blank gives `needs_answer` (show "Needs an answer"), where the owner's workbooks read a blank as "No".
- **LawDocsComply:** write a calculator over the figures a lender's system produces (any of `kfsFigures`, `kfsDisclosed`, `dlgMonitor`, `ewsScores`, `applicability`), and run `defineRegcalcSuite("lender", () => calc, regcalcContractCases(calc))`. **Finbyx and Udofin:** run the same cases over the adapter you compute with, so the three products agree by construction.
- **Packs:** the default parameter and rule packs ship in the package. A stricter tenant pack (a Board-approved internal limit) goes through your maker-checker, and the package refuses a pack looser than the regulatory floor (`rule_pack_invalid`).

## 7fh. ODS and ODT exports (regulatory templates item (b); R1-D-313)

From the next `@infrabyx/export` minor (no migration, setting or dependency). Registers and calculators export as **ODS** beside XLSX, CSV and PDF; documents as **ODT** beside PDF and DOCX (owner answer 5).

```ts
import { toOds, toOdt } from "@infrabyx/export";

const ods = toOds(sheets, { title: "CA-A01", created }); // the same XlsxSheet[] you pass toXlsx
const odt = toOdt({ title: "Deposit receipt", blocks }, { created }); // the same blocks as toDocx
```

- **The same models:** an `XlsxSheet` and a `DocxDocument` give an ODS and an ODT with the same values, the same checks (`cell_invalid` and the other reasons) and formula-neutralised text. Tabs, line breaks and runs of spaces are kept.
- **`ods_unsupported`:** a sheet using an XLSX-only feature (validations, protection, frozen columns, AutoFilter, fills, row layout, page set-up, conditional formats, formula cells, named ranges) is refused with the feature's name. Offer that register in XLSX only, or drop the feature for ODS.
- **Content types:** `application/vnd.oasis.opendocument.spreadsheet` (`.ods`) and `application/vnd.oasis.opendocument.text` (`.odt`).

## 7fi. Documents from your own `.docx` templates: DOCGEN `docxtemplater` (templates item (c); R1-D-314)

From the next `@infrabyx/connectors` and `testing` minors (no migration or setting). You tag your own `.docx` templates and keep them in your store; the adapter fills them.

```ts
import { DocxtemplaterDocgen, GotenbergDocgen } from "@infrabyx/connectors/docgen";

const gotenberg = new GotenbergDocgen({ baseUrl, storage, enabled: () => flags.gotenberg });
const docgen = new DocxtemplaterDocgen({
  storage,
  templates: { list: (t) => myStore.list(t), get: (t, id) => myStore.get(t, id) }, // id, version, { storageKey, sha256 }
  converter: {
    convertDocx: (d, f) => gotenberg.convertDocx(d, f),
    renderHtml: (r, c) => gotenberg.renderHtml(r, c),
  },
});
const r = await docgen.render({
  templateId: "deposit_receipt",
  data,
  format: "pdfa",
  outputPrefix: "tenant/tnt_x/deposits",
});
```

- **Tagging:** `{field}` and `{#rows}…{/rows}` only, with names of letters, digits and `_`. Decide conditions in your data, not in the template. Run `validateTemplate(file)` when you upload a template: it lists the problems, or `valid: true`.
- **Refusals** (`IPB-PORT-001` with `meta.reason`):
  - `binding_missing`: `meta.fields` names every unbound field;
  - `data_invalid`: a loop that is not an array of objects, or a field that is not text, a number or a boolean;
  - `template_unsafe`, `template_invalid`, `template_changed`;
  - `unsupported`: `html`, or `pdf` without a converter.
- **What is refused in a template:** macros, ActiveX, embedded objects, imported chunks, external links other than https hyperlinks, and INCLUDETEXT, INCLUDEPICTURE, DDE, LINK, IMPORT and DATABASE fields.
  - **Stricter since R1-D-766 (security):** the check reads the whole file with a strict XML reader, so the way a thing is written makes no difference. It also refuses the fields INCLUDE and RD, a field whose name comes from another field, a picture or drawing with an address, and a part that is not plain XML in UTF-8. The filled document is checked again. Files that Word saves pass. **Run `validateTemplate` over your stored templates once after the update:** one that is refused now has to be saved again without the part that is named.
- **Tests:** run `docgenTemplateContractCases` over your adapter with your own tagged template and the six hostile kinds (`DOCGEN_HOSTILE_TEMPLATES`).

## 7fj. Debian 12's fixed packages in your runtime images (CVE-2026-124851, CVE-2025-6020, CVE-2026-109518; R1-D-319)

No package release is needed for this: it is an image change. **Why:** Debian 12 now publishes fixes for `libzstd1`, the pam packages and apt, but no `node:24.22.1-bookworm-slim` image carries them yet. Each version below was confirmed in Debian's own archive (the bookworm-security Packages index, amd64 and arm64, 28 Nov 2026), not only in the scanner's database.

| Package                                                              | Fixed version              | Finding         | Waiver it replaces |
| -------------------------------------------------------------------- | -------------------------- | --------------- | ------------------ |
| `libzstd1`                                                           | `1.5.4+dfsg2-5+deb12u1`    | CVE-2026-124851 | R1-D-291, R1-D-294 |
| `libpam0g`, `libpam-modules`, `libpam-modules-bin`, `libpam-runtime` | `1.5.2-6+deb12u3`          | CVE-2025-6020   | R1-D-162           |
| `apt`, `libapt-pkg6.0`                                               | `2.6.2`                    | CVE-2026-109518 | R1-D-99            |
| `zlib1g` (added 30 Nov 2026, §7gh)                                   | `1:1.2.13.dfsg-1+deb12u1`  | CVE-2026-85091  | R1-D-111           |
| `libc6`, `libc-bin` (added 9 Dec 2026, §7gz)                         | `2.36-9+deb12u15`          | CVE-2026-136270 | none (new finding) |
| `login`, `passwd` (added 16 Dec 2026, §7io)                          | `1:4.13.1+dfsg1-0+deb12u1` | CVE-2026-150246 | none (new finding) |

- **Do:**
  1. Copy `infra/docker/debian-fixes.sh` into your repository (same path). It installs exactly these versions, fails the build if any other version lands, and clears apt's lists.
  2. In every runtime stage built on the Node base, run it **first**, while apt is still there, through a bind mount, so no layer keeps the script:

     ```dockerfile
     RUN --mount=type=bind,source=infra/docker/debian-fixes.sh,target=/tmp/debian-fixes.sh \
         --mount=type=secret,id=ca,required=false \
         sh /tmp/debian-fixes.sh \
         && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack ...
     ```

     A runtime whose build context is not the repository root (the platform's Compose MinIO) names the script's folder as an additional build context instead (`additional_contexts`).

  3. Remove the three waivers from your copy of `infra/docker/trivyignore.yaml`, and run your image scan as CI does: `trivy image --severity HIGH,CRITICAL` with the ignore file must pass with no entry for these three findings.
- **Behind a TLS-inspecting proxy** (a session container): pass the proxy's CA as the `ca` build secret, plus `--network host --build-arg https_proxy=$HTTPS_PROXY`. The script then reads the same archive over HTTPS, trusting that CA. Without the secret (CI), apt uses the image's own sources unchanged. Either way apt checks the archive's signatures.
- **Keep** `refuseZstdBodies` and `refuseZstdFetch` (§7fb): they guard the zstd 1.5.7 that Node.js 24.22.1 bundles, which this does not change.
- **Later:** when a Node base digest carries these versions, the script installs nothing new; it is removed with that base move.

## 7fk. Refuse zstd in your Next.js 16 proxy (PR-UDF-089, CVE-2026-124851; R1-D-320)

From the next `@infrabyx/connectors` and `@infrabyx/testing` minors (no migration, no setting, no environment variable). **Why:** FinbyxCl and UdofinCl each built a zstd refusal for their Next 16 proxies from §7fb's helpers. This is the shared one, so both can drop their copies.

```ts
// src/proxy.ts (Next 16; formerly middleware.ts)
import { NextResponse, type NextRequest } from "next/server";
import { refuseZstdInNextProxy } from "@infrabyx/connectors/content-coding";

// Match everything the app serves, health probes included.
export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };

export async function proxy(request: NextRequest) {
  const refused = refuseZstdInNextProxy(request, { productPrefix: "UDF" });
  if (refused) return refused; // first, before any other handling
  // ... your existing handling
  return NextResponse.next();
}
```

- **What it does:** when `Content-Encoding` names `zstd` (any case, in a list; `x-zstd` too) it returns a 415 `application/problem+json` response: `IPB-SEC-010` (or `<prefix>-SEC-010`), `reason: content_encoding`, `instance` the path without its query string, `trace_id` from `traceparent`, and `Cache-Control: no-store`. Otherwise it returns `undefined`. It never reads the body.
- **Health probes:** call it before anything else, and make sure your `matcher` does not exclude the health paths. If your probes must skip the rest of the proxy, return `NextResponse.next()` for them **after** the refusal.
- **`Accept-Encoding` on the 415:** the helper sets `Accept-Encoding: gzip, deflate, br` (RFC 9110 §15.5.16 says a 415 for a content coding "should" list the accepted codings). Next 16 strips `Accept-Encoding` from proxy responses, so behind Next the 415 arrives without it; FinbyxCl recorded the same. Nothing to do: the problem's `detail` names the accepted codings.
- **No `Connection: close`:** unlike `refuseZstdBodies`, the proxy does not own the connection, so it does not set one.
- **Prove it:** run the contract cases against your own `proxy`:

  ```ts
  import { NextRequest } from "next/server";
  import { nextProxyZstdContractCases } from "@infrabyx/testing";
  import { proxy } from "../src/proxy";

  for (const c of nextProxyZstdContractCases({
    code: "UDF-SEC-010",
    healthPaths: ["/health/live", "/health/ready"],
    toRequest: (r) => new NextRequest(r),
  }))
    it(c.name, () => c.run(proxy));
  ```

  Use requests on synthetic data only. A case for the allowed codings may reach your later handling, so give the test what that handling needs, or let it answer as it would for a signed-out visitor.

- **Adopt:**
  1. Move every `@infrabyx/*` pin together.
  2. Call `refuseZstdInNextProxy` first in each Next proxy, and delete your own copy.
  3. Add the contract cases.
  4. Keep `refuseZstdBodies` in your Nest APIs (§7fb): the proxy guards the Next app, not the API process.

## 7fl. Issue a document: render, review or approve, sign, archive (`DocumentIssuer`; templates item 2; R1-D-321)

From the next `@infrabyx/workflow` minor, with migration `workflow/0006_document_issue.sql` (applied by `infrabyx-migrate`; expand-only). There is no setting and no environment variable. **Why:** every product issues sanction letters, receipts, notices and register extracts the same way: render, have them checked, sign where needed, and keep them. The owner's rules (R1-D-318) are kept in one place.

```ts
import { DOCUMENT_ISSUE_ACTION, DocumentIssuer } from "@infrabyx/workflow";

const issuer = new DocumentIssuer({ kernel, audit, docgen, storage, esign, approvals })
  .registerTemplate("sanction_letter", { signing: "required" })
  .registerTemplate("board_notice", { signing: "none" }); // a notice, a register extract, an MIS report
approvals.register(DOCUMENT_ISSUE_ACTION, issuer.approvalPolicy({ checkerRoles: ["ORG_CHECKER"] }));

// A signed document, under maker-checker:
const d = await issuer.issue(ctx, {
  templateId: "sanction_letter",
  data, // CONFIDENTIAL; only its SHA-256 is kept
  format: "pdf",
  outputPrefix: `tenant/${ctx.tenantId}/loans`,
  signers, // required for a signing template; only their SHA-256 is kept
  approval: { riskClass: "R3" },
  retainUntil, // your retention rule's date; it must be later than now
});
// ...the checker approves in the Work Inbox; the executor marks it approved...
await issuer.sendForSignature(ctx, d.id, { signers }); // the same signers
// ...on the ESIGN webhook, or a timer:
await issuer.completeSigning(ctx, d.id);
await issuer.archive(ctx, d.id); // the signed file and its unsigned render, write-once
```

- **The owner's rules:**
  - A template registered `signing: "required"` is refused without signers and is never archived unsigned.
  - A template registered `signing: "none"` is refused with signers. It is archived only after a person **other than its issuer** calls `review` (never an agent), or after its approval where your rules ask for maker-checker.
  - A signed document's unsigned render is archived too, with the same retention.
- **States:** `rendered`, `reviewed`, `approval_pending`, `approved`, `signing`, `signed`, `archived`, or else `rejected`, `expired` or `failed` (with `failureReason`).
- **Retries:** call any step again and it changes nothing. A refused step throws `DocumentIssueError` (409) with a `reason`: `template_unregistered`, `signers_required`, `signers_not_expected`, `signers_changed`, `format_not_signable`, `retention_invalid`, `render_unverified`, `approval_unavailable`, `approval_mismatch`, `review_not_applicable`, `not_signable`, `not_archivable`, `hash_mismatch` or `esign_unavailable`.
- **Signing templates** render as `pdf` or `pdfa`.
- **Agents:** an agent may issue. It never reviews, and without an approval it never sends for signature.
- **Archive:** REGULATED under `tenant/<tenant>/document_archive/` (`archiveModule` to change it), write-once with `retainUntil`; the record holds both keys and SHA-256s. Your STORAGE must allow REGULATED writes there.
- **Not stored:** the data and the signers' details. Keep what you need in your own tables.
- **Adopt:** move every `@infrabyx/*` pin together, run `infrabyx-migrate`, register your templates and the approval policy, and replace your own render-sign-archive code.

## 7fm. Register definitions, the layout check and the export (templates item (a), part 1; R1-D-322)

From the next `@infrabyx/contracts` and `@infrabyx/export` minors (no migration, no setting, no environment variable). The row store, `@infrabyx/registers`, comes next (ADR-0016). **Why:** one definition per register drives the layout check, row validation and the four export formats, so the filed headers never drift.

```ts
import {
  assertLayout,
  definitionFromIndex,
  RegisterDefinition,
} from "@infrabyx/contracts/registers";
import { readXlsx, registerExport } from "@infrabyx/export";

// Start from the filed record (your copy of CA-A01's entry in `template index.json`):
const draft = definitionFromIndex(caA01, { version: "1.0.0" });
// ...set types, `required`, sources and data classes on draft.sheets[0].columns...
const def = RegisterDefinition.parse(draft);
// An uploaded workbook must have the filed sheets, labels and order:
assertLayout(
  def,
  readXlsx(upload).map((s) => ({ name: s.name, cols: s.rows[0]!.map(String) })),
);
// Export (rows keyed by column key, per sheet):
const xlsx = registerExport(def, { Calendar: rows }, "xlsx"); // also "csv", "pdf", "ods"
```

- **Refusals:** `RegisterError` (422) with `reason` `layout_mismatch`, `row_invalid` or `definition_invalid`, and every problem listed. Layout problems are `sheet_missing`, `sheet_unknown`, `column_missing` (with `required`), `column_unknown` and `column_order` (both columns of each pair). Row problems are `required`, `type`, `enum` and `unknown_key`, named `Sheet[row].column` in an export.
- **Columns:** types `text`, `number`, `integer`, `boolean`, `date` (`YYYY-MM-DD`), `datetime` (ISO 8601) and `enum` with its values. Each column has a data class; SECRET is refused. Retention is at least eight years.
- **`definitionFromIndex`** gives text columns, not required, CONFIDENTIAL. Narrow the types, `required`, `source` and data classes for your register, and give it a version.
- **Formats:**
  - csv is formula-neutralised;
  - the xlsx has an AutoFilter; ODS cannot carry one;
  - a `pdf` with Indic text is refused in-process: pass `registerPdfDocument(def, rows)` to `renderPdf` (DOCGEN) instead.
- **Adopt:** move every `@infrabyx/*` pin together, then define your registers from the filed index and use `assertLayout` on uploads. The row store (part 2) will take these definitions unchanged.

## 7fn. The register row store, `@infrabyx/registers` (templates item (a), part 2; R1-D-323)

Published at **1.0.0** (R1-D-335; ADR-0016). Install `@infrabyx/registers`; `infrabyx-migrate` then applies `registers/0001_init.sql` and `0002_sealed.sql` (it is in the platform list), and skips them where the package is not installed.

```ts
import { REGISTER_ROW_ACTION, RegisterStore } from "@infrabyx/registers";

const store = new RegisterStore({ kernel, audit, approvals, ledger: auditService }).define(def);
approvals.register(REGISTER_ROW_ACTION, store.approvalPolicy({ checkerRoles: ["ORG_CHECKER"] }));

const v1 = await store.create(ctx, "CA-A01", "Calendar", { data });
await store.correct(ctx, v1.rowId, { data: fixed, approval: { riskClass: "R2" } }); // pending until a checker approves
const page = await store.list(ctx, {
  code: "CA-A01",
  sheet: "Calendar",
  where: { status: "Open" },
});
const { versions, ledger } = await store.history(ctx, v1.rowId);
```

- **Never deleted, never edited:** a correction is a new version. The database refuses a delete before `retain_until`, any change to a version's content, and a truncate. There is no purge.
- **Checked on write:** every value is checked against the definition (§7fm). `data` keeps values up to CONFIDENTIAL; a REGULATED column is sealed apart with field encryption (§7fr).
- **Maker-checker:** with `approval`, the change waits as `pending`, and a checker other than the maker approves it in the Work Inbox. `refreshApproval` records a rejection.
- **Lists:** exact-match filters on up to 8 columns, 1 to 200 rows per page, and an opaque cursor.

## 7fo. Your own roles on your seed personas (LDC-69; R1-D-325)

From the next `@infrabyx/seed` and `@infrabyx/testing` minors (no migration, no setting, no environment variable).

```ts
// the module you pass to `infrabyx-seed --adapters`
export const seedAdapters = {
  secrets,
  identity,
  personaRoles: {
    "test.compliance_head": ["LDC_COMPLIANCE_HEAD"],
    "test.control_owner": ["LDC_CONTROL_OWNER"],
  },
};
```

- **What happens:** each named persona is seeded with its platform role, then yours. That reaches the IdP, the tenant membership, and the credentials file's Role column (`ORG_OWNER, LDC_COMPLIANCE_HEAD`). `checkCredentialsFile(text, product, superAdminEmail, personaRoles)` checks it.
- **Refused before anything is written (`IPB-SEED-003`):** a role not named `<PRODUCT>_<NAME>` (so `ORG_`, `PLT_` and other products' roles), an unknown persona key, a platform-tenant persona, more than 8 roles, or a repeat.
- **`runSeed` and `generateCredentials`** take `personaRoles` too, if you call them yourself.
- **Prove it:** run `seedPersonaRoleContractCases(product, personaRoles)` from `@infrabyx/testing` with your own roles.
- **Adopt:** move every `@infrabyx/*` pin together, export `personaRoles`, run the cases, regenerate `SEED_CREDENTIALS.md` locally (it is never committed), and update any test that reads its Role column.

## 7fp. Digital checklists with maker-checker sign-off and evidence (`ChecklistService`; templates item (d); R1-D-326)

From the next `@infrabyx/workflow` minor, with migration `workflow/0007_checklist.sql` (expand-only), and the next `@infrabyx/hlp` patch (two help entries).

```ts
import { ChecklistService } from "@infrabyx/workflow";

const checklists = new ChecklistService({ kernel, audit, inbox, storage }).define({
  code: "AA-A01",
  title: "FIP and FIU Onboarding Checklist",
  version: "1.0.0",
  items: [{ id: "c1", text: "Regulatory status verified …", evidenceRequired: true } /* … */],
});
const run = await checklists.start(ctx, "AA-A01", { subjectRef: fipId });
await checklists.mark(ctx, run.id, "c1", { state: "met", evidence: [{ storageKey, sha256 }] });
await checklists.signOff(ctx, run.id, { mfa: claims.mfa, iat: claims.iat }); // maker, then a different checker
```

- **Refused (`ChecklistError`, 409, `reason`):** `reason_required`, `evidence_required`, `evidence_unverified`, `items_open`, `run_signed`, `item_unknown` and `checklist_unknown`. A signer who is not freshly multi-factor gets `IPB-SEC-001` with `step_up`; answer it with `stepUpChallenge` (RFC 9470). A checker who is the maker gets `IPB-SEC-007`, and an agent gets `IPB-SEC-004`.
- **Evidence:** pass the STORAGE key and SHA-256 of the file `releaseUpload` released. With `storage` given, each file is read back and hashed.
- **A `not_met` check** raises one Work Inbox task (`hlp.checklist.item_not_met`) for the checklist's `followUpRole`.
- **Adopt:** move every `@infrabyx/*` pin together, run `infrabyx-migrate`, define your checklists from the filed templates, guard which roles may sign each one, and pass the signer's verified claims to `signOff`.

## 7fq. A clean install without the `@emnapi` peer warning (LDC-70; R1-D-327)

From the next `@infrabyx/connectors` patch. No change on your side.

- **Why:** the rules engine's WASI build (`@gorules/zen-engine-wasm32-wasip1`, installed on every platform) pins `@emnapi/core` and `@emnapi/runtime` 2.0.0-alpha.6. A fresh install picked `@napi-rs/wasm-runtime` 1.2.7, which no longer accepts that version, so pnpm warned "unmet peer `@emnapi/core`".
- **Fix:** `connectors` now depends on `@napi-rs/wasm-runtime` 1.2.5, whose peer range accepts it, and pnpm resolves the rules engine's copy to the same version.
- **Adopt:** move every `@infrabyx/*` pin together and run `pnpm install`. The warning goes, and if you added an override or `peerDependencyRules` entry for it, remove it.
- **What remains:** pnpm 10's "Ignored build scripts" notice is yours to settle with `onlyBuiltDependencies`. The two deprecated subdependencies (`@opentelemetry/sdk-trace-base`, `node-abort-controller`) are upstream.

## 7fr. REGULATED register columns, sealed (`@infrabyx/registers`; R1-D-330)

With migration `registers/0002_sealed.sql` (expand-only) and the next `@infrabyx/contracts` minor (`RegisterColumn.lookup`). The filed KYC, CKYC and screening registers can now hold identity numbers.

```ts
import { BlindIndexer, loadBlindIndexRoot } from "@infrabyx/crypto";
import { FieldCrypto, tenantFieldKeyId } from "@infrabyx/tenancy";
import { REGISTER_LOOKUP_SCOPE, RegisterStore } from "@infrabyx/registers";

const store = new RegisterStore({
  kernel,
  audit,
  approvals,
  fieldCrypto: new FieldCrypto({ kms, keyIdFor: (t) => tenantFieldKeyId(kms, t) }),
  blindIndex: new BlindIndexer({
    product: "fbx",
    scope: REGISTER_LOOKUP_SCOPE,
    current: await loadBlindIndexRoot(secrets, { appEnv, product: "fbx" }),
  }),
  revealRule: (ctx, r) => ctx.principal.roles.includes("FBX_KYC_OFFICER"), // yours
}).define(kycA20); // "KYC Identifier": { dataClass: "REGULATED", lookup: true }

const v = await store.create(ctx, "KYC-A20", "CKYCR Log", { data }); // v.sealed: ["kyc_identifier"]
const page = await store.list(ctx, {
  code: "KYC-A20",
  sheet: "CKYCR Log",
  where: { kyc_identifier: id },
});
const { kyc_identifier } = await store.reveal(ctx, v.rowId, {
  columns: ["kyc_identifier"],
  purpose: "CKYCR upload check",
});
```

- **Sealed, not in `data`:** a REGULATED value is kept encrypted under the tenant's key in `registers.row_sealed`; `get` and `list` return the version without it and name it in `sealed`. The tenant's key must exist (`kms.createTenantKey` at provisioning).
- **Reveal:** your `revealRule` decides; without one every reveal is refused. Platform roles and agents are always refused. Each reveal is in the ledger with its columns and purpose. Export what you reveal with `registerExport` as before.
- **Lookup:** only a REGULATED `text` or `integer` column with `lookup: true` can be filtered, by exact value, normalised for case and spaces; any other REGULATED filter is refused. Keep the blind-index root in SECRETS (§ blind-index keys) and rotate it with `previous`.
- **Kept as the row is:** a sealed value is never changed and never deleted before the version's `retain_until`.
- **Adopt:** move every `@infrabyx/*` pin together, run `infrabyx-migrate`, class each identity column REGULATED (with `lookup` where you search by it), pass `fieldCrypto`, `blindIndex` and `revealRule`.

## 7fs. The QUARANTINE bucket in the platform Terraform (PR-FBX-59; R1-D-331)

`infra/terraform/modules/{aws,azure,gcp}/object_storage` (and `platform`) now create the QUARANTINE bucket of `contracts` `BUCKET_CLASSES` beside the five classes. The `buckets` output is unchanged; `storage.quarantine` is new. No environment is applied by the platform.

```hcl
module "platform" {
  source = "…/modules/aws/platform"
  # …
  quarantine_kms_key_arn = "" # the platform key; or a named tenant key's ARN
}

resource "aws_iam_role_policy_attachment" "api_quarantine" {
  role       = aws_iam_role.api.name # your API's service-account role
  policy_arn = module.platform.storage.quarantine.policies.api.arn
}
resource "aws_iam_role_policy_attachment" "av_quarantine" {
  role       = aws_iam_role.av_engine.name
  policy_arn = module.platform.storage.quarantine.policies.av_engine.arn
}
```

- **The bucket:** `<name>-quarantine` (Azure: the account `<compact>quar`, container `objects`). Private, versioned and TLS only; never locked and never copied to DR, because its copies are deleted once promoted. Set `int.storage.bucket.{class}` for QUARANTINE to `storage.quarantine.bucket`.
- **The key:** the platform key, or a named tenant key (`quarantine_kms_key_arn` on AWS, `quarantine_key_id` on Azure and GCP). A named key's policy must also let the STORAGE role describe it for `keyRefStatus` (R1-D-239).
- **The policies:** `api` for the API's service account (write, remove, and the object read the adapter makes before a remove); `av_engine` for the AV engine (read). AWS returns managed policy ARNs and their JSON; Azure custom role definition ids with their scope (`azurerm_role_assignment`); GCP custom role ids (`google_storage_bucket_iam_member` on the bucket).
- **Removed uploads** leave a non-current version; a lifecycle rule now expires it after 30 days (§7fw; owner answer #229).
- **Adopt:** move your module pin, plan, attach the two policies to your own roles, and drop your own QUARANTINE bucket definition.

## 7ft. The KFS's loan terms on `KFSIssued` (PR-UDF-090; R1-D-332)

From the next `@infrabyx/contracts` minor. Additive and optional (Ecosystem §3.4): a payload without it validates exactly as before, so nothing changes for a producer that does not send it.

```ts
import { KfsIssuedData } from "@infrabyx/contracts/events";
import { kfsFigures } from "@infrabyx/regcalc";

const kfs = KfsIssuedData.parse(event.data);
if (kfs.loan_terms) {
  const { annual_rate_bp, rate_type, frequency, instalment_count, disbursal_date } = kfs.loan_terms;
  // frequency is regcalc's own ("monthly", "fortnightly", "weekly", "quarterly"): recompute as is.
}
```

- **Strict:** `annual_rate_bp` (integer basis points), `rate_type` (`FIXED`, `FLOATING`), `frequency` (`@infrabyx/regcalc` `FREQUENCIES`, lower case; not the offer's upper-case `INSTALMENT_FREQUENCIES`), `instalment_count` (1 to 1,200, regcalc's `MAX_INSTALMENTS`) and `disbursal_date` (ISO date). All five are required inside it, and an unknown key is refused.
- **Charges:** a producer that sends `loan_terms` should give each `charges[]` entry its `recurrence` (`ONE_TIME`, `RECURRING`), so a consumer can recompute the APR.
- **Consumers:** read it when present, never assume it. `KFSIssued` stays a regulated message: verify its JWS first (§ origination).
- **Adopt:** move every `@infrabyx/*` pin together; producers may start sending it at once.

## 7fu. Obligation tasks from a filed list (`ObligationLibrary`; templates item (e); LDC-71; R1-D-333)

From the next `@infrabyx/workflow` minor, with migration `workflow/0008_obligation.sql` (expand-only), and the next `@infrabyx/hlp` patch (two help entries).

```ts
import { ObligationLibrary, nextDue, type Recurrence } from "@infrabyx/workflow";

const obligations = new ObligationLibrary({ kernel, audit, inbox, storage });
await obligations.import(ctx, "CA-TODO", {
  rows, // the filed rows, keyed by their labels (the 13-column or the advisories' 7-column layout)
  frequencies: reviewed, // your reviewed table: filed text => Recurrence
  responsible: { "Company Secretary": "LDC_COMPANY_SECRETARY" /* … */ },
});
await obligations.schedule(ctx); // one open Work Inbox task per row, the next due one
await obligations.recordEvent(ctx, "AGM", { occurredAt, ref: agmId }); // event rows
await obligations.complete(ctx, taskId, { evidence: [{ storageKey, sha256 }] });
const rows = await obligations.rows(ctx, "CA-TODO"); // as filed, Status and Evidence location written back
```

- **The vocabulary (`Recurrence`):**
  - `{ kind: "once", on }`;
  - `{ kind: "period", period, due? }`, where the period is `daily` to `annual`. Months to years follow the financial year (April by default, `fiscalYearStartMonth`). `weekly` and `fortnightly` need an `anchor`, and `due` is a span after the period's end.
  - `{ kind: "event", event, offset }`, where the offset is a span `before` or `after`;
  - LDC-71: `{ kind: "interval", every, anchor, due? }`.
  - A span is `{ count, unit }`, the unit `hours`, `days`, `weeks`, `months`, `years` or `business_days`.
- **Business days** need a `BusinessCalendar` (`isBusinessDay(date)`); without one they are refused `business_calendar_required`. The platform has no calendar yet.
- **Never guessed:** a filed `Frequency / timeline` or `Responsible` missing from your tables refuses the whole import (`frequency_unmapped`, `responsible_unmapped`), and `error.values` lists each one for a person to map. The 70 filed lists carry 879 distinct frequency texts, so the reviewed table is yours.
- **Due dates:** a date-only due falls at the end of that day at the tenant's offset (`utcOffsetMinutes`, +05:30 by default). `nextDue` and `eventDue` are pure, so you can show a schedule before importing.
- **Completing** needs evidence (STORAGE key and SHA-256, read back when `storage` is given). It resolves the inbox task, writes `Status` and `Evidence location` back, and raises the next occurrence. An agent never completes a task.
- **Re-importing** updates rows by `Sr.` and keeps their status and evidence.
- **Adopt:** move every `@infrabyx/*` pin together and run `infrabyx-migrate`. Review your lists' frequency texts into a table, then import, schedule on your own timer, and record your events.

## 7fv. The template library: download, fill, upload back (`TemplateLibrary`; templates item (f); R1-D-334)

From the next `@infrabyx/cms` minor, with migration `cms/0006_template_library.sql` (expand-only).

```ts
import { TEMPLATE_SUBMISSION_ACTION, TemplateLibrary } from "@infrabyx/cms";
import { releaseUpload } from "@infrabyx/connectors/upload";

const library = new TemplateLibrary({ kernel, audit, storage, approvals });
approvals.register(
  TEMPLATE_SUBMISSION_ACTION,
  library.approvalPolicy({ checkerRoles: ["LDC_CCO"] }),
);

// once, in the platform context: the owner's file, already in STORAGE
await library.publish(platformCtx, "ABAC-A01", {
  title,
  version: "1.0.0",
  storageKey,
  sha256,
  contentType: DOCX,
  // approvalRequired: omit it. Every template needs approval unless the owner marked it exempt.
});
const { url, sha256 } = await library.download(ctx, "ABAC-A01"); // a 300 s attachment URL
const release = await releaseUpload({ bytes, declaredType: DOCX, scan }, route, pipelineOptions);
const s = await library.submit(ctx, "ABAC-A01", {
  version: "1.0.0",
  release,
  storageKey: `tenant/${tenantId}/library/${ulid}.docx`,
});
// s.state: "pending" for a checker ("accepted" only for an exempt template); s.stale
```

- **Templates** are published in the platform context at their SHA-256, which is read back from STORAGE (`hash_mismatch` otherwise). Every tenant reads them. A version never changes; publish a new one.
- **Approval (owner answer #230; cms 1.3.0):** every template's filled copies need a reviewer's approval before their first use, unless the owner has marked the template exempt. Register `TEMPLATE_SUBMISSION_ACTION` with your checkers and pass `approvals`. Omit `approvalRequired` when you publish.
  - `approvalRequired: false` is refused (`approval_exemption_refused`) unless the code is in `TEMPLATE_APPROVAL_EXEMPT`. That list is the owner's, held in the platform and empty today; you cannot add to it. Ask through `docs/platform-requests.md`.
  - A version you published with `false` under cms 1.2.0 is now read as needing approval. Its new submissions wait for a checker.
  - A pending submission is approved by a checker who is not the maker; `refreshApproval` records a rejection.
- **Submissions** must be what `releaseUpload` released (`upload_refused` otherwise), with the bytes it released (`hash_mismatch`). They are kept CONFIDENTIAL under your tenant's prefix (`storage_key_invalid` otherwise) and linked to the version. They are flagged `stale` if a newer version exists.
- **Adopt:** move every `@infrabyx/*` pin together and run `infrabyx-migrate`. Put the owner's files in STORAGE and publish them with their SHA-256 from `SHA256SUMS`. Route the filled copies through your upload pipeline.

## 7fw. QUARANTINE leftovers expire after 30 days (owner answer #229; R1-D-338)

`infra/terraform/modules/{aws,azure,gcp}/object_storage` now put a lifecycle rule on the QUARANTINE bucket, and on no other. It is the owner's approved deletion policy (#216; DPDP Act s. 8(5) and 8(7)): the noncurrent versions a removal leaves behind go 30 days after they became noncurrent, and **no current object is ever expired**, so INFECTED and ERROR copies stay for your AV owner to review. No environment is applied by the platform.

| Cloud | What the rule does                                                                                                                                                                                                    |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AWS   | Noncurrent versions and noncurrent delete markers expire 30 days after they became noncurrent; a delete marker with nothing behind it is then removed                                                                 |
| GCP   | Noncurrent versions are deleted 30 days after they became noncurrent (GCS has no delete markers); the bucket's GCS soft delete (7 days, the service default) follows                                                  |
| Azure | Previous versions are deleted 30 days after their data was written (Azure cannot count from when they became previous); the account's 30-day blob soft delete keeps them recoverable for 30 days more (owner, 29 Nov) |

- **The 30 days are fixed** in the module, not a variable: changing them changes the owner's deletion policy, so ask through `docs/platform-requests.md`.
- **INFECTED and ERROR copies:** the rule never touches them while they are current. Once your AV owner deletes one after review, its leftover follows the same rule. On Azure that leftover goes into soft delete at the next daily run if it was written more than 30 days earlier, and is erased 30 days later.
- **Keep your QUARANTINE copies current only while they wait:** your scanned-write path removes a copy once it is promoted, as before (§7fs).
- **Adopt:** move your module pin and plan. Expect one new resource on AWS (`aws_s3_bucket_lifecycle_configuration.quarantine`) and Azure (`azurerm_storage_management_policy.quarantine`), and an in-place change to the QUARANTINE bucket on GCP. Nothing else changes.

## 7fx. The APR on actual dates, and a faster solve (`@infrabyx/regcalc` 1.1.0; PR-FBX-60, PR-UDF-091; R1-D-340, R1-D-341)

```ts
import { aprNominalOnDates, kfsAprOnDates } from "@infrabyx/regcalc";

// Each flow with its period's share of a year by your own day count (15 days at Act/365: 15/365).
const r = aprNominalOnDates("19600", [{ amount: "970", fraction: "0.0833…" } /* … */]);
// r.method "nominal_on_dates", r.aprPercent "17.10"

const k = kfsAprOnDates({ netAmount: "294000", paid: chargedFlows, unrounded: unroundedFlows });
// k.disclosed: the higher of k.paid and k.unrounded (R1-D-306)
```

- **The method (PR-FBX-60):** the annual rate i with net = Σ amount_k ÷ Π_{j≤k} (1 + i × fraction_j), the RBC Annex illustration's annualisation on each period's actual share of a year. With every period a twelfth it equals `aprEqualPeriods` at 12 a year (RBI's 17.07 % on the Annex loan); with no charge it is the contract rate. It is not `aprActualDates`, which is an Act/365 XIRR compounded yearly.
- **Your schedule, your fractions:** pass each period's share of a year as your day count computes it, the first period from disbursement. A zero fraction is refused (`input_out_of_range`). `kfsApr` is unchanged; use `kfsAprOnDates` when you disclose on actual dates.
- **Contract cases:** FinbyxCl's APR-G1 to APR-G6 and its no-charge cases run in regcalc's own tests (`fixtures/fbx-apr-on-dates.json`). FinbyxCl switches when its oracle tests pass on this function.
- **Faster (PR-UDF-091):** every APR solve (`periodicIrr`, `aprEqualPeriods`, `aprActualDates`, `aprNominalOnDates`, and so `kfsFigures`, `kfsApr` and `kfsChecks`) returns the same Decimal as 1.0, to the last digit, about ten times faster on long loans: 240 instalments 377 ms → 37 ms for one solve; a 360-instalment `kfsApr` and `kfsChecks` about 120 ms.
- **Adopt:** move to `@infrabyx/regcalc` 1.1.0. Nothing else changes; no migration, setting or environment variable. UdofinCl may move its `apr-check` test back to its own long loans.

## 7fy. The `app-m01-nbfc` pack corrected: DNBS13, FMR and FUA (`@infrabyx/regcalc` 1.1.1; PR-FBX-64; R1-D-343)

`APP_M01` is now pack **1.0.1** (effective from 27 Nov 2026, as before). Two returns of the filed model differed from the Supervisory Returns Directions (RBI/DoS/2026-27/466) para 21, and the pack now follows the Directions:

| Return                     | 1.0.0 (the filed model)                     | 1.0.1                                                                                                                                                     |
| -------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DNBS13 (item 10)           | Confirm ("NBFCs with overseas investments") | **Applies to every NBFC**, whatever its category, classification and asset size; a NIL return when there is none                                          |
| FMR and FUA (items 17, 18) | Applies to every NBFC                       | Applies to the **Upper and Middle Layers**, and to the **Base Layer from ₹500 crore**; a Base Layer NBFC with no asset size answered gives `needs_answer` |

- **Nothing else changes:** every other policy, committee, return and check gives the same result as 1.0.0, and the oracle test proves it on both APP-M01 oracles.
- **Contract cases:** `regcalcContractCases`' APP-M01 case now expects DNBS13 `Applies` for the worked example's Middle Layer NBFC. Move `@infrabyx/regcalc` and `@infrabyx/testing` together.
- **If you store results:** a profile evaluated on 1.0.0 shows DNBS13 as Confirm, and a Base Layer NBFC under ₹500 crore shows FMR as Applies. Re-run `applicability` on 1.0.1 and keep the pack's version with the result.
- **FinbyxCl:** your SR resolver stays the source of what you file; show the pack's result beside it.
- **Open point (owner question #231):** whether the ₹500 crore threshold also limits the Middle Layer. Only a deposit-taking Middle Layer NBFC under ₹500 crore would change.
- **Adopt:** move to `@infrabyx/regcalc` 1.1.1 and `@infrabyx/testing` with it. No migration, setting or environment variable.

## 7fz. `DisbursementFailed`, the shared schema (`@infrabyx/contracts` 1.59.0; PR-UDF-092; R1-D-344)

```ts
import { DisbursementFailedData, ORIGINATION_EVENTS } from "@infrabyx/contracts";

const spec = ORIGINATION_EVENTS.DisbursementFailed; // in.infrabyx.servicing.DisbursementFailed.v1
const d = DisbursementFailedData.parse(event.data); // strict: an unknown field is refused
// d.loan_id, d.attempt (from 1), d.reason_code, d.reason_text?, d.next_step_code, d.next_step_text,
// d.failed_at, and d.application_id and/or d.lsp_application_ref
```

- **Lender → LSP, keyed `(loan_id, attempt)`, subject `loan_id`** (§6.3). Each payout attempt has its own number; a retry that settles is a `LoanDisbursed` for the same `loan_id`.
- **The lender's words** (`reason_text`, `next_step_text`) are plain text, at most 500 characters, with no link and no run of nine digits, so no account number reaches a borrower's screen.
- **Not signed yet:** §3.6 does not list it, so `regulated` is false. Proposal PR-053 asks the owner to list it. UdofinCl may keep requiring the JWS (stricter).
- **A payout returned after `LoanDisbursed`:** not sent as this event until the owner decides PR-053 §3 (owner question #232); the schema has no returned-payout field. Keep holding a failure after a disbursement, as UdofinCl does.
- **Mock lender:** `FakeLender.failDisbursement(applicationId)` emits one; the origination contract cases cover it when your lender has the method.
- **Adopt:** move to `@infrabyx/contracts` 1.59.0 and replace your interim carrier with `DisbursementFailedData`. UdofinCl: its `DisbursementFailedInterim` has the same fields. The differences: the shared attempt goes up to 999 (yours 99); a reference is 3 to 128 characters (the shared `ref`; yours 1 to 80), so a one- or two-character id is refused; a code may be 64 characters (yours 40).

## 7ga. A working-day calendar for the share-loan cure (`@infrabyx/regcalc` 1.2.0; PR-FBX-61; R1-D-345)

```ts
import { holidayCalendar, shareLtv } from "@infrabyx/regcalc";

const calendar = holidayCalendar(exchangeHolidays2026); // ["2026-10-02", …], your source
const [r] = shareLtv(loans, "2026-10-13", undefined, { calendar });
// r.workingDaysSinceShortfall 7, r.cureDueOn "2026-10-13", r.status "AMBER"
```

- **CF para 106(1) gives seven working days** to make good a shortfall. Without a calendar `shareLtv` counts Monday to Friday, as LEND-M01 does, so a cure that spans a holiday ends a day early. Pass your calendar.
- **Any calendar of the shape `{ isBusinessDay(date): boolean }`** works, `@infrabyx/workflow`'s `BusinessCalendar` included. `holidayCalendar(dates)` gives Monday to Friday without the listed dates. regcalc ships no holiday list (owner question #233).
- **`cureDueOn`** is the cure's last working day; RED starts the working day after it. `addWorkingDays` and `networkDays` take the same calendar.
- **Contract cases:** give your calculator a `shareCure` method; `regcalcContractCases` then runs `SHARE_CURE_CASES` (five cures with holidays in the window).
- **Adopt:** move to `@infrabyx/regcalc` 1.2.0 and `@infrabyx/testing` with it. FinbyxCl may pass its calendar instead of the due date it computes. No migration, setting or environment variable.

## 7gb. RATIO-M01 and SEC-M01: the ratio rules and the securitisation pool test (`@infrabyx/regcalc` 1.3.0; PR-FBX-62; R1-D-346)

```ts
import { RATIO_M01, ratios, securitisationPool } from "@infrabyx/regcalc";

const r = ratios(
  { profile, months: { current: 12 }, data: { current, previous }, lines },
  RATIO_M01,
);
// r.ratios[i]: current, limit, trigger, applies, result (GREEN | AMBER | RED | Information | No data |
// Not applicable), headroom, trend; r.pca.highest; r.breaches; r.checks

const p = securitisationPool(
  loans,
  { transferOn: "2026-11-30" },
  { firstLoss: "3860000", equity: "4640000" },
);
// p.loans[i]: eligibility, holdingEnds, holdingStatus, retentionRate; p.retention.requirement, formTest
```

- **RATIO-M01:** the owner's 63 rules ship as data (`RATIO_M01`, generated from the filed rules). Pass each period's figures by item code (`RATIO_M01.items`) in the units of the profile; a blank figure is 0. `lines` carries your own limit type, limit, trigger or override per ratio, as the workbook's yellow cells do. The PCA position follows paras 16 and 17 of the Miscellaneous Supervisory Directions, 2026, from the limits in force.
- **SEC-M01:** each loan's eligibility, holding period (MD 352 para 43, also for the TDCR transfer engine) and retention rate; the pool's minimum retention requirement and the amount and form of what you retain. A stricter pack is taken; a looser one is refused.
- **Your own rules:** `parseExpr` and `evalExpr` evaluate the same language (figures, profile values, arithmetic, comparisons, IF, AND, OR, MIN, MAX, ABS) and refuse anything else.
- **Contract cases:** give your calculator `ratios` and `securitisationPool`; `regcalcContractCases` then runs each worked example. FinbyxCl moves its kernel functions here once its `ratio-m01` and `sec-m01` oracle tests pass on them.
- **Adopt:** move to `@infrabyx/regcalc` 1.3.0 and `@infrabyx/testing` with it. No migration, setting or environment variable.

## 7gc. `Retry-After` on every 429 from the rate limiter (`@infrabyx/tenancy` 1.31.3; PR-UDF-102; R1-D-348)

```ts
import { problemHeaders, toProblem } from "@infrabyx/contracts/errors";

try {
  await limiter.consume(ctx, "otp", phoneToken, { limit: 5, windowSeconds: 900 });
} catch (e) {
  const p = toProblem(e as IpbError, { productPrefix: "UDF" }); // p.retry_after_seconds 412
  return Response.json(p, { status: p.status, headers: problemHeaders(p) }); // Retry-After: 412
}
```

- **What changed:** `rateLimitError` (thrown by `RateLimiter.consume`) now sets `meta.retryAfterSeconds`, the field `toProblem` reads, so the problem carries `retry_after_seconds` and `problemHeaders` gives `Retry-After` (IPB-10-09). Before, it set only `meta.retry_after`, which `toProblem` does not read.
- **Kept:** `meta.retry_after` (the same value), `limit` and `reset_at`. `rateLimitHeaders(r)` is unchanged and gives the same `Retry-After`.
- **UdofinCl:** you may drop the `rateLimited` shim (`apps/api/src/http/rate-limit.ts`) and call `consume`.
- **Adopt:** move to `@infrabyx/tenancy` 1.31.3. No migration, setting or environment variable.

## 7gd. A blank limit or trigger on RATIO-M01's breach list is `null`, `NOT_SET` (`@infrabyx/regcalc` 1.3.1; owner #234 (2); R1-D-349)

```ts
const r = ratios(input, RATIO_M01);
for (const b of r.breaches) {
  // b.id "E06", b.result "RED", b.limit 0.2, b.trigger null,
  // b.limitStatus "SET", b.triggerStatus "NOT_SET"
}
```

- **What changed:** each breach-list entry (`RatioBreach`) now has `limit` and `trigger` as `Dec | null`, with `limitStatus` and `triggerStatus` (`SET` or `NOT_SET`) and the rule's `id`. A blank threshold was 0; a blank Board limit is not a limit of 0 (owner #234 (2)).
- **No RAG from a blank:** a blank trigger gives no AMBER band (over the limit is RED, under it GREEN), and a blank limit makes the line `Information`, so it is never on the list. Show `NOT_SET` where the workbook shows 0.
- **Model difference:** the workbook's Dashboard shows 0 for a blank; the platform does not. `RATIO_BLANK_TRIGGER_CASE` in `@infrabyx/testing` records it; give your calculator a `ratioBreaches` method and `regcalcContractCases` runs it. A calculator that shows 0 fails.
- **Your code:** a `b.limit.toString()` or `b.trigger.toString()` must now handle `null` (TypeScript tells you). The worked example has no blank threshold on its list, so no figure in it changes.
- **Adopt:** move to `@infrabyx/regcalc` 1.3.1 and `@infrabyx/testing` with it. No migration, setting or environment variable.

## 7ge. `DisbursementFailed` signed, and a returned payout (`@infrabyx/contracts` 1.60.0; PR-053; R1-D-350)

```ts
import { DisbursementFailedData, ORIGINATION_EVENTS } from "@infrabyx/contracts";

ORIGINATION_EVENTS.DisbursementFailed.regulated; // true: verify X-Infrabyx-JWS, refuse it unsigned
const d = DisbursementFailedData.parse(event.data);
if (d.returned_utr) {
  // A payout that settled came back: match d.returned_utr to your LoanDisbursed of d.loan_id,
  // move that payout to returned, show the lender's reason and next step (UTR's last four only).
}
```

- **Signed (PR-053 §1, owner-approved 29 Nov 2026):** `DisbursementFailed` is a regulated message. A lender signs it as it signs `LoanDisbursed`; a consumer refuses it unsigned or wrongly signed with `signature-invalid` and never acts on it.
- **A returned payout (§3, option a):** the same event with `returned_utr` (the UTR of the `LoanDisbursed` whose payout came back) and `returned_at` (when the lender learnt of it), both or neither. `attempt` continues the loan's count. Without them it is a payout that never settled.
- **The re-payout:** a new `LoanDisbursed` for the same `loan_id` with a new UTR and **its own `cooling_off_end`**, counted from the re-payout: the look-up period restarts (the owner's reading until counsel says otherwise; [VERIFY: the lender's counsel]). The application's status stays `DISBURSED`.
- **Order of adoption:** the schema is strict, so a consumer on 1.59.0 refuses the two new fields. **Consumers (UdofinCl) move to 1.60.0 first**; a lender sends `returned_utr` and `returned_at` only after its LSPs have moved. Signing needs no wait: a 1.59.0 consumer ignores the JWS on a message it does not list.
- **Mock lender:** `FakeLender.returnDisbursement(applicationId)` returns a settled payout; `disburse` then pays it out again. The origination contract cases verify the signature and run the return when your lender has `returnDisbursement`.
- **UdofinCl:** you may now take a failure after `DISBURSED` when it carries `returned_utr` (your `U10-DSB-02` hold), and keep requiring the JWS (now the rule).
- **Adopt:** move to `@infrabyx/contracts` 1.60.0 with `@infrabyx/fakes` and `@infrabyx/testing`. No migration, setting or environment variable.

## 7gf. EXP-M01 and ALM-M01: exposure limits and liquidity (`@infrabyx/regcalc` 1.4.0; PR-FBX-71; R1-D-351)

```ts
import { almModel, exposureMonitor } from "@infrabyx/regcalc";

const e = exposureMonitor({ setup, borrowers, portfolio });
// e.borrowers[i]: total, shareOfTier1, limit, trigger, result, room, ipoResult, rank
// e.groups, e.sectors, e.states, e.sensitive, e.largest, e.top20, e.concentration, e.dashboard

const a = almModel({
  setup,
  outflows,
  inflows,
  rateSensitiveAssets,
  rateSensitiveLiabilities,
  coverage,
  funding,
});
// a.structural[i]: cumulativeShare, result; a.fundingNeeded; a.rate (NII and EVE effects);
// a.coverage.lcr and lcrResult ("Not applicable" where Chapter III does not apply)
```

- **EXP-M01:** each borrower against the single party limit of your layer and type (25 %; IFC 30 %; Upper Layer 20 %, or 25 % with the Board's approval under para 34), with the infrastructure room (not for the Upper Layer); groups against 40 % (IFC 50 %); the 85 % trigger as AMBER; the IPO ceiling; sectors, states and sensitive sectors against your Board's limits; the twenty largest and the concentration indices. Enter exposure net of the exemptions the Directions allow, as in the model.
- **ALM-M01:** pass the DNBS04B statement as 11 outflow and 9 inflow lines of 10 buckets (`ALM_OUTFLOW_LINES`, `ALM_INFLOW_LINES`, `ALM_BUCKETS`), the repricing gaps and, where Chapter III applies, the HQLA by class and the 30-day flows.
- **Stricter, never looser:** a limit, haircut or factor looser than the Directions is refused (`input_invalid`); a stricter one is taken.
- **Names** (groups, sectors, states) match without case, as Excel does.
- **Microfinance indebtedness and qualifying assets** are already in regcalc: LEND-M01's `microfinance` and RATIO-M01's P03.
- **Contract cases:** give your calculator `exposureMonitor` and `almModel`; `regcalcContractCases` runs each worked example. FinbyxCl moves its kernel here once its oracle tests pass on them.
- **Adopt:** move to `@infrabyx/regcalc` 1.4.0 and `@infrabyx/testing` with it. No migration, setting or environment variable.

## 7gg. Capital after stress and the reverse stress test (`@infrabyx/regcalc` 1.5.0; PR-FBX-63; R1-D-352)

```ts
import { capitalAfterStress, lossToFloor, reverseStress, STRESS_RISKS } from "@infrabyx/regcalc";

const severe = capitalAfterStress(base, severeLosses /* 13, in STRESS_RISKS order */, setup);
// severe.crar, crarResult, tier1Ratio, tier1Result, leverage, shortfall, ratioFall
const r = reverseStress(base, setup, {
  grossLoans,
  stage3,
  lgd,
  severeLgdAddOn,
  largestBorrowers,
  largeBorrowerLgd,
  severeLoss,
});
// r.lossToMinimumCrar, bindingLoss, lossAfterProfit, slippage, largestBorrowers
const { loss } = lossToFloor(base, setup, { floor: "0.16", provisionShare: "0.6" }); // by bisection
```

- **Capital after stress (ST-M01 Combined Result):** your stress engine sizes each risk's loss; regcalc turns the thirteen losses into post-stress Tier 1, Tier 2 (capped at Tier 1), RWA (reduced by provisions only up to the fall in Tier 1), CRAR, Tier 1 ratio, leverage, their RAG and the shortfall.
- **Reverse stress (ST-M01 Reverse Stress):** the closed form, L = (capital − minimum × RWA) / (1 − minimum), and its restatements.
- **By bisection (`lossToFloor`):** the loss that takes post-stress CRAR or Tier 1 to any floor on the same mechanics, with the share of the loss that is a provision as an input. It equals the closed form where that holds.
- **Minima:** at least 15 % CRAR and 10 % Tier 1; stricter is taken, lower refused.
- **ICAAP-M01:** not a contract case yet (owner question #235); the stress figures ICAAP takes are these outputs.
- **Contract cases:** give your calculator `capitalAfterStress` and `reverseStress`; `regcalcContractCases` runs ST-M01's three scenarios and its reverse stress.
- **Adopt:** move to `@infrabyx/regcalc` 1.5.0 and `@infrabyx/testing` with it. No migration, setting or environment variable.

## 7gh. Debian 12's fixed `zlib1g` in your runtime images (CVE-2026-85091; R1-D-354)

No package release is needed for this: it is an image change, the same as §7fj. **Why:** Debian 12's LTS team published `zlib1g` 1:1.2.13.dfsg-1+deb12u1 on 28 Nov 2026 (confirmed in the bookworm-security Packages index for amd64 and arm64 on 30 Nov). It fixes CVE-2026-85091 and CVE-2026-27171. CVE-2026-76844 is not fixed and stays waived (owner question #236).

- **Do:**
  1. Copy `infra/docker/debian-fixes.sh` again: it now also pins `zlib1g=1:1.2.13.dfsg-1+deb12u1`.
  2. Remove the CVE-2026-85091 waiver from your copy of `infra/docker/trivyignore.yaml`, and run your image scan as CI does.
- **Keep** the CVE-2026-76844 waiver until the owner answers #236; it ends on 5 Dec otherwise.

## 7gi. A reason on a refused support request, and the decided break-glass grants (`@infrabyx/tenancy` minor; PR-FBX-73; R1-D-355)

```ts
await support.refuse(ctx, grantId, "we will fix it ourselves"); // 1 to 500 characters, one line
(await support.list(ctx)).map((g) => g.refusalReason); // null unless refused with a reason
const decided = await breakGlassTenant.decided(ctx, { limit: 100 }); // newest decision first
// each: the pending fields, grantState (requested | active | expired | revoked), approval, tenantState, decidedAt
```

- **Migration:** run tenancy/0034 (expand-only: a nullable column and a definer function). No setting or environment variable.
- **The reason** is kept on the grant and in the `security.support_access.refuse` entry (the ledger's digest covers it). It is optional in 1.x: if your screen requires one, check before calling. FinbyxCl may drop its own `access.vendor_access.decided` entry for support refusals.
- **The decided list** is for the tenant's own ORG_OWNER and ORG_ADMIN, as `pending`; a grant awaiting a second approver stays in `pending`. FinbyxCl may list these instead of reading its ledger.
- **Tests:** `src/support-breakglass-decided.int.test.ts` shows the cases.

## 7gj. ICAAP-M01's contract cases (`@infrabyx/testing` minor; owner answer #235; R1-D-356)

```ts
regcalcContractCases({
  capitalAfterStress, // as for ST-M01
  reverseStress,
  capitalAfterStressTotals: (base, losses, setup) => {
    const r = capitalAfterStress(base, losses, setup);
    return {
      preStressCrar: r.preStressCrar.toString(),
      preStressTier1: r.preStressTier1.toString(),
      totalLoss: r.totalLoss.toString(),
      tier1Change: r.tier1Change.toString(),
    };
  },
});
```

- **What is tested:** the figures ICAAP-M01 reads from ST-M01 for the same fictitious NBFC: Capital Adequacy's CRAR and Tier 1 ratio, the post-stress CRAR of each scenario, the planning scenario's total loss, stress capital buffer, shortfall and Tier 1 ratio, and the reverse stress loss.
- **FinbyxCl (Phase 14d) and LawDocsComply (its ICAAP model)** run these cases against their own figures, so both agree with regcalc.
- **Not tested:** Pillar 2 aggregation, the scorecards and the capital plan; they stay with the products until FinbyxCl files a request. Leverage is not compared: the two worked examples carry different owned funds (400 and 380; `REGCALC_ORACLES.icaap.ownedFundDifference`).
- **Types:** the stress methods take `RegcalcStressBase` and `RegcalcReverseStressInput` (strings); an implementation typed with ST-M01's literal types still compiles.
- **Adopt:** move to the new `@infrabyx/testing` minor. No migration, setting or environment variable.

## 7gk. Install `@infrabyx/*` in Actions with `GITHUB_TOKEN`, not a personal token (owner answer #238; R1-D-360)

No release and no migration: a change to your workflows, and one setting per package that the owner changes. **Why:** GitHub Packages counts every download against the organisation's monthly data-transfer allowance (1 GB on the current plan), except a download inside GitHub Actions that authenticates with `GITHUB_TOKEN` (GitHub Docs, "How use of GitHub Packages is measured"). In November the allowance ran out and every download answered `403 … Account has reached its billing limit`, release run 455's attestations included; storage was not the cause. A download with a personal token (`NPM_READ_TOKEN`) counts even inside Actions.

**1. The owner grants each product repository read access (once per package; the owner's setting):**

1. Open `https://github.com/orgs/Infrabyx/packages`, choose the package (for example `tenancy`), then **Package settings** (bottom of the right-hand column).
2. Under **Manage Actions access**, choose **Add Repository**, type the product repository's name (for example `UdofinCl`), select it, and set its role to **Read**.
3. Repeat for each product repository that installs it, and for each of the 25 packages: `a11y`, `ai`, `audit`, `brand`, `cms`, `config`, `connectors`, `consent`, `contracts`, `crypto`, `export`, `fakes`, `feedback`, `hlp`, `notify`, `regcalc`, `registers`, `rules`, `seed`, `tenancy`, `testing`, `trust`, `ui`, `vidhi`, `workflow`.
4. `Infrabyx-platform` itself must stay listed (it publishes them and reads them back to attest each release). If the section says the package inherits access from its source repository, that covers the platform repository only; product repositories are added as above.

A repository not granted gets `403` (or `404`) from `npm.pkg.github.com` with `GITHUB_TOKEN`: grant first, then switch the workflows.

**Done on 30 Nov 2026 (afternoon; owner, R1-D-367 (8)):** each of the 25 packages gives **Read** to UdofinCl, FinbyxCl, ComplyCl, EquatorCl and OperationsHub, and Infrabyx-platform stays **Admin**. LawDocsCl is not added (it installs nothing yet; it asks the owner before its first install). These five repositories now switch their own workflows as in step 2.

**2. Your workflows** (every one that installs `@infrabyx/*`: `ci`, `platform-compat`, any smoke install, and any image build that installs inside `docker build`):

```yaml
permissions:
  contents: read
  packages: read # also inside any job that has its own `permissions:` block (it replaces the workflow's)
# …
- uses: actions/setup-node@<the pinned digest>
  with:
    node-version-file: .nvmrc
    cache: pnpm
    registry-url: https://npm.pkg.github.com
    scope: "@infrabyx"
- run: pnpm install --frozen-lockfile
  env:
    NODE_AUTH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

For an image build, pass `GITHUB_TOKEN` as the build secret the Dockerfile reads, not the personal token. The platform's own workflows do this from this commit (the release's attestation and registry-checksum steps, `registry-dist`, `port-contract` and CI); the scaffold writes it for a new product.

**3. Keep `NPM_READ_TOKEN` only for Renovate and local machines.** Renovate runs outside your Actions and needs a `read:packages` token to see new versions; a developer machine needs one for `pnpm install`. Both downloads count against the allowance, so install only when needed.

**4. Claude Code sessions count too.** A session's container installs outside Actions, so its downloads count. A session installs only when `pnpm-lock.yaml` changed since its last install (or once, in a fresh container), with `pnpm install --frozen-lockfile --prefer-offline`, and reuses the pnpm store where the environment keeps one (`pnpm config set store-dir <a kept folder>`; a setup script that installs once per container). The platform repository installs nothing from the registry (every `@infrabyx/*` there is a workspace link), so its sessions add nothing.

## 7gl. The base-image waivers moved: copy `trivyignore.yaml` again (owner answer #236; R1-D-362)

No release. Copy `infra/docker/trivyignore.yaml` into your own image scan when you next take a release:

- **CVE-2026-76844** (`zlib1g`, Debian 12 base): Debian has published no fix, so the waiver now ends on **4 Jan 2027** (was 5 Dec), on the same grounds: Node.js uses its own bundled zlib and the runtime runs no system tool on untrusted archives. It is removed the day Debian publishes a fix; drop it then too.
- **CVE-2026-119374 and CVE-2026-119379** (Keycloak UBI 9 `sqlite-libs`): now end on **20 Dec** (was 10 Dec), with the other two `sqlite-libs` waivers and CVE-2026-91403; one fixed Keycloak image clears all of them.

Your scan fails on these from 5 Dec (CVE-2026-76844) and 10 Dec (the two `sqlite-libs` findings) if you keep the old file.

## 7gm. Moving to Node.js 24.22.3 (ADR-0017; owner answer #239; R1-D-365)

Node.js 24.22.3 (11 Nov 2026) is a security release of 24.x with nine High fixes (http2, the `tls,http` parser, TLS resumption and SNI, a TLS server crash). The owner accepted ADR-0017: the platform moves first, publishes one **transition release**, and then each product moves. Nothing changes for you until that release is published; STATUS announces it.

**The release to take first: the transition release.** It is the first release whose packages all declare `engines.node` `"24.22.1 || 24.22.3"`: every `@infrabyx/*` package at its next minor. Expected versions (STATUS records the published ones; if another release lands first, take the one STATUS names): a11y 1.2.0, ai 1.3.0, audit 1.14.0, brand 1.3.0, cms 1.4.0, config 1.25.0, connectors 1.41.0, consent 1.4.0, contracts 1.61.0, crypto 1.16.0, export 1.13.0, fakes 1.15.0, feedback 1.1.0, hlp 1.2.0, notify 1.8.0, regcalc 1.6.0, registers 1.1.0, rules 1.7.0, seed 1.2.0, tenancy 1.33.0, testing 1.49.0, trust 1.1.0, ui 1.4.0, vidhi 1.1.0, workflow 1.8.0. Every package you use must be at or above its transition version before you switch Node: with `engine-strict=true`, an older `@infrabyx/*` release (which names only 24.22.1) is refused on 24.22.3.

**The order:**

1. **Take the transition release on Node 24.22.1** (a normal minor upgrade; no migration from this change). Your CI stays green on 24.22.1.
2. **Switch Node in one PR:**
   - `.nvmrc`: `24.22.3`.
   - `engines.node` in your root and app `package.json` files: `"24.22.3"` (or `"24.22.1 || 24.22.3"` while you keep a 24.22.1 leg).
   - **Images:** every `FROM node:24.22.1-bookworm-slim@sha256:…` to `node:24.22.3-bookworm-slim@sha256:<digest>`, copied from the platform's `infra/docker/BASE_IMAGES.md` (the platform checks the 7-day rule, PL2-D-32; the image passes it on 1 Dec 2026 11:40 UTC). Keep `debian-fixes.sh` and copy it again if the platform changed it.
   - **Pin-check:** your CI pin-check (or `ipb:check`'s `NODE_PIN`) to 24.22.3, and the `node` matrix of your CI. If a required status check carries the version in its name (for example `verify (24.22.1)`), run both legs until your owner changes the required check; renaming it is a repository setting.
   - Your settings tree's runtime default, if you copied the platform's.
3. **Run your full CI** on the PR (build, unit, integration, images and their scan, any consumer smoke) and merge when green. Record the move in your STATUS: the platform drops 24.22.1 only after all five products show 24.22.3 on `main`.

**Later:** a platform minor sets `engines.node` back to `"24.22.3"` (owner, 30 Nov 2026: a minor, not 2.0.0). After it, a product still on 24.22.1 cannot install new releases, so move before then; STATUS gives notice.

**Unchanged:** zstd is not among 24.22.3's fixes, so keep `refuseZstdBodies` and `refuseZstdFetch` (§7fb, §7fk). IPB-D-01 still names 24.22.1 until the owner files its new text; ADR-0017 governs meanwhile.

**Published (1 Dec 2026, release run 46652643050 at `a007665`; R1-D-380): the transition release.** a11y 1.2.0, ai 1.3.0, audit 1.14.0, brand 1.3.0, cms 1.4.0, config 1.25.0, connectors 1.41.0, consent 1.4.0, contracts 1.61.0, crypto 1.16.0, export 1.13.0, fakes 1.15.0, feedback 1.1.0, hlp 1.2.0, notify 1.8.0, regcalc 1.6.0, registers 1.1.0, rules 1.7.0, seed 1.2.0, tenancy 1.33.0, testing 1.49.0, trust 1.1.0, ui 1.4.0, vidhi 1.1.0, workflow 1.8.0. Take these (or any later release) first, then switch Node. The platform's own images are on `node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530`.

## 7gn. Seed credentials are idempotent: drop your persona-keeping shim (PR-FBX-75; R1-D-368, R1-D-371)

From the next `@infrabyx/seed` minor (no migration, no setting, no environment variable). **Why:** `infrabyx-seed credentials` made a new password for every persona on every run, so a second run against the same IdP stopped at the first existing user (IPB-PORT-004 on Keycloak's 409), and `--rotate` failed the same way.

**What changes:**

- **Without `--rotate`:** a current `SEED_CREDENTIALS.md` (one `checkCredentialsFile` accepts, with a password for every persona) is kept as it is, with its users; only a missing user is created, with the file's password. With `--no-file`, the seed vault's entries are kept the same way when every persona has one. The console prints `Kept n credentials in <path>; created m missing users (run …)`.
- **With `--rotate`, or without a current file:** every persona gets a new password; a user the IdP already holds has its password reset through `IdentityProvisioning.setPassword` instead of failing. The file's rotation log keeps its earlier rows.
- `generateCredentials` returns `{ count, path, kept, created }` (`CredentialsResult`), and `onGenerated` also receives `kept` and `created`.

**What to do:** take the release, then remove your own shim: Finbyx `apps/api/src/seed/personas-keep.ts` (`rotatingIdentity`), and the equivalents UdofinCl and ComplyCl carry. Your `dev:up` may then run the credentials step on every run; the platform's `scripts/dev-up.mjs` does, and passes `--rotate` through (`pnpm dev:up -- --rotate`). Your IDENTITY adapter must answer an existing user with `IPB-PORT-004` (the platform's Keycloak and Zitadel adapters do); a custom adapter that overwrites an existing user silently keeps working, but then a keeping run does not reset that user's password.

## 7go. Inbound calls and keep-until dates on TELEPHONY (PR-FBX-74; RBC para 100P; R1-D-372)

From the next `contracts`, `fakes` and `testing` minors (no migration, no setting). **Why:** from 1 Jan 2027 calls to the number the lender conveyed must be recorded and logged like outbound calls (RBC para 100P), and Finbyx keeps recordings to a date six calendar months after the call.

- **Inbound:** configure each conveyed line on your TELEPHONY adapter (`InboundLineConfig`: `line`, `purpose`, `recording`). Pass the vendor's delivery to `receiveInbound({ headers, body })` with the raw body; it returns an `InboundCall` (`callId`, `line`, `from`, times, `talkSeconds`, `recording`), the same for a repeated delivery. Deduplicate on `callId`, match `from` against your contacts under your own data class, and log the call. Store its recording with `storeRecording(callId)` once it has finished; it is refused (`IPB-PORT-003`) if the disclosure did not play. `receiveInbound` is optional on the port: check for it before you turn inbound recording on.
- **Keep-until date (owner answer #240):** in `CallRecording`, give `retainUntil: "YYYY-MM-DD"` instead of `retentionDays` (exactly one of the two). It must be at least the day after the call and at most 3650 days after it, and not before the call plus `minRetentionDays`. **Always pass your retention class's minimum as `minRetentionDays`** (owner answer #245): the floor is the larger of 1 day and that minimum, counted from the call's start in UTC, and an earlier date is refused (`IPB-PORT-003`; a contract case). The recording is locked to the end of that day (UTC); `StoredRecording` carries `retainUntil`, and `retentionDays` is the whole days from the call's date to it.
- **Type change:** `CallRecording`'s `retentionDays` is now optional in the type. Code that reads it from a request must handle `undefined`.
- **Tests:** `FakeTelephony.configureInbound` and `inbound(line, from, { outcome, disclosurePlayed })` produce deliveries; `telephonyContractCases` runs the inbound cases when your script offers both controls.
- **Finbyx:** remove `portRetentionDays` and pass `retainUntil`. Keep `col.inbound.recording.enabled` off until the owner turns it on with a vendor adapter.

## 8. Adopting 1.0.0

1.0.0 is the platform baseline (IPB-14 §14.5 item 1; owner answer #67(4)). Every package moved to 1.0.0 together, and the public API is the same as the PL6 0.x set (`docs/phases/PL6-gate.md` §6). From 1.0.0 on, semantic versioning holds: a breaking change to an export, a migration or a setting comes only in a major release with an ADR (IPB-09-34/35).

**Versions.** All 22 packages are at **1.0.0**: `@infrabyx/a11y`, `ai`, `audit`, `brand`, `cms`, `config`, `connectors`, `consent`, `contracts`, `crypto`, `export`, `feedback`, `hlp`, `notify`, `rules`, `seed`, `tenancy`, `testing`, `trust`, `ui`, `vidhi` and `workflow`. The registry checksums are in `docs/phases/PL6-gate.md` §6.

**Install** (a new product; `pnpm scaffold` already writes these pins):

```sh
pnpm add --save-exact @infrabyx/contracts@1.0.0 @infrabyx/crypto@1.0.0 @infrabyx/config@1.0.0 \
  @infrabyx/tenancy@1.0.0 @infrabyx/audit@1.0.0 @infrabyx/connectors@1.0.0 @infrabyx/seed@1.0.0
pnpm add --save-exact --save-dev @infrabyx/testing@1.0.0
# then each package the product uses, at 1.0.0: rules, workflow, notify, export, ai, vidhi,
# ui, a11y, hlp, brand, cms, consent, feedback, trust
```

**Upgrade an existing product repository:**

1. List what is installed: `pnpm ls "@infrabyx/*" --depth 0`. Move every `@infrabyx/*` dependency to `1.0.0` in one change (the packages depend on each other at exact versions): `pnpm add --save-exact <each @infrabyx package you use>@1.0.0`, and the same with `--save-dev` for `@infrabyx/testing`.
2. Migrate: `infrabyx-migrate --db-file <path>` (or `--db <url>` locally) applies the platform migrations in order and refuses an edited released file. It names any platform package with migrations that it cannot resolve from the current package and skips it; `--require-all` refuses instead, so pass it once every such package is a dependency of the package that runs the command. 1.0.0 adds no migration to the PL6 0.x set. From a set older than PL5, the PL5 migrations apply first (`docs/phases/PL5-gate.md` §5). Then run `infrabyx-rls-lint`.
3. Settings and environment: nothing new since PL6. The only key added in PL6 is `hello.greeting.max_length`, which only the reference module reads.
4. Verify what you installed, as in section 6: `npm pack @infrabyx/<name>@1.0.0`, then `cosign verify-blob-attestation --type cyclonedx --bundle infrabyx-<name>-1.0.0.tgz.cdx.sigstore.json …`, with the bundle from that package's GitHub release.
5. Run your CI (the nine required checks) and deploy through your normal promotion. Renovate proposes later 1.x versions within the 7-day rule.

## 9. Adopting the 3 November 2026 release

The release after version PR "chore: version packages" of 3 November 2026 carries §7c to §7t's latest steps, and §7g's `kernel.ambient`. Its versions are `contracts` 1.15.0, `tenancy` 1.9.0, `connectors` 1.5.0, `crypto` 1.4.0, `config` 1.6.0, `workflow` 1.2.0 and `testing` 1.5.0, with patches for the rest; STATUS keeps the release record.

1. Move every `@infrabyx/*` dependency together.
2. Run `infrabyx-migrate --require-all`. The new migrations are `workflow/0003` and `tenancy/0013` to `0015`; `0014` is a no-transaction file (§7p). Products further behind also take `consent/0003`, `audit/0005` and `tenancy/0011` and `0012`.
3. Retire the shims your adoption note lists:
   - Finbyx: `docs/adoption/finbyx.md`;
   - Udofin: `docs/adoption/udofin.md`;
   - LawDocsComply, which installs for the first time: `docs/adoption/lawdocscomply.md`.

New settings keys, all off by default: `int.captcha.under_attack`, `int.captcha.turnstile.enabled`, `int.captcha.hcaptcha.enabled`, `int.kyc.idfy.enabled` and `int.video_meet.livekit.enabled`. No new environment variable.

## 7gp. CVE-2026-114938 is fixed in Keycloak's 26.8.2-3 rebuild; rebuild and drop the CRITICAL waiver (PR-EQ-004; R1-D-375)

From the next release (`@infrabyx/testing` patch; versions in the STATUS release record) the platform pins Keycloak's 26.8.2-3 rebuild, `keycloak/keycloak:26.8.2-3@sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3` (pushed 19 Nov 2026), in the customer image, Compose and the IDENTITY test image. Its `java-21-openjdk-headless` 1:21.0.13.1.2-1.2.el9 is Red Hat's fix (RHSA-2026:100567): Trivy 0.76.0 with the database of 1 Dec 2026 reports neither CVE-2026-114938 (CRITICAL) nor CVE-2026-114939 to 114942. A Trivy database from before about 20 Nov still matches them; update the database before you judge.

1. **Rebuild** your Keycloak customer image from `infra/keycloak/customer-otp` as it is in this release, or move your Compose and stock Keycloak pins to the digest above. EquatorCl and OperationsHub are already on 26.8.2-3: nothing more than step 2.
2. **Remove** OWNER-WAIVER-CRIT-01 (CVE-2026-114938) and the CVE-2026-114939 to 114942 entries from your copy of `infra/docker/trivyignore.yaml`. Keep the four other Keycloak entries (CVE-2026-91403, CVE-2026-102554 and the `sqlite-libs` ones) to 20 Dec: 26.8.2-3 still carries them.
3. **Keep the JVM flag.** `-XX:-UseBASE64Intrinsics` and the image's entrypoint stay (defence in depth; owner question #244 asks whether to drop them later). It costs Base64 throughput only.
4. **Your other JVM images** (Gotenberg's pdftk, OpenSearch, LocalStack) are unchanged by this: keep their flags as §7cp says until each carries a fixed OpenJDK.

## 7gq. `ldScript` escapes all five script-unsafe characters (`@infrabyx/cms` patch; PR-EQ-005; R1-D-377)

From the next release (version in the STATUS release record) `ldScript(ld, nonce?)` writes `<`, `>`, `&`, U+2028 and U+2029 in the JSON-LD as `\u003c`, `\u003e`, `\u0026`, `\u2028` and `\u2029`. Until now it escaped only `<`. The JSON a crawler parses is unchanged.

- **What to do:** take the release. If you wrote your own serializer for this (EquatorCl's `serializeJsonLd`), call `ldScript` instead and drop it. A test that compares your page's HTML byte for byte now sees the escapes.
- **If you build the script element yourself,** escape the same five characters in the same way; never put `JSON.stringify` output into a script element unescaped.

## 7gr. The principal is the `tenancy.user` id (`contracts`, `tenancy`, `connectors`, `seed` minors; PR-EQ-010; R1-D-378)

Until now `ctx.principal.id` was the IdP's `sub` (a Keycloak user id), while your tables reference `tenancy.user(id)` (`usr_…`), so a signed-in user's context did not join to their `tenancy.user` or `tenancy.membership` row. From the next release (versions in the STATUS release record):

1. **Re-apply your staff realm** (`KeycloakIdentity.applyRealm`). It adds the `uid` claim mapper (the admin-only `user_id` attribute) to the API client.
2. **Give each user the attribute.** `provisionUser({ …, userId })` sets it for new users. For existing users, set `user_id` to their `tenancy.user` id in your provisioning job. For dev personas, start the realm afresh (`pnpm dev:down --volumes`, then `pnpm dev:up`): the credentials step creates each persona with its id and, with `DB_URL` set, links `tenancy.user.idp_subject` to the Keycloak user. Neither keeping the users nor `--rotate` (which only resets passwords, PR-FBX-75) sets the attribute on a user that already exists.
3. **Then `ctx.principal.id` is the `usr_` id.** Join `tenancy.user` and `tenancy.membership` on it. `ctx.principal.subject` keeps the IdP's `sub`.
4. **Tokens without `uid`** (a user whose attribute is not set yet): `principalUserId(tx)` from `@infrabyx/tenancy` returns the active user whose `idp_subject` is the token's subject, or `null`. Use it where you cannot rely on the claim.
5. **Dev data keyed by the old principal id** (the Keycloak id) is keyed by `principal.subject` from now on. Re-seed, or map it once through `idp_subject`.

**Who works around it today** (read-only check, 1 Dec 2026): EquatorCl has `principal-user.ts` and a seed relink, which it retires. FinbyxCl, UdofinCl and OperationsHub read `tenancy.membership` by the principal id, which matched only in tests that insert a user whose id equals the subject; they need steps 1 to 3. ComplyCl compares the principal id with its own stored user ids; check what you stored.

## 7gs. `pnpm dev:up` in a product: six scaffold fixes (PR-OH-13; R1-D-379)

OperationsHub's gate (its P0B-14 to P0B-18 and O1-19) and FinbyxCl found these in the scaffold's `scripts/dev-up.mjs`, `scripts/local-stack.mjs` and root `package.json`. A product scaffolded from now on gets the fixes. **If you copied the scaffold earlier**, apply them yourself; OperationsHub already has.

1. **(a) Every platform migration.** Run the migrator as `pnpm exec infrabyx-migrate --db <url> --require-all` (and the same with `--dir apps/api/migrations --name <yours>`), not `node node_modules/@infrabyx/tenancy/dist/migrate/cli.js`. Plain `node` resolved only the root's own `@infrabyx` dependencies and silently skipped the rest (13 packages in the Hub). `--require-all` refuses instead of skipping.
2. **(b) Your persona roles in the realm.** Put the `personaRoles` your seed adapters give in a side-effect-free `apps/api/src/seed/persona-roles.ts` (`export const personaRoles: PersonaRoles = { … }`), and re-export it from `adapters.ts`. `dev:up` reads the built `dist/seed/persona-roles.js` and creates those roles in the local realm, so the credentials step no longer stops at `not found: /roles`.
3. **(c) The registry token in app image builds.** `dev:up` passes a `npmrc` build secret to every app image. It is your user-level npm config (`NPM_CONFIG_USERCONFIG`, which `actions/setup-node` writes, else `~/.npmrc`) with its `${VAR}` references expanded (setup-node writes `${NODE_AUTH_TOKEN}`). It reaches Compose through an environment variable of the compose process only, never a file. Without it an app image answers 401 on `@infrabyx/*`. `composeApps(stack, exists, secrets)` takes the secrets.
4. **(d) `prepare`** is `node scripts/prepare-hooks.mjs`, as the platform's. It installs hooks only in a git checkout that has a `lefthook.yml`, and never with `LEFTHOOK=0` or in an image build.
5. **(e) A CI job that builds the app images** (the whole stack needs about 23.5 GB) frees the runner's disk first, as the platform's `containers` job does:

   ```yaml
   - name: free runner disk (unused preinstalled toolchains)
     run: |
       sudo rm -rf /usr/share/dotnet /usr/local/lib/android /opt/ghc /opt/hostedtoolcache/CodeQL /usr/local/share/boost
       df -h /
   ```

6. **(f) Behind a TLS-inspecting proxy** (a session container), set `CA_FILE` to the proxy's CA. `dev:up` then adds it as the `ca` build secret (and gives the MinIO build the host network and the proxy variables). **With no `CA_FILE`, nothing is added**, and the build is exactly as before; a CI builder refuses a secret whose source does not exist.

## 7gt. Your own digest-pinned image for a test service (`@infrabyx/testing` minor; PR-FBX-76; R1-D-384)

`startService(name, opts)` takes `image`, and reads `IPB_TEST_<NAME>_IMAGE`, so that your tests run the same digest-pinned image your local stack runs, for any named service. The order is: `IPB_TEST_<NAME>_URL` (reuse a running service, as before), then `opts.image`, then `IPB_TEST_<NAME>_IMAGE`, then the platform's `TEST_IMAGES[name]`.

- **Pinned by digest or refused:** `repository[:tag]@sha256:<64 hex>` (a registry host and port may lead). A tag alone, an upper-case or short digest, or any extra text throws before a container starts. `isPinnedImage(ref)` is exported for your own checks.
- **Your seven days:** the platform does not check the age of an image you pass. Apply your own `minimumReleaseAge` rule (PL2-D-32) before you pin it.
- **The JVM mitigation** still applies by the service's name (R1-D-192). Not with `build`, whose Dockerfile names its own base.
- **ClamAV 1.5.5:** for example, `IPB_TEST_CLAMAV_IMAGE=clamav/clamav-debian:1.5.5@sha256:5d5e5c417136d53eb326985c8cb7b39427e8cd70f1d8d1ab039622d80322e7cf` in `integration`. This is the multi-arch Debian build (amd64, arm64 and ppc64le), pushed on 30 Nov 2026 07:03 UTC. The platform moves its own `clamav` pin to that digest once it is seven days old (7 Dec 2026 07:03 UTC), in a further `testing` release.

## 7gu. `OPS_*` roles SMS-excluded by pattern, and trust fixtures for your product (`contracts`, `fakes` minors, `connectors` patch; PR-OH-20, PR-EQ-009; R1-D-386)

- **`mfaFloor({ smsExcludeOps: true })`:** SMS no longer counts as the second factor for any `OPS_*` role, including one you add later, without listing each in `smsExcludedRoles` (`OPS_*` roles are on the platform floor already). `smsExcludedBy(floor, roles)` answers the question for your own checks; `assertMfaForRoles` and the Keycloak adapter's enrolment action use it. Without the option nothing changes. **OperationsHub:** set it and you may drop `HUB_OPS_ROLES` from `smsExcludedRoles` (keep the unit test that every persona's `OPS_*` role is known, if you want it for other reasons).
- **`fixtureTrustDocuments(product)` and `new FakeTrustFeed({ product })`:** each fixture document targets `OH` and your product code (`EQ`, …), so your `TrustMirror` shows them in seeds and tests. `new FakeTrustFeed()` and an array argument are unchanged. **EquatorCl:** retire `fixtureTrustDocumentsFor` and `productTrustDocuments` once you take the release.

## 7gw. The inbox's gap sweep marks breaks; the lender cases no longer fail at random (`tenancy`, `testing` patches; PR-UDF-131, PR-UDF-132; R1-D-394)

- **`EcosystemInbox.sweep` now marks a stale gap a reconciliation break.** Before this patch, `markBreak` and `setPosition` wrote `${source}#${subject}` as the audit entry's `resource_id`, which the ledger refuses, so `sweep` threw with a real `PgAuditSink` and no break was ever marked. Both now use `inboxSubjectResourceId(source, subject)` (`sha256:` and 64 hex digits); the entry keeps the source and subject. To find a subject's ledger entries, compute the same id. Nothing to migrate: no such entry was ever written.
- **`lenderContractCases`** scans a message's payload for Aadhaar-like numbers without its detached `jws`, so your gate no longer fails at random on a signature.
- **Udofin:** remove any workaround around `sweep`; your `EVENT_GAP` mirror now sees breaks.

## 7gv. Running headers and footers in the PDF export (`@infrabyx/export` minor; PR-LDC-72; R1-D-391)

`toPdf` and `renderPdf` take `header` and `footer`: one line each, of up to three parts (`left`, `center`, `right`), in the top and bottom margins of every page. `{page}` and `{pages}` stand for the page's number and the document's page count.

```ts
toPdf(cards, {
  header: { right: `Reader: ${readerName}` },
  footer: { left: "Q-001 v1", center: "Printed 2 Dec 2026 14:05 IST", right: "{page}/{pages}" },
});
```

- **Changing them part way:** a `pageBreak` block may carry `header` or `footer`; it applies from the page that break starts (to the first page if nothing is drawn yet). `{}` removes it; leaving it out keeps the current one. One card to a page with its own CompID in the footer is a `pageBreak` with that card's footer before each card; a card longer than a page carries its footer on every page.
- **Limits:** each part is text of at most 200 characters (`PDF_RUNNING_MAX`), with no line break or other control character; empty parts are left out. Parts that would overlap on a page (with `{page}` and `{pages}` filled in) are refused with `block_invalid`; text the bundled fonts cannot show is refused as in the body (`shaping_required`, `char_unsupported`).
- **Accessible output:** with `pdfa: "2b"` (and `pdfua`) they are pagination artifacts (`/Subtype /Header`, `/Footer`), so screen readers skip them; veraPDF passes both profiles.
- **Indic text** (in the body or in a running text) goes through DOCGEN as before: `blocksToHtml` writes the running texts as CSS page-margin boxes of named pages, with `counter(page)` and `counter(pages)` and every character of the text escaped. The pinned Gotenberg's Chromium prints them.
- **Unchanged without them:** a document with no running text gives the same bytes and the same HTML as before. `toDocx` and `toOdt` take the same blocks and do not write running texts yet.
- **ComplyCl:** remove the footer paragraph `QuestionCards` adds at the end of each card.

## 7gx. `TEST_IMAGES.clamav` is ClamAV 1.5.5 on Debian 13, the 7 Dec 2026 digest (`@infrabyx/testing` patch; PR-FBX-76; R1-D-397)

`startService("clamav")` now runs `clamav/clamav-debian:1.5.5@sha256:486d0e5f2f54efe773304043ea26b74b1e4d64d7d22c54b32e596ad3634c58fd` instead of `clamav/clamav:1.5.4`. It is the multi-arch Debian 13 build (amd64, arm64 and ppc64le), rebuilt on 7 Dec 2026 with Debian's OpenSSL 3.5.10 (DSA-6682-1, 13 CVEs).

- **An exception to the seven-day rule, for this digest only:** the owner approved pinning it on 8 Dec, before it is seven days old, because it is a Debian security rebuild, after three checks: the same publisher and build job as the 30 Nov digest, OpenSSL 3.5.10 from Debian's signed security archive as the only package change, and the ClamAV suite and `containers` passing on it (R1-D-397). Every later digest waits its seven days as before (PL2-D-32).
- **The same port, the same behaviour:** clamd on TCP 3310 with its signature databases. Signatures are as old as the image unless freshclam updates them at start, so keep your hermetic leg's freshness allowance (the platform's AV leg allows 30 days).
- **`IPB_TEST_CLAMAV_IMAGE`** (§7gt) still overrides the pin. A product that set it to this digest (FinbyxCl) may keep it or drop it; both run the same image.
- **No JVM** in the image (all layers scanned), so it is listed with the images that need no mitigation flag.

## 7gy. The CIC returns kernel: commercial and consumer files, named fields and contract cases (`@infrabyx/returns-kernel`, `@infrabyx/returns-packs` 1.0.0, `@infrabyx/testing` minor; PR-LDC-64; ADR-0018; R1-D-401 to R1-D-406)

Pure writers and checkers for the CIC files, byte-identical to the Returns Desk tools on their golden inputs (rounding half-up to the whole rupee). Usable once the version PR publishes 1.0.0 (STATUS names the release).

```ts
import { canonicalDigest } from "@infrabyx/crypto";
import {
  loadFormatPacks,
  selectFormatPack,
  commercialFanOut,
  commercialIncremental,
  commercialRecordFromFields,
  consumerFanOut,
  checkConsumerFile,
} from "@infrabyx/returns-kernel";
import { defineReturnsKernelSuite, returnsKernelContractCases } from "@infrabyx/testing";

const packs = loadFormatPacks(canonicalDigest);
const pack = selectFormatPack(packs, "commercial", "2026-11-30"); // the one in force, or pack_not_in_force
```

- **Commercial:** build segment rows from your workbook (`{ accountKey, segment, fields }`), or from your loan book with `commercialRecordFromFields({ pack, accountKey, segment, fields })`, keyed by the pack's own field names (`commercialFieldNames(pack, segment)`). Pass amounts as `Decimal` or text and dates as `{ date: "YYYY-MM-DD" }`; a JavaScript `number` is refused. `commercialFanOut` writes the four CIC files; `commercialIncremental` writes W1 to W3 against the previous cycle's file, with each account's reason and the accounts that went missing.
- **Block approval on any error finding.** A borrower without a facility stays in the file with a `borrower_segment_missing` error (R1-D-405); an account missing from an incremental file is an `account_missing` error. Show the finding with the value from your own data (findings never carry a value) and let the file be approved only once it is fixed at source.
- **Consumer:** `consumerFanOut({ pack, members, referenceDate, createdAt, cycle, records })` writes the TUDF file for each CIC named. Records with an error are left out and listed in `rejected`, duplicates written once, and each cleaning step listed in `corrections`. Every result says `liveUse: "unproven"`: until each CIC accepts a test upload of your file, keep the CIC's own conversion utility for live files (R1-D-401 (7)). Passing the account type as its code is safest; the product text "Credit Card" is a card (10) from 1.0.1 (§7ha; in 1.0.0 it read as an auto loan, 01). Consumer 3.75 is in force from 1 March 2027 and Consumer 3.74 (`returns-packs` 1.0.1, §7hb) before it; with `returns-packs` 1.0.0 earlier dates are refused `pack_not_in_force`. Pass no Aadhaar number (PR-UDF-042).
- **Contract cases in your CI:** write an adapter over what you file with (any of `commercialFanOut`, `commercialIncremental`, `commercialFields`, `consumerFile`, `checkConsumerFile`) and run `defineReturnsKernelSuite("<product>", () => adapter, returnsKernelContractCases(adapter))`. A kernel or pack upgrade that changes a golden output then fails in your CI until the fixture change is approved. The package's own adapter (`packages/returns-kernel/src/__tests__/contract.test.ts`) is the reference.
- **What stays yours:** the mapping from your data, storage, the audit ledger, approval, transmission, rejections and disputes. The kernel never sees a tenant identifier.

## 7gz. Debian 12's fixed glibc in your runtime images (CVE-2026-136270; R1-D-407)

No package release is needed for this: it is an image change, the same as §7fj and §7gh. **Why:** on 9 Dec 2026 the image scan started to report CVE-2026-136270 (HIGH) in the Debian 12 base's `libc6` and `libc-bin` 2.36-9+deb12u14: a privilege escalation in set-user-ID programs through the `OUTPUT_CHARSET` environment variable. Debian's security upload `2.36-9+deb12u15` (6 Dec 2026, confirmed in the bookworm-security Packages index for amd64 and arm64 on 9 Dec) fixes it, with CVE-2026-115819, CVE-2026-121758 and CVE-2026-126765.

- **Do:**
  1. Copy `infra/docker/debian-fixes.sh` again: it now also pins `libc6=2.36-9+deb12u15` and `libc-bin=2.36-9+deb12u15`.
  2. Rebuild your runtime images and run your image scan as CI does. No waiver is needed.
- **Risk in the meantime:** low where you run the images as the platform does (UID 10001, every capability dropped, `allowPrivilegeEscalation: false` or `no-new-privileges`), because a set-user-ID program then gains nothing; the scan still fails your build until you copy the script.

## 7ha. "Credit Card" is a card, not an auto loan, in the consumer file (`@infrabyx/returns-kernel` 1.0.1, `@infrabyx/testing` patch; owner #256 (b); R1-D-408)

**Why:** in 1.0.0, as in the Returns Desk tools as filed, the consumer writer mapped a product's text to the TUDF account type by the first entry it contains and tested "CAR" (01, auto loan) before "CREDIT CARD" (10), so a row whose product reads "Credit Card" was written as an auto loan: a wrong bureau record. The overdue-without-DPD rule, which a card is exempt from, could also reject such a row. From 1.0.1 "CREDIT CARD" is tested first, so "Credit Card", "Gold Credit Card" and "Personal Credit Card" are all 10; every other product text maps as before.

- **Do:** install `@infrabyx/returns-kernel` 1.0.1 and the `@infrabyx/testing` patch the same version PR publishes (STATUS names it); no migration, setting or environment variable.
- **Check what you wrote with 1.0.0:** a consumer file written from a product text containing "credit card" (rather than the code `10`) carries those accounts as 01. Find them in your own data and correct them at the CIC by your usual correction route; accounts passed as a code are not affected.
- **Your contract cases:** `returnsKernelContractCases` now expects the corrected rules file (account RL0031 written as a card instead of rejected), so a product adapter still on kernel 1.0.0 fails that case until it upgrades.

## 7hb. Consumer UCRF 3.74 pack: consumer files before 1 March 2027 (`@infrabyx/returns-packs` 1.0.1; owner, 10 Dec 2026; R1-D-409)

**Why:** with `returns-packs` 1.0.0 the only consumer pack was 3.75 (from 1 March 2027), so `selectFormatPack` and `consumerFanOut` refused every earlier reference date with `pack_not_in_force`. 1.0.1 adds `ucrf-consumer-3.74`, in force at all four CICs until 28 February 2027.

- **What it is:** the 3.75 pack with exactly the changes the 3.75 guide's Document History lists for version 3.75 (22 Oct 2026) reversed. That history lists only catalogue values, so the segments, tags, lengths and 146-character header are 3.75's. Under 3.74: account types 40 to 43 (Microfinance – Business Loan, Personal Loan, Housing Loan, Others) and ownership indicator 2 (Authorized User, the supplementary card holder) are valid; account type 83 (Floater Credit Card) and ownership indicators 6 and 7 (Guarantor Withdrawn, Joint-Withdrawn) are refused (`account_type_invalid`, `ownership_invalid`); credit facility statuses 18 and 19 (Cancelled, Post Settled Closed) give the `facility_status_unknown` warning.
- **`[VERIFY]`:** the 3.74 guide itself is not held; the pack cites the 3.75 guide (its SHA-256 is in the pack's sources) and is to be checked against an original 3.74 guide. The day 3.74 took effect at each CIC is not held either (`from: null`).
- **Do:** install `@infrabyx/returns-packs` 1.0.1; no kernel change, migration, setting or environment variable. A file for a reference date up to 28 February 2027 now gets the 3.74 pack; from 1 March 2027, 3.75. Map accounts you hold as 83, or as ownership 6 or 7, to their pre-3.75 codes for files before 1 March 2027, and move 40 to 43 and ownership 2 off before 1 March 2027. The consumer writer stays unproven for live use until each CIC accepts a test upload (R1-D-401 (7)).
- **`@infrabyx/returns-kernel` 1.0.2** was released with it as a dependency bump only (its `returns-packs` dependency); no code change, nothing to do beyond installing it with 1.0.1.

## 7hc. EXP-M01 under the Concentration Directions: `exposureMonitorDirections` (`@infrabyx/regcalc` 1.7.0, `@infrabyx/testing` minor; PR-FBX-85; R1-D-411)

```ts
import { exposureMonitorDirections } from "@infrabyx/regcalc";

const e = exposureMonitorDirections({ setup, borrowers, portfolio }); // exposureMonitor's input
// e.borrowers[i]: limit (null when not set), result ("NOT_SET" | "GREEN" | "AMBER" | "RED" | null),
//   infrastructureAmount, nonInfrastructureShare, and everything exposureMonitor gives
// e.notSet: ["setup.singlePartyLimit", "setup.trigger", ...], the Board settings left blank
```

- **`exposureMonitor` is unchanged** (the EXP-M01 workbook, byte for byte 1.6.0). Use `exposureMonitorDirections` where the Directions differ from the workbook. FinbyxCl drops the shims of its WP7 plan §2.
- **No default for a Board setting:** a blank Base Layer single or group limit, trigger, internal limit (twenty largest, unsecured, capital market, commercial real estate, group companies) or sector or state limit is `NOT_SET`, listed in `notSet`. Show it as "Board limit not recorded". A blank trigger means no AMBER. Middle and Upper Layer single and group limits keep the Directions' figures.
- **Base Layer:** the Board's single and group limits from 0 to 100 %; infrastructure room only if the Board sets one.
- **Infrastructure:** give `infrastructureAmount` (borrower or group). The room covers only that part: the limit is base + the smaller of the room and the part's share of Tier 1. A flag alone means wholly infrastructure. **An IFC gets no room** (`[VERIFY: counsel]` for the Upper Layer IFC).
- **Upper Layer** (paras 33 to 35, 39): single 20 % (Board 25 %), IFC 25 % (Board 30 %), infrastructure +5 within 25 %; groups 25 %, IFC 45 %, infrastructure +10.
- **A whole book:** up to 1,000,000 borrowers and 100,000 groups in one call; no chunking.
- **Contract cases:** give your calculator `exposureMonitorDirections`; `regcalcContractCases` runs `EXPOSURE_DIRECTIONS_CASES` (R1 to R5).
- **Adopt:** move to `@infrabyx/regcalc` 1.7.0 and `@infrabyx/testing` with it. No migration, setting or environment variable.

## 7hd. The rules time limit bounds the engine's work (`@infrabyx/connectors` minor; PR-FBX-900; R1-D-412)

- **What changes for you:** with the `zen` engine, a load spike in your API process (a long synchronous task, a GC pause, a busy libuv pool) no longer turns a valid decision into `UNDETERMINED` (`timeout`). The budget (`rules.eval.timeout_ms`, the `timeoutMs` you pass) is compared with ZEN's own evaluation time.
- **Unchanged:** a rule that overruns its budget, an engine error and an invalid input are still `UNDETERMINED`, routed to the human queue, never allowed. A ZEN call that never answers is `UNDETERMINED` after `waitCeilingMs(budget)`: ten budgets, at least 1 s, so 2 s for 200 ms. `json-rules` and `memory` are timed by the clock as before.
- **Your own engine:** an adapter built on `compiled()` may return `{ rows, workMs }` with `{ reportsWork: true }` to be timed by its own work.
- **FinbyxCl:** you may remove the test-only `testRuleEngine` shim of FLAKY-04 and keep `zen` in every suite.
- **Adopt:** move to the new `@infrabyx/connectors` minor. No migration, setting or environment variable.

## 7he. Officer functions: the whole-time director, the MD or CEO, and assignment in your executor (`@infrabyx/contracts`, `@infrabyx/tenancy` minors; PR-FBX-77 to 79; R1-D-413)

```ts
// Inside your own approved maker-checker executor, in its transaction:
const { assignmentId } = await functions.assignIn(tx, {
  userId,
  function: "FN:WHOLE_TIME_DIRECTOR",
  reason: "Board resolution 7/2026",
  entityRef: "ent_1",
  registerRef: "org.entity_officer/eo_9",
  approval: { requestRef: request.id, makerId: request.makerId, approvedBy: checkerId },
  // assignedAt: new Date("2026-01-05"), for a backfill
});
await functions.revokeIn(tx, assignmentId, {
  reason: "Resigned",
  approval: { requestRef, approvedBy },
});
```

- **New platform functions:** `FN:WHOLE_TIME_DIRECTOR` (the Board-designated whole-time director, s. 2(94)) and `FN:MD_CEO`, under `OFFICER_POLICY` (per entity, one holder, register row, checked revocation) unless you pass your own policy for them.
- **`assignIn` and `revokeIn`:** call them only from the executor of a request your own maker-checker approved. The checks and ledger entries are those of an approved `tenancy.function.assign` request. The approver is neither the maker nor the assignee. `via: "product"` marks the route. Backfill dates may not be in the future.
- **Two entities, one person:** a per-entity function may now be held by one person for two legal entities of a tenant (once per entity). FinbyxCl: re-run your backfill and drop the shim and `HELD_ELSEWHERE` once on this release.
- **Adopt:** move to the new `@infrabyx/contracts` and `@infrabyx/tenancy` minors and run migrations (0035 builds an index concurrently, then drops 0011's). No setting or environment variable.

## 7hf. Ecosystem data schemas for risk, grievance and portability (`@infrabyx/contracts` minor; PR-FBX-86, 88, 902, 905; R1-D-414)

```ts
import {
  LimitBreachedData,
  RISK_EVENTS,
  riskIdempotencyKey,
  GRIEVANCE_EVENTS,
  PORTABILITY_EVENTS,
} from "@infrabyx/contracts";

const data = LimitBreachedData.parse({
  legal_entity_id,
  limit_id,
  episode_id,
  update_seq: 1,
  limit_type: "REGULATORY",
  status: "OPEN",
  unit: "RATIO",
  value: "0.2134",
  limit: "0.2",
  first_breach_at,
  projected: false,
  citation: "CON 33",
  counterparty_ref: "ps_2026_…",
});
const type = RISK_EVENTS.LimitBreached.type; // in.infrabyx.risk.LimitBreached.v1, regulated
const key = riskIdempotencyKey("LimitBreached", data); // limit_id=…|episode_id=…|update_seq=1
```

- **`risk` (§6.22):** `LimitBreachedData` and `CapitalRatioComputedData`, both signed. Amounts in integer paise, ratios as decimal fractions in strings (0.25 is 25 %), a `unit` on `LimitBreached`. Counterparty and group references are `ps_<epoch>_<HMAC>` pseudonyms; any Aadhaar number, PAN, e-mail or phone in a string is refused.
- **`grievance` (§6.12):** `GrievanceRaised`, `GrievanceUpdated`, `GrievanceEscalated`, `OmbudsmanReferralRecorded`, `GrievanceReopened`, `GrievanceRated`, with §6.12's keys, forums, stages and the 1 to 5 rating.
- **`portability` (§6.26):** `StorageTargetConnected` (never `WELLNESS`), `BackupCompleted`, `RestoreTested`, listed with the existing `ExportRequested` and `ExportCompleted`.
- **FinbyxCl:** replace the local schemas in `risk` and `grv` and Phase 15b's with these. Where a field's form is the platform's choice (owner question #260), map yours to it.
- **Adopt:** move to the new `@infrabyx/contracts` minor. No migration, setting or environment variable.

## 7hg. Ratio limits read strictly, the PCA proximity band, NNPA with NPIs, and the MFI monitors (`@infrabyx/regcalc` minor; PR-FBX-84, PR-FBX-89; R1-D-415)

```ts
import { ratios, RATIO_M01, mfiProvisionFloor, mfiQualifyingAssets } from "@infrabyx/regcalc";

const report = ratios(
  {
    profile,
    data,
    pca: { proximityBps: 150, nonPerformingInvestments: { net: "2.5" } },
    lines: { A02: { comparison: "lt" } }, // your own reading at the limit, if you take one
  },
  RATIO_M01, // 1.1.0: P01 and P02 "gt", V02 "lt"
);
report.ratios.find((l) => l.id === "P01")?.comparison; // "gt": exactly 50 % is RED
report.pca.indicators.find((i) => i.key === "NNPA"); // { proximityBps, nearThreshold1, … }

mfiProvisionFloor({ portfolio, overdue91To179, overdue180Plus, guaranteed, held }); // floor, shortfall
mfiQualifyingAssets(quarters); // consecutiveShortfalls, remediationPlanDue
```

- **Strict limits (PR-FBX-84):** a rule's `comparison` says what the ratio must be against its limit. RATIO-M01 1.1.0 reads P01 and P02 as "more than 50 per cent" and V02 as "below 6 per cent", so a ratio exactly on those limits is now RED (it was AMBER). Every other rule is read as before. Each line reports `comparison`.
- **PCA (PR-FBX-89 (1)):** each indicator has a `key`, `proximityBps` (negative once past threshold 1) and, with a band, `nearThreshold1`. Near is not a breach; publish it as a `KriBreached`, as §6.22 says. Pass `nonPerformingInvestments` to include NPIs in the NNPA indicator (owner question #261 on the formula); the A02 line is unchanged.
- **MFI (PR-FBX-89 (2), (3)):** `mfiProvisionFloor` (MFI 25(1), 26) and `mfiQualifyingAssets` (MFI 12), pure functions over your figures, each with its `basis`.
- **FinbyxCl:** replace `risk`'s PCA band, MFI floor and counter with these; a ratio report pinned at P01 = 0.5 or V02 = 0.06 changes from AMBER to RED.
- **Adopt:** move to the new `@infrabyx/regcalc` minor. No migration, setting or environment variable.

## 7hh. The ALM stock ratios, the gap limits and DNBS04A (`@infrabyx/regcalc` and `@infrabyx/testing` minors; PR-FBX-80, PR-FBX-81; R1-D-416)

```ts
import { almModel, ratios, RATIO_M01_ALM, stdlStatement } from "@infrabyx/regcalc";

// Para 43: L11 to L16, Information until your Board sets a limit (enter it as the line's own).
ratios({ profile, data, lines: { L11: { limitType: "Maximum", limit: "0.25" } } }, RATIO_M01_ALM);

// Para 52: per-bucket limits on the rate gaps, as a share of the base your Board chose.
almModel({
  ...input,
  setup: {
    ...input.setup,
    gapLimits: { base: "EARNING_ASSETS", baseAmount: "870", size: ["0.05", "0.05"], negative: [] },
  },
}).rate.gapLimits; // { base, baseAmount, buckets: [{ gap, share, limit, limitApplied, result }], breaches }

// Para 42, Annex IV: DNBS04A from the entered figures by line code.
stdlStatement({ lines: { "A.1.i": ["100", "50"], "B.6": ["40", "40"] } });
// outflows and inflows by line, A, B, C, D and E by bucket and in total
```

- **Stock ratios (PR-FBX-80 (1)):** `RATIO_M01_ALM` is RATIO-M01 with para 43's six ratios after L10 (short-term liabilities to total assets, to long-term assets and to total liabilities; commercial paper, short-term NCDs and long-term assets to total assets) and four new items (`stl`, `lta`, `ncdst`, `tl`). `RATIO_M01` is unchanged: it stays the filed workbook's pack.
- **Gap limits (PR-FBX-80 (2)):** a limit on a positive or negative gap applies where set for the gap's sign (a zero gap counts as positive), else the size limit. A blank limit is `NOT_SET`, never 0; a base of 0 gives `NO_DATA`. You supply the base amount (owner question #262).
- **DNBS04A (PR-FBX-81):** the filed return format's lines and sub-items (including A.5's and B.7's). A line with sub-items is their sum, or is entered itself when none of them is. E is null where A is 0. The off-balance sheet details table is not modelled: enter A.7 and B.9 as totals. `@infrabyx/testing` adds a `stdlStatement` contract case.
- **FinbyxCl:** replace `risk/rules.ts` `stockRatios` and `gapLimitResults`, and `risk/stdl.ts` `stdlStatement`, with these.
- **Adopt:** move to the new minors. No migration, setting or environment variable.

## 7hi. The ALM mismatch limits over cumulative outflows, and an Upper Layer IFC's infrastructure room (`@infrabyx/regcalc` and `@infrabyx/testing` minors; owner #259, #262 (b); R1-D-417)

```ts
import { almModel, exposureMonitorDirections } from "@infrabyx/regcalc";

// ALM paras 39 and 40: always worked out from the statement, nothing to pass for the first three
// buckets; your Board's limits for the others come from your settings (blank: NOT_SET).
almModel({
  ...input,
  setup: { ...input.setup, boardMismatchLimits: [null, null, null, "0.25", "0.25", "0.3", "0.3"] },
}).mismatchLimits;
// { base: "CUMULATIVE_OUTFLOWS", buckets: [{ cumulativeOutflows, cumulativeMismatch,
//   cumulativeShare, limit, source: "PARA_39" | "BOARD" | null, result }], breaches, notSet }

// CON 34 and 35's second provisos for an Upper Layer IFC: off unless you set it.
exposureMonitorDirections({
  ...exposure,
  setup: { ...exposure.setup, upperLayerIfcInfrastructureRoom: true },
}).upperLayerIfcInfrastructureRoom; // true only for an Upper Layer IFC
```

- **Mismatch limits (owner #262 (b)):** the base is the statement's cumulative cash outflows to the end of each bucket, which the model works out. The 1–7, 8–14 and 15–30 day buckets are held to para 39's 10, 10 and 20 per cent (a stricter figure still goes in `regulatoryLimits`); `boardMismatchLimits` must be blank there. The other buckets take your Board's internal prudential limits (para 40), measured the same way, from your settings: a blank one up to one year (buckets 4 to 7) is `NOT_SET` and listed in `notSet`; after one year it is `NO_LIMIT`. Where `boardMismatchLimits` is blank, a figure you already entered in `regulatoryLimits` for that bucket stands as the Board's. `NO_DATA` when no outflow is entered at all. `structural`, `dashboard` and the ALM-M01 worked example are unchanged.
- **Para 52's rate gap limits** (`setup.gapLimits`, §7hh) are a different limit: para 52 relates them to total assets, earning assets or equity, which the statements do not carry, so you still give that base's amount.
- **Upper Layer IFC (owner #259):** `setup.upperLayerIfcInfrastructureRoom` (default off). On, an Upper Layer IFC's infrastructure part gets 5 points of room for a single counterparty, the limit never above 30 per cent (CON para 34, second proviso), and 10 points for a group (CON para 35, second proviso; no cap stated) `[VERIFY: counsel]`. Off, it gets none, as the para 39 table shows. It does nothing for a Middle Layer IFC (CON 14) or any other company, and the report says whether it applied. Keep it as a tenant setting with no default.
- **Contract cases:** `@infrabyx/testing` adds `ALM_MISMATCH_CASES`, which run when a calculator has `almMismatchLimits` (para 39's base worked out with no setting; the Board's limits from settings, a blank one not set).
- **FinbyxCl:** your `risk/rules.ts` gap-limit results can read `mismatchLimits` for the liquidity limits. A Base Layer tenant is unaffected by the IFC setting.
- **Adopt:** move to the new minors. No migration or environment variable; two optional inputs, which you hold as settings with no default.

## 7hj. CAP's risk-weighted assets and SEC-ERBA (`@infrabyx/regcalc` and `@infrabyx/testing` minors; PR-FBX-87; R1-D-420)

```ts
import {
  CAP_RW_PACK,
  capitalRiskWeights,
  secErba,
  tightenCapitalPack,
  tranchePoints,
} from "@infrabyx/regcalc";

// SEC-ERBA on the interface of FinbyxCl's kernel: the same names and fields, exact Decs.
const r = secErba({
  exposure: "1500",
  rating: { term: "LONG", grade: "AA+" },
  senior: true,
  ...tranchePoints("2000", "1500", "0"),
  maturityYears: "3",
}); // riskWeightPct 22.5, rwa 337.5 (CAP 48, Note A)

// CAP 18 over a book: on-balance rows, guarantee cover, CCFs and the current exposure method.
const report = capitalRiskWeights(
  {
    asOf: "2026-09-30",
    crarMinPct: "15", // only needed where a guarantee has a first-loss part
    lines: [
      { kind: "ON_BALANCE", id: "L1", row: "3(e)", amount: "1000", provisions: "50" },
      {
        kind: "ON_BALANCE",
        id: "L2",
        row: "3(e)",
        amount: "1000",
        guarantee: { scheme: "CGTMSE", maxPermissibleClaim: "850" },
      },
      { kind: "OFF_BALANCE", id: "O1", instrument: "9(ii)", amount: "200", counterparty: "BANK" },
      {
        kind: "MARKET",
        id: "M1",
        counterparty: "BANK",
        netting: true,
        contracts: [
          { type: "INTEREST_RATE", notional: "1000", markToMarket: "30", residualYears: "3" },
        ],
      },
    ],
  },
  tightenCapitalPack(CAP_RW_PACK, { onBalance: { "3(e)": { weightPct: "110" } } }), // optional
);
// report.lines[i]: exposure, weightPct, ccfPct, rwa, deduction, guarantee, cem, citations
// report.rwa: { onBalance, offBalance, market, total }; report.deductions
```

- **Exact figures (owner decision 1):** every weight, exposure and RWA is an exact `Dec`. Round for display yourself; FinbyxCl's kernel rounded the weight to six decimals of a per cent and the RWA to four decimals of a rupee.
- **SEC-ERBA:** `secErba`, `tranchePoints`, `trancheMaturity`, `boundedMaturity`, `erbaTotal`, `securitisationCapital`, `ERBA_TABLES` and the grade lists take FinbyxCl's names and fields; results are `Dec` instead of strings, and refusals are `RegcalcError` (422, `field` named) instead of `RangeError`. `securitisationCapital`'s options are `originatorPoolCharge` and `implicitSupportPoolCharge` (no `Inr` suffix). Para 47's senior floor also applies to STC `[VERIFY: CA]`.
- **On-balance lines:** `row` is the 18(1) serial number (`"1"` to `"6(e)"`, as `CAP_ON_BALANCE_ROWS` lists). `provisions` (18(2)(i)), `setOff` (18(2)(iii)) and `deductedFromOwnedFund` (18(2)(ii), 0 %) are optional. For rows 2(e)(i) and (ii), `extant: { weightPct, nextReviewOn }` keeps the lower weight under the third proviso until the next review or renewal, or 31 Mar 2027, whichever is earlier; after that it is refused, so stop passing it.
- **Guarantee cover (18(2)(iv)):** pass the scheme's `maxPermissibleClaim` (0 % up to it, the rest at the row's weight) and any `firstLoss` (deducted in full; then `crarMinPct` is required, and a line whose charge would exceed the unguaranteed one is taken as unguaranteed, (c)). You work out the claim from the scheme's terms (owner decision 4). CAP's examples (CGFSF, CGFSD, CGFMU, CGTMSE) and ECLGS 5.0 (75 % of the guaranteed portion) are in `CAPITAL_CASES`.
- **Off-balance lines:** `instrument` is the 18(4) serial number (`"9(i)"` up to one year, `"9(ii)"` over); `cashMargin` is deducted first (18(5)(i)); for an undrawn facility pass the most that could still be drawn (18(5)(ii)). The counterparty is `GOVERNMENT` (0 %), `BANK` (20 %) or `OTHER` (100 %).
- **Market lines:** one per counterparty or netting set. Each contract is `INTEREST_RATE` or `FX_GOLD`, with its effective notional, signed mark-to-market and residual maturity; `remainingPayments`, `nextResetYears`, `floatingFloating` and `exchangeTraded` cover 18(8)(iv) and 18(7)(iv). `netting: true` applies 18(8)(v) (net replacement cost and ANet); `centralCounterparty: true` gives zero exposure (18(7)(v)).
- **Not modelled:** CDS, partial credit enhancement, repo in corporate debt and securities posted with CCPs are refused by name (`input_invalid`). Raise a platform request when you need one.
- **The pack:** `CAP_RW_PACK` is in force from 1 Apr 2026; an earlier `asOf` is `rule_pack_not_in_force`. A tenant may raise a weight, CCF, add-on factor or ERBA floor through `tightenCapitalPack`, never lower one (`rule_pack_invalid` with the path). Keep the overrides as tenant settings; `report.pack.overridden` lists what was raised.
- **Contract cases:** `@infrabyx/testing` adds `CAPITAL_CASES`, which run when a `RegcalcCalculator` has `secErba` or `capitalRiskWeights` (decimal strings in and out, compared to 1e-9).
- **FinbyxCl:** replace `packages/domain-kernel/src/capital/sec-erba.ts` with these and run `CAPITAL_CASES` against your adapter; `report.rwa.total` feeds `CapitalRatioComputed` and `capitalAfterStress`.
- **Adopt:** move to the new minors. No migration, setting or environment variable.

## 7hk. A declared attribute on a function assignment: the ALCO's head (`@infrabyx/tenancy` minor; PR-FBX-82; R1-D-421)

A function's policy can now declare attributes an assignment carries, for example `HEAD` for the head of the ALCO (ALM
Directions Chapter II para 8), unique per entity.

```ts
const fns = new TenantFunctions({
  kernel,
  audit,
  approvals,
  functions: ["FN:ALCO_MEMBER"],
  policies: { "FN:ALCO_MEMBER": { perEntity: true, attributes: { HEAD: { unique: true } } } },
}).register();

// Inside your approved executor (or through requestAssign, which carries it to the approval):
await fns.assignIn(tx, {
  userId,
  function: "FN:ALCO_MEMBER",
  entityRef,
  attribute: "HEAD",
  reason,
  approval,
});

// Reading, in your transaction: the active holders, each with `attribute` (null when none).
const holders = await fns.holdersIn(tx, "FN:ALCO_MEMBER", entityRef);
const head = holders.find((h) => h.attribute === "HEAD");
```

- **Declared only:** an attribute name matches `^[A-Z][A-Z0-9_]{0,31}$`; one the function's policy does not declare
  is refused. A `unique` attribute is carried by at most one active holder per tenant, or per entity when the function
  is `perEntity`; a second is refused with `ConflictError` ("… already has a HEAD for ent_1; end that assignment
  first"), and the partial unique index of migration 0036 backs it.
- **Changing it:** revoke the assignment and assign again; the attribute is never updated in place.
- **`holdersIn(tx, fn, entityRef?)`** reads in your transaction (an executor or a read model); `assignments(ctx)` also
  returns `attribute`. The attribute is a label: it grants nothing; rights come from roles and functions as before.
- **FinbyxCl:** drop `risk.alco_member.head` in favour of `attribute: "HEAD"` (your own migration) and replace your
  product-local `holdersIn` with this one.
- **Adopt:** run `@infrabyx/tenancy` migration 0036 (no transaction; concurrent index). No setting or environment
  variable.

## 7hl. Signing regulated events and approvals with a KMS key (`@infrabyx/contracts`, `@infrabyx/connectors`, `@infrabyx/crypto` and `@infrabyx/testing` minors; OWNER-KMS-SIGN-01; R1-D-426, R1-D-427)

Above staging, sign every regulated event (`CapitalRatioComputed`, `LimitBreached` and the others of §3.6) and, where you
want it, the approval record, with a KMS-held ES256 key, and fail closed without one.

```ts
import {
  assertSigningKey,
  kmsRegulatedSigner,
  kmsVerifyKey,
  RegulatedKeyRing,
  signRecord,
  signRegulatedMessage,
  canonicalize,
} from "@infrabyx/crypto";

// At boot, above staging: stay not-ready until the key passes (IPB-KMS-001 with
// meta.reason signing_key_missing | signing_key_not_p256 | signing_key_round_trip_failed).
const { kid } = await assertSigningKey(kms, settings.regulatedSigningKeyId);

// Publishing: the kid is the version-pinned id (AWS the key ARN, Vault "<name>:v<n>").
const signer = await kmsRegulatedSigner(kms, settings.regulatedSigningKeyId);
const jws = await signRegulatedMessage({ event, kid: signer.kid, sign: signer.sign });

// The approval record itself, when you want it signed too (verifiable with the public key alone).
const record = await signRecord(kms, signer.kid, new TextEncoder().encode(canonicalize(approval)));

// Verifying (the consuming product): a ring entry per pinned kid, with the overlap window.
const ring = new RegulatedKeyRing([await kmsVerifyKey(kms, kid, { notAfter })]);
```

- **`KmsPort.sign`** now promises any message up to 1 MiB (`KMS_SIGN_MAX_BYTES`) and refuses a longer one with
  `IPB-PORT-003` `message_too_large`. Every adapter fails closed with `IPB-PORT-001` and `meta.reason` `key_unknown`,
  `not_a_signing_key` or `key_version_unknown`, or `IPB-KMS-001` when the KMS will not use the key now.
- **`KmsPort.pinSigningKey`** (optional on the port; `AwsKms`, `VaultTransit` and `LocalKms` have it) answers the
  pinned id. Use it as the `kid`, never the key name: after a Vault `rotate`, a message signed under `<name>:v1` still
  verifies with the `v1` public key. AWS asymmetric keys never rotate in place: rotate by creating a new key and keep
  the old one in your verifiers' ring until the overlap ends.
- **Contract cases:** `@infrabyx/testing` exports `kmsSigningContractCases(() => ({ signing, symmetric, unknown?,
rotation? }))` and the synthetic `capitalRatioComputedEvent()` and `limitBreachedEvent()`. The platform runs them
  against `AwsKms` (LocalStack), `VaultTransit` (OpenBao) and `LocalKms`; run them against any KMS adapter of your own.
- **Terraform (optional):** `infra/terraform/modules/aws/kms` takes `signing_keys = ["regulated"]` and answers
  `signing_key_arns`, `signing_dr_key_arns` and `signing_aliases` (`alias/<name>-sign-<key>`). Empty by default; the
  key policy is yours.
- **FinbyxCl:** replace the product-local KMS signing shim with `kmsRegulatedSigner` and `kmsVerifyKey`, call
  `assertSigningKey` at boot above staging next to `KmsPort.health()`, and keep failing closed when it throws.
- **Adopt:** move to the new minors. No migration, setting or environment variable; the key id is your own setting.

## 7hm. The four unsigned §6.22 risk events (`@infrabyx/contracts` minor; PR-FBX-911; R1-D-430, R1-D-431)

```ts
import {
  KriBreachedData,
  LossEventRecordedData,
  RiskSnapshotPublishedData,
  RISK_EVENTS,
  riskIdempotencyKey,
} from "@infrabyx/contracts";

const kri = KriBreachedData.parse({
  legal_entity_id,
  kri_id: "kri_pca_proximity",
  metric_id: "met_crar_pca_proximity",
  metric_version: "3",
  unit: "RATIO",
  value: "0.012",
  threshold_version: "2026.12",
  rag: "RED",
  episode_id,
  update_seq: 1,
  status: "OPEN",
  observed_at,
});
const type = RISK_EVENTS.KriBreached.type; // in.infrabyx.risk.KriBreached.v1, not signed
const key = riskIdempotencyKey("KriBreached", kri); // kri_id=…|episode_id=…|update_seq=1
```

- **`KriBreachedData`:** key (`kri_id`, `episode_id`, `update_seq`); a cure is an update with a higher `update_seq` and
  `status: CURED`. `value` and the optional crossed `threshold` are figures in `unit` (`RATIO`, `PAISE`, `COUNT`).
  `ldc_approval_ref` carries the LawDocsComply approval of a threshold version that came from there. The PCA-proximity
  KRI (§6.22 "PCA") is a `KriBreached`, never a `LimitBreached`.
- **`LossEventRecordedData`:** key (`loss_event_id`, `version`). `taxonomy.event_type` is one of the seven Basel
  level-1 types (`BASEL_EVENT_TYPES`); `level2` and `level3` are your codes (`^[A-Z0-9_.]{1,32}$`). The ORM para 42
  dates: `occurred_on`, `discovered_on`, `accounted_on` (absent only for a `NEAR_MISS`), never before the occurrence.
  `net_paise` = `gross_paise` − `recoveries_paise`. For an individual borrower set `individual_borrower: true` and send
  `amount_band` (`LOSS_AMOUNT_BANDS`, rupee bands up to ₹10,000, ₹1 lakh, ₹10 lakh, ₹1 crore and above) instead of the
  three amounts, which are then refused.
- **`StressTestCompletedData`:** key (`scenario_id`, `run_id`); `reverse` for a reverse-stress run;
  `snapshot_sha256`, `model_versions` (each model once) and `periods` in order of `period_end`, at most one per month
  of `horizon_months`, each with `crar` and `tier1_ratio` and, where the run computes them, `cet1_ratio`, `lcr`,
  `sls_gap_ratio` and `pca_proximity_bps`.
- **`RiskSnapshotPublishedData`:** key (`producer`, `scope`, `as_of`, `run_no`). `producer` is `FX` or `UD`; `scope`
  is `ENTITY` (Finbyx daily and month-end) or `RE_PACK` (Udofin's quarterly pack, with `re_ref`). The key names no
  entity, so **number your runs per tenant and `as_of` across all your entities**: two entities' snapshots of one day
  never share a `run_no`. `schema` is `risk_snapshot_v1`; 1 to 2,000 metrics, each once, each item closed.
- **Personal data:** every string is read, unknown top-level fields included; an Aadhaar number, PAN, e-mail or phone
  is refused. Metric figures are not read, so a ten-digit amount is never taken for a phone number.
- **FinbyxCl:** replace the product-local schemas under the same names with these before Phase 14d. The publish itself
  (`contenthash`, `prevhash`, acknowledgement) is PR-FBX-912, after the pilot.
- **Adopt:** move to the new `@infrabyx/contracts` minor. No migration, setting or environment variable.

## 7hn. The §6.5 collateral events and APIs (`@infrabyx/contracts` minor; PR-FBX-908; R1-D-430, R1-D-432)

```ts
import {
  COLLATERAL_EVENTS,
  CollateralValuationUpdatedData,
  collateralIdempotencyKey,
  collateralOpenApi,
  EligibilityQuoteResponse,
} from "@infrabyx/contracts";

const data = CollateralValuationUpdatedData.parse(valuation);
const type = COLLATERAL_EVENTS.CollateralValuationUpdated.type; // in.infrabyx.collateral.….v1
const key = collateralIdempotencyKey("CollateralValuationUpdated", data); // loan_id=…|valuation_run_id=…
const fragment = collateralOpenApi(); // OpenAPI 3.1: both POST paths and their schemas
```

- **Events:** all eleven §6.5 events, with §6.5's idempotency keys. The four signed ones (`CollateralPledgeCreated`,
  `MarginCallRaised`, `CollateralInvoked`, `CollateralReleased`) are regulated messages; the other seven are not.
- **Forms:** amounts in integer paise; `units` (up to four places), `weight_grams` (three), prices, haircuts and LTVs as
  decimal strings; a security is an ISIN (with its check digit, `isinValid`) or an AMFI `scheme_code`, never both, and
  appears once per list. References only, never names; any Aadhaar number, PAN, e-mail or phone in a string is
  refused, unknown fields included; the figure fields are not read as text.
- **Rules worth knowing:** a sealed gold packet's pledge states `weight_grams`, every other provider its
  `securities`; DP is never above the value; `MarginCallRaised` states `permitted_ltv`, below the `ltv`; a release
  with compensation has a delay, and a CERSAI satisfaction or Vahan NOC states its `registry_ref`.
- **APIs:** `POST /v1/collateral/eligibility-quotes` (`EligibilityQuoteRequest`, `EligibilityQuoteResponse`, always
  `indicative: true`) and `POST /v1/margin-calls/{id}/cure-intents` (`CureIntentRequest`, `CureIntentResponse`), each
  with a required `Idempotency-Key`, budget 2 s. `collateralOpenApi()` is the fragment Udofin's Pact suite reads; the
  cross-field rules live in the zod schemas, so check them there too.
- **FinbyxCl:** replace the `las` module's local schemas with these. The pledge, lien and price-feed ports
  (PR-FBX-909) follow in the same release.
- **Adopt:** move to the new `@infrabyx/contracts` minor. No migration, setting or environment variable.

## 7ho. The pledge, lien and price-feed ports (`contracts`, `connectors`, `fakes`, `testing`, `config` minors; PR-FBX-909; R1-D-430, R1-D-433, ADR-0019)

```ts
import { FakePledgeDepository, FakeLienRta, FakePriceFeed } from "@infrabyx/fakes";
import { priceSnapshotAge } from "@infrabyx/contracts/ports";

const depository = new FakePledgeDepository(); // a PledgeDepPort, below staging
const pledge = await depository.requestPledge({
  pledgeRequestId: "plr_…", // your key: a resend answers the same pledge
  pledgorAccount: "1208…", // 16-digit CDSL or IN + 14 digits NSDL
  pledgeeAccount: "IN30…",
  agreementNo: "LAS-…",
  securities: [{ isin: "INE002A01018", units: "100" }],
  expiresAt: "2026-12-19T18:00:00+05:30",
});
const prices = await new FakePriceFeed({ files }).snapshot("EQUITY_BHAVCOPY", "2026-12-14");
if (priceSnapshotAge(prices, "2026-12-14", holidays) > 1) freezeNewDrawdowns(); // your rule (Part 7.3)
```

- **`PLEDGE_DEP`:** `requestPledge`, `pledgeStatus`, `cancelPledge` (only before the pledgee accepts:
  `not_cancellable` after), `requestClosure`, `invokePledge` (all or part), `holdingsStatement`; Part 7.3's states,
  moved only along `PLEDGE_TRANSITIONS`. Adapters `cdsl-las` (reference) and `nsdl-epledge`.
- **`LIEN_RTA`:** `markLien`, `lienStatus`, `revokeLien`, `invokeByRedemption` (all or part), `statement` for SOA units
  by AMFI scheme code. Adapters `mf-central` (reference), `cams`, `kfintech`.
- **`PRICE_FEED`:** `snapshot(kind, asOf)` for `EQUITY_BHAVCOPY`, `MF_NAV` or `BOND_VALUATION`: the newest file on or
  before `asOf`, with `fileAsOf` (the file's own date) and `sourceFileSha256` (of the bytes read); never a price that
  was not in the file. `priceSnapshotAge` counts business days; the freeze is yours. Adapters `nse-bhavcopy`,
  `amfi-nav` (public files) and `bond-valuer`.
- **Rules:** at most CONFIDENTIAL, `IN`; any PAN, Aadhaar number, e-mail or phone in a body is refused before it is
  sent (account and folio ids are not read as text); each request is keyed by its id, the id with another body is
  `IPB-PORT-004`. The OTP is entered at the depository or registrar; pass a consent reference, never the OTP.
- **Not live yet:** every adapter is stub-shaped, off (`int.<port>.<adapter>.enabled` false) and unproven until the owner
  opens an account or names a source. Use the fakes, or the stubs in `@infrabyx/testing`
  (`startPledgeDepStub`, `startLienRtaStub`, `startPriceFileStub`), and the contract cases to test your own code.
- **Adopt:** move to the new minors; FinbyxCl replaces its `las` shims. New settings (all off or empty):
  `int.pledge_dep.{cdsl_las,nsdl_epledge}.{enabled,host}`, `int.lien_rta.{mf_central,cams,kfintech}.{enabled,host}`,
  `int.price_feed.{nse_bhavcopy,amfi_nav,bond_valuer}.{enabled,host}`. No migration or environment variable.

## 7hp. Export jobs as of an instant, incremental archives, the second approver and single-use links (`@infrabyx/export`, `@infrabyx/contracts` minors; PR-FBX-913; R1-D-430, R1-D-435)

```ts
// A full-tenant export: one ORG_OWNER submits, another approves with a fresh MFA step-up.
const { approvalId, jobId } = await exports.submit(owner, { scope: { type: "FULL_TENANT" } });
await exports.decide(secondOwner, approvalId, "approve", {
  mfa: token.amr.includes("mfa"),
  iat: token.iat,
  authTime: token.auth_time, // preferred where the provider gives it
});
await exports.run(tenantId, jobId); // from your queue consumer; resumes where it stopped

// As of an instant, and the daily incremental after it.
await exports.request(owner, {
  scope: { type: "AUDIT_PACK" },
  asOf: new Date("2026-12-31T18:29:59Z"),
});
await exports.request(owner, {
  scope: { type: "DATASET", ref: "loan_ledger,audit_event" },
  kind: "DAILY",
});

// A single-use link for someone else in the tenant.
const { token, expiresAt } = await exports.createLink(owner, archiveId); // shown once
const { url } = await exports.redeem(recipient, token); // second use: IPB-EXP-012 link_used
```

- **As of:** `asOf` cuts every dataset at that instant; the manifest states `as_of` and `snapshot_at`. Refused
  `IPB-EXP-007` in the future, before the tenant's first audit event, or over a dataset that changes in place
  (`meta.dataset`, `export_as_of_not_cuttable`). Give a dataset a cut column in your export map: `"asOf": { "column":
"posted_at" }` (a minor map bump).
- **Incrementals:** `kind` `DAILY` or `WEEKLY` follows the latest archive of the same scope (`IPB-EXP-008` without one).
  Rows in the window go to `changes/<dataset>.jsonl`, rows whose `reversalOf` column is set to
  `reversals/<dataset>.jsonl`, datasets without a cut column whole under `01 Data/`, and the audit entries after the
  predecessor's. The window starts 600 s early: load by id. Check a chain with
  `infrabyx-export verify --chain full.zip daily-1.zip daily-2.zip` (oldest first): a gap, a reorder or a changed
  archive is `export_chain_broken`.
- **Archive standard 1.1:** a 1.0 manifest plus `kind`, `since`, `snapshot_at`, `chain_seq`,
  `predecessor_pack_sha256`, `window_overlap_seconds`. Accept 1.0 and 1.1 when you read archives.
- **Job states:** `requested` → `approved` → `snapshot`, `render`, `package`, `sign`, `deliver` → `completed` →
  `confirmed` (the requester's first download); or `failed` (`IPB-EXP-009` after three failures of one part, with
  `failedDataset` and `failedStep`), `rejected`, `cancelled` (`cancel` before the snapshot) or `expired` (not started
  within 24 hours of approval). Keep calling `sweep()` from your scheduler: it re-enqueues jobs whose worker died.
- **Full tenant:** `request` refuses it (`IPB-EXP-010`); `submit` it, and an ORG_OWNER who is not the maker approves
  through `decide` with the step-up from their verified token (`mfa` true, `authTime` or else `iat` within 300 s). The
  maker is refused `IPB-EXP-011`. A DATASET scope naming every dataset counts as the full tenant. A job held for an
  approval with a delay runs only once the approval is executed. A tenant with one ORG_OWNER must name a second first.
- **Links:** 7 days, never past the archive's 30; single use; stored as a hash; any signed-in user of the tenant holding
  the token may redeem it, and every redemption is ledgered.
- **Adopt:** migrations `export` 0004 and 0005; map `REF-EXPORT-1.8` (or your own with `asOf` and `reversalOf`); full-tenant
  exports through `submit` and `decide`. A job that needs no approval now starts `approved`, not `requested`: if you
  wait for `requested`, wait for either. No setting or environment variable.

## 7lp. Keycloak's pages, a tenant's legal entities, empty lists and chosen files (`@infrabyx/tenancy`, `@infrabyx/ui` minors, and the Keycloak customer image; PR-EQ-049 to 052; R1-D-595)

- **Keycloak's pages:** copy `infra/keycloak/customer-otp` again, keep your `brand/`, and build the image. If your rule keeps red out of
  error text, add `:root { --kc-error-text: var(--color-text); }` at the end of `brand.css`; the build refuses any other colour. Then take out
  your own rules for the focus line, the bar on the card and error text.
- **Legal entities:**

```ts
const entities = new LegalEntities({ kernel, audit }); // @infrabyx/tenancy
const entity = await entities.create(ctx, { name: "Example Finance Ltd" });
await entities.rename(ctx, entity.id, { name: "Example Capital Ltd" });
await entities.createIn(tx, { name }); // inside your own transaction
```

The caller is a named ORG_OWNER or ORG_ADMIN of the tenant. A name is one line of 2 to 200 characters. An entity of another tenant
answers 404; a name that is already the entity's own answers 409.

- **Empty lists:** `<EmptyState title="No reports yet" purpose="…" />`. Without `title` the general one stays.
- **Chosen files:** nothing to do. `FileDrop` shows "Chosen: name.pdf" below the zone; take out a line of your own. It needs your page's
  script; if you render the page without script, the field works as before.

## 7lq. PDF text that follows the page (PR-LD-26; R1-D-597)

`PdfPort.extractText` with the `pdf-text` adapter places each text where the page draws it. No migration, no setting.

- **The text can differ from before.** Two texts that were glued together (`123456` for `123` and `456`) now have a space or a line break
  between them, and texts drawn side by side by the page's own matrix are now joined. Read stored text again only where a rule depends on it.
- **`order: "position"`** gives the page's text sorted by its place. Columns side by side then read as one line, so search it beside the
  usual order, not instead of it.
- **`needsOcr`** is now also true when a font's table contradicts the names of its own glyphs. The page still has text, taken from the names:
  treat it as in doubt and send the page to OCR or to a person.
- **ASCII85 and ASCIIHex** streams are read, also before Flate, as ReportLab packs them. Such pages were `needsOcr` before.
- **The upload check** (`releaseUpload`) now reads a PDF in a worker of its own. A file that needs over 640 MiB or 10 seconds is refused
  (`inflation_limit`, `IPB-SEC-013`), and two files are checked at once in one process; more wait for their turn. `pdfCheck` changes the
  three (`memoryMb` up to 1,024, `timeoutMs` up to 30,000, `atOnce` up to 16). Give the process room for `memoryMb` times `atOnce`.
- **If you bundle your server,** keep `@infrabyx/connectors` out of the bundle, as for `pdf-text`: the worker is a file beside the code. If
  it cannot start, `releaseUpload` throws; it does not blame the file.
- **`checkPdf`** itself still runs where it is called and has no such limits. Use `checkPdfIsolated` for a file from outside.

## 7lr. The limits on customer sign-in codes, by who asks (PR-LD-18; R1-D-598)

The limits of IPB-02 `auth.otp` stay as they are for an account: ten codes in ten minutes, a lock after ten wrong codes. They are now divided.
No migration and no setting; it works after the update.

| Who asks                                          | Codes in the window                         | Wrong codes before the lock                 |
| ------------------------------------------------- | ------------------------------------------- | ------------------------------------------- |
| A device key that signed in to the account before | what the others left of the 10 (at least 3) | what the others left of the 10 (at least 3) |
| Everybody else together                           | 7                                           | 7                                           |
| One `source` among them, when you name it         | 5                                           | 5                                           |

```ts
import { clientLimitKey } from "@infrabyx/tenancy/client-address";

await identity.startChallenge({ tenantId, channel, login, dpopProof, source });
// source: what `clientLimitKey` gives behind your trusted proxies; leave it out when it gives none.
```

- **Do this:** pass `source` where a person asks for a sign-in code. Only a hash of it is kept, together with the account.
- **After a sign-out:** the browser stays known for 30 days when you call `signOut` (§7mu). `revokeDevice` and `signOutEverywhere` forget the device at once (owner answer #86), and the shares of "everybody else" then apply.
- **A new device** now locks after seven wrong codes, not ten. The answer is the same `IPB-SEC-019` with `retryAfterSeconds`.
- Calls that run in the product's own sign-in (step-up, change of login, e-mail) count the device's part by themselves.
- **Your own store:** a `CustomerAuthStore` of your own that ignores the new argument `asker` counts on the account as before.

## 7ls. A full export by the only member of a personal workspace (PR-LD-21; R1-D-599)

A full export needs a second `ORG_OWNER`. In a workspace made for one person there is none, so nobody could download everything. Off until
your product turns it on; no migration, no setting.

```ts
new ExportService({
  ...,
  personalWorkspace: {
    is: async (tenantId) => workspaces.isPersonal(tenantId),
    tell: notifySoleMemberExport(notify), // from @infrabyx/notify
  },
});

await exports.request(ctx, { scope: { type: "FULL_TENANT" } }, { mfa: true, iat, authTime });
```

- **Answer from how the workspace was opened,** never from how many people are in it now: a company whose other owner left is not personal.
- The platform checks the rest itself: the asker is the only row of `tenancy.membership` for the tenant, with `ORG_OWNER` in it. If your
  product does not keep that table, the answer stays "two people".
- **The step-up** is the asker's own, at most 300 seconds old, taken from the verified session. Set `mfa` only when the session really has it.
- `IPB-EXP-010` with `reason: "export_step_up_required"`: ask for a fresh code and call again. With `"export_second_approver_required"`: use
  `submit`, as before.
- **The person is told** by e-mail and in the app (`export.sole_member`), whatever they switched off. Write its e-mail template with `{id}` and
  `{requested_at}` and the string `ntf.export.sole_member.title`, in English and Hindi. The notice is part of the request's transaction: if
  it cannot be recorded, no export is made.
- The ledger names each such export with `export.job.sole_member`. Restricted folders still need a second person.

## 7lt. Seven faults that products reported (24 December 2026; R1-D-601, R1-D-624)

No migration and no setting. Take out your own work-around when you install the release.

- **Charts (`ui`, PR-FBX-109):** a value of 0 in a `StackedColumnChart` draws nothing and is no link; the table still says it. The end labels
  of a `LineChart` keep 14 px between them.
- **A form with a file (`ui`, PR-OH-36):** `<ValidatedForm encType="multipart/form-data">` posts the file without script too.
- **Field encryption (`tenancy`, PR-OH-28):** `fieldCryptoForTenant` and the sealed stores take `tnt_demo`, `tnt_sandbox` and `tnt_platform`
  on the `local` KMS adapter only. Every other adapter refuses them as before.
- **Excel reader (`export`, PR-OH-31):** each sheet of `readXlsx` has `formulas` and `merged`, each with `count` and the first 20 `refs`. Values
  are read as before, so refuse the file yourself where a person must have typed them. A macro is refused at once, as before.
- **Seeds of the scaffold (PR-LD-02):** the gate seed adds its page to a default pack that is there already, and the public seed's documents
  name your product, so that its Trust Centre shows them.
- **`dev:up` (PR-LD-05):** the policy directory is emptied in place, so a second run no longer leaves Cerbos without policies.
- **A missing page that answers 200 (PR-LD-03):** this happens when Next.js is bound to another address than the one you ask, for example
  `-H 127.0.0.1` and `http://localhost`. Next then treats the rewrite to the 404 page as one to another site. Bind to the same name, or to
  `0.0.0.0` as the images do, and let your start-up check ask for a page that does not exist and expect 404.

## 7lu. Dispute events and one list of complaint codes (24 December 2026; R1-D-602)

No migration and no setting. From `@infrabyx/contracts/events`:

- **`ADR_EVENTS`:** the seven events of Specification §6.9 with their schemas and keys. `ADRReferralCreated`, `ADRConsentRecorded` and
  `ADROutcomeRecorded` are signed messages. Amounts are integer paise.
- **A referral states its basis:** `INSTITUTION_CLAUSE` (the clause names the institution the dispute goes to), `BORROWER_CONSENT` (in
  writing, after the dispute began and before the referral) or `CONCILIATION_INVITATION` (conciliation only). The schema refuses a basis that
  does not hold up; `adrBasisProblem` says why, so that you can tell the lender.
- **A borrower's product reads `ADR_BORROWER_VIEWS[name]`,** never the lender's form. It is strict: an event with the claim, the evidence pack, the
  neutral's disclosures or the settlement limits is refused by name. A lender's system makes the referral's view with `adrReferralBorrowerView`.
- **A hearing carries no link.** Send the party through your launch flow (§4.4).
- **Complaint codes:** `GRIEVANCE_CODES` lists the channel, category, status and level of the §6.12 events. The schemas stay open, so show an
  unknown code as "other" (`grievanceCodeKnown`) and never refuse the complaint for it.
- **Tests:** `FakeLender.referDispute(loanId)` and `disputeEvent(name, referralId)` send these events in the borrower's view, signed where they must
  be; `disputeOutbox()` lists them. `lenderContractCases` has two new cases.

**If you have a local reader or list of your own, compare before you replace it.** The names are the Specification's: `provider`, not `institution`;
`udofin_presentation_permitted`; `basis` is a code with `clause` or `consent` beside it.

## 7lv. A readable number for a record (24 December 2026; R1-D-603)

`RecordNumbers` in `@infrabyx/tenancy` gives numbers such as `LD-DOC-2026-000123`. No platform migration: each kind of record has a sequence in your own
schema, made by your own migration.

```sql
create sequence core.doc_number;
grant usage on sequence core.doc_number to app_rw;
```

```ts
const numbers = new RecordNumbers({ product: "LD", sequences: { DOC: "core.doc_number" } });
const reference = await numbers.nextIn(tx, "DOC"); // in the transaction that creates the record
```

- **Unique in your product, across customers, and never given again.** Put a unique constraint on your own column too.
- **Gaps are normal:** a number taken by a transaction that failed is skipped. Do not use these for a series that the law wants unbroken, such as tax invoices.
- **The count does not start again with the year.** The year is the one in India on the day.
- **The number is not a secret and not a permission.** A customer can tell from two of their own numbers roughly how many records all customers made
  between them. Always check who may open a record.
- **After a restore from a backup,** set each sequence well past the last number you have sent out, before anybody signs in.
- `parseRecordNumber` reads what a person types, in any case and with spaces.

## 7lw. Search, vectors, scans, translation and marketing: five ports (24 December 2026; R1-D-604)

Migration: `connectors` 0021 (two tables, no extension).

**SEARCH** (`PgSearch` in `@infrabyx/connectors/search`; `FakeSearch` for tests):

```ts
const search = new PgSearch({
  kernel,
  audit,
  context: (tenantId) => searchServiceContext(tenantId),
  db: pool,
});
await search.indexIn(tx, "documents", [
  { id: doc.id, title, text, attributes: { status }, access: ["team:deals"] },
]);
await search.deleteIn(tx, "documents", doc.id); // in the transaction that erases the record
const page = await search.search("documents", {
  tenantId,
  q: 'rent "notice period"',
  access: marksOf(user),
});
```

- **Always pass `access`,** the marks of the person who searches. A document that has a list is not found without one of its marks.
- **The answer is ids.** Load each record through your own permission check, and show the text from the record.
- **Words:** every word must be there; a word of three letters or more also finds longer words that begin with it; `"in quotes"` finds a phrase.
  All Indian scripts are cut into whole words, and Indian digits equal Latin ones. There are no word stems: "agreed" does not find "agreement".
- **REGULATED text is refused.** Only the words are kept, not the text, but they are CONFIDENTIAL all the same.
- **Size:** one search over 50,000 documents of 400 words in one workspace took about half a second here. For many more in one workspace, ask for another
  engine; it goes behind the same port.
- `reindex` builds the collection again from your records and never brings back what you removed while it ran.

**VECTOR:** the interface, `FakeVector` and contract cases. For passages of documents use `RetrievalService` of `@infrabyx/ai`, which already keeps vectors in
PostgreSQL, seals the text and removes a resource. A second store is not built until a product has vectors of its own.

**OCR and TRANSLATE:** interfaces, `FakeOcr`, `FakeTranslate` and contract cases, so that you can build and test your screens. The reader is `TesseractOcr` (§7mi). **No real
translator exists yet:** it needs a vendor account and the owner's decision.

- `extractText` answers lines with page, place (as parts of the page, from the top left) and confidence. Send it the pages that `PdfPort.extractText` marked `needsOcr`.
- Each page has an `outcome`: `TEXT` with its lines, `BLANK` for a page measured to be empty, or `UNREADABLE` with a reason. **Say "not found" of a file only when
  `ocrUnreadPages(answer)` is empty**; the pages it names go to a person.
- `translate` takes locked terms; `missing` names those that are not in the answer. Show that a machine made the translation, and have a person check `missing`.

**CRM_MARKETING:** the interface, `FakeCrmMarketing` and contract cases; an adapter needs a vendor account. A person is sent only with a consent for each channel. A "no"
from either side stays until a newer consent (`allowAgain`), also after the person was removed. `marketingDifference` compares everybody read back with your list.

## 7lx. Exports: sealed values, files, and a map of the product's own (24 December 2026; R1-D-605)

Migration: `export` 0007 (four empty columns). Nothing changes for a map that uses none of this.

**Sealed values.** A map entity may open columns that the product keeps encrypted:

```ts
contact: {
  source: "crm.contact", id: "id", fields: ["id", "name"], views: [], files: [],
  opens: [{ field: "address", column: "address_enc", keyIdColumn: "address_key", as: "text" }],
}
new ExportService({ ...options, openSealed: fieldOpener((t) => fieldCryptoForTenant(kms, t), kms) });
```

- The column needs its data class. SECRET and unclassified columns are refused, and so are fields named after an Aadhaar or card number.
- **The value is readable in the archive.** So every export that opens one needs a second person with a fresh second factor, also for one dataset.
- A value that cannot be opened stops the export. It is never left out in silence. The README and the data dictionary name the opened fields.
- If the map changed after the approval, the job stops (`IPB-EXP-004`): ask again.

**Files.** `attach: { key: "file_key", sha256: "file_sha", name: "title", folder: "03 Documents" }` carries the file each record keeps in STORAGE.

- **Attach only files that your upload check has passed.** A file in quarantine or in a compartment is left out.
- The archive holds at most 20,000 files and 256 MiB (`attachmentsMaxBytes`, at most 1 GiB). They are held in memory while the archive is written.
- **More than that?** Numbered further ZIP files, and an answer before the start: §7pz.
- Files left out (missing, changed, not this workspace's, in quarantine, in a compartment, or over the limit) are listed in `00 Start Here/files-left-out.csv` and counted in the README and on the job (`filesLeftOut`). Show that number to the person.
- When STORAGE does not answer, the step is tried again; nothing is left out for that.

**A map of your own**, for example one company's records for a person of the sales team:

```ts
ownMaps: [{ map: CRM_MAP, askRoles: ["CRM_LEAD"], approveRoles: ["CRM_HEAD"] }];
const { approvalId, jobId } = await exports.submitOwn(ctx, { map: "CRM", subject: companyId });
await exports.decide(approverCtx, approvalId, "approve", stepUp);
```

- `CRM` is the part before `-EXPORT-` in the map's version. Each entity names its `subject: { column }`, or none does.
- Another person always approves. The asker and an ORG_OWNER may download; an asker who lost the role may not.
- `subject` is an id, never a name: the ledger and the README show it.
- Such a map cannot hold the audit trail or restricted folders.

## 7ly. A board by stage (24 December 2026; R1-D-606)

`StageBoard` in `@infrabyx/ui/board` shows records as cards, one column per stage:

```tsx
<StageBoard id="leads" label="Leads by stage" action="/leads/move" csrfToken={token}
  stages={[{ id: "new", label: "New", count: 40, more: { href: "/leads?stage=new", label: "All new leads" } }, …]}
  cards={[{ id: lead.id, stage: "new", title: lead.name, href: `/leads/${lead.id}`, version: lead.version }]} />
```

- Every move posts `card`, `from`, `to`, and `version` and `csrf` when given, from the card's own "Move" menu. The menu works with a keyboard, by touch and without script. Dragging posts the same form.
- **Check the move on the server**: `moveTo` and `fixedReason` only decide what is offered. Refuse a move whose `version` is old.
- After a move, redirect to `#` and `boardCardId("leads", card)`, so that the focus goes to the card where it now is. Say in a notice what was moved.
- Show at most a few dozen cards per stage, with `count` and `more` for the rest.

## 7lz. Five small steps (24 December 2026; R1-D-607)

- **MinIO behind a proxy (PR-LD-01).** Copy `infra/compose/minio/Dockerfile` and `scripts/dev-up.mjs` again. With `CA_FILE` set, git and Go now trust the proxy's certificate too. `DEBIAN_FIXES=skip` leaves out Debian's fixed packages, only in this local image and only for a network that refuses `deb.debian.org`.
- **Public site without an address (PR-LD-04).** Set `SEED_GROUP_OFFICE_…=none` for an office that is not confirmed, and `SEED_GROUP_REGISTERED_OFFICE="To be confirmed"`. The contact page has no Offices heading without an office. The footer check still names a missing registered office: a site needs one before it goes live.
- **Who drafts a consent notice (PR-OH-30).** `new PurposeConsents({ …, noticeMakerRoles: ["PLT_DPO"] })` adds roles that may draft. Approval does not change. Remove a work-around that adds `ORG_MAKER` for the call.
- **Operations Hub personas (PR-OH-34).** `test.crm_admin`, `test.crm_admin_b`, `test.director`, `test.register_admin` and `test.dpo_ld`. Your realm must know `OH_CRM_ADMIN`, `OH_DIRECTOR` and `OH_ORG_ADMIN` before the seed runs.
- **CSV files of the archive (PR-OH-37).** The README now says to open them as text, because a value may look like a formula. The reference map is `REF-EXPORT-1.12`; if you compare your own archive with a stored one, store it again.

## 7ma. Limits per group, dated settings and self-service workspaces (24 December 2026; R1-D-608)

- **A provider's limits (PR-OH-33).** `new EndpointLimits({ contacts: { perSecond: 10 }, rest: { perHour: 100 } })`; `take(group)` gives 0 or the milliseconds to wait. `createEgress({ …, endpointLimits: { limits, groupOf } })` does it for every call: it waits up to 10 seconds, then fails with `IPB-PORT-002` and `retryAfterMs`. The count is kept by one process: with several senders, give each its share. `ipAllowed(address, networks)` is exported (IPv4).
- **A value your own approval decided (PR-FBX-103).** `settings.scheduleApproved(tx, { key, tier, scopeId, value, effectiveFrom?, reason? }, requestId)` schedules it in your transaction, never before the key's `minNoticeDays` (`IPB-UX-013`). Register such a key with `change: ["system"]` and `mc: false`: your action is then the only way to it. **Check this now if you call `applyApproved` from an action of your own on a key under maker-checker:** once the database guard is loaded (`infrabyx-migrate --settings`), it accepts only the platform's own request for such a key and refuses yours. Since §7na you can name your action on the key.
- **Notice days hold everywhere.** `set` on a key with `minNoticeDays` and no checker used to change it at once. It now answers `IPB-UX-014`: use `propose` and `submit`.
- **A date setting (PR-FBX-107).** `type: "date"` already existed. It now also refuses a day that does not exist, such as 30 February.
- **A workspace the customer opens (PR-LD-16).** `TenantBootstrap.openSelfServe(ctx, tenant, { signUpId, origin, plan, segment, publish })`, for LawDocs and LawDocsComply. The tenant and the event are one transaction. Confirm the person's address and limit new workspaces before you call it. `plan` and `segment` are codes, never free text. Replace `provision` with a made-up request id.

## 7mc. A date and a time in one field (`@infrabyx/ui` minor; PR-FBX-1008; R1-D-610)

`BusinessDateTimePicker` from `@infrabyx/ui/date-picker` takes the same properties as `BusinessDatePicker`. The date is typed as DD-MM-YYYY or chosen from the calendar; the time beside it is typed as HH:MM on the 24-hour clock, and its label says IST. Use it in place of `<input type="datetime-local">`, whose order and clock follow the browser's language.

- `defaultValue`, `min`, `max` and the posted value are `YYYY-MM-DDTHH:MM`, without a zone. **The server reads the value as India time** (`+05:30`) and checks it again. `businessDate` stays a date.
- On the first and the last day allowed the time counts too. A `max` that is only a date includes that whole day.
- Choosing a day never fills in the time: a date without its time is not posted, and the focus goes to the gap. This holds in a plain form, in `ValidatedForm` and for `checkFields`.
- New Hindi strings are drafts until a translator approves them.

## 7md. A copy with a line on every page, and PDF/A (`@infrabyx/connectors`, `@infrabyx/export` minor; PR-UDF-139; R1-D-611)

`PdfMarker` from `@infrabyx/connectors/pdf` is the `pdf-mark` adapter of the PDF port. `watermark(file, text, outputPrefix)` writes a copy whose every page carries the text at its foot; `toPdfA(file, outputPrefix)` makes a PDF/A-2b.

```ts
const pdf = new PdfMarker({
  storage,
  font: pdfMarkPlan, // from @infrabyx/export: the fonts of toPdf
  converter: gotenberg, // only for toPdfA: your GotenbergDocgen
});
const copy = await pdf.watermark(
  file,
  `Copy for ${maskedName} · ${downloadId} · ${date} · verify the original at …`,
  prefix,
);
```

- **A PDF/A stays a PDF/A.** The line is added to the file; nothing in it is drawn anew. So make the document as PDF/A where it is written (`toPdf` with `pdfa: "2b"`, or DOCGEN's `pdfa`), and use `toPdfA` only for a file that is not one. Convert first, then mark.
- `toPdfA` draws the pages anew in Gotenberg: signatures, forms and links may be lost. Look at a sample of your own files before you offer it.
- **The line is a notice, not a protection.** The copy still contains the original's bytes, and anyone can remove the line. Never use it to hide or replace something in the file; mask a name in the text you pass.
- A file with a digital signature can be marked, and a viewer then says that it was changed after signing. That is right for a copy; keep the signed original for download.
- The text is one line of at most 300 characters; it is broken into at most three lines of 8 points. A page too narrow for it is refused (`mark_too_long`).
- The fonts have Latin letters, `₹` and arrows. A text in Hindi or another Indic script is refused (`shaping_required`).
- Refused as well: an encrypted file, a damaged one (`malformed`), and one over the limits of `extractText`. Mark only files that your product made or has already accepted through the AV scan.

## 7me. A sealed bundle of files (`@infrabyx/export` minor; PR-FBX-105; R1-D-612)

`sealBundle` puts files that a workspace keeps in STORAGE into one ZIP, with a manifest that gives each file's SHA-256 and is signed through KMS with the export-signing key. It stores the ZIP write-once until a date you name.

```ts
const bundle = await sealBundle({
  storage,
  signer: await kmsArchiveSigner(kms, exportKeyId),
  tenantId,
  bundleId,
  product: "XX",
  release,
  title: "Files of the import of 24 Dec 2026",
  files: rows.map((r) => ({ id: r.id, storageKey: r.key, sha256: r.sha256, name: r.name })),
  outputPrefix: `tenant/${tenantId}/bundles`,
  createdAt: row.createdAt,
  retainUntil,
});
```

- **The lock cannot be lifted by anyone before `retainUntil`, and the date cannot be made earlier.** Not for an erasure request, and not for a workspace that closes. Bundle only records that a law makes you keep, and never ordinary customer files. Name the law and the period beside the code that sets the date.
- The bundle goes into a `REGULATED` (default) or `AUDIT` bucket. A date more than 10 years ahead is refused as a mistake; `maxYears` allows up to 30.
- **Nothing is left out in silence.** One file that is missing, changed, another workspace's, in quarantine or in a compartment refuses the bundle (`files_unusable`), and `meta.files` names each with its reason. Bundle only files that your upload check has passed.
- Fix `bundleId` (a ULID) and `createdAt` in your own row before you call. A job that runs again then gets the bundle already stored (`existing: true`).
- Write the ledger entry in your own transaction afterwards, with `bundleId`, `manifestSha256` and `retainUntil`.
- The files are held in memory: 256 MiB together by default (`maxBytes`, at most 1 GiB). Run it in a worker.
- Whoever receives the ZIP checks it offline with the verifier inside, or with `infrabyx-export verify <bundle.zip>`.

## 7mg. Fields that a tenant adds to a record (`@infrabyx/contracts`, `@infrabyx/config`, `@infrabyx/ui` minors; PR-LD-07; R1-D-614, R1-D-619)

```tsx
import { checkCustomFieldValues, readCustomFields } from "@infrabyx/contracts/custom-fields";
import { CustomFields, customFieldSummary, ValidatedForm } from "@infrabyx/ui/form";

const fields = (await settings.get(ctx, "cst.custom_fields.matter")) as CustomFieldDef[];
// The page
<ValidatedForm
  id="matter"
  action="/matters"
  errors={customFieldSummary(fields, faults, { t })}
  t={t}
>
  <CustomFields fields={fields} values={values} faults={faults} helpKey="matter.custom" t={t} />
</ValidatedForm>;
// The post
const r = checkCustomFieldValues(fields, readCustomFields(fields, form), record.custom);
if (r.faults.length === 0) save(r.values, { seal: [...r.personal, ...r.sensitive] });
```

- **The definition** is the setting `cst.custom_fields.<record_type>`, a list of at most 50 fields: `key`, `label` (and `labels` by language), `hint`, `type` (`text`, `long_text`, `integer`, `decimal`, `date`, `choice`, `choices`, `yes_no`), `pii_class` (`none`, `personal`, `sensitive`), `required`, `max_length`, `min`, `max`, `options`, `help_key`, `retired`. A definition that is not right is refused with `IPB-UX-008` before a checker sees it. There is no pattern of the tenant's own, because a hostile one can stop a server.
- **A field in use** is retired, never removed. It keeps its type, and its class can only rise. When a class rises, seal the values you already hold.
- **A checker** is asked only when a field with personal data is added, changed, retired or given a higher class (owner, #353; class R2). A field without personal data applies at once. The database guard holds the same rule.
- **The class is chosen, never assumed.** Without `pii_class` the definition is refused. A name, hint, translation or option that points to a PAN, account, card, phone, e-mail, birth date, health, caste or religion cannot be `none`: `customFieldLooksPersonal` says which. The words are English and Hindi; for other languages only an example value is recognised, so ask the person who adds the field to think about the class.
- **Never kept:** a field for an Aadhaar number, a password, a PIN or a one-time code is refused whatever its class. A postal "PIN code" is allowed.
- **Values** stay in your own table, for example in one `jsonb` column. `personal` and `sensitive` name the keys to seal and to keep out of logs, search and exports to other parties. Name them in your export map and your erasure.
- **Old records:** a value that does not change is accepted although a rule changed since, and an option that was taken away stays chosen.
- **Aadhaar:** a field that asks for the number, and a text or a whole number that looks like one, are refused.
- **Dates:** give `dateField` to draw your `BusinessDatePicker`; without it a plain date input is used.
- **Adopt:** migration `config/0014`, then `infrabyx-migrate --settings` if you load the guard's rules; until then the guard refuses a change that no checker approved. If you already store something under this key in a form of your own, change it to this one: the next change of the setting is refused otherwise. `Field` now also takes `min` and `max`.

## 7mh. Checking a tenant's own files before you take them in (`@infrabyx/contracts` minor; PR-FBX-104, step 1; R1-D-616)

```ts
import { checkIntakeFiles, intakeTemplates, readIntakeFile } from "@infrabyx/contracts/intake";

const [customer, loan] = intakeTemplates([
  { key: "customer", version: "1.0", id: "old_id", columns: [/* … */] },
  { key: "loan", version: "1.0", id: "account_no", columns: [/* … ref: "customer" */] },
]);
const rows = readIntakeFile(customer, bytes); // throws IntakeFileError: the whole file is refused
const report = checkIntakeFiles([
  { template: customer, rows },
  { template: loan, rows: loans },
]);
```

- **A template** lists the columns with their type, whether each is required, and which other template a column points to.
  `intakeTemplateCsv` gives the empty file, with invented examples if you want them. CSV in UTF-8 only.
- **A file is refused whole** (`reason`) when its first row is not the template's, when it is not CSV, when it is over 18 MB or
  200,000 rows, or when it holds an Aadhaar number. Keep nothing of it. Set `otherNumber` on a column of account numbers, one in
  ten of which looks like an Aadhaar number, and never on a column in which people type freely.
- **The report** has the wrong cells, the doubles and the links to nobody, by file, row number and column. It never holds a value, so you
  may show, store and log it. It lists 5,000 findings at most; the counts are complete. Run your own rules after it.
- **Your part:** scan the upload before you read it, and seal what you keep. The platform's sealed staging is in §7nk, off until
  the owner says yes for your product (#355).

## 7mi. The text in pictures and scans (`@infrabyx/connectors`, `@infrabyx/config` minors; PR-OH-39, PR-LD-09; R1-D-620)

`TesseractOcr` reads English and Hindi inside your own worker process. No vendor, no account, no server, and no file leaves the cluster. No migration. It is off until you set
`ai.ocr.tesseract.enabled`. Install its four optional packages at exactly these versions:

```bash
pnpm add -E tesseract.js-core@6.1.2 @tesseract.js-data/eng@1.0.0 @tesseract.js-data/hin@1.0.0 @hyzyla/pdfium@3.0.1
```

**You do not use it? Keep the packages out (PR-UDF-153).** GitHub Packages leaves `peerDependenciesMeta` out of its answers, so pnpm with `autoInstallPeers` takes them for required and installs them (61 MB). Say it again in your `pnpm-workspace.yaml`:

```yaml
packageExtensions:
  "@infrabyx/connectors":
    peerDependenciesMeta:
      "@hyzyla/pdfium": { optional: true }
      "@tesseract.js-data/eng": { optional: true }
      "@tesseract.js-data/hin": { optional: true }
      sharp: { optional: true }
      tesseract.js-core: { optional: true }
```

```ts
import { TesseractOcr } from "@infrabyx/connectors/ocr";

const ocr = new TesseractOcr({ storage, enabled });
const answer = await ocr.extractText({ file, scan, languages: ["en", "hi"], pages });
const forAPerson = ocrUnreadPages(answer); // from @infrabyx/contracts/ports
```

| `limits`   | Default | What it limits                                                               |
| ---------- | ------- | ---------------------------------------------------------------------------- |
| `atOnce`   | 2       | Files at once in one process, over all adapters                              |
| `waitMs`   | 60 s    | The wait for a turn; then the call throws (`busy`): try again                |
| `pageMs`   | 30 s    | One page                                                                     |
| `fileMs`   | 240 s   | One file                                                                     |
| `memoryMb` | 512     | Each of the two programs that open a file; a normal page needs less than 100 |
| `maxBytes` | 25 MiB  | One file                                                                     |
| `maxPages` | 50      | Pages in one call: send a longer file in parts                               |

- **Call it from a worker, never from a page.** A clear page takes about a second, one that is hard to read ten or more. Give the process `atOnce` × 2 × `memoryMb` of room for the worst file. When you
  bundle your code, leave `@infrabyx/connectors` and the four packages out of the bundle: the reader starts a file of its own.
- **Each page is `TEXT`, `BLANK` or `UNREADABLE`** with a reason (`no_words`, `damaged`, `timeout`, `memory`). `BLANK` says that the page holds nothing at all. A scan of an empty sheet is
  `UNREADABLE`.
- **When the reader itself fails, the call throws.** Never store "no text" for it.
- **Never say "not in the document".** Send the pages of `ocrUnreadPages` to a person. Also on a page that was read, handwriting, a stamp or a faint part can be missing: say "not found in what
  could be read". Show a line with a low `confidence` beside its place in the picture, and let a person confirm amounts and numbers.
- **Name only the languages you expect, the likeliest first.** An English page read as Hindi only is `UNREADABLE`.
- PDF, PNG and JPEG, turned any way. The file needs a CLEAN scan of exactly these bytes. Nothing is kept or logged.

## 7nl. Faults of 26 December, night (minor of `tenancy`, `connectors`, `cms`, `workflow`, `contracts`, `ai`, `consent`, `feedback`, `notify`, `trust`; patch of `registers`; PR-FBX-1015, PR-LD-52, PR-LDC-88, PR-LDC-89; R1-D-678 to R1-D-681)

No migration, no setting.

**A sealed approval request no longer gives its values away (PR-FBX-1015).** `payload_digest` was a plain hash of the payload, also in the ledger. For a `CONFIDENTIAL` or `REGULATED` payload it now has a random part that is sealed with it.

```ts
// Before: r.payloadDigest === canonicalDigest(mine). Never true again for a sealed request.
if (!(await approvals.covers(ctx, r.id, mine))) throw new ConflictError("another payload");
```

- **Take `tenancy`, `cms`, `registers`, `workflow` and `connectors` together.** An older `DocumentIssuer`, `TemplateLibrary` or `RegisterStore` refuses every approval that the new engine takes in.
- **In an executor** compare the `payload` that you are handed. The engine has checked that it is the approved one.
- **Refunds:** `engineRefundApprovals` does it for you. If you wrote your own `RefundApprovals`, pass `covers` on; without it a refund with a sealed approval is refused.
- **While you deploy,** an old replica cannot run a sealed request that a new one took in. Decide again after the deployment. If you set a delay for such an action: a run is given up after five tries, some eight minutes, so finish the deployment sooner, or start the approved request afterwards with `ApprovalsEngine.execute`. After a step back to the older version such a request must be made again.
- **A random part or `nonce` of your own** in sealed payloads can go. **Finbyx:** `sealed-digest.ts` still works with this version; remove it when nothing sealed with it is open.
- Requests and ledger entries from before keep their digest.

**An older session ends at once when its browser signs in again (PR-LD-52).** Nothing to do. If you call `PgCustomerAuthStore.activeDevice` yourself, pass `tokenIssuedAt` (milliseconds, from the token's `iat`), so that another replica sees the new sign-in too.

**`explain` is in every settings type (PR-LDC-89).** If you wrap the settings for `ai`, `cms`, `consent`, `feedback`, `notify`, `trust`, `vidhi` or `workflow`, hand it on:

```ts
const settings: NotifySettings = {
  get: (ctx, key, scope) => service.get(ctx, key, scope),
  explain: (ctx, key, scope) => service.explain(ctx, key, scope),
};
```

**`hidesFile(bytes)` (PR-LDC-88)** from `@infrabyx/connectors/upload`: true when a picture also reads as markup, a PDF or a ZIP. For pictures only: a ZIP or an Office file is one itself.

## 7nm. Duties of a record, QR codes and two smaller functions (minor of `workflow`, `export`, `audit`, `connectors`; PR-LD-53, PR-LD-54, PR-LDC-87, PR-UDF-162; R1-D-682 to R1-D-685)

One migration, `workflow/0014_record_duty.sql`, with two new tables. No setting.

**The duties of one record (PR-LD-54).** For what has to be done under one agreement or one matter. `ObligationLibrary` stays for a filed list with a role in each row.

```ts
const duties = new RecordDuties({
  kernel,
  audit,
  inbox,
  storage,
  // Your own rule. Asked on every read and before every change, with at most 200 references.
  records: { allowed: (ctx, what, type, refs, userId) => myRights(ctx, what, type, refs, userId) },
  deepLink: (d) => `/agreements/${d.record.ref}/duties/${d.dutyId}`,
  calendar: async (ctx, state) => {
    const list = await myHolidays(ctx, state); // the list that somebody typed in from the notification
    return list && holidayListCalendar(list);
  },
});
await duties.add(ctx, {
  record: { type: "agreement", ref: agreementId },
  title: "Send the insurance certificate",
  ownerId: userId,
  recurrence: { kind: "interval", every: { count: 1, unit: "years" }, anchor: "2027-04-01" },
  state: "MH",
  onHoliday: "next",
});
```

- **`allowed` decides everything.** Answer for the `userId` that you are handed, which can be the future owner and not the caller. Give back only references of this tenant. Whoever may `change` a record must also be one who may `read` it.
- **Run `duties.remind(ctx)` once a day for each workspace,** as a service. Without it no reminder comes for a later day. A duty that is added in the context of a legal entity belongs to it, so run it for each of them too.
- **Look at what `remind` gives back.** `unseen` names duties whose owner may no longer see the record: nobody was told, so assign them anew. `failed` names what went wrong, such as the list of one State; the rest was done.
- **On a screen, give `upcoming` an `until` or an `ownerId`.** It searches until the page is full, and asks your rule once for each 200 duties.
- **A person who leaves:** their duties stay with them. Find them with `upcoming({ ownerId })` and use `assign`.
- **Holidays:** you give the list, with the years it covers. For a year that is missing, the turn keeps the day of its rule and has `awaitsCalendar: true`; say so on the screen. `remind` moves it once the list is there.
- **`title` and `note` are confidential.** The inbox item says only that a duty is due; `inboxTitle` can change these words, but keep the agreement out of them.
- **LawDocs:** move `clm.duty` and `clm.duty_turn` over when it suits you; nothing forces you.

`nextDue` and `eventDue` take `calendar` and `onHoliday` as well. A year that is missing gives `RecurrenceError` with `calendar_year_missing`. Last year's list is needed only in the first days of January.

**`ObligationLibrary`: two changes without any work for you.** A daily, weekly or fortnightly rule with a long time to act, such as weekly with 45 days, left turns out. Now each one comes, so such a row gets more tasks than before. And with `holidayListCalendar`, a missing year does not stop anybody from completing a task; run `schedule` once the new list is there, and the next task comes.

**A QR code in a PDF (PR-UDF-162).** A new block for `toPdf`, `renderPdf` and `blocksToHtml`. There is no new dependency.

```ts
{ type: "qr", text: signedCodeOfThePortal, caption: "IRN 1234…", alt: "Signed QR code of the invoice" }
```

- Up to 2,331 characters of printable ASCII, and up to 100 codes in one document. `points` sets the width; leave it out, and the size fits the text. A code too small to scan is refused with `qr_invalid`.
- **Whoever scans the page can read the text.** Put no personal data in it that the page does not show anyway.
- The platform draws what you give it. Whether the code of the portal is real is for you to check before.
- `toDocx` and `toOdt` do not take this block. For a list of blocks that goes to the PDF, use the type `PdfQrDocument`.

**Open reset requests of several accounts (PR-LD-53).** `store.openResetsOf(tenantId, userIds, now)` takes up to 1,000 accounts and gives the open requests of all of them. It checks no right: pass only the people whom the caller may see.

**External reads by India's day (PR-LDC-87).** `audit.externalReadSummary(ctx, "2026-12-26", { timeZone: "Asia/Kolkata" })`. Without `timeZone` the day is UTC, as before. `+05:30` and `IST` are refused, because the database reads both as something else.

## 7nn. The account of an invited person, and a lost second factor (minor of `contracts`, `connectors`; PR-LDC-92; R1-D-687)

No migration, no setting. The adapter's service account needs no new right.

```ts
// The person opened the invitation's one-time link, so the address is proved.
const known = await identity.findUser?.({ email, tenantId }); // undefined: nobody has it
if (!known)
  await identity.provisionUser({
    ...person,
    password: { value, temporary: true },
    emailVerified: true,
  });
else if (known.passwordPending) await identity.setPassword(email, value, true); // opened, never used

// The last step of your own approval by two people, neither of them the person.
await identity.resetFactors?.({ sub, tid }, { roles }); // { removed, sessionsEnded }
```

- **`emailVerified: true`** only after your own proof: a one-time link was opened, or a code was typed. Never from a list, a form or a directory. `scimSync` ignores it.
- **`findUser`** refuses an address that belongs to another tenant with `IPB-IDN-001` and `meta.reason: "tenant_mismatch"`. Both answers tell who has an account. Ask only after the proof, or for an administrator of that tenant, and give a visitor the same answer in every case.
- **`passwordPending`** is also true after a temporary password for a forgotten one. It does not prove that an account was never used.
- **Both providers answer the state of now,** also just after a change. An invitation opened twice within a second still finds the account that the first one made.
- **`resetFactors`** asks for a new factor, removes every old one and the recovery codes, and ends the sessions. The password and its history stay. Pass the roles that only you know, so that the right kind of factor is asked for.
  - The port cannot see your approval. **Without two people it is a way around the second factor:** whoever has the password then sets up the new one. Write the reason in your ledger, and tell the person.
  - `last_factor`: nothing would be left to sign in with. Set a temporary password first.
  - After an error call it again. Factors that are gone already are no error.
- **Zitadel** has no `resetFactors`; the call is absent, so refuse with a message of your own.
- **LawDocsComply:** `sign-in-accounts.ts` can go. Your `holder(email)`, which asks for the tenant of an address, is `tenantOf` now (§7zz).

## 7oo. Two answers that are not 500, seven shapes, and the risk feed (minor of `contracts`, `connectors`, `fakes`, `testing`; PR-UDF-168, 164, 163, PR-OH-46; R1-D-688)

No migration, no setting.

**Answers.** `IPB-PORT-001` (a part is not set up in this environment) is now **503**, and `IPB-UX-007` (a setting that does not exist) is **404**. Change a test or a client that expects 500. The 503 has no `Retry-After`, because waiting does not help: a client that repeats every 503 should read the code first.

**Shapes** (`@infrabyx/contracts/events`), all strict:

| Event                      | Table                | Signed | Key                                                              |
| -------------------------- | -------------------- | ------ | ---------------------------------------------------------------- |
| `ExternalAccessGranted`    | `ACCESS_EVENTS`      | yes    | `grant_id`, `grant_version`                                      |
| `ExternalAccessUsed`       | `ACCESS_EVENTS`      | no     | `grant_id`, `date`, and `session_id` when given                  |
| `ExternalAccessRevoked`    | `ACCESS_EVENTS`      | yes    | `grant_id`                                                       |
| `ReleasePublished`         | `ENGINEERING_EVENTS` | no     | `product`, `version`                                             |
| `ChangeApproved`           | `ENGINEERING_EVENTS` | no     | `change_id`, `approval_version`                                  |
| `ControlEvidenceCollected` | `ENGINEERING_EVENTS` | no     | `control_id`, `period`, `artefact_hash`, `status`                |
| `ConnectorCertified`       | `ENGINEERING_EVENTS` | no     | `connector_id`, `version`, `suite_version`, `result`, `valid_to` |

- `accessIdempotencyKey` and `engineeringIdempotencyKey` make the key.
- **`ExternalAccessUsed`** without `session_id` is the total of the day; with it, one session's part. Never add the two together.
- **`product`** takes the codes of the Specification: `FX`, `UD`, `EQ`, `LDC`, `LD`, `OH`, `RS`. Map your own code (`FBX`, `UDF`).
- **`grant_version` is 1 in the first message of a grant, and one higher each time you extend it.** The key of `ConnectorCertified` holds the result and its last day, so a revocation and a renewal each arrive. Both keys go beyond the text of version 1.6 of the Specification by the owner's answer (#377); its next version says the same (PR-087).
- **Operations Hub:** `approvers` becomes `approver_ids`, `risk` becomes `risk_rating`, `review_by` becomes `retrospective_review_due`; leave it out where there is none. `ReleasePublished` has no `release_id` and needs `release_notes_ref`.

**The risk feed through the GRC port.** Three optional methods, each with a receipt:

```ts
const receipt = await grc.publishKriBreach?.(kri); // undefined: this adapter cannot
await grc.recordLossEvent?.(loss);
await grc.publishRiskSnapshot?.(snapshot);
```

- The key is the event's own; the same message again answers the same receipt, and another body under that key is `IPB-PORT-004`.
- Personal data in a text is refused before anything is sent. The figures are not read as text.
- The adapter stays off (`int.grc.generic.enabled`) until a counterparty has confirmed the paths.
- `contractCases` for GRC run the three where an adapter has them. An adapter has all three or none.

## 7pp. The words of a product on every notice, and the name of the reader (minor of `notify`, `contracts`; PR-LDC-91; R1-D-690)

No migration, no setting. Nothing changes until you give the two options.

```ts
const words = ["title", "detail", "page_url", "tenant_name"];

new NotifyService({
  ...options,
  notices: {
    variables: words,
    describe: async (tx, cls, vars, deepLink) => ({
      vars: { title, detail, page_url, tenant_name }, // INTERNAL only, at most 500 characters each
      deepLink: "/decisions/apr_…", // your page, in place of /approvals/…; optional
    }),
  },
  emailTemplates: {
    linkHosts,
    logo,
    recipientName: (locale) => (locale === "hi" ? "साथी" : "colleague"),
  },
  messages: { "ntf.approval.requested.title": { en: "{title}" } }, // the bell says the same
});
new TenantTemplateStore({
  ...options,
  lint: { linkHosts, noticeVariables: words, recipientName: true },
});
```

- **`describe`** is asked once for each new notice of any class, also those of the platform (`approval.*`, `security.*`, `settings.*`, `inbox.*`, `export.*`), inside its transaction and tenant. A value of the sender with the same name stands.
  - Answer every name for every class. A mail whose template uses a missing one is not sent, and the person who owns the template is told.
  - An error rolls the whole transaction back, so an approval would not be requested either. Answer `undefined` for what you do not know.
  - A name that is not in the list, or a link that is no path of yours, is an error.
- **`{{page_url}}`** as the address of a button needs `linkHosts`, as before.
- **`{{recipient_name}}`** is the `name` that your `contacts.resolve` answers, for each reader of the same notice. It is never stored. Without a name, or with one that holds an address, a link or markup, your own word is written.
- SMS and WhatsApp templates take the class's own values only. A staff class takes the names in its text, never in its subject. One-time codes and notices to an address are not described.
- **LawDocsComply:** your four names stay as they are (`title`, `detail`, `deep_link`, `tenant_name`); the part of `LdcNotifyService` that fills them can move into `describe`.

## 7qq. A cover page, statuses, wide tables and the logo on every page (minor of `export`; PR-LDC-90; R1-D-691)

The look of a paper (§7nc) goes on. The same words in `toPdf`, `toDocx`, `blocksToHtml` and `renderPdf`:

```ts
const doc = {
  title: "Compliance report",
  blocks: [
    {
      type: "cover",
      title: "Compliance report",
      subtitle: "Board of Directors",
      lines: [org, period],
    },
    { type: "heading", level: 1, text: "Summary" },
    { type: "status", tone: "problem", word: t("status.overdue"), note: "2 obligations" },
    { type: "pageBreak", orientation: "landscape" },
    { type: "table", header, rows }, // ten columns and more
    { type: "pageBreak", orientation: "portrait" },
  ],
};
const look = {
  colour: "#0F4C81",
  headerFill: "#DCE8F2",
  logo: { bytes: png, alt: org, on: "every" }, // in the head of each page
};
toPdf(doc, { look, header: { left: org }, footer: { right: "Page {page} of {pages}" } });
```

- **The word of a status is yours,** in the reader's language. `tone` is `good`, `attention`, `problem` or `open`, and gives the colour, the sign and the pattern of the bar. Nobody needs the colour to read it.
- **A cover page is the first block or none.** It has no running texts, and its title is no heading: start the text with a heading of its own.
- **`headerFill` must be light:** black text on it needs 7 to 1, otherwise `look_invalid`.
- **A logo in the head** is at most 30 points high (24 by default), and the text at the left of the header starts after it. A header that no longer fits is refused; shorten it.
- **`toDocx` now writes `header` and `footer`,** also from a `pageBreak`. If you passed them to it before, they were ignored; they now appear.
- **Still not in a DOCX:** the logo. **An ODT** shows the cover page and the statuses, and no look, running texts or pages that lie across.
- **`look: { face: "plex" }`** sets a PDF in the drawing of IBM Plex Sans, regular, bold and italic, with the rupee sign (#383). In the PDF the font is called "Infrabyx Paper Sans", because IBM's licence keeps the name "Plex" for the unchanged font. Hindi and Punjabi are set in Noto as before. A DOCX only names `IBM Plex Sans`; without that font on the reader's computer Word takes another one.

## 7rr. The folders, Excel files and cover page of an archive, and notes in a site's foot (minor of `export`, `ui`; PR-UDF-165, PR-UDF-167; R1-D-692)

```ts
export const COPY_PROFILE = defineFolderProfile({
  id: "udofin_re_v2", // a new id: the archive looks different, and its manifest names the profile
  folders,
  datasets,
  auditTrail: "17 Audit trail",
  excel: true,
  cover: true,
});
```

- **`auditTrail`** moves the log. The verifier inside the archive knows the folder, and checks a chain with older archives too. If your own code reads `02 Audit Trail/`, change it at the same time.
- **`excel`** adds `<table>.xlsx` beside each CSV and JSONL. The CSV stays the record: in Excel a text that starts with `=`, `+`, `-` or `@` has an apostrophe before it, and a number with more than 15 digits is text. A table that Excel cannot hold (a text of more than 32,767 characters, or too many rows) has no file, and the README says which.
- **`cover`** adds `00 Start Here/cover.pdf`. A name in Hindi is not on it yet; the page points to the README, which has it.
- An archive becomes larger with `excel`, about by the size of its zipped CSV files again.
- **Without these three nothing changes,** and your golden archive stays as it is.

**The foot of a website.**

```tsx
<SiteFooter
  notes={[
    {
      heading: "Who lends",
      text: ["Loans come from ", { label: lender.name, href: lender.page }, "."],
    },
    { text: ["Not satisfied? ", { label: "How to complain", href: "/complain" }] },
  ]}
  contact={{ registeredOffice, email }} // no telephone; or phone with phoneLink: false for plain text
  {...rest}
/>
```

`Footer` takes the same `contact`. Code that reads `contact.phone` as always given must now check it.

## 7ss. Reading back from a lender's storage, and files over 256 MB (minor of `contracts`, `connectors`, `crypto`, `fakes`, `testing`; PR-UDF-166; R1-D-693)

```ts
import { readStorageTarget } from "@infrabyx/contracts/ports";

// The restore test: the bytes, or null when there is no such file. Refused `hash_mismatch` when they changed.
const back = await readStorageTarget(target, "daily/exp_01….zip");

// A large file, without holding it in memory. Name its size and SHA-256 first (`Sha256Stream` of `crypto`).
const d = await target.describe();
if (d.maxPartsBytes && target.putParts)
  await target.putParts(
    path,
    createReadStream(file),
    { size, sha256 },
    { writeOnce: true, dataClass: "REGULATED" },
  );
```

- **`openRead`** gives a stream for a file that is too large for memory. **Trust the bytes only when the stream has ended without an error:** the check is its last step.
- **S3 takes parts up to 64 GiB; SFTP does not** (`maxPartsBytes` is absent), and reads and writes at most 256 MB. For SFTP split the archive, as today.
- **What fails leaves nothing behind.** The lender's policy must allow `s3:AbortMultipartUpload` beside `s3:PutObject` and `s3:GetObject`, and with a lock `s3:PutObjectRetention`. Ask the lender for a rule that removes unfinished uploads after a few days, for the case that our process stops in the middle.
- **To read back needs the right to read.** A lender that gives only the right to write sees the restore test refused as `auth_failed`.
- **Credentials that end:** `credentials` may be a function that answers `expiration` too. It is asked again before then.
- **A role of the lender in place of an access key (#385, R1-D-699).** Prefer it: nobody has to send, store or renew a key.

```ts
import { S3StorageTarget, newStorageTargetExternalId } from "@infrabyx/connectors/storage-target";

const externalId = newStorageTargetExternalId(); // once for each target; keep it with the target
new S3StorageTarget({
  enabled,
  bucket,
  region: "ap-south-1",
  role: { arn, externalId, sessionName: "udofin-target-01" }, // in place of `credentials`
});
```

1. Your product makes the external id and shows it to the lender's administrator with the ARN of the platform's own role. **The lender never chooses the external id**, and no two targets share one.
2. The lender makes a role that trusts only the platform's role, with the condition `sts:ExternalId` equal to that value, and with rights on that one bucket. It gives you the role's ARN.
3. Run `testWrite()` when the target is registered. It also asks for the role **without** the external id, and refuses the target (`adapter_unconfigured`) if AWS gives it: such a role is open to anybody who learns its ARN.
4. Operations allow the platform's role `sts:AssumeRole` on the lender's role, and the address `sts.ap-south-1.amazonaws.com` where outgoing calls are limited. A private address goes in `stsEndpoint`. STS is asked in India only.

The credentials last one hour and are renewed by themselves. Is the role taken back, the next call says `auth_failed`. `sessionName` stands in the lender's own log: name the product and the target, never a person.

- **Not there yet:** Azure and Google, which come when a lender names one. Encryption with the lender's own key is in §7vv.
- **An adapter of your own** needs no change: both methods are optional.

## 7tt. Which files are locked, and the answer to an invitation to conciliate (minor of `contracts`, `connectors`, `fakes`, `testing`; PR-085, PR-086; R1-D-694)

**`AUDIT` and `REGULATED` are always locked; `CONFIDENTIAL` is not any more** (IPB-01 §01.4.7, v1.1).

- **Write a file to `REGULATED` when a law or a regulator requires you to keep it,** whatever its data class, and name the duty and its period in your retention rule. Every other file of a customer goes to `CONFIDENTIAL`. There it can be deleted when its purpose ends.
- **Check every `putWithRetention`.** For a class without a lock it is refused with `IPB-STOR-004` and `reason: "retention_unsupported"`. Nothing is written. Use `REGULATED`.
- **`health()` asks for a lock on `AUDIT` and `REGULATED` only.** The others need versions, as before.
- **A web snapshot with `retainUntil`** goes to `REGULATED` when you name no class. Give your storage that bucket.
- **OpenTofu:** update the modules on your owner's word. `retention_years` has no `CONFIDENTIAL`; take it out. On AWS name the role that erases in `erasure_role_arns`; without it nobody can remove a version. Read "A `CONFIDENTIAL` bucket made before PR-085" in `infra/terraform/README.md` first.

**The borrower's answer to an invitation to conciliate** (Ecosystem Specification v1.6, §6.9).

```ts
import { ADR_ANSWER_EVENTS, adrInvitationAnswerAgain } from "@infrabyx/contracts/events";

const { type, schema } = ADR_ANSWER_EVENTS.ADRInvitationAnswered; // signed; one per referral and person
```

- **A lender may name the last day to answer:** `answer_by` in `ADRReferralCreated`, with the basis `CONCILIATION_INVITATION` only. Without it, show the period that the law gives.
- **Update the reader first.** The borrower's view is strict, so a product on an older `contracts` refuses a referral that carries `answer_by`. A lender fills it only after the borrower's product has this release.
- **The borrower's product sends the answer, signed.** Never send one for a person who gave none: silence is not a yes. Send an answer that comes after `answer_by` too, with its own time.
- **The lender takes it once.** `adrInvitationAnswerAgain(first, next)` says `same` for a repetition, which changes nothing, or `different`, which you refuse with `state-transition-invalid` (409).
- **A yes agrees to conciliation only.** It is no consent to arbitration, no admission and no settlement.
- **Tests:** `FakeLender.takeInvitationAnswer(event, jws)` and `lspDisputeEvent` of `testing`. The event is not in `ADR_EVENTS`, which lists what a borrower's product receives, so a `switch` over those seven stays complete.
- **For your lawyer:** whether a yes in the portal is an acceptance in writing, and whether the Mediation Act 2023 has replaced this part of the 1996 Act.

## 7oa. A notice to an account whose person is signed out (minor of `contracts`, `connectors`, `notify`; PR-LD-56; R1-D-708)

No migration, no setting. For a product with customer accounts that keeps no address.

```ts
const notify = new NotifyService({
  // …
  contacts: customerContacts({
    identity, // your customer adapter: Keycloak, Zitadel or the fake one
    accountOf: async ({ tenantId, ref }) => ({
      tenantId: ACCOUNTS_TENANT_ID,
      userId: subjectOf(ref),
    }),
  }),
});
```

- **You give ids, NOTIFY finds the address** at the moment of sending, also weeks later and from a worker. It is written to no table and no queue.
- **`accountOf`** is needed when `ref` is an id of your own, or when your accounts live in another tenant than the notification. Without it `ref` is the account's id (`sub`) in the tenant of the notification. Answer `undefined` for somebody who has left: check there that the person still belongs to that organisation.
- **Which address:** for an email the login, or the address that the person verified; for an SMS the login. A linked second login is kept as a hash only, so no notice can go there. WhatsApp gets none.
- **Nobody is written to** when the account is closed, switched off or being erased. The delivery then fails with `no_address`; show the notice in the app as well.
- **You see `SealedAddress` only.** It prints "[address]". Never call `open()` in your code; let your review look for it.
- **Your own email adapter gets the address,** as every channel does. If you wrote one, do not log its messages.
- **Staff and customers in one service:** write a resolver that asks this one or yours, by the form of `ref`; pass all three arguments on.
- **LawDocs:** `contactOf`, the kept address for people with a passkey and question 45 are no longer needed for notices.

## 7ob. The review of one row of a decision table (minor of `contracts`, `rules`; PR-LD-58; R1-D-710)

Migration `rules/0007`, two new tables. A decision table without `review` is as before.

Mark a row that needs the word of a person who read its law:

```ts
{ id: "deed", when: `kind == "deed"`, then: { effect: "ELECTRONIC" }, citation: "…", verify: false, review: true }
```

1. **Publish the table** as before. A row with `review: true` does not answer yet: the decision is `UNDETERMINED` with the reason `row_not_reviewed`, and `ruleIds` names the row. All other rows answer.
2. **One person enters what the reviewer said:** `enterRowReview(ctx, { ruleSetId, version, rowId, reviewer, qualification, enrolment, reviewedOn, goodUntil, keptAt })`. The version can be a draft, so the review can be ready on the day of the publication.
3. **Another person releases it** in the approval that you already have for `rules.ruleset.publish`, with the same delay. Show that person the review from `rowReviews`; the approval's own text names nobody.
4. **`rowReviews(ctx, ruleSetId, version?)`** lists the reviews and, in `missing`, the rows that have none today. Ask for a new review some weeks before `goodUntil`; the new one replaces the old.
5. **`endRowReview(ctx, id, reason)`** stops a row at once. One person is enough. An older review that still waits cannot bring the row back: its release is refused, and a new one is needed. When a release is refused by the checker or runs out, end that review too.

- **What makes a review fall:** any change of the row (its condition, answer or citation), or of the declaration of an input, parameter or output that it names. Also a change from `first` to `collect`. Its help key and the other rows do not matter.
- **In a `first` table a row answers what the rows before it leave over.** Its review stays when one of those goes, moves behind it or gets another condition, and then it may answer cases that nobody read for it. The approval of the new version says so and names the row ("may now answer cases that an earlier row took"). Write the whole condition into a reviewed row, and never `true`.
- **A parameter's value** is not part of what was read, only its declaration. Tell the reviewer the values of the day.
- **`goodUntil`** is the last day that counts, by the day in India, and at most 366 days after `reviewedOn`. A product can set a shorter time with `rowReviewMaxDays` of `RulesService`, for the reviews that are entered from then on. Today counts, also with `asOf`. `Decision.rowReviews` gives the last day of each review that an answer used.
- **`review` and `verify`** never stand on one row. Take `verify` away when you ask for the review.
- **`simulate` and `project`** hold a row back in the same way.
- **Deploy first, then publish:** an app of an older release does not know `review` and refuses the whole table, so every row of it is `UNDETERMINED` there and raises a task. Publish the first table with one when every instance has this release.
- The reviewer's name, qualification and enrolment number are `CONFIDENTIAL`. They are in no ledger entry, event or decision, and neither is the reason of an ending. A tenant cannot read who reviewed a row of the platform, in the database either.

## 7oc. Your own roles for the erasure of one account (minor of `tenancy`; PR-UDF-170; R1-D-711)

Migration `tenancy/0056`. **It turns no erasure on,** and without a line of yours nothing changes. Read §7nf first.

Name the role in a migration of your product. The app itself cannot:

```sql
-- role, may ask, may approve, why
select tenancy.erasure_names_role('UDF_DPO', true, true, 'the privacy office answers such requests');
```

- **Only the kind `account`.** A list of accounts, files and a workspace stay with the owner, the administrator and the checker.
- **The rules are the same:** two different people, each held the role before the request, each signs in again. One person of the privacy office can ask and another approve; an owner or a checker can take either part as before.
- **What such a person sees:** the erasures of one account, and no other.
- **Cancelling** stays with who asked, an owner and a security officer.
- **A person who has held the role for long** can also approve a request that was open before you named it.
- **To take the name away,** write a new migration with `false, false`. A name that is not there is an error. An open erasure in which such a person took part then stops with `people_changed`.
- A role of the platform (`ORG_…`, `PLT_…`, `OPS_…`, `AGT_…`, `SVC_…`) cannot be named. If you keep your people outside `tenancy.membership`, your option `people` has to answer with this role and `rolesSince` too.

## 7od. A service that writes letters starts without `lodash` (patch of `connectors`; PR-OH-47; R1-D-713)

No migration, no setting, no change in your code.

- **What was wrong:** `@infrabyx/connectors/docgen` loaded a part of `docxtemplater` that needs `lodash`, and nobody listed it. An image that holds only listed packages stopped at its start: "Cannot find module 'lodash'".
- **Now** the adapter reads the tags of a letter itself. If you added `lodash` for this, take it out.
- **Templates and letters are as before.**

## 7oe. On a phone, the open tab no longer covers the one beside it (patch of `ui`; PR-LDC-94; R1-D-715)

No migration, no setting, no change in your code.

- **What was wrong:** `<PageTabs shown={n}>` held the open tab at the edge of the line. On a phone it lay over the tab before it, and axe reported `target-size` for the covered link.
- **Now** the line opens at the open tab and nothing is held there. When the letters grow or the phone is turned, the tab comes into sight again. A reader who scrolls the line is not pulled back.
- **Without script** the line opens at the open tab in a browser that knows `scroll-initial-target`. In any other browser it opens at its first tab.
- **Take away** `--pagetabs-ground`, if you set it: nothing reads it any more.

## 7of. The signed file after each signature, and whose signature is which (minor of `contracts`, `crypto`, `connectors`, `fakes` and `testing`; PR-LD-59; R1-D-716)

No migration, no setting. Nothing changes for a caller that does not use it.

```ts
// On the ESIGN webhook, or a timer, when the status is `partially_signed`:
const now = await esign.downloadSignedSoFar!(envelopeId);
now.waitingFor; // the references of those who have not signed yet
for (const s of now.signatures) {
  s.signerRef; // the person
  s.inFile; // { number: 1, bytes, sha256 }: this person's signature in the file
}
```

- **Check the first signature before the second person signs:** read `now.storageKey` from STORAGE, and give the bytes to `verifyPadesSignatures`. Compare `signerCertificate.subjectCommonName` with the person's name yourself; the platform does not. Hold the second person's invitation until your check is done: ask for a `sequential` envelope, and open the next session (`aadhaarEsign`, `dscSign`) only then. The provider may send its own invitation as soon as the first person has signed; its account setting decides that.
- **Whose signature is it?** `inFile.number` is its place in the file, 1 for the first. `signerCertificate` is the certificate it was made with. Both are given only when every signature in the file can be tied to one person.
- **Any earlier state, from one file:** the first `inFile.bytes` bytes of the signed file are the file as it stood right after that signature, with `inFile.sha256`. `downloadSigned` gives `inFile` too, so the finished file is enough to show each step again.
- **It is not the signed document yet.** Until `state` is `completed`, somebody may still decline.
- **Each call writes a new file to `REGULATED`,** which nobody can delete before its time. Call it once after each signature, not on a timer that repeats.
- **It refuses, and writes nothing:** `not_signed`, `envelope_closed` (declined, expired or cancelled), `partial_file_unavailable` (the provider gives no file yet), `signatures_unmatched` (somebody signed at this moment: read the status and ask again) and `multi_document`.
- **Not proven with a provider yet.** Whether Leegality and Digio give a file before everybody has signed is a point for their test accounts. If they do not, you get `partial_file_unavailable`. `nsdl-esign` refuses `unsupported`. In your tests, `new FakeEsign({ storage })` does all of this with real signatures.

## 7og. Files that live for days (minor of `contracts`, `connectors`, `fakes` and `config`; PR-UDF-169; R1-D-717)

**Read this first.** From 13 May 2027 rule 8(3) of the DPDP Rules, 2025 asks you to keep personal data and its logs for at least one year from the processing. A file may lie here only when its content is also kept elsewhere for as long as the law asks, or when no law asks for it. Never the only copy of a signed agreement, a KYC record, a notice or evidence: after its last day a file cannot be brought back by anybody.

**It is off.** Turning it on for a product needs the owner's own yes. That yes also says for how many years the copy of a file under a legal hold is locked (`keepYears`), because nobody can shorten that later. Migration `connectors/0031`; setting `connectors.transient.decisions`.

```ts
import { TransientFiles, transientHeld } from "@infrabyx/connectors/transient";

const storage = new S3Storage({
  ...options, // with buckets.TRANSIENT, its KMS key, the named keys and `erasure`
  transient: { decision: "R1-D-…", held: transientHeld({ kernel, legalHolds }) },
});
const files = new TransientFiles({
  kernel,
  audit,
  settings,
  storage,
  legalHolds,
  product: "udofin",
  enabled: "R1-D-…",
  keepYears: 8,
  purposes: {
    to_sign: { basis: "kept_elsewhere", reason: "The signed file is kept in the vault" }, // 7 days
    to_scan: { days: 1, basis: "no_duty", reason: "A second copy, for the virus scan only" },
  },
});
const f = await files.put(ctx, { purpose: "to_sign", body, keyRef, subjectRefs: [customerId] });
await files.read(ctx, f.id); // until the end of f.lastDay, in UTC
await files.erase(ctx, f.id); // when its work is done
await files.tidy(ctx); // the job: for each tenant, every day or more often
```

- **The life** is set for each purpose: 1 to 30 days, 7 without a word. After the last day `read`, `storage.get` and a link are refused, also when the job has not run yet.
- **In a workspace that an erasure closed** `tidy` goes on, and the purge asks for holds as well.
- **`legalHolds` is needed,** as for every erasure (§7ni). Give `subjectRefs`, the ids of people or cases by which a hold can name the file. A product without holds answers with an empty list. When your check throws, nothing goes.
- **A held file is copied to `REGULATED` first,** under the same key, and the copy is proved; `f.keptKey` says where it lies. The job makes that copy as soon as it sees the hold, not on the last day. A file given up before it was written has nothing to copy.
- **Run `tidy` every day and watch it.** `failed` names the files that could not go or could not be copied. Tell somebody at once: 31 days after a file was written the bucket deletes it by itself, and the bucket does not ask for a hold. On Azure and Google Cloud that can be less than an hour after the last day of a file that lives for 30 days, so run the job more than once a day there.
- **Not inside a mutation of yours** (`kernel.ambient`), and never by an agent. When `put` fails, call it again; the job removes what the first try may have left after a day.
- **Upload through your server.** A link for an upload into this class is refused, because the last day has to be noted first. A link for reading works, for at most 300 seconds and never beyond the last day.
- **Each file is written once.** A second `storage.put` under the same key is refused. A file that could not be copied to `REGULATED` under its key is refused too: give the tenant's named key for both classes.
- **The ledger** has an entry for each step with the file's hash, its purpose and its dates, never its content. `audit.history(ctx, "sha256:…")` finds what happened to a file.
- **Switching it off later:** take `enabled` away and leave the adapter's option in place until the last file is gone. `tidy`, `erase` and `read` go on; only `put` stops. `TransientFiles` refuses to start on a store without the option, because it would not find the files. Take `transient_decision` away from the modules last, when the bucket is empty: Azure removes the account with its files.
- **The bucket:** `transient_decision = "R1-D-…"` of the `platform` module makes `<name>-transient` with its rule for day 31, without a lock and without a copy in the other region. `storage.transient` gives its name and key. Give the right to delete there to the erasure role, as for `CONFIDENTIAL` (§7nb). On AWS the plan stops without `erasure_role_arns`.
- **MinIO refuses this class:** it has no key for each tenant. In your tests, `new MemoryStorage(now, { erasure: true, keyRefs, transient })` does all of this.
- **Your own list of buckets:** `BUCKET_CLASSES` has one name more. A bucket that you name for it is left alone while the option is absent.

## 7oh. A professional in the group directory: two messages (minor of `contracts`; PR-OH-48; R1-D-719)

No migration, no setting. For Operations Hub, which sends them, and for a product that receives them. **They give no product a right in another;** how one product asks another waits for the owner (#391).

- **`ProfessionalEmpanelled`:** an advocate was verified, or the entry changed. Send the whole entry each time, with the next `version`. Every field must be there; a list may be empty and `email` may be null. A field that is not named is refused, and so is a link: an advocate may not advertise.
- **`ProfessionalSuspended`:** `reason_class` is `SUSPENSION`, `REMOVAL`, `DISCIPLINARY_ORDER` or `CERTIFICATE_LAPSED`. There is no place for words. Keep the reason in Operations Hub.
- **Who receives:** keep the highest `version` for each `professional_id` and leave an older message alone. After a suspension, give this person no new work from `effective_at` on. Only an entry with a higher `version` than yours opens it again, so Operations Hub sends the entry with the next number, also when nothing else changed.
- **It is a person's data:** class `CONFIDENTIAL`. Show it in a neutral order, without rating, fee or badge.
- **Not in it:** "place of practice" (question #392).

## 7oi. A job for the whole company sees the rows of every branch (minor of `export`, `tenancy`, `workflow`; PR-FBX-117; R1-D-721)

No migration, no setting. **For every product that scopes a table by branch** with `tenancy.branch_allowed`. For the others nothing changes.

- **What was wrong:** the platform's archive, a `TenantSweep` and the timers ran without a branch. The database then hides every row that belongs to one. The archive ended as completed without them, and a sweep or a timer found nothing to do.
- **Now** all three see every branch of their own tenant. If you worked around it, take that out.
- **Look at your sweeps first.** One that found nothing until now will find everything that waited: reminders, reports, retries. Decide what it may do with old rows before you install this.
- **Make the archives again** that you made before, and tell whoever has one.
- **An export fails** with `IPB-EXP-003`, reason `export_rows_hidden` and the names of the tables, when rows are hidden from it by branch.
- **Test your own rules:** a policy that hides rows by role, grant or legal entity is not recognised. Put one row of each kind into a test tenant, run `goldenArchive`, and count.

## 7ol. The group's consent key: one place, one loader, and how it is changed (minors of `crypto` and `notify`; PR-OH-49; R1-D-725)

No migration, no new setting. **Check today that you do not make this key at the start of the program.** With another key after each start, NOTIFY finds neither the blocked addresses nor the refusals from before, and writes to people who said no.

**The place** is `secrets/<env>/kms/blind-index/consent` (`consentKeySecretPath(appEnv)`), in the store of every product. The operator makes 32 random bytes once for each environment and puts the same ones into every store.

**The loader:**

```ts
const keys = isLocal ? localConsentKeys() : await loadConsentKeys(secrets, { appEnv });
new NotifyService({ ...options, ...keys });
```

`localConsentKeys()` is the same public key at every start; `loadConsentKeys` refuses it in a store.

**When a product tells you of a refusal,** compare its `principal_hash` with `consentHashes(keys, "email", address)`, which gives the hash of every key in use.

**To change the key,** every product goes one step together, and nobody goes on before all have finished. The versions are those of each product's own store and may differ.

1. Name the old version: `loadConsentKeys(secrets, { appEnv, write: "1" })`. Otherwise the new version starts to write in the product that is started first.
2. The operator puts the new key into every store.
3. Read both: `{ appEnv, write: "1", read: ["2"] }`.
4. Write the new one: `{ appEnv, write: "2", read: ["1"] }`. What the others still write in the old way is found.
5. Move what was kept: `notify.moveToConsentKey(ctx, addresses)` with the addresses that you hold, at most 1,000 in one call. Run it for each tenant, and once in a platform context, by a person with a platform role, for the hard bounces and complaints that count for everybody. It may run again.
6. **Keep the old version in `read`** for as long as a refusal must count whose address you no longer hold: a hash cannot be turned back into its address, so nothing else can move it. AWS keeps only the current version and the one before; do not change the key twice before the old one may go.

If the key has become known, do the same without waiting. The old hashes stay readable to whoever has the old key until they are moved; tell the security officer.

## 7or. Temporal 1.28.0 (patch of `connectors`; PR-LD-64; R1-D-731)

A security update. No migration, no setting, no change in your code. Take it soon if you use the Temporal adapter of WORKFLOW.

- `@temporalio/*` goes from 1.25.0 to 1.28.0. Its native part now holds rustls 0.23.48 in place of 0.23.36, which had two medium and two low findings: GHSA-2mjx-qc3c-rqvc, GHSA-c8m5-c952-6cm4, GHSA-h2v8-394m-p7vv and GHSA-w44r-93j7-qv28.
- **If you list a `@temporalio/*` package yourself,** raise it to 1.28.0 at the same time. Two versions in one process do not work together.
- **Your image scan will stop on `aws-smithy-json` (CVE-2026-18140, HIGH) unless you change the image.** It stands in the lock file of Rust sources that come with the package, `core-bridge/sdk-core`, and is not in the program that runs. Copy `infra/docker/temporal-lean.sh` and call it after `pnpm deploy`, as the three Dockerfiles of the platform do. It takes the sources and the builds for other systems out (about 100 MB) and keeps the lock file of the program for the scanner. No waiver is needed.

## 7os. Seven days, 36 hours, 3 hours and 2 hours for complaints about content (minor of `config`; PR-LD-60; R1-D-732, R1-D-737)

For every product in which people publish something that others see. No migration.

- `pol.grievance.intermediary_resolve_days` is 7, no longer 15. It is locked, so no tenant can change it.
- New: `pol.grievance.intermediary_removal_hours`, 36, locked. It is for a complaint that asks to remove something, except on the grounds that the rule leaves out.
- `pol.grievance.intermediary_ack_hours` stays at 24.
- **Read both keys and write no number of your own.** Then change what you tell people: your grievance policy and your terms still say 15 days and 72 hours if you took the wording of the Standard (PR-091).
- **Complaints that are open now:** work out their last day again when you take this release.
- The source is rule 3(2)(a)(i) of the IT (Intermediary Guidelines and Digital Media Ethics Code) Rules, 2021, as amended from 20 February 2026 by G.S.R. 120(E) of 10 February 2026.
- **The same notification shortens two more periods** (question #395), each with a key:

  | Key                                               | Hours | For                                                                     |
  | ------------------------------------------------- | ----- | ----------------------------------------------------------------------- |
  | `pol.grievance.intermediary_order_hours`          | 3     | An order of a court or a notice of the government, rule 3(1)(d); was 36 |
  | `pol.grievance.intermediary_urgent_removal_hours` | 2     | A complaint about private pictures, rule 3(2)(b); was 24                |

  You may set a shorter time in your platform console, with a second person. A longer one is refused (`IPB-UX-015`), and no tenant sees these keys. Look at your own process for both `[VERIFY: counsel]`.

- **When a law changes, the key gets one more line** with its first day, and you take a release. The registry answers with the line in force on that day in India, so you change no code. For a key of your own use `lawLines` in place of `default`, `citation` and `floor`.

## 7ot. A PDF whose own number read as an Aadhaar number (patch of `export`; PR-LD-62; R1-D-733)

Nothing to change in your code, no migration.

- The number of a PDF comes from its content. In about 1 of 200 files a part of it read as an Aadhaar number or a Virtual ID, and `findAadhaarLike` refused the file. Such a number is now passed over for the next one. The same content still gives the same file.
- The title had the same fault: a title such as `File 17` stands in the file as a code of digits. Where that code reads as a number of a person, it is now written in short pieces. Every reader shows the same title.
- **A file that was refused before can now be made.** Files that were not refused keep their bytes. The bytes of the others change, so a checksum that you stored for one of them no longer fits a file that you make again.
- A real number in the text of a title is found as before.

## 7ou. Images without a shell, with the tested versions (`infra/docker`; PR-LD-63; R1-D-734)

No package, no migration, no setting. Copy these files again: `infra/docker/{node,next}/Dockerfile`, `lean-root.sh`, `temporal-lean.sh`, `trivyignore.yaml` and `image.e2e.test.mjs`, and `scripts/dockerfile-pins.mjs` if you use it. Then build and test every image. A product that already goes live soon may do this after its go-live.

- **What an image holds now:** Node.js, your app and six Debian packages (`base-files`, `gcc-12-base`, `libc6`, `libgcc-s1`, `libstdc++6`, `tzdata`) in place of 88. The last stage starts `FROM scratch`, so what was left out is not in a lower layer either.
- **Seven waivers go:** the ones for gzip, libacl1, systemd, ncurses, Perl, zlib and dpkg. Delete them from your own list too. The one for glibc (CVE-2026-146838) stays, with its own end. The part of glibc that it is about, `CP1255.so`, is no longer in the image.
- **The versions are the ones you tested.** `pnpm deploy --legacy` did not read the lock file and looked the versions up anew. `--config.inject-workspace-packages=true` takes them from `pnpm-lock.yaml`. You need to change nothing in `pnpm-workspace.yaml`.
- **Your app needs a library of the system?** The build stops and names it. Add its Debian package to `KEEP` in `lean-root.sh`, and pin it in `debian-fixes.sh` when it has a fix.
- **Your app starts a program (`child_process`)?** It is not there. Look for this before you change over: `grep -rn child_process apps packages`.

**Nobody can open a shell in such an image**, not you and not an intruder. `docker exec … sh`, `kubectl exec … -- sh`, a `CMD-SHELL` health check, and a `preStop` with `sleep` no longer work. Use instead:

- One line of Node.js: `kubectl exec <pod> -- node -e "console.log(process.getuid(), process.version)"`. A health check is `["CMD", "node", "/app/healthcheck.mjs"]`.
- A second container beside the running one, with the tools in it: `kubectl debug -it <pod> --image=<an image with tools, by digest> --target=<container> --profile=restricted`. The files of the app are under `/proc/1/root/app`. The second container has to run as user 10001 too. Locally: `docker run --rm -it --pid=container:<id> --network=container:<id> --user 10001 <image> bash`.
- A wait before the end: `lifecycle.preStop.sleep.seconds` of Kubernetes (from 1.30), which needs no program.
- Who may do this in production is an access right of its own. Give `pods/exec` and `pods/ephemeralcontainers` to nobody by default.

## 7oj. Security headers: one function for a page, one for an API, and a test (minor of `config`; C1; R1-D-723)

No migration, no setting. Off until you call it. **Nobody has to swap working code before its first go-live.** A product that sets no such headers may take this at once; the others swap in a pull request of their own after their go-live, and delete their copies then.

**In the proxy of a Next.js app:**

```ts
import { pageSecurity } from "@infrabyx/config/security-headers";

export function proxy(request: NextRequest) {
  const page = pageSecurity({ kind: "app", hsts: "host" });
  return page.apply(
    NextResponse.next({ request: { headers: page.requestHeaders(request.headers) } }),
  );
}
```

**In the API**, as the first `app.use`: `app.use(apiSecurityHeaders({ hsts: "host" }))`. A refusal before the routes then carries the headers too.

- **`kind`:** `app` for signed-in pages, which are never indexed and never kept; `public` for a site. Before production give a site `index: false`.
- **`hsts` must be chosen.** `preload` covers every name below the domain and is slow to undo: only for a domain that is yours as a whole. On a lender's or a client's domain always `host`.
- **Open only what a page uses,** by full origin: `allow: { frames, connections, images, forms, styles, fonts, media }`, `frameAncestors`, `devices: ["camera"]`, `worker: true`. Do it for the one page that needs it, for example the payment page, and not for all. `*`, `http:` and `'unsafe-inline'` are refused.
- **A script of somebody else** needs the page's nonce; there is no list for scripts. Render it with `nonce={(await headers()).get("x-nonce")}`.
- **`popups: true`** where the page opens a window to pay or to sign in and waits for its answer. **`shared: true`** for a picture that letters or other sites show. Without them the browser now cuts that link, because `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy` are new here.
- **A page of a file for the eye** (a PDF in the browser) sets its own policy after the API's.
- **Run the test** against your started app, with a redirect and a missing page among the paths:

```ts
expect(
  await checkSecurityHeaders({
    get: (path) => fetch(`${BASE}${path}`, { redirect: "manual" }),
    pages: ["/sign-in", "/", "/no-such-page"],
    api: ["/v1/health"],
    hsts: "host",
  }),
).toEqual([]);
```

It also finds a script without the nonce, a nonce that is used twice, and HSTS that reaches beyond a customer's host.

## 7ok. Working days: lists of holidays, "n working days" and the last day (minors of `contracts`, `config`, `workflow`; C5; R1-D-724)

No migration. Two new settings, both empty. **Nobody has to swap working code before its first go-live.** A product that counts no working days yet may take this at once; the others swap in a pull request of their own after their go-live, and delete their own list, their "add n working days" and their day counts then.

**The lists are yours.** The platform ships none and reads no gazette. One person enters a list, another releases it:

```ts
await settings.set(
  ctx,
  "org.calendar.days.mh",
  { tier: "TENANT", scopeId: tenantId },
  {
    name: "Maharashtra, public holidays",
    weeklyOff: "SUN_AND_2ND_4TH_SAT",
    years: [2027],
    holidays: [{ date: "2027-01-26", name: "Republic Day" }],
    source: "the notification, with its number",
    sourceDate: "2026-12-10",
    confirmed: false,
  },
);
// Which lists count for this company, for each use:
await settings.set(
  ctx,
  "org.calendar.entity",
  { tier: "ENTITY", scopeId: entityId },
  {
    office: ["mh"],
    bank: ["mh", "bank-mh"],
  },
);
```

**Then ask:**

```ts
const days = await calendarFor(settings, ctx, { entityId, use: "office" });
addWorkingDays("2027-01-22", 2, days); // 27 Jan: the 26th is a holiday
lastDay(
  "2027-01-15",
  { count: 1, unit: "months" },
  { firstDay: "excluded", ifClosed: "next", calendar: days },
);
countDays("2027-01-30", "2027-03-02", { ends: "last" }); // 31
daysByMonth("2027-01-30", "2027-03-02", { ends: "last" }); // 1 in January, 28 in February, 2 in March
```

- **`firstDay` and `ends` have no default,** because laws and contracts differ. Whether the first day counts, and whether a closed last day moves, is a question for counsel for each period: `[VERIFY: counsel]`. Keep the rule with its source as data.
- **A year that is missing is refused** (`calendar_year_missing`, 422) and never read as a year without holidays. Enter the next year's list before its first period ends in it. A list says in `years` which years it is complete for.
- **`unconfirmed`** names the lists that nobody has confirmed. Say so beside the day.
- **Store the day you worked out.** A list that changes later changes no day that you have stored; with `asOf` you can work it out again as it stood.
- **`monthDates`** keeps the day of the month: 31 Jan, 28 Feb, 31 Mar.
- **`localDay(new Date())`** is the day in India.
- **Duties and obligations** (`workflow`) take this calendar as they take `holidayListCalendar`; both stay.
- **`holidayCalendar` of `regcalc`** stays where it is, with its import. It knows no missing year, so use it for calculations and not for a period of law.

## 7om. How long records are kept, legal holds, and the lock of files (minor of `contracts` and `tenancy`; common part C3; R1-D-726)

Migration `tenancy/0057`, which only adds. No setting. **Everything is empty or off until you use it, and nothing here deletes.** A product that has none of this may take it at once. If you have your own, keep it until after your first go-live, and change over in a pull request of its own.

**1. Your classes of records.** `recordClasses([...])` from `@infrabyx/contracts/keeping`. Each class has its periods; each period has:

- its source and the day somebody read it there, and `confirmed: null` until counsel has confirmed it;
- the event it counts from (`filing`, `last_entry`, `completion`, `redemption`), on that day or from the end of its financial year;
- if needed, the day from which the rule applies.

`keepingOf(class, facts, today)` says until when a record is kept, and why. The longest period counts. **While an event is missing, or a period is not confirmed, the answer is never `ended`.** Add `PROCESSING_YEAR` to every class with personal data: at least one year from the last processing, from 13 May 2027 [VERIFY: counsel]. Give `last_processing` as a fact.

What stands under `atEnd` is a word for a screen. A person decides, and the erasures of §7nf to §7nj are the only way to delete.

**2. Legal holds.** `new LegalHolds({ kernel, audit })`. `place` needs one person: an owner, an administrator or a checker of the workspace. `askLift` and `lift` need two others, and never the one who placed it. In a workspace with fewer people the refusal says so (`too_few_people`), and the hold stays until somebody more has a role. With `roles` you can name fewer of the three, never others; the same goes for `FileLocks`. A hold is on everything, a class, a record or a person, by id. Connect it, or it stops nothing:

| Where                                                         | What                                                            |
| ------------------------------------------------------------- | --------------------------------------------------------------- |
| The clean-ups of the platform (their option `legalHoldCheck`) | `holds.cleanUpCheck()`                                          |
| The erasures, `checks.hold`                                   | `holds.erasureCheck()`                                          |
| Your own deletions                                            | `holds.heldAmong(tx, records)`, in the transaction that deletes |

An erasure stops at any open hold of the tenant. If your product can tell that a hold is about something else, give `erasureCheck` a function that says so.

**3. The fixed lock of files** is a choice for one class in one tenant, and off. `FileLocks`: `askStart` and `approveStart`, two people, each with a sign-in of the last five minutes. **Tell them before they agree: nobody can take a lock back before its day, not even we.** A class with a period that counsel has not confirmed is refused.

- Then write the files with `put` into `REGULATED` or `AUDIT`, and take in older ones with `take`. Ask `isOn` first.
- **Run `extendDue` every day for each tenant** (`TenantSweep`). A lock lasts 366 days at most, and is lengthened 60 days before it ends. Look at `failed` and `notLocked`: a file named there may lose its lock.
- When an event happened, call `setFacts`. A lock never becomes shorter.
- `askEnd` and `approveEnd` end the choice. Nothing is lengthened any more, and each lock runs to its day.
- The lock that the buckets `AUDIT` and `REGULATED` give every file stays as it is, whatever you choose here.

**4. For the erasures, `checks.retention`:** `keepingCheck(classes, records)`. You name the records that an erasure touches; it is clear only when the time of each is over.

## 7ov. Rows that an archive must not hold (minor of `contracts` and `export`; PR-LD-61; R1-D-735)

Nothing changes until your map has a rule. No migration, no setting.

A law can ask you to keep a record for a year after its last use, while the workspace may no longer show it (§7om). Such a record must not stand in the archive that the workspace takes with it. Name the rows in the map, with the reason:

```jsonc
"documents": {
  "source": "docs.document",
  // …
  "leaveOut": [
    { "column": "store", "values": ["LOCKED"], "reason": "Kept for one more year in a separate store, because a law asks for it." },
    { "column": "locked_at", "set": true, "reason": "Kept for one more year in a separate store, because a law asks for it." }
  ]
}
```

- `values` leaves out a row whose column holds one of them. `set` leaves out a row that has any value there. A row whose column is empty always stays.
- **The archive says so.** `00 Start Here/rows-left-out.csv` names the dataset, the number of rows and the reason, and the README points to it. A rule that met no row stands there with 0. The rows themselves are never named.
- **The reason is read by your customer.** Write it in plain words, and name nobody in it. One line, 10 to 300 characters.
- The file that such a row points to (`attach`) stays out with it.
- Another table may still point to a row that is not there. Give that table a rule too, or say it in the reason.
- The audit trail always goes whole, because it is a chain. A rule over it is refused.
- Adding, changing or removing a rule is a minor change of the map.
- A view works as before: a map may read one in place of a table. It leaves rows out without a word, so take a rule where the customer should know.

## 7on. A value for one client (minor of `config` and `contracts`; common part C6; R1-D-727)

Migration `config/0017`, which only adds. **No setting uses it until you say so.** If you have none of this, you may take it at once. If you have your own, keep it until after your first go-live, and change over in a pull request of its own.

**1. Allow it for a setting.** Put `client_override: true` (`clientOverride` in a definition) on a key of yours. The registry refuses it unless the key has:

- a range that nobody can pass: a number with `min` and `max`, an enum or a bool;
- maker-checker (`mc`), so that two people agree to each value.

"Client" is your word: a client, a customer, a lender. Give its id, never a name or an address. For a value of one of your own companies, use the tier `ENTITY`, which you have already.

**2. Set it, from a day on.**

```ts
const draft = await settings.propose(ctx, key, { tier: "CLIENT", scopeId: clientId }, 20, {
  effectiveFrom: startOfDay("2027-04-01"), // midnight in India; from `@infrabyx/config/settings`
  reason: "Agreed with the client",
});
await settings.submit(ctx, draft.id); // a second person approves it
```

Without a day it holds from the approval. A day in the past is refused, and so is an approval after the day. A day is at most 366 days ahead. Run `activateDue`, as for every setting with a first day.

**3. Read it.** `settings.get(ctx, key, { clientId })`. The client's value comes first, then the company's, the tenant's and the default. **A read that names no client never gives a client's value**, so look at each place that reads the key.

**4. A case keeps the value it began with.** Keep the value on the case's row when the case begins. To prove it later, `settings.valueAt(ctx, key, { clientId }, beganAt)` gives the value of that moment with its version and its approval. Do not use it instead of the row: a default that changes with a release of yours is not in the history.

## 7oq. A restore drill, and a crowd test (minor of `testing`; common part C2; R1-D-728)

Two programs in `@infrabyx/testing`. No setting, no migration. If you have none of this, you may take it at once. If you have your own, keep it until after your first go-live, and change over in a pull request of its own.

Both read one file of yours, whose default export is the plan, so that addresses come from your own code and never stand on a command line. Exit status: 0 in order, 1 not, 2 nothing proven. `--out report.json` writes the report.

**1. The restore drill,** `infrabyx-restore-drill ./drill.mjs`. It compares every table (rows and content), the sequences, the schema with its rights and row-level security, the chains of the audit ledger, and the files by their bytes. It writes how long each part took. The report holds names of tables, ids, counts and times, and no value of a row.

There are two ways. **Only the second one tests your backup.**

```js
// (a) Copy a running database into an empty one, and compare. The source is only read.
export default () => ({
  copy: {
    sourceUrl, // a user who sees every row (BYPASSRLS), or you get an error
    targetUrl, // an EMPTY database elsewhere; one that holds anything is refused
    files: { source, target, prefixes: ["tenant/"], copy: true }, // two STORAGE adapters
    smoke: async ({ targetUrl }) => {}, // your own test: a sign-in, one page
    allowedSeconds: 4 * 3600, // IPB-02 §02.4.9
  },
});
```

(b) Restore your provider's backup into a network of its own, and look at it with `{ check: { targetUrl, begunAt, failedAt, files, smoke, allowedSeconds } }`. `begunAt` is when you began to restore, and `failedAt` the moment of the failure you play: the report then says how much work would be lost. To compare the tables too, write `{ fingerprint: { url, file } }` when the backup is made, and give the content of that file as `expected`.

- `pg_dump` and `pg_restore` must be installed, in the version of the source server or newer. Their output goes from one into the other; nothing stays on the disk.
- The target server needs the same roles. The drill names those that are missing and creates none.
- **The copy holds everything that the source holds, so treat it so:** in India, with the same access, and removed by a person when the drill is over. The program removes nothing.
- Settings that hang on the database itself (`alter database … set`) are not in a dump. The report names them.
- This is a drill. **After a real restore the erasures must be repeated first** (§7nf).

**2. The crowd test,** `infrabyx-crowd ./crowd.mjs`. Visitors go through your pages at the same time, each with cookies of their own and with pauses.

```js
export default {
  baseUrl: "http://localhost:3000",
  visitors: 200, // up to 2000
  seconds: 120,
  journeys: [
    {
      name: "reader",
      share: 9,
      visit: async (v) => {
        await v.get("/");
        await v.think();
        await v.get("/pricing");
        await v.think();
      },
    },
    {
      name: "account",
      share: 1,
      visit: async (v) => {
        await signIn(v);
        await v.get("/home");
        await v.think();
      },
    },
  ],
  limits: { p95Ms: 500, failedShare: 0.01 },
};
```

- Only for a system that is yours, at a quiet time, and never the one that customers use. For another machine, name its host once more in `iMayTest`.
- Give `as` to a step whose path holds an id, or each id becomes a line of its own.
- Your own limits on requests count these visitors as one address. Raise them on the test system, or you measure the limit.
- It stops when more than half of the answers are wrong. No pages are drawn, so the time in a browser is longer.

## 7yy. A database address names one server (minor of `config`; PR-LD-55, security; R1-D-706)

**Every product with a database:** what stands behind the "?" of `DB_URL` can no longer choose the server. `pg` obeyed `?host=other.example.org`, while a reader of the setting saw the first server.

- **Refused with `IPB-ENV-007`:** `host`, `hostaddr`, `port`, `user`, `db`, `dbname`, `database`, `options`, `service`, `servicefile`, `passfile`, `target_session_attrs` and `load_balance_hosts`, in any case of letters. `databaseConnection(env)` refuses them everywhere. From staging up the app does not start, for `DB_URL` and for any other variable that holds a PostgreSQL address.
- **An address without a server is refused too:** `postgres:///ld`, `postgres://app@/ld`. On your own computer write `localhost`.
- **Before you take the release,** look at the address of each environment. Put server, port, user and database before the "?". `application_name` and `statement_timeout` stay where they are.
- **If your host chooses the database by `options`,** tell us its name; we then add a setting for it.
- **If you built a refusal of your own,** you can take it out.
- **`infrabyx-migrate`** takes the address you give it, as before. Read it before you run it.

## 7zz. The address of an account, and the checksum of an archive (minor of `contracts`, `connectors`, `export`; PR-LDC-93, PR-LD-57; R1-D-707)

No migration, no setting. One choice in your staff realm, if you want `changeEmail`.

**Another address for an account: `identity.changeEmail({ sub, tid }, email)`**

- **First, in your realm:** `emailAsUsername: true` in the spec for `applyRealm`, and apply the realm again. The user name then is the address. An account that somebody made by hand under another name signs in with its address only from then on. Accounts made by `createUser` have the address as their name already.
- **Prove the new address before you call it,** with a code or a one-time link. The call stores it as verified.
- **Afterwards** the person signs in with the new address and not with the old one. Password, factors and sessions stay. **Tell the old address,** and write the change in your ledger.
- **Refused with `IPB-IDN-001` and `meta.reason`:** `tenant_mismatch`, `address_in_use` (in any tenant), `linked_provider` (a linked provider, a directory or SCIM keeps the address; it is changed there) and `address_invalid`. Do not tell the person that somebody else has the address: say that it cannot be used.
- `IPB-PORT-001` means that the realm was not applied with the choice above. Nothing was changed.

**Whose organisation is an address: `identity.tenantOf(email)`**

- For a forgotten password, where nobody has named an organisation. It gives `{ tenantId, id }`, or nothing when nobody has the address, the account is switched off or it has no tenant.
- **The answer is for your server alone.** Whoever asks reads the same sentence, after the same time, in every case: do the work after you have answered. Keep your limit of tries.

**Zitadel** has `tenantOf` and no `changeEmail`; the call is absent.

**The checksum of a person's archives:** `listOwn()` gives `archive.sha256`, the checksum of the file as it is downloaded, in lower-case hex. It stays after the archive is deleted, so an old file can still be compared.

## 7uu. What a borrower asks of the lender, and the answers (minor of `contracts`, `fakes`, `testing`; PR-068, 069, 070, 072, 075; R1-D-697)

By version 1.6 of the Ecosystem Specification. There is no migration, and nothing is sent until your product sends it.

```ts
import { REQUEST_EVENTS, requestIdempotencyKey, requestSubject } from "@infrabyx/contracts/events";
```

| Event                           | From → to       | Signed | What it says                                                                             |
| ------------------------------- | --------------- | ------ | ---------------------------------------------------------------------------------------- |
| `ServiceRequestRaised`          | LSP → lender    | no     | A statement, a quote, an NOC, a refund, help with repaying                               |
| `ServiceRequestAnswered`        | lender → LSP    | yes    | The answer in the lender's words, with the ids of its documents                          |
| `MandateRevocationRequested`    | LSP → lender    | no     | The borrower wants a mandate cancelled                                                   |
| `MandateRevocationAnswered`     | lender → LSP    | yes    | `CANCEL`, `KEEP` with a reason, or `REPLACE_FIRST`                                       |
| `CustomerDueDiligenceCompleted` | lender → LSP    | yes    | The check that an OTP e-KYC left open is done                                            |
| `DataPrincipalRequest`          | any two parties | yes    | A request for a copy, a correction or an erasure; with a `status` it is the answer to it |
| `GrievanceBorrowerResponded`    | LSP → host      | no     | The borrower writes again, accepts or refuses the answer, or withdraws                   |

- **Refuse an unsigned or wrongly signed message of the four** with `signature-invalid`, and do nothing on it.
- **Cancel a mandate at the bank only when `mandateRevocationAllows(request, answer)` says yes,** after you have checked the signature. It asks for `CANCEL`, the same mandate and the same moment.
- **Lift the limits of an OTP e-KYC** (no drawdown, no higher limit after a year) only on a signed `CustomerDueDiligenceCompleted`. It names the customer or the application, never both, and holds no KYC data.
- **Personal data is refused** in all of them but the complaint. For a change of contact say only which contact; the lender takes the new one by its own way. A service request's `input` has names in snake case and money in paise.
- **Show the lender's words as the lender's.** They are refused with a link in them.
- **Send a data request within one working day.** `due` is the last day for the answer, a date in India.
- **These events are not in `LOAN_EVENTS` or `GRIEVANCE_EVENTS`,** so a `switch` over those stays complete.
- **Tests:** `lspRequestEvent` of `testing`, and `takeRequest`, `answerRequest` and `requestOutbox` of `FakeLender`.

## 7vv. Archives that only the lender can open (#384; R1-D-700)

Minor of `crypto` and `export`; migration `export/0009`. Nothing changes for a target without a certificate.

> **A lost key makes the delivered archives unreadable for everybody.** Only the lender's private key opens them. If the lender loses that key, the lender cannot open them, we cannot open them, and nobody can repair it. Say this to the lender before it gives you a certificate, in these words, and show it on the page where the certificate is entered. The lender must keep the key, and a copy of it in another safe place, for as long as it keeps the archives.

The way of a certificate:

1. **The lender makes a key and a certificate** (RSA, 3072 bits or more) and sends you only the certificate:

   ```bash
   openssl req -x509 -newkey rsa:4096 -keyout lender.key -out lender.pem -days 1095 -subj "/CN=Archive key"
   ```

2. **An ORG_OWNER registers the target** with `registerTarget({ …, sealCertificate: pem })`.
3. **A second ORG_OWNER approves** with `decideTarget`. The request begins with `SEALED for the certificate with SHA-256 …`, or with `NOT SEALED` when the certificate was forgotten: then reject it. Never trust the target's name, which is free text. **Compare it with the one that the lender reads out by telephone or in person**, not with one from the same mail. The lender sees it with `openssl x509 -in lender.pem -noout -fingerprint -sha256`.
4. **`activateTarget`** writes a sealed test file into the lender's storage (`seal.testPath`). The target stays `PENDING`.
5. **The lender opens the test file** and gives you the code in it. `confirmSealedTarget(ctx, targetId, code)` makes the target `ACTIVE`. Without the right code no archive goes there. Is the file lost, call `activateTarget` again: only the newest code counts.

From then on each archive arrives as one file, `<archive>.<first 16 digits of the fingerprint>.zip.cms`. The lender opens it with OpenSSL 3 and needs no program of ours:

```bash
openssl cms -decrypt -binary -inform DER -in archive.zip.cms -inkey lender.key -out archive.zip
```

**If this command says "Error decrypting", delete the file that it wrote.** OpenSSL writes the file first and checks it last, so a file that somebody changed leaves a complete but false one behind. Tell the lender this.

- **A new certificate is a new target,** with its own two people and its own test file. Nobody can change the certificate of a target; the database refuses it. Disable the old target afterwards. The old archives still need the old key. While we still hold our own copy of an archive, `deliverArchive` sends it again to the new target, also in the same storage.
- **Watch `seal.notAfter`** and ask for a new certificate some weeks before. After that day nothing is delivered (`seal_not_valid_now`).
- **A restore test** can only compare the SHA-256 (`sealedSha256` of the delivery) with the file at the target. We cannot open it. Ask the lender to open one archive a year.
- **Your own copy** in the platform's storage stays as before and ends after its days. Do not promise the lender that it replaces a lost key.
- **At most 256 MB** for one archive, as before.
- **The reasons of a refusal** (`IPB-EXP-013`, `meta.reason`): `seal_not_a_certificate`, `seal_not_valid_now`, `seal_key_unsuitable`, `seal_usage_forbids`, `seal_code_wrong`, `target_not_approved`.
- `StorageTargetConnected` says `key_mode: "CLIENT_SIDE"` for such a target.

## 7ww. Signed transfer messages, and a charge that the lender posts later (PR-073, #379; R1-D-701)

Minor of `contracts` and `fakes`; `testing` has the contract case. No migration, no setting. Finbyx sends these messages, Udofin receives them.

**Change on the same day in Finbyx and Udofin:** `LoanTransferred` and `ServicerChanged` are now in `REGULATED_MESSAGE_EVENTS`.

1. **Finbyx signs them** with `signRegulatedMessage`, as it does `LoanDisbursed`, and sends the signature in `X-Infrabyx-JWS`.
2. **Udofin refuses one without a signature that verifies** (`isRegulatedMessage(type)` now answers true). They tell a borrower whom to pay from now on, and a false one would send the money elsewhere. If Udofin keeps an own list of signed messages, add the three names there.

**New: `ChargePosted`,** for a charge outside a returned payment, such as the fee for a legal notice. It is signed too.

3. **It tells of a charge and does nothing more.** It moves no money and is no permission to collect. Udofin starts no payment, mandate or reminder from it. What is payable comes from the schedule and from `position`.
4. **It is off until a lender uses it:** nothing in the platform sends it. Finbyx builds its sending behind a switch for each lender, with the default "off".
5. **The fields:** `charge_id`, `version`, `status`, `code`, `amount_paise` (without tax), `tax_paise`, `charged_on`, `clause_ref` (the clause that allows it), `notice_ref` (how the lender told the borrower) and `posted_at` are required. Optional: `text` for the borrower, `in_kfs`, `kfs_charge_ref`, `reason_code`, `position`.
6. **A change or a reversal is a higher `version`** of the same `charge_id`; the key is both together. A reversal has `status: "REVERSED"` and repeats the amounts that it takes back. Keep every version, show the highest one, and do not depend on the order in which they arrive.
7. **Show it with its reason** before the borrower is asked for the money: the text, the clause, the date and the notice. If `in_kfs` is not `true`, say that the Key Facts Statement did not name it.
8. **The charge of a returned payment** stays in `PaymentBounced.charges`. A lender that sends both puts the same `charge_id` there, and Udofin shows the charge once.
9. **Test** with `FakeLender.loanEvent("ChargePosted", loanId)`, and with `{ charge_id, version: 2, status: "REVERSED" }` to take it back.

## 7pw. The consent hash with the group key, and `dunning_stage` (PR-018, PR-078, #381, #393; R1-D-702, R1-D-720)

Minor of `contracts` and `notify`. No migration, no new setting.

**`MarketingConsentUpdated` and `LeadCaptured` name a person by a hash with a key. Every product changes on the same day.** Until now this was a plain SHA-256, and anybody could find a telephone number from it by trying all numbers.

1. **The key.** All products use the same group consent key in one environment, the one that you already give to NOTIFY as `consentKey`. Its place, its loader and how it is changed are in §7ol. It never goes into an environment variable, a ticket or a mail.
2. **Never make this key at the start of the program.** With a random key after each start, NOTIFY finds neither the opt-outs nor the blocked addresses from before, and writes to people who said no. Check this in your code now.
3. **Who sends** the message takes the `principal_hash` that NOTIFY gives to `onConsentChanged`, or makes it with `addressHash(consentKey, "email" | "phone", address)` from `@infrabyx/crypto`.
4. **Who receives** it compares the hash with `consentHashes(keys, "email" | "phone", address)` of the addresses it holds (§7ol), so that a message is understood while the key is being changed too. Delete the old comparison with a plain SHA-256; do not keep both. A receiver with the old way does not fail. It finds nobody, and the withdrawal is lost without a message.
5. **Compare the keys before you change.** In each product, print the first 8 characters of `addressHash(consentKey, "email", "key-check@example.test")`. They must be the same everywhere in one environment. To check your own code, the key of 32 bytes `0x01` gives:
   - e-mail `key-check@example.test`: `ffdc5455552098fdc7e8f3fa1082748178bda059ffb8b735495589ef78109e70`
   - telephone `+919812345678`: `1d871c9b267147dff606c902fafab01d9fa73d85d1bc3cf7fd883d69e480da1a`
6. **A hash that you stored in the old form** cannot be changed into the new one. Make it again from the address. No product has real data yet, so empty test tables instead.
7. **A lead has the same hash.** `contact_hash` of `LeadCaptured` is `addressHash(consentKey, "email" | "phone", address)` of the address that the person gave: 64 lower-case hex characters, without `sha256:` before them. The receiver fetches the fields and compares the hash with `consentHashes` of the e-mail address and of the telephone number. Whoever still compares with a plain SHA-256 refuses every new lead. **A job application has it too:** `candidate_hash` of `CareerApplicationReceived` is made and compared in the same way. The platform has no schema for that message yet.
8. **Two corrections** in what NOTIFY gives to `onConsentChanged`: `consent_id` is a `cns_` id, and `brand_pack_id` is null where there is no brand. Before, the message did not pass its own schema `EcoMarketingConsentUpdated`, which now also asks for 64 lower-case hex characters in `principal_hash`.

**`SubscriptionPaymentFailed` may carry `dunning_stage`,** an open code. Show a stage that you do not know as "open". `NONE` (`DUNNING_OVER`) says that no reminder is open any more: end your notice on it. The stage is part of the message's key where it is given, so such a message is no repeat of the one before it. The same holds for `status` in the key of `ControlEvidenceCollected`: `ACCEPTED` after `COLLECTED` counts. The Operations Hub sends it, and each product may be stricter only after all have this release, because an older `contracts` refuses the field.

## 7nf. What every erasure shares (R1-D-667). Off: nothing can be erased with it yet

Minor of `contracts`, `config` and `tenancy`; migration `tenancy/0052`; run `infrabyx-migrate --settings` for the new setting. **There is nothing to do now.** The parts that erase an account, files or a workspace follow, each in its own release, and stay off too. **Do not turn an erasure on before the owner's yes for your product and that kind.**

- **The way of an erasure:** one person asks, others approve, and after the wait one of them closes the data. 30 days later one of them starts the purge, and a job carries it on. For an account, a list of accounts or files: one who approves, and 72 hours. For a workspace: two, and seven days. Nobody can make these smaller.
- **Two switches:** the platform setting `trust.erasure.decisions` (`product:kind:decision`) and `enabled` in your code name the same decision of the owner. Who changed the setting takes no part.
- **`Erasures`** has `request`, `approve`, `close`, `start` and `cancel` for people, each with a fresh proof, and `run` for your daily job. `cancel` needs the proof only once the data is closed. What is refused is in the ledger too. Call each of them outside of any mutation of your own. An agent, a service, support access and break glass can do none of the steps of people.
- **You give three checks:** `hold`, `openRequest` and `retention`. Anything but `clear` stops everything. **Where you place a legal hold, take `lockErasures(tx)` first in the same transaction,** or a batch can pass it.
- **An account that must stay closed for a year or longer:** §7qa.
- **You give `notify`:** it tells the owners and the people concerned at the request, two days before the closing and two days before the purge. Without the message nothing goes on.
- **Keep the mark of a closing by the id of the erasure.** Two erasures can close the same data, and the end of one must not open the other's.
- **When a workspace is closed, its owners, the one who asked and the checkers still need a way in,** to cancel or to start. Your `close` must leave them that one page.
- **A register outside the database.** A restored database forgets what was erased, so each purge that a person started is written to a write-once file before the first deletion. While that fails, nothing is erased and the job tries again. Its bucket needs a compliance lock, at least 90 days longer than any backup is kept, and no rule that removes its files later: a file that is gone makes the register unknown. When you change the signing key, name the old one in `earlierKeyIds`. The role needs `s3:ListBucket` on it: without that right S3 answers "forbidden" for a file that does not exist, and the register counts as not known.
- **After a restore** your restore step calls `ErasureRestore.mark()` last. From then on `signInAllowed` answers no for everybody but the two named security officers, until they have called `repeat` and the job has settled it. `repeat` names in `failed` what it could not close again; nobody else comes in until its cause is mended. A purge that fails is held, so the others can sign in. Ask it at each sign-in and each renewal of a session, but only once your product erases something.

## 7nh. Erasing a customer's account (PR-LD-17; R1-D-672). Off: do not turn it on before the owner's yes

Minor of `connectors`, `contracts` and `tenancy`; migrations `tenancy/0053` and `connectors/0027`. Read §7nf first: the steps, the people and the two switches are there. **There is nothing to do now but run the migrations.**

- **One account:** `account: identity.accountErasure({ audit, own })` in the `handlers` of `Erasures`. `targets` holds one user id, the `sub` of the session.
- **`own` is a handler for everything that your product keeps about the person,** or the word `"nothing"`. It names each place, erases it in batches and says what stays and why. Your places come after the ones of the platform.
- **What other packages keep under the person's id is yours to name too:** `notify` (messages, deliveries, device tokens, replies), `consent` (records, requests, acceptances), `config` (preferences, table layouts, saved views), `feedback`, `trust` (acknowledgements, subscriptions), `cms` (submissions, tenant content), `export` (jobs and archives), `workflow` (inbox), `vidhi`, `ai` (`ai.run.principal_id`) and `connectors.web_snapshot` (`requested_by`). Consent records and requests are evidence with a period of their own: name them as `stay`, with the reason.
- **From the closing on** every session ends and nobody signs in: `customerRefused("account_closed")`, only for who entered the right code. Show how to cancel. 30 days later a person starts the purge.
- **Afterwards the address is free.** A later sign-up is a new account with a new id. A hash of the old id stays, so nobody gets it again.
- **Accounts nobody ever signed in to:** `account_list: identity.unusedAccountErasure()`, at most 500 in one list. `identity.unusedAccounts(kernel, ctx, { limit, after })` gives the ones to choose from: 30 days old, the code never confirmed. Both need `holdsNoRecord` in the options of the adapter. Accounts opened before `connectors/0020` count as used.
- **An account of the list that is used in the meantime stays,** also when a code was only asked for. The report counts these under `identity:account.used_since`. There is no list on ZITADEL: `unusedAccountErasure()` throws there.
- **On ZITADEL an erasure ends as `incomplete`.** ZITADEL's event store keeps the phone number or address of a deleted account. Whoever runs its database has to remove it; the report says so under `identity:account.history`. Keycloak deletes its record of the account; if you turned on its event log in the customer realm, name that as a place of yours.
- **When the identity provider's own database is restored** from a backup, an erased account comes back there. Nobody can sign in to it, because the platform keeps the mark: the login answers `account_closed`. Erase the account again; put this step in your restore plan.
- **No new rights at the identity provider.** Keycloak's admin client (`manage-users`) and ZITADEL's login client with `ORG_USER_MANAGER` can delete an account already.

## 7ni. Erasing stored files (PR-LD-24; R1-D-673). Off: do not turn it on before the owner's yes

Minor of `connectors`, `contracts` and `fakes`; migration `connectors/0028`. Read §7nf first. **There is nothing to do now but run the migration.**

- **`objects: objectErasure(storage, { own })`** in the `handlers` of `Erasures`, from `@infrabyx/connectors/storage`. `targets` are up to 500 storage keys of one tenant. The storage needs its option `erasure` (guide §7nb).
- **`own` is a handler for what your product keeps about the files:** rows, texts taken from them, search entries, previews. Its `close` stops every way to show, send or download them. The files go first and your rows last.
- **The request is refused** when a file is missing, locked, on hold, in the audit bucket or of another tenant. It says how many and why.
- **A compliance lock is for REGULATED and audit data only.** Do NOT put ordinary customer files in such a bucket: they can never be erased before the lock's date. Our CONFIDENTIAL buckets have no lock since R1-D-694 (guide §7tt).
- **The closing notes which versions the store holds,** and no other version is ever removed. An upload in parts that is still open always goes. The start is refused while a file is locked, on hold, or has newer content. Try the role that erases once on a test file: a missing right to remove a version is found only when the first file goes.
- **A file that is locked after the start** stays, the others go, and the erasure is held until it can go too. The error says how many files wait and why (`legal_hold`, `retention`, `newer`, `refused_by_store`, `copy_pending`). `newer` does not end by itself: a person looks at the new content, keeps it under another key if it is needed, and removes it with the store's own tools.
- **Do not take a bucket out of the storage's settings while an erasure is open.** It stops, because the file could still be there.
- **`previewErasure(key)`** answers what `eraseObject` would remove, and removes nothing. `eraseObject(key, { only })` removes only the versions of an earlier `found`; `{ notAfter }` refuses a file with content that is not surely older (S3 knows whole seconds only).
- **Two more rights in S3 for the role that erases:** `s3:ListBucketMultipartUploads` and `s3:AbortMultipartUpload`, in both regions. An upload in parts that nobody ended is erased too. "MFA delete" on a bucket makes erasing impossible, and the request says so.
- **Not covered:** a copy in a bucket that an earlier replication rule pointed to, a copy in a CDN, and a file that a storage restore brought back under a new version. Look at those by hand.

## 7nj. Erasing a whole workspace (PR-LD-20; R1-D-674). Off: do not turn it on before the owner's yes

Minor of `tenancy`, `connectors`, `contracts`, `fakes` and `audit`; patch of `consent`, `trust` and `ai`. **One migration in every package with tables. Run `infrabyx-migrate` before the new version of your app starts:** the kernel now asks the database whether a workspace is closed, and refuses everything while it cannot ask. Read §7nf, §7nh and §7ni first.

**When you turn it on**

- **Name your own tables.** Write it in a migration of yours. A table that nobody names stops the request, and the error names it:

```sql
select tenancy.erasure_covers('erase', array['docs.file', 'docs.folder']);
-- Rows that must be kept until a date, and why.
select tenancy.erasure_covers('erase', array['docs.contract'], 'a contract is kept until its date',
  p_keep_if => 'retain_until > now()'); -- without a date in the row, it stays for ever: add coalesce(…, false)
-- What a kept row points to stays with it: the request stops when this rule is missing.
select tenancy.erasure_covers('erase', array['docs.deal'], 'the deal of a contract that is kept',
  p_keep_if => 'exists (select 1 from docs.contract c where c.deal_id = deal.id and c.retain_until > now())');
-- No row belongs to a workspace.
select tenancy.erasure_covers('shared', array['docs.country'], 'a list of countries for all');
```

- **The words:** `erase`; `strip` (the row stays as evidence, `p_sets` empties its content); `stay` (kept, and why); `shared` (not a workspace's). `p_tenant_column` is for a table whose column is not `tenant_id`. A trigger that forbids a deletion lets the erasure by from then on, and is as it was for everybody else. One with a condition of its own is refused: the error says what to write.
- **If you put a trigger on a table of the platform** that forbids a deletion and has a condition, `infrabyx-migrate` stops at this upgrade with the same error. Change the trigger first.
- **A reference with `on delete set null`** is emptied in a kept row when its parent goes. If the kept row needs it, give the parent a rule too.
- **After a new foreign key** with `on delete cascade` or `set null`, name the table again, also when only one partition has the key. The request stops otherwise. If a row of another workspace points to one that goes, the erasure is held as `unknown`, and the error of the job names the table.
- **Names with upper-case letters cannot be named.** Rename such a table before you turn it on.
- **A table under the edit log** (`audit.register_capture`): the log keeps the old values of every row, also of those that go. So its content is not gone, and the report says so.
- **Add the handler,** from `@infrabyx/connectors/storage`. Each part is needed. Where there is nothing, say `{ none: "why" }`:

```ts
workspace: workspaceErasure({
  storage: { port: storage, keeps: (tx, keys) => files.neededByKeptRows(tx, keys) },
  search: { none: "the entries are rows of connectors.search_document" },
  accounts: customerIdentity.workspaceAccounts((tx, after, limit) => people.ids(tx, after, limit)),
  own, // a handler for caches, providers and copies outside the database
});
```

- **`keeps`** answers which of these files must stay because a kept row points to them, such as a document that somebody accepted in the Trust Centre. A file under a lock with a date stays by itself, and so does a saved web page that has a date.
- **A file whose key was not made by `storageKey`** holds the erasure up as `not_a_storage_key`. Somebody else put it there: look at it and remove it by hand.
- **`workspaceAccounts`** takes a function that gives the ids of the workspace's customers in ascending order, from your own table. Accounts that nobody ever signed in to are added by themselves. Staff accounts are not removed: look at them by hand.
- **Give the job more batches:** `erasures.run(ctx, { batches: 1000 })`, or several rounds. Every table needs at least one batch, and the default of 100 does not reach the end of a workspace in one round.
- **`TenantSweep` with `includeClosed: true`** for the job of the erasures. Every other job leaves a closed workspace out, but `AuditSweep`: the ledger stays, so it is still checked and anchored.
- **The log of what a model was asked** stays for `ai.obs.run_retention_days`. The daily clean-up (`RunRetention.sweep`) removes it: run it.
- **Nobody of a closed workspace can sign in.** So the pages to cancel, to open again and to start the purge run for people of the platform, or for the customer with a kernel of `inClosedWorkspaces` and a fresh proof. Never give that kernel to anything else.
- **Send the messages after the closing from the platform's own workspace.** The workspace's own notices are no longer sent.
- **An answer to show:** `IPB-SEC-005` with `meta.reason` `workspace_closed` means "this workspace is closed".
- **Your own service roles** (`svc_…`) that read rows of all workspaces stop seeing those of a closed one, once the table is named. Create the role before that migration.
- **Registers, signed documents and saved web pages stay until their date,** and the report counts them. No clean-up removes them afterwards: put a date in your calendar for whoever runs the database.
- **Not covered:** copies in backups until their day (the report names it), files that the product keeps outside `tenant/<id>/`, and what other companies hold. Name the last two in `own` as `elsewhere`, with who must do it.

## 7nk. Taking in a tenant's own files (`connectors`, `contracts`, `config` minors; PR-FBX-104; R1-D-675). Off: do not turn it on before the owner's yes

`IntakeStore` checks, scans and seals a tenant's CSV files, tries them out, and deletes them again with two people. It replaces a staging of your own. Migration `connectors/0030`. The templates and the checks are those of §7mh.

```ts
import { IntakeStore } from "@infrabyx/connectors/intake";

const intake = new IntakeStore({
  kernel,
  audit,
  product: "finbyx",
  enabled: undefined, // the owner's decision for your product, such as "R1-D-700"
  settings,
  appEnv: env.APP_ENV,
  templates: [customer, loan],
  storage, // with its option `erasure`
  scan,
  fieldCrypto,
  index: { current: blindIndexRoot },
  approvals,
  legalHolds: (q, tx) => holds.of(q, tx), // the ids that are held
  retainDays: 180,
  rules: (ctx, { template, rows }) => myRules(ctx, template, rows),
});

const { id } = await intake.open(ctx, { rehearsal: false });
await intake.add(ctx, { batchId: id, template: "customer", bytes });
const batch = await intake.check(ctx, id); // the dry run; `counts` is empty when nothing was found
const findings = await intake.findings(ctx, id);
const rows = await intake.read(ctx, {
  batchId: id,
  template: "customer",
  purpose,
  from: 1,
  count: 1000,
});
await intake.close(ctx, id);
```

**Before you turn it on**

- **Both switches** name the same decision: `enabled`, and the platform's setting `connectors.intake.decisions` with `finbyx:R1-D-700`.
- **The job.** Run `intake.tidy(ctx)` every few minutes for each tenant, and raise an alarm when it throws: something could not be removed. `held` names batches whose deletion a legal hold has stopped; a run looks at ten deletions. It removes the clear copy of a file that was never finished, and goes on with a deletion that stopped. **Without it a clear copy can stay behind.**
- **The rights of the store.** Its role needs those of `eraseObject` (§7nb), above all `s3:DeleteObjectVersion`, in both regions. Without them a clear copy stays in quarantine, and `tidy` throws at each run until you give them. Try one invented file first.
- **Checkers.** Register who may approve `connectors.intake.delete` (`INTAKE_DELETE_ACTION`) in your approvals. Without that the tenant's own checker roles decide.
- **Rights.** The store does not ask who may open a row, only that it is no agent. A service of yours can, for the loading. Check the rest in your app before each call.
- **Not inside `kernel.ambient`** (§7g): `add`, `check`, `read`, `find`, `runDeletion` and `tidy` refuse there. Do your own idempotency around them without it.
- **Keep the name in `product`.** The keys are made with it, so a batch opens under that name only.

**What it does**

- **Outside production** a batch must be a rehearsal (`rehearsal: true`), with invented data.
- **`add`** throws `IntakeFileError` when the file does not fit its template, and `IntakeRefusedError` when the scan does not release it (`infected`, `not_scanned`) or the sealed form is not whole (`not_verified`). Nothing of the file is kept. After any other error the file is not finished: the batch says so, and `tidy` settles it after an hour. The switches are asked when a file begins. One file for each template in a batch. When a template gets a new version, begin a new batch: the dry run refuses the old file.
- **`read` and `find`** need a purpose of 10 to 500 characters. The log has the person, the rows and the time before a row is opened. `find` takes the record's own id in the old system.
- **Your own `rules`** get the rows in parts of up to 1,000 and answer with a row number, a column and a code of yours (small letters, digits and `_`). Never put a value into a code.
- **Loading** the rows is yours: read them in parts and write them into your tables under your own approval.
- **`isFile`** says whether a file is the very one that came in, also after the rows are gone.
- **Deletion:** `close`, then after the days `askDeletion`. A second person approves; after an hour `runDeletion`. Your `legalHolds` is asked about the resource `connectors.intake_batch`; answer with an empty list when you have none. A hold on a person is not known here: answer it with the batches that hold them.
- **Close every batch,** also one that was given up. The days begin with the closing, so an open batch keeps its rows without an end. Show your people the open ones.
- **Space and time:** the sealed rows and the sealed file are in your database until the deletion. The largest files (200,000 rows, about 15 MB) took 15 to 20 times their size, 15 seconds, and up to 0.8 GB of memory in a test. Take large files one at a time, in a worker.

## 7nd. The look of 26 December (R1-D-666)

Minor of `ui`, `cms` and `config`. No migration. Run `infrabyx-migrate --settings` for the owner role (§7nc). What several products asked for is built once.

**For everybody**

- **Open panels close on Esc and on a press outside (PR-EQ-058, PR-UDF-150):** `TopBarPanel` and `NotificationCentre` do it without a change on your side. After Esc the focus is back on the button. Remove your own keys for it. For a `<details>` of your own, render `<DisclosureKeys within="its-id" />` beside it.
- **"Sign out" in the account menu (PR-LD-35):** an entry can post a form. It works in `AccountMenu`, `ModuleSwitcher` and `LinkMenu`:

```tsx
{ id: "out", label: "Sign out", form: { action: "/sign-out", fields: { csrf } } }
```

- **Phone bar (PR-EQ-058, PR-LD-36):** `TabBar` takes a `count` on an entry. `more: { current: true }` marks "More" when the open page is behind it. While the sheet is open, the mark stands on "More". The sheet now ends above the bar, so the bar stays in reach.
- **The second line of an entry (PR-LD-37):** in `SidebarNav`, `ModuleSwitcher` and the menus the press area and the mark now cover both lines. Remove your own style for it.
- **Required file (PR-LD-41):** `FileDrop` writes "(required)" in words. Take it out of your label.
- **A look whose side panel stays (PR-LD-46):** put `keeps: ["panel"]` in your `ProductLook` when your pages show the panel in your colour for every customer. A customer's own primary then leaves the panel, its texts, its current row and its lines alone, and the guard measures your colours on that panel.
- **Texts that changed:** a link that opens a new tab now reads "(opens in a new tab)". A test that looks for "(opens in new tab)" needs the new words.

**`TopBarPanel` (PR-EQ-058):** `sections` for more than one list, each with a heading; `aside` for one button beside the title. `rows` is optional then.

**`EmptyState` (PR-EQ-058):** `headingLevel={1}` for a page that has nothing else, and `purpose` as a list of sentences, each a paragraph.

**Settings (PR-EQ-058)**

- `SettingsHome`: `title`, `subtitle`, `breadcrumb` and `actions` draw the page's head. `okChip={false}` leaves out "Up to date" where nothing waits. A matter in `attention.items` takes an `icon`.
- `SettingsCustomisePage`: the three groups have headings. `trail` gives the way back, `saved` and `error` say on the page what happened, and `head={false}` leaves the head to you. "Up" and "down" move a card within its group.

**A website's head and foot (PR-LD-38, PR-UDF-157)**

- **A row of links that folds on a phone:** `<Header menu … />`. Without `menu` nothing changes.
- **Entries with pages under them:** `SiteHeader`. Each entry opens a panel with links, a line of text for each, a second level and a note at the side. Below 64rem the whole menu is a full page:

```tsx
<SiteHeader
  brand={brand}
  menu={[
    {
      label: "Services",
      href: "/services",
      lead: "What we do.",
      links: [
        {
          label: "Registration",
          href: "/registration",
          text: "From start to licence.",
          links: [{ label: "NBFC", href: "/registration/nbfc" }],
        },
      ],
      note: (
        <p>
          Not sure? <a href="/contact">Ask us</a>
        </p>
      ),
    },
    { label: "About", href: "/about" },
  ]}
  actions={<ButtonLink href="/sign-in">Sign in</ButtonLink>}
/>
```

- **`SiteFooter`** has more than one row of columns, and the same legal part as `Footer`.
- **The words of `Footer`** ("Contact", "Registered office") come from the message set: give it `t` for Hindi.

**Studio (PR-UDF-155):** below 64rem the list of sections folds under the name of the open one. Below 48rem the lists show their rows as cards. Nothing to do.

**`cms` (PR-UDF-158)**

- **A drawing by its name:** the block type `drawing` (`drawing`, `caption`), and `drawing` in a `hero` (in place of `media_id`) and in the items of a `feature_grid`. Your renderer gets the name and draws it. Show nothing for a name that you do not know.
- **A form's button:** `button_label`, up to 40 characters. Without it, keep your own word.
- **`Item.parentId`:** `createItem` and the reads give back the parent of a page.

## 7nc. Functions of 26 December (R1-D-662 onwards)

**Small ones (R1-D-662).** One migration: `cms/0008`. Run `infrabyx-migrate --settings` for the text size.

- **Open inbox items follow the case (PR-EQ-061; minor of `workflow`):** `inbox.reassignFor(tx, module, recordRef, from, to)` in your own transaction. It gives the number moved; `ConflictError` means that an item must not be shown to the new person. It sends no notice.
- **A later start from your check (PR-EQ-059; minor of `rules`):** `publishCheck` may return `{ effectiveFrom }`. An earlier day than the approved one is refused with `IPB-RULE-003`.
- **`staff.key_added` has `removed_at` (PR-EQ-057; minor of `notify`):** use it in your text for a key that is gone again. It is empty for a key that is still there.
- **Theme, density and text size for the organisation (PR-LD-40; minor of `config`):** set `a11y.display.theme`, `ux.density` or `a11y.text.scale` at `TENANT`, as `ORG_ADMIN` or `ORG_OWNER` (PR-LD-47). A person's own choice wins.
- **Your own roles for the look (PR-UDF-154; minor of `brand`):** `new TenantBrandLayers({ ..., makerRoles: ["UDF_RE_ADMIN"] })`. `layers.makers` lists who may propose; another person approves, as before.
- **The same last part under two parent pages (PR-LD-39; minor of `cms`):** `/compliance/rbi` and `/registration/rbi`.
- **The contact form's text (PR-LD-42; minor of `consent`):** the default is now "{{product_name}} may use these details to reply to me, as the Privacy Notice explains." A text that you have stored stays. Show it so, and give the whole text as the label of the box:

```ts
const parts = consentTextParts(text.body, { product_name }, { "Privacy Notice": "/legal/privacy" });
// [{ text: "… as the " }, { text: "Privacy Notice", href: "/legal/privacy" }, { text: " explains." }]
```

**A person's own login, and their own exports (R1-D-669).**

- **After a sign-in by passkey (PR-LD-48; minor of `contracts`, `connectors`):** `identity.accountLogin(claims)` gives `{ channel, login }`, which `startStepUp` and `startLoginChange` ask for. Take the claims of a request verified with `fresh: true`. You need not keep the address any more. `undefined`: the provider does not say; ask the person. Never log it.
- **A page "My exports" (PR-LD-49; minor of `export`):** `exports.listOwn(ctx, { limit, before })`, newest first, up to 200 at once. Each entry is the job with `archive: { id, availableUntil, deletedAt, downloadable }`. `filesLeftOut` counts what was left out; the archive's `00 Start Here/files-left-out.csv` names each file and the reason.
- **`goldenArchive({ ..., openSealed })`** for a map that `opens` a column.

**Fields of three events (minor of `contracts`; R1-D-662).** The receiver upgrades before the sender uses them.

- **`CollectionActivityLogged` (PR-UDF-151):** leave `allocation_id` out for a contact that belongs to no recovery case, and set `contact_purpose`, such as `REMINDER`. **A lender that reads these events must expect a record without an allocation.**
- **`InterestCertificateIssued` (PR-UDF-152):** `sections` (with `income_tax_act`), `period` and `sanction_date`. Optional, and never an amount.
- **`total_repayable` in an offer (PR-UDF-160):** `{ amount_paise, as_of }`. Only the lender fills it. Show it with its day; never work it out. Without it, show no row.

**Optional packages that pnpm installs all the same (PR-UDF-153):** see §7mi.

**Papers joined into one PDF (PR-EQ-063; minor of `contracts`, `connectors`; R1-D-663).** The adapter `pdf-bundle` joins PDF, JPEG and PNG files:

```ts
const pdf = new PdfBundler({ storage, font: pdfMarkPlan }); // connectors/pdf, export
const { file, pageCount, starts } = await pdf.bundle({
  files: [{ file: index, index: true }, { file: contract, title: "C-1 Contract" }, { file: photo }],
  links: "https://bundle.invalid/", // …/1 in your index leads to the file at place 1 of `files`
  strip: ["Page {page} of {pages}", "Case 12 / 2027"],
  outputPrefix,
});
```

- **The strip is added below each page,** so it covers nothing. `title` becomes a bookmark. `starts` has the first page of each file.
- **Only what draws a page is taken over.** Scripts, links, attached files, form logic, comments, authors and hidden marks are not. What was cut off from a page stays cut off. A filled field or a text note that has no drawing in the file is refused (`mark_undrawn`): ask for the paper as a print to PDF. So is a line or highlight without a drawing that would leave the page. Fields and stamps with a drawing become a part of the page. The words behind a note's sign are left out. A photograph loses its place and time and is shown upright.
- **Signatures in the papers are not in the joined file.** Keep each paper as it was sent; the joined file is for reading.
- **Give it scanned files only** (the AV port said clean). A file it cannot read stops the call; `meta.file` says which one, counted from 0, and `meta.reason` why (`encrypted`, `malformed`, `limit`, …).
- **Limits:** 500 files, 5,000 pages, 250 MiB. One join runs at a time in a process. A long one belongs in a job, not in a request.
- `merge` joins without a strip or bookmarks. **`stamp`** puts text or a picture at `{ page, x, y }`, where `x` and `y` are parts of the page from its upper left corner (0 to 1). It keeps the file's own bytes. A signature that was there shows as changed. It and `watermark` refuse a page only where a letter, a pattern or a soft mask leaves a layer open (`malformed`). A copy of a file with layers is about twice as long; later marks add little more. A paper can carry a mark of its own that covers the page; it covers the stamp too, so look at the copy before you rely on it.

**A PDF that is not kept (PR-OH-45; minor of `contracts`, `connectors`, `fakes`; R1-D-664).** `docgen.renderHtmlBytes({ html, format: "pdf" })` gives `{ bytes, sha256, pageCount }` and writes nothing. `renderPdf(doc, { ..., keep: false })` does the same for a paper in any language, and always answers `{ via: "inline", pdf }`. Seal or send the bytes; do not log them.

**The look of a paper (PR-UDF-156, PR-LD-43; minor of `export`; R1-D-665).** The same words for `toPdf`, `toDocx`, `blocksToHtml` and `renderPdf`:

```ts
const look = {
  face: "serif", // an agreement; "sans" is the default
  textSize: 12, // points, 8 to 14
  lineSpacing: 1.5, // 1.1 to 2
  colour: "#7a1f2b", // headings, and the line under the logo
  logo: { bytes: png, alt: "Example Limited", height: 40 },
};
toPdf(doc, { look, pdfa: "2b", pdfua: true, lang: "en" });
blocksToHtml(doc, {
  lang: "hi",
  look,
  css,
  fonts: [{ family: "House", bytes: woff2, weight: 700 }],
});
```

- **Without a look nothing changes,** to the byte.
- The colour must be readable on white (4.5 to 1), and a logo needs `alt`. Otherwise `look_invalid`.
- A logo is a PNG of 8 bits that is not interlaced, or a JPEG that is not CMYK. At most 1 MiB. `toDocx` takes no logo, and names Cambria or Calibri without embedding it.
- **`css` and `fonts` are for the HTML page.** Drop the lines with which you change the finished page and its content rule. The page still loads nothing from outside: an address in the style sheet is `data:`, and `<`, a backslash, `@import`, `image-set()` and `src()` are refused. `renderPdf` with `css` or `fonts` always goes to DOCGEN.
- Hindi with `face: "serif"` needs Noto Serif Devanagari in the renderer's image. Where it is missing, the page falls back to the Sans, and stays readable.

## 7ne. Three faults found by LawDocs (minor of `config`, `cms`, `seed`; patch of `tenancy`; PR-LD-45, PR-LD-50, PR-LD-51; R1-D-668)

**Every product with a database: your app must say how it checks the database (PR-LD-51).** From staging up an app that declares `DB_URL`, or another variable that holds a PostgreSQL address, no longer starts without `DB_SSL_MODE=verify-full`. If you copied the reference apps, you are affected: they opened the database without TLS and nothing said so.

```ts
import { databaseConnection, databaseEnv } from "@infrabyx/config/env";

const schema = z.object({ ...databaseEnv /* DB_URL, DB_PASSWORD, DB_SSL_MODE, DB_SSL_CA_REF */ });
const pool = new pg.Pool({ ...databaseConnection(env), max: 10 });
```

- **Set before the upgrade reaches staging or production:** `DB_SSL_MODE=verify-full`, `DB_PASSWORD` as a `secret://` reference, and `DB_SSL_CA_REF`, a reference to your provider's CA certificates in PEM. Amazon RDS needs its regional bundle there; without it only public CAs are known and the connection is refused.
- `DB_URL` holds no password and nothing about TLS (`sslmode`, `ssl`, `sslrootcert`): both are refused, because `pg` puts what the address says above every option.
- `require` checks the certificate and the name too. Only `disable` does not, and it is for a person's own computer.
- `infrabyx-migrate` takes one address and does not read these settings. Give it `?sslmode=verify-full&sslrootcert=/path/to/ca.pem`.

**A visitor's address is no longer in the consent record (PR-LD-50).** Who sent a form or took a gated download without a cookie choice was named there by e-mail address, in plain text.

```ts
new FormService({ ...options, subjectKey: groupConsentKey }); // the key NOTIFY has
new ResourceService({ ...options, subjectKey: groupConsentKey });
await subjects.setRelationship(caller, consentSubject("form", groupConsentKey, email), true);
```

- **If you call `ConsentSubjects` with `form:<email>` or `lead:<email>`** (a relationship, an interaction, a legal hold), give the key and call it with `consentSubject(...)` as well. Otherwise new records are not found, and they end as if the person had never become a customer.
- Without a key each record gets a name that is used once. The address is never written.
- Records from before keep the address until they end by their own rule. They cannot be changed (OWNER-QUESTIONS #373).

**The daily sweep covers `tnt_platform` (PR-LD-45).** `TenantSweep` runs your job for it always, also where `tenancy.tenant` has no row for it, as in production. If you ran a job for it by hand beside the sweep, take that out. A job that is only for customers looks at `ctx.tenantId`.

## 7ng. A database whose owner is no superuser: Amazon RDS, Cloud SQL, Azure (minor of `tenancy`, `testing`; patch of `audit`; R1-D-671)

Before this release the platform's migrations stopped at the second file on a managed database, and emergency access and staff elevation would have been refused there. **Take this release before your first deployment to one.**

- **Run `infrabyx-migrate` as the owner of the database.** On RDS that is the master user. The login needs `CREATEROLE`, the right to create event triggers and the right to install `vector`; RDS gives its master user all three. `app_migrate` is a role for grants, not a login.
- **Run all migrations of one database with the same login**, yours included. A function reads only tables that its owner may read.
- **Your own `SECURITY DEFINER` functions:** one that reads rows which its caller may not see finds none there. Give it to a role of its own with a policy for that role, as `tenancy/0051` does.
- **See it before you deploy:** set `IPB_TEST_PG_OWNER=ordinary` for your integration tests, or `startPostgres({ owner: "ordinary" })` for one. Your migrations then run as such an owner. Pass the variable through if you use Turborepo.
- **A data change in a migration** sees no rows of a table under forced row-level security. Set `app.tenant_id` for each tenant first, or do it in a job.

Migrations: `tenancy/0051`, `audit/0015`. An existing database needs no step of yours.

## 7nb. Faults and blockers of 26 December (R1-D-656 onwards)

**A stored hash that nobody can guess back (PR-EQ-064, PR-OH-44; minor of `crypto`, `tenancy`, `connectors`, `workflow`, patch of `rules`; R1-D-656).** All mobile numbers can be hashed and compared, so a plain hash of one gives it away. The ledger no longer gets such a hash (one exception: ZITADEL without your key, see below), and the decision log's digest covers a sealed input by its ciphertext. For the rows that need the hash, give your key:

```ts
const indexer = new BlindIndexer({ product, scope: "value-hash", current, previous });
const hasher = valueHasher(indexer, { readOnly: true }); // the first deployment
const hasher = valueHasher(indexer); //                    the next one

await idempotent(tx, request, work, { audit, hasher });
new PgIdempotencyStore({ ...options, hasher });
new ContactVerification({ store, sender, hasher });
new KeycloakCustomerIdentity({ ...options, hasher }); // ZITADEL alike
new DocumentIssuer({ ...options, hasher });
```

- `current` and `previous` are the roots you load for your blind indexes (`loadBlindIndexRoot`). Keep the scope `value-hash` for this alone.
- **Always two deployments.** (1) This release with `readOnly: true`, until every replica runs it. (2) Without `readOnly`. If you leave the first one out, a replica that is not replaced yet does not find a second login kept under the key, and opens a second account for that person.
- **A new key also takes two deployments.** (1) The old key stays `current`, and `also: [new BlindIndexer({ product, scope: "value-hash", current: newRoot })]` makes the new one known. (2) The new key is `current`, the old one `previous`.
- **To go back,** return to the first step and not to a release from before this one.
- **A second login moves to today's key when its owner signs in with it.** Keep an old key in `previous` or `also` as long as a second login may not have been used since. If its key is in neither, the login opens a new account, and the old account cannot remove it or add another one: only closing that account clears it.
- Rows from before are found in every place. Entries that are in your ledger already stay as they are.
- **While replicas of two releases run side by side,** a correct repeat of a request can be refused with `IPB-PORT-004` instead of getting the first answer. Nothing runs twice.
- Counters of codes start once from zero when a key comes, the first or a new one. While both deployments run side by side, an address can get up to twice its limit.
- **ZITADEL:** with your key, new accounts get an id made under it. Without a key, in the first deployment, and for earlier accounts, the id can be guessed from the login, and its hash is in the ledger.
- **`vendorEventId` of Brevo and MSG91 has a new form.** An event that the vendor repeats across the upgrade can reach you twice.
- **In your own code:** never store or ledger a plain hash of a phone number, PAN, birth date or address, and pass no such value alone in `before` or `after` of a ledger entry. A sealed approval payload needs no `nonce` of yours any more (§7nl).

**A lost database connection does not stop your process (PR-LD-44, PR-UDF-159; minor of `contracts`, patch of `tenancy`; R1-D-657).** Upgrade, and that is all, for every pool that a `PgKernel` or another platform package uses. The transaction still fails, and the next one takes a new connection.

- You may remove your own listeners. If you keep `pool.on("error", …)`, yours hears the idle losses and the platform does not log them.
- Watch `db_pool_problem_total` with the kinds `lent_error` and `idle_error`. A few at a restart of the database are normal.
- A pool that only your own code uses, and a `pg.Client`, still need a listener.

**Two small ones (R1-D-657).** `DataTable` with `rowHref`: a control in any cell can be pressed, so remove your line of CSS (PR-EQ-062). `FakeLender`: the certificate number never reads as an Aadhaar number (PR-UDF-149).

**Erasing a stored file for good (PR-EQ-060; minor of `contracts`, `connectors`, `fakes`; R1-D-658). It is off; do not turn it on before the owner says yes for your product.**

```ts
const recovery = new S3Storage({ region: "ap-south-2", ...recoveryBuckets });
const storage = new S3Storage({ ...options, erasure: { replica: recovery } }); // or replica: "none"
const { versions, markers, replica } = await storage.eraseObject(key);
```

- `delete` hides a file; `eraseObject` removes every version, in both regions, and proves it. Zeros mean that nothing was there.
- **`IPB-STOR-003`** with `meta.reason` `retention`, `legal_hold` or `audit`: the file is locked, and nothing was removed. `refused_by_store`: the store said no, because of a new lock or a missing right. With `meta.partial: true` some versions are gone already, so never record that as "nothing erased".
- **`IPB-PORT-002`**: call it again later; `copy_pending` means that the copy to the other region is not finished. The answer counts only what that call removed.
- **`IPB-PORT-001`**: a bucket is copied to one that `erasure` does not name, or has no versioning.
- **It asks nobody.** Your legal holds, the approval and the waiting time of IPB-02-80 come first, and the ledger entry is yours.
- **REGULATED and AUDIT are locked** by the buckets of our OpenTofu modules (IPB-01 §01.4.7); CONFIDENTIAL and GENERAL are not (guide §7tt). A file in a CONFIDENTIAL bucket made by an earlier release is locked for one year from its writing, and a request to delete it can be carried out only after that. **Do not put ordinary customer files in a bucket with a compliance lock:** they can never be erased before its date.
- The role needs, in both regions: `s3:ListBucketVersions`, `s3:DeleteObjectVersion`, `s3:ListBucketMultipartUploads`, `s3:AbortMultipartUpload`, `s3:GetObject`, `s3:GetObjectVersion`, `s3:GetObjectRetention`, `s3:GetObjectLegalHold`, `s3:GetBucketObjectLockConfiguration`, `s3:GetBucketVersioning`, `s3:GetReplicationConfiguration`. Give them to the job that erases, not to your API. On the AUDIT bucket it needs `s3:ListBucketVersions` alone; never give it `s3:DeleteObjectVersion` there.

**The owner's answers on sign-in (minor of `connectors`; migration `connectors/0025`; R1-D-659).**

- **A customer's sign-in by passkey now gives `mfa: true`,** with `amr: ["passkey"]` (#361). If you ask for a code after a passkey sign-in only to reach `mfa`, you can take that step out.
- **Requests to reset the second factors are deleted** 90 days after their end, and at once when the account closes (#363). Your daily `CustomerSignInRetention` does it; its result has a new number, `resets`.
- **Apply your staff realm again.** It then also accepts the one-time code that has just changed (#365).

**A list of checkers that blocks its own repair (#360; minor of `workflow` and `config`; R1-D-660).** If an organisation once stored a list for the approval of settings that names nobody who may approve, two people of the platform can now remove it. Run `infrabyx-migrate --settings`, then:

```ts
const repair = new CheckerListRepair({
  kernel,
  audit,
  approvals,
  settings,
  inbox,
  deepLink: "/settings/approvals",
});
if (await repair.problem(superAdmin, tenantId)) {
  const { requestId } = await repair.request(superAdmin, { tenantId, reference: "ticket 4711" });
  await repair.decide(securityOfficer, { tenantId, requestId }, "approve"); // somebody else
}
```

- Build it once at the start, in every process that uses the approvals engine: it registers its action there.
- The contexts are those of the platform tenant (`scope: "platform"`). `reference` says where the organisation's written request is filed; put no personal data in it.
- The owners get a task in their Work Inbox. Send your own mail in `onRemoved`.
- `approvals` of your `SettingsService` needs `checkerListProblem` (R1-D-630).

**Lost second factors of somebody alone in an organisation (#362; minor of `connectors`, `contracts`, `ui`, `tenancy` and `hlp`; migration `connectors/0026`; R1-D-661).** Two people of the platform confirm the reset instead of a colleague.

```ts
// In the customer identity adapter's options:
factorResetByPlatform: async ({ tenantId, userId }) => nobodyElseCanConfirm(tenantId, userId),

const desk = new CustomerFactorDesk({ kernel, audit, accounts: customerIdentity });
await desk.requests(superAdmin, tenantId);
await desk.check(superAdmin, { tenantId, resetId, code, method: "video_call", reference: "case 4711" });
const r = await desk.confirm(securityOfficer, { tenantId, resetId }); // a different person
if (!r.noticed) await desk.tell(securityOfficer, { tenantId, resetId });
```

- Answer `true` in `factorResetByPlatform` only when nobody else in the organisation could confirm; `false` when in doubt.
- The person's own calls stay the same: `requestFactorReset`, and after 72 hours `finishFactorReset` on the same device.
- Your text for `factor_reset_confirmed` should say who confirmed: `byPlatform` is set when it was the platform.
- **Show the person the code of their request** (`code` of `requestFactorReset` and `factorReset`, such as `KQTR-MXVB`) and say: "Read these letters to us when we check who you are." Whoever checks types in what they hear, and never reads it out. Without this, a stranger who reads the person's codes could put a request of their own in its place, and the check would confirm that one.
- **Do the same where a colleague confirms:** show the code to both, and ask the colleague to compare it with the person before they confirm.
- Write down for your own people how they check somebody: with an identity document, in person or on a video call, or by the registered address. In `reference` put a case number only.
- The screens are `CustomerFactorResetsPage` and `CustomerFactorResetPage`. They ask to send the notice again as long as `confirmed.noticed` is `false`.

## 7na. Finbyx's requests for the pilot, first part (minor of `tenancy`, `config`, `contracts`, `audit`, `trust`, `ui`, `connectors`, `crypto`; PR-FBX-115, PR-FBX-1011, PR-FBX-112, PR-FBX-114 (1), PR-FBX-116, PR-FBX-1010, PR-FBX-1013, PR-FBX-111, PR-FBX-110, PR-FBX-113; R1-D-648 to R1-D-654)

**Apply `config/0015` and `audit/0014`,** then `infrabyx-migrate --settings`. Both only add.

**A checker reads what a request would do (PR-FBX-115).** `diff` of a request above INTERNAL keeps the names of the changed fields only. The person who may decide it now can open the values:

```ts
const { record, payload } = await approvals.openForChecker(ctx, requestId);
```

- **The rule is the one of `decide`:** the request is pending, the person may decide at the level now open, is not its maker, and has not decided yet. Anyone else is refused. An agent (`IPB-SEC-004`), a service, an elevated or a break-glass session (`IPB-SEC-005`) never gets it.
- **Each call writes `approvals.request.open` in the ledger,** with the request's id and no value, before it answers. So call it when the person opens the request, not for a list, and never inside `kernel.ambient`: there it is refused.
- `payload` is your own data and may be of any class. Show it, and keep it out of logs, URLs and caches.

**An approval of your own may carry a setting's value (PR-FBX-1011).** Name the action on the key, and the settings guard accepts its approved request:

```ts
const def: SettingDef = {
  ...asToday, // your key, under maker-checker
  approvalActions: ["com.policy.loosen"], // 1 to 8 actions of yours
};
```

- **The request's payload must show `key`, `tier`, `scopeId` and `value` at its top level,** exactly as they will be stored (`null` for `value` removes the stored one), and it must be of class INTERNAL or lower. The database compares these four; it cannot read a sealed payload.
- Then apply it with `applyApproved` or, for a later day, `scheduleApproved`, inside the executor as before. The guard still asks for enough approvals, the end of the delay, and that the request is used once.
- Only the registry can name an action; run `infrabyx-migrate --settings` after you do. A key without `approvalActions` works as before.

**Events of returns and of bureau files (PR-FBX-112, PR-FBX-114 (1)).** The Specification's fields and keys are checked. An unknown field passes, unless its name or its text says a person or an account:

| Events                                                                                                                                        | Check                           | Key                       |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------- |
| `ReturnDue`, `ReturnGenerated`, `ReturnValidated`, `ReturnRevised`                                                                            | `REPORTING_EVENTS[name].schema` | `reportingIdempotencyKey` |
| `BureauFileGenerated`, `BureauFileSubmitted` (regulated), `BureauRejectionReceived`, `BureauCorrectionRequested`, `BureauCorrectionCompleted` | `BUREAU_EVENTS[name].schema`    | `bureauIdempotencyKey`    |

- A bureau event carries references and counts, never an account number, a name or a rejected value. `bureauPersonalDataProblems(data)` says what is wrong before you publish. It goes by names and patterns, so it is a net, not a proof. Counts are given by a code without spaces, such as `90+`, `>90` or `WRITTEN_OFF`.
- **`ReturnStatusUpdated` takes `legal_entity_id` and `run_no`,** and both join the key when they are there. Send them from your first event on, or from the first event of a new period: an event with them and one without have different keys, so the same status would count twice. If you already send one of them as an extra field, let your outbox run empty before you move.
- **Who receives `ReturnStatusUpdated`** makes the key with `grcIdempotencyKey`. A constraint over the three old fields drops the second entity and the revised run.

**One row's history (PR-FBX-116).** `capture.row(ctx, { table: "books.journal", rowKey: { id } })`, or `selectRowCapture(tx, …)` in your own transaction. The newest first, 50 unless you give a `limit` up to 500, and `beforeSeq` for the next page. It uses the index, whatever the size of the table. `rowKey` holds the same key columns as the registration, or it finds nothing.

**The root of `ui` (PR-FBX-1010)** now only re-exports, and names what it takes from a client component. Next.js can then leave out what a page does not use; take the setting for `@infrabyx/ui` out of your public site's build again and measure.

**PR-FBX-1012** was there already: `scheduleApproved` (§7ma).

**A sign-out ends the whole browser (PR-FBX-1013, R1-D-652; patch of `connectors`).** `signOut(claims)` keeps the browser known for 30 days (§7mu), so use it in place of `revokeDevice` for the ordinary sign-out. From this release it also ends every other live session on the same key, such as an earlier sign-in in a second tab; `revokeDevice` does so too. If it throws, one of them may still be live: say so and let the person try again. Take the release soon.

**An incident at your provider (PR-FBX-111, R1-D-653; minor of `trust`, `contracts` and `ui`; migration `trust/0003`).** One record for every product: when it was detected, which tenants it affects, and the notice to each, which one person writes and another approves.

```ts
const incidents = new ProviderIncidents({
  kernel,
  audit,
  approvals, // with fieldCrypto
  inbox,
  deepLink: "/settings/security/incidents",
  onNotice: async (tx, notice, { openCase }) => {
    await outbox.publish(tx, { /* SecurityIncidentNotified */ data: securityIncidentOf(notice) });
    return openCase ? [await openDraftReport(tx, notice)] : [];
  },
});
```

- **The clock starts when it was detected:** two hours to the first notice, six hours to a regulated entity's own report to RBI. Run `due(job, { withinMinutes: 60 })` every few minutes and raise an alarm for what it answers.
- **Who:** `PLT_SUPER_ADMIN` and `PLT_SECURITY_OFFICER`, in person and in the platform tenant. You need two such people. `raiseFromJob(job, key, input)` enters what a job found, once for each key, and tells nobody.
- **What it needs:** a row for `tnt_platform` in `tenancy.tenant` and a field key for it, because the notice waits there, sealed. The affected tenant sees nothing until it is approved.
- **`onNotice` runs in the notice's transaction in the tenant, before the notice is stored.** What it throws stops the notice. Work on its `tx` only: a write in the platform tenant from there would wait for itself. Send mail through NOTIFY, never directly.
- **The platform reports to no authority.** What you open is a draft for the tenant's own people.
- **Screens** (server components of `@infrabyx/ui`): `ProviderIncidentsPage`, `ProviderIncidentForm`, `ProviderIncidentPage` with `ProviderIncidentNoticeForm`, `ProviderIncidentTenantsForm` and `ProviderIncidentWithdrawForm`, and `ProviderIncidentNoticeReview` for your people; `IncidentNoticesPage` for the tenant (`reportsToRbi` for a regulated entity). `providerIncidentFrom` and `providerIncidentNoticeFrom` read the forms. Pass a `BusinessDateTimePicker` named `detectedAt` as `detectedField`.
- **No row is ever changed.** Correct what a notice said with a further notice. For a tenant recorded by mistake, or a wrong time or class, use `withdrawTenants(caller, incidentId, { tenantIds, reason })` before a notice goes out, and record the incident again where it is needed.
- **Events of `grc` (all products):** a PAN or an Aadhaar number right after a line break or a tab was not seen before; it is refused now.

**Keys in the recovery region (PR-FBX-110, R1-D-654; minor of `connectors` and `crypto`, patch of `registers`; migration `registers/0007`).** Give `AwsKms.create` a `replicaRegion` (`ap-south-2` when you run in `ap-south-1`). `createTenantKey` and `createSealedStoreKey` then make a key that is in both regions under the same alias.

- Turn it on before your first real tenant. A tenant that has a single-region key is refused with `single_region_key`: AWS cannot convert it, so its data would have to be sealed again.
- Call again when it answers `replica_creating`. No new tenant can be added while the other region cannot be reached; the key of a tenant that has its copy is still found.
- **Only one region makes tenant keys at a time.** If both make the same new tenant's key at the same moment, every later call answers `replica_conflict`. Nothing was sealed then: delete the alias in one region, schedule that key's deletion, and call again.
- `scheduleKeyDeletion` schedules every copy. When it answers `replica_not_scheduled`, call it again until it succeeds. The date is about 60 days ahead; the key is unusable at once.
- The workload's role needs, at home, `kms:DescribeKey`, `CreateKey`, `TagResource`, `EnableKeyRotation`, `CreateAlias`, `GetKeyPolicy`, `ReplicateKey` and `ScheduleKeyDeletion`; in the other region `DescribeKey`, `CreateKey`, `TagResource`, `CreateAlias` and `ScheduleKeyDeletion`; and `iam:CreateServiceLinkedRole`, which AWS asks for with every multi-Region key and not only the first.
- `createTenantMacKey` stays in one region.
- **Vault or OpenBao:** `auth: { kind: "kubernetes", role }` works for `VaultTransit` as for `VaultSecrets`. Remove your own token provider.
- **Blind index on AWS:** `loadBlindIndexRoot` takes the secret's UUID version. Store it with each index in a text column of 36 characters or more, and look at your own checks on that column. Finish the re-index before the next rotation: AWS promises to keep only the current version and the one before.

**Sizes of the AWS composition (PR-FBX-113, R1-D-654; `infra/terraform`, not a package).** Copy `envs/example/pilot` and set the sizes in `terraform.tfvars`. At AWS's list prices of 26 Dec 2026 the pilot size costs about USD 436 a month in fixed parts and the standard size about USD 1,102, before tax and use; the table is in `infra/terraform/README.md`.

- **Choose the zones and the servers' type before the first apply.** AWS fixes a cluster's zones when it is made: from two zones to three needs a new cluster. Another server type replaces the group with all its servers at once; the README says how to change it without a stop. The number of servers, Redis and PostgreSQL can grow later.
- For the recovery environment set `env = "dr"`, swap `region_primary` and `region_dr`, and swap the regions of both `aws` providers.
- The next apply in `prod` and `dr` adds a copy of the database backups in the other region. The deploying role needs `rds:StartDBInstanceAutomatedBackupsReplication` there, and `kms:DescribeKey` and `kms:CreateGrant` on the key there.
- Signing keys: name them in `signing_keys` and read `kms.signing_keys`.
- **Not tested on a real AWS account.** Before the first apply ask `aws rds describe-orderable-db-instance-options` whether PostgreSQL 18 is offered on `db.t4g.medium`, and look whether your servers' type is sold in ap-south-2.

## 7mz. Payment pages, settlements and billing events (minor of `contracts`, `connectors`; PR-OH-41, PR-OH-42, PR-OH-43; R1-D-644, R1-D-645, R1-D-646)

**Nothing here has met Razorpay itself yet.** It is tested against a stand-in that answers as Razorpay's public documents say. A run with their test account comes first (issue #38).

**A payment page that Razorpay hosts.** For a payment that starts outside your pages, such as an invoice in a message. Off unless you set `paymentPages: true`, and refused with a live key.

```ts
const payments = new RazorpayPayments({ ...options, paymentPages: true });
const page = await payments.createPaymentPage(
  {
    amountMinor: 118_000,
    currency: "INR",
    customerRef: "cus_01J…",
    description: "Invoice FY27/000123", // the payer reads this
    returnUrl: "https://hub.example/thanks",
    expiresAt: "2026-12-31T23:59:59+05:30",
  },
  idempotencyKey,
);
page.url; // send this
(await payments.paymentPage(page.pageId)).state; // open, partly_paid, paid, expired, cancelled
await payments.cancelPaymentPage(page.pageId);
```

- **The browser that comes back proves nothing.** Take the payment from the webhook, or read the page; `paymentIds` has the captured payments.
- The same key answers the same page. With another amount it is a conflict.
- No phone number or address of the payer is sent, and Razorpay writes to nobody: you send the address yourself.
- `kill.payments` stops new pages. Cancelling still works.

**Subscription events have kinds of their own.** `subscription.charged` (with the payment and its amount), `subscription.pending` (a payment failed and is tried again) and `subscription.halted` (every try failed). **Until now these three came as `mandate.updated`: change your handler with this version.** The others still do. All have `subscriptionId`, the id that `createMandate` answered. `payment_page.updated` has `pageId`: read the page. The payment itself has its own event, so do not count it twice.

**Settlements.** With `settlementLines: true`, `reconcile` also answers one line for each settlement: gross, the fees of all its entries, the GST on them, refunds and other adjustments, net, and the bank's reference. A line is made only if the settlement's entries add up to what was paid out. One that does not is in `differences` as `settlement_mismatch`. `settlementEntries("2026-12-26")` answers the single entries of a day in India.

**A refund whose outcome you do not know:** `findRefund(paymentId, idempotencyKey)` answers `found` or `absent`, and throws when Razorpay does not answer. `lookup("refund", …)` still says `unknown`, because it has no payment to look at. **`absent` is no proof that it was not made:** a refund asked for a moment before may still appear. Never refund again under a new key because of it, or the customer may be paid twice. A person looks at the payment at Razorpay first.

**Mended in the same version, for every product with Razorpay:**

- A refund looked only at the first ten refunds of its payment for an earlier one with the same key. It now looks at all.
- A refund that Razorpay refused because the key was used a moment before was reported as "not made". It now answers the refund that exists, or an unknown outcome.
- An answer from Razorpay without its list was read as "none". It is now an error, or an unknown outcome.
- `reconcile` stopped after 1,000 payments without saying so, and called the rest missing. It now reads 10,000 and refuses a longer list with `range_too_long`: ask for a shorter time.

**Billing events of the Ecosystem Specification (§6.27).** `BILLING_EVENTS` has the types, strict shapes and keys of `UsageRecorded`, `PlanChanged`, `EntitlementChanged`, `InvoiceIssued`, `SubscriptionPaymentReceived` and `SubscriptionPaymentFailed`. Check with them before you send and when you receive:

```ts
const data = BILLING_EVENTS.UsageRecorded.schema.parse(input);
const key = billingIdempotencyKey("UsageRecorded", tenantId, data);
```

- **A field that is not in the shape is refused,** so no loan, borrower, member or user can travel with a bill. A PAN, phone number or e-mail inside a reference is refused too.
- Amounts are whole paise; a quantity is a decimal as text.
- **The revenue of a plan has a meter of its own, whose name ends with the plan:** `PLAN_REVENUE_BASIC` for `basic`, `PLAN_REVENUE_BASIC_V2` for `basic-v2`. The Specification's key has no plan, so two plans under one meter would be taken for one.
- `SubscriptionPaymentFailed` has no dunning stage: the Specification names one but not its values (PR-078). It is refused until then.
- `EntitlementChanged`, `InvoiceIssued` and `SubscriptionPaymentReceived` are signed messages (§3.6). The shape does not check the signature.

## 7my. Staff from the staff realm, and a tenant's own content (minor of `contracts`, `connectors`, `tenancy`, `cms`; PR-LDC-83, PR-UDF-147; R1-D-640, R1-D-642)

**Staff from the staff realm (`StaffRegister`).** The job that reads staff passkeys, the check that staff can still get in, and the notices to officers read the members of the platform's own tenant. If your people and their platform roles (`PLT_*`) live only in Keycloak, nobody was there. Run this first in the same hourly job:

```ts
const register = new StaffRegister({ kernel, audit, identity: staffIdentity }); // the staff realm's adapter
await register.sync(); // then: await staffKeys.sync()
```

- **Use it only where Keycloak decides who your staff are.** Whoever administers the staff realm then decides who is on this list, and with it who may approve emergency access. If you give platform roles in `tenancy.membership`, leave it out: it would replace them.
- It enters who is new, follows changed roles, and takes the platform roles from people who left or were switched off. Their user row and the history of their keys stay. Every change is in the ledger.
- **It changes nothing and throws** when Keycloak cannot be read to the end, when no administrator would be left who is on the list today, or when more than half of the staff (and more than two people) would leave at once. Alert on that. If so many really left, look at the list and run it once with `sync(ctx, { acceptManyLeaving: true })`.
- **Look at two lists in its answer:** `functionsToEnd` names people who left but still hold a named function, such as DPO, which only a person can end; `conflicts` names accounts that the platform knows as a service, which are left out.
- Only roles given to the account itself count, not those that come through a group or another role. The account needs `tenant_id = tnt_platform`.
- Keycloak only; Zitadel answers `unsupported`.

**A tenant's own content (`TenantContent`).** For texts that a tenant writes for its own customers, such as help articles. The items of the Studio stay the platform's, read by every tenant. Apply migration `cms/0007`, then:

```ts
const content = new TenantContent({
  kernel,
  audit,
  approvals,
  kinds: { help_article: { writerRoles: ["UDF_RE_GRO"], reviewMaxDays: 184 } },
  checkerRoles: ["UDF_RE_COMPLIANCE"],
});
approvals.register(TENANT_CONTENT_ACTION, content.approvalPolicy());

await content.write(ctx, {
  kind: "help_article",
  locale: "en-IN",
  title,
  body: textToPortableText(text),
  owner: "Grievance desk",
  sources: [{ title: "Integrated Ombudsman Scheme", reference: "2021" }],
  reviewOn: "2027-06-01",
}); // it waits
await content.published(customerCtx, { kind: "help_article", locale: "en-IN" }); // what customers read
```

- **Two people of the tenant:** one writes, another approves. An agent or a service can do neither. The database refuses a text that its writer published. Ask for `riskClass: "R3"` or `levels` where you want more.
- **Only that tenant and its customers can read it.** `published` leaves out who wrote and approved it. Which of your sign-ins are customers of which tenant stays your rule: pass their own context.
- **The review day:** from that day `reviewDue` is true. Say so on the page, and pass `current: true` wherever an assistant answers from these texts.
- The published text stays until the next one is approved. `versions` shows them all. `retire` takes the text down at once with a reason; pass the `versionId` that the person saw, and it is refused if another was published meanwhile. `refresh` marks one as returned after a rejection or when nobody decided in time. A text whose review day has come cannot be approved any more: write it again.
- **For your own actions:** an approval policy has a new option `peopleOnly`. Only people can then decide, never an agent or a service.
- **Limits:** 500 blocks, 128 KiB of text, 24 KiB of sources, one line for title, owner and reference.
- **Not taken:** pictures (the media library is the platform's), links other than `https:`, `mailto:`, `tel:` and your own pages. The answer names what was found, and nothing is saved.
- Nothing deletes these texts yet. If you have tables of your own for them, move the texts by writing them again; approval happens again too.

## 7mx. Search words, a company's start values, and constants of each tenant (minor of `contracts`, `ui`, `config`, `registers`; PR-LD-31, PR-LD-32, PR-LDC-81, PR-LDC-75; R1-D-639, R1-D-641)

**Search (`searchRefusal`, `SearchGuard`)**

| Typed                                                                  | Until now | Now                                                                     |
| ---------------------------------------------------------------------- | --------- | ----------------------------------------------------------------------- |
| a court's case number (`MHAU01-001234-2023`)                           | refused   | searched                                                                |
| the GSTIN of a company, a firm or another body                         | searched  | searched, also when written in parts                                    |
| a GSTIN whose PAN is a person's (fourth letter `P`)                    | searched  | refused like a PAN, with words that say why (`ui.search.refused_gstin`) |
| a card or Aadhaar number written with full stops or other marks inside | searched  | refused                                                                 |

- `SearchRefusal.messageKey` can now also be `ui.search.refused_gstin`. The words are in `@infrabyx/ui` in English and Hindi. If you have your own list of messages, add this key.
- `SearchGuard` and `searchGuardText` are exported. `SearchGuard`, `TopSearch`, `CommandPalette` and `globalSearch` take `minLength` (3 unless you say otherwise), so that "PF" can be searched. Give the page and the server the same number.

**A company's start values.** An organisation's administrator can now set the theme (`a11y.display.theme`) and the row height (`ux.density`) for its people, and for one of its units; the platform's administrator can for everybody. It is the first value only: what a person chose for themselves stays. Load the settings again (`infrabyx-config`), and show the two on your settings page for administrators.

**Constants of each tenant in registers.** First apply migration `registers/0006` and bring every process that writes or approves rows to this version. Only then turn it on:

```ts
const store = new RegisterStore({
  /* … */ derive: {
    constants: (code) => ({ rate: 0.01 }), // the same for everybody, as before
    tenantConstants: async (tx, code, at) => ({ limit: await limitOf(tx, at) }), // of tx.ctx.tenantId
  },
});
```

- `tenantConstants` is read in the row's own transaction, so row-level security applies. If it fails, no row is written.
- **The values a row used are kept with that version** (`version.constants`), cannot be changed, and are part of what a checker approves. `deriveRow(definition, sheet, version.data, { today, constants: version.constants })` gives the old row again.
- **These values are kept in clear** and shown with the version. Never give a secret here. More than 4,096 characters in all are refused.
- A store without `tenantConstants` works as before and does not need the migration.
- For an export use `await store.deriveOptionsFor(ctx, code, asOf)`. `deriveOptions` throws in a store with `tenantConstants`, because it does not know the tenant.

## 7mw. Pages as pictures: mark, extract and black out (minor of `contracts`, `connectors`; PR-LD-29; R1-D-643)

For a person who may see a document but not have the file. The adapter `pdf-pictures` draws every page as a picture. What cannot be seen on the page is then not in the answer either: no text under a black bar, no other page, no attachment, hidden note or author's name. A comment that shows on the page is drawn as it is seen there.

```ts
import { PdfPictures } from "@infrabyx/connectors/pdf";
import { pdfMarkPlan } from "@infrabyx/export";
import { mask } from "@infrabyx/tenancy";

const pdf = new PdfPictures({ storage, font: pdfMarkPlan });

// For your viewer: one picture for each page, as files in STORAGE.
const pages = await pdf.drawPages(file, `tenant/${tenantId}/shares`, {
  mark: `${mask("email", visitor.email)} · ${timeInIst} · ${share.id}`,
});
// Or a PDF made of such pictures: pages, places and mark together.
const copy = await pdf.pdf(file, `tenant/${tenantId}/shares`, {
  pages: [2, 3],
  regions: [{ page: 2, x: 0.1, y: 0.4, width: 0.5, height: 0.05 }],
  mark: "Copy for the other side",
});
```

`watermark`, `extractPages` and `redact` of the `PDF` port do one of the three each, for all pages or the ones you name.

- **Install two optional packages** in your product, at these versions: `@hyzyla/pdfium@3.0.1` and `sharp@0.35.5`. Your OCR and picture uploads may have them already. `health()` is `down` without them.
- **Places are parts of the page from 0 to 1,** from its upper left corner as a person sees it, like the `box` of an OCR line. Points or dots are refused, because they would black out another place. `page` is the number in the original, also when the copy has only some pages. A list with no place in it is refused, never a copy that shows everything. **Look at the result before you send it:** the adapter blacks out exactly what you name, and nothing it might also have meant.
- **The mark** lies in pale letters across the whole page and small at its foot. Give it the masked address, never the whole one: everybody who sees the picture reads it. The letters come from `pdfMarkPlan`; a script that it lacks is refused.
- **Make the pictures for each visitor when they open the page,** check their right to it then, and delete the pictures when the share ends. STORAGE keeps them until you do.
- **Tell your users what this is.** It makes a person who passes a copy on think twice, and shows whose copy it was. It does not stop a photo of the screen, and somebody who works at it can paint a mark out. Do not call it "copy-proof".
- **A picture has no text:** it cannot be selected, searched or read out by a screen reader. Offer such a visitor another way, for example the text from `extractText` where they may have it.
- **Limits, each can be set lower or higher:** 50 MiB, 100 pages in a call, 200 MiB for all its pictures together, 30 seconds a page, 240 seconds in all, 512 MiB of memory, two files at once in a process (the next waits up to 60 seconds, then `busy`). 150 dots an inch; 72 to 300 are possible.
- **One page that cannot be drawn whole refuses the call,** and nothing is stored: `damaged`, `memory`, or `font_missing` for letters whose font is only named in the file (seen with Chinese and Japanese texts; ask for the PDF with its fonts embedded). **Not noticed, so look at the copy:** a damaged picture (an empty place, as viewers do), and a gap in a PDF that has a password for printing but opens without one.
- **Signed PDFs:** the copy has no signature. Keep the original as the record.

## 7mv. More kinds of evidence, and the files inside them (minor of `contracts`, `connectors`, `testing`; security; PR-EQ-055; R1-D-638)

`releaseUpload` now also takes HEIC and TIFF pictures, plain text, CSV, e-mails (`.eml`), MP3, M4A, WAV, MP4 and ZIP. Nothing new is accepted until you list the type in your route's `accept`.

**Two things change on routes you already have:**

1. **A picture kept as evidence that names a place is not stored until the person has seen it.** This is so on every route with `keepOriginalAsEvidence`. The answer is a refusal with `reason: "place_not_shown"` (`IPB-SEC-015`, HTTP 202) and the place in `places`. Show it, ask, and send the same file again with the answer:

```ts
const r = await releaseUpload(upload, route, options);
if (!r.released && r.reason === "place_not_shown") return askAbout(r.places); // nothing is stored yet
// after "Keep it": the same bytes, and the person's own yes
await releaseUpload({ ...upload, placeShown: true }, route, options);
```

Say it in plain words: "This photo says where it was taken: 18.52 N, 73.86 E. It will be kept as part of the evidence." Offer "Keep it" and "Choose another file". Nothing takes the place out of evidence, because that would change the evidence. The numbers are `null` where the file names a place that cannot be read; say that too.

2. **A picture kept as evidence that hides a second file is refused** (`polyglot`): a ZIP or a PDF inside a JPEG, for example.

On routes without evidence the stored copy is a new picture, as before, and never had the place. The finding `place_removed` now says so.

**Text, CSV, recordings, HEIC, e-mails and ZIPs are always stored as they came.** Their type decides what is checked:

| Type               | Checked                                                      | Good to know                                                                                                                                        |
| ------------------ | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| TIFF               | read, and shown as a PNG of its first page                   | `more_pages` when there are more                                                                                                                    |
| HEIC               | the structure of the file, never the picture itself          | kept only on an evidence route, and without a viewing copy (`no_viewing_copy`), because nothing here can draw it; elsewhere `image_not_convertible` |
| Text, CSV          | that it is text and not another kind of file; 64 MiB at most | a CSV can hold formulas (finding `formula_cells`): never open it in a spreadsheet for the person without a warning                                  |
| MP3, M4A, WAV, MP4 | the structure from end to end                                | a place in it counts as a picture's does; MOV is not accepted                                                                                       |
| `.eml`             | every part of it, the text too, each scanned and checked     | an e-mail that two programs could read in two ways is refused; so is one with "%PDF-" in its first lines, or more than 2,000 header lines           |
| ZIP                | every file in it, like a file of its own                     | encrypted ones, links, and names such as `../x` are refused                                                                                         |

**For e-mails and ZIPs** give the pipeline the scanner, so that each file inside is scanned as well. Without it they are refused (`inside_not_scanned`):

```ts
const options = {
  media,
  scanInside: (bytes) => fileScan.scan(bytes), // the port you scan uploads with
};
const route = {
  name: "case.evidence",
  accept: ["application/zip", "message/rfc822", "image/jpeg", "application/pdf", "text/plain"],
  maxBytes: 50 * 1024 * 1024,
  raster: { keepOriginalAsEvidence: true },
  zip: { maxEntries: 200, maxUnpackedBytes: 128 * 1024 * 1024, maxDepth: 1 }, // these are the defaults
  mail: { attachments: "report" },
};
```

- **`inside`** lists every file with its name, type, SHA-256 and what was found. A name is somebody's words: show it as text, never log it, and never use it as a path.
- **One refused file refuses the whole ZIP.** An e-mail can be kept all the same with `attachments: "report"`: `inside` then says which attachment was refused, and you never offer that one. Malware refuses the e-mail in both. So does a file that holds others and could not be opened here to have them scanned: a ZIP that your route does not take as an attachment, a RAR, an encrypted ZIP, an encrypted message (`smime.p7m`), `winmail.dat`. An Outlook `.msg` as an attachment is one of these.
- **The most you can allow:** 1,000 files at every depth together, 256 MiB unpacked, three ZIPs deep, five files deep in all.
- **Not taken today:** a ZIP written by `zip -` into a pipe, a ZIP with Windows' `Thumbs.db`, a HEIC on a route that needs a viewing copy. Ask the person to save the file again.
- **Not looked at for places:** pictures inside a PDF or an Office file, and a camera maker's own notes.
- **Types:** `UploadKind`, `UploadRefusalReason` and the format in `MediaProbe` have more values. A `switch` over all of them needs the new cases.
- **Tests:** the shared corpus in `@infrabyx/testing` has a hostile file for every limit; your route's corpus test runs them by itself.

## 7mu. A sign-out that remembers the browser (minor of `contracts`, `connectors`, `config`; PR-OH-40; R1-D-637)

Until now every sign-out forgot the browser, so the next code to it was counted among the strangers' (§7lr). An ordinary sign-out now keeps the thumbprint of the browser's key for 30 days, and nothing else of the session.

**What to do:** apply migration `connectors/0024`, load the settings, and let your "Sign out" button call the new method with the request's own claims:

```ts
await identity.signOut(claims); // from verifyRequest
```

| The person or you …                                              | Call                | The key                              |
| ---------------------------------------------------------------- | ------------------- | ------------------------------------ |
| signs out                                                        | `signOut`           | stays known for 30 days              |
| removes a device from the list                                   | `revokeDevice`      | is forgotten at once, as before      |
| signs out everywhere                                             | `signOutEverywhere` | all are forgotten at once            |
| closes the account, or it is erased                              | `forgetDevices`     | all are forgotten at once            |
| changes the login or a second factor, which signs the others out | by itself           | all but this browser's are forgotten |

- **What stays:** the key's thumbprint, the account and the day (`connectors.customer_known_key`). No label, no session, no address. `listDevices` does not show it.
- **What it gives:** only the known device's part of the codes and tries of §7lr. It signs nobody in and proves nothing about a person.
- **Shorten it** with `int.identity.customer.retention.signed_out_key_days` (platform tier, R4): 0 to 30, never longer. 0 forgets at once.
- **`CustomerSignInRetention` deletes what is due;** you run it already. Its answer has one number more, `keys`.
- **Say it in your privacy notice** where you list what stays after a sign-out.

## 7mt. A second factor and passkeys for customers (minor of `contracts`, `connectors`, `config`, `notify`; PR-LD-12, PR-LD-28; R1-D-636)

**Off by default, and turning it on needs the owner's yes for your product.** Keycloak only; Zitadel answers `unsupported`. An account without a factor signs in as before.

**What you get:** a person adds a passkey or an authenticator app, signs in with the passkey or with a code as today, and shows a factor when you ask for one. `VerifiedCustomerClaims` then has `factor`
(which, and when) and `mfa: true`.

**To turn it on:**

1. Apply the migrations (`connectors/0022` and `0023`), and build and run the Keycloak image of `infra/keycloak/customer-otp` from this release.
2. **Apply the customer realm, also where you do not turn factors on:** Keycloak's own account pages (`account`, `account-console`) are now switched off in it. Apply it with your site. **`rpId` can never change afterwards:** another one makes every passkey useless, so take your registrable domain (`example.in`), not a host under it.

```ts
const site = { rpId: "example.in", name: "Example" };
await KeycloakCustomerIdentity.applyCustomerRealm({
  /* … */ spec: { ...spec, factors: { ...site, origins: ["https://app.example.in"] } },
});
const identity = new KeycloakCustomerIdentity({
  /* … */ factorSite: site,
  factors: await readCustomerFactors((key) => settings.get(key)), // int.identity.customer.factors.enabled
  mayConfirmFactorReset: ({ tenantId, byUserId, forUserId }) => isOwnerOrAdmin(/* … */),
  secondLoginOf: ({ tenantId, userId }) => yourCopyOfTheSecondLogin(/* … */), // if you use second logins
});
```

3. Give the sender the notices: `notifyOtpSender({ …, factorNoticeClasses: { sms: "…", email: "…" } })`, with templates for each `event` of `CUSTOMER_FACTOR_EVENTS`. The variable `opensAt` is filled for
   `factor_reset_confirmed` only. Without notices no factor can be added.

**In the browser** (JSON in, JSON out; no library needed):

```ts
const create = async (o) =>
  (
    await navigator.credentials.create({
      publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(o),
    })
  ).toJSON();
const get = async (o) =>
  (
    await navigator.credentials.get({
      publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(o),
    })
  ).toJSON();
```

| The person wants to                     | Your API calls                                                                     | They need first                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| add a factor                            | `startAddFactor`, then `addFactor` (show `recoveryCode` once, and let it be saved) | a code at most 5 minutes old; once they have a factor, a factor of the same age |
| sign in with a passkey                  | `startPasskeySignIn`, then `signInWithPasskey`                                     | nothing; the passkey names the account                                          |
| confirm a step                          | `startFactorCheck`, then `confirmFactorCheck`                                      | a session                                                                       |
| see, remove, or renew the recovery code | `listFactors`, `removeFactor`, `newRecoveryCode`                                   | a fresh factor, to change anything                                              |
| get back in without factors             | `useRecoveryCode`                                                                  | a fresh code                                                                    |
| the same, without the recovery code     | `requestFactorReset`, then after the wait `finishFactorReset`                      | a fresh code each time, and a colleague's `confirmFactorReset` between them     |

**Rules to know:**

- **For a role** (`ORG_OWNER`, `ORG_ADMIN`, `ORG_CHECKER`) check `claims.mfa === true`. **For a step** call `assertCustomerStepUp(claims, { acr: "app", maxAgeSeconds: 300 })`; `app` accepts a passkey too,
  `passkey` only that. A refusal carries what to ask for (`customerStepUpChallenge`).
- **`mfa` is a code and a factor on one session,** the factor at most 12 hours old (`…factors.mfa_hours`). After a sign-in by passkey alone `mfa` is false: ask for a code as well (`startStepUp`).
- **`mfa` in the customer claims is now the platform's own.** What an identity provider writes there no longer passes through.
- **With a factor on the account,** changing a login, adding or removing a second login and proving an email address need a fresh factor first. Expect `IPB-SEC-001` with `required_acr: "app"` from those calls.
- **Read `noticed` and `signedOut`.** `false` means that an address was not told, or that another device was not signed out or the change not written down here: send your own notice, or call `signOutEverywhere`.
- **After a recovery the same browser goes on.** For seven days only the device that used the recovery code, or finished the reset, may add the first factor or move the login (`recovering` for any other). A reset is finished on the device on which it was asked (`reset_device`); whoever lost that one asks again. `reset_open_elsewhere` means that another device asked first: let the person cancel that request and ask again. Take the person straight to "add a factor".
- **Answer `mayConfirmFactorReset` with `true` only for an owner or administrator of the same organisation.** Their own factor must be older than the request. Show that person who asks, and tell them to speak with that person first. Staff cannot
  confirm for them; only for somebody who is alone in an organisation do two people of the platform (§7nb, #362).
- **Draw the app's QR code yourself** from `uri`. Never send it to a service that draws it, and never log it.
- Five wrong factors in a row lock the account's factors for an hour. The code to the login goes on working.
- `FakeCustomerIdentity` takes `factorSite` for your tests, and `appCode(secret)` gives the app's next code. It checks no signature.

## 7ms. A step-up through a customer's own provider (minor of `contracts`, `connectors`, `testing`; PR-LDC-86; R1-D-635)

Off by default. No migration, no setting. Keycloak only: on Zitadel `freshSignIn` is refused with `IPB-PORT-001` (`not_supported`).

1. **Name your levels** in the realm (`acr.loa.map`), as you do now, and apply the realm with the levels at which the realm's own factors are asked:

```ts
await KeycloakIdentity.applyRealm({
  /* … */ spec: {
    ...spec,
    identityBrokers: true,
    brokerSecondFactor: { oneTimeCode: 2, passkey: 3 }, // the numbers of your acr.loa.map
    apiClient: { ...spec.apiClient, requirePushedRequests: true }, // see step 3
  },
});
```

2. **Turn it on for a connection:** `upsertIdentityProvider({ …, protocol: "oidc", freshSignIn: true })`. The customer's provider must put `auth_time` into its ID token when it is asked for `max_age`. Try
   that with the customer first; without it every step-up is refused. A list of connections shows `freshSignIn: true` where it is on.
3. **Push the request** (`POST …/protocol/openid-connect/ext/par/request`) with `acr_values`, `max_age` and `kc_idp_hint`, and send the browser on with the `request_uri` only. In an ordinary request the
   person can take `max_age` out. With `requirePushedRequests: true` the client refuses every request that was not pushed, so turn it on after all your sign-ins push.
4. **Check the level (`acr`) and `assertRecentSignIn`**, and keep any check of the factor (`amr`). The level alone proves the step-up: after one, an ordinary sign-in in the same browser still has `amr: ["otp"]`
   and a new time, but not the level. `assertRecentSignIn` also refuses a time in the future, which Keycloak lets through.
5. **Count the time only for a sign-in in which you asked for an age.** Keep that with the request (its `state`). An ordinary sign-in can carry Keycloak's own time and proves nothing about the provider.

- A person who has no code or passkey in the realm stays at the first level and is offered no enrolment there. Let that person set one up with the realm's own sign-in first.
- What the provider says of its own second factor never counts.
- `freshSignIn` is as given in each `upsertIdentityProvider`: a later change that leaves it out turns it off, and the connection then gives no step-up.
- In a realm with `hardwarePasskeys`, `oneTimeCode` stays below 3, because level 3 is `aal3` there.
- `KeycloakLoginDriver.login` takes a third argument, `{ clientSecret, browser }`, which pushes the request, so your test can show what a person can change in the link.

## 7mr. A product's own look (minor of `brand`, `ui`; PR-LDC-76, 77, 78, 80 and 85; R1-D-633)

No migration, no setting. Without a look, a product looks exactly as before.

**The look.** Write one object and pass it wherever you passed your product's code:

```ts
import { themeCss, type ProductLook } from "@infrabyx/ui/tokens";

export const LOOK: ProductLook = {
  product: "LDC",
  colours: { light: { primary: "#123456" }, dark: { primary: "#9CC4F0" } }, // any of the four themes
  named: {
    seal: {
      colours: { light: "#7A2E2E", dark: "#F2B0B0", hc_light: "#5A1010", hc_dark: "#FFD0D0" },
      pairs: [{ as: "fg", with: "surface", kind: "text" }],
    },
  },
  fonts: { body: '"Your Sans", sans-serif' },
  shape: { "radius-md": "0.5rem" },
};
export const css = themeCss(LOOK); // --color-seal is in it
```

- What you leave out stays the platform's. A colour of your own needs all four themes and at least one pair.
- `themeCss` refuses a look with a pair that cannot be read, and names the pair. `contrastFailures(buildTheme(LOOK, theme))` gives the list for a test.
- Pass `looks: { LDC: LOOK }` to `BrandStudio` and `TenantBrandLayers`: customers' colours are then checked and previewed on your ground.
- A customer's own primary replaces yours and what is derived from it. Your named colours stay, so do not name a shade of your primary (a hover colour) if customers may set their own; use `--color-hover`.
- You may name the chart colours. Their contrast is checked; whether a colour-blind reader can tell the series apart is not, so test that yourself.

**New names in every sheet:** `--color-tint` (a pale ground of the accent), `--color-panel-current` and `--color-panel-line` (the current row and the lines in the panel).

**Side panel:** `<AppShell sidebarTone="panel">` gives the sidebar the panel's colours in every theme; `"panel-wide"` leaves the phone's drawer in the page's colours.

**Status without colour:** `data-ibx-chips="pattern"` on `<html>` gives each status its own pattern, also in print and in forced colours.

**Tabs:** `<PageTabs shown={6}>` keeps one line; the other pages are under "More", under their sections' names. The open page is always in the line, and the line opens there.

**Files that can go** (keep fonts, icons, logos and rules for your own parts):

| Product       | Can go, or shrink to the look                                                                                                                                                            |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LawDocsComply | `packages/design/src/tokens.ts` becomes the look; in `packages/design/css/ldc.css` the side panel's and the chips' rules go; `page-tabs.tsx` goes, and `lineOf` in `nav-tree.ts` with it |
| LawDocs       | `packages/look/src/tokens.ts` becomes the look, its colours read from `kit.ts`; the side panel's rules in `frame-css.ts` go. The scrim is not a plain colour and stays in your own CSS   |
| Udofin        | `packages/look/src/theme.ts` becomes the look, its extra colours under `named`. `tokens.ts` stays, because the mobile app reads it                                                       |

## 7mq. A setting that cannot be read is not "not set" (minor of `ai`, `cms`, `consent`, `contracts`, `feedback`, `notify`, `rules`, `trust`, `vidhi`; R1-D-631)

A security fix without a migration. Until now many places took the default when a setting could not be read. "Cannot be read" means: the read failed, the value is not of the setting's kind, or the settings
service left a stored value out. Only "nobody set it" and an unregistered key give the default now.

| Place                       | Setting                                                                                                            | Before                                                         | Now, when it cannot be read                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `vidhi` autonomy            | `vidhi.skill.{key}.autonomy_level`                                                                                 | no limit of the organisation (L4); a wrong value L2            | L0                                                                                                             |
| `vidhi` promotion           | `vidhi.autonomy.promotion_min_runs`, `.repromotion_cooldown_days`                                                  | the platform's minimum                                         | promotion refused                                                                                              |
| `vidhi` schedules           | `vidhi.sched.enabled`, `vidhi.skill.{key}.enabled`                                                                 | created and run                                                | not created; a run is skipped, and the skip does not count towards the pause                                   |
| `vidhi` schedules           | `vidhi.sched.max_skips`                                                                                            | 3                                                              | 3, logged: skipped runs do nothing either way                                                                  |
| `ai` stops                  | `ai.enabled`, `ai.kill.*`                                                                                          | the last value for ever; an unusable value counted as off      | on, once the last value is 30 seconds old. A Vidhi task waits (`IPB-UX-016`) and is not cancelled              |
| `ai` personal data          | `ai.scrub.patterns`                                                                                                | an unusable list was dropped                                   | run refused                                                                                                    |
| `vidhi` MCP client          | `vidhi.mcp.client_allowlist`                                                                                       | the platform's whole list                                      | no server                                                                                                      |
| `vidhi` MCP server          | `ai.mcp.server_enabled`                                                                                            | off                                                            | off, logged                                                                                                    |
| `vidhi` quality             | `vidhi.qa.min_reviews`, `.precision_floor`, `.recall_floor`                                                        | the platform's floor                                           | review refused                                                                                                 |
| `vidhi` quality             | `vidhi.qa.sample_rate`                                                                                             | 2 %                                                            | every task                                                                                                     |
| `vidhi` feedback            | `vidhi.feedback.enabled`                                                                                           | on                                                             | refused                                                                                                        |
| `vidhi` name                | `vidhi.brand.display_name`                                                                                         | default                                                        | default, logged (looks only)                                                                                   |
| `ai` limits                 | `ai.limits.user_runs_per_hour`, `.max_input_tokens`, `ai.guard.input_threshold.*`                                  | default                                                        | run refused                                                                                                    |
| `ai` cost                   | the four `ai.cost.*` caps                                                                                          | **no cap**                                                     | run refused                                                                                                    |
| `ai` output                 | `ai.guard.output_policy.*`                                                                                         | redact                                                         | refuse                                                                                                         |
| `ai` routing                | `ai.routing.policy.*`                                                                                              | default order of models                                        | run refused                                                                                                    |
| `ai` pictures               | `ai.image.enabled`                                                                                                 | on                                                             | off                                                                                                            |
| `ai` retention              | the days of `ai.run`                                                                                               | 180 days, so a longer term was not kept                        | sweep refused, nothing deleted                                                                                 |
| `notify` plan               | `ntf.org.routing`, `ntf.user.channels`, `ntf.quiet_hours`                                                          | the default channels and hours, without the person's opt-outs  | a mandatory message by its catalogue channels; any other in the app only, and refused if it has no in-app form |
| `notify` quiet hours        | `ntf.org.allow_quiet_hours_bypass`                                                                                 | passed over                                                    | not passed over                                                                                                |
| `notify` digest             | `ntf.user.digest_time`                                                                                             | default                                                        | default, logged                                                                                                |
| `notify` preferences        | `ntf.org.routing`                                                                                                  | saved without the organisation's rule                          | refused                                                                                                        |
| `notify` attachments        | on, and for confidential files                                                                                     | off                                                            | off, logged                                                                                                    |
| `notify` replies, coming in | `ntf.reply.enabled`, `.domain`                                                                                     | the reply was dropped                                          | the other messages of the call are taken, then the call throws, so that the mail is delivered again            |
| `notify` replies, going out | `ntf.reply.enabled`, `.domain`, `.token_days`                                                                      | no reply address                                               | no reply address, logged; the message goes out                                                                 |
| `trust` room                | `trust.tenant.view_roles`                                                                                          | default roles                                                  | refused                                                                                                        |
| `trust` room                | `trust.gating.nda_version`                                                                                         | "none is published"                                            | refused                                                                                                        |
| `trust` room                | `trust.request.ack_hours`, `.fulfil_days`                                                                          | default dates                                                  | request refused                                                                                                |
| `trust` mirror              | `trust.mirror.stale_minutes`                                                                                       | 60                                                             | shown as "as of"                                                                                               |
| `consent` rights            | `priv.requests.*_days`                                                                                             | refused with a `RangeError`; a left-out value gave the default | refused                                                                                                        |
| `cms` studio                | `cms.publish.legal_review_types`, `cms.soft_delete.restore_days`, `cms.review.stale_days`, `cms.preview.ttl_hours` | default                                                        | refused                                                                                                        |
| `cms` studio                | Mermaid diagrams                                                                                                   | off                                                            | off, logged                                                                                                    |
| `cms` media                 | re-encoding                                                                                                        | refused                                                        | refused, with the new code                                                                                     |
| `cms` policies              | `pol.notice_days`                                                                                                  | 30 days                                                        | check and status refused; the timer holds back the changes that need notice and goes on with the others        |
| `cms` policies              | `pol.review_cadence_months.{key}`                                                                                  | the template's                                                 | due now                                                                                                        |
| `feedback` score            | `fb.nps.interval_days`                                                                                             | 90 days                                                        | nobody is asked                                                                                                |
| `feedback` accessibility    | `a11y.feedback.ack_hours`, `.workaround_days`, `.fix_days`                                                         | default dates                                                  | the report goes in with the earliest dates: 1 hour, 1 day, 1 day                                               |
| `rules` parameters          | a parameter's setting with a stored value left out                                                                 | decided on the rest                                            | the parameter is invalid: no decision                                                                          |

- **An approval of an agent's action in the Work Inbox** now looks at the stops of `ai` too: with one on it is refused with `IPB-VID-022`, with an unreadable one with `IPB-UX-016`, and the request keeps
  waiting. Before, it ran until the sweep had cancelled the task (up to a minute). If your code calls `runtime.create` and then `start` or `callTool`, give what they throw to
  `runtime.dropUnread(ctx, taskId, e)`: it cancels the new task when a stop could not be read, and does nothing otherwise. Only for a task you just made, not for a later step or inside a mission's step runner.
- **New error `IPB-UX-016`, status 503:** "a setting could not be read". Try again; if it stays, put the stored value right. One log line for each key and minute (`"code":"IPB-UX-016"`, the key, and `used`:
  `refused`, `strict` or `default`) never holds the value or the tenant. **Alert on it.**
- **An entry of `vidhi.mcp.client_allowlist` that the platform changed** can make an organisation's own list unusable. It then has no MCP server until it saves its list again.
- **If you wrap `SettingsService`** (`{ get: … }`), pass `explain` too. With `get` alone, a stored value that is not usable still looks like "nobody set it".
- **With a settings reader of your own:** give `null` where nobody set a value, and throw only when you could not read. A reader that throws for "not set" now closes these places. Numbers must be numbers, not text.
- **In your own code** use the same rule: `readSetting(settings, ctx, key, { is: isNumber })` from `@infrabyx/contracts/setting-read` gives the value or `null` and throws otherwise; `readSettingOr` takes the
  side you name.

## 7mp. A list of checkers that shuts out every checker (minor of `config`, `contracts`, `hlp`, `tenancy`, `workflow`; OWNER-QUESTIONS #359; R1-D-630)

A security fix without a migration. If an organisation's `mc.checker_roles.<action>` named none of the roles that may check the action, the list was ignored and every default checker could approve.

- **Saving such a list is refused** with `IPB-UX-008`. The message names the roles that are possible.
- **Where one is stored, the action stops.** A request, a decision (a rejection too) and a delayed run are refused with `IPB-UX-011` and `meta.reason = "checker_list"`; `meta.possible` has the roles. The maker may
  withdraw the request. `ORG_ADMIN` and `ORG_OWNER` get one task for each action, with the help entry `hlp.approvals.checker_list`. If the timer gives up a run in the approver's name (`runDelayedAs`) before the list is corrected, a checker runs it afterwards, or it is cancelled.
- **Look for stored lists before you update**, because such an action stops with the update:

  ```sql
  select tenant_id, key, value from config.setting_value where key like 'mc.checker_roles.%';
  ```

- **The list for `settings.setting.change` itself** cannot be repaired by the organisation, because the repair needs that approval. Correct it before you update.
- **If you give `SettingsService` a wrapper in place of the approvals engine** (`{ request: … }`), pass `checkerListProblem` through as well. Without it the list is saved, the log says so, and it is only refused at the approval.
- **An observer of your own** may add `onCheckerListRefused`. `createWorkflow` already does. Write a ledger entry with what it writes, and return `false` when there was nothing to write.

## 7mo. One-time codes: one address over all workspaces, for every kind of code (`@infrabyx/connectors` minor; OWNER-QUESTIONS #357; R1-D-629)

A security fix without a migration and without a change of your code.

| Code                                                                                           | Codes in ten minutes, over all workspaces        |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| To the login of an account: sign-in, step-up, a change of logins                               | 30; a device the customer knows is never refused |
| To an address somebody names: contact check, new or second login, e-mail address, all together | 10                                               |

- **A refusal says nothing about the address.** It is the same with an account, without one, and with accounts in other workspaces.
- **A store of your own:** `context("tnt_platform")` must answer, because the count is kept there. Without it no code is sent, not even to a known device.
- **The retention job must run for `tnt_platform` too**, as it does since §7ml.
- While old and new processes run side by side, the old ones do not count.

## 7mn. Delayed actions of the platform's own tenant (`@infrabyx/tenancy` and `@infrabyx/workflow` minor; PR-EQ-056; R1-D-628)

Every product is affected that has a delayed approval in the platform's own tenant (`tnt_platform`): a change of a setting of the tier PLATFORM, PLAN or BRAND, the publication of a rule set or parameter
schedule of the platform's, or an action of your own that platform staff approve with a waiting time. Until now the timer tried it five times and reported it as failed.

- **Migration `tenancy` 0050 before the new version starts.** No change in your code if you use `createWorkflow` or `ApprovalWorkflow`.
- **It runs in platform scope only if every approval was given in platform scope.** An action approved before the migration, and one already reported as failed, is run by a person as before:
  `approvals.execute(ctx, id)` in a platform context.
- **Your executor** gets the timer as principal (`svc_workflow_timers`, role `SVC_WORKFLOW`) with `tx.ctx.scope === "platform"`. It and its observers may read with `tx` and with `tx.ctx` itself while the run
  goes on. Wait for everything you start. A copy of the context (`{ ...tx.ctx }`), one kept for later, and code that asks for a `PLT_*` role are refused.
- **After a restore that writes the rows anew** the waiting platform actions are run by a person.
- **A timer of your own** calls `approvals.executeDue(ctx, id, { kind: "timer", ref })` in place of `execute`. Remove any platform role or scope you gave to the timer as a work-around.

## 7mm. An approval rule that cannot be read refuses (`@infrabyx/workflow` minor; PR-EQ-054 (2); R1-D-627)

A security fix without a migration. `settingsApprovalPolicy`, and `createWorkflow` with `settings`, no longer use the platform's rule when a tenant's `mc.*` setting or `ux.bulk.confirm_threshold` cannot be
read: the request, the decision or the bulk decision fails with the error of the read. Try again when the database answers. A stored value that is not usable refuses in the same way: put the setting right.

- **With `SettingsService`** nothing changes in your code.
- **With a reader of your own:** `get` must give `null` where nobody set a value. A reader that throws for that now blocks every approval; only IPB-UX-007 (an unregistered key) still counts as "not set".
  Give `explain` too if you have it.
- **A delayed action that failed for this reason** is reported to `ORG_ADMIN`. One failing timer no longer keeps the timers of other tenants waiting.

## 7ml. One-time codes: tries at the same moment, and one address in all workspaces (`@infrabyx/connectors` minor; PR-LD-30; R1-D-626)

A security fix; nothing is switched on and there is no migration.

- **Every one-time code** (contact verification, customer sign-in, step-up, login change, second login, e-mail): a try counts as a wrong one when it is admitted, and the right code takes it back. Limits,
  errors and calls are the same. When the identity provider does not answer, the try is not held against the customer; the ledger then says `identity.customer.challenge.unanswered`.
- **`ContactVerification`** also counts the codes to one address over all workspaces: ten in ten minutes, the same setting as inside a workspace. The refusal is the usual IPB-SEC-019 (`max_sends`) with
  `retryAfterSeconds`.
- **Your `context` function of `PgCustomerAuthStore` is now also called with the platform's tenant** (`PLATFORM_TENANT_ID`) when you use `ContactVerification`. It must answer for the tenant it is given; one
  that always answers with the current workspace makes every `start` fail (42501). Give a neutral service principal and no trace id there, because the platform's ledger keeps them. The retention job covers
  these rows when it runs for the platform's tenant, as `TenantSweep` does.
- **A store of your own** (`CustomerAuthStore`): count the failure in `attempt` and take it back in `settle(…, true)`. The new `unanswered` is optional; without it a try that nobody answered stays counted.

## 7mk. An approval request altered in the database (`@infrabyx/tenancy` minor; PR-LD-33; R1-D-625)

A security fix; nothing is switched on. The engine now compares the payload of a request with the digest that was taken when it was made: when it is approved, and again before it runs, for every way to
run it (`decide`, `execute`, the timers, `consumeIn`, a mandate). Before, it did so for sealed payloads only.

- **What you see:** `ApprovalAlteredError` (`status` 409, a kind of `ConflictError`), and `approvals.request.altered` in the ledger (not for `consumeIn` or inside `kernel.ambient`, where your own transaction rolls back: record it yourself there). Reject or cancel the request and look into who changed it.
- **Migration `tenancy` 0049:** the ids, `action`, `risk_class`, `payload_digest`, `payload_class`, the maker, `required_checkers`, `levels`, `delay_minutes` and `financial` of a request can no longer be updated (42501); `summary` and `diff` can only be emptied. A product that updates one of them must stop; so must a test of yours that does it by hand.
- **Open requests:** they go on as they are. The one exception is a payload that held an object with its own `toJSON` other than a date, for example a `URL`: raise it again.

## 7mj. A mailbox as an intake (`@infrabyx/notify`, `@infrabyx/connectors`, `@infrabyx/contracts` minors; PR-OH-38; ADR-0021; R1-D-621)

Mail that people write to an address of yours becomes whatever you make of it: a ticket, a task, a document. The platform reads the mailbox, checks each message and hands it to you once. It is off, and
no real mailbox may be connected before the owner agrees. Migration `notify` 0013.

```ts
import { ImapMailboxReader } from "@infrabyx/connectors/mailbox";
import { MailboxIntake } from "@infrabyx/notify";

const intake = new MailboxIntake({ kernel, audit, storage, av });
await intake.run(ctx, {
  mailbox: "support", // your own name for it; never change it
  port: new ImapMailboxReader({ enabled, allowHosts, mailbox, secrets }),
  since: "2027-01-01T00:00:00Z",
  authServer: "mx.your-provider.example",
  take: async (tx, m) => createTicket(tx, m),
  setAside: async (tx, m) => tellAPerson(tx, m),
});
```

- **Run it from a job**, every few minutes, and again at once while the answer says `more`. Two at the same time do no harm. When `run` throws, let the job fail and show it: the mailbox cannot be read,
  or your `take` has failed.
- **`take` works in the transaction it is given.** Write only through `tx`, and send nothing from inside: put it into the outbox. If it throws, nothing has happened and the message comes again. After
  five tries over at least an hour the message is set aside, so that one message cannot block the others.
- **`setAside` must reach a person.** It gets each message that nobody else will see: too large (over 10 MB), not readable, or failed. The message stays in the mailbox; the person finds it by the time
  it came.
- **A sender's address proves nothing.** Anybody can write any address. Act on who the sender is only when `auth?.dmarc === "pass"`. `auth` is null when nothing is known, for example when you leave out
  `authServer`. Name it only when your mail server writes its own `Authentication-Results` at the top of every message; send yourself a message and look.
- **Use an attachment only when its state is `RELEASED`.**
- **Do not answer a message that is `automatic`**, or two machines write to each other for ever.
- **The text is a stranger's.** Show it as text, never as HTML, and give it to an agent only as a data block (IPB-03-34).
- **The mailbox:** a folder of its own for this purpose, an account that can read only that mailbox, and its password in SECRETS. The host goes on `int.mailbox.imap.allow_hosts` with `residency: "IN"`.
  Only TLS on its own port (993) is supported, and only a password: a provider that takes nothing but OAuth, such as Microsoft 365, needs its own adapter. The adapter cannot mark, move or delete; what
  happens to old mail is decided at the provider.
- **For tests:** `FakeMailbox` from `@infrabyx/testing`: `deliver(raw, at)`.

## 7mf. Who drafts a notice, and what is required in each notice set (`@infrabyx/consent` minor; PR-EQ-053, PR-OH-30; R1-D-613)

```ts
const consents = new PurposeConsents({ …, noticeMakerRoles: ["ORG_DPO"] });
await consents.draftNoticeSet(officer, {
  code: "party", language: "en-IN", general,
  items: [
    { ...caseItem, requiredFor: "case" }, // required for a party
    { ...newsItem, requiredFor: null }, // optional here, whatever the purpose says
  ],
});
```

- **`noticeMakerRoles`** names roles of yours that may draft notices and notice sets, beside `ORG_OWNER`, `ORG_ADMIN` and `ORG_MAKER`. They only draft. Nobody approves their own draft, so with `legalApproval` a data protection officer who drafts needs a second officer to approve `as: "dpo"`, or somebody else drafts.
- **`requiredFor` on an item** counts for that set only: your own code when the item is required, `null` when it is optional. Without it the purpose's own `requiredFor` counts, as before. The approvers see it, and the set's hash covers it.
- Show an item as required only when `requiredFor` is not `null`. DPDP Act, 2023, s. 6(1) limits consent to the data that the purpose needs: ask counsel before you make a consent a condition [VERIFY: counsel].
- **Adopt:** no migration. Published sets do not change; draft a new version to use this. EquatorCl: `privacy.notice_sets` and the rule that only an administrator drafts can then go. Operations Hub: name `PLT_DPO`, and remove the work-around that adds `ORG_MAKER` for the call.

## 7ln. The client's address in an app without a database (`@infrabyx/tenancy` minor; PR-EQ-045)

`import { clientAddress, clientLimitKey } from "@infrabyx/tenancy/client-address"` loads no PostgreSQL driver. The names at
`@infrabyx/tenancy` stay.

## 7ll. Publishing rules: your own check, platform checkers, dates ahead and full answers (`@infrabyx/rules` minor; PR-EQ-043; R1-D-591)

No migration. Nothing changes until you use a part, except that a second version may now wait for its date.

- **Your own check:** `new RulesService({ publishCheck: async (tx, v) => { … } })` runs in the publishing transaction, for rule
  sets (`v.kind === "ruleset"`) and schedules. Read your own tables through `tx` and throw to refuse. Nothing is published
  then, and the approval can be run again once the cause is gone. Do not call outside services in it.
- **Platform checkers:** `publishPlatformCheckerRoles: ["PLT_LEGAL_REVIEWER"]` replaces the security officer and the super
  administrator for publications in a platform context. Name every role that may check.
- **Several versions waiting:** publish each with a later `effectiveFrom` than the last one. An earlier date, or none, is
  refused with `IPB-RULE-003`. `listRuleSets` and `listSchedules` give all of them in `scheduled`, the next one first.
  `scheduledVersion` is the next one to come into force.
- **A draft's answers:** `simulate(ctx, { ruleSetId, version }, inputs, { answers: true })` adds `answers`, one for each input
  in the same order: outcome, outputs, matched rows and reason. They are not stored; keep them yourself if you need them.

## 7lk. Notification templates: drafts, link variables, the logo and SMS by language (`@infrabyx/notify` minor; PR-EQ-040; R1-D-590)

**Migration `notify` 0012**, a new table: run it before the code that saves drafts.

- **Drafts:** `store.saveDraft(ctx, change, { revision })` keeps an unfinished template (0 for a new one) and returns
  `findings`, what a proposal would be refused for. `draft`, `drafts` and `discardDraft` read and remove it.
  `proposeDraft(ctx, approvals, key, revision)` sends it to the checker with every usual check. A revision that is not the
  latest is refused.
- **A link from a variable:** write `<a href="{{link}}">`, with nothing else in the attribute. Name the hosts in **both**
  places: `lint: { linkHosts }` of `TenantTemplateStore`, and `emailTemplates: { linkHosts }` of `NotifyService`. Without them
  such a template is refused. A value that is not an https address on those hosts fails the delivery
  (`template_link_refused`). **Links written out in a template are now checked against the same hosts at delivery, once you
  name them in `NotifyService`:** check your tenants' active templates first.
- **The brand's logo:** `<img src="{{brand_logo}}" alt="Your brand">`. Give `lint: { brandLogo: true }` to the store and
  `emailTemplates: { logo: async (ctx) => ({ url }) }` to the service; the address is public and https. Return `null` for a
  tenant with no logo: the alt text takes its place.
- **SMS by language:** in the class, `templates.sms.by_locale: { hi: { dlt_template_id, vars } }`. The recipient's locale is
  used, then its language, then the class's own template. Leave `vars` out to keep the class's order. The sender and the DLT
  entity stay the same.

## 7lj. Frame, text size, settings, confirmations and navigation parts (`@infrabyx/ui` minor; PR-EQ-036, 037, 038, 042, 048; R1-D-589)

No migration. Each part is optional. **Two things change for everybody:** the scrim behind dialogs, drawers and sheets is now
dark in every theme, and menus in a compact header stay on the screen. Link the new token stylesheet with the new
`styles.css`; it carries `--scrim`.

**Frame**

- `TopBarPanel`: a button in the top bar that opens a list. A row has `href`, or `post: { name, value }` sent to the panel's
  `action`; `chip` takes a `StatusChip`. Pass `csrf`.
- `TabBar more={{ label?, icon?, skipTarget? }}` opens the sidebar drawer and counts towards the five entries. Set
  `skipTarget` when the page has no `SidebarMenuButton`. `AppShell drawerFrom="bottom"` brings the drawer up as a sheet.

**Text size:** put `{...textScaleAttribute(textScaleFrom(stored))}` on `<html>` (100, 125, 150, 175, 200). Store the choice
yourself. Measure in `rem`, not `px`, in your own styles, or they will not follow.

**Forms**

- `Button form="…"` posts a form it stands outside of. `OptionCardGroup` options take `picture` (decorative).
- `SwitchField` is a checkbox drawn as a switch, saved with its form. `SwitchForm` posts the other state at once (`name` =
  `on` or `off`). Both say "On" or "Off"; pass `onLabel` and `offLabel` for your own words. Not for consent.

**Settings home**

- `SettingsSection` takes `icon` and `state` ("2 changes wait for a checker").
- `attention={{ items: [{ id, title, note?, who, href }] }}` lists named matters with who must act. The four counts are now
  optional.
- `SettingsCustomisePage` is "Customise this page" on its own page; link to it with `customise={{ href }}`. It posts the same
  `intent` values.

**Confirmations and bulk actions**

- `ConfirmDialog typeWord={{ word }}`: the browser refuses the post without the word, with or without script. **Check it again
  on your server:** `confirmWordMatches(word, form.get(CONFIRM_WORD_FIELD))`, and render the dialog with `typeWord.error` if
  it is wrong.
- `BulkActionBar actions={[{ value, label, consequence?, disabledReason? }]}`. The reason is for the reader; your server still
  decides who may act.
- `DialogKeys` is exported, for a dialog of your own that is rendered open by the server.

**Navigation:** `newTab: true` on an entry opens another website in a new tab, with a mark and "(opens in a new tab)".

## 7li. A tenant's typeface, portal name and PNG logo; drafts and withdrawal (`@infrabyx/brand` minor; migration `brand` 0004; PR-EQ-033, PR-EQ-034, PR-EQ-047; R1-D-588)

Run migration `brand` 0004 first. All of it is off until you offer it, and goes through the same second-person approval as the
logo.

```ts
const layers = new TenantBrandLayers({
  // …as before
  media, // needed for a PNG logo
  typefaces: [{ id: "plain", label: "Plain", sans: "'Plain Sans', sans-serif" }],
  bannedPortalNames: ["example group"],
});
```

- **Typeface:** the tenant sends the `id` (`typeface`). Host the font files yourself. `resolveForTenant` puts the stack in
  `body.tokens.font` and returns `typeface`.
- **Portal name:** `portal_name`, at most 60 characters. Show `portalName ?? body.app_name`. `portalNameProblem(name, yourWords)`
  gives the reason for the form. The platform's own words (`PORTAL_NAME_BANNED`) always apply.
- **PNG logo:** `uploadPng(ctx, bytes)` then `logo_png: { light, dark? }`, instead of `logo`. At most 2 MB, at least 48 pixels
  each way, stored at most 1,280 wide. **Show `logoPng` when it is set**; `body.logo` is then the pack's.
- **Draft:** `saveDraft(ctx, body, { revision })` (0 for a new one) keeps it and returns the `problem` a proposal would meet;
  `draft`, `discardDraft`, `proposeDraft`. One for each tenant.
- **Withdraw:** `withdraw(ctx, version)`, by the person who proposed it, while it waits.
- **No e-mail:** the `sendsNoEmail` hook of `BrandStudio` lets the **default** pack go out without an e-mail identity.
- `events` may now hold `tenant_typeface_dropped` and `tenant_portal_name_dropped`: the value is no longer on your list and is
  not served.

## 7lg. A third density, "spacious" (`@infrabyx/ui` and `@infrabyx/config` minor; PR-EQ-032; R1-D-586)

For people who need bigger targets. If you do not offer it, nothing on your screens changes.

1. **Run `config` 0013** (`infrabyx-migrate`) before the new version starts. It lets a saved table layout be `spacious`.
2. **Offer it:** build your registry with
   `new SettingsRegistry(withSpaciousDensity([...defaultRegistry.all(), ...ownDefs]))` (`@infrabyx/config/settings`).
   Without this, `ux.density` refuses `spacious`, as before.
3. **Apply it:** `data-density="spacious"` on `<html>`, from `ux.density`, as for `compact`.
4. **Tables:** `DataTable`, `DataGrid` and `VirtualTable` take `density="spacious"`. `DensityToggle` shows it when you pass
   `spaciousHref`, and `ColumnChooser` when you pass `offerSpacious`.

|                    | Compact             | Comfortable         | Spacious             |
| ------------------ | ------------------- | ------------------- | -------------------- |
| Table and list row | 36 px               | 44 px               | 56 px                |
| Button and field   | 36 px (44 on touch) | 44 px               | 52 px, also on touch |
| Smallest target    | 24 px (44 on touch) | 24 px (44 on touch) | 44 px                |

The text keeps its size at every density. The Hindi label ("खुला") is a draft until your translation review.

## 7lf. Settings and approvals (`@infrabyx/config` and `@infrabyx/workflow` minor; PR-EQ-039, 041 and 046; R1-D-585)

Nothing changes for you until you use these, except the first point.

- **A request that ends without being applied (PR-EQ-041):** if you pass your `SettingsService` to `createWorkflow` as
  `settings`, a refused or expired request now closes its waiting setting version as REJECTED, and a cancelled one as
  WITHDRAWN, in the same transaction. If you call `rejectRequest` yourself, you may remove the call; a second call does
  nothing.
- **Your own waiting records:** pass `onClosed(tx, request, outcome)` to `createWorkflow`. It runs in the closing
  transaction with `rejected`, `cancelled` or `expired`. If it throws, the request does not close; an expiry is then tried
  again by its timer, five times in all. On an expiry `tx.ctx` is the platform's workflow service in the tenant, not a
  person.
- **PLATFORM, PLAN and BRAND values:** the expiry timer may not change them. Call
  `settings.closeRequest(tx, requestId, "expired")` in a platform context.
- **Other roles for a tier (PR-EQ-039):** `changeAt` on a setting you register, for example
  `changeAt: { UNIT: ["YOUR_UNIT_HEAD"] }`. At that tier the list **replaces** `change`, so name every role that should
  still change it there. A UNIT or BRANCH value stays limited to the person's own units or branches, and maker-checker,
  `tighten` and the floor apply as before. Such a role reads the history of its own unit or branch only. A wrong list
  stops your service at start-up.
- **A person's own value in your transaction (PR-EQ-046):** `settings.setIn(tx, key, { tier: "USER", scopeId: userId },
value)`, for the signed-in person only and for keys with `self`.
- **Back to the inherited value:** `setIn(tx, key, target, null)`, at USER, UNIT or TENANT. Where a key needs a checker,
  removing a value needs one too.

## 7le. A date typed in part is never posted as empty (`@infrabyx/ui` minor; PR-EQ-035; R1-D-584)

**The defect:** outside `ValidatedForm`, a `BusinessDatePicker` with a date typed in part posted an empty value and said
nothing. The picker now stops the post of **any** form it is in, shows its error and takes the focus. You change nothing.

- **A plain form:** as with the browser's own check, your `submit` handlers do not run. The picker also stops an empty
  required date and a date out of range, which your server already refuses.
- **A `noValidate` form:** you have said that you check it yourself. The post is prevented, and your handler still runs. If
  your handler posts by script, test `event.defaultPrevented` or call `checkFields` first.
- **"Back":** a button with `formNoValidate` posts without the check, as before (PR-OH-27).
- **Not stopped:** `form.submit()` from a script, which the browser never checks either. Use `form.requestSubmit()`.

**A form with steps** can check one step with the function `ValidatedForm` uses:

```tsx
"use client";
import { checkFields } from "@infrabyx/ui/form";

const errors = checkFields(stepFieldset, { focus: true }); // [{ fieldId, message }], in the order of the page
if (errors.length === 0) nextStep();
```

It checks native controls, choice groups and date pickers under the element you give, and shows each error on its field.
Put the steps that are not open in a `<fieldset disabled>`: what is in it is not posted, so it is not checked, now also in
`ValidatedForm`.

## 7lo. Staff keys that came and went, and off only with a checker (`@infrabyx/config`, `@infrabyx/tenancy`, `@infrabyx/connectors`, `@infrabyx/contracts` minors; security; #347; R1-D-594)

- **Migrations:** `config` 0012 and `tenancy` 0048, before the new version starts.
- **Staff keys:** run `applyRealm` again for your staff realm. It turns on Keycloak's events of credentials added and removed and lets the
  adapter read them. `StaffKeys` then also announces a key that was added and removed between two runs. Nothing changes in your code.
  In a realm without the `staff` profile that holds platform staff, set `passkeyEvents: true`.
- **The notice:** `StaffKeyAdded` carries `removed_at` for a key that is gone again. Say so in the text of `staff.key_added`.
- **The result of `sync`** has three more fields: `unseen`, `eventsRead` and `eventGaps` (people whose events were read in part). Until the
  events are read, `staffAccessReadiness` gives the warning `key_events_off`; show its text as you do for the others.
- **How long:** 7 days, or `signInEventDays` where you set it. A realm that holds events already keeps its own
  period. Under 3 hours the events are not read, and the warning shows: set `signInEventDays`.
- **Settings where only switching off needs a checker** (`mcDeactivate`: `ai.kill.*`, `a11y.live_captions.enabled`,
  `trust.trust_centre.enabled` and your own): `false` now answers `status: "pending"` also where no value is stored, when the setting is on
  by its default, by a wider scope, by another role's value or by a version that is due. A new tenant's initial settings refuse such a
  `false` (`IPB-UX-008`): propose it once the tenant exists. A script or seed that stores such a `false` directly is refused by the database guard.
- **The guard's rules:** nothing to load again, if you ran `infrabyx-migrate --settings` after `config` 0011.

## 7mb. Transactions inside transactions, and how many connections a process opens (`@infrabyx/contracts`, `@infrabyx/tenancy`, `@infrabyx/audit`, `@infrabyx/connectors`, `@infrabyx/testing`; LDC-84; R1-D-609)

**The fault.** `SettingsService.get` opens a read of its own. A service that reads a setting, or calls another service, while its own transaction is open needs a second connection. When as many such requests as the pool is wide ran at once, each waited for the others for ever, and the process answered nobody until it was restarted. Every release before this one has it. It holds for every product.

**What to do.** Install the release. No service, setting or migration changes. Remove a shim of your own (`LdcKernel`, `NestedPools`) and give `PgKernel` the `pg.Pool` itself: a wrapper that only has `connect` cannot be opened a second time, so it gets no reserve, only the time limit below. A pool class of your own with other constructor arguments does not either, and the log says so (`no_reserve`).

**What changed.** A transaction opened inside another takes its connection from a reserve, one reserve for each level of nesting. What each read sees is unchanged: its own transaction, not the open one. The rate limiter, the security events and the Tally gateway open transactions of their own and follow the same rule.

**How many connections one process can open**, for each `pg.Pool`:

| Your code                                            | Connections at most                    | With `max: 10` |
| ---------------------------------------------------- | -------------------------------------- | -------------- |
| never opens a transaction inside another             | `max`                                  | 10             |
| one inside another (a setting read in a transaction) | `max` + a quarter of `max`, rounded up | 13             |
| two inside another                                   | `max` + two quarters                   | 16             |
| the limit, eight inside another                      | `max` + eight quarters                 | 34             |

- A reserve is opened only when it is first used, has the pool's own options and listeners, closes its idle connections, and ends with `pool.end()`.
- Multiply by your processes (api, worker, console) and replicas, add the job queue's own pool, and keep the sum below PostgreSQL's `max_connections`. `connectionsOf(max, levels)` from `@infrabyx/contracts/db-pool` does the sum for one pool.
- Another size: `new PgKernel({ pool, connections: { nestedMax: 2, connectTimeoutMs: 10_000 } })`. A smaller reserve is never a deadlock, only a longer queue. A transaction on a second pool, such as the sealed store's, counts as nested too and uses that pool's reserve.
- More than eight levels is a loop in the code and is refused.

**No wait is for ever.** After `connectTimeoutMs` (the pool's `connectionTimeoutMillis`, or 30 seconds where it has none) the call fails with `IPB-DB-003` (HTTP 503, `meta.reason` `timeout` or `too_deep`). `OtelObservability` counts `db_pool_problem_total` (`kind`, `nesting`) with nothing to wire, and an error line always goes to the process's standard error as well as to `OtelObservability`'s log. Set an alert on the counter. Before, a request could queue longer than 30 seconds and still succeed; a batch that starts far more transactions at once than the pool is wide should set a longer time or start fewer.

**Your own `pool.connect()` and `pool.query()`** do not follow the rule. Inside a transaction use the transaction, or take the connection with `leaseConnection(pool)` from `@infrabyx/contracts/db-pool`: `lease.client`, `lease.run(fn)` around code that may open more, `lease.release()`. One case remains that only the time limit ends: a transaction that waits for work started by another request, such as a shared cache being filled.

**Test it in your own repository**, on the pool your server uses:

```ts
for (const c of nestedTransactionContractCases({
  poolMax: 10,
  ctx,
  nested: () => settings.get(ctx, "ux.density"),
}))
  it(c.name, () => c.run(kernel), 30_000);
```

## 7lh. What people ask about their own data (`@infrabyx/consent`, `@infrabyx/contracts`, `@infrabyx/config`, `@infrabyx/hlp` minors; migration `consent` 0009; PR-EQ-026 (1), #345; R1-D-587)

`RightsRequests` is one register and one desk for access, correction, erasure, nomination and grievance requests (DPDP Act
2023, ss. 11 to 14). Run migration `consent` 0009 first. Nothing changes until you build it. **It never deletes, corrects or
sends anything.**

```ts
const rights = new RightsRequests({
  kernel,
  audit,
  inbox, // InboxService
  timers, // WorkflowTimers
  kms,
  outbox,
  settings,
  product: "EQR",
  deskRoles: ["ORG_DPO"],
  assertStepUp: (ctx) => mySession.assertRecentSignIn(ctx),
  erasure: (tx, ref) => myErasures.find(tx, ref), // { personRef, approvedBy, completedAt } or null
  parts: [
    { key: "profile", load: (tx, personRef) => profileOf(tx, personRef) },
    { key: "case.notes", review: true, load: (tx, personRef) => notesAbout(tx, personRef) },
  ],
});
```

- **The person:** `receive`, `mine`, `mineOne`, `answer`, `withdraw`, `summary`. A second request of a kind joins the open one.
- **The desk:** `queue`, `detail`, `preview`, `ask`, `reply`. Pass the `version` you read; a `ConflictError` means read again.
- **Two dates:** `priv.requests.answer_days` (30) and `priv.requests.outer_days` (90, can only be shortened). The first stands
  still while a question waits for the person. Reminders come 7 days before the first and 5 days before the second.
- **An erasure** is closed as done only with `erasureRef`: your own erasure of that person, carried out since they asked, approved by at least
  one person who is not the caller. Whoever approved it cannot close the request, and the database checks this too.
- **No data protection officer:** the reminders go to every `ORG_OWNER`, and say that one must be appointed. By default the
  platform reads the memberships and named functions; name `deskAppointed` if your roles live elsewhere.
- **The summary:** open to the person for seven days after the reply, after a step-up. A part with `review` is held back until
  you name it in `releaseParts`. `complete` is false when a part failed or is held, no part is registered, or the request was partly fulfilled: say so on the screen. Not offered to somebody
  who signed in with a one-time code only (`codeOnly`).
- **Staff who are also customers under another reference:** name `isSelf`, or they could answer their own request.
- **Moving your own register over:** `importOpen` as a service principal, with your row's id as `sourceRef`. Every date stays
  as it was, and a repeat changes nothing. Then make your old tables read only.
- Closed requests are kept as long as the consent ledger.

## 7ld. A level decided by one entity's officer, and a delayed approval in its approver's name (`@infrabyx/tenancy`, `@infrabyx/workflow`, `@infrabyx/contracts`, `@infrabyx/notify`, `@infrabyx/config` minors; migrations `tenancy` 0046, 0047; PR-OH-22, PR-OH-24; R1-D-582, R1-D-583)

Run migrations `tenancy` 0046 and 0047 first. Both parts are off until you name them, and only when **every** process runs the new
version. A request may now have up to **ten** levels.

**One entity's officer decides a level.** Name the entity on the level:

```ts
await approvals.request(tx, {
  action: "ops.transfer.approve",
  riskClass: "R3",
  payload,
  levels: [
    { checkerRoles: ["FN:FINANCE_HEAD"], entityRef: "ent_a" },
    { checkerRoles: ["FN:FINANCE_HEAD"], entityRef: "ent_b" },
  ],
});
```

- `checkerRoles` holds functions only, and the action's `checkerRoles` must include level 1's. `entityRef` is the reference
  you gave `TenantFunctions.assign`. **The function must be assigned per entity:** a person who holds it for the whole tenant
  is refused, and so is another entity's officer.
- The platform reads the assignment itself, in the deciding transaction and again in the database. What your context
  says (`FN:…` roles, `entityId`) is ignored at such a level. The checker needs an active `tenancy.user` row.
- The item in the Work Inbox and the `approval.requested` notice go to that entity's officers **by user id**, so your
  `principal.id` must be the user id (a token with `uid`). If nobody holds the function, `ORG_ADMIN` is told. If you send
  the notices yourself, use `engine.checkerPeopleNow(tx, request)`.

**A delayed approval runs in its approver's name.** Today the timer's service runs it. To change that for an action:

```ts
createWorkflow({
  // The person's status and roles NOW, from the source you sign people in with.
  approverNow: async (tx, userId) => directory.statusOf(userId),
});
approvals.register("ops.limit.raise", {
  checkerRoles: ["OH_CFO"],
  delayMinutes: 60,
  runDelayedAs: "approver",
  // Optional: the units and branches your executor's row rules need. Nothing else is used.
  approverScope: async (tx, { userId }) => ({ branchIds: await branchesOf(tx, userId) }),
  execute,
});
```

- **Give `approverNow` a true source.** The platform does not keep `tenancy.membership.roles` in step with your identity
  provider. `memberStatus` is right only if you keep that table yourself. The same check is made at the approval, so
  a wrong source is refused there and not after the delay.
- When the delay is over the person must be active, a member, still hold what the last level asks for, and not be the
  maker. The executor then runs in their context, under their row rules. The ledger names them and the timer.
- **If a check fails, nothing runs and nothing will run by itself later**, even if the person is reinstated. The scheduled
  action shows `failed`, the request stays `approved` with `runStoppedAt` and `runStopReason`, and the checkers get an
  item. A person who may check it (not the maker) then calls `workflow.executeScheduled`, or it is cancelled as today.
- For such a request `execute` and `consumeIn` refuse a service. If you run delayed requests yourself, without
  `createWorkflow`, call `executeAsApprover` with the timers' service context.
- **Fixed for every action:** a `ConflictError` thrown by your executor used to be taken for "already done", so the action
  stayed scheduled and nobody was told. It is now retried and, after five attempts, reported to the checkers.

## 7lc. Linking a login whose account nobody ever used (`@infrabyx/connectors` minor; migration `connectors` 0020; #340 (2); R1-D-581)

Someone types their email address once at sign-in and never enters the code. That opened an empty account, and until now the
address could not be added as a second login (`login_taken`, §7ko). It can be, if you say how to check your own records:

```ts
new KeycloakCustomerIdentity({
  ...options,
  secondLogin,
  // True only when NO table of yours names this account. In doubt, answer false.
  holdsNoRecord: async ({ tenantId, userId }) => !(await anyRecordOf(tenantId, userId)),
});
```

- **Adopt:** run migration `connectors` 0020 first, then pass `holdsNoRecord`. Without it nothing changes.
- **What happens:** after both codes were right, the platform closes that account and links the login. It does so only if the account
  was opened after you adopted this, nobody ever finished a sign-in to it, Keycloak shows nothing on it, and your function answers
  `true`. In every other case the answer is still `login_taken`, and nothing is merged.
- **Accounts opened before you adopted this** count as used, because nothing proves the opposite.
- **Look everywhere:** invitations, cases, consents, messages and drafts that name the account. While your function runs, nobody can
  sign in to the account, so answer within a few seconds.

## 7lm. Security: text that tenants write is checked as a browser reads it (`@infrabyx/notify`, `brand`, `testing`; R1-D-592)

**Migration `notify` 0011 runs before the new version starts.** No code change is needed.

- **Emails (`TenantTemplateStore`).** A tenant's HTML template that hides something behind unusual spaces or character
  references is refused. The check runs when a template is proposed, when it is approved and at every delivery, so an approved
  template that fails stops sending until a corrected version is approved. After the update, run each HTML template you
  seed or test with through `lintEmailTemplate`, and look at the links and images of any it refuses.
- **It never stops in silence.** The person who proposed the template and the role `ORG_ADMIN` each get a critical Work Inbox
  item (action hint `correct_template`, link `/notifications/templates/<id>`), again after a day while it still fails. Pass
  `humanQueue` to `NotifyService` for this; without it the owner gets an in-app message instead. The ledger holds
  `notify.template.refused` with the reason. The same holds for an SMS or WhatsApp template that is no longer registered. A resolver of your own may name `source: { templateId, ownerId }`.
- **Logos (`sanitiseSvg`).** Styles that load a file through a CSS escape, a word split by a comment or an element, `image-set`,
  `@font-face` or similar are removed. Clean the logos you already store once more: `sanitiseSvg(stored)` must report nothing.
- **Your own fields.** Run `markupCorpusCases("html")` or `("svg")` from `@infrabyx/testing` against every place of yours where a
  customer may enter such text: `for (const c of markupCorpusCases("html")) it(c.name, () => c.run(clean))`, where `clean`
  returns what you would store or show, or `null` when you refuse it.

## 7lb. Emergency access with a passkey, new staff keys, and removing a guarded setting (`@infrabyx/tenancy`, `@infrabyx/config`, `@infrabyx/contracts`, `@infrabyx/connectors`, `@infrabyx/notify`, `@infrabyx/hlp` minors; security; #338 (3), #342, #343; R1-D-575, R1-D-578, R1-D-579)

**Change your code if you use `BreakGlass`.** `request` and `approve` now take the caller's verified claims as the second argument, as
`StaffElevation` does, and refuse without a hardware passkey used in the last five minutes. `outbox` is required. Your typecheck
points at each call.

```ts
const keys = new StaffKeys({ kernel, audit, outbox, product: "EQ", identity }); // the staff realm's adapter
const bg = new BreakGlass({ kernel, audit, outbox, product: "EQ", keys });
// `claims` is what verifyToken returned after a sign-in with acr_values=aal3 (§7ky).
const g = await bg.request(ctx, claims, "Payments stopped, incident 17", 60, scope);
await bg.approve(officerCtx, officerClaims, g.id); // the DPO is told in the same transaction

await keys.sync(); // hourly, in your worker
const staff = new StaffElevation({ kernel, audit, outbox, product: "EQ", keys });

await warnStaffAccess(kernel, staffKeysContext(), (message, meta) => logger.warn(meta, message)); // at start-up
const { warnings } = await staffAccessReadiness(kernel, ctx); // in the admin area
```

- **Before you upgrade:** give at least two people a hardware passkey: one `PLT_SUPER_ADMIN`, and a second `PLT_SUPER_ADMIN` or a
  `PLT_SECURITY_OFFICER`. Two administrators are better, because elevation needs them. **Without this, nobody can use break-glass after
  the upgrade.** The security officer may still approve, never their own request.
- **The warning:** show each code of `warnings` in your admin area with its text from `STAFF_ACCESS_WARNINGS` (English and Hindi), in an
  `Alert`. Until `StaffKeys.sync` has run once the only answer is `keys_never_read`.
- **Two notices to send,** both mandatory: `BreakGlassGranted` to the `PLT_DPO` people with the class `staff.break_glass`, and
  `StaffKeyAdded` to its `recipient_ids` with `staff.key_added`. Write their email templates and the strings
  `ntf.staff.break_glass.title` and `ntf.staff.key_added.title` in English and Hindi. The first run announces no key that was there already.
- **An elevation's approver** sees `requesterKeys`: when each key on that person's account was added. Show it beside the request. With
  `keys` set, nobody can ask while the identity provider does not answer.
- **Settings where only switching off needs a checker** (`mcDeactivate`): removing the stored `true` now needs a checker as well, when the
  value that takes over is not certainly on. Your screen gets `status: "pending"` there, as it does for switching off.
- **Migrations:** `tenancy` 0045 and `config` 0011. If you loaded the settings guard (§7kg), run `infrabyx-migrate --settings` again after
  0011; until then the database does not check a removal.

## 7la. Sanction lists by code and date, and screening again (`@infrabyx/contracts`, `@infrabyx/fakes`, `@infrabyx/testing`, `@infrabyx/connectors` minors; PR-EQ-024; R1-D-570)

```ts
const required = AML_LIST_CODES; // UNSC, OFAC, EU, UK, MHA_UAPA
const answer = await kyc.amlScreen({ name, kind: "individual" });
const { complete, missing, stale } = amlCoverage(answer, { required, maxAgeDays: 2 });
// Only when `complete` is true does an answer without hits mean "clear".

const job = new AmlRescreen({ port: kyc, source, required, maxListAgeDays: 2 });
await job.run(tenantId); // once a day, for each tenant
```

- **`source` is yours:** `page(tenantId, after, limit)` returns customers in the order of `ref`, each with its last screening, and
  `record(tenantId, outcome)` saves the outcome and its ledger entry in one transaction. Keep `amlHitKey` of each hit.
- **Outcomes:** `clear`, `hit` or `incomplete` (a required list missing or too old). `newHits` are those the last screening lacked.
- **Send a hit to a person.** The job never freezes an account or refuses a customer.
- **Failures:** a failed call is counted and that customer stays due; after five in a row the run stops with `stopped: true`. Alert on it.
- **Tests:** `new FakeKyc({ aml: fakeAmlLists("2026-12-22") })`. Leave a list out of `lists` to play one that did not answer.
- **No provider yet:** no adapter of the platform provides `amlScreen`, so this runs against the fake or an adapter of your own.
- **Adopt:** replace your own list codes with `AML_LIST_CODES` and your coverage check with `amlCoverage`. No migration or setting.

## 7kz. A GSTIN, a business PAN, a Udyam number and an LEI (`@infrabyx/contracts`, `@infrabyx/fakes`, `@infrabyx/testing` minors; PR-EQ-023; R1-D-569)

```ts
const gst = await companyData.gstinLookup?.(gstin); // name, trade name, state code, status; null when not found
const pan = await companyData.verifyBusinessPan?.({ pan, name }); // status and nameMatch only
const msme = await companyData.lookupUdyam?.(udyam); // name, class, status
const lei = await companyData.lookupLei?.(leiCode); // legal name, status, next renewal
```

- **Optional methods:** `undefined` from `?.` means the adapter has no such lookup. Keep your reviewer's check for that case.
- **Status, not only presence:** a cancelled GSTIN and a lapsed LEI are found, with their status. Every answer has `vendorRef` and `asOf`.
- **A person's PAN is refused** (fourth letter `P`, sole proprietors too): use KYC `verifyPan`. A proprietor's GSTIN holds that PAN and
  gives a person's name, so treat it as personal data.
- **Tests:** `FakeCompanyData` knows `Fixture Struck Off Private Limited` by its CIN `U51909MH2012PTC000003` and by all four numbers.
- **No provider yet:** only the fake answers. Adopt when you want your code ready for one. No migration or setting.

## 7ky. Keycloak's pages in your look, and the hardware passkey level (`@infrabyx/connectors`, `@infrabyx/testing` minors, and the Keycloak customer image; PR-EQ-031; R1-D-567)

```ts
// Once, before you build the image: your own brand folder.
writeFileSync("infra/keycloak/customer-otp/brand/brand.css", themeCss("EQ")); // @infrabyx/ui/tokens

await KeycloakIdentity.applyRealm({
  baseUrl,
  masterAdmin,
  spec: {
    ...spec,
    pages: { displayName: "Your product", languages: ["en", "hi"] },
    hardwarePasskeys: { aaguids: ["<the AAGUID of each key model you issue>"] }, // staff realm only
  },
});
```

- **The image:** copy `infra/keycloak/customer-otp` again and replace `brand/`: `brand.css`, `logo.svg`, `favicon.svg`. Put font files
  in `brand/fonts/` and their `@font-face` rules at the end of `brand.css`; nothing is loaded from another site.
- **Languages:** Keycloak has no text in an Indian language. Put your approved translation in
  `brand/messages/login/messages_hi.properties` and `brand/messages/account/messages_hi.properties`, with `locale_hi=हिन्दी` for the
  menu. A missing line shows in English. List only languages you have approved.
- **Look:** light, dark and high contrast follow the reader's device. Checked with axe and at 390 px on the sign-in, error, authenticator
  and account pages; check yours after you change `brand/`.
- **`aal3`:** send people to sign in with `acr_values=aal3` when they ask for, approve or open an elevation (§7kr). They touch their key every
  time. A person without one comes back with `aal1` and is refused.
- **Before you turn it on:** make Keycloak trust the key makers' attestation roots (`KC_TRUSTSTORE_PATHS`), or every key is refused. Take
  the roots and AAGUIDs from the maker or the FIDO Metadata Service. Give each person the required action
  `webauthn-register-passwordless`. Set `rpId`.
- **Watch enrolments:** a signed-in person can also add a key of a listed model from the account pages (OWNER-QUESTIONS #343).
- **Adopt:** rebuild the image, apply the realm. No migration, setting or environment variable of the platform's.

## 7kx. DigiLocker details without the documents (`@infrabyx/contracts`, `connectors`, `fakes`, `testing` minors; no migration; PR-EQ-021; R1-D-566)

```ts
const [pan] = await kyc.digilockerAttributes!(
  { consentSession, docTypes: ["PANCR"], attributes: ["name", "dob", "idLast4"] },
  { tenantId, idempotencyKey },
);
// { docType: "PANCR", name: "…", idLast4: "234F", missing: ["dob"], signatureValid: true, evidence }
```

- **Use it instead of `digilockerPull`,** not after it: both use the consent session up. `includeFiles: true` gives the files too.
- **Handle `missing`:** the vendor did not report that attribute. Ask the person for it; do not take it as verified.
- **`evidence.vendorRef`** is the verification reference to keep.
- **A document the person did not share** is not in the answer.
- **Not live yet:** Digio's field names wait for its sandbox. IDfy refuses the method as `unsupported`; the fake answers it now.

## 7kw. "An approval waits for you", and how emergency access ended (`@infrabyx/tenancy`, `@infrabyx/workflow`, `@infrabyx/notify` minors; migration `tenancy` 0044; PR-OH-22 (1), PR-OH-23 of 23 Dec; R1-D-565)

```ts
// With @infrabyx/workflow (approval.decided is sent already):
createWorkflow({
  ...options,
  notifier: notifyApprovalNotifier(notify, members, { requested: true }),
});
// Without it, both notices, as an observer of the engine:
const approvals = new ApprovalsEngine({
  ...rest,
  observers: [approvalNotices(notify, members, () => approvals)],
});

await breakGlass.review(officerCtx, grantId); // once, after it ended, by somebody who did not ask for it
const uses = await breakGlassNotices.list(tenantCtx); // now with revokedAt, reviewedAt, reviewedBy
const all = await breakGlassTenantApproval.requests(ownerCtx); // every request about this tenant, newest first
```

- **`members(ctx, role)`** must answer named functions (`FN:CRO`) as well as roles: where an action requires a function, its holders
  are the ones asked.
- **Never both:** use the notifier or the observer, not the two together.
- **Reviews:** the reviewer is a `PLT_SUPER_ADMIN` or `PLT_SECURITY_OFFICER`. Keep the findings in the ticket (`reviewTicketRef`).
- **Adopt:** migration `tenancy` 0044. OperationsHub removes `NoticeService`'s two messages when it turns these on, and shows the end
  and the review on its page. Write the email template `approval.requested` in English and Hindi. No setting or environment variable.

## 7kv. Refused settings, a digest's entries, and preferences as a table (`@infrabyx/config`, `@infrabyx/notify`, `@infrabyx/ui` minors; migration `notify` 0010; PR-UDF-143, PR-FBX-1005 (b), PR-FBX-1006; R1-D-564)

```tsx
// `set`, `propose` and `submit` record a refusal by a limit themselves. In your own transaction:
try {
  await kernel.mutate(ctx, (tx) => settings.setIn(tx, ctx, key, value, target));
} catch (e) {
  await settings.recordRefusal(ctx, e); // false, and nothing written, for any other error
  throw e;
}

const entries = await notify.digestEntries(ctx, messageId); // [{ title, deepLink, classId, createdAt, … }]

<NotificationPreferences layout="table" classes={[{ ...mention, group: "Inbox" }]} {...rest} />;
```

- **Refusals:** look for the ledger action `settings.setting.refused` with the business id `limit:floor`, `limit:ceiling`,
  `limit:regulatory_floor` or `limit:tighten`. The value is never in it.
- **Digest entries:** only the recipient reads them; a digest sent before 0010 answers an empty list.
- **Adopt:** migration `notify` 0010. FinbyxCl replaces its `PreferencesForm` (same field names). No setting or environment variable.

## 7ku. DPoP proofs on a server, local mail, and the JSON-LD text (`@infrabyx/crypto`, `@infrabyx/connectors`, `@infrabyx/fakes`, `@infrabyx/cms`, `@infrabyx/config` minors; PR-EQ-011, 014, 017; R1-D-563)

```ts
const key = createDpopKey(); // one per customer session; it shows only its public half
const dpop = createDpopProof({ key, htm: "POST", htu: tokenEndpoint }); // a new one per request
const kept = sealDpopKey(key, sessionStoreKey, sessionId); // for the session store your replicas share
openDpopKey(kept, sessionStoreKey, sessionId);

// The local stack's Mailpit (its page is on port 58025):
new MailpitEmail({
  env,
  enabled: () => settings.get(platformCtx, "int.email.mailpit.enabled"), // off by default; turn it on for your local stack
  brands: { equator: { from: "no-reply@equator.example" } },
});
const sms = new RecordingSms({ env: "test" }); // sms.lastTo("+91…")?.vars; RecordingEmail likewise

<script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: ldJson(ld) }} />;
```

- **DPoP:** `accessToken` adds `ath`; `nonce` is for a server that answered `use_dpop_nonce`. In a browser keep `browserDpop`.
- **Mailpit and the fakes** throw above `test`. From another container set `host: "mailpit", port: 1025`.
- **Adopt:** EquatorCl drops its WebCrypto signer, `DevOtpMailbox` and `serializeJsonLd`, and turns `int.email.mailpit.enabled` on for its local
  stack. No migration or environment variable.

## 7kt. Keeping expired idempotency keys (`@infrabyx/tenancy` minor; PR-FBX-23; R1-D-562)

```ts
new IdempotencyExpiry({ kernel, audit, retainDays: 365 }); // default 0: deleted once expired
```

- A key is still free for a new request once it has expired; that request replaces the row.
- The row keeps the stored answer, so the days count towards your retention schedule.
- **Adopt:** FinbyxCl sets 365. No migration, setting or environment variable.

## 7ks. An order's expiry, and where a checkout page may be (`@infrabyx/contracts`, `@infrabyx/connectors`, `@infrabyx/fakes`, `@infrabyx/testing` minors; PR-UDF-120; R1-D-561)

```ts
const order = await payments.createOrder(
  { amountMinor: 50_000, currency: "INR", customerRef, expiresAt: "2026-12-24T18:00:00+05:30" },
  idempotencyKey,
);
const page = await payments.createCheckoutSession(order.orderId, urls); // page.expiresAt
// IPB-PORT-001 with meta.reason "order_expired" once the time has passed: make a new order.
```

- **No expiry set:** exactly as before.
- **Late payments:** a payment captured after the expiry still arrives through `verifyWebhook` and `reconcile`. Compare its `at`
  with your order's expiry and decide; never drop it.
- **Razorpay:** pass the seconds left until `page.expiresAt` as Checkout's `timeout`. **Cashfree:** 15 minutes to 30 days ahead [VERIFY].
- **Hosts:** an adapter lists its checkout hosts in `descriptor.checkoutHosts`; the router refuses any other (`IPB-SEC-018`). An
  adapter of your own that returns a `url` must list them. Outside the router, call `assertCheckoutUrl(descriptor, url)`.
- **Tests:** `FakePayments` has `pay(orderId, { late: true })` for a payment that was under way when the order expired.
- **Adopt:** nothing is needed until you set `expiresAt`. No migration, setting or environment variable.

## 7kr. Time-limited elevation for platform staff (`@infrabyx/tenancy`, `@infrabyx/contracts`, `@infrabyx/notify`, `@infrabyx/hlp` minors; PR-EQ-028; R1-D-560)

```ts
const staff = new StaffElevation({ kernel, audit, outbox, product: "EQ" });
// `claims` is what the IDENTITY adapter's verifyToken returned after a fresh sign-in with acr_values=aal3.
const g = await staff.request(ctx, claims, {
  reason: "Repair the failed import of ticket 42",
  minutes: 60, // at most 240, from the approval
  scope: { tenantId, modules: ["docs"], access: "read" },
});
await staff.approve(otherAdminCtx, otherAdminClaims, g.id); // another PLT_SUPER_ADMIN; the DPO is told
const { context } = await staff.open(ctx, claims, g.id); // work with this context, on the server only
await staff.end(ctx, g.id); // or let the time run out

const kernel = new PgKernel({
  pool,
  audit,
  requireStaffElevation: true,
  elevatedActions: ["loan.repair"],
});
```

- **Who:** any `PLT_*` person except `PLT_SUPPORT` asks. Nobody can be elevated until two active `PLT_SUPER_ADMIN` people and one
  `PLT_DPO` are members of the platform tenant. A request lapses after 24 hours.
- **What:** one tenant and its named modules. Read-write never covers `tenancy`, `audit`, `config` or `connectors`.
- **The end:** the kernel reads the grant on every transaction and again before the commit; nothing has to run at the end.
- **The options:** with `requireStaffElevation`, a `PLT_*` person without a live elevation or break-glass is refused in a customer's
  tenant, for reads too (`IPB-SEC-005`, `meta.refusal` `elevation_required`), and the refusal is in the ledger.
- **The passkey:** the claims need `acr` `aal3`, `hwk` in `amr` and an `auth_time` of the last five minutes. The Keycloak side is §7ky; set it
  up before you turn `requireStaffElevation` on, or staff without break-glass are shut out.
- **Adopt:** migration `tenancy` 0043; send `StaffElevationGranted` to the `PLT_DPO` people with the class `staff.elevation` (write its
  email template and the string `ntf.staff.elevation.title` in English and Hindi); add the pages. No setting or environment variable.

## 7kq. A sealed store with its own key (`@infrabyx/tenancy`, `@infrabyx/contracts`, `@infrabyx/crypto`, `@infrabyx/connectors` minors; migration `tenancy` 0042; PR-EQ-027; R1-D-559)

For data that the rest of the product must not reach, such as Equator's POSH complaints. Nobody else needs to act: run
migration 0042 and carry on.

1. **The schema.** Every table has `tenant_id` and forced RLS. In your own migration, after creating the tables:
   `select tenancy.register_sealed_store('posh_sealed', 'posh');`. It makes the role `sealed_posh`, takes every right in the
   schema from the application's roles, and gives that role SELECT and INSERT. Call it again after each new table. Grant UPDATE
   yourself on a table that changes. The migration's login must be allowed to create roles, as for `tenancy` 0001.
2. **The login and the pool.** Create a login that is a member of `sealed_posh` and of nothing else, with its own secret, and
   give `SealedStore` a pool that uses it. The application's login cannot assume the role.
3. **The key.** Call `kms.createSealedStoreKey(tenantId, "posh")` when a tenant is **set up**. A key made at the first complaint
   would show that there is one. AWS: `alias/ipb/sealed/posh/<tenant>`, tagged `ipb:sealed_store`, so a key policy can limit it
   to one service. Vault: `sealed-posh-<tenant>`. Allow the application to make and use these key names.
4. **Encrypt.** `new SealedFieldCrypto(kms, tenantId, "posh")` has the calls of `FieldCrypto`. A missing or disabled key is
   `IPB-KMS-001`, and no other key is tried. It asks the KMS each time, so expect one KMS call for each field. `LocalKms`
   derives keys from their names, so it cannot show a missing one.
5. **Read and write.** `new SealedStore({ store, schema, tables, purposes, pool, audit })`. Declare the tables with their id and
   columns, and the purposes with the operations and the roles that may use them. `read({ purpose, table, columns, where, limit })`
   answers rows by id, `write({ purpose, changes })` is all or nothing, and `log({ purpose, rowId?, before? })` shows who used the
   store. Agents, support, platform staff, impersonation and break-glass are refused.
6. **Two pools are two transactions.** Write the sealed record first, under an id that makes a repeat harmless, then the core row.
7. **What still shows.** The ledger says that a person used a sealed store, and when: not which store, why, or which row. A core
   row written at the same moment can also hint. The database's owner and the KMS's administrator are outside this boundary.
8. **Lint.** `infrabyx-rls-lint` now reports `sealed-store` when a grant, a role, a view, a function or a capture opens a store again.
9. **Moving to it** (Equator). Read each old value with the key it has, write it through the store with the new one, check it, and
   only then remove the old. Plan the removal as a deletion under your own retention rule.

## 7kp. The lender's events on a booked loan (`@infrabyx/contracts`, `@infrabyx/fakes`, `@infrabyx/testing` minors; PR-UDF-113, 118, 119, 122, 124 to 126, 135, 137, 138; R1-D-558)

No migration, no setting. Udofin receives most of these; Finbyx sends them.

1. **The schemas.** `LOAN_EVENTS` in `@infrabyx/contracts/events` has 17 events of §6.2 to §6.7 and §6.20, each with its type,
   schema, key and direction. `loanEventIdempotencyKey(name, data)` and `loanEventSubject(data)` give the key and the
   envelope's `subject`. `NOCIssued` stays in `SERVICING_EVENTS` and may now carry `lsp_application_ref`.
2. **Money is integer paise.** Udofin's interim events use decimal strings: convert them when you change over.
3. **Show the lender's figures as they come.** Do not add them up. `position` has its own `as_of`: show that time beside it.
   `settles[].settled` is the lender's statement that an instalment is paid.
4. **A payment instruction moves money,** so `LoanTransferred` and `ServicerChanged` are signed messages (R1-D-701). See §7ww.
5. **The interest certificate** is signed. It names the document and lists in `contains` what the certificate states. Read
   the amounts from the document, after checking its hash. A higher `version` replaces the earlier one.
6. **Open codes.** `closure_type`, `reason_code`, `asset_class`, `rail` and others accept any upper-case code. The exported
   lists give the spellings; handle an unknown one. `beneficiary.kind` and `income_tax_act` are closed.
7. **No personal data.** An event with a phone number, PAN, e-mail or Aadhaar number in a text, a person's reference or an
   unknown field is refused.
8. **Documents.** `RE_SERVICING_DOCUMENT_TYPES` has the names of the seven documents a lender issues after the disbursal.
9. **Tests.** `FakeLender.loanEvent(name, loanId, over?)` sends any of them for a loan it disbursed (`loanOutbox()`),
   `interestCertificate(loanId, year, { provisional, act })` the four kinds of certificate, and `takeLoanEvent(event)`
   takes a mandate, a fraud report or a collection activity. `lspLoanEvent` makes the envelope. `lenderContractCases`
   has three new cases; an endpoint without these methods skips them.

## 7ko. A second login on one customer account (`@infrabyx/contracts`, `@infrabyx/connectors`, `@infrabyx/notify`, `@infrabyx/config` minors; migration `connectors` 0019; PR-EQ-013; R1-D-557)

A signed-in customer can add a second login (say, an email address beside the mobile number) and then sign in with
either. Keycloak only; Zitadel refuses with `unsupported`.

1. **Adopt.** Run migration `connectors` 0019 **before** the new version starts, even if you never use this: every
   customer sign-in reads the new table. Give `notifyOtpSender` a `purposeClasses` entry for `login_link` and
   `login_unlink`, and `noticeClasses`: a `security` class per channel whose variables are `event` (`login_linked`,
   `login_unlinked`) and `hint` (the login, masked). A sender without `notice` cannot link.
2. **Turn it on last.** `int.identity.customer.second_login.enabled` (platform, default off). Set it only after **every**
   replica runs this version: an older one does not look the second login up, and would open a new account for it. Pass
   the value as `secondLogin` (`readCustomerSecondLogin`). Off stops new links; linked logins keep working and can be
   removed. For the same reason, do not go back to an older version while links exist.
3. **Add.** `startLoginLink({ claims, current, added, dpopProof })` sends one code to each login;
   `confirmLoginLink(…, currentCode, addedCode)` finishes on the same device. `claims` are those `verifyRequest`
   returned. Staff, and staff acting for a customer, are refused.
4. **Remove.** `startLoginUnlink({ claims, removed, stays, dpopProof })` sends a code to the login that **stays**; that
   code is the fresh step-up. `confirmLoginUnlink` signs the customer's other devices out.
5. **Refusals** (`meta.reason` of IPB-IDN-001): `login_taken` (the new login has an account of its own; nothing is
   merged, and it is said only after both codes were right; for an account nobody ever used see §7lc), `busy` (that login is being added at this moment; try again), `two_logins`, `last_login`, `acting`, `code`, `challenge`.
6. **Notices.** Both logins are told when a login is added or removed by the customer. `startLoginChange` and
   `retireLogin` send none, as before: tell the customer yourself. The result's `noticed` is `false` when one could not be sent:
   the change stands and NOTIFY does not try again, so tell the customer in the app.
7. **Existing calls.** `startLoginChange`, `retireLogin` and `startStepUp` accept either login. `retireLogin` with the
   second login removes that login only and signs every device out; with the first it closes the account, as before.

`secondLogin(claims)` gives the channel and the masked login for the account page.

## 7kn. Prove a contact point, and hand a client secret straight to SECRETS (`@infrabyx/contracts`, `@infrabyx/connectors`, `@infrabyx/notify` minors; migration `connectors` 0018; PR-EQ-012, PR-EQ-025 (3); R1-D-556)

**A mobile number or an email address, for staff and customers:**

```ts
const contact = new ContactVerification({ store, sender, settings }); // the store and sender of customer sign-in
const c = await contact.start({
  tenantId,
  principalId,
  session: claims.sid,
  channel: "sms",
  address: "+919800000001",
});
const ok = await contact.confirm({
  tenantId,
  principalId,
  session: claims.sid,
  channel: "sms",
  address: "+919800000001",
  challengeId: c.challengeId,
  code,
});
// { channel, address, verifiedAt }: save it with the person.
```

- **Your sender must know the purpose:** give `notifyOtpSender` `purposeClasses: { contact: { sms: "security.contact_code",
email: "security.contact_code" } }` and add that class with texts that say what the code is for. Without it the code is
  refused, never sent with the sign-in text. For staff also pass `recipientRef`. A sender of your own must look at
  `message.purpose`.
- The code works for that person, in that session, for that address, once. Codes are counted per person and per address,
  apart from sign-in, so a wrong one here never locks anybody out.
- It proves that the person can read messages at the address. It proves no identity and signs nobody in.
- **A product with staff only** also runs the customer sign-in retention job (`CustomerSignInRetention`), or the code
  rows stay.

**A tenant's client secret, without staff seeing it:**

```ts
const handover = new SecretHandover({
  kernel,
  audit,
  secrets,
  pathPrefix: "secrets/prod/identity/keycloak",
  context,
});
const inv = await handover.invite(ctx, { alias: "acme-sso" }); // { id, ticket, clientSecretRef, expiresAt }
// On a route that takes the ticket and the value, and nothing else:
await handover.accept(ticket, value); // { clientSecretRef }
await handover.state(ctx, inv.id); // "waiting" | "stored" | "failed" | "expired"
```

- Put `clientSecretRef` in the identity provider's settings, for your checker to approve. Every ticket has a path of its
  own, so a later hand-over never changes a secret that was approved.
- A ticket works once, for 15 minutes. If SECRETS fails, it is spent: invite again. Put the ticket in the page's
  fragment (`#`), not in the query, so that it stays out of access logs.
- **Keep the body out of your logs.** The value passes through your process, because a browser cannot write to a vault
  without a credential. The platform does not log it, audit it or return it.
- Saving an identity provider with a reference that was handed over for another tenant or provider is refused
  (`secret_ref`). References you keep elsewhere are yours to check, as before.
- **Adopt:** run the `connectors` migrations. Nothing else changes until you use them.

## 7km. A person's own factors, sessions and sign-in history (`@infrabyx/contracts`, `@infrabyx/connectors` minors; PR-EQ-007, PR-EQ-015; R1-D-555)

```ts
const factors = await identity.listFactors!(claims); // [{ id, type: "totp" | "passkey", label?, createdAt? }]
await identity.removeFactor!(claims, rolesOfThePerson, factors[0].id); // sign-in of the last 5 minutes
const sessions = await identity.listSessions!(claims); // [{ id, current, clients, startedAt, lastActiveAt }]
await identity.revokeSession!(claims, sessions[1].id);
const history = await identity.signInHistory!(claims, { days: 30 }); // [{ at, outcome, client? }], at most 200
```

- **Whose:** each call takes the person's verified claims and works on that person only. Someone acting for them (`act`)
  is refused.
- **Removing a factor:** an old sign-in answers `IPB-SEC-001`; `stepUpChallenge` starts the sign-in again. Pass **every**
  role the person holds, those of `tenancy.membership` included, because the identity service does not see them. The last
  factor of a role on the floor is refused, and so is the last thing the person can sign in with (`last_factor`). Their
  other sessions end; tell them so on the page.
- **Adding a factor** stays on the Keycloak page. **Recovery codes** are not there: IPB-02-02 does not list them.
- **History is off** until `applyRealm` gets `signInEventDays` (1 to 30). The realm then keeps sign-ins, failed sign-ins
  and sign-outs for that many days. Keycloak stores the IP address with each one, so name it in your privacy notice and
  in your record of processing. The IP address is never in the answer. Without the option the call answers
  `not_enabled`. Set 0 to turn the events off again. Write an audit entry for each read.
- **Adopt:** Keycloak only; test for the method, because the Zitadel adapter does not have it. No migration.

## 7kl. A recent sign-in, staff claims of your own, and names of colleagues (`@infrabyx/contracts`, `@infrabyx/connectors`, `@infrabyx/testing` minors; PR-OH-25, PR-OH-14, PR-FBX-108; R1-D-554)

```ts
// A route that needs a sign-in of the last five minutes.
try {
  assertRecentSignIn(claims, { maxAgeSeconds: 300 });
} catch (e) {
  const answer = stepUpChallenge(e); // 401 with WWW-Authenticate; start sign-in again with max_age=300
}

// The same rule against your own guard, in your tests.
for (const c of recentSignInContractCases({ maxAgeSeconds: 300 })) it(c.name, () => c.run(myGuard));

// Claims beyond the platform's own: read only when you ask for them.
new KeycloakIdentity({ ...options, staffClaims: true, extraClaims: { desk: z.enum(["A", "B"]) } });
// claims.org_id, claims.entity_scope, claims.grant_ids; claims.ext?.desk

// Who captured this document? At most 100 ids; people of other tenants are left out.
const names = await identity.displayNamesOf!(
  claims.tid,
  rows.map((r) => r.captured_by_sub),
);
```

- **`auth_time`:** the age counts from it, never from `iat`. A session without it is refused, so check first that your
  client's tokens carry it (Keycloak: the `basic` client scope).
- **Extra claims:** one that does not meet its schema refuses the token, so mark an optional claim `.optional()`. An
  absent `entity_scope` means that the token did not say, never "all".
- **Names:** pass the caller's own verified `tid`. Decide who may ask, limit how often, and keep the answer in memory
  only. The ids are the identity service's (`sub`), not `usr_…`. FinbyxCl: move the Work Inbox's `makerNames` here,
  since `displayNameOf` is for the person who is signed in.
- **Adopt:** nothing changes until you use them. No migration or setting.

## 7kk. Evidence on a consent record, and one itemised notice for several purposes (`@infrabyx/consent`, `@infrabyx/contracts` minors; PR-EQ-008; R1-D-553)

```ts
const consents = new PurposeConsents({
  kernel,
  audit,
  product: "EQR",
  purposes: [
    { code: "eqr.case.run", description: "Run the case", basis: "consent", requiredFor: "case" },
    { code: "eqr.case.health", description: "Health papers", basis: "consent", sealed: true },
    { code: "eqr.law.keep", description: "Keep records", basis: "legal_obligation" },
  ],
  // Off unless you set it: then two different people approve a notice set, neither of them its maker.
  legalApproval: { dpoRoles: ["ORG_DPO"], legalRoles: ["ORG_LEGAL"] },
});

// 1. A maker drafts the set from notices that are already approved.
const set = await consents.draftNoticeSet(maker, {
  code: "party",
  language: "en-IN",
  items,
  general,
});
// 2. The approvals. Without `legalApproval`: one checker, and no `as`.
await consents.approveNoticeSet(dpo, set.id, { as: "dpo" });
await consents.approveNoticeSet(lawyer, set.id, { as: "legal" }); // publishes it
// 3. Show `currentNoticeSet(ctx, "party", "en-IN")`, then record each choice against it.
await consents.grant(ctx, {
  subjectRef: child.id,
  purpose: "eqr.case.run",
  noticeId: item.noticeId,
  method: "SELF_SERVICE",
  noticeSetId: set.id,
  evidence: {
    channel: "web",
    surface: { id: "case.start", copy: "the exact words beside the button" },
    actor: {
      type: "guardian",
      ref: parent.id,
      verification: { method: "your_method_code", at, ref: checkId },
    },
    expiresAt,
  },
});
const receipt = await consents.record(ctx, receiptId); // the record with its evidence
```

- **Adopt:** migration `consent` 0008. No setting, and nothing changes until you use the new fields.
- **Purposes:** `basis`, `requiredFor` and `sealed` are optional. A grant for a purpose, or an item of a set, that rests
  on another basis than `consent` is refused: explain it in the notice, and do not ask.
- **A set** has 1 to 40 items, one per purpose, and one SHA-256 over every word in it, the notices' own texts included.
  A change is a new version. Publishing it retires the version before.
- **Legal approval** only tightens the rule. While it is on, each grant must name a published set that had both
  approvals. A set needs what was asked when it was drafted: after you
  turn the option on or off, draft open sets again. So publish your sets first, then
  turn it on for the service that records grants.
- **A guardian** is another person than the one the data is about. Their consent must say how and when they were
  verified (DPDP Act 2023, s. 9(1)); a withdrawal need not. Which way of verifying is enough is your own matter
  [VERIFY: counsel]. Put your record of the check in `ref`, never a document number.
- **Expiry:** from `expiresAt`, `consentState` answers `granted: false`. No event is sent at that moment.
- **Keep personal data out of `surface.copy`:** the words are kept once per text and are never deleted. `details` goes
  with its record under the purge rule you have now, which has not changed.
- **Legal holds:** your `legalHoldCheck` is asked about the guardian too, so a hold on them keeps the records they
  gave. The platform's own hold (`consent.subject_status`) looks at the person only: set it on the person as well.

## 7kj. Customers sign out of every device and keep the account (`contracts`, `connectors` minors; PR-EQ-013, R1-D-552)

```ts
// A signed-in customer presses "Sign out everywhere".
const me = await customers.verifyRequest({ authorization, dpopProof, method, url, fresh: true });
const { signedOut } = await customers.signOutEverywhere(me.tid, me.sub);
```

- **What it does:** every device is signed out and deleted, the calling one included. Its tokens and its refresh token
  stop working, as with `revokeDevice`: at once where the call ran, within 60 seconds on your other copies. The account,
  its login and its verified email stay. The next sign-in needs a new code and has the same `sub`.
- **Pass the request's own `tid` and `sub`,** never an id from the body. Protect the route against cross-site posts as
  you do your other changes.
- **If it throws,** the other devices are signed out already. Call it again.
- **The ledger** has the entries for each device and one `identity.customer.sign_out_everywhere` for the account.
- **Keep `forgetDevices` for closing an account.** It is unchanged.
- **Adopt:** nothing to migrate or set. An adapter of your own without the method refuses it (`unsupported`).

## 7ki. Six defects fixed (`tenancy`, `notify`, `consent`, `config`, `ui` patches; PR-UDF-142, PR-FBX-1005 (a), PR-OH-27, #337 (2); R1-D-550, R1-D-551)

- **Migrations:** `consent` 0007 and `tenancy` 0041 (an index on the inbox tables of your schemas).
- **Every product that runs `ConsentPurge.sweep`: adopt migration `consent` 0007 first.** The job could fill its batch
  with records that must stay, so due records behind them were never deleted. It now picks due records only.
  - The first run for each tenant after the upgrade deletes no consent record and no subject status row. It answers
    `reported: [{ tenantId, records, subjects }]` and writes a `consent.purge.report` ledger entry with the counts.
  - **Read those counts before the next run,** which deletes. A run within an hour of the report, such as a retry,
    only repeats it. If you keep legal holds, pass `legalHoldCheck` (§7kf) by
    then. The counts include records your check will hold.
  - The deletion rules are the same. A choice made after one under the platform's legal hold now stays with it.
  - A status row whose last record goes in that run goes with it, so the next run can delete more status rows than
    the report says.
  - One tenant that fails no longer stops the others; the error is thrown at the end.
  - A test that expects a delete must sweep, set `consent.purge_report.reported_at` back an hour as the database owner,
    and sweep again.
- **Ecosystem inbox (`EcosystemInbox`):** when a late event fills the gap in front of a break, the waiting events are
  pending again and the same `drain` processes them. `drain` then also answers `released`. Close your own record of the
  break when you see it.
  - A break left behind although its gap had filled is released at the next `drain`, also one from before the
    upgrade. `drain` takes subjects with a new event first.
  - `setPosition` locks the position while it moves it. A number below the current one throws
    `InboxPositionBehindError` (`code` `position_behind`, `lastSeq`), and nothing changes. The same number is accepted.
  - Udofin can remove its own row lock (`reposition.ts`).
- **`dispatchDue` for some deliveries only:** `notify.dispatchDue({ channels: ["inapp"], refPrefixes: ["usr_"] })` leaves
  every other due delivery and digest entry to another dispatcher. `limit` goes in the same object; `dispatchDue(200)`
  and `dispatchDue()` work as before. Together, your dispatchers must cover every channel and recipient. Finbyx can
  remove `staffInappDispatcher`.
- **"Back" in a `ValidatedForm`:** `<Button type="submit" name="step" value="back" formNoValidate>` posts without the
  check in the browser. Your server must still check what it stores.
- **Settings with a templated key** (`ai.kill.feature.{key}`): a change through `SettingsService` was stored under the
  template's name and the database refused it. It is now stored under the key you pass.

## 7kh. Debian's util-linux fix (security; every product that builds an image; PR-OH-26, R1-D-549)

- **Do this:** copy `infra/docker/debian-fixes.sh` and `infra/docker/trivyignore.yaml` again, and rebuild your images. No
  package release carries it, and there is no migration or setting.
- **What it fixes:** CVE-2026-53613. The script now installs `2.38.1-5+deb12u4` of `libblkid1`, `libmount1`,
  `libsmartcols1`, `libuuid1`, `mount`, `util-linux` and `util-linux-extra`, and `1:2.38.1-5+deb12u4` of `bsdutils`.
- **Drop these six waivers** if you keep your own ignore file: CVE-2026-53613, CVE-2026-53615, CVE-2026-76642,
  CVE-2026-78408, CVE-2026-78409 and CVE-2026-78410. A scan of the rebuilt base reports none of them.
- **Your base must be the same:** Debian 12 (`node:24.22.3-bookworm-slim`). The script stops the build if another version
  lands.

## 7kg. The database refuses a locked or unapproved setting (`config`, `tenancy` patches; security, PR-EQ-030, R1-D-548)

- **What it does:** once you load your rules, PostgreSQL refuses any statement that gives a locked setting a value, or
  that writes or removes a value of a setting under maker-checker (`mc`) without an approved request for exactly that
  change. For a setting with `mcDeactivate`, it refuses switching `true` to `false` that way.
- **Adopt:** migration `config` 0010. Nothing changes until you load the rules. Do it after every running copy of your
  app has `config` 1.29.0 or later; older copies store an approved value in an order the guard refuses.
  If you roll your app back, run the older image's command again: rolling back the chart does not reload the rules.

  ```bash
  infrabyx-migrate --db-file /mnt/secrets/db_migrate_url --settings dist/settings.js
  ```

  The module exports your `SettingsRegistry`, or your list of definitions, as `settingsRegistry` (another name:
  `--settings-export`). With the chart, set `migrations.settingsModule` to the module's path in the image. The rules
  are loaded again at each run, so a changed registry takes effect with its deployment.

- **Check it:** at start-up or in a health check, `settingGuardStatus(client, registry)` from `@infrabyx/config/settings`
  answers `inSync`, `empty` and the keys that differ.
- **Values already stored stay,** even one the guard would refuse today. Look for them once, before you load the rules.
- **Your tests, seeds and data fixes:** a statement that writes `config.setting_value` directly for such a key is
  refused after the rules are loaded, for every database role. Use `SettingsService`. A test clock more than five
  minutes ahead of the database makes an activation look early, and it is refused.
- **Key patterns:** loading stops at a templated key whose pattern PostgreSQL reads differently from JavaScript (`\b`,
  look-ahead, named groups). Use character classes, plain groups, `\d` and `\w`.
- **Your approvals must be the platform's** (`ApprovalsEngine` in `tenancy`): the guard reads its requests and
  decisions. With an engine of your own, do not load the rules.
- **Scheduled values:** `activateDue` now withdraws a scheduled value that no checker approved if its setting needs a
  checker by the time it is due. The ledger entry says `needs_approval`. Until then, reads do not count it. If one
  value fails, the others are still activated and the error is thrown at the end.

## 7kf. Clean-up jobs that skip what you hold (`contracts`, `consent`, `cms`, `feedback`, `trust`, `ai`, `export`, `testing` minors; PR-OH-24 of 23 Dec, R1-D-547)

- **If your product keeps legal holds,** give every clean-up job you run this function before you start it. Without it a
  job works as before and knows only the platform's own holds.

  ```ts
  import type { LegalHoldCheck } from "@infrabyx/contracts/legal-hold";

  const legalHoldCheck: LegalHoldCheck = async ({ tenantId, resourceType, records }, tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `select id from holds.register
        where tenant_id = $1 and lifted_at is null
          and ((resource_type = $2 and id = any($3)) or (resource_type = 'person' and id = any($4)))`,
      [tenantId, resourceType, records.map((r) => r.id), records.flatMap((r) => r.subjectRefs)],
    );
    const held = new Set(rows.map((r) => r.id));
    return records
      .filter((r) => held.has(r.id) || r.subjectRefs.some((p) => held.has(p)))
      .map((r) => r.id);
  };
  new FeedbackSweep({ kernel, audit, product, service, legalHoldCheck });
  ```

  The same option is on `ConsentPurge`, `CmsPurge`, `TrustSweep`, `RunRetention` and `ExportService`.

- **What it is asked:** at most 1,000 records a call, just before the delete and in its transaction, as the job's service
  principal in that tenant. That principal needs read access to your register.
- **Holds on a person:** `subjectRefs` is every reference by which the record names a person: a user id, the reference
  your product gave to `consent`, and `cid:…` for a visitor. A signed-in person's cookie choice has two. Compare all of
  them. `cms` and `export` records name no person, so their list is empty.
- **Answer only with ids you were asked about.** Let an error through: an empty list means "nothing is held". When the
  function throws, or names another id, nothing of that batch is deleted and the job fails.
- **What stays with a held record:** the same person's later consent records, and the withdrawal after a held grant; the
  parent of a held page. `cms` asks about images by themselves: if you hold a page, hold its images too.
- **Expired archives:** a held one keeps its file and is still refused for download. In `consent`'s two-step purge the
  dry run leaves held records out, and the live run asks again.
- **Not asked about:** retired search indexes (copies of text you still have), one-time codes, KYC and idempotency rows.
- **Prove your function** in your own tests, against your own register:

  ```ts
  for (const c of legalHoldCheckContractCases({
    tenantId,
    resourceType: "feedback.item",
    held: [
      { id: heldItem, subjectRefs: [] },
      { id: anItem, subjectRefs: [heldPerson] },
    ],
    free: { id: anotherItem, subjectRefs: [] },
    inTransaction: (fn) => kernel.read(jobContext, fn),
  }))
    it(c.name, () => c.run(legalHoldCheck));
  ```

## 7ke. Archives and legal holds (`export` minor; PR-OH-24 of 23 Dec, R1-D-546)

- **What was wrong:** every archive's README said "No record in this archive is under legal hold" and its manifest said
  `legal_hold: N`. The platform never asked. **Archives made before this release still say so.** If you had a hold in
  force when you handed one out, tell the person who has it.
- **Tell the archive what you hold.** The function is asked once per archive, just before it is packaged:

  ```ts
  new ExportService({
    // …
    legalHolds: async ({ tenantId, datasets }) => ({
      datasets: await holds.datasetsWithHeldRecords(tenantId, datasets),
    }),
  });
  ```

  Return `{ datasets: [] }` to confirm that nothing is held, and `null` when you do not know. If it throws, or takes
  longer than 60 seconds (`legalHoldTimeoutMs`), no archive is made and the job tries again, up to three times. A job
  the earlier version had packaged but not delivered is packaged again. Names must be datasets of your export map.

- **If you do nothing,** the README says that your product has not confirmed it, and the manifest's `legal_hold` is
  blank. Whoever reads that column must accept `Y`, `N` and blank.
- **The reference map is `REF-EXPORT-1.11`** (same datasets and fields). If you keep a golden archive of your own,
  record it again: the README and the manifest differ.
- **Clean-up jobs** ask your product with a function of their own: §7kf.

## 7kd. Equator's theme, your own token set, the provider claim and seeds that keep roles (`ui`, `connectors`, `contracts`, `seed` minors; PR-EQ-019, 025 (1), 029, R1-D-545)

- **Equator:** `themeCss("EQ")` now is the owner's theme of 30 November, shape included. Remove the swapped colour
  blocks and `SHAPE_CSS` of `@eq/theme`. Keep your `ai` and `sealed` colours, your fonts' files and
  `--content-width`, which the platform does not have.
- **A whole token set of your own:** start each theme from the platform's and change what your design system fixes.

  ```ts
  import { buildTheme, themeCss, THEMES } from "@infrabyx/ui/tokens";
  const own = (t) => {
    const base = buildTheme("OH", t);
    return {
      ...base,
      shape: { "radius-chip": "999px" },
      colours: { ...base.colours, info: "#1D4ED8" },
    };
  };
  themeCss(Object.fromEntries(THEMES.map((t) => [t, own(t)])));
  ```

  It throws when a declared pair is below its floor, so build it at start-up or in a test. It is for values in your
  code: a tenant's colours still go through `@infrabyx/brand`.

- **Shape tokens,** set in `shape` or in your own `:root` rule: `--radius-chip`, `--radius-dialog`, `--shadow-block`,
  `--shadow-block-hover` (write "0 0 transparent" for none), `--pagetabs-edge`, `--nav-hover-line`,
  `--font-weight-heading`, `--main-width`, `--control-edge`.
- **`claims.idp`** is the alias of the tenant's provider the person signed in through. Keycloak sets it when the realm
  was applied with `identityBrokers: true`. Its absence does not prove a sign-in on the platform's own page: Zitadel
  never sets it.
- **After you grant a role the identity provider does not see** (one kept in `tenancy.membership`), call
  `identity.requireSecondFactor?.({ sub, tid }, roles)`, where `sub` is the identity provider's id
  (`tenancy.user.idp_subject`). A session already open is not changed; your API refuses the role until the factor is
  used, as before.
- **Seeds:** remove `restoreRoles`. A role you want gone from a seeded person must now be removed by you; the seed no
  longer does it. For your own modules: `upsert({ …, addTo: ["roles"] })`.

## 7kc. One worker per message, and up to 15 checkers (`notify`, `tenancy` minors; PR-OH-16, PR-OH-22 of 23 Dec, R1-D-543)

- **Run the migrations first:** `tenancy/0040` (a wider check) and `notify/0009` (two columns, one index built
  concurrently). The new `notify` code reads the new columns.
- **Two workers may run `dispatchDue` at once.** Each delivery is claimed for ten minutes before it is sent, and an
  in-app message is stored once per delivery. A worker that stops gives the message up when its claim runs out.
  OperationsHub: remove the database lock around the call.
- **The ledger has one more row per delivery,** `notify.delivery.claim`. A test that lists the actions needs it.
- **`setPreferences`** refuses (`IPB-NTF-001`) a choice that leaves a mandatory class only channels that are switched
  off by `kill.msg.<channel>`. OperationsHub: remove the check in the Hub's API.
- **Approvals:** up to five levels of three checkers can be stored. Nothing else about approvals changes.

## 7kb. Forms: dates, card groups and the lost first press (`ui` minor; PR-EQ-020, 022, 026, PR-OH-15 to 22 of 23 Dec, R1-D-542)

```tsx
<ValidatedForm id="f" action="/requests">
  <BusinessDatePicker id="ends" validation={{ incomplete: "Enter the whole end date" }} … />
  <SelectField id="kind" required validation={{ valueMissing: "Choose the kind" }} … />
  <OptionCardGroup id="plan" name="plan" required validation={{ valueMissing: "Choose a plan" }} … />
</ValidatedForm>
```

- **Now refused in the browser:** a date typed in part (also when the field is optional), an empty required date, a date
  out of range or on a day that cannot be chosen, and a required radio card group with no choice. Without `validation`
  the kit's own words are used, in English and Hindi. Keep the server's checks.
- **The first press on the submit button counts,** even when leaving the field removes an error and moves the button.
- **Shell and pages:** `.ibx-disclosure` has a marker; `EmptyState` takes `headingLevel`; "Skip to navigation" goes to
  the menu button (`#sidebar-menu`) when the navigation is in a drawer; a checkbox's label stays beside its box.
- **Content security policy:** the date picker's own parts have no inline `style`. React Aria's hidden native input
  and one injected `<style>` remain; a strict policy refuses them without harm. Do not loosen the policy.
- **`NotificationPreferences` posts `yes`,** not `on` as its description said. Read a posted name as ticked, whatever its value.
- **Remove your own fixes.** EquatorCl: `DateGuard`, `steady-submit.tsx`, the disclosure rule in `web-css.ts`.
  OperationsHub: `FieldWords`, `SteadySubmit`, the focusable frame around pickers, the empty-state title rule.
- No migration, setting or environment variable.

## 7ka. Tenant sign-in providers: hidden, and only at public addresses (`connectors`, `contracts` minors; PR-EQ-025, PR-EQ-027 (4), R1-D-544)

**Security.** For products that use `upsertIdentityProvider` (§7ai).

- **Save every existing provider once more (Keycloak).** The realm's own sign-in page listed each tenant's provider by
  name. The adapter now hides it, but only when it saves: call `upsertIdentityProvider` again for each one
  `listIdentityProviders` returns. Sign-in with `kc_idp_hint` does not change.
- **Private addresses are refused** with `IPB-SEC-018` and `meta.reason`: `url` (not https), `ip_literal`, `host` (a
  one-label name) or `private_address`. One private answer is enough. The Keycloak adapter also checks the endpoints
  in the document the tenant's provider serves.
- **Keep the identity service's own egress rules.** The check cannot fix the address the identity service uses later, nor follow a redirect,
  and a name your API cannot resolve is not refused. In production, the realm's outgoing connections should reach
  public addresses only.
- **`auth_time` on `VerifiedClaims`** is when the person signed in; a silent renewal gives a new `iat` and leaves it.
  Pass it on: `{ mfa: claims.mfa, iat: claims.iat, authTime: claims.auth_time }`. EquatorCl can stop reading it from
  the token itself.
- **Adopt:** move `contracts` and `connectors` together. No migration, setting or environment variable.

## 7jz. The client's address behind your proxies, for a rate limit (`tenancy`, `testing` minors; PR-EQ-016, R1-D-539)

**Security.** The first entry of `X-Forwarded-For` is whatever the client sent. A limit keyed on it can be avoided with a
new value for each request. `clientLimitKey` reads only what your own proxies appended.

```ts
import { clientAddress, clientLimitKey } from "@infrabyx/tenancy";

// Next.js behind a proxy has no socket peer: say how many proxies stand in front of the app.
const key = clientLimitKey({ forwardedFor: req.headers.get("x-forwarded-for") }, { proxies: 1 });
if (key === null) log.warn("no trusted proxy names the client; check the proxy count"); // no address in it
await limiter.hit(ctx, "udf.login", key ?? "unknown", rule);

// An API with a socket can name the proxies' networks instead.
const from = { forwardedFor: req.headers["x-forwarded-for"], peer: req.socket.remoteAddress };
clientLimitKey(from, { networks: ["10.0.0.0/8"] });
clientAddress(from, { networks: ["10.0.0.0/8"] }); // the full address, for the audit ledger
```

- **What it is keyed on (owner, 23 Dec 2026):** IPv4 per address, IPv6 per /64, and an IPv4-mapped IPv6 address as its
  IPv4 address. Do not key a limit on `clientAddress`: one IPv6 subscriber has a whole /64 of addresses.
- **`null`** means no trusted proxy names the client. Use one shared key, never a value from the header, and log it.
- **Count correctly:** a CDN in front of one ingress is 2. Too low, and all visitors share the CDN's address; too high,
  and the client's text is trusted again. With 0 the header is ignored and only `peer` counts.
- **Leave the User-Agent out of the key:** the client chooses it too.
- **Prove your wiring:** `for (const c of clientAddressContractCases({ proxies: ["10.0.0.1"], peer: false })) it(c.name, () => c.run(yourReader));`
  Your reader returns the limit key, hashed or not. With no proxy, pass `proxies: []`.
- **Adopt:** move `tenancy` and `testing`. EquatorCl can drop `packages/client-address`. No migration or settings key.
- **If you copied `clientKey` from the scaffold's public site, you must take this fix.** Copy again
  `apps/public/src/server/{http,peer,env}.ts` and `src/instrumentation.ts`.
- **New variable `APP_TRUSTED_PROXIES` (public site):** default 1 in local, dev, test and preview. From staging upwards
  the site does not start without it, so set it before you deploy; 0 when no proxy stands in front.

## 7jy. Required option cards, and the zstd cases with a `NextRequest` proxy (`ui`, `testing` patches; PR-FBX-990, PR-EQ-002, R1-D-538)

- **`OptionCardGroup required`** with radios is now a `radiogroup`, so axe accepts its `aria-required`. FinbyxCl: turn
  `required` back on in the portal's groups. A test that finds the group by the role `group` must look for
  `radiogroup` when it is required.
- **`nextProxyZstdContractCases({ toRequest: (r) => new NextRequest(r) })`** types the cases for a proxy that takes a
  `NextRequest`: `c.run(proxy)` compiles as §7fk shows. EquatorCl: remove the run-time wrapper in each
  `proxy.zstd.test.ts`.
- **Adopt:** move `ui` and `testing`. No settings, migration or environment variable.

## 7jx. Searching as the person types: `FilterBar` and `TypeAheadList` (`ui` minor, `contracts` patch; PR-FBX-1000, PR-FBX-1002, R1-D-537)

**`FilterBar`** heads a list the server filters. The URL is the state.

```tsx
// page.tsx (server)
const q = listQuery(params.q); // undefined when empty, too long or a protected identifier
const loans = await findLoans({ q, status: params.status });

<FilterBar
  id="loans"
  action="/loans"
  query={params}
  search={{ label: "Search loans", hint: "Borrower's name or loan reference" }}
  rows={[{ key: "status", label: "Status", options: STATUSES }]}
  count={loans.length}
/>
<LoansNavigate />

// loans-navigate.tsx
"use client";
export function LoansNavigate() {
  const router = useRouter();
  return <FilterBarNavigate id="loans" navigate={(href) => router.replace(href, { scroll: false })} />;
}
```

- Without `FilterBarNavigate`, and without script, Enter searches. A chip is a link in every case. A changed filter
  drops `page` and `cursor` and keeps every other parameter. `filterHref` builds the same links elsewhere.
- Keep the bar in the page while the list reloads (do not wrap it in the list's loading state), so the field keeps its
  focus and the count is announced.

**`TypeAheadList`** finds in rows the page already holds, such as a settings home. Nothing typed leaves the browser until
Enter.

```tsx
<TypeAheadList
  id="settings"
  action="/settings"
  label="Find a setting"
  value={params.q}
  items={settings.map((s) => ({
    id: s.key,
    row: { title: s.name, href: s.href },
    text: `${s.name} ${s.key} ${s.citation}`,
  }))}
/>
```

- `text` is in the page's markup: put nothing in it that the row may not show. `idle="show"` shows every row before
  anything is typed.

**Protected identifiers.** Both use `TopSearch`'s check. An Aadhaar number, VID, PAN or card number is cleared with
"Search by name or reference instead." and is not sent. A pause never sends text that may be part of one: five or more
digits in a row, or the start of a PAN, wait for Enter, and the field says so. So a long loan number or a mobile number
needs Enter. **Your server must still read the parameter with `listQuery`**, because a link can hold anything.

- `searchRefusal`, `checkQuery` and saved views now also refuse an identifier written in the digits of an Indian script.
- **Adopting:** bump `@infrabyx/ui` and `@infrabyx/contracts`. No migration, environment variable or setting. Finbyx can
  remove `filter-bar.tsx`, `SearchAsYouType.tsx`, `SettingsFinder.tsx` and their styles.

## 7jw. The panel and fill tokens, a prefix on `Field`, and choice groups in `ValidatedForm` (`ui` minor; PR-FBX-983, PR-FBX-1001, R1-D-536)

- **Tokens** (light, dark and both high-contrast themes, every pair checked):
  - `--color-panel` for a dark panel such as an amount due, with `--color-on-panel` and `--color-on-panel-muted` for its
    text. The panel is dark in every theme.
  - `--color-primary-fill` with `--color-on-primary-fill`, for a large area in the brand's colour. In the dark theme
    `--color-primary` is a pale link colour; use the fill for a filled area.
  - `--color-border-control` for the edge of a control you draw yourself (3:1 on every surface).
  - `--color-primary-tint` already ships and serves the handoff's token of that name.
- **`Field` `prefix`:** `<Field id="mobile" name="mobile" label="Mobile number" prefix="+91" type="tel" inputMode="numeric" />`.
  It is read with the label and never posted, so the server adds it.
- **`ValidatedForm` and groups:** return the group's error with any of these as `fieldId`: the group's `name`, the
  fieldset's `id` (`OptionCardGroup` now takes `id`), a choice's id, or a wrapper that holds only that group. The error
  leaves the cards and the summary as soon as a choice changes.
- **`BusinessDatePicker`:** "DD-MM-YYYY, IST" no longer wraps.
- **Adopting:** bump `@infrabyx/ui`. No existing screen changes. Finbyx can remove `ClearGroupError.tsx`, `nobreak.ts`,
  the hand-written `+91` field and any local copy of the four tokens.

## 7jv. A choice of checker roles and a second approval step per setting key (`config`, `contracts` minors; PR-FBX-987, R1-D-533)

The owner approved this on 22 Dec 2026 (#325) as an additive opt-in per key.

- **What:** `SettingDef.checkerLevels`, in place of `checkerRole`, on a key under maker-checker (`mc` or `mcDeactivate`).
  - It holds 1 to 5 levels, decided in order. Each level has 1 to 16 `checkerRoles` (any one of them decides) and
    `checkers`, the number of distinct people needed (1 to 3, default 1).
  - The settings service passes it as the approval request's `levels`. A change and a submitted version are decided
    level by level, and every checker is a different person from the maker and from each other.
- **It only narrows:** the approvals kernel refuses a level 1 whose roles are not among the action's checker roles, or
  that needs fewer checkers than the key's risk class asks for. A key cannot use it to pass with fewer checks than
  the platform's rule.
- **Example (FinbyxCl RK8):** the role owner, then the CRO or the CFO:

  ```ts
  { key: "fbx.risk.dashboard.template.{role}.extra_tiles", mc: "R2",
    checkerLevels: [{ checkerRoles: ["FBX_TEMPLATE_OWNER"] }, { checkerRoles: ["FBX_CRO", "FBX_CFO"] }] }
  ```

  "The role owner" is a person per template. Name it as a role your tenancy grants, so the platform resolves no
  person itself.

- **Definition checks:** `definitionErrors` refuses `checkerLevels` without maker-checker, together with
  `checkerRole`, with 0 or more than 5 levels, a level with 0 or more than 16 roles, a name that is not a role, a role
  named twice in a level, or `checkers` outside 1 to 3.
- **Settings home:** `attention().pending[].checkers[]` gains `checkerLevels` (each level's roles and checkers) for
  such keys. `checkerRole` is `null` there.
- **Registry YAML:** `checker_levels: [{ checker_roles: [...], checkers: 2 }]` in `settings-tree.yaml` form.
- **Adopting:** bump `@infrabyx/config` and `@infrabyx/contracts`. Nothing else changes: no migration, environment
  variable or settings key. A key without `checkerLevels` behaves as before.

## 7ju. No native date inputs: `ipb/no-native-date-input` (`testing` minor; owner, 22 Dec 2026; R1-D-530)

- **What:** the rule refuses `<input type="date">` and `type="datetime-local"` (a literal type, any case), and the
  same types on `Field` (`{ components: [...] }` names your own wrappers instead). A computed `type` is not checked.
- **Why:** the native control shows the browser's own format and calendar; `BusinessDatePicker` shows DD-MM-YYYY,
  the business calendar, holidays and cut-offs, and is checked for keyboard and screen readers.
- **Adopt (opt-in now):** add `"ipb/no-native-date-input": "error"` beside the other `ipb/` rules in your
  `eslint.config.mjs`, and replace what it finds with `BusinessDatePicker`. It is planned to be on by default from
  the next `testing` minor, when this guide's product config lists it and the platform's own studio forms move off
  native inputs.

## 7jt. The compact top bar below 48rem (`ui` minor; owner, 22 Dec 2026; R1-D-530)

- **What:** `<Header compact …>`: below 48rem one row of 56 px: `start` (the `SidebarMenuButton`), the brand, a
  search button, the utilities and the account menu. The search button opens `search` (your `TopSearch`) as a sheet
  at the top of the screen, a native popover: focus moves to the field; Esc, a tap outside and focus return to the
  button need no script. From 48rem the bar is exactly as before (the business date stays a chip).
- **The drawer:** `AppShell`'s `menuExtras` sits at the top of the sidebar drawer below 48rem (a region named
  "Menu"), and is not shown from 48rem. Put the business date and Create there (give that `CreateMenu` its own
  `id`, such as `create-menu-drawer`), and the module switcher if your bar has one. The compact bar hides its
  switcher, business date and Create below 48rem only when the drawer carries `menuExtras`; without it they stay
  and the bar wraps. `menuExtras` needs `sidebar` and `sidebarDrawer` (it throws otherwise).
- **The icons:** `narrowUtilities` replaces `utilities` below 48rem (the inbox with its badge, say); put the rest
  (notifications, help) in `menuExtras`. Without it, all of `utilities` stay.
- **Adopt:** `<AppShell sidebarDrawer menuExtras={<>{date}{createInDrawer}</>} header={<Header compact
start={<SidebarMenuButton />} narrowUtilities={inbox} … />} …>`. For staff shells whose links are in the sidebar;
  leave `compact` off on public pages (`nav`, `actions`). No settings or environment changes.
- **Tested:** in a browser at 360 and 390 px, in the default and workbench styles: one row of 52 to 60 px, each part
  inside the screen, no sideways scroll; the sheet takes focus and Esc returns it; the drawer shows the date and
  Create; axe finds nothing with the bar, the sheet and the drawer shown; at 1280 px the full bar.

## 7js. Page tabs in labelled sections, and a visible workspace label (`ui` minor; PR-FBX-985, PR-FBX-986, R1-D-528)

- **Sections:** give a module's pages a `section` (`NavPage.section`). `PageTabs` then shows one list per run of
  consecutive pages with the same section, each named by its visible label (`aria-labelledby`). The classes, links
  and `aria-current` stay the same. A page without a section among sectioned ones makes an unlabelled list. A module
  with no sections renders exactly as before. `pageSections(pages)` gives the runs, for a product's own layout.
- **Workspace label:** `<WorkspaceSwitcher labelVisible />` shows "Workspace" beside the current name. A screen
  reader still hears it once. Off by default.
- **Adopt:** move `ui`. FinbyxCl can drop `SectionedPageTabs.tsx` and the `aria-hidden` caption in `TopBar.tsx`.

## 7jr. An event's trace ID from a request ID (`config` minor; PR-FBX-984, R1-D-528)

- **What:** every platform event built through `@infrabyx/config/events` (settings, flags, rules, tenancy,
  workflow and the rest) now accepts any `ctx.traceId`. A W3C trace ID (32 hex) is kept, in lower case. Any other
  value, such as `req-<uuidv7>`, maps to the first 32 hex digits of SHA-256 over `trace:<id>`: the same for the same
  request. The audit ledger keeps `ctx.traceId` as sent. `eventTraceIdOf(id)` gives the mapping.
- **Before:** a context whose trace ID was not a W3C trace ID made the event, and so the whole change, fail.
- **Adopt:** move `config`. FinbyxCl can drop `eventTraced` (`apps/api/src/modules/common/trace.ts`). Its prefix was
  `fbx-request:`, so events written before the move carry a different derived ID for the same request.

## 7jq. PRODUCT, BRANCH and ROLE setting levels (`contracts` and `config` minors; PR-FBX-15 part (1), R1-D-525)

- **What:** the chain is PLATFORM → PLAN → BRAND → TENANT → ENTITY → PRODUCT → BRANCH → ROLE → UNIT → USER. A key
  opts in per level with `product_override`, `branch_override` or `role_override` in its settings tree.
- **Read:** `settings.get(ctx, key, { productCode, branchId, roleIds })`. The branch defaults to `ctx.branchId`. Pass
  roles least to most specific (at most 8): for a tighten-only key the strictest permitted value wins, otherwise the
  last role with a value. `explain()` adds `fromScopeId` and `consulted`.
- **Write:** `set(ctx, key, { tier: "PRODUCT", scopeId: "GOLD" }, value)`. BRANCH only for one of `ctx.branchIds` (or
  with `ctx.allBranches`), PRODUCT and ROLE for any id of the tenant; all by a role in the key's `change` list.
- **Adopt:** apply migration `config/0009` (expand-only) with `infrabyx-migrate`; handle the three new `SettingTier`
  members in any exhaustive `switch` and in consumers of `SettingChanged`. No settings or environment changes.

## 7jp. Bar chart labels size their column or wrap (`ui` patch; R1-D-524)

- **What:** `HorizontalBarChart`'s label column is the widest label's estimated width (at least 96, as before, and
  at most 45% of the chart); a longer label wraps between words to two lines and its row grows. A label is never cut;
  the tooltip and the table keep it whole.
- **Adopt:** move `ui`; nothing to change. Short labels draw exactly as before.

## 7jo. Commercial code lists (`returns-packs` 1.3.0, `returns-kernel` 1.3.0; PR-FBX-101, R1-D-522)

- **What:** both commercial packs carry `codes`: the 3.11 guide's 20 catalogues (section 8) and GS field 3's
  Guarantor Type, each `{ section, title, fields, values, alsoAccepted?, ranges?, notes }`. 3.10's lists are 3.11's
  with the 3.11 revision list reversed (`[VERIFY]`). Class of Activity (BS 16 to 18) is not a list yet (owner
  question #323).
- **Use:** map and validate entry with `pack.codes.<name>.values` and `isCommercialCode(list, value)`; before filing,
  run `checkCommercialCodes(lines, { pack })` beside `checkCommercialFile` (the second keeps the oracle's checks; the
  first adds `code_unknown` per coded field outside its list). Choose the pack in force for the reference date as
  before (`selectFormatPack`).
- **Adopt:** move both packages together (the kernel pins the packs exactly; a kernel before 1.3.0 refuses packs with
  code lists). FinbyxCl: the `CODE_LIST_NOT_HELD` hold can lift for every coded field but BS 16 to 18.

## 7jn. OpenTofu version pins: exact in stacks, ranges in modules (owner answer #321; R1-D-521)

- **Rule:** pin `required_version` exactly in your top-level stacks (`infra/terraform/envs/<product>/<env>/`) to the
  OpenTofu release you run (the platform's CI builds `1.13.1`); leave the shared modules' range (`>= 1.10.0`) as it is.
- **Renovate:** the platform's `renovate.json` no longer manages `required_version` (it proposed Terraform's version
  numbers, which OpenTofu refuses at `init`); copy the rule, and move your stack pin by hand when you move OpenTofu.
- **Adopt:** no package changes; edit your stacks' `terraform` block.

## 7jm. Keycloak 26.8.2-5: rebuild, and drop six waivers (`@infrabyx/testing` patch; R1-D-519)

- **The pin:** from this release the platform pins Keycloak's 26.8.2-5 rebuild,
  `keycloak/keycloak:26.8.2-5@sha256:8671e6d0c04be1cbad611282a4f01180c548af08a2b028686b00245e90c24406` (pushed 14 Dec
  2026), in the customer image (`infra/keycloak/customer-otp`), Compose and the IDENTITY test image
  (`TEST_IMAGES.keycloak`). Keycloak's version is still 26.8.2; only the UBI 9 base is newer.
- **Fixed:** CVE-2026-136270 (glibc) and CVE-2026-119373, CVE-2026-119374, CVE-2026-119379 and CVE-2026-119586
  (`sqlite-libs`). **Still waived to 15 Jan 2027:** CVE-2026-91403, CVE-2026-102554, CVE-2026-154739 and
  CVE-2026-154740. **CVE-2026-76844** (`zlib1g`, Debian 12) is no longer reported by Trivy, and its waiver is gone.
- **Adopt:** rebuild your Keycloak customer image from `infra/keycloak/customer-otp` as it is in this release, or
  move your Compose and stock Keycloak pins to the digest above; copy `infra/docker/trivyignore.yaml` into your
  image scan (the six entries above are removed). No setting, migration or environment variable.

## 7jl. The generated settings page (`@infrabyx/ui` minor; PR-FBX-15 part (5), plan §6.1; R1-D-514, owner question #318)

- **Data:** build `SettingsSection[]` from the registry (`uiGroup`, labels, help) and `explain` (the value in
  force, formatted): each `SettingsLine` has `key`, `label`, `href`, `kind` (`regulatory`, `commercial`, `fixed`),
  `citation`, `value`, `effectiveFrom`, and from the version store `pending`, `scheduled`, `setupIncomplete` and
  `changedRecently`; `action` is the step your server allows this caller (`propose`, `approve`, `withdraw`) with
  the page that takes it. Never pass a sealed or CONFIDENTIAL value.
- **Home:** `<SettingsHome sections attention arrangement searchAction query customise />`. `attention` comes from
  `SettingsService.attention(ctx)` (four counts, each with a link to the filtered list); `arrangement` from
  `UiPreferences.get(ctx, "<product>.settings.home").sections`; `query` from `?q=`.
- **A section:** `<SettingsSectionView section filter query searchAction filterHrefs />`, with
  `settingsFilterFrom(searchParams.get("filter"))` and one URL per filter.
- **Customise:** handle the POST's `intent` with `customiseSections(ids, saved, intent)` and store the result with
  `UiPreferences.set(ctx, surface, "sections", value)`; check the CSRF token as for any form.
- **Adopt:** no setting or environment variable; the page needs `@infrabyx/config` 1.x with the attention reads and
  migration `config/0008` for Customise.

## 7jk. ZeptoMail settings for the EMAIL adapter `smtp` (`@infrabyx/connectors` and `@infrabyx/config` minors; PR-FBX-998; R1-D-513, owner question #317)

- **Relay:** read `int.email.smtp.host`, `.port`, `.tls` and `.credential_path` (defaults: ZeptoMail India,
  `smtp.zeptomail.in`, 587, `starttls`, `email/smtp`) and pass them to
  `smtpRelayOptions(settings, { prefix, env })`, which returns the host, port, TLS mode and the SECRETS paths
  `<prefix>/<env>/<credential_path>/username` and `.../password`. Spread the result into `new SmtpEmail({...})`.
  `ZEPTOMAIL_IN` holds the same values for tests and documentation.
- **Sender per tenant:** pass `tenantSender: async (tenantId) => ...` reading `int.email.sender.address` and
  `int.email.sender.domain` for that tenant (null when either is unset). The address must be on the domain, and
  the domain must be verified at ZeptoMail first; a tenant without one mails from the brand's address.
- **Still off:** `int.email.smtp.enabled` stays false and `smtp` is `unproven` until the owner's ZeptoMail test
  account exists and a session proves it; the routing check refuses it above staging until then.
- **Adopt:** store the relay's username and password at the SECRETS path; no environment variable.

## 7jj. Per-user UI preferences for a page's own choices (`@infrabyx/config` minor, migration `0008`; `@infrabyx/ui` minor; PR-FBX-15 plan §6.3; R1-D-512, owner question #316)

- **Store:** `new UiPreferences({ kernel, audit })` from `@infrabyx/config/views`: `get(ctx, surface)` returns the
  caller's values by key; `set(ctx, surface, key, value)`; `clear(ctx, surface, key?)` returns how many were
  removed. A surface is a dotted lower-case name such as `fbx.settings.home`; a value is plain JSON of at most
  4 KiB. People only; each person sees only their own. A protected identifier in a value is `IPB-UX-003`.
- **Customise:** keep `{ order, pinned, hidden }` under a key such as `sections`. Arrange the page with
  `arrangeSections(sections, value)` (pinned, shown, hidden); on a Customise post, store
  `customiseSections(sectionIds, value, intent)`, where `intent` is `pin:<id>`, `unpin:<id>`, `hide:<id>`,
  `show:<id>`, `up:<id>`, `down:<id>` or `reset`.
- **Erasure:** `SettingsService.eraseUser` now deletes the person's preferences too (`preferences` in its result).
- **Adopt:** run migration `config/0008`. No setting or environment variable.

## 7ji. Notifications for approvals and settings, the notification centre and preferences (`@infrabyx/notify`, `@infrabyx/ui`, `@infrabyx/config`, `@infrabyx/workflow`, `@infrabyx/hlp` minors; PR-FBX-15 plan §6.4; R1-D-511, owner question #315)

- **Classes:** `approval.decided` (urgent, to the maker; variables `action`, `id`, `outcome`; link
  `/approvals/{id}`), `settings.change_scheduled` and `settings.change_effective` (digest-first; `key`, `id`,
  `effective_from`; link `/settings/changes/{id}`). `ApprovalWorkflow` sends `approved` and `rejected`; when you
  return a request for changes, call `notifier.decided(tx, record, "returned")` yourself.
- **Settings:** pass `versionObserver: notifySettingsNotifier(notify, members)` to `SettingsService`, where
  `members(tx, "FN:CCO")` lists the people of an owner function. "Scheduled" goes to the maker and checker,
  "effective" to the maker and the function, when a scheduled version activates.
- **Reading:** `notify.unreadCount(ctx)`, `notify.markRead(ctx, ids)` (1 to 100) and `notify.markAllRead(ctx)`, on
  the caller's own list; people only.
- **Action items:** in-app stays on for maker-checker classes; a preference turning it off is `IPB-NTF-001`.
- **`NotificationCentre`:** put it in the shell's top bar with `items` (`id`, `title`, `href`, `createdAt`,
  `readAt`), `unread`, `icon`, `markAllReadAction` and your `csrf` token; it posts `intent=mark_all_read`. Point
  each `href` at a route of yours that marks the item read and redirects to the record.
  `NotificationPreferences`: `classes` (with `actionItem` for maker-checker ones), `value`, `emailAvailable` (false
  until `int.email.smtp.enabled`), `quietHours` (`"22:00-07:00"`), `digestTime` and `action`; it posts
  `ch.<class>.<channel>`, `quiet_from`, `quiet_to` and `digest_time`.
- **Adopt:** load the new catalogue; review the 20 `ui.notify.*` Hindi drafts (`docs/translation-review.md`). No
  migration, setting or environment variable.

## 7jh. Setting classes, citations, the regulatory floor and "what needs attention" (`@infrabyx/config` minor, `@infrabyx/contracts` minor; PR-FBX-15 parts (3) and (4); R1-D-509, owner question #314)

A product declares what each of its keys is, and the settings page can show what needs action. **Nothing changes
for a key that declares none of the new fields.**

- **Definition fields** (`settings-tree.yaml` names in brackets): `class` (`REGULATORY_FLOOR`, `COMMERCIAL` by
  default, `FIXED`); `citation` (`instrument_ref`, `section`, optional https `url`); `floor` (a floor key's
  loosest value; its default when absent); `owner` (`FN:CCO`); `checkerRole` (`checker_role`, keys under `mc`
  only); `uiGroup` (`ui_group`, the page's section); `levelsAllowed` (`levels_allowed`); `stepUp` (`step_up`);
  `required` (TENANT-settable keys). A registry with an inconsistent definition does not build.
- **The regulatory floor:** a `REGULATORY_FLOOR` key declares `tighten` and a citation. A value past its floor, at
  any tier including PLATFORM, is refused with `IPB-UX-015` "Below the regulatory floor" (422), `meta.reason`
  `floor_violation`, with `instrument_ref` and `section`; a stored value past it is ignored on read. Show the
  problem's detail beside the field. A value looser than the inherited one but inside the floor is still
  `IPB-UX-008`.
- **FIXED** keys are written by the deploy pipeline only (`change: [pipeline]`); a person's write is `IPB-UX-011`.
- **`checkerRole`** is sent as the approval request's first level, so only that role checks a change (it must be
  among the action's checkers).
- **`stepUp`:** pass `{ stepUp: { mfa: true, iat, authTime } }` from the verified session token to `set`, `setIn`,
  `propose`, `submit` and `withdraw`; older than 300 seconds, or without MFA, is `IPB-UX-011` with
  `meta.reason` `step_up_required` and `required_acr: "mfa"`: start the step-up and retry.
- **`levelsAllowed`** narrows the tiers a key may be set at, on write and on read.
- **`SettingsService.attention(ctx, { withinDays })`** (1 to 90, default 7) answers the "Needs your attention"
  block: `pending` (per `uiGroup`: the count and the checkers by risk class and role), `myDrafts`, `scheduledSoon`
  and `setupIncomplete` (required keys with no TENANT value). Ids, keys, instants and counts only; read a value
  through `explain`. Refused to agents and external principals; RLS keeps it to the caller's tenant.

## 7jg. Counts without decimals in the charts (`@infrabyx/ui` patch; FinbyxCl's returns dashboard; R1-D-508)

A chart with `measure={{ kind: "count" }}` shows whole numbers without decimals in its direct labels, the stacked
column's total and the table view: "3", not "3.00". A count that is not a whole number (an average) keeps two
places. Amounts are unchanged: two places in ₹ lakh or ₹ crore on the chart, and the exact rupees and paise in the
tooltip and the table's exact column; per cent too. `Sparkline` shows its default first and last figures without
decimals when every value is a whole number; pass `from` and `to` to show them as the table does. Nothing to change.

## 7jf. An SMTP adapter for email, off until the owner picks a relay (`@infrabyx/connectors` minor, `@infrabyx/config` minor; PR-FBX-998; R1-D-507, owner question #313)

`SmtpEmail` (`@infrabyx/connectors/email`) sends NOTIFY's rendered email through a provider's SMTP submission
service, so the provider can be chosen later by configuration. **Nothing changes for a product until the owner picks
a relay:** `int.email.smtp.enabled` is off, and the adapter is unproven in `sandbox-status.json`, so the routing
check refuses `int.email.provider = smtp` above staging.

- **Options:** `enabled` (read `int.email.smtp.enabled` on every call), `host` (as its certificate names it), `tls`
  (`"implicit"`, port 465, or `"starttls"`, port 587; `port` overrides), `secrets` with `usernamePath` and
  `passwordPath` (e.g. `secrets/<env>/email/smtp/username`), `brands` (`from`, `fromName`, `replyTo` per brand, from
  `int.email.from.<brand>`), `residency` (`IN` default; `GLOBAL` needs `dpaRef`), `storage` for attachments.
- **TLS is required.** With STARTTLS the server must offer it, and nothing but EHLO is sent before it; TLS 1.2 or
  later, the certificate checked against `host`. Credentials go only inside TLS (AUTH PLAIN, or LOGIN).
- **What it sends:** rendered messages (`content`, text and HTML) with attachments. Render the template first: a
  template message is refused, as are `sendRaw`, `getStatus`, `verifyWebhook`, `verifyDomain` and `suppress`
  (`IPB-PORT-001`, reason `unsupported`). Keep the domain's SPF, DKIM and suppression in the relay's console.
- **Errors:** a 4xx reply is `IPB-PORT-002` (retry); a 5xx reply is `IPB-PORT-001` with `definite: true` (no retry,
  no failover); a refused login has reason `credentials`; a failed handshake `tls`; a server without STARTTLS
  `tls_required`; a host with a private address `IPB-PORT-003` reason `address`.
- **Resends:** with an idempotency key the Message-ID is the same on every attempt; SMTP itself is at-least-once.

## 7je. DPoP proofs from the browser (`@infrabyx/crypto` minor; PR-FBX-999; R1-D-506)

A web portal whose access tokens are DPoP-bound (RFC 9449) makes its proofs with `@infrabyx/crypto/dpop-browser`
instead of its own code. It needs WebCrypto, so a secure context (https, or http on localhost).

```ts
import { browserDpop } from "@infrabyx/crypto/dpop-browser";

const dpop = browserDpop(); // one per page; the key is made on first use and kept in IndexedDB
const dpop_jkt = await dpop.thumbprint(); // send at authorisation; the token's cnf.jkt
const proof = await dpop.proof({ htm: "POST", htu: tokenUrl }); // the DPoP header of the token request
const call = await dpop.proof({ htm: "GET", htu: apiUrl, accessToken }); // adds ath
await dpop.signOut(); // on sign-out: the key is deleted; the next session gets a new one
```

- **The key:** P-256, made by the browser with a non-extractable private key; no script can read it. It survives
  a reload; `rotate()` replaces it at once. Where IndexedDB is unavailable (some private windows) the key lasts for
  the page only and `dpop.persistent` is `false`: ask the person to sign in again after a reload.
- **Each proof** carries a fresh `jti` and the clock's `iat`; `htu` is the URL without its query and fragment, as
  the server compares it. Make a new proof for every request (the platform's verifier uses no server nonce).
- **On the server**, keep verifying with `verifyDpopProof` and the access token's `cnf.jkt` (C-11 profile). Sign-out
  in one tab deletes the stored key; other open tabs keep theirs in memory until they reload, so end their session
  too (for example with a `BroadcastChannel` message).

## 7jd. Effective-dated settings (`@infrabyx/config` 1.29.0, `@infrabyx/contracts` 1.82.0; PR-FBX-15 part (2); R1-D-500, R1-D-503)

A setting can now be changed for a later instant: a version is proposed, approved where the key needs it, scheduled
and then put in force, and the value in force at any past instant can be read. This answers RBI/DOR/2025-26/362,
para 15 (changes in interest rates and charges only prospectively, with notice) for the keys a product marks.

- **Apply migration `config/0007`** (expand-only). Until a key declares a mode, nothing changes: `set` works as
  before and also records an ACTIVE version, so `valueAt` is exact from then on.
- **Mark a key** in your settings tree: `effective_mode: next_business_date` (00:00 local of the first business
  date after the decision), `next_open_period` (the start of the next open period) or `immediate` (the default),
  and `min_notice_days: 30` for a notice the key requires (0–366, added before the mode's rule). `set` is refused
  for a non-immediate key (`IPB-UX-014`); use `propose` then `submit`.
- **Pass the calendars** the modes need: `new SettingsService({ ..., businessCalendar, periodCalendar,
utcOffsetMinutes })` (`isBusinessDay("YYYY-MM-DD")`, `nextOpenPeriodStart(tenantId, after)`; offset default 330,
  IST). A key whose mode needs a missing calendar fails at construction.
- **Lifecycle:** `propose(ctx, key, scope, value, { effectiveFrom?, reason? })` gives a DRAFT; `submit(ctx, id)`, by
  its maker, raises the approval request for a maker-checker key (the checker approves the value, the instant and
  the reason) or decides at once: SCHEDULED for a later instant, ACTIVE when reached. An instant before the
  earliest the key allows, or an approval that arrives after the chosen instant, is refused with `IPB-UX-013`: a
  change is never retroactive. Two versions for the same instant, or a payload that does not match its version, are
  refused with `IPB-UX-014`.
- **Activation:** wire `scheduleActivation(tx, versionId, at)` to your own timer kind, or sweep: call
  `activateDue(serviceCtx)` from a job (idempotent, one ledgered transaction per version). Reads do not wait for it:
  `get`, `explain` and `valueAt` already return a due SCHEDULED version's value.
- **Past instants:** `get(ctx, key, scope, { asOf })`, `explain(..., { asOf })` and `valueAt(ctx, key, scope, asOf)`
  (with the version id, its `effectiveFrom` and its approval request). Before a scope's first record the package's
  default answers, marked `from: "default"`. Scopes written before 0007 are answered from their change history;
  run `backfillVersions(serviceCtx, { limit })` until it returns 0 to give them versions.
- **Approvals engine:** register `settings.setting.withdraw` with `applyApprovedWithdrawal`, and call
  `rejectRequest(tx, requestId)` when a request is rejected or expires, so its version closes as REJECTED (by itself
  from §7lf on, when `createWorkflow` has your `SettingsService`).
- **Withdraw:** `withdraw(ctx, id, { reason })`: a DRAFT or PENDING version by its maker; a SCHEDULED one by a
  changer of the key before its instant (through maker-checker where the key has it).
- **Finbyx:** mark the loan-term and charge keys `next_business_date` (with `min_notice_days` where the
  sanction letter promises notice), pass the business calendar, wire `activateDue` into the daily sweep, and
  register the withdrawal executor and the rejection hook.

## 7jc. A 44 px calendar button and a 64 px tab bar (`@infrabyx/ui` 1.15.0; PR-FBX-995 (b), PR-FBX-996; R1-D-499, owner question #307)

- **`BusinessDatePicker`:** the calendar button is at least 44 × 44 px (the Finbyx standard §2.5; WCAG 2.2 SC 2.5.8
  is the floor) in both styles and densities; it was 44 × 40, and 36 px wide when compact. A comfortable date field
  stays 44 px tall, level with the fields beside it; a compact one grows to 44 px. Nothing to change.
- **`TabBar height={64}`** gives the field app's larger targets (default 56, unchanged); the page's bottom padding
  and the toasts' offset follow it. Any other value throws.
- **The current tab**, in both styles: a 3 px bar at the top of the tab and its label bold in the accent colour
  (`--color-primary`; `Highlight` in forced colours). No label is underlined any more; drop any local override that
  removed the underline.

## 7jb. Every component renders in an App Router page (`@infrabyx/ui` 1.14.1 patch; PR-FBX-995 (a); R1-D-498)

The PR-FBX-991 test that renders the shell in a real Next.js app now renders every component that `@infrabyx/ui`
and its subpaths export, as a server component, and checks that each page hydrates without an error; a component
added to the exports without being rendered there fails the build. The `BusinessDatePicker` 500 was fixed in
1.11.1. The extension found two more faults, fixed in 1.14.1:

- **`ClickToLoad` did not hydrate.** React threw the page's server-rendered tree away (error #418 in production, a
  hydration mismatch in development) and rendered it again in the browser. Its iframe is now the template's
  markup; the consent controller clones it as before. Nothing to change; remove any client-only wrapper you put
  round it.
- **`Tooltip` threw under `next dev`** ("Cannot read properties of undefined (reading 'aria-describedby')") when its
  child came from a server component. Production builds were not affected. Nothing to change.

Keep `AutosaveChip` and `HelpButton` out of a `<p>` (each renders block content); pass `StickyActionBar` a string
`status` and place the chip beside it.

## 7ja. The search fields check the query before it is sent (`@infrabyx/ui` 1.14.1 patch; PR-FBX-997; R1-D-497)

`TopSearch` and `CommandPalette` are plain forms that POST the query, and `globalSearch` refuses a protected
identifier (Aadhaar, VID, PAN, card number; IPB-07-17, `IPB-UX-003`) before any provider sees it. Until 1.14.1 the
identifier still reached your server, its logs and anything in between. Now both fields run the same `checkQuery`
in the browser on submit:

- **A protected identifier** is cleared from the field and never sent; the field's alert says "Search by name or
  reference instead." and focus stays in the field.
- **A query too short or too long** is not sent and stays in the field for the person to correct.
- **A query that passes** is POSTed as before. Without script, or in the moment before the page hydrates, the form
  posts as before and your server's `globalSearch` still refuses first, so keep calling it.
- **Nothing to change:** keep rendering the components as you do. Each field now has an alert element
  (`#<id>-error` for `TopSearch`, `#palette-refusal` for the palette, always present and empty until needed) that the
  input's `aria-describedby` names; do not add a second one. Remove any local pre-submit check you added.
- **Size:** the browser bundle grows by about 1.8 kB gzipped (the identifier patterns from
  `@infrabyx/contracts/search-refusal`, without the error catalogue or zod).

## 7iz. Charts and domain icons, R4 of the opt-in style (`@infrabyx/ui` 1.14.0; PR-FBX-988; R1-D-494, owner question #304)

`ui` 1.14.0 adds the data-visualisation sheet's charts in `@infrabyx/ui/charts` and the domain icons in
`@infrabyx/ui/icons`. Both are server components: no script, nothing in the client bundle, and the same markup in a
PDF. No setting, migration or environment variable.

- **Switch on:** link `@infrabyx/ui/charts.css` after `styles.css` (and `workbench.css`, if used). The token
  stylesheets already carry the eleven chart tokens; a product or tenant cannot change them (a locked item).
- **Pick the chart:** one number is a KPI tile, not a chart. Trend over months: `ColumnChart` (one series) or
  `LineChart` (up to four; `floor` to start the axis above zero, as for per cent near 100); one growing total:
  `AreaChart`. Ageing buckets: `StackedColumnChart` with the buckets best first, NPA last (hatched), and Standard as
  `remainder` (table only; say so in the subtitle). Branches or regions: `HorizontalBarChart` (no maps). Shares of a
  whole, four at most: `DonutChart` (the last may be `other: true`), else bars. A ratio against a limit (CRAR):
  `GaugeChart`. A trend inside a table: `Sparkline` in the cell.
- **Data:** amounts are integer paise with `measure={{ kind: "inr", unit: "crore" }}` (or `"lakh"`); the axis shows
  the unit, the names, tooltips and table the exact rupees and paise. Per cent: `{ kind: "percent" }`. A fifth
  series, a fifth donut category or a two-series area throws: fold the rest into "Other" or draw small multiples.
  One y-axis only: two measures on different scales are two charts.
- **Every chart needs** `id` (unique on the page), `title`, `subtitle` (the unit), `summary` (one sentence a screen
  reader hears for the image: the range, the extreme, the trend), `source` and `asOf` (DD-MM-YYYY). `headingLevel`
  makes the title a heading. The Chart / Table switch and the table come with it.
- **Clickable segments:** give each datum (or each series' `hrefs`) the URL of the records behind it, such as the
  filtered list (`/overdue?bucket=NPA&month=2026-11`). The segment becomes a link that Tab reaches and Enter follows,
  with its tooltip on hover and focus; the list page must check the person's access as it always does.
- **Print and PDF:** charts print light, with the table under the chart and no switch.
- **Domain icons:** `<DomainIcon name="dpd" />` beside text (decorative), or with `label` (a localised string) when
  it stands alone. `DOMAIN_ICONS` lists the 23 names. Set lucide-react's generic icons to `strokeWidth={1.75}` so
  both sets match.

## 7iy. DataTable cards on phones, the drawer's focus-out close and the inbox's From and Amount (`@infrabyx/ui` 1.13.0, `@infrabyx/workflow`, `@infrabyx/contracts` and `@infrabyx/export` minors; PR-FBX-994, P14-B093, PR-FBX-993; R1-D-495, owner question #305)

- **Cards below 48rem.** Pass `card={{ columns: ["from", "age", "amount"], status: "type" }}` to `DataTable`: two to
  four column ids, never the row header, and an optional status column shown on the card's header line (a
  `StatusChip` reads best). Give the table a `rowHeader` column and `rowHref`, so the row header is the card's link
  and a tap anywhere on the card opens the record. Above 48rem the table is unchanged. The cards are the table's own
  rows with explicit roles, so screen readers in Safari and Chrome still read a table with its column headers; do not
  build a second card list beside the table, and do not hide the table with your own CSS. A wrong `card` throws when
  the page renders, so a test of the page catches it.
- **The sidebar drawer** (`AppShell sidebarDrawer`) now closes when keyboard focus leaves it, Tab past the last row or
  Shift+Tab before the first, and focus returns to the menu button. There is no focus trap. Remove any local
  `focusout` handler you added for P14-B093.
- **The workspace switcher** shows each workspace's `description` under its label in the menu. Keep descriptions
  short (one line at 320 px).
- **The Work Inbox's From and Amount.** Apply migration `workflow/0012` (expand-only). When you raise an item, pass
  `makerId` (the person it is from; it defaults to `excludePrincipal`, so approval items already have it) and, where
  the item has one, `amount: { minor, currency }` (paise and `"INR"`). Give `createWorkflow` a `makerNames(ctx, ids)`
  lookup that returns a `Map` of principal id to display name from your own user directory, for the people the caller
  may see; `list` calls it once per page and returns `maker: { id, displayName }` and `amount`. Without the lookup
  `displayName` is `null`: show a neutral fallback such as "Unknown" rather than the id. Approval items carry no amount
  (owner question #305); raise your own item with `amount` where you need one. Show an INR amount with `formatAmountInr` from `@infrabyx/ui/i18n`.
- **Exports:** the reference archive map is `REF-EXPORT-1.10`; if you register your own map over
  `workflow.inbox_item`, bump it to add `maker_id`, `amount_minor` (CONFIDENTIAL) and `amount_currency`, or the
  export-map gate stops the PR that applies `workflow/0012`.

No setting or environment variable.

## 7iw. React Aria's locales: keep `en-US` only (`@infrabyx/ui` minor; R1-D-487 (5), R1-D-490 (a), R1-D-493)

`BusinessDatePicker` (§7ir) is built on React Aria Components, which ships its own short strings (the calendar's
and the date segments' accessible names) for 34 locales. A product bundles all of them unless it strips them.
React Aria has no `en-IN` and no Hindi dictionary: in `en-IN` and `hi-IN` it uses its `en-US` strings, while every
string you see in the picker comes from `ui`'s catalogue. So keep **`en-US` only**.

- **Next.js (webpack):** add `@react-aria/optimize-locales-plugin` (Adobe, Apache-2.0, the same project as React
  Aria; 2.1.1 measured here) as a dev dependency and, in `next.config.mjs`:

  ```js
  import optimizeLocales from "@react-aria/optimize-locales-plugin";

  export default {
    webpack(config, { isServer }) {
      // Browser bundles only: the server keeps every locale (React Aria's documented setup).
      if (!isServer) config.plugins.push(optimizeLocales.webpack({ locales: ["en-US"] }));
      return config;
    },
  };
  ```

- **Vite:** `optimizeLocales.vite({ locales: ["en-US"] })` in `plugins`. **Turbopack** does not run webpack
  plugins; build the pages that use the picker with webpack (`next build --webpack`) until React Aria documents a
  Turbopack setup [VERIFY].
- **Do not list `en-IN` or `hi-IN`:** the plugin keeps a dictionary only when its language and region match, and
  React Aria has neither, so it would remove every dictionary, English included, and the picker's accessible names
  would be missing.
- **Measured** (`ui` 1.11.0, the date-picker subpath's client views, esbuild minified, React external, gzip level 9,
  the plugin's rule): every locale **78,693 B**; `en-US` only **63,298 B** (15,395 B, 19.6 % less). The rest is
  React Aria's code, loaded only on pages that use the picker (its own subpath).

## 7iv. The signed-in person's display name (`@infrabyx/contracts`, `@infrabyx/connectors` and `@infrabyx/ui` minors; PR-FBX-989; R1-D-492)

The account menu can show the person's initials and name without a product-local user store.

- **Read it from the IDENTITY port** with the request's own verified claims, in your `/auth/me` or the shell's
  loader: `const name = await identity.displayNameOf?.({ sub: claims.sub, tid: claims.tid })`. It returns the
  display name only, or `undefined`; a user outside the session's tenant is refused (IPB-IDN-001,
  `tenant_mismatch`). Never call it with another person's id: it is for the session's own person.
- **Show it:** `<AccountMenu name={name} sections={…} />`; `initials` now defaults to `initialsOf(name)` ("Asha
  Kumar" → "AK", whole graphemes for a Devanagari name). Without a name keep your current fallback (the person icon
  and "Your account").
- **Cache** it with the session if you like (it changes rarely; a rename shows at the next sign-in), never in a
  log. Each call is one IdP admin read (Keycloak) or two (Zitadel).

## 7iu. Staff pages render in Next.js again (`@infrabyx/ui` 1.11.1 patch; PR-FBX-991; R1-D-491)

From `ui` 1.8.0 to 1.11.0, `CreateMenu` and `AccountMenu` handed the translator (an object with a function) to the
client menu. Next.js refuses a function from a server component, so a page rendering either menu answered 500;
`ModuleSwitcher` did the same when you passed `t`. `BusinessDatePicker` answered 500 too: it called `displayIso`
from its client module on the server.

- **Install `@infrabyx/ui` 1.11.1** and remove any local wrapper you added around the menus; render `CreateMenu`,
  `AccountMenu`, `ModuleSwitcher` and `BusinessDatePicker` from server components as the guide shows (§7in, §7ir),
  passing `t={messages(locale)}` where you translate.
- **Your own client components:** never pass `t` from a server component to a client one. Send what the client
  needs as data: resolved strings, or `messagesData(t, keys)` and `messagesFrom(data)` from `@infrabyx/ui/i18n`
  for a few templates with placeholders. Import helpers you call on the server (`displayIso`, `checkAmount`,
  `wordsFor`) from the subpath as before; they are plain functions now.
- **In your own CI:** `ui` now builds a Next.js app with every server wrapper that hands work to a client component
  and renders it as a server component and in Chromium before each release. Render your signed-in shell the same
  way in your end-to-end tests (`next build`, `next start`, one request per shell): a hydration test built on
  `react-dom/server` does not apply Next.js's rule.

No migration, setting or environment variable.

## 7it. The rest of the components sheet, R3 of the opt-in style (`@infrabyx/ui` 1.11.0; PR-FBX-988; R1-D-489, owner question #303)

`ui` 1.11.0 adds the remaining patterns of the standard §4 to §6. All are server components from the root; the
dialog and toasts bring a little client code with them. They work in the default style and take the opt-in look
(§7in) where it is on. No setting, migration or environment variable.

- **Confirmations:** only for irreversible or regulated acts. Link the act to a URL that asks for it
  (`?confirm=write-off`) and render `ConfirmDialog` there with the consequence and whether it can be reversed in its
  text, `destructive` for a write-off or deletion, `action` and `csrfToken` for the post, `cancelHref` back to the
  page and `returnFocusId` naming the control that opened it. Everything else is undoable or gets a toast.
- **Toasts:** put one `ToastRegion` in the shell and render each outcome after the redirect as a `Toast`: `success`
  closes itself after 6 s (not while hovered or focused), `error` stays until dismissed. Show the error where it
  happened too: a toast is never the only copy. An Undo or Retry goes in `action`.
- **Long flows:** `Stepper` with the steps and the current index; `AutosaveChip` with `saved` and the time, `saving`
  or `failed` with a Retry. The product does the saving.
- **Settings and the checker:** list settings with `SettingsRow` (`settingClass` `regulatory` or `commercial`, the
  value, the effective date, `pending` while a change awaits a checker); each opens its drawer with
  `EffectiveDatedHistory` and the form. The checker reviews with `ChangeReview`: the before and after of each field,
  the effective date, the consequences in sentences, maker and checker, `approve` and `returnTo` (the comment posts as
  `comment` and is required). Pass `viewerIsMaker` when the viewer made the change so Approve shows why it is
  unavailable; the server still refuses it (IPB-07-15).
- **Record pages:** `ActivityTimeline` with each entry's ISO time and its screen text; `kind: "ai"` adds the AI label.
- **Vidhi:** `VidhiPanel` beside the page (not a modal) with `dataClass`, `autonomy`, the answer, `sources`, `why`,
  and a `proposal` whose approve and dismiss post to the product; pass the AI label from `@infrabyx/vidhi`
  `disclosure` as `aiLabel`. The locked actions stay enforced by the kernel (IPB-03).
- **Uploads:** `FileDrop` with `label`, `name`, `hint` ("PDF, up to 10 MB") and `accept`; after upload, re-render
  it with `files` and their scan state (`scanning`, `clean`, `blocked` with a `reason`, `failed`). Check the type and
  size on the server and keep scanning every file before use.

## 7is. The full DataTable and small screens, R2c of the opt-in style (`@infrabyx/ui` 1.10.0; PR-FBX-988; R1-D-488, owner question #302)

`ui` 1.10.0 completes R2: the list table of the standard, and the parts small screens need. Everything works in the
default style and takes the opt-in look (§7in) where it is on. Without the new props nothing changes.

- **Rows that open a record:** give `DataTable` an `id`, `rowId` and `rowHref` (`(row) => "/loans/" + row.id` or the
  list's URL with `?open=`). The row header becomes the link; a click anywhere on the row opens it, and Tab reaches
  each row once. Keep links and buttons out of the cells: put them in `rowActions` (a `LinkMenu` or one or two
  buttons), which sits in a last column above the row link.
- **Selection and bulk actions:** pass `selection={{ form: "bulk", label: (row) => row.loanNo, selected }}` and put
  `BulkActionBar` from `@infrabyx/ui/table` **after** the table (`formId="bulk"`, `action`, `csrfToken`, and the
  actions as `Button type="submit" name="intent" value="…"`). The selected ids post as `ids` with the pressed
  action, with or without script. Check on the server that each id is one the person may act on.
- **Sorting:** give a sortable column `sortHref` (the list's URL sorted by it) and `sort` on the current one; the
  server sorts.
- **Header and first column in view:** `stickyHeader` (the table scrolls inside its region) and `stickyFirstColumn`
  (on narrow screens the checkbox and the row header stay in view).
- **Empty:** `empty={<EmptyState … />}` shows across the table when there are no rows.
- **Toolbar:** `TableToolbar` with `FilterChips` on the left and `end={<>SavedViewPicker, ColumnChooser,
DensityToggle, your export link</>}`. `DensityToggle` takes the list's URL with each density.
- **Long lists (more than about 200 rows):** `VirtualTable` from `@infrabyx/ui/virtual-table` (`id`, `caption`,
  `columns` with `sortable`, `numeric`, `rowHeader`; `rows` with `id`, `href`, `cells` as formatted text and
  `sortValues` for amounts and dates; `selection` naming a `BulkActionBar`). Only the rows in view are in the page;
  selected rows out of view still post. It adds about 28 kB gzipped to the pages that use it; prefer `DataTable` with
  server paging where you can.
- **Drawer:** pass `returnFocusId` (the row link's id, `{tableId}-row-{rowId}`). Focus moves to the drawer's title,
  Esc closes it and focus returns to the row. `Sheet` (a bottom sheet for small screens; `title`, `closeHref`,
  `footer`, `returnFocusId`) works the same way: use it in place of a dialog on phones.
- **Sidebar below 48rem:** set `AppShell`'s `sidebarDrawer` and put `<SidebarMenuButton />` in `Header`'s new `start`
  slot. Below 48rem the sidebar opens from the button as a drawer (Esc or a click outside closes it); from 48rem it
  shows as before. If you navigate on the client, close it on a route change
  (`document.getElementById(SIDEBAR_ID)?.hidePopover()`).
- **Bottom tab bar (portal and field app):** `TabBar` with up to five `{ label, href, icon, current }` in `AppShell`'s
  `afterFooter`. It shows below 48rem only.
- **Adopt:** take the minor. No setting, migration or environment variable. Have the Hindi strings reviewed before
  production (owner question #302).

## 7ir. Form controls, R2b of the opt-in style (`@infrabyx/ui` 1.9.0; PR-FBX-988; R1-D-487, owner question #301)

`ui` 1.9.0 adds the form controls of the components sheet. They work in the default style and take the opt-in look
(§7in) where it is on. Two are client widgets in their own subpaths, so a page that does not import them pays nothing.

- **Buttons:** `Button` takes `loading` (with `loadingLabel`; a spinner, `aria-busy`, and the button posts nothing
  while it shows), `disabledReason` (use it instead of `disabled` whenever you can say why: the button stays
  focusable, posts nothing and the reason shows under it) and `icon` (a decorative SVG). `ButtonLink` takes `icon`.
  Pass `t` for the Hindi strings. Without these props the markup is as in 1.8.0.
- **Inline validation:** wrap a form in `ValidatedForm` from `@infrabyx/ui/form` (`action`, `method`, `errors` from
  your server check, `t`). Give each `Field` the constraints it already has on the server (`required`, `pattern`,
  `minLength`, `maxLength`, `type`) and `validation` with your messages (`valueMissing`, `patternMismatch`, …). A
  field the person changed is checked when they leave it; on submit with errors nothing is posted and focus moves to
  a summary whose links focus each field. Keep validating on the server and return `errors` on a refused post: the
  summary then takes focus on load. Replace a hand-written `ErrorSummary` plus field errors with this.
- **Read-only fields:** `Field` `readOnly="Set by the sanction letter"` shows the value and the reason; `readOnly`
  alone without a reason.
- **Amounts:** `AmountField` from `@infrabyx/ui/form` (`name`, `label`, `defaultValue` in paise, `min`, `max`,
  `required`, `hint`, `error`, `t`). It shows ₹, formats in lakh and crore with paise when the person leaves the field
  and the amount in words under it ("Rupees five lakh only"). The posted value is the text shown: parse it on the
  server with `parseAmountInr` (from `@infrabyx/ui/i18n`), which returns integer paise or throws `AmountParseError`
  (`invalid`, `precision`, `too_large`). Never use the browser's number for money.
- **Dates:** `BusinessDatePicker` from `@infrabyx/ui/date-picker` (`name`, `label`, `businessDate`, `weeklyOff`
  (0 Sunday … 6 Saturday), `nonBusinessDates` (ISO dates of your holiday calendar), `min`, `max`, `required`,
  `defaultValue`, `allowNonBusinessDays`, `error`, `t`, optional `help`). The person types DD-MM-YYYY or picks from a
  calendar; holidays and weekly offs are struck and refused unless you pass `allowNonBusinessDays`; the form posts
  an ISO date (`2026-11-27`). Check the date again on the server: the picker's own errors show at once but are not
  in the form's summary. Pass the business date from your business-day calendar, not the browser's clock.
- **Size:** the picker adds about 79 kB gzipped to the pages that use it, most of it React Aria's strings for every
  locale. To keep only English and Hindi, add React Aria's locale optimisation plugin
  (`@react-aria/optimize-locales-plugin`, `locales: ["en-IN", "hi-IN"]`) to your bundler; check the saving in your
  own build.
- **CSP:** React Aria writes an inline `style` attribute on a hidden date field and adds one small `<style>` for touch.
  A strict policy refuses both. The kit's stylesheet carries the same rules, for both date pickers, from the first
  paint: **load the stylesheet, and open nothing in your policy.** What stays is a report in the browser's console.
  React Aria reads the page's number from `<meta name="csp-nonce">`; you need no such tag, as the `style-src` of
  `pageSecurity` has no nonce. A hash with `'unsafe-hashes'` is refused by `checkSecurityHeaders` (LDC-96; R1-D-768).
- **Banners:** `Banner` (`tone` info, warning, danger or neutral; `title` first; `children`; one `action`; `live`
  `assertive` for break-glass only; `printWatermark` for the sandbox, printed on every page). Use it for page-level
  conditions (sandbox, break-glass, read-only period, an incident); it cannot be dismissed while the condition holds.
- **Information popovers:** `InfoPopover` (`label`, `title`, `children`, `reference` (`instrument`, `paragraph`,
  `date`) or none, `howCalculatedHref`, `level` for the heading level, `t`) beside a figure, a column header or a
  label: Enter or a click opens it, Esc or a click outside closes it and focus returns. It is valid inside a paragraph
  or a table cell. Keep `HelpButton` for opening the help centre.
- **Adopt:** take the minor. No setting, migration or environment variable. Nothing changes until you use the new
  props or components. Have the Hindi strings reviewed before production (owner question #301).

## 7iq. Vite 7.3.8 in your repository (CVE-2026-140097; R1-D-485)

No package release: the platform's Vite is a dev dependency of its own tests. **Why:** a Vite dev server exposed to
the network (`vite --host` or `server.host`) could be made to run code. **Do:** if your repository has `vite` (directly
or through Vitest), update it to 7.3.8 or later when Renovate proposes it; if you never run a Vite dev server with
`--host`, the risk in the meantime is nil.

## 7ip. Whole-block cards, tiles and rows, R2a of the opt-in style (`@infrabyx/ui` and `@infrabyx/testing` minors; PR-FBX-988; R1-D-483, R1-D-484, owner question #300)

`ui` 1.8.0 adds the components for blocks that open or select one thing: the whole block is one click target, a real
link or button whose hit area is stretched over the block, with no script. They work in the default style; with the
opt-in style (§7in) they take its look (tints, the large radius, one elevation step, the 2 px accent bar). `testing`
adds three lint rules that keep the pattern.

- **Cards, tiles, rows:** `ClickableCard` (title, `description`, `eyebrow`, `icon`, `meta`, `status`),
  `Tile` (a KPI or queue tile: `title`, `value`, `context`, `trend`) and `ListRow` (`icon`, `facts`, `status`,
  `aside`). Give each **one** target: `href` (a link), `action` (`{ name, value, form? }`: a submit button) or
  `onClick` (in a client component). Put secondary controls (a menu button, "Approve", a checkbox, a `HelpButton`)
  in `actions`: they sit above the click layer, each its own Tab stop. Never put a link or button in `title`,
  `description`, `facts` or `meta`. `current` (navigation), `selected` and `disabledReason` (no target, the reason
  shown) style the whole block.
- **Lists:** wrap blocks in `BlockList` (`layout` `rows`, `cards` or `tiles`; `heading` and `count` for a group
  header, or `label`): each block gets its own list item.
- **Status:** `StatusChip` (`tone` success, warning, danger, info or neutral) shows an icon and text, never colour alone.
- **Filters in the URL:** `filterChipsFromQuery(pathname, search, fields)` returns the chips (each a link to the page
  without that value, `page` reset, other parameters kept) and the "Clear all" link; pass them to `FilterChips`.
- **Option cards:** `OptionCardGroup` (`type` radio or checkbox; `defaultValue`; `required`; `hint`; `error`;
  `columns`): native inputs whose label is the whole card, so arrow keys, Space and form posts work without script.
  Use it for a choice among a few options instead of small radios.
- **Drawer:** render `Drawer` (`title`, `subtitle`, `closeHref`, `footer`, `size` `md` 480 px or `lg` 640 px; full
  width below 48rem) from the list's route when the URL names a record (for example `?open=123`), and make `closeHref`
  the list's URL. Esc and focus return come in R2c.
- **Action bar:** put `StickyActionBar` (`status`, the primary and its secondary buttons) last inside a long form.
- **Dates and amounts on screens:** `DateDisplay` / `formatDateDisplay` write `DD-MM-YYYY` in tabular figures;
  keep `formatDate` for dates inside sentences. `formatAmountShortInr` gives "₹12.35 lakh" or "₹1.24 crore" for tiles.
- **Empty states:** `EmptyState` takes a decorative `icon`.
- **Lint (every product inherits it through `@infrabyx/testing/eslint`):** `ipb/no-click-handler-on-static` (a click
  handler on an element that is not a control and has no widget role), `ipb/no-nested-interactive` (a link, button,
  control or click handler inside another), `ipb/block-needs-target` (a `ClickableCard`, `Tile` or `ListRow` without
  `href`, `action`, `onClick` or `disabledReason`). Turn them on as the platform does:

  ```js
  rules: {
    "ipb/no-click-handler-on-static": "error",
    "ipb/no-nested-interactive": "error",
    "ipb/block-needs-target": "error",
  }
  ```

  Fix a finding by making the element a `<button>` or `<a href>`, or by moving the inner control into `actions`.

- **Adopt:** take the minors. No setting, migration or environment variable. Nothing changes until you use the new
  components or turn the rules on.

## 7io. Debian 12's fixed shadow in your runtime images (CVE-2026-150246; R1-D-481)

No package release is needed for this: it is an image change, the same as §7fj and §7gz. **Why:** on 16 Dec 2026 the image scan started to report CVE-2026-150246 (HIGH) in the Debian 12 base's `login` and `passwd` 1:4.13+dfsg1-1+deb12u2: a local privilege escalation in shadow-utils. Debian's security upload `1:4.13.1+dfsg1-0+deb12u1` (15 Dec 2026, confirmed in the bookworm-security Packages index for amd64 and arm64 on 16 Dec) fixes it.

- **Do:**
  1. Copy `infra/docker/debian-fixes.sh` again: it now also pins `login=1:4.13.1+dfsg1-0+deb12u1` and `passwd=1:4.13.1+dfsg1-0+deb12u1`.
  2. Rebuild your runtime images and run your image scan as CI does. No waiver is needed.
- **Risk in the meantime:** low where you run the images as the platform does (UID 10001, every capability dropped, `allowPrivilegeEscalation: false` or `no-new-privileges`); the scan still fails your build until you copy the script.

## 7in. The opt-in shell style, R1 (`@infrabyx/ui` minor; PR-FBX-988; R1-D-480, owner question #299)

`ui` 1.7.0 adds a second look for the application shell: sidebar rows that are whole-row links with an icon and a
count, a tab bar with an indicator bar and no wrapping, a top bar with a business-date chip, a wide search field,
Create and account menus and icon buttons, and a page header. It is **off** unless you switch it on; nothing changes
for a product that does not.

- **Switch it on:** link the stylesheet after the two you already load, and set the attribute on the root element.

  ```tsx
  import "@infrabyx/ui/styles.css";
  import "@infrabyx/ui/tokens/fbx.css"; // your product's token CSS
  import "@infrabyx/ui/workbench.css";
  // in the root layout
  <html lang="en-IN" data-ibx-style="workbench">
  ```

  `WORKBENCH_STYLE` (`"workbench"`) and `WORKBENCH_CSS` are exported for a product that inlines its CSS. Tokens
  (colours, type, spacing, density, radius) still come from your token CSS and your tenant's brand pack, so a
  white-label brand restyles the new look too; three derived tokens are new (`--colour-primary-tint`,
  `--colour-hover`, `--colour-pressed`), computed like the others.

- **Sidebar rows:** give `NavPage` and `NavGroup` an `icon` (any decorative `ReactNode`; `ui` ships no icons until
  R4) and a page a `count`. `SidebarNav`, `ModuleSwitcher` and `GroupedNav` show them; `GroupedNav
sections="modules"` lists a group's modules as sections, the current one open. Wrap the sidebar in `SidebarFrame`
  (`top` for the workspace switcher, `context` for the module switcher, `nav`, `footer`).
- **Tabs:** `PageTabs` shows a page's `count` as "· 38". The bar never wraps; it scrolls inside itself with shaded
  edges.
- **Top bar:** `Header` takes `brand` (now optional), `switcher`, `businessDate` (`BusinessDateChip`), `search`
  (`TopSearch`: POSTs like the command palette; bind its `shortcut` to focus `#top-search` in your
  `ShortcutRegistry`), `create` (`CreateMenu`), `utilities` (`IconButton`s, each with an accessible `label` and an
  optional `badge`) and `account` (`AccountMenu`). Menu entries are links to your routes.
- **Page header:** pass `PageHeader` (breadcrumb, title, subtitle, `primaryAction`) to `AppShell`'s new `head`, which
  places it above the tab bar.
- **Workspace switcher:** `WorkspaceSwitcher` takes a `mark` (your logo, decorative) and a workspace `description`.
- **Below 48rem** the sidebar stacks above the page; there is no drawer yet. R2 (buttons, fields, amount input,
  date picker, `DataTable`, KPI tile, chips, banners, info popover), R3 and R4 follow as their own minors.
- **Checks you keep:** the focus ring, keyboard use and `aria-current` are as before; `data-motion="reduced"` and
  `prefers-reduced-motion` stop the transitions.

## 7im. `ui` keeps the error catalogue and `zod` out of the browser (`@infrabyx/ui` patch; PR-FBX-96; R1-D-476, owner question #298)

Since `ui` 1.5.0 the module switcher's client view imported `IpbError` from `@infrabyx/contracts/errors`, so every page
that imported `@infrabyx/ui` shipped the error catalogue and `zod`: about 32 kB gzipped of first-load JavaScript. The
patch removes that path. The root export keeps the same names and behaviour.

- **Adopt:** take the patch. No import, setting, migration or environment variable changes. Remove any first-load
  budget raised for `ui` 1.5 or 1.6 (FinbyxCl: `apps/public` back to 150 kB). Expect each page within about 2 kB of
  what it was on `ui` 1.4.12: the switcher menu and the tooltip themselves.
- **`ModuleSwitcher`** checks the tree on the server (`IPB-UX-002` over the ceiling; ids plain and unique), then
  renders its client menu. Render it from server code as before; as before, `t` (a `Messages` with a function) cannot
  be passed to it across the server-client boundary.
- **Your own client files:** importing a name from `@infrabyx/ui` brings only that name's modules (`ui` now declares
  `"sideEffects": ["*.css"]`). `assertNavTree`, `navForRoles`, `IpbError` and anything else from
  `@infrabyx/contracts` still carry the catalogue and `zod`: keep them in server code.
- **Platform check:** `packages/ui/src/client-size.test.ts` fails if `ui`'s client graph reaches anything outside
  `ui`'s own code, or grows more than 1,024 B gzipped past `packages/ui/client-size.json`.

## 7il. What LAS needs of the collateral ports (`@infrabyx/contracts`, `@infrabyx/fakes`, `@infrabyx/testing`, `@infrabyx/connectors`, `@infrabyx/config` minors; PR-FBX-978; R1-D-474, owner question #297)

Five additions let a product drop its bridge to the pledge, lien and price ports. All are optional fields and helpers;
nothing you call today changes.

```ts
import {
  collateralProviderRef,
  exactPriceSnapshot,
  parseCollateralProviderRef,
  pledgedLinesOfAgreement,
} from "@infrabyx/contracts/ports";

// (1) a release lodged before a restart reads back from the record itself
const rec = await depository.pledgeStatus(pledgeRequestId);
rec.lastAction; // { kind: "CLOSURE" | "INVOCATION", requestId } (a lien: "REVOCATION" | "INVOCATION")

// (2) one date's price file, never an older one carried forward
const snap = await exactPriceSnapshot(prices, "EQUITY_BHAVCOPY", "2026-12-14"); // refused `not_found` if not that date's

// (3) one loan's pledged lines from the day's statement
const st = await depository.pledgeeStatement!({ pledgeeAccount, asOf });
const lines = pledgedLinesOfAgreement(st, "LAS-0001"); // lines carry the agreementNo your request sent

// (4) one reference per pledge, whatever the rail
const ref = collateralProviderRef("CDSL", pledgeRequestId); // "CDSL:<request id>"
parseCollateralProviderRef(ref); // { rail: "CDSL", requestId } or null
```

- **A margin call due at once (CF 106(1)):** set `due_immediately: true` on `MarginCallRaised` with `cure_deadline`
  equal to `raised_at`. Without the flag, a deadline at or before the call is still refused. Drop your end-of-day
  stand-in and `cure_deadline_on` when you switch.
- **Settings (TENANT, empty by default, `ORG_ADMIN`):** `int.pledge_dep.pledgee_account` (your entity's pledgee demat
  account) and `int.lien_rta.lienee_ref` (your lienee reference with the registrars). Read them and pass them as
  `pledgeeAccount` and `lieneeRef` in your requests and statement queries; the adapters read neither.
- **Agreement numbers on statement lines** appear only where the provider holds the one your request sent; a value
  holding a PAN or other personal data is dropped, never passed on. A line without one matches no loan: reconcile it
  by its pledge reference.
- **Not built here:** a frozen valuation on `CollateralValuationUpdated` (part (5), PR-FBX-981, after the pilot).
- **Not live yet:** the adapters stay stub-shaped and off; use the fakes, the stubs and the contract cases. No
  migration or environment variable.

## 7ik. The WD/LD monthly files: RBI's Annex I and II (`@infrabyx/returns-packs`, `@infrabyx/returns-kernel` minors; PR-FBX-14c-WDLD; R1-D-469, R1-D-472, owner answer #295)

RBI's direction RBI/DOR/2025-26/358 asks for two monthly files to every CIC: **Annex I**, large defaulters of ₹1 crore
and above (para 11), and **Annex II**, wilful defaulters (para 12), each in a suit-filed and a non-suit-filed file. The
pack `rbi-wdld-358` carries both annexes' fields as RBI prints them; the writer makes the files.

```ts
import { canonicalDigest } from "@infrabyx/crypto";
import { loadFormatPacks, selectFormatPack, wdldFanOut } from "@infrabyx/returns-kernel";

const pack = selectFormatPack(loadFormatPacks(canonicalDigest), "wdld", "2026-11-30");
const files = wdldFanOut({
  pack,
  annex: "I", // or "II"
  suit: "suit_filed", // or "non_suit_filed": a separate file
  reportingMonth: "2026-11", // Reporting Cycle NOV26
  memberName: "…",
  members: { cibil: "…", crif: "…", equifax: "…", experian: "…" },
  records: [
    {
      branch: "…",
      state: "Maharashtra",
      borrowerName: "…",
      borrowerKind: "non_individual",
      borrowerPan: "…",
      outstandingPaise: 1_234_567_890n, // bigint or digits; a number is refused
      thresholdAmountPaise: 1_250_000_000n, // Annex I only, required: para 11(2)'s amount
      assetClass: "DOUBT", // Annex I only
      assetClassMonth: "2025-03", // Annex I only: MAR25
      directors: [{ name: "…", din: "…", pan: "…", role: "whole_time" }],
      guarantors: [{ name: "…", cin: "…", pan: "…" }],
    },
  ],
});
// files.cibil.fileName === "LD-SF-NOV26-<member ID>.csv"; files.cibil.bytes; files.cibil.findings
```

- **Unproven.** RBI gives fields, types and lengths but no file layout; the platform's reading is a CSV (RFC 4180),
  UTF-8, a header row of RBI's field names, CRLF (R1-D-469). Upload by hand to each CIC until one accepts a test file;
  a CIC's own layout is a new pack, not a code change.
- **Rows:** one per director, then one per guarantor, each repeating the borrower's fields; one row when there are
  neither. **Annex I** leaves out directors other than whole-time and, with `governmentUndertaking: "India"` (or a
  State's name), writes `Govt. of India undertaking` in place of directors, filling the blank RBI's note prints
  (warnings `director_left_out`; a blank name is `required_missing`; R1-D-472 (c)). **Annex II** writes every director
  and adds `(independent director)`, `(nominee director)` or `(non-whole-time director)` to the name (para 5(15)).
- **Amounts** are paise in, ₹ lakh out, rounded half up. **Annex I's ₹1 crore is checked on `thresholdAmountPaise`,
  which you supply** separately from the reported outstanding (R1-D-472 (a)): the outstanding plus unapplied interest
  for a non-suit-filed account, the amount for which the suit was filed for a suit-filed one (para 11(2)). It is
  compared in full, before field 9 is rounded; it is required in Annex I and refused in Annex II. **Upgrading from
  1.1.0:** add it to every Annex I record.
- **Asset classification by file** (para 11(1)(ii)): the non-suit-filed file takes `DOUBT` or `LOSS`, the suit-filed
  file also `SUBST` and `STD`; field 12 is that classification's month (RBI's `SUBSTD` there is a slip; `SUBST`
  governs). A row with any other code stays in the file with the error `asset_class_invalid`: fix it, do not drop it.
- **PANs** are checked as exactly 10 characters, `AAAAA9999A`, in both annexes (Annex I's "minimum" notwithstanding).
- **Findings** never carry a value: `required_missing`, `too_long`, `pan_invalid`, `din_invalid`, `cin_invalid`,
  `name_too_short`, `below_threshold`, `asset_class_invalid` (errors); `control_character`, `formula_lead`,
  `director_left_out` (warnings). A malformed call (a JavaScript number, an Annex I field in Annex II, a bad member ID)
  is refused `input_invalid`.
- **Not in the writer:** who is a wilful or large defaulter, removal from Annex II within 30 days when below ₹25 lakh
  (para 12(2)), and who may classify (para 12(3)) stay with the product.
- **Your layer gates Annex II.** Annex I applies to every RBI-regulated entity; Annex II only to NBFC-ML and above
  (para 2(1), the proviso to para 2(2), para 12(3)). The pack is layer-agnostic: do not produce Annex II for a Base
  Layer entity (R1-D-472 (f)).
- **Delivery is yours.** Annex II's note asks for SFTP to the CICs; the platform only writes the files and adds no
  transport (R1-D-472 (g)).
- **Sources:** both annex PDFs as FinbyxCl filed them, cited with their SHA-256 in the pack (`citation.sources`), and the
  direction's PDF (`citation.guideSha256`).

## 7ij. Named product roles with their workspaces (`@infrabyx/contracts`, `@infrabyx/tenancy`, `@infrabyx/ui`, `@infrabyx/connectors`, `@infrabyx/seed` minors; PR-FBX-945; R1-D-463, R1-D-468, owner answer #292)

Declare your product's roles once, in code, and give each its workspaces and its `ORG_*` floor. Assignment stays at the
IdP, as for `ORG_*` roles; nothing is stored in the platform.

```ts
import { defineProductRoles } from "@infrabyx/contracts/roles";

export const FBX_ROLES = defineProductRoles("FBX", {
  FBX_COLLATERAL: {
    label: "Collateral team",
    workspaces: ["collateral-legal"],
    floor: "ORG_MAKER",
  },
  FBX_CREDIT: { label: "Credit", workspaces: ["credit"], floor: "ORG_MAKER" },
  FBX_CREDIT_POLICY: { label: "Credit policy", workspaces: ["credit"], floor: "ORG_MAKER" },
  FBX_CREDIT_HEAD: {
    label: "Credit head",
    workspaces: ["credit"],
    floor: "ORG_CHECKER",
    mfa: true,
  },
});
```

- **The catalogue** (`defineProductRoles(prefix, roles)`) is frozen and checked at boot: the prefix is yours (2 to 4
  capitals, never `PLT`, `ORG`, `OPS`, `AGT` or `SVC`); each name is `<prefix>_<NAME>`; at most 64 roles; a label of 2 to
  60 characters; up to 16 workspaces, each a `NavGroup` id of your navigation tree; a `floor` of `ORG_MEMBER`,
  `ORG_MAKER` or `ORG_CHECKER` (never `ORG_OWNER` or `ORG_ADMIN`); `mfa: true` is required on an `ORG_CHECKER` floor
  (IPB-02-02). Each label's help key is `hlp.<prefix>.role.<role>` in lower case (`FBX_ROLES.roles.FBX_CREDIT.helpKey`);
  add the help text as for your other keys.
- **The floor rule.** A product role adds to its floor and never stands in for it: give the person both at the IdP.
  Pass the catalogue to the kernel (`new PgKernel({ pool, productRoles: FBX_ROLES })`, one catalogue or several with
  distinct prefixes) and every `mutate` and `read` refuses a context holding a declared role without its floor
  (`IPB-UX-011`, 403). Only the named `ORG_*` role meets a floor: `ORG_ADMIN` does not meet `ORG_MAKER`. Roles your
  catalogue does not declare are not checked here. `assertProductRoleFloors(roles, FBX_ROLES)` is the same check for your
  own guards.
- **Platform controls are unchanged.** Approvals, settings and exports keep naming `ORG_*` roles and functions; a
  product role counts on a platform action only where you list it on that action (`checkerRoles`,
  `publishCheckerRoles`). The maker never checks their own request (`IPB-SEC-007`) and an agent never checks
  (`IPB-SEC-004`), whatever product role either holds. With the catalogue on the kernel, a checker role counts only with
  its floor: `FBX_CREDIT_HEAD` without `ORG_CHECKER` is refused before the request is read.
- **The realm.** `ipbRealm({ ..., productRoleCatalogue: FBX_ROLES })` creates each role with its label as description,
  and every `mfa` role carries the MFA marker; pass the same catalogue to `KeycloakIdentityOptions.productRoleCatalogue`
  so enrolment and `requireMfaEnrolment` use the same floor (`realmMfaFloor`, `productRoleMfaFloor`). A product
  `mfaFloor` and its SMS exclusions stay as they are. On Zitadel, `applyInstance({ ..., productRoleCatalogue })`
  creates the project roles with their labels; every Zitadel organisation already forces MFA.
- **Workspaces.** `navForRoles(tree, roles, FBX_ROLES, keep?)` in `@infrabyx/ui` keeps a group whose id is a catalogue
  workspace only for a person holding a role that opens it together with that role's floor; every other entry stays as
  `keep` decides (as `filterNavTree`), and a group left empty is dropped. Showing a workspace grants nothing: map screens
  and actions to roles in your AUTHZ policy, which may name your product roles; check the policy's role names against
  `FBX_ROLES.names` in CI so a typo fails the build.
- **Seeds.** Export `seedAdapters.productRoleCatalogue = FBX_ROLES` beside `personaRoles`: a persona's product role must
  be declared and its floor must be the persona's platform role, or the seed refuses with `IPB-SEED-003`.
- **Adopt:** declare the catalogue; give every holder their floor role at the IdP before you pass the catalogue to the
  kernel (a holder without it is refused from then on); pass it to the realm spec and the identity adapter; build the
  navigation with `navForRoles`. No migration, setting or environment variable.

## 7ii. The AA's identity, the signed consent artefact and signature results (`@infrabyx/contracts`, `@infrabyx/fakes`, `@infrabyx/connectors`, `@infrabyx/testing` minors; PR-FBX-92; R1-D-462, owner question #291)

An `AaConsent` may now carry the AA's id (`aaId`), the signed consent artefact exactly as the AA sent it
(`artefactJws`, ReBIT's consent JWS) and the result of its signature's verification (`artefactSignature`); each
`FiPayload` may carry the FIP signature's result (`fipSignature`). All four are optional: an adapter that cannot fill one
leaves it out.

```ts
const c = await aa.consentStatus(consentId);
// Store what you receive, as received: the AA's id and the artefact are evidence (AA para 17).
await consents.saveEvidence(consentId, {
  aaId: c.aaId ?? null, // e.g. "setu-aa"; absent on a consent kept before this release
  artefactJws: c.artefactJws ?? null, // compact JWS, at most 64 KiB; never decode it to decide anything
  artefactSignature: c.artefactSignature ?? null,
});

// Show the result as it is. Today the platform's adapters always answer:
// { status: "NOT_VERIFIED", by: "NONE", reason: "ALGORITHM_NOT_APPROVED" } (the fake adds alg "RS256")
const label =
  c.artefactSignature?.status === "VERIFIED"
    ? `verified by ${c.artefactSignature.by === "PROVIDER" ? "the provider" : "the platform"}`
    : c.artefactSignature?.status === "FAILED"
      ? "signature check failed"
      : "not verified by the platform";
```

- **The rule:** store what you receive; show `NOT_VERIFIED` as "not verified by the platform". Never present an
  artefact as proof of the AA's signature while its result is `NOT_VERIFIED`; it is evidence of what the AA sent.
- **Why not verified:** ReBIT signs consent artefacts and FI data with RS256 [VERIFY]; the platform's approved JWS
  algorithms are ES256 and PS256 only (PL2-C-02, PL2-D-48). Verification waits for the owner's cryptography decision
  (#291). Until then no platform adapter reports `VERIFIED`, and `by: "PLATFORM"` never appears with `VERIFIED`.
- **`setu-aa`:** `aaId` is the customer handle's suffix, kept in its consent record when the consent is asked (a record
  kept before this release has none); Setu's stub-shaped read-back carries no artefact, so `artefactJws` is absent until
  the sandbox shows the field. Your `SetuConsentRecord` table gains an optional `aaId` column (text) to keep.
- **The fake:** `new FakeAccountAggregator()` fills `aaId: "fake-aa"`, a synthetic artefact (base64url of fixed JSON
  and of `fake-signature`; no signature) and NOT_VERIFIED results. Pass `aaId`, `artefactJws` (a function or `null`),
  `artefactSignature` or `fipSignature` for other results in your tests; `sendArtefact` changes the artefact for the next
  consents. An artefact that fails `isCompactJwsShape` is never returned.
- **Your own fingerprint:** keep it if you like (an RFC 8785 SHA-256 of the read-back); it is not the signature.
- No migration in the platform, no setting, no environment variable. Your own tables need the columns above.

## 7ih. Rate sensitivity both ways, and the duration gap (`@infrabyx/regcalc` minor; PR-FBX-961; R1-D-461)

`almModel`'s `setup.shockBp` is now signed: 1 to 10,000 for a rise, −1 to −10,000 for a fall (never 0; default 200,
which gives the same figures as before). Whatever sign you ask for, `rate.rise` and `rate.fall` give both directions at
that size (the model is linear). `earningsDirection` and `eveDirection` still name the direction that hurts.

```ts
const r = almModel({ ...input, setup: { ...input.setup, shockBp: -200 } });
r.rate.fall.eveChange; // −200 bp
r.rate.rise.eveChange; // +200 bp, the negation

const g = durationGap({
  assets: r.rate.totalAssets, // A: rate-sensitive assets
  liabilities: r.rate.totalLiabilities,
  assetDuration: "2.5", // Macaulay, years: your approved entry
  liabilityDuration: "1.5",
  discountRate: "0.1",
}); // g.dgap, g.leverage, g.shocks[i] = { shockBp, eveChange } for ±100 and ±200 by default
```

- `durationGap` is an internal measure (ALM paras 45 and 46) beside `almModel`'s bucket-midpoint figure, never a
  regulatory one. It is exact and unrounded: round for display yourself.
- Durations are 0 to 50 years and r is 0 to 1. A must be above 0. Nothing is derived from the buckets: if no approved
  duration entry is in force, show "not recorded", never 0.

## 7ig. The pledgee's daily statement of every pledge and lien (`contracts`, `connectors`, `fakes`, `testing` minors; PR-FBX-928; R1-D-452, R1-D-460)

One call a day per pledgee account (NSDL, CDSL) and per lienee reference (CAMS, KFintech, MF Central) replaces
`pledgedHoldings` per loan in your daily reconciliation. Both methods are optional on the ports: check that the adapter
has them.

```ts
import { FakeLienRta, FakePledgeDepository } from "@infrabyx/fakes";
import { PledgeeStatementSchema, indiaDate } from "@infrabyx/contracts/ports";

const depository = new FakePledgeDepository(); // a PledgeDepPort, below staging
const asOf = indiaDate(new Date()); // a date after today in India is refused `unsupported`
const st = await depository.pledgeeStatement!({ pledgeeAccount: "IN30…", asOf });
// st.statementRef: the depository's own reference for this statement; keep it with your run
for (const e of st.entries) reconcile(e.pledgeRef, e.pledgorAccount, e.isin, e.units, e.state); // yours

const liens = await new FakeLienRta().lieneeStatement!({ lieneeRef: "lender_01", asOf });
// liens.entries: { lienRef, lienRequestId?, folio, scheme_code, units, state }
PledgeeStatementSchema.parse(st); // the schemas are exported for your own tests
```

- **What is listed:** every pledge in force in the pledgee's name at the end of `asOf` in India (`CONFIRMED`,
  `CLOSURE_REQUESTED`, `INVOCATION_REQUESTED`), one entry per pledge and ISIN, and every lien in force in the lienee's
  name (`MARKED`, `REVOCATION_REQUESTED`, `INVOCATION_REQUESTED`), one per lien and scheme. Never another pledgee's;
  never a name, PAN or address: ids and units (decimal strings) only.
- **Refusals:** a date after today in India and a statement of more than 10,000 entries (`STATEMENT_MAX_ENTRIES`) are
  `IPB-PORT-001` `unsupported` (never cut short); a PAN or Aadhaar number in the query, or a call above CONFIDENTIAL, is
  `IPB-PORT-003` before anything is sent.
- **Not live yet:** the adapters' statement paths are stub-shaped and off like the rest of the port; use the fakes, the
  stubs (`startPledgeDepStub`, `startLienRtaStub`) and the contract cases. No migration, setting or environment variable.

## 7if. A legal entity's `reid` (`@infrabyx/tenancy` minor, migration `0039`; PR-FBX-920; R1-D-459)

Every CloudEvent carries `reid`: the RE id the Operations Hub assigned at onboarding (`re_` + ULID), or for a non-RE
lender its ecosystem lender id (`lnd_` + ULID, with `lender_type` NON_RE_SOCIETY in the payload; Spec §3.2, §6.24).
`EntityEcosystemIds` keeps it per legal entity.

```ts
const ids = new EntityEcosystemIds({ kernel, audit, approvals }).register();
// An ORG_OWNER or ORG_ADMIN enters the id the Hub gave; a different one approves (R3).
const { requestId } = await ids.requestSet(ctx, {
  legalEntityId,
  reid: "re_01J...",
  reason: "Onboarded by the Operations Hub",
});
// When producing an event for the entity:
const reid = await ids.reidOf(ctx, legalEntityId); // null until set: do not publish
const id = await ids.ofIn(tx, legalEntityId); // inside your outbox write; id.lenderType too
```

- **Set by maker-checker only.** An agent or the platform context cannot raise the request; the maker cannot approve it
  (`IPB-SEC-007`); a role other than ORG_OWNER or ORG_ADMIN gets `IPB-UX-011`.
- **The form is checked:** `re_` means RE, `lnd_` means NON_RE_SOCIETY; anything else is refused, in code and in the
  database. Within a tenant, an id is current on one entity at a time.
- **Corrections supersede.** Raise another request; the old row stays (`all(ctx, { history: true })`), so you can show
  which id an earlier event carried. Rows are never deleted.
- **Until an entity has an id, publish nothing for it**: consumers refuse an unmapped `reid` (Spec §3.2). Do not put the
  legal entity's own id in `reid`.
- Run `infrabyx-migrate` for `tenancy/0039`.

## 7ie. Refusing a wrong role: 403 with `IPB-UX-011` (`@infrabyx/contracts` minor; PR-FBX-907; R1-D-458)

A principal whose role (or function, or tier) does not allow an action gets **403 `IPB-UX-011`**, now titled
"Principal's role or tier does not permit this action". Every platform package already refuses that way, `tenancy`'s
approvals included: a checker without one of the action's or the level's roles gets `IPB-UX-011`.

- **`IPB-SEC-007` (409) is only for the maker checking their own request.** Do not throw it for a wrong role.
- In a service, refuse before any read or write, and name the roles needed in the detail, never the caller's own data:

```ts
if (!ctx.principal.roles.some((r) => allowed.includes(r)))
  throw new IpbError("IPB-UX-011", { detail: `needs one of ${allowed.join(", ")}` });
```

- Only the title changed: the code, its 403 and every call site stay, so code that matches `IPB-UX-011` keeps working.
  The IPB text is raised as PR-065.

## 7id. `NOCIssued` and `ReconciliationBreakRaised` (`@infrabyx/contracts` minor; PR-FBX-916, PR-FBX-921; R1-D-456)

Two Ecosystem events now have data schemas. Validate before you publish, and key your outbox row by the idempotency key.

```ts
import {
  NOCIssuedData,
  SERVICING_EVENTS,
  servicingIdempotencyKey,
  ReconciliationBreakRaisedData,
  RECONCILIATION_EVENTS,
  reconciliationIdempotencyKey,
} from "@infrabyx/contracts/events";

const noc = NOCIssuedData.parse({
  loan_id,
  noc_ref, // your document store's reference
  document_sha256, // of the NOC's bytes
  issued_at,
  pending_release_actions: [{ collateral_id, release_type: "PLEDGE_CLOSED" }], // [] when all are done
});
outbox.add(SERVICING_EVENTS.NOCIssued.type, noc, servicingIdempotencyKey("NOCIssued", noc));

const brk = ReconciliationBreakRaisedData.parse({
  recon_run_id,
  break_id,
  break_type: "VALUE_MISMATCH", // or your own code, e.g. "LOSS_GL"
  owner: "collateral", // the domain that owns the data
  counterpart: "risk",
  as_of: "2026-12-14",
  records: 2,
  record_refs: ["pl_0001", "pl_0002"], // up to 100
  amount_paise: -125_000, // owner's figure less the copy's
});
outbox.add(
  RECONCILIATION_EVENTS.ReconciliationBreakRaised.type,
  brk,
  reconciliationIdempotencyKey(brk),
);
```

- `in.infrabyx.servicing.NOCIssued.v1`, key `loan_id`; `in.infrabyx.platform.ReconciliationBreakRaised.v1`, key
  (`recon_run_id`, `break_id`). Neither is a regulated message: no JWS.
- References and codes only. A name, PAN, phone number, e-mail address or Aadhaar number anywhere in the data, unknown
  fields included, is refused.
- **Moving off your local schemas.** FinbyxCl's `ReconBreakData` carries `amount` as `{ amount, currency }` and
  `owner: "risk"`; publish `amount_paise` (an integer) instead and name the data's owner. `NOC_READY` becomes
  `NOCIssued` once the NOC is generated.

## 7ic. Shell navigation variants, a tooltip, density tokens and Devanagari (`@infrabyx/ui` minor; PR-FBX-976, PR-FBX-977; R1-D-455)

Build one navigation tree, filter it for the person, and show it as a left sidebar with page tabs, as a module
switcher next to search, or as grouped sections with one open. Each view refuses more than seven top-level entries
(`IPB-UX-002`); a group counts once, so nest modules in groups rather than add entries (IPB-07-05).

```tsx
import {
  AppShell,
  filterNavTree,
  Header,
  ModuleSwitcher,
  PageTabs,
  SidebarNav,
  Tooltip,
  type NavTree,
} from "@infrabyx/ui";

const tree: NavTree = [
  {
    id: "lending",
    label: "Lending",
    hint: "Applications to closure",
    modules: [
      {
        id: "origination",
        label: "Origination",
        href: "/origination",
        pages: [
          { id: "queue", label: "Queue", href: "/origination", current: true },
          { id: "review", label: "Review", href: "/origination/review", hint: "Checker" },
        ],
      },
      { id: "servicing", label: "Servicing", href: "/servicing" },
    ],
  },
  { id: "inbox", label: "Inbox", href: "/inbox", hint: "Tasks and approvals" },
];

const mine = filterNavTree(tree, (node) => canSee(session, node.id)); // empty groups drop out

<AppShell
  header={
    <Header
      brand={brand}
      switcher={<ModuleSwitcher tree={mine} t={t} />}
      search={<SearchBox />}
      t={t}
    />
  }
  sidebar={<SidebarNav tree={mine} t={t} />}
  tabs={<PageTabs tree={mine} t={t} />}
  footer={footer}
  t={t}
>
  <h1>Queue</h1>
  <Tooltip content="Downloads the rows shown, as CSV">
    <button type="button" className="ibx-button">
      Export
    </button>
  </Tooltip>
</AppShell>;
```

- **Pick one landmark for `#navigation`.** `SidebarNav` and `GroupedNav` take `id="navigation"` (the skip link's
  target) by default; leave `Header`'s `nav` out when either is on the page. Give a second navigation landmark its own
  `id` and `label`.
- **Hints.** A module's or page's `hint` is a line under it, linked by `aria-describedby`. Keep it to a few words.
- **Page tabs are links** (`aria-current="page"`), one per page of the current module; they render nothing for a
  module with fewer than two pages.
- **`GroupedNav`** renders `<details>` sharing a `name`, so opening one group closes the others without script; the
  group holding the current module starts open.
- **`ModuleSwitcher`** is a menu button (`aria-haspopup="menu"`): Down, Enter or Space opens it, arrows, Home, End and
  a first letter move, Escape closes it and puts focus back on the button.
- **`Tooltip`** shows after 500 ms of hover or focus, or a 500 ms long press on touch; Escape hides it. Its text is
  always the trigger's description. Use it for short extra text only, never for the only copy of something a person
  needs, and never on a disabled control.
- **Density.** Set `data-density="compact"` on `<html>` (from `ux.density`) or on one container: rows and controls
  become 36 px (`--row-height`, `--control-min`), 44 px otherwise; on a touch screen controls and targets stay 44 px.
  `.ibx-table` rows, buttons and inputs follow; `DataGrid` keeps its own `density` prop.
- **Hindi (PR-FBX-977).** Mark Hindi with `lang="hi"` (on `<html>`, or on a part of the page). Every token pack puts
  `Noto Sans Devanagari` after your brand family under `:lang(hi)` (`Noto Serif Devanagari` after a serif one) and the
  text, headings included, takes line-height 1.5. Self-host the OFL font files with your other fonts and declare them
  with `@font-face` (subset to Devanagari with `unicode-range: U+0900-097F, U+1CD0-1CF9, U+200C-200D, U+20B9, U+25CC, U+A830-A839, U+A8E0-A8FF`);
  the package ships no font files.
- **Moving off your local components.** Replace `apps/web/src/shell/nav/` with these and remove the portal's own
  `:lang(hi)` rule; keep your font files.

## 7ib. A DPoP test device and an in-memory customer IdP (`@infrabyx/crypto`, `@infrabyx/testing`, `@infrabyx/connectors` minors; PR-FBX-906; R1-D-454)

Test your sign-in, refresh and API routes with real DPoP proofs, without `node:crypto` (IPB-12-05 refuses it in your
code, tests included).

```ts
import { dpopTestDevice } from "@infrabyx/testing";
import {
  FakeCustomerIdentity,
  MemoryCustomerAuthStore,
  MemoryRevocationStore,
} from "@infrabyx/connectors/identity";
import { MemoryReplayStore } from "@infrabyx/crypto";

const idp = new FakeCustomerIdentity({
  appEnv: env.APP_ENV, // refused in prod, dr and pre-prod
  store: new MemoryCustomerAuthStore(),
  replay: new MemoryReplayStore(),
  revocations: new MemoryRevocationStore(),
  sender, // your CustomerOtpSender (NOTIFY in a dev stack, a capturing one in tests)
  customerRoles: ["FBX_BORROWER"],
});
const device = dpopTestDevice(); // device.jwk, device.thumbprint
const t = idp.signInProofTarget;
const signInProof = () => device.proof({ htm: t.htm, htu: t.htu });
const ch = await idp.startChallenge({ tenantId, channel: "sms", login, dpopProof: signInProof() });
const session = await idp.verifyChallenge({
  tenantId,
  challengeId: ch.challengeId,
  code: idp.lastCode(tenantId, login)!,
  dpopProof: signInProof(),
});
// An API call: Authorization: DPoP <token>, DPoP: <proof with ath>
const proof = device.proof({ htm: "GET", htu: url, accessToken: session.accessToken });
```

- `proof({ htm, htu, accessToken? | ath?, iat?, jti? })`: give `iat` to test a stale proof, `jti` to test replay.
- The fake keeps every platform rule of customer sign-in (the auth.otp guard, device binding, refresh rotation,
  revocation); only accounts, codes and tokens are in memory. Its tokens are opaque and die with the process.
- `FakeCustomerIdentity` is in `@infrabyx/connectors/identity`, not `@infrabyx/fakes`: `fakes` cannot depend on
  `connectors`, where the sign-in rules live (R1-D-454). No setting, migration or environment variable.

## 7ia. Delivering an archived document by deep link (`@infrabyx/workflow` minor; PR-FBX-69; owner answer #280 (i); R1-D-452, R1-D-453)

After `archive`, send the document through NOTIFY. The message carries your signed-in route, never a link to the file;
the file is presigned only when a signed-in person opens that route.

```ts
const issuer = new DocumentIssuer({
  kernel,
  audit,
  docgen,
  storage,
  notify, // your NotifyPort
  // Optional: who else may open a delivery (for example a borrower signed in under a party_ref the
  // delivery names). Anything but true answers 404.
  deliveryAccess: async (ctx, delivery) => delivery.recipients.includes(await partyRefOf(ctx)),
}).registerTemplate("sanction_letter", { signing: "none", deliveryTtlSeconds: 120 }); // 1 to 300, default 300

// 1. Send: the row is written first; NOTIFY's idempotency key is the delivery id.
const d = await issuer.deliver(ctx, issue.id, {
  classId: "loan.document_issued",
  to: ["pty_8f3c…"], // usr_… or party_ref, at most 50; never an address
  deepLink: "/documents/deliveries/:deliveryId", // your signed-in route; :deliveryId exactly once
  vars: { document_type: "SANCTION_LETTER" }, // INTERNAL only
  idempotencyKey: `sanction:${loanId}`,
});
// d.state "sent", d.notifyMessageId, d.channels, d.documentSha256

// 2. Your route, after sign-in, in the person's context:
const link = await issuer.openDelivery(ctx, req.params.deliveryId);
res.redirect(303, link.url); // presigned GET, at most 300 s, attachment, no-cache

// 3. The record: each delivery with each presign's expiry, never a URL.
const history = await issuer.deliveries(ctx, issue.id);
```

- Refusals (409, `document_issue_refused`): `not_deliverable` (not archived, or the archived copy changed),
  `notify_unavailable`, `delivery_invalid` (class, recipients, deep link, key or variables), `delivery_key_reused` (the
  same key for another message), `delivery_person_only` (an agent opening). A person the delivery does not name, whom
  `deliveryAccess` does not admit, and another tenant get 404.
- A retry with the same `idempotencyKey` after a failed send completes the same delivery; it never sends twice.
- Migration `workflow/0011` (two new tables, RLS forced, append-only). Run `infrabyx-migrate`. No setting or environment
  variable. Your NOTIFY catalogue needs the class; your route must require sign-in (IPB-12-05) before calling
  `openDelivery`.

## 7hz. Checklist drafts from a filed `.docx`, and the template source of an issued document (`@infrabyx/export`, `@infrabyx/workflow` minors; PR-FBX-68, PR-UDF-096, PR-UDF-095; R1-D-449)

**Checklist drafts.** A filed checklist (a Word table headed "Sr. | Check | Done (Y/N) | Remarks") becomes a draft
definition. Nothing is saved: a person corrects the draft, then it is registered with `ChecklistService.define` as before.

```ts
import { draftChecklistFromDocx } from "@infrabyx/workflow";

const { draft, source, skipped } = draftChecklistFromDocx(bytes, {
  code: "AA-A01",
  title: "Account aggregator onboarding",
  version: "1.0.0",
  name: "AA-A01.docx", // optional; kept with the SHA-256
});
// A person corrects the draft, then it is registered; draft.source = { sha256, name }.
checklists.define(draft);
```

- Ids are `I-<Sr.>` (the row's position when `Sr.` is blank, `b` added on a clash); blank and merged rows are skipped
  and counted in `skipped`; at most 2,000 items.
- Refusals: IPB-SEC-010 (`no_checklist_table`, `draft_invalid`, or not a `.docx`), IPB-SEC-012 (a macro, ActiveX part,
  DOCTYPE or entity), IPB-SEC-013 (a size, ratio, row or cell limit). Scan the upload first, as for any file.
- `readDocxTables(bytes)` in `@infrabyx/export` gives the top-level tables of any `.docx` under the same limits.

**Template source.** Name the filed template and the approval of its text on the policy; each issue records them.

```ts
const issuer = new DocumentIssuer({
  kernel,
  audit,
  docgen,
  storage,
  // The product's reader; for example from cms's TemplateLibrary submission.
  templateApproval: async (ctx, id) => {
    const s = await library.submission(ctx, id);
    return {
      state: s.state === "accepted" ? "pending" : s.state,
      code: s.code,
      version: s.version,
    };
  },
}).registerTemplate("decline_letter", {
  signing: "none",
  template: { code: "RBC-A21", version: "3", approvalId: submissionId },
});
const issue = await issuer.issue(ctx, input); // issue.templateCode, templateSourceVersion, templateApprovalId
```

- Each `issue` checks that the approval is `approved` for that code and version; otherwise `template_unapproved`.
- **Migration** `workflow/0010` (three nullable columns, written once): `infrabyx-migrate` applies it. No setting or
  environment variable. `@infrabyx/workflow` now depends on `@infrabyx/export`.
- Delivery after archive through NOTIFY (PR-FBX-69) is not built yet: it waits for the owner (question #280).

## 7hy. Register evidence and RE customer document codes (`@infrabyx/contracts` minor; PR-FBX-70, PR-UDF-093; R1-D-448)

**Register evidence.** When a product submits a register export as evidence, it can say what the file covers, so
LawDocsComply reads the evidence without opening the rows. The export is one of the artefacts; the block names its hash.

```ts
const data = EvidenceSubmittedData.parse({
  evidence_id: "evd_reg_fra09_2026q3",
  control_id: "ctl.register.fr_a09",
  artefacts: [{ uri: "storage:tenant/tnt_x/exports/fr-a09-q3.xlsx", sha256: exportSha }],
  signer: { type: "user", id: "usr_compliance" },
  collected_at: new Date().toISOString(),
  register: {
    code: "FR-A09",
    sheet: "Loans",
    period: { from: "2026-07-01", to: "2026-09-30" },
    row_count: 1250,
    definition_version: "1.2.0",
    export_sha256: exportSha, // must be one of the artefacts' hashes
  },
});
```

The block is optional; consumers on the earlier schema keep reading the event (the owner approved it as PR-064, Ecosystem
Spec §3.4).

**RE customer documents.** Share the regulated entity's other customer documents with the codes in
`RE_CUSTOMER_DOCUMENT_TYPES` (`DEFICIENCY_LETTER`, `DECLINE_LETTER`, `CHANGE_OF_TERMS_NOTICE`, `RATE_RESET_INTIMATION`,
`QUARTERLY_STATEMENT`, `SMA_NPA_INFORMATION`, `MICROFINANCE_LOAN_CARD`, `PERIODIC_KYC_UPDATION_INTIMATION`,
`BENEFICIAL_OWNERSHIP_DECLARATION`, `FPC_ACKNOWLEDGEMENT`, `SCHEDULE_OF_RATES_AND_CHARGES`, `CITIZENS_CHARTER`,
`CUSTOMER_FEEDBACK_SURVEY`), so every LOS sends the same code for the same document. `DocumentShared.type` stays open: a
code not in the list is still accepted.

## 7hx. Registers fed from a product's own records (`@infrabyx/registers`, `@infrabyx/contracts` minors; PR-FBX-66; R1-D-445)

A sheet can take its record columns from the product's own tables and keep only the manual columns.

```ts
// Columns marked `source` come from the product; the id column names the record.
store.define(LOANS).source({
  code: "FR-A09",
  sheet: "Loans",
  idColumn: "loan_id",
  async *rows(tx, asOf) {
    // Read in the caller's transaction: the product's RLS applies.
    yield* (
      await tx.query(
        "select id as loan_id, amount, sanctioned from lending.loan where created_at <= $1",
        [asOf],
      )
    ).rows;
  },
});

await store.create(ctx, "FR-A09", "Loans", { data: { loan_id: "L1", remarks: "Reviewed" } }); // manual columns only
const rows = await store.listAsOf(ctx, { code: "FR-A09", sheet: "Loans", asOf }); // records merged; orphans last
const { rows: sheets, orphans } = await store.exportRows(ctx, { code: "FR-A09", asOf }); // for registerExport
```

- A manual write of a `source` column is refused (`row_invalid`, `source_column`); the id is required, and a second row
  for one record is refused (`ConflictError`).
- Derived columns of a source-fed sheet are computed when merged, as of `asOf`.
- At most 100,000 rows per sheet by default (`maxRows`, up to 1,000,000).
- **Migrations** `registers/0004` (a column) and `registers/0005` (an index built concurrently, a no-transaction
  file): `infrabyx-migrate` applies both. No setting or environment variable.

## 7hw. EXTERNAL register exports with keyed pseudonyms (`@infrabyx/export`, `@infrabyx/contracts`, `@infrabyx/crypto` minors; PR-FBX-72; R1-D-441, R1-D-444)

A register file that leaves the tenant (a bureau, an auditor, a regulator's portal) carries a pseudonym in place of each
person and party. Mark the columns in the definition, then call `registerExportExternal` with the tenant's MAC key and
a scope naming the recipient and purpose.

```ts
// In the definition: a column that names a person or a party (an entered text, integer or enum column).
{ key: "borrower", label: "Borrower", type: "text", required: true, order: 1, dataClass: "REGULATED", identifies: "person" }

// The tenant's MAC key, made once and kept with the tenant: const { keyId } = await kms.createTenantMacKey(tenantId);
const file = await registerExportExternal(definition, rows, "xlsx", {
  mask: { kms, keyId, scope: "bureau:2026-12" }, // same value, same token in this scope; another scope, another token
});
```

- Each identifying value becomes 32 lower-case hex characters (128 bits), written as text. `exportPseudonym(mask, value)`
  gives the token of one value, for a product that must match a recipient's reply to its own rows.
- Refused with IPB-EXP-004 (`export_unmasked`, `meta.columns`): a REGULATED column without `identifies`, and a derived
  column whose expression reads an identifying column. Mark every column that names someone; the platform cannot tell
  that free text does.
- A KMS adapter without `mac` is refused (IPB-PORT-001). `registerExport` is unchanged and stays for the tenant's own
  use (INTERNAL).
- No migration, setting or environment variable.

## 7hv. Folder profiles, restricted folders, delivery to a tenant's storage and archive retention (`@infrabyx/export`, `@infrabyx/contracts`, `@infrabyx/config` minors; PR-FBX-903; R1-D-441, R1-D-443)

`ExportService` takes a folder profile, a KMS for restricted folders, a factory that opens a registered storage target,
and the tenant's archive retention.

```ts
import { defineFolderProfile, ExportService } from "@infrabyx/export";

const profile = defineFolderProfile({
  id: "finbyx_v1",
  folders: [{ name: "01 Data" }, { name: "07 People", restricted: "hr" }],
  datasets: { employee: "07 People" },
});
const exports = new ExportService({
  ...base,
  profile,
  kms, // the tenant's key wraps each restricted folder's fresh data key (purpose `export`)
  storageTargets: (t) => openTarget(t), // build target-sftp / target-s3 from t.adapter, t.settings, t.secretRef
  archiveRetentionDays: (tenantId) => settings.int(tenantId, "dat.export.archive_retention_days"),
});
```

- **Restricted folders (`hr`, `legal`, `collections`):** only through `submit`, for a FULL archive, by a requester who
  holds the tenant function `FN:EXPORT_RESTRICTED_<CLASS>` (assign it with `TenantFunctions`, under maker-checker).
  Another holder of the function, or an ORG_OWNER, approves (R3); never the maker (`IPB-EXP-001`). The folder is a
  separate inner ZIP sealed with AES-256-GCM under a fresh data key; the outer archive lists
  `restricted_folders` (fingerprint, plaintext and inner-manifest SHA-256) and verifies without the key.
- **The key:** `requestKeyRelease(ctx, archiveId, cls)` by the export's requester; `decideKeyRelease` by another holder or
  an ORG_OWNER; then `releaseKey(ctx, releaseId)` returns it once, base64url, to the requester's signed-in session
  (`IPB-EXP-015` otherwise; an agent never). Hand it to the verifier:
  `node verify.mjs --key <key> --out <folder> "<archive folder>"`.
- **Targets:** `registerTarget` (an ORG_OWNER; purpose `TENANT_ARCHIVE` or `REGULATORY_SUBMISSION`, fixed for good);
  `decideTarget` by another ORG_OWNER; `activateTarget` checks residency in India and a canary write, then publishes
  `StorageTargetConnected`. `disableTarget` stops it.
- **Delivery:** `request(ctx, { ..., destination: { targetId } })` delivers the job's archive to an ACTIVE tenant-archive
  target once made; `deliverArchive(ctx, archiveId, targetId)` delivers an existing one. To a regulatory submission
  target, `deliverArchive` only records a person's request: another ORG_OWNER approves with `decideDelivery`, then the
  requester sends it with `completeDelivery` (`IPB-EXP-014` for an agent, a schedule or self-approval). Each delivery is
  written once at `infrabyx-exports/<archive id>.zip`, read back and ledgered; residency is checked again first.
- **Retention:** `dat.export.archive_retention_days` (TENANT, 7 to 3,650, default 30; changed by ORG_OWNER under
  maker-checker, R4), read when an archive is made; the sweep deletes it after.
- **Adopt:** migration `export/0006_targets_restricted.sql` (expand only). The archive map is now `REF-EXPORT-1.9`
  (the offline verifier opens restricted folders); without a profile, archives are as before. New codes `IPB-EXP-013`
  to `-015`.

## 7hu. Delivering archives to a tenant's own storage: the STORAGE_TARGET port (`@infrabyx/contracts`, `@infrabyx/connectors`, `@infrabyx/fakes`, `@infrabyx/testing`, `@infrabyx/config` minors; PR-FBX-904; R1-D-441, R1-D-442)

A port for storage the tenant owns: its SFTP directory (`target-sftp`, the reference) or its S3 bucket in India
(`target-s3`). `@infrabyx/export` registers and uses targets (batch 59b); a product rarely calls the port itself.

```ts
import { SftpStorageTarget, S3StorageTarget } from "@infrabyx/connectors/storage-target";
import { FakeStorageTarget } from "@infrabyx/fakes"; // tests and fixture environments

const t = new S3StorageTarget({
  enabled: () => settings.bool("int.storage_target.s3.enabled"),
  bucket,
  region: "ap-south-1",
  prefix: "infrabyx-archives",
  credentials: () => readTenantKeyFromSecrets(ref), // the tenant's key, never the platform's
});
await t.verifyResidency(); // { ok: true, region: "ap-south-1", basis: "provider" }
await t.testWrite(); // a canary, read back (and removed where the target allows)
await t.put("2026-12-14/exp_01J....zip", bytes, sha256Hex(bytes), {
  writeOnce: true,
  retainUntil,
  dataClass: "CONFIDENTIAL",
});
```

- **Residency:** S3 asks the provider; SFTP takes the allow-list entry (`int.storage_target.sftp.allow_hosts`, residency
  `IN` from the tenant's signed attestation) and checks the pinned host answers (`basis: "declared"`). Keep a target
  unusable while `ok` is false.
- **Write-once and retention:** SFTP never replaces a file and cannot lock or delete (`retainUntil` is refused
  `retention_unsupported`; the canary stays). S3 refuses an overwrite with `If-None-Match`; a bucket with Object Lock
  takes `retainUntil` in COMPLIANCE mode.
- **Refusals:** `hash_mismatch` (IPB-STOR-005), `data_class` (IPB-PORT-003), `exists` (IPB-STOR-003),
  `retention_unsupported` (IPB-STOR-004), `invalid_path`, `not_allowed`, `host_key_mismatch` (IPB-SEC-018), and the
  transport's IPB-PORT-002 labels.
- **Tests:** `storageTargetContractCases(fixtures)` from `@infrabyx/testing`; `FakeStorageTarget` takes a region and a
  write-once mode, so a product can play a target outside India or one that cannot lock.
- **Adopt:** no migration; three PLATFORM settings, all off or empty. A put carries at most 256 MiB.

## 7ht. The register period lock and checker levels (`@infrabyx/registers`, `@infrabyx/contracts` minors; PR-FBX-67, PR-UDF-097; R1-D-440)

A sheet with a `periodColumn` can be closed up to a day; afterwards a row dated on or before it is written only with a
higher approval, and the version says so.

```ts
// The sheet names its period: a required, entered, unsealed date column.
{ name: "Log", periodColumn: "period", columns: [/* { key: "period", type: "date", required: true, ... } */] }

const store = new RegisterStore({ kernel, audit, approvals, periodLock: { closeRiskClass: "R2", postCloseRiskClass: "R3" } });
approvals.register(REGISTER_ROW_ACTION, store.approvalPolicy({ checkerRoles: ["ORG_CHECKER", "ORG_OWNER"] }));
approvals.register(REGISTER_PERIOD_ACTION, store.periodApprovalPolicy({ checkerRoles: ["ORG_CHECKER"] }));

const req = await store.closePeriod(ctx, "FR-A02", "Log", "2026-09-30"); // pending until a checker approves
await store.closedUntil(ctx, "FR-A02", "Log");                            // "2026-09-30" once approved

// A late entry: refused without an approval of at least R3 (RegisterPeriodClosed, 409, approval_needed).
const late = await store.create(ctx, "FR-A02", "Log", {
  data: { period: "2026-08-31", item: "Late" },
  approval: { riskClass: "R3", levels: [{ checkerRoles: ["ORG_OWNER"] }] }, // PR-UDF-097: this change's checkers
});
late.postClose; // true, kept on the version, in its approval payload and in the ledger
```

- **Closing:** without an approvals engine the close is immediate. A close only moves later (`not_later`); the database
  refuses a move back, a delete and a truncate, so a closed period is never reopened.
- **Post-close:** a `correct` counts when the row's current period or its new one is closed, so moving a row out of a
  closed period needs the approval too.
- **Checker levels:** `approval.levels` goes to the engine as given. Level 1's roles must be among the action's checker
  roles (register the action with every role a level may name); each checker is a different person.
- **Migrate:** run `registers/0003_period_lock.sql` (expand-only). Code from this release also writes to a database
  still on 0002.

## 7hs. Derived register columns (`@infrabyx/regcalc`, `@infrabyx/registers`, `@infrabyx/contracts`, `@infrabyx/export` minors; PR-FBX-65; R1-D-342, R1-D-439)

A register column can be computed from its row, as the filed template's grey formula column is: declare it `derived`,
write the template's formula with `{key}` for each cell of the row, and the store computes it on every write; an export
recomputes it as of the export's date.

```ts
// KYC-A16 "Next updation due": =IF(D5="","",EDATE(D5,IF(C5="High",24,IF(C5="Medium",96,120))))
{ key: "next_due", label: "Next updation due", type: "date", required: false, order: 5, dataClass: "INTERNAL",
  derived: { expr: 'IF({last_updated}="","",EDATE({last_updated},IF({risk}="High",24,IF({risk}="Medium",96,120))))' } }

const store = new RegisterStore({
  kernel, audit,
  derive: {
    calendar,                                   // the entity's BusinessCalendar (the template's Holidays sheet)
    constants: (code) => settingsFor(code),     // a template's Settings and Timelines cells: @settings_b5
  },
});
const file = registerExport(def, rows, "xlsx", {
  derive: registerDeriver(def, store.deriveOptions(def.code, asOf)), // recomputed, never the stored figure
});
```

- **Language:** numbers, "text", TRUE and FALSE, dates and blanks, with `+ - * / &` and `= <> < > <= >=` as Excel reads
  them (blank equals "" and 0; date ± days is a date, date − date is days; text compares without case). Functions: IF,
  AND, OR, NOT, MIN, MAX, SUM, COUNT, ABS, ROUND, N, VALUE, SUBSTITUTE, SEARCH, ISERROR, ISNUMBER, ISBLANK, TODAY, DATE,
  YEAR, MONTH, DAY, EDATE, DAYS, DATEDIF, NETWORKDAYS, WORKDAY. A row range (`SUM(F5:J5)`) is the columns' list
  (`SUM({a},{b},{c})`). Anything else is refused when the definition is registered (`definition_invalid`,
  `derived_invalid`), as are a column the sheet does not have, a cycle, and a read of a column of a higher data class
  than the derived column's own (a REGULATED input needs a REGULATED, sealed result).
- **Writes:** a value given for a derived column is refused (`row_invalid`, `derived_given`); drop it from the input.
  An Excel error the formula does not catch (`#DIV/0!`) or a result the column cannot hold is `derived_error`.
  `TODAY()` is the write's date in Asia/Kolkata (`derive.timeZone` to change it).
- **Not in the language:** totals over a column and summary sheets (`COUNTIF`, a range across rows). Compute those as
  reports from `list`.
- **Adopt:** move each `derived:<function>` of the owning module to `derived.expr` with the template's formula, drop the
  computed value from `create` and `correct`, and pass `derive` to `registerExport`. A definition with a derived column
  is a new definition version.

## 7hr. A Keycloak login driver for tests (`@infrabyx/testing` minor; PR-FBX-901; R1-D-410, R1-D-438)

`KeycloakLoginDriver` drives a Keycloak realm's login pages the way a browser would. It is the driver the platform's
own IDENTITY contract leg uses. Point it at a test realm only.

```ts
import { KeycloakLoginDriver, keycloakTotpSecret, totp } from "@infrabyx/testing";

let secret: Uint8Array | undefined;
const r = await new KeycloakLoginDriver(
  issuer,
  "my-public-client",
  "http://127.0.0.1/callback",
).login((page, html) => {
  if (page === "login") return { username, password };
  if (page === "update_password") return { "password-new": next, "password-confirm": next };
  if (page === "configure_totp") return { totp: totp((secret = keycloakTotpSecret(html))) };
  if (page === "otp") return { otp: totp(secret!) };
  throw new Error(`unexpected page ${page}`);
});
// Exchange r.code at the token endpoint with code_verifier=r.codeVerifier (PKCE S256).
```

- **Pages:** `login`, `update_password`, `configure_totp`, `otp`, `error:<message>` or `unknown`; `r.pages` lists the
  pages answered, in order. The driver follows at most eight steps, then throws.
- **Adopt:** replace a password-only helper with the driver to test the forced change, TOTP enrolment and an MFA login
  (§7gr). The client must be public, allow the redirect URI and require PKCE S256.

## 7hq. Checklists and obligations per legal entity, and tenant feed pseudonyms from a KMS-held key (`@infrabyx/tenancy`, `@infrabyx/workflow`, `@infrabyx/contracts`, `@infrabyx/connectors`, `@infrabyx/crypto`, `@infrabyx/testing` minors; PR-FBX-91, PR-FBX-90; R1-D-430, R1-D-436)

```ts
// One run per control and period, in the caller's legal entity (the token's `ent` claim).
checklists.define({ ...definition, perEntity: true });
const run = await checklists.start(ctx, "CMP-RUN", {
  subjectRef: control.id,
  idempotencyKey: `${control.id}:${period}`, // a repeat returns this run
});

// An obligation list of one entity: import it, and schedule its tasks, in that entity's context.
await obligations.import(ctx, "OBL-NBFC", rows, { legalEntityId: ctx.entityId });

// Feed pseudonyms: the key stays in the KMS.
const feed = new FeedPseudonyms({ kernel, audit, kms, approvals });
if (await feed.rotationDue(ctx)) await feed.requestRotation(ctx, "Annual feed key rotation");
// ...another ORG_OWNER or ORG_ADMIN: await feed.decide(checker, requestId, "approve");
// ...then:                         await feed.apply(ctx, requestId);
const { epoch, pseudonym } = await feed.pseudonymOf(ctx, loan.id); // ps_<epoch>_<43 chars>
const old = await feed.pseudonymOf(ctx, loan.id, { epoch: 1 }); // resolve an earlier epoch
```

- **Entity scope:** `tenancy.entity_allowed(legal_entity_id)` in a restrictive policy shows a row of an entity only in
  that entity's context; rows without an entity are seen by all, as before. Use it on your own entity-scoped tables.
- **Idempotent start:** same code, entity and key returns the existing run; the key with another subject is
  `IPB-PORT-004`. A per-entity definition refuses a context without an entity (`entity_required`).
- **Obligation lists:** a list code is one list per tenant; importing it in another entity is `entity_mismatch`.
  Schedule an entity's tasks in that entity's context.
- **Feed key:** epochs start at 1; the first epoch and each rotation (yearly, when `rotationDue`) are R3 requests,
  applied once approved; a BYOK key is registered by key id with `requestByok` and must MAC first. Earlier epochs stay
  and resolve. Pseudonyms are one-way: resolve your own by recomputing them for your ids.
- **KMS:** `mac` and `createTenantMacKey` are new optional `KmsPort` operations; AWS KMS needs `kms:CreateKey`,
  `kms:TagResource` and `kms:GenerateMac` on the HMAC keys, Vault Transit the `hmac` and `keys` paths.
- **FinbyxCl:** move from the epoch-0 process key to `FeedPseudonyms` at your next epoch; your epoch 0 never collides
  with the platform's epochs.
- **Adopt:** migrations `tenancy` 0037 and 0038 and `workflow` 0009 (0009 runs outside a transaction and builds an index
  concurrently). No setting or environment variable.

## 7op. The record of an incident (minors of `contracts` and `trust`; common part C4; R1-D-729)

One record for an incident of your own organisation: its clocks, who was told and when, and drafts of the notices. **A person sends; this never does.** Migration `trust/0005`, no setting. If you have none of this, you may take it at once. If you have your own, keep it until after your first go-live, and change over in a pull request of its own. (§7na is the other side: a provider that tells its tenants.)

```ts
import { INCIDENT_CLOCKS, INCIDENT_DRAFTS } from "@infrabyx/contracts/incident";
import { Incidents } from "@infrabyx/trust";

const incidents = new Incidents({
  kernel,
  audit,
  clocks: [
    INCIDENT_CLOCKS.certIn,
    INCIDENT_CLOCKS.board,
    INCIDENT_CLOCKS.boardReport,
    INCIDENT_CLOCKS.people,
  ],
  roles: ["XX_COMPLIANCE"], // besides ORG_OWNER and ORG_ADMIN
  calendar: (tenantId) => calendarOf(tenantId), // §7ok; only for clocks in working days
});
const { id, number } = await incidents.open(ctx, {
  noticedAt,
  severity: "SEV2",
  class: "DATA_BREACH",
  title,
  known,
});
```

- **The clocks are data.** Each has a source and the day on which somebody read it there. All that come with it say `confirmed: null`: **`[VERIFY: counsel]`**. Take those that are yours, let counsel confirm each, and add your own, such as the hours in a contract or the rule of a regulator.

  | Clock         | Counts from         | Ends after     |
  | ------------- | ------------------- | -------------- |
  | `certIn`      | noticing it         | 6 hours        |
  | `board`       | noticing it         | without delay  |
  | `boardReport` | noticing it         | 72 hours       |
  | `people`      | noticing it         | without delay  |
  | `review`      | the fact `resolved` | 5 working days |

  The three about personal data say `inForce: false` until 13 May 2027 and run before that too, as good practice.

- **`noticedAt` is when somebody, or a system of yours, first noticed it,** not when the record was opened. It can only become earlier. No clock ever gets more time, and an incident keeps the clocks that it was opened with.
- **After you told somebody, write it down:** `told(ctx, id, { clock: "cert_in", to: "CERT-In", at, how: "PORTAL", reference })`. `complete: false` means that there are more to tell, and the clock goes on. `to` is an office or a group, never a person's name.
- **A clock that does not count** needs two people: `notNeeded` with the reason, then `confirmNotNeeded` by somebody else. Until then it goes on.
- **`update` with `status: "CLOSED"`** is refused while a clock is open. A closed record is only opened again, never changed.
- **Nothing is changed or deleted.** A mistake is taken back with `takeBack`, and both entries stay.
- **Ring the alarm yourself:** run `due(serviceCtx)` in a job of the tenant every few minutes. It names every clock that is over, due now, or ends within an hour. An item in the Work Inbox may be raised in `onEntry`. Do not send a notice from either.
- **Drafts:** `draft(ctx, id, INCIDENT_DRAFTS.certIn, { organisation, contact })` gives a subject, a text, and `missing`: what a person still has to fill in. Nothing is stored. CERT-In and the Board have forms of their own; the draft is what to put in.
- **A text holds no name, no Aadhaar number and no PAN.** The two numbers are refused; the name is your people's task. The audit ledger gets ids, codes and times, never a text.
- There is no screen yet; `list` and `get` give what one needs.

## 7ow. One product asks another (minors of `contracts`, `crypto`, `connectors`, `tenancy`, `fakes`, `config`; PR-OH-48 part 2; R1-D-738)

**Off, and for one case only:** Finbyx reads the professionals of the group directory (`directory.professional:read`). Another product or another right waits for the owner. Do not switch it on for live use before the owner says so. Migration `tenancy/0058`.

**The product that is asked** (Operations Hub):

1. Ask the other product for its public key (`machinePublicJwk`). A deploy job runs `applyKeycloakMachineClient({ client, keys, audience, enabled: true, … })`: a client without a secret, a page or a role.
2. Two people make a link for each company: `ProductLinks.ask`, then `approve` by somebody else, each with a fresh sign-in. It ends after at most 90 days, or at once with `end` by one person. For a longer time do both again before the end. Show the people of the tenant what is open with `list`.
3. In the route, and in no other:

   ```ts
   const call = await guard.verify(
     { authorization, call: req.headers[MACHINE_CALL_HEADER], method, path: req.originalUrl, body },
     "directory.professional:read",
   );
   return links.answer(serviceCtx, call, (tx) => readProfessionals(tx));
   ```

   `path` has the query, and `body` the bytes as they came. Give `MachineGuard` a replay store that all instances share (`RedisReplayStore`).

4. `int.machine_links.enabled` is `false`. It closes every answer at once, whatever the links say.

**The product that asks** (Finbyx): a KMS key of its own for this, never the one that signs its events. `MachineAsker.headers({ company, method, path, body })` gives the two headers of one call; make them anew for each try. `company` is an id, never a name.

- **What comes back when it is refused:** `IPB-IDN-001` for the sign-in; `IPB-SEC-005` (404) when there is no link, an ended one, or the switch is off. The answer is the same for all three, on purpose.
- **To change the key:** give both public keys to the other side, sign with the new one, then take the old one out.
- **For tests:** `FakeMachineIssuer` (`fakes`) stands in for the identity provider, with the same rules; `LocalKms` for the KMS.
- **The ledger** has each answer and each refusal: client, right, company, never the professionals.

## 7ox. A check of your own when somebody decides (minors of `tenancy`, `workflow`; LDC-95; R1-D-740)

No migration and no setting. Without `decisionCheck` nothing changes.

Use it where a role may decide only some requests of an action, or where a decision needs more than the platform asks, such as a reason of a certain length:

```ts
createWorkflow({
  // …
  decisionCheck: async (tx, request, { decision, reason, level }) => {
    if (request.action !== "rules.version.publish") return;
    if (tx.ctx.principal.roles.includes("TEN_LEGAL") && !(await onlyStatesTheLaw(tx, request.id)))
      return "This role decides only what states the law.";
  },
});
```

- **It can only refuse.** The platform's rules come first: the maker, the roles, the functions, the level, no second decision by one person. Only when they all agree is your check asked, and answering nothing means "go on".
- **Refuse by returning** a text, which becomes `IPB-UX-011` with the text as its detail, or an error of your own. **Do not throw to refuse.** An error that you throw is a fault: nothing is decided, and a list of requests fails as a whole.
- **`decision` is null** where nothing is decided yet: in `listCheckable`, in `openForChecker`, and when a delayed request runs. Answer there whether this person may decide the request at all, and leave out what depends on the reason.
- **It reads only.** It runs in the deciding transaction and sees what that sees; a write fails.
- **Keep it quick.** A list asks once for each request on it.
- **An item in the Work Inbox goes to a role,** so a person may still be told of a request that your check then refuses.
- A delayed request that runs in its approver's name is checked again. When your check refuses, it stops with the reason `approver_role` and waits for a person.
- If you have a check of your own around `decide` today, you may take it out after your go-live.

## 7oy. A setting that needs two people in one organisation (minor of `config`; PR-LD-67; R1-D-741)

Migration `config/0018`, then `infrabyx-migrate --settings`. Until the rules are loaded again the service holds the mark and the database does not. No mark exists to begin with.

```ts
const mark = twoPeopleKey("clm.keep.ended_years"); // "org.settings.two_people.clm.keep.ended_years"
await settings.set(ctx, mark, { tier: "TENANT", scopeId: ctx.tenantId }, true); // one person
```

From then on `set`, `setIn` and `submit` of that setting answer `pending` with a request, as for a setting that the registry puts under two people. `false` or `null` for the mark is a request as well.

- **Ask first whether there is a second person** who may approve `settings.setting.change`. With one person alone nobody could change the setting any more, or take the mark off.
- **A mark counts for the setting and for everything below it:** one for `clm.keep.ended_years` counts for `clm.keep.ended_years.nda` too. It must name a setting that people may change, or the beginning of one.
- **A person's own choice (USER) stays theirs.** A setting that only the system changes is not touched.
- **It counts at once;** a day cannot be named. A change that one person had planned for later does not begin once the setting is marked: ask for it again.
- **To take back a planned change that two people approved** takes two people as well.
- **A request of your own in place of the platform's:** name its action for the setting (`approvalActions: ["org.setting.change"]`, now for any setting that is not locked), put `key`, `tier`, `scopeId` and `value` at the top of the payload, do not seal it, and write in its executor with `scheduleApproved(tx, { key, tier, scopeId, value, reason, effectiveFrom }, requestId)`. The reason and the day then stand on the version. Do not call `submit` there: it would ask for a second request.
- **LawDocs** may do away with `ld.settings.two_people` after its go-live: set the platform's mark for each entry, then remove the list.

## 7oz. Reviewed rows in your own triggers, and why an answer is held back (minor of `contracts`, `rules`; PR-LD-66; R1-D-742)

Migration `rules/0008`. For the review itself see §7ob.

**In the database.** Your trigger may call these two functions, and never reads the platform's tables:

```sql
-- true only when every named row counts until that day (null: today)
if not rules.rows_reviewed('tnt_platform', 'ld.sgn.eligibility', new.rows, new.sign_by) then
  raise exception 'the law of this paper is not reviewed';
end if;

-- the rows that do not count, and why
select row_id, why, good_until from rules.rows_held('tnt_platform', 'ld.sgn.eligibility', new.rows, new.sign_by);
```

- **The first value is the owner of the rule set:** `tnt_platform` for a table of the platform, else the organisation. A constant in the trigger, or the row's own `tenant_id`; never a value that a person sends.
- **Name only the rows that ask for a review.** `rows_reviewed` answers no for every other row, for a row that the version in force does not have, and when no row is named.
- `why` is `not_reviewed`, `waiting` (entered, not released), `changed` (only another wording was reviewed), `expired` (the last day comes before the day you ask for), `ended`, `no_review_asked`, `no_row` or `no_rule_set`.
- **It asks the version in force now,** like a decision without `asOf`, and no day before today in India.
- **After the upgrade,** a version that was published before has no fingerprints in the database, so its rows do not count there. The next review or publication of that rule set fills them in. Deploy the application first, then switch on your trigger.

**In an answer.** With the reasons `row_not_reviewed` and `verify_row`, a decision and a result of `project` have `rowsFound`:

```ts
{ outcome: "UNDETERMINED", reason: "row_not_reviewed", ruleIds: ["note"], outputs: {},
  rowsFound: [{ rowId: "deed", counts: true, goodUntil: "2027-03-31" },
              { rowId: "note", counts: false, why: "waiting", goodUntil: "2027-06-30" }] }
```

So a page can say which paper needs ink, and for what reason. What the row would have answered is not in it: do not look it up in the table and use it all the same.

**LawDocs** can put these in place of `sgn.lines_released` and `sgn.eligibility_row_review` when it takes the platform's review.

## 7pa. A letter with a secret link to an account whose person is signed out (minor of `connectors`, `contracts`, `notify`; PR-LD-65; R1-D-743)

No migration, no setting. For a product with customer accounts that keeps no address (§7oa).

**1. Name the secret in your catalogue.** Such a class goes out only through `sendSecretTo`:

```yaml
- id: clm.letter.sign
  category: transactional
  resend: hold
  default_channels: [email]
  help_key: hlp.notify.clm.letter.sign
  deep_link: /letters
  variables: [link, title]
  secret_variables: [link]
  templates: { email: { key: clm.letter.sign, locales: [en, hi] } }
```

**2. Make the secret, keep its hash, send the letter:**

```ts
const r = await notify.sendSecretTo(ctx, {
  class: "clm.letter.sign",
  ref: accountId,
  channel: "email",
  secrets: { link: `https://…/l/${token}` },
  vars: { title },
  idempotencyKey: `letter:${letterId}:1`,
});
if (r.state !== "sent" && r.state !== "delivered") {
  // r.reason: "no_address", "suppressed" or a code. Say on the page that the letter cannot be sent.
}
```

- **Nothing of the secret is kept:** the notification holds `[redacted]`. Everything in `vars` is kept, and a value there that contains the secret is refused.
- **One try, at once.** Quiet hours and digests do not apply. After a failure make a new secret and use a new idempotency key; the same key never sends twice.
- **Call it after your own transaction,** not in it: it calls the vendor. Keep the hash of the new secret first.
- **Email, or an SMS where the link fits:** an SMS variable has 30 characters at most. WhatsApp only with a `contacts` of your own.
- **Your email vendor sees the message,** as with every link. Switch its click counting off for this domain, because it rewrites links.
- **A link that opens by itself is not enough** for anything that binds the person: ask for the code as well, and keep the link short-lived and for one use.

**3. A code to the same account,** for the page behind the link:

```ts
const codes = new ContactVerification({
  store,
  sender,
  hasher,
  accounts: customerContacts({ identity, accountOf }),
});
const at = {
  tenantId,
  ref: accountId,
  session: `${letterId}:${browserId}`,
  channel: "email",
} as const;
const c = await codes.startForAccount(at);
await codes.confirmForAccount({ ...at, challengeId: c.challengeId, code });
```

- `notifyOtpSender` needs a class for the purpose `letter`: `purposeClasses: { letter: { email: "security.letter_code" } }`. Its text says which letter page asked for the code.
- `session` ties the code to this letter and this browser: `browserId` is a random value in a cookie of your own.
- **It proves that the reader has the account's mailbox or phone today.** It is no sign-in, and it goes to the same address as the link: whoever reads that mailbox has both. Where the law asks who signed, use ESIGN or a sign-in.
- Refused with `no_address`, `code`, `challenge` (used, expired, another browser) or the limits of customer codes. Neither call tells you the address.
- **LawDocs** can then drop the kept address of people with a passkey, and the sentence that the letter cannot be sent stays for `no_address` alone.

## 7pb. A signed request to another of our products, and messages to it (minor of `connectors`, `contracts`, `crypto`, `testing`; PR-OH-50, PR-FBX-C01; R1-D-744)

No migration, no setting. Nothing is signed or sent until you call it. The Ecosystem Specification asks for this on every call, webhook and regulated message between Infrabyx products (§3.6).

**1. One key for each product and environment,** in your KMS: `ECC_NIST_EDWARDS25519` with `SIGN_VERIFY` (AWS), or `ed25519` (Vault or OpenBao Transit). For development: `local:sign-ed25519:<name>`. It signs requests and nothing else. Check it at the start:

```ts
const { kid } = await assertHttpSigningKey(kms, keyId);
const key = spkiToEd25519Jwk(await kms.getPublicKey(kid), kid); // give this to the other product
```

**2. Sign a call.** Sign the bytes that you send, and sign again for every retry, because a signature lives five minutes:

```ts
const signer = await kmsHttpSigner(kms, keyId);
const headers = { "content-type": "application/json", "idempotency-key": key };
const signed = await signHttpRequest({ method: "POST", url, headers, body }, signer);
await client.request({ method: "POST", url, body, headers: signed, idempotencyKey: key, … });
```

**3. Check a call,** before any parsing:

```ts
const verifier = new HttpSignatureVerifier({
  origin: "https://api.example.in", // your public address: a setting, never the Host header
  keys: new HttpSignatureKeyRing([{ kid, product: "FINBYX", key }]),
  replay: redisReplayStore, // one for all your instances
});
const r = await verifier.verify({ method, path: req.originalUrl, headers: req.headers, body: raw });
if (!r.ok) return problem(401, "signature-invalid"); // log r.reason, and nothing of the request
```

- **It says who called, not what they may do.** Ask the link and the token for that.
- **A POST or PATCH needs an `idempotency-key`,** and a body needs a `content-type`; both are covered. Your proxy must change neither these headers nor the path.
- **The replay store must be the same for all instances.** With `MemoryReplayStore` on two instances one request counts twice.
- **To change a key:** give the other product the new one, sign with it, then let the other side end the old one with `notAfter`.

**4. Send a message.** `ProductWebhookSender` makes one attempt, with the `whsec_` secret and the signature, over the mutual-TLS client of that product (§7eb):

```ts
const sender = new ProductWebhookSender({ client, signer, environment: "live" });
const r = await sender.deliver({ url, secrets: [current] }, event, { jws });
if (r.outcome === "retry") {
  const at = nextAttemptAt({ attempt, now, retryAfterSeconds: r.retryAfterSeconds });
  // null: 72 hours are over. Move it to the dead letters and tell both sides.
}
```

- **Keep the outbox yourself:** write the event in the transaction of your change, and call `deliver` from a job after it. Keep the attempt number and the time of the next one with the row. `HttpProductChannel` and `OutboxRelay` with `growingPauses` do all of it (§7px).
- **`gone`** (410): the other side closed the address. Stop, and tell somebody. **`refused`**: nothing was sent and a retry will not help. `not_allowed`, for example, is a host that your client does not name.
- **A regulated message** needs its detached JWS, made anew for each attempt; without it the sender refuses.
- **The receiver** checks both: `StandardWebhookReceiver` (§7dr) and `HttpSignatureVerifier` with `require: ["webhook-id", "webhook-timestamp"]`.

**5. The tenant map:** `TenantMapEntry` in `@infrabyx/contracts/events` reads the tenant, the organisation, the environment, the status and the brand. Which words `status` takes and what the dates are called is not in the Specification yet (PR-092): treat a status that you do not know as not active, and build nothing on the other fields.

**Finbyx** can send its messages with this; **Operations Hub** can replace its own signer and checker, and its own shape of the map, after its go-live. Not tried against AWS KMS itself: run `assertHttpSigningKey` against your real key first.

## 7pc. Promise, settlement, notice, sale and court messages, and a withdrawn consent (minor of `contracts`; PR-UDF-1001, PR-UDF-1002, PR-FBX-C02 to C04; R1-D-745)

No migration, no setting.

```ts
import { RECOVERY_EVENTS, recoveryIdempotencyKey } from "@infrabyx/contracts/events";

const spec = RECOVERY_EVENTS.SettlementOfferIssued; // type, schema, idempotency, regulated
const data = spec.schema.parse(event.data);
const key = recoveryIdempotencyKey("SettlementOfferIssued", event.data);
```

- **The 18 messages:** `PTPCaptured`; `SettlementApproved`, `-OfferIssued`, `-OfferAccepted`, `-Breached`; `LegalNoticeIssued`, `NoticeServiceUpdated`; `AssetRepossessed`, `AuctionScheduled`, `AuctionConcluded`, `RecoveryReceiptPosted`, `SurplusRefunded`; `LitigationCaseOpened`, `-Updated`, `-Closed`, `HearingScheduled`, `OrderRecorded`; `ConsentWithdrawn`. Amounts are integer paise.
- **`SettlementRequested` is a call, not an event:** check the body of `POST /v1/recovery-cases/{id}/settlement-requests` with `SettlementRequestedData`.
- **Signed:** `SettlementApproved`, `SettlementOfferIssued`, `LegalNoticeIssued`, `RecoveryReceiptPosted`, `OrderRecorded` (`spec.regulated`).
- **Open parts:** `proposal`, `terms`, `breach_details`, `inventory` and `substitution` take what you agree with your counterpart. Their names are proposed, not fixed (PR-094).
- **These are the lender's full messages. Never send them to the borrower's product.** That product gets a short form of its own, which the Specification names and does not describe. The proposal is in `docs/phases/R1-next-messages-proposal.md`.
- **A withdrawn consent:** whoever took the consent sends `ConsentWithdrawn` to everybody who received data under it. The receiver stops the processing, except what a law makes it keep. It is not a request to erase.

**Finbyx** can take the withdrawn consent with this schema, and keeps its own layout 0.1 of the daily file until PR-095 is filed; the proposal says that the file is signed. For a receipt taken back and a loan opened again send nothing yet (PR-096). **Udofin** keeps its own strict shapes for what a lender sends it until the short form is filed (PR-094). For what it sends: the day of a promise is `promised_date`, and the proof of an acceptance is `evidence_sha256`.

## 7pd. A module that is attached in parts (minor of `contracts`; PR-UDF-1003; R1-D-746)

No migration, no setting. A manifest without `parts` works as before.

```ts
import { AttachableModule, attachableParts } from "@infrabyx/contracts/module-lifecycle";

const manifest = AttachableModule.parse({
  id: "recovery.udofin",
  licenceSku: "RECOVERY_CORE",
  capabilities: ["mod.udofin-recovery.overdue", "mod.udofin-recovery.notices"],
  parts: [
    {
      id: "overdue",
      licenceSku: "RECOVERY_OVERDUE",
      capabilities: ["mod.udofin-recovery.overdue"] /* … */,
    },
    { id: "notices", licenceSku: "RECOVERY_NOTICES", requires: ["overdue"] /* … */ },
  ],
  // …
});
for (const m of attachableParts(manifest)) register(m); // recovery.udofin_overdue, recovery.udofin_notices
```

- Each answer is a full manifest with its own id, licence and state. Give it the lifecycle, the licence check and `ModuleAttached` that a whole module has.
- **What is in no part** stays with the module itself, under its own id and licence. If every capability is in a part, there is no such entry.
- **A capability key may hold a hyphen** between two words. The key of a feature flag may not: use an underscore there.
- **Udofin** can replace its five manifests by one. **Keep the module ids that a tenant already has:** a new id is a new module for the Hub.

## 7pe. The currency of an order, a port for escrow, and a daily rate (minors of `contracts`, `connectors`, `fakes`, `testing`; ADR-0022; PR-EQ-1001 to 1003; R1-D-747)

No migration, no setting. No live adapter, and no money moves.

**An order names its currency.** `createOrder({ amountMinor, currency: "USD", … })`, with the amount in the smallest unit (`CURRENCY_DECIMALS`: yen have no decimals). An adapter lists what it takes in `descriptor.currencies` (`currenciesOf(descriptor)`); without a list it takes INR only. **Razorpay and Cashfree take INR only today**; another currency is refused with `currency_not_taken` before any call. When a webhook event has `currency`, its amount is in that currency; without it, in INR. A payment page stays in INR.

If your code writes `Order["currency"]` into a type that allows only `"INR"`, TypeScript now says so: keep the check for INR there.

**Escrow** (`EscrowPort`, `FakeEscrow`):

```ts
const account = await escrow.openAccount({
  accountRef,
  depositor,
  beneficiary,
  currency: "INR",
  targetMinor,
});
account.payIn; // where the depositor pays; null while the partner checks the two sides
await escrow.instruct({
  accountId,
  number: 1,
  kind: "RELEASE",
  amountMinor,
  basisSha256,
  authorisation,
});
await escrow.findInstruction(accountId, 1); // also when the answer was lost
await escrow.dailyList("2026-12-30"); // opening + in - released - returned = closing
```

- You count the instructions of an account yourself: 1, 2, 3 … **Store the number before the call.** When the answer is lost, ask for the same number. Never take a new number for the same money.
- `accepted` is not `paid`. `failed` means that the money is back in the account.
- A credit with `fromDepositor: false` came from another name: a person looks at it.
- Two people approve a release in your product first; `basisSha256` is the hash of the signed settlement with its evidence.

**A daily rate** (`FxPort`, `FakeFx`): `referenceRate({ currency: "USD", day })` answers the last published rate with its own day `on`, the source, the time and the hash. `inr` is a decimal text for `per` units. You keep the whole answer with the amount that you worked out, and you decide how it rounds. A rate older than ten days is not given.

**Equator** replaces its two small ports with these. Tell us when you have chosen a partner or a source: an adapter needs the owner's word.

## 7pf. A legal hold reaches more clean-ups, and an incident has an owner (minors of `contracts`, `tenancy`, `connectors`; PR-FBX-919, PR-FBX-922; R1-D-748)

No migration, no setting. **Without `legalHoldCheck` a clean-up works as before.**

**1. Give each of these the option `legalHoldCheck: holds.cleanUpCheck(onHeld)`** (§7om): `IdempotencyExpiry`, the connectors' log of outbound calls, `statement-analysis`, the stores of the four KYC checks, and the sign-in records of customer accounts (devices, known keys, resets). `onHeld` hears what a run left out, for your own log.

These rows name no person, only hashes. So a hold reaches them in three ways only: a hold on everything, on the class (the table's name, `LEGAL_HOLD_RESOURCES`), or on one row by its id. A hold on a person does not reach them.

**2. Not held, because nothing in them is a record:** codes and challenges of a sign-in, counters of a rate limit, and the copies in the search indexes. The record that a copy was made from is held.

**3. Deletions of your own** ask `holds.heldAmong(tx, records)` in the transaction that deletes. Nothing in the platform can do that for you.

**4. The erasure of a whole tenant** (part 2 of PR-FBX-919) is not built. It waits for the owner.

**5. An incident has an `owner`** (§7op), a user's id or a role, never a name. For a feed that broke, PR-FBX-922, open an incident of the class `SERVICE_DISRUPTION`; `onEntry` can publish your own event. `INCIDENT_CLOCKS.certIn` counts for every class: name the `classes` of your clocks, so that a late file does not start the six hours.

## 7pg. A job with a time of day and a record of each run (minor of `workflow`; PR-FBX-932; R1-D-749)

Migration `workflow/0015`, no setting. If you have a scheduler of your own, keep it until after your first go-live.

```ts
const jobs = new ScheduledJobs({ kernel, audit, sweep }); // sweep: TenantSweep, with the principal of your jobs
jobs.register({
  key: "finbyx.las.margin_check",
  at: "18:30", // India; `timeZone` for another one
  on: (ctx) => settings.get(ctx, "org.las.margin_check"), // false, true, or the ids of the companies it is on for
  runsOn: async (ctx, day) => isWorkingDay(await calendarOf(ctx), day), // §7ok; default: every day
  run: async (ctx, of) => ({ checked: await check(ctx, of.day) }), // counts only, never names
});
setInterval(() => void jobs.tick(), 60_000); // in each worker; several at once are safe
```

- **A job may run twice**, after a failure or when a worker stopped. It must do no harm then: use `of.day` as the key of what you write.
- `of.day` is the day the run is for, also when it is caught up later. Up to seven missed days are caught up (`catchUpDays`, default 1), but only where the job has run before.
- It is tried three times on a day, 15 minutes apart. `tick` answers `failures`; ring your alarm when `last` is true.
- `leaseMinutes` (60) must be longer than the job takes, or a second worker takes it for lost.
- `runs(ctx, { job, state })` gives the record for a screen. An error is a code, never a text of the failure.

## 7ph. A file that you build and a person uploads (minor of `export`; PR-FBX-929; R1-D-750)

Migration `export/0010`, no setting. For a return that a person uploads to somebody else's portal. **Nothing here uploads.**

```ts
const files = new PreparedFiles({ kernel, audit });
const of = { series: "las.annex3", ref: "2027-Q1" };
const { file, body, isNew } = await files.build(ctx, { ...of, fileName: "annex3.csv" }, render);
await files.again(ctx, file.id, render); // the same bytes, or PreparedFileError "stale"
await files.filed(ctx, file.id, { portal: "NSE", reference, filedOn }, render); // the person who uploaded it
await files.list(ctx, of);
```

- **The platform keeps the SHA-256 of each version, never the bytes.** Your records make the file again. So `render(tx)` must give the same bytes for the same records: no time of day, no random id, always the same order.
- When the records have changed, `again` and `filed` refuse with `stale`. Build a new version and upload that one.
- Only a person records an upload, never a job or an agent. Check yourself who may.
- **Your export map:** the reference map does not name the two tables. If a tenant's archive should hold them, add `export.prepared_file` and `export.prepared_file_filing` to your own map.

## 7pi. Codes at the exchanges, and corporate actions (minors of `contracts`, `fakes`, `testing`; ADR-0023; PR-FBX-930, PR-FBX-931; R1-D-751)

A port without an adapter: `SecurityReferencePort`, `FakeSecurityReference` and contract cases. Which source you may use is a contract of yours; tell us when you have one. No migration, no setting.

- `listings({ exchange: "BSE", asOf })` gives the exchange's newest file on or before the day, with its own day `fileAsOf` and the SHA-256 of the source's bytes. A list that is too old for you is your own check.
- `corporateActions({ isins, from, to })` goes by record date. An action that was called off comes as `CANCELLED`, never as a gap.
- `afterCorporateAction(units, action)` says what the balance should become, to four places. `exact: false` means that something was cut off. **It explains a difference and books nothing:** the balance is what the depository says. `underPledge: null` means that the source does not say.

## 7pj. Rows that a person adds, and a file's fingerprint (minors of `ui`, `crypto`; PR-FBX-943, PR-FBX-944; R1-D-752)

No migration, no setting. Two parts for a form of `@infrabyx/ui/form`.

**`FieldRows`:** rows of fields with "Add" and "Remove".

```tsx
<FieldRows
  id="bands"
  legend="Loan-to-value bands"
  item={{ word: "band", title: "Band" }}
  values={bands}
  min={1}
  max={8}
  row={({ id, name, value }) => (
    <Field
      id={id("upto")}
      name={name("upto")}
      label="Up to"
      defaultValue={value?.upto}
      helpKey="…"
    />
  )}
/>
```

In the action: `readFieldRows(formData, "bands", { fields: ["upto", "rate"], max: 8 })`. It leaves empty rows out and gives them in the order of the page. **It checks no value; that is your schema.** `slot` in its answer is the number that you need to put an error at the right field. The server renders every row that may appear (at most 50), so keep the fields small. Without script the empty rows are not there: set `blank` to as many as people need.

**`FileFingerprint`:** the person chooses a file, and only its SHA-256 is posted. The file never leaves the device. It needs HTTPS and holds the file in memory (50 MB by default); a person may also type the 64 characters. **Check on the server that the value is 64 hexadecimal characters.** It proves which file somebody named, not that they had it.

The Hindi words are drafts (`docs/translation-review.md`).

## 7pk. A caller from outside, with a token bound to its key (minors of `contracts`, `connectors`, `tenancy`, `fakes`; PR-FBX-940, PR-FBX-94; R1-D-753)

For a system of somebody else that calls your API, such as Udofin at a lender's Finbyx. Its token is worth nothing without the key (DPoP) or the certificate that it was given to. Migration `tenancy/0059`. **Off:** nothing is answered while `int.machine_links.enabled` is `false`.

1. **Write your rights in code**, each with who may hold it: `{ "las.eligibility:read": ["UDOFIN"] }`. The form is `domain.resource:action` (Ecosystem Spec §4.5).
2. **A deploy job registers each caller**, one client for each party, tenant and company: `applyKeycloakBoundClient({ client: { clientId, product, tenantId, company, rights }, keys, audience, binding: "dpop", enabled: true, … })`. It signs in with a key of its own and has no secret, page or role; its token lives five minutes.
3. **Two people of the tenant make a link**, for at most 90 days: `new ProductLinks({ …, rights })`, as in §7ow.
4. **In the route:**

   ```ts
   const call = await guard.verify(
     { authorization, dpop: req.headers.dpop, method, url: PUBLIC_HOST + req.originalUrl },
     "las.eligibility:read",
   );
   return links.answer(serviceOf(call.tenantId), call, (tx) => quote(tx));
   ```

   Take the tenant from `call.tenantId`, never from the request. Give `BoundGuard` a replay store that all instances share.

- **`url` is the address as the caller sees it.** Build it from your own public host, never from the `Host` header.
- **With a certificate** (`binding: "certificate"`): give `certificate` from `readClientCertificate`. The proxy in front of Keycloak hands the certificate over in a header. **It must take that same header out of every request from outside**, or anybody can name any certificate.
- **The caller's side** for a product of ours is `BoundAsker`: `headers({ method, url })` for each try. Its DPoP key lives in memory only.
- The two calls about collateral in the Specification (§6.5) have no scope there yet. Choose your own names and tell us; we ask for them in the next version (PR-098).

## 7pl. A tenant's own encryption key (minors of `contracts`, `tenancy`, `connectors`, `export`; PR-FBX-917, PR-FBX-918; R1-D-754)

**Off** (`int.tenant_keys.enabled`), and not proven against AWS itself. Do not switch it on for live use before the owner says so (question #400). Migration `tenancy/0060`.

A tenant chooses a key in its own AWS account, or brings its own key material. From then on its sealed fields are under that key. **With a key in its own account, the tenant can end it: when it takes its grant back, or deletes the key, nobody can open them again, not even we.** Say this to the tenant in plain words before the first of the two people agrees. **With material that it brought it cannot:** that key is in the platform's account, and only the platform can delete it, which is not built.

```ts
const keys = new TenantKeys({ kernel, audit, kms, settings });
await keys.ask(ctx, claims, { kind: "OWNED", keyRef: "arn:aws:kms:ap-south-1:…", why });
await keys.approve(ctx2, claims2, id); // another person, fresh sign-in, within 14 days
const crypto = await keys.crypto(ctx); // in place of FieldCrypto.forTenant; anew for each piece of work
```

- **The tenant's grant must name the tenant**: `EncryptionContextSubset: { "tenant_id": "<its id>" }`, for `GenerateDataKey` and `Decrypt`. A key that also works for another tenant is refused, so nobody can register a key that somebody else granted.
- **Its own material:** `askImport` gives what the tenant needs to wrap its 32 bytes; `bringMaterial` hands the wrapped form on. The platform never sees the material and stores neither. The tenant must keep a copy: a lost one cannot be made again.
- **When the key cannot be used** every call ends with `IPB-KMS-001` and `key_unavailable` (`isKeyUnavailable`). No other key is tried. A value that was opened before can still open for up to 60 seconds, not longer.
- **Run `status(serviceCtx)` every few minutes.** A change becomes an event that the tenant sees (`events`). An outage of AWS is no event of the key.
- **What is under the tenant's key is what you give it to.** Nothing changes by itself. Pass it at each of these places, or that part stays under the platform's key for the tenant:
  - your own sealed columns, the register store, the rules service, the approvals engine and the push store (`fieldCrypto`): they take it when they are made, so make them for one piece of work with `await keys.crypto(ctx)`;
  - data requests of people, `RightsRequests`: `cryptoIn: keys.cryptoIn`;
  - restricted folders of an export: `restrictedKeyId: (_, ctx) => keys.keyId(ctx)`. With a `keyGate` it is needed, and the service does not start without it;
  - sealed values in an export, `fieldOpener`: a function that answers `keys.crypto(ctx)`;
  - files: the bucket's own key, see below.

  Not under it, whatever you pass: signatures, the audit chain, blind indexes, and the keys of a sealed store. Tell the tenant which parts of your product are under its key.

- **Long jobs wait and do not fail:** give `ExportService` the option `keyGate: keys.gate`. The job says `key_unavailable` and goes on when the key is back. In your own jobs call `keys.gate(ctx)` before each piece of work.
- **After a change of the key** the older rows stay under the older one. Move them with `crypto.moveToCurrentKey(…)`, in small batches, and only then may the tenant end the old key.
- **Files:** a bucket under a tenant's key is named in the settings of STORAGE; it is refused with `storage_key_unavailable` when the key is gone.
- Vault and OpenBao hold no key of a tenant here; they are refused with `unsupported`. A key outside AWS (HYOK) and the deletion of brought material are not built.

## 7pm. A letter as an ODT file (minors of `contracts`, `connectors`, `workflow`, `fakes`; PR-UDF-094; R1-D-755)

`odt` is a render format beside `docx` and `pdf`. **Off** (`int.docgen.soffice.enabled`) until you run a worker for it. No migration.

Gotenberg gives back PDFs only, so `SofficeOdtConverter` runs LibreOffice itself. **Run it in a worker of its own, never in an API:** an image with `libreoffice-writer-nogui` and the fonts of your letters, a user without rights, **no way to the network**, and a limit of memory. Put it beside Gotenberg's: `converter: { convertDocx: (d, f) => gotenberg.convertDocx(d, f), convertDocxToOdt: soffice.convertDocxToOdt }` in `DocxtemplaterDocgen`.

- It takes only a `.docx` that is safe to open, gives each run an empty folder and environment, and ends it after 60 seconds.
- It reads the result back. When a character of the letter is missing, its headers, footers and notes included, or a macro or an outside file is in it, the file is refused and never handed over. Page numbers and dates are not compared, because each program works them out again. We converted all 286 filed templates this way, and each one was complete. The look is not compared: open one of each template yourself.

## 7pn. Certificate pins of a phone app (minor of `crypto`; PR-UDF-101; IPB-02-50; R1-D-756)

For an app that is built with Expo. The app then speaks to your servers only when an authority that you named has signed their certificate. No migration, no setting; nothing is installed.

```ts
// app.config.ts
import * as plugins from "expo/config-plugins";
import { certificatePins, withCertificatePins } from "@infrabyx/crypto/expo-pinning";

export default ({ config }) =>
  withCertificatePins(config, certificatePins({ profile, hosts, pins, expires }), plugins);
```

- **Pins are of certification authorities, never of your own certificate.** `authorityPin(pem)` makes one. At least two different ones are needed: the authority in use, and one that you could change to on the same day.
- Every build needs them except `development` and `preview`. `expires` is 90 to 731 days ahead.
- **A step of your release** asks the real server for its chain and calls `pinsMatchChain(pins, chain)`. Never ship a build for which it says `false`: that app reaches nothing.

**To change a pin, in this order:**

1. Add the pin of the new authority and ship a build through the stores. An update over the air changes only JavaScript and never a pin.
2. Raise the lowest version that your app accepts, and wait until people have updated.
3. Only then change the certificate of the server.
4. Take the old pin out in a later build.

After `expires` Android goes back to its usual check. **iOS knows no such day:** an old iOS build keeps its pins for ever, so step 2 counts. Proven with Expo's own library of SDK 57, not on a phone.

## 7po. A file that only a counterparty can open: OpenPGP (minors of `contracts`, `connectors`, `fakes`, `testing`, `config`; ADR-0023; PR-FBX-114 (2); R1-D-757)

The port `FILE_ENCRYPTION`, for a credit bureau that takes files only under its own OpenPGP key. **Off** (`int.file_encryption.openpgp.enabled`), and unproven until the bureau's test system has opened a file. No migration.

1. **Install the library yourself:** `openpgp` exactly `6.3.2`, in the service that needs it and in no other. Another version is refused. Its licence is LGPL-3.0: leave it unchanged and unbundled, name it in your `NOTICE`, and never send it to a browser.
2. **The bureau's key** goes into `org.file_encryption.recipients`: `{ "bureau_a": { "public_key": "…", "fingerprint": "…" } }`. Two people change it. **Get the fingerprint on another way than the key**, for example by telephone: whoever swaps the key can read your files.
3. **Encrypt, then send:**

   ```ts
   const enc = new OpenPgpFileEncryption({
     enabled,
     storage,
     recipients: (t) => settings.get(serviceOf(t), "org.file_encryption.recipients"),
   });
   const e = await enc.encryptFile({
     file: { storageKey, sha256 },
     recipient: "bureau_a",
     outputPrefix,
   });
   await audit.record(tx, fileEncryptedEntry(e)); // hashes, sizes and keys, never the content
   ```

   The file then goes out through `FILE_TRANSFER` or by hand.

- **Accepted keys:** Curve25519, NIST P-256, P-384 and P-521, or RSA with 3072 bits and more. A key that is weaker, has ended, was withdrawn or has another fingerprint is refused, and the refusal says which. **RSA 2048 needs the owner's yes for that bureau.**
- At most 256 MiB, in a worker and not in an API.
- `sign: true` signs too, with a key of yours from SECRETS. Only if the bureau asks for it.
- It does not decrypt. After it is sent, nobody here can open the encrypted file: keep the source for as long as the law asks.

## 7pq. The vendor of a service, chosen in the settings (minors of `connectors`, `config`, `ui`; owner's order of 29 Dec 2026, group C; R1-D-760, R1-D-761)

A workspace chooses its vendors by itself, two people approve, and no code changes. **While nobody has chosen, nothing is different:** `int.<port>.provider` counts where the platform has one (e-mail, SMS, WhatsApp, push, digital signature), and your own order of KYC adapters. No migration. After the update run `infrabyx-migrate --settings`. A product that has a working choice of its own may keep it until after its first go-live.

The services and their vendors are `CONNECTIONS` of `@infrabyx/connectors/connections`. The whole table, with what each vendor really has, is in [connections/README.md](connections/README.md).

**1. Use the choice at each call:**

```ts
import { chosenPort } from "@infrabyx/connectors/connections";

const sms = chosenPort({ service: "sms", adapters: { msg91, "gupshup-sms": gupshup }, facts });
await (await sms.now()).send(message, call); // the first vendor in the order that can be used
sms.at("msg91"); // what a vendor already holds (an envelope, a consent, an order) is asked there
```

`facts` reads four things for the tenant of the call: the setting `int.connections.<service>`, the platform's own setting (`provider`), the vendor's switch, and the list of adapters that nobody has tried yet (`loadUnprovenAdapters`).

- **A vendor that is off, not built, or not tried (from staging on) is passed over.** If none is left, the call is refused with the reason `no_connection`. It never goes to a vendor outside the order.
- **A failed call never moves to another vendor by itself.** The thing could then happen twice.
- **What a vendor began stays there,** also when the choice changes in between: `sms.at("msg91")` is the vendor by its name.
- **KYC:** `kycMethodRouter({ adapters, order, chosen: kycOrderBySetting(facts), takenBy: kycTakenBy({ scoreChecks, bankChecks }) })`, with the same two stores that your adapters have. A retry with the same key then goes to the vendor that has it, and is not paid twice. For a second step name the vendor of the first one: `router.at(start.adapter).aadhaarOtpVerify(…)`. With a choice, a PAN goes to no second vendor after a failure. Without `chosen` the router works as before.
- **Credit bureaus:** the request names the bureau. `creditBureaus({ …, allowed: () => connectionOrder("credit_bureau", facts) })` refuses one that the workspace has not chosen.

**2. The page "Connections"** (`@infrabyx/ui`, server components, in English and in draft Hindi):

```tsx
<ConnectionsPage connections={await connectionLines(facts)} test={post} results={results} changeHref={…} waitingHref={…} />
<ConnectionChoiceForm connection={line} submit={post} />
```

- **The test button** posts `adapter`. Your server checks the role and calls `connectionTester({ adapters })`. It asks the vendor, at most once in ten seconds, and shows no text of the vendor. Pass `asked` on to the page: a captcha, stamp paper, and SMTP without `healthProbe` have no question for a test, and the page then says so.
- **A change:** read the form with `connectionChoiceFrom`, check it with `assertConnectionChoice`, then `SettingsService.set`. The setting itself takes any name; a name that nobody knows chooses nobody, and the call is refused. The setting needs a second person. Only owners and administrators may ask.
- Names and states are all that the page gets. **Credentials stay in SECRETS;** no page shows or takes them.

**3. Before a vendor takes its first call:** its credentials in SECRETS, its switch on, its test system tried. **None has been tried yet, because no account exists.** So the switches stay off.

**The swap is tested:** for eleven services one test changes only the setting, and the next call goes to the other vendor. The times are in the [exit runbook](exit/EXIT_RUNBOOK.md).

## 7pr. A second check of a PAN, a face and a photo: Cashfree (minors of `connectors`, `contracts`, `config`, `testing`; R1-D-758)

`CashfreeKyc` of `@infrabyx/connectors/kyc`, written from the software that Cashfree publishes. **Off** (`int.kyc.cashfree.enabled`) and never tried against Cashfree's own test system. No migration.

- **A PAN:** its status, and whether the name matches. It does **not** say whether the date of birth matches or whether the PAN is linked to Aadhaar, because Cashfree's published interface does not. The two fields are then missing, not `false`. Where your rule needs them, keep IDfy first.
- **A face against a photo,** and whether a photo is of a live person. No gestures.
- Credentials: `secrets/<env>/kyc/cashfree/client_id` and `client_secret`, the lender's own.
- `KYC_ADAPTER_FUNDING` and `KYC_ADAPTER_RETENTION` say `unknown` for it, until Cashfree has confirmed in writing what it keeps.

## 7ps. Four credit bureaus behind one port (minors of `connectors`, `config`, `testing`, `fakes`; R1-D-759)

`ExperianBureau`, `EquifaxBureau` and `CrifBureau` of `@infrabyx/connectors/bureau`, beside `CibilBureau`. **All off** (`int.bureau.<cic>.enabled`). `CibilBureau` works as before.

**What is there:** the consent and the purpose, an enquiry without a retry, the report scanned and kept in the lender's own storage, a report that comes later, the switch, a stand-in and the tests. **What is not there:** how each bureau is called. The bureaus give that document to their members only, and nothing is guessed. Without it every call is refused with `not_configured`.

- **The lender is the member** and signs in with its own credentials. It asks for the document with the list in [connections/bureaus.md](connections/bureaus.md).
- One developer writes it as a `BureauDialect`, in the **private** repository of the lender product. Neither the document nor anything copied from it may come into this one.
- **Ask once.** The adapter does not know your `idempotencyKey`: the same request twice is two enquiries at the bureau. Keep the pull id with your application, and read a late report with `status`. Also after an error: if your table has the pull, the bureau has made its enquiry.
- `creditBureaus({ adapters, pulls })` is all of them behind one port. A pull goes to the bureau that the request names. **It never moves to another one by itself:** that would be a second enquiry about the person, which needs their consent.
- **Your table of pulls needs one more column, `bureau`,** before you use a second bureau. The record that you `set` now carries it; a row without it is CIBIL's. If your table has fixed columns, add it with a migration of yours, or a report that comes later is asked for at the wrong bureau.

## 7pt. An amount in Indian words (minor of `contracts`; owner's answer #396; R1-D-763)

```ts
import { amountInWords, numberInWords } from "@infrabyx/contracts/amount-words";

amountInWords(12_345_678); // paise
// "Rupees One Lakh Twenty-Three Thousand Four Hundred Fifty-Six and Seventy-Eight Paise Only"
numberInWords(30); // "Thirty"
```

Whole paise only, up to the largest exact number; anything else throws. Nothing: "Rupees Zero Only". Below one rupee: "Fifty Paise Only". Below zero: "Minus Rupees …". English only. No setting, no migration.

If a paper of yours has other words today, change it after your first go-live. **A paper that was sent keeps its words:** give the new words to new papers only, because a signed or numbered paper is not made again.

## 7pu. A file of entries for TallyPrime (minors of `contracts`, `connectors`; owner's answer #396; R1-D-764)

For books that no agent (§7ck) reaches. A person imports the file by hand. **It writes a file and posts nothing.** No migration, no setting.

```ts
import { tallyFile } from "@infrabyx/connectors/accounting";

const file = tallyFile({ company: "Name in TallyPrime", batches }); // the `JournalBatch` of the agent
// file.body, file.sha256, file.vouchers, file.totalPaise, file.from, file.to, file.ledgers, …
```

- **All or nothing.** Every voucher must balance to the paisa. One wrong voucher, one journal or one id twice, a sign that XML cannot carry, or an agent as the sender: no file comes out.
- **Show the person what is in it** before the import: the number of vouchers, the total, the days, and the names in `ledgers`, `costCentres` and `voucherTypes`. The company must have these names already; the file creates none.
- **In TallyPrime:** Alt+O, Transactions, choose the file, take the backup that it offers.
- **Loaded twice?** Each voucher carries the same id as the one the agent sends. By Tally's own description a voucher from outside is imported once, however often its file is loaded. This has not been tried with a real company yet, so tell people to load a file once. **Never use the file and the agent for the same books.**
- **Give it out through `PreparedFiles` (§7ph):** the same bytes again on request, and a record of who imported it and when.
- A narration of a single line is not written, only that of the voucher, as with the agent. At most 10,000 vouchers and 32 MiB.
- A file of your own may stay until after your first go-live. **Change over at the start of a month or a year, never in the middle of a book:** your old file gave other ids, so a voucher from both would stand there twice.

## 7px. The way to another of our products (minors of `contracts`, `connectors`, `fakes`, `tenancy`; PR-LD-68; R1-D-771)

Off: nothing is sent or answered until you build it. Migration `tenancy/0061`. No setting. §7pb has the signature and the keys, §7eb the mutual-TLS client; this puts them together, in both directions.

**1. Send.** One `HttpProductChannel` for each other product:

```ts
const hub = new HttpProductChannel({
  product: "OPERATIONS_HUB", source: "urn:infrabyx:oh:", environment: "live",
  client, signer, // PartnerMtlsClient (§7eb), kmsHttpSigner (§7pb)
  inboxUrl, eventsUrl, // settings of yours
  secrets: () => currentSecrets(), // whsec_…, the new one first
  signRegulated: (event) => signRegulatedMessage(…), // without it a regulated message is refused
});
const relay = new OutboxRelay({ …, growingPauses: true,
  deliver: async (_schema, event) => throwUnlessDelivered(await hub.send(event)) });
```

- **`growingPauses`** waits longer after each failed attempt: seconds, then hours, for 72 hours in all. Then the row is parked, and `requeue` starts it afresh. With a 429 or 503 the other side's `Retry-After` counts, up to one hour. It takes the place of `maxAttempts`; giving both is an error. Your other relays stay as they are.
- What this side refuses itself, and a 410 from the other, parks the row at once. Every other answer is tried again for the 72 hours, also a 401 or 422: the other side may mend it. Look at the parked rows every day and tell the other side.

**2. Ask for what you missed,** after a break or when a number in `seq` is missing:

```ts
let q = { after: lastAfter, types: ["in.infrabyx.gtm.LeadCaptured.v1"] };
const r = await hub.missed(q); // { outcome: "page", events, after, more } or retry, refused
```

Give each message to your inbox; it knows the ones that it has. Keep `after` and ask from there the next time. **A regulated message is never in the page.** The other side sends it again by itself, with its signature.

**3. Take in.** `ProductChannelReceiver` checks the certificate, the `whsec_` secret, the signature, the sender and the shape, in this order:

```ts
const r = await receiver.receive({ method, path, headers, body, certificate });
if (!r.ok) return problem(r.status, r.code); // log r.reason, and nothing of the request
await inbox.receive(ctx, r.event, { jws: r.jws }); // checks the JWS; answer 2xx only after this
```

- `asked()` checks a question for missed messages. Read your log, **only for the tenants that a link in force names**, and answer with `missedEventsPage(rows, limit)`. Put what it returns in `redeliver` back into your outbox.
- `origin` is your public address from a setting, never the `Host` header. `replay` must be one store for all instances.
- **It says who called, not what they may have.** The link (§4.1 of the Specification) and your own rules decide that.

**4. Tests:** `ProductChannelStandIn` of `@infrabyx/fakes` is the other product in memory. Tell it what to answer with `answers`, and put missed messages into `log`.

**5. Four messages have a shape now:** `AgreementExecuted`, `CourtOrderRecorded`, `SigningRequestCompleted` and `StampInstrumentVerified`, in `LEGAL_EVENTS` with `legalIdempotencyKey`. All four are signed. People are references, and a text with an Aadhaar number, a PAN, an address or a telephone number is refused. The Specification names their fields only in words, so the names are proposed (PR-103, question #407). `SigningRequestCompleted` takes no other field; the other three do.

**The host of the schemas:** `registry.infrabyx.example` stays a placeholder until the owner has chosen a name (question #403). Read it from a setting, so that you change one line then.

**Take it** if you have no connection of your own yet. Whoever has one changes over after the first go-live. Not tried between two products in two networks yet.

## 7py. A licence from the Operations Hub, its limits, and a trial (minors of `tenancy`, `contracts`, `crypto`; PR-LD-69; R1-D-772)

Off until you build `HubLicences`. Migration `tenancy/0062`: three empty tables; nothing changes before the first licence.

```ts
const licences = new HubLicences({
  kernel,
  audit,
  hubKeys, // the pinned keys of the Hub
  trial: { sku: "YOUR_SKU", days: 14, limits: { AI_CREDITS: 100 } }, // left out: no trial
  onNotice: (tx, notice) => tellTheWorkspace(tx, notice),
});
```

- **Take a licence** in the handler of `EcosystemInbox.drain`: `await licences.apply(tx, event)`. There is no second approval, because the Hub is the source. In its place stands the Hub's signature, which is checked and kept with every version. The highest version counts, also when an older one arrives later. A wrong one is refused, and the inbox keeps the message.
- **`TenantEntitlements` (§7bi) knows these licences by itself.** Once the Hub has spoken about a SKU, only the Hub decides about it. Your own licences go on for all others.
- **A limit:** `limitIn(tx, "AI_CREDITS")` gives one number. `0`: no active licence, or only one that has ended named this meter, so an end never lifts a ceiling. `null`: no ceiling, because no licence names it. Of several active licences the highest counts; they are not added up. **A module:** `moduleIn(tx, "legal.matters")`. Both are in SQL too, for your policies: `tenancy.entitlement_limit`, `tenancy.entitlement_module`.
- **A trial:** `startTrial(ctx)`, one for each workspace, ever, at most 90 days, started by its owner or administrator (`trialRoles`). Not for a workspace with a licence for that SKU.
- **Notices:** run `tellDue` each day from your scheduled service. It tells of an end once before it comes and once when it has come. Show `forTenant(ctx)` on the plan page.
- **A licence that has ended refuses new writes, never a read or an export.** It ends on its own day, also when the Hub does not answer. The Specification recommends 30 more days for that case; this is not built (question #406).
- **Names:** `METERS` holds the meters that the Specification names. The names of plans are in no document, so `isPlanCode` checks only their form (question #404).
- **The Operations Hub signs each licence** with `signEntitlement` of `@infrabyx/crypto`, for one tenant and exactly these fields. The Specification says only "JWS by the pinned Hub key"; the exact form is proposed (PR-102, question #406).

## 7pz. An archive in numbered parts, and a check of a PDF's number (minors of `export`, `contracts`; PR-LD-70, PR-LD-71; R1-D-773)

**An archive of any size.** Off until you give `attachmentParts` to `ExportService`. Migration `export/0011`.

```ts
new ExportService({ ...options, attachmentParts: { bytes: 256 * 1024 * 1024 } });
```

- What the archive itself cannot hold goes into further ZIP files, `… - part 001.zip` and so on, with files of at most `bytes` together (default 256 MiB, at most 1 GiB; a larger file has a part of its own). The archive stays as it is: tables, trail, list and signature. Its signed manifest names each part with its size and SHA-256, and `00 Start Here/files-in-parts.csv` says which file is in which part.
- **Your page must offer all of them.** `job.parts` says how many; `listParts(ctx, archiveId)` gives them, `download(ctx, id, { part: 1 })` or `createLink` one of them. Say to the person that the files belong together.
- **The check:** all parts in one folder, then `node "00 Start Here/verify/verify-parts.mjs" <folder>`. The names of the files do not matter. A missing or changed part is found. `verify.mjs` alone checks only the archive itself.
- One single file over 1 GiB is still left out and listed (`too_large`), and so is everything over 500,000 files.
- **To a storage target:** such a job makes no parts, and an archive with parts is not delivered (`IPB-EXP-013`, `archive_in_parts`).
- An archive that expires takes its parts with it. The parts of a job that failed are deleted too; if that fails, `sweep` tries again.

**An answer before the start,** with or without parts: `checkFiles(ctx, request)` gives `{ files, bytes, fits, maxFiles, maxBytes }`. `false`: some files will be left out. `null`: nobody can say, because your map names no column with the size. Add it: `attach: { key, bytes: "file_size" }`. It is a forecast; the archive is made later.

**A PDF whose number your own check does not like:** `toPdf(doc, { refuseNumber: (text) => yourCheck(text) })`. It is asked for both forms of the number, `/ID [<…> <…>]` and `uuid:…`. Say `true`, and the next number is tried. After 1,000 of them `toPdf` throws (`number_refused`), so a check that always says yes is found. Your way around it (a space after the maker's name) can go. Without the option the bytes are as before.

## 7qa. An account that stays closed for a long time (minors of `tenancy`, `contracts`; PR-UDF-172; R1-D-774). Off: do not turn it on before the owner's yes

For an account whose data must stay for a year or longer after its closing. Read §7nf and §7nh first. Migration `tenancy/0063`. **It deletes nothing and turns nothing on.**

```ts
new Erasures({ …, staysClosed: { firstDay: async (tx, work) => dayFor(tx, work.targets[0]) } });
```

- **You give the first day** on which this account may be erased: at least 30 days and at most eight years after the closing. `null` means 30 days. It is asked at the closing, again from a week before the day, and at the start. A later day counts, an earlier one does not.
- **An open check moves the day.** If a hold, an open request or a keeping period stands in the way, the day moves by a week, with an entry in the ledger, and the people are told again.
- **It never opens by itself.** When the approval has grown old, the request waits for a new one. The plan is counted again, and **one person more** than the first time approves, in this and every later round. Who asked or approved earlier may be one of them, with a fresh proof. Then the wait of 72 hours starts anew.
- **Only two people open it again,** each with a fresh proof, by `cancel`: one asks, another agrees within 14 days. Until then nothing starts. Before the closing one person is enough, as always.
- **It holds for new requests only,** and only for one account (`kind: "account"`). A request keeps what it was made with. Do not take the option away while such an account waits: the job then reports an error for it.
- If nothing is left to erase when a new round begins, the job says so each time ("no such account"). A person looks at it then.
