// Exit as a design property (IPB-01 §01.4.13, IPB-01-38; PL6 plan §9.2): for every port this
// package builds adapters for, the reference primary, the alternative kept green in CI that an exit
// moves to, how the data moves, the data volume class of the reference deployment, and what cannot
// move (the lock-in residue) with its mitigation. `scripts/exit-runbook.mjs` turns this, the port
// catalogue's RTO tiers, a product's routing file and the drill records into
// `docs/exit/EXIT_RUNBOOK.md`. Adapter names are the descriptors' `adapter` values.
import type { PortName } from "@infrabyx/contracts/ports";

export type DataVolumeClass = "S" | "M" | "L";

export interface PortExit {
  port: PortName;
  /** The reference deployment's primary adapter (a product's routing file overrides it). */
  primary: string;
  /** The alternative adapter an exit moves to; kept green in the port's contract leg. */
  exitTarget: string;
  /**
   * Set only while the port's alternative is not built yet (`exitTarget` is then "none"): why,
   * and the decision it waits for. The runbook shows the gap instead of an exit target.
   */
  pending?: string;
  /** How the data (or the configuration) moves. */
  dataMove: string;
  /** S (< 100 GB), M (< 1 TB), L (> 1 TB) for the reference deployment. */
  volumeClass: DataVolumeClass;
  /** What cannot move and the mitigation; "None" when everything moves. */
  lockIn: string;
}

