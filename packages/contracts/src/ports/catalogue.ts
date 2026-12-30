// Port catalogue as metadata (IPB-01 §01.4.4.2, §01.4.4.3). Interfaces for the thirteen PL2 ports and
// the four PL3 ports (RULES, NOTIFY, PUSH, ESIGN) and the five PL4 AI ports (LLM, EMBEDDING, IMAGE_GEN,
// SPEECH, RERANK, in `ai.ts`), the twelve PL5 website ports (`web.ts`) and MEDIA (`media.ts`, #53) are in this folder; the rest land with the phase
// that builds their adapters (PL1-D-02, PL2 plan §1, PL3 plan §10).

export type PortTier = 0 | 1 | 2 | 3;

export interface PortInfo {
  /** Exit-RTO tier (IPB-01 §01.4.13). */
  tier: PortTier;
  /** Settings prefix for routing and behaviour keys. */
  configPrefix: string;
  ownerFile: string;
  /** True when the interface is defined in @infrabyx/contracts already. */
  interfaceDefined: boolean;
}

export const PORT_CATALOGUE = {
  IDENTITY: { tier: 0, configPrefix: "int.identity.", ownerFile: "IPB-01", interfaceDefined: true },
  AUTHZ: { tier: 0, configPrefix: "int.authz.", ownerFile: "IPB-01", interfaceDefined: true },
  STORAGE: { tier: 1, configPrefix: "int.storage.", ownerFile: "IPB-01", interfaceDefined: true },
  QUEUE: { tier: 1, configPrefix: "int.queue.", ownerFile: "IPB-01", interfaceDefined: true },
  WORKFLOW: {
    tier: 1,
    configPrefix: "int.workflow.",
    ownerFile: "IPB-01",
    interfaceDefined: true,
  },
  CACHE: { tier: 3, configPrefix: "int.cache.", ownerFile: "IPB-01", interfaceDefined: false },
  SEARCH: { tier: 2, configPrefix: "int.search.", ownerFile: "IPB-01", interfaceDefined: true },
  VECTOR: { tier: 2, configPrefix: "int.vector.", ownerFile: "IPB-01", interfaceDefined: true },
  SECRETS: { tier: 1, configPrefix: "int.secrets.", ownerFile: "IPB-01", interfaceDefined: true },
  KMS: { tier: 0, configPrefix: "int.kms.", ownerFile: "IPB-01", interfaceDefined: true },
  EMAIL: { tier: 2, configPrefix: "int.email.", ownerFile: "IPB-01", interfaceDefined: true },
  SMS: { tier: 2, configPrefix: "int.sms.", ownerFile: "IPB-01", interfaceDefined: true },
  WHATSAPP: {
    tier: 2,
    configPrefix: "int.whatsapp.",
    ownerFile: "IPB-01",
    interfaceDefined: true,
  },
  PUSH: { tier: 2, configPrefix: "int.push.", ownerFile: "IPB-01", interfaceDefined: true },
  VOICE: { tier: 2, configPrefix: "int.voice.", ownerFile: "IPB-01", interfaceDefined: false },
  PAYMENTS: {
    tier: 1,
    configPrefix: "int.payments.",
    ownerFile: "IPB-01",
    interfaceDefined: true,
  },
  PAYOUTS: { tier: 1, configPrefix: "int.payouts.", ownerFile: "IPB-01", interfaceDefined: true },
  ESIGN: { tier: 2, configPrefix: "int.esign.", ownerFile: "IPB-01", interfaceDefined: true },
  ESTAMP: { tier: 2, configPrefix: "int.estamp.", ownerFile: "IPB-01", interfaceDefined: true },
  KYC: { tier: 2, configPrefix: "int.kyc.", ownerFile: "IPB-01", interfaceDefined: true },
  COMPANY_DATA: {
    tier: 3,
    configPrefix: "int.company_data.",
    ownerFile: "IPB-01",
    interfaceDefined: true,
  },
  LLM: { tier: 2, configPrefix: "ai.llm.", ownerFile: "IPB-01, IPB-03", interfaceDefined: true },
  EMBEDDING: {
    tier: 2,
    configPrefix: "ai.embedding.",
    ownerFile: "IPB-01, IPB-03",
    interfaceDefined: true,
  },
  IMAGE_GEN: {
    tier: 2,
    configPrefix: "ai.image_gen.",
    ownerFile: "IPB-01, IPB-03",
    interfaceDefined: true,
  },
  SPEECH: {
    tier: 2,
    configPrefix: "ai.speech.",
    ownerFile: "IPB-01, IPB-03",
    interfaceDefined: true,
  },
  TRANSLATE: {
    tier: 2,
    configPrefix: "ai.translate.",
    ownerFile: "IPB-01",
    interfaceDefined: true,
  },
  OCR: { tier: 2, configPrefix: "ai.ocr.", ownerFile: "IPB-01", interfaceDefined: true },
  DOCGEN: { tier: 2, configPrefix: "int.docgen.", ownerFile: "IPB-01", interfaceDefined: true },
  PDF: { tier: 2, configPrefix: "int.pdf.", ownerFile: "IPB-01", interfaceDefined: true },
  VIDEO_MEET: {
    tier: 2,
    configPrefix: "int.video_meet.",
    ownerFile: "IPB-01",
    interfaceDefined: true,
  },
  CALENDAR: {
    tier: 3,
    configPrefix: "int.calendar.",
    ownerFile: "IPB-01",
    interfaceDefined: true,
  },
  WORKSPACE: {
    tier: 3,
    configPrefix: "int.workspace.",
    ownerFile: "IPB-01",
    interfaceDefined: false,
  },
  ANALYTICS: {
    tier: 3,
    configPrefix: "mkt.analytics.",
    ownerFile: "IPB-01",
    interfaceDefined: true,
  },
  TAG_MANAGER: {
    tier: 3,
    configPrefix: "mkt.tag_manager.",
    ownerFile: "IPB-01",
    interfaceDefined: true,
  },
  FEATURE_FLAG: {
    tier: 3,
    configPrefix: "eng.flags.",
    ownerFile: "IPB-01",
    interfaceDefined: true,
  },
  OBSERVABILITY: {
    tier: 2,
    configPrefix: "eng.otel.",
    ownerFile: "IPB-01",
    interfaceDefined: true,
  },
  ERROR_TRACKING: {
    tier: 3,
    configPrefix: "eng.errors.",
    ownerFile: "IPB-01",
    interfaceDefined: false,
  },
  DNS_CDN: { tier: 1, configPrefix: "int.dns_cdn.", ownerFile: "IPB-01", interfaceDefined: false },
  GEO_MAPS: { tier: 3, configPrefix: "int.geo.", ownerFile: "IPB-01", interfaceDefined: false },
  RULES: { tier: 2, configPrefix: "rules.", ownerFile: "IPB-01", interfaceDefined: true },
  BILLING: { tier: 1, configPrefix: "int.billing.", ownerFile: "IPB-01", interfaceDefined: true },
  CRM: { tier: 2, configPrefix: "int.crm.", ownerFile: "IPB-01", interfaceDefined: true },
  // Supplementary ports (IPB-01 §01.4.4.3)
  RERANK: { tier: 2, configPrefix: "ai.rerank.", ownerFile: "IPB-03", interfaceDefined: true },
  INTERPRETER: {
    tier: 3,
    configPrefix: "int.interpreter.",
    ownerFile: "IPB-06",
    interfaceDefined: false,
  },
  NOTIFY: { tier: 2, configPrefix: "int.notify.", ownerFile: "IPB-07", interfaceDefined: true },
  TRUST: { tier: 2, configPrefix: "int.trust.", ownerFile: "IPB-08", interfaceDefined: true },
  SUPPORT: { tier: 3, configPrefix: "int.support.", ownerFile: "IPB-04", interfaceDefined: true },
  BACKLOG: { tier: 3, configPrefix: "int.backlog.", ownerFile: "IPB-04", interfaceDefined: true },
  CONSENT: {
    tier: 1,
    configPrefix: "int.consent.",
    ownerFile: "IPB-04, IPB-05",
    interfaceDefined: true,
  },
  MEDIA: { tier: 2, configPrefix: "int.media.", ownerFile: "IPB-04", interfaceDefined: true },
  AV: { tier: 2, configPrefix: "int.av.", ownerFile: "IPB-02, IPB-04", interfaceDefined: true },
  PLAGIARISM: {
    tier: 3,
    configPrefix: "int.plagiarism.",
    ownerFile: "IPB-04",
    interfaceDefined: false,
  },
  EGRESS: {
    tier: 1,
    configPrefix: "int.egress.",
    ownerFile: "IPB-02, IPB-04",
    interfaceDefined: true,
  },
  LAW_REGISTER: {
    tier: 3,
    configPrefix: "int.law_register.",
    ownerFile: "IPB-05, IPB-07",
    interfaceDefined: true,
  },
  HR: { tier: 3, configPrefix: "int.hr.", ownerFile: "IPB-04", interfaceDefined: true },
  /** OH14 claims gate (Ecosystem §6.29); the local Claims Register answers until it exists. */
  CLAIMS: {
    tier: 3,
    configPrefix: "int.claims.",
    ownerFile: "IPB-04, IPB-08",
    interfaceDefined: true,
  },
  SOCIAL_PUBLISHER: {
    tier: 3,
    configPrefix: "int.social.",
    ownerFile: "OH v1.1",
    interfaceDefined: false,
  },
  ADS: { tier: 3, configPrefix: "int.ads.", ownerFile: "OH v1.1", interfaceDefined: false },
  CRM_MARKETING: {
    tier: 3,
    configPrefix: "int.crm_marketing.",
    ownerFile: "OH v1.1",
    interfaceDefined: true,
  },
  // Operations Hub PR-OH-38 (ADR-0021): a mailbox as an intake.
  MAILBOX: { tier: 2, configPrefix: "int.mailbox.", ownerFile: "ADR-0021", interfaceDefined: true },
  ACCOUNTING: {
    tier: 2,
    configPrefix: "int.accounting.",
    ownerFile: "OH v1.1",
    interfaceDefined: true,
  },
  PAYROLL: { tier: 2, configPrefix: "int.payroll.", ownerFile: "OH v1.1", interfaceDefined: false },
  BUREAU: {
    tier: 2,
    configPrefix: "int.bureau.",
    ownerFile: "FBX v1.6",
    interfaceDefined: true,
  },
  AA_FIU: {
    tier: 2,
    configPrefix: "int.aa_fiu.",
    ownerFile: "FBX v1.6",
    interfaceDefined: true,
  },
  /** Collection half only so far (R1-D-80, ADR-0006); disbursement methods follow. */
  DISBURSEMENT_RAIL: {
    tier: 1,
    configPrefix: "int.disbursement_rail.",
    ownerFile: "FBX v1.6",
    interfaceDefined: true,
  },
  CAPTCHA: {
    tier: 3,
    configPrefix: "int.captcha.",
    ownerFile: "ADR-0004 (Udofin PR-UDF-029)",
    interfaceDefined: true,
  },
  DEVICE_ATTESTATION: {
    tier: 2,
    configPrefix: "int.device_attestation.",
    ownerFile: "ADR-0004 (Udofin PR-UDF-028)",
    interfaceDefined: true,
  },
  TELEPHONY: {
    tier: 2,
    configPrefix: "int.telephony.",
    ownerFile: "ADR-0007 (Finbyx PR-FBX-38)",
    interfaceDefined: true,
  },
  DISPATCH: {
    tier: 2,
    configPrefix: "int.dispatch.",
    ownerFile: "ADR-0008 (Finbyx PR-FBX-41)",
    interfaceDefined: true,
  },
  COURT_DATA: {
    tier: 3,
    configPrefix: "int.court_data.",
    ownerFile: "ADR-0009 (Finbyx PR-FBX-42)",
    interfaceDefined: true,
  },
  ODR: {
    tier: 2,
    configPrefix: "int.odr.",
    ownerFile: "ADR-0010 (Finbyx PR-FBX-44; Ecosystem Spec 8.9)",
    interfaceDefined: true,
  },
  STATEMENT_ANALYSIS: {
    tier: 2,
    configPrefix: "int.statement_analysis.",
    ownerFile: "ADR-0012 (Udofin PR-UDF-048)",
    interfaceDefined: true,
  },
  GRC: {
    tier: 2,
    configPrefix: "int.grc.",
    ownerFile: "ADR-0013 (Finbyx PR-FBX-51; Ecosystem Spec 9.2)",
    interfaceDefined: true,
  },
  FILE_TRANSFER: {
    tier: 2,
    configPrefix: "int.file_transfer.",
    ownerFile: "ADR-0014 (Udofin PR-UDF-071; Ecosystem Spec 3.11, 12.2)",
    interfaceDefined: true,
  },
  PLEDGE_DEP: {
    tier: 2,
    configPrefix: "int.pledge_dep.",
    ownerFile: "ADR-0019 (Finbyx PR-FBX-909; Ecosystem Spec Part 7.3)",
    interfaceDefined: true,
  },
  LIEN_RTA: {
    tier: 2,
    configPrefix: "int.lien_rta.",
    ownerFile: "ADR-0019 (Finbyx PR-FBX-909; Ecosystem Spec Part 7.3)",
    interfaceDefined: true,
  },
  PRICE_FEED: {
    tier: 2,
    configPrefix: "int.price_feed.",
    ownerFile: "ADR-0019 (Finbyx PR-FBX-909; Ecosystem Spec Part 7.3)",
    interfaceDefined: true,
  },
  STORAGE_TARGET: {
    tier: 2,
    configPrefix: "int.storage_target.",
    ownerFile: "ADR-0020 (Finbyx PR-FBX-904; Ecosystem Spec 12.2)",
    interfaceDefined: true,
  },
  ESCROW: {
    tier: 2,
    configPrefix: "int.escrow.",
    ownerFile: "ADR-0022 (Equator PR-EQ-1002)",
    interfaceDefined: true,
  },
  FX: {
    tier: 3,
    configPrefix: "int.fx.",
    ownerFile: "ADR-0022 (Equator PR-EQ-1003)",
    interfaceDefined: true,
  },
  SECURITY_REFERENCE: {
    tier: 3,
    configPrefix: "int.security_reference.",
    ownerFile: "ADR-0023 (Finbyx PR-FBX-930 and 931)",
    interfaceDefined: true,
  },
  FILE_ENCRYPTION: {
    tier: 2,
    configPrefix: "int.file_encryption.",
    ownerFile: "ADR-0023 (Finbyx PR-FBX-114; Ecosystem Spec 12.2)",
    interfaceDefined: true,
  },
  VOICE_AGENT: {
    tier: 2,
    configPrefix: "int.voice_agent.",
    ownerFile: "ADR-0025 (Equator PR-EQ-1008)",
    interfaceDefined: true,
  },
} as const satisfies Record<string, PortInfo>;

export type PortName = keyof typeof PORT_CATALOGUE;
export const PORT_NAMES = Object.keys(PORT_CATALOGUE) as [PortName, ...PortName[]];

/**
 * Ports whose interfaces the 1.x line defined, adapters to follow (R1-D-21: PR-FBX-01; R1-D-43:
 * PR-FBX-28's BUREAU and AA_FIU product ports, IPB-01 §01.4.4.3, ADR-0003; R1-D-52: PR-FBX-29's
 * ESTAMP, PAYOUTS, DOCGEN and PDF; R1-D-50: Udofin PR-UDF-028 and PR-UDF-029's DEVICE_ATTESTATION
 * and CAPTCHA, ADR-0004; R1-D-79: LawDocsComply PR-LDC-02's COMPANY_DATA, no adapter until the
 * owner chooses a data source; R1-D-80: Finbyx PR-FBX-34's DISBURSEMENT_RAIL product port, IPB-01
 * §01.4.4.3, ADR-0006, collection methods with fakes, no adapter; R1-D-97: Finbyx PR-FBX-38's
 * TELEPHONY, ADR-0007, fake and contract cases, no adapter until a vendor is chosen; R1-D-104:
 * Finbyx PR-FBX-41, 42 and 44's DISPATCH, COURT_DATA and ODR, ADR-0008 to 0010, fakes and contract
 * cases, no adapter until a provider is chosen; R1-D-117: LawDocsComply PR-LDC-41's AV, the IPB-02-44
 * upload scan, with a fake and the in-cluster ClamAV adapter; R1-D-122: Finbyx PR-FBX-46's ACCOUNTING
 * sink, fake and contract cases, the TallyPrime adapter in wave 15; R1-D-126: LawDocsComply
 * PR-LDC-53's CALENDAR, fake and contract cases, the Microsoft 365 and Google adapters off until the
 * owner registers their OAuth applications; R1-D-202: Udofin PR-UDF-048's STATEMENT_ANALYSIS, ADR-0012,
 * a fake, contract cases, an in-platform reference and a vendor-neutral HTTP alternative, both off;
 * R1-D-220: Finbyx PR-FBX-51's GRC, ADR-0013, the Ecosystem Spec 9.2 generic connector contract, a fake,
 * contract cases and the `generic-grc` reference adapter, off and unproven; R1-D-254: Udofin
 * PR-UDF-071's FILE_TRANSFER, ADR-0014, an SFTP client with pinned host keys and an Ed25519 key from
 * SECRETS, a fake, contract cases and the `sftp` reference adapter, off and unproven; R1-D-433:
 * Finbyx PR-FBX-909's PLEDGE_DEP, LIEN_RTA and PRICE_FEED, ADR-0019, fakes, contract cases and
 * stub-shaped adapters, off and unproven until the owner names a provider; R1-D-442: Finbyx
 * PR-FBX-904's STORAGE_TARGET, ADR-0020, a fake, contract cases and the `target-sftp` reference and
 * `target-s3` alternative adapters, off and unproven; R1-D-747: Equator PR-EQ-1002 and 1003's ESCROW
 * and FX, ADR-0022, fakes and contract cases, no adapter until the owner chooses a partner;
 * R1-D-751: Finbyx PR-FBX-930 and 931's SECURITY_REFERENCE, ADR-0023, the same way; R1-D-757:
 * Finbyx PR-FBX-114's FILE_ENCRYPTION, ADR-0023, a fake, contract cases and the `openpgp` adapter, off;
 * R1-D-794: Equator PR-EQ-1008's VOICE_AGENT, ADR-0025, a stand-in and contract cases, no adapter).
 */
export const R1_PORTS = [
  "KYC",
  "VIDEO_MEET",
  "BUREAU",
  "AA_FIU",
  "ESTAMP",
  "PAYOUTS",
  "DOCGEN",
  "PDF",
  "CAPTCHA",
  "DEVICE_ATTESTATION",
  "COMPANY_DATA",
  "DISBURSEMENT_RAIL",
  "TELEPHONY",
  "DISPATCH",
  "COURT_DATA",
  "ODR",
  "AV",
  "ACCOUNTING",
  "CALENDAR",
  "STATEMENT_ANALYSIS",
  "GRC",
  "FILE_TRANSFER",
  "PLEDGE_DEP",
  "LIEN_RTA",
  "PRICE_FEED",
  "STORAGE_TARGET",
  "SEARCH",
  "VECTOR",
  "OCR",
  "TRANSLATE",
  "CRM_MARKETING",
  "MAILBOX",
  "ESCROW",
  "FX",
  "SECURITY_REFERENCE",
  "FILE_ENCRYPTION",
  "VOICE_AGENT",
] as const satisfies readonly PortName[];