export const PORT_EXIT: readonly PortExit[] = [
  {
    port: "IDENTITY",
    primary: "keycloak",
    exitTarget: "zitadel",
    dataMove:
      "Users, roles and tenant attributes provisioned at the target by SCIM from the source; clients re-created from the realm as code",
    volumeClass: "S",
    lockIn:
      "Password hashes and passkeys do not move between identity providers: users set a new password on first sign-in and re-register passkeys and authenticators",
  },
  {
    port: "AUTHZ",
    primary: "cerbos",
    exitTarget: "openfga",
    dataMove:
      "Policies are code in the repository; relationship tuples generated at the target from the tenancy role assignments",
    volumeClass: "S",
    lockIn: "None",
  },
  {
    port: "KMS",
    primary: "aws-kms",
    exitTarget: "vault-transit",
    dataMove:
      "Every data key re-wrapped under the target's key (`FieldEnvelope` re-wrap); field ciphertexts are unchanged",
    volumeClass: "S",
    lockIn:
      "Key material of the source cannot be exported: the source keys stay enabled until every data key is re-wrapped, then are scheduled for deletion",
  },
  {
    port: "SECRETS",
    primary: "aws-sm",
    exitTarget: "vault",
    dataMove: "Each secret copied by path, then rotated at the target on cut-over",
    volumeClass: "S",
    lockIn: "None",
  },
  {
    port: "STORAGE",
    primary: "s3",
    exitTarget: "minio",
    dataMove:
      "`replicateTo` per bucket class with a manifest and SHA-256 verification of every object",
    volumeClass: "M",
    lockIn:
      "Object Lock retention and legal holds are re-applied at the target from the manifest; the source buckets keep their locks until the retention ends",
  },
  {
    port: "QUEUE",
    primary: "bullmq",
    exitTarget: "pg-boss",
    dataMove:
      "Producers paused, in-flight jobs drained, then the route switched; jobs are idempotent by key and the outboxes re-deliver anything lost",
    volumeClass: "S",
    lockIn: "None",
  },
  {
    port: "WORKFLOW",
    primary: "temporal",
    exitTarget: "temporal-cloud",
    dataMove:
      "Drain then restart: new executions start on the target while running ones finish on the source (Worker Versioning)",
    volumeClass: "S",
    lockIn:
      "Workflow histories do not move; long-running workflows restart from their durable state in PostgreSQL. Temporal Cloud takes INTERNAL inputs only (PL2-D-16)",
  },
  {
    port: "FEATURE_FLAG",
    primary: "unleash",
    exitTarget: "config-db",
    dataMove:
      "The flag registry synchronised into the target; tenant overrides exported and replayed",
    volumeClass: "S",
    lockIn: "None",
  },
  {
    port: "OBSERVABILITY",
    primary: "otel",
    exitTarget: "otel",
    dataMove: "The OpenTelemetry Collector's exporters re-pointed at the target backend",
    volumeClass: "M",
    lockIn: "Telemetry history stays in the source backend until its retention ends",
  },
  {
    port: "EMAIL",
    primary: "ses",
    exitTarget: "brevo",
    dataMove: "Configuration swap; the suppression list exported and imported",
    volumeClass: "S",
    lockIn:
      "Sending reputation is rebuilt at the target: DKIM and SPF re-verified and volume ramped over about two weeks. Inbound replies (PR-LDC-50, R1-D-177) are SES-only for now: Brevo's inbound parsing carries neither a payload signature nor a receiving-side DMARC verdict, so its route is not offered and an exit leaves replies off (`ntf.reply.enabled`) until another receiving adapter is built",
  },
  {
    port: "SMS",
    primary: "msg91",
    exitTarget: "gupshup-sms",
    dataMove: "Configuration swap",
    volumeClass: "S",
    lockIn:
      "DLT headers and templates are registered per provider: re-registered at the target (allow seven days)",
  },
  {
    port: "WHATSAPP",
    primary: "meta-cloud",
    exitTarget: "gupshup",
    dataMove: "Configuration swap; message templates re-submitted for approval",
    volumeClass: "S",
    lockIn:
      "The business number is tied to its provider: migrated with the provider's number migration, or a new number registered and announced",
  },
  {
    port: "PUSH",
    primary: "fcm",
    exitTarget: "expo",
    dataMove: "Configuration swap; device tokens re-registered by the apps on their next start",
    volumeClass: "S",
    lockIn: "None",
  },
  {
    port: "PAYMENTS",
    primary: "razorpay",
    exitTarget: "cashfree",
    dataMove:
      "Configuration swap for new payments; settlements and refunds of earlier payments finish at the source",
    volumeClass: "S",
    lockIn:
      "Mandates (e-NACH, UPI AutoPay) are tied to the payment aggregator: customers re-authorise at the target",
  },
  {
    port: "PAYOUTS",
    primary: "cashfree-payouts",
    exitTarget: "fake-payouts",
    dataMove:
      "Configuration swap for new payouts, each approved again by two people for the new account: an approval names the account that pays. The records of earlier payouts stay in the platform; the receivers are registered and checked again at the target",
    volumeClass: "S",
    lockIn:
      "A payout belongs to the vendor that took it: it is followed there to its end and never sent through another. RazorpayX, the reference of IPB-01, is the second adapter (docs/connections/bank-payouts-plan.md)",
  },
  {
    port: "ESIGN",
    primary: "leegality",
    exitTarget: "digio",
    dataMove:
      "Configuration swap for new envelopes; signed documents and their audit trails are already held in STORAGE",
    volumeClass: "S",
    lockIn: "Envelopes in flight at cut-over complete at the source",
  },
  {
    port: "KYC",
    primary: "digio-kyc",
    exitTarget: "idfy-kyc",
    dataMove:
      "Configuration swap per method for new checks (`kycMethodRouter`, by its order or by the workspace's choice in `int.connections.<service>`); documents and results are already held in STORAGE and the product's records. IDfy covers PAN, face match, liveness, Aadhaar OTP (for a notified RE) and pennyless bank account checks today, and Cashfree PAN, face match and passive liveness (R1-D-758); CKYC has one adapter, `digio-ckyc`, on the lender's own server (R1-D-776); DigiLocker and Aadhaar offline at IDfy are added when its sandbox confirms them",
    volumeClass: "S",
    lockIn:
      "KYC requests the customer has not completed at cut-over are started again at the target; a keyed DigiLocker pull is retried at the adapter that made it, whose records (`connectors.kyc_digilocker_pull`) live 24 hours and do not move; an Aadhaar OTP sent but not verified at cut-over is requested again at the target, and a keyed verify's record (`connectors.kyc_aadhaar_otp_verify`, 24 hours) stays with its adapter; a keyed bank account check is retried at the adapter that made it, whose record (`connectors.kyc_bank_account_verify`, 24 hours) does not move; a keyed liveness check or face match is retried at the adapter that made it, whose record (`connectors.kyc_score_check`, 24 hours) does not move",
  },
  {
    port: "BUREAU",
    primary: "cibil",
    exitTarget: "experian",
    dataMove:
      "Configuration swap per CIC for new pulls (`creditBureaus` asks the CIC that the request names; `int.connections.credit_bureau`); the member's own dialect for the target CIC must exist first (R1-D-759); raw reports and their summaries are already in the tenant's STORAGE and the product's records",
    volumeClass: "S",
    lockIn:
      "Each CIC holds its own data: a pull at another CIC is a new enquiry, not a copy; pending reports finish at the source",
  },
  {
    port: "AA_FIU",
    primary: "setu-aa",
    exitTarget: "cashfree-aa",
    dataMove:
      "Configuration swap for new consents (`int.connections.account_aggregator`); fetched FI payloads are already in the tenant's STORAGE. Cashfree gives deposit accounts only, once for each consent, in a layout of its own (`schemaVersion`), and has no call to revoke (R1-D-777)",
    volumeClass: "S",
    lockIn:
      "Consents live at the AA and the FIU's provider: customers approve again through the target; open consents are revoked at the source",
  },
  {
    port: "STATEMENT_ANALYSIS",
    primary: "platform-statement",
    exitTarget: "http-statement",
    dataMove:
      "Configuration swap for new analyses; statements and reports are already in the tenant's STORAGE, and the analysis records live 24 hours",
    volumeClass: "S",
    lockIn:
      "Report formats differ between analysers (the in-platform report is a checksum summary, not a credit analysis): a product re-runs an analysis at the target rather than converting reports; pending analyses finish at the source",
  },
  {
    port: "GRC",
    primary: "generic-grc",
    exitTarget: "fake-grc",
    dataMove:
      "Configuration swap to another GRC system speaking the Ecosystem Spec 9.2 contract (int.grc.generic.host); the platform keeps nothing, and the evidence stays in the product's STORAGE. The outgoing system exports obligations, controls, open issues and the evidence index with hash-chain heads, and the incoming one imports them before the effective date (Ecosystem Spec 9.1)",
    volumeClass: "S",
    lockIn:
      "Records and their idempotency keys live at the GRC system that took them: producers dual-publish for one compliance period (Ecosystem Spec 9.1), and an incident's update order restarts at the target from its last update",
  },
  {
    port: "FILE_TRANSFER",
    primary: "sftp",
    exitTarget: "fake-file-transfer",
    dataMove:
      "Configuration swap: the platform keeps no files; the files sent and received are the product's (in its STORAGE) and the counterparty's. Another SFTP client is configured with the same targets, pinned host keys and client keys in SECRETS",
    volumeClass: "S",
    lockIn:
      "None at the platform: SFTP is an open protocol, and each counterparty's server, host keys and accounts are the counterparty's; a key rotation is a SECRETS and pin change",
  },
  {
    port: "FILE_ENCRYPTION",
    primary: "openpgp",
    exitTarget: "fake-file-encryption",
    dataMove:
      "Configuration swap: OpenPGP is an open format (RFC 9580). Another library, or GnuPG in the worker, takes the same public keys and fingerprints from org.file_encryption.recipients and the signing key from SECRETS; files already sent stay as they are",
    volumeClass: "S",
    lockIn:
      "None: the counterparty's key is the counterparty's, and the format is read by every OpenPGP program",
  },
  {
    port: "PLEDGE_DEP",
    primary: "cdsl-las",
    exitTarget: "fake-pledge-dep",
    dataMove:
      "Configuration swap for new pledges; the platform keeps nothing. A pledge lives at the depository that holds the securities (CDSL or NSDL), so pledges in force stay where they are until closed or invoked, and the product's records keep the pledge references",
    volumeClass: "S",
    lockIn:
      "None at the platform: the depository is fixed by where the borrower's demat account is, not by the platform; each depository's lender interface is a separate adapter (cdsl-las, nsdl-epledge)",
  },
  {
    port: "LIEN_RTA",
    primary: "mf-central",
    exitTarget: "fake-lien-rta",
    dataMove:
      "Configuration swap for new liens; the platform keeps nothing. A lien lives at the fund's registrar (CAMS or KFintech, also reached through MF Central), so liens in force stay where they are until revoked or redeemed",
    volumeClass: "S",
    lockIn:
      "None at the platform: the registrar is fixed by the fund, not by the platform; MF Central and the registrars' own interfaces are separate adapters (mf-central, cams, kfintech)",
  },
  {
    port: "PRICE_FEED",
    primary: "nse-bhavcopy",
    exitTarget: "fake-price-feed",
    dataMove:
      "Configuration swap; the platform keeps no price files. Each snapshot the product kept carries its source file's SHA-256 and own date, so past valuations stay traceable after a change of source",
    volumeClass: "S",
    lockIn:
      "None: the bhavcopy and the NAV report are public files, and a bond valuer's file is read per date; another source of the same kind is another adapter",
  },
  {
    port: "STORAGE_TARGET",
    primary: "target-sftp",
    exitTarget: "target-s3",
    dataMove:
      "Configuration swap: the platform keeps no delivered copy. Archives already delivered stay in the tenant's own storage, and every delivery record keeps the archive's SHA-256 and the target's answer; a new target is registered (residency and canary checked) and later archives go there. Download stays available throughout",
    volumeClass: "S",
    lockIn:
      "None at the platform: the storage is the tenant's own (an SFTP server or an S3 bucket), and SFTP and the S3 API are open protocols; a delivered object locked in COMPLIANCE mode stays locked where it is until its date",
  },
  {
    port: "ESTAMP",
    primary: "nesl-dde",
    exitTarget: "fake-estamp",
    dataMove:
      "Configuration swap for new executions; executed documents with the information utility's record are already held in STORAGE",
    volumeClass: "S",
    lockIn:
      "NeSL is the information utility that offers Digital Document Execution: documents in execution at cut-over finish at NeSL, and without it products fall back to eSign on the stamped document (R1-D-62)",
  },
  {
    port: "DISPATCH",
    primary: "by-hand",
    exitTarget: "fake-dispatch",
    dataMove:
      "Configuration swap for new letters; the letters, their numbers and the scans are in the product's own table and STORAGE",
    volumeClass: "S",
    lockIn:
      "None by hand. A letter that is on its way is finished by the person who sent it (R1-D-794)",
  },
  {
    port: "VIDEO_MEET",
    primary: "livekit",
    exitTarget: "none",
    pending:
      "The alternative (100ms, owner answer #88) is built when a product needs it; LiveKit is self-hosted, so leaving it is a hosting change rather than a vendor exit",
    dataMove:
      "Configuration swap for new rooms; recordings and their manifests are already in the tenant's STORAGE, and no provider copy exists",
    volumeClass: "S",
    lockIn: "Calls in progress at cut-over finish on the source",
  },
  {
    port: "DOCGEN",
    primary: "gotenberg",
    exitTarget: "none",
    pending:
      "The template adapter (docxtemplater) follows when a product needs it; Gotenberg is self-hosted in the cluster, so leaving it is a hosting change rather than a vendor exit",
    dataMove:
      "Configuration swap; rendered documents are already in the tenant's STORAGE, and the renderer keeps nothing",
    volumeClass: "S",
    lockIn:
      "Page layout can differ slightly between HTML renderers; golden PDFs are re-baselined on a switch",
  },
  {
    port: "MAILBOX",
    primary: "imap",
    exitTarget: "none",
    pending:
      "IMAP is an open protocol that most mail providers speak, so leaving a provider is a new mailbox in the settings; the adapter for Microsoft Graph needs an account and the owner's decision",
    dataMove:
      "Configuration swap: the mail stays with the provider or is moved by its own tools. The intake knows a message by its bytes, so mail that was moved unchanged is not taken twice",
    volumeClass: "S",
    lockIn: "None at the platform",
  },
  {
    port: "OCR",
    primary: "tesseract",
    exitTarget: "none",
    pending:
      "Tesseract is open source and runs inside the product, so there is no vendor to leave; a vendor adapter needs an account and the owner's decision",
    dataMove:
      "Configuration swap; the files stay in the tenant's STORAGE, and the reader keeps nothing",
    volumeClass: "S",
    lockIn:
      "Another reader words and places lines differently; texts already kept are not read again",
  },
  {
    port: "AV",
    primary: "clamav",
    exitTarget: "none",
    pending:
      "The IPB-01 alternatives (hash-only lookups, a cloud-native malware scanner) need an external account the owner has not chosen; clamd is self-hosted in the cluster, so leaving it is a hosting change rather than a vendor exit",
    dataMove:
      "Configuration swap; files stay in the tenant's STORAGE and the scanner keeps nothing but its signature databases",
    volumeClass: "S",
    lockIn:
      "Threat names differ between engines; callers act on the verdict, not the name, so only reports change",
  },
  {
    port: "PDF",
    primary: "pdf-text",
    exitTarget: "none",
    pending:
      "Text extraction (PR-LDC-39) and a line on every page (PR-UDF-139) are built, in-process with no vendor; PDF/A conversion goes through the Gotenberg of the DOCGEN port; the other IPB-01 file operations (pdf-lib, pdfcpu) follow when a product needs them",
    dataMove:
      "Configuration swap; files stay in the tenant's STORAGE and the parser keeps nothing between calls",
    volumeClass: "S",
    lockIn:
      "Line breaks and spacing of extracted text can differ between parsers; products that store text re-extract on a switch",
  },
  {
    port: "EGRESS",
    primary: "governed",
    exitTarget: "none",
    pending:
      "The IPB-01 alternative is cloud NAT with egress rules, a network layer the deployment adds beneath the in-process guard rather than a second adapter (PR-LDC-40, R1-D-176)",
    dataMove: "Configuration swap; the guard keeps nothing between calls",
    volumeClass: "S",
    lockIn: "None: the allow-lists are settings (`int.web_snapshot.allow_hosts`)",
  },
  {
    port: "ACCOUNTING",
    primary: "tallyprime",
    exitTarget: "none",
    pending:
      "SAP and Zoho Books adapters are built only when a tenant needs them (R1-D-122); the in-memory fake keeps the contract cases green meanwhile, and TallyPrime itself stays unproven until a sandbox company exists (OWNER-QUESTIONS #128, R1-D-178)",
    dataMove:
      "The books stay the tenant's own, in TallyPrime; the platform keeps only the posted batches and their results (`connectors.tally_journal`), which go with the tenant's export",
    volumeClass: "S",
    lockIn:
      "None: every voucher carries the platform's REMOTEID (`ipb:<journal>:<reference>`), so another sink or a person can reconcile what was posted",
  },
  {
    port: "RULES",
    primary: "zen",
    exitTarget: "json-rules",
    dataMove: "Decision tables are code in the repository; the routing swaps the evaluator",
    volumeClass: "S",
    lockIn: "None",
  },
  {
    port: "LLM",
    primary: "bedrock-claude-in",
    exitTarget: "gemini-vertex-asia-south1",
    dataMove: "Model route swap in the AI gateway after the target passes the eval gate (IPB-03)",
    volumeClass: "S",
    lockIn: "Prompts are re-evaluated per model against the golden sets before the swap",
  },
  {
    port: "EMBEDDING",
    primary: "bedrock-claude-in",
    exitTarget: "gemini-vertex-asia-south1",
    dataMove: "The retrieval corpus re-embedded into a new index, then the index alias switched",
    volumeClass: "S",
    lockIn: "Vectors are model-specific: the corpus is re-embedded, not copied",
  },
  {
    port: "SEARCH",
    primary: "postgres-fts",
    exitTarget: "none",
    pending:
      "Amazon OpenSearch Service in Mumbai is IPB-01's second adapter for a product that outgrows PostgreSQL; it needs a paid service, so it waits for the owner (R1-D-604)",
    dataMove: "Every collection indexed again from the product's own records (`reindex`)",
    volumeClass: "S",
    lockIn: "None: the index holds only words of records that the product keeps",
  },
  {
    port: "IMAGE_GEN",
    primary: "gemini-imagen",
    exitTarget: "flux-self-hosted",
    dataMove: "Model route swap in the AI gateway; generated images are already held in STORAGE",
    volumeClass: "S",
    lockIn: "None",
  },
  {
    port: "MEDIA",
    primary: "sharp",
    exitTarget: "passthrough",
    dataMove: "Configuration swap; renditions already held in STORAGE stay valid",
    volumeClass: "S",
    lockIn:
      "Without an image library new uploads are served as uploaded (no re-encoding) until another MEDIA adapter is wired",
  },
  {
    port: "CAPTCHA",
    primary: "turnstile",
    exitTarget: "hcaptcha",
    dataMove:
      "Configuration swap: the public forms load the target's widget and the API verifies with its secret; nothing is stored",
    volumeClass: "S",
    lockIn:
      "Tokens issued by the source in the last few minutes fail at the target; the forms ask again (R1-D-50)",
  },
  {
    port: "DEVICE_ATTESTATION",
    primary: "native",
    exitTarget: "fake-device-attestation",
    dataMove:
      "Configuration swap; App Attest keys stay with the product's devices (public keys and counters), Play Integrity holds nothing",
    volumeClass: "S",
    lockIn:
      "Without Google or Apple there is no genuine-device signal: the product fails closed above test environments until another adapter is wired (R1-D-59)",
  },
];
