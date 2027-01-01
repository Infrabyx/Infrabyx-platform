// Identifier formats: prefix + ULID (IPB-01 §01.4.6; Ecosystem Spec §5.1).
// Format only; generation lives in @infrabyx/crypto (randomness is a crypto concern, IPB-12-05).
import { z } from "zod";

/** Crockford base32 ULID (26 characters, first character 0–7). */
export const ULID_PATTERN = "[0-7][0-9A-HJKMNP-TV-Z]{25}";
export const ULID_REGEX = new RegExp(`^${ULID_PATTERN}$`);

/** Prefixes used by the PL1 kernel. Products register their own (e.g. `doc`, `cas`). */
export const ID_PREFIXES = {
  tnt: "tenant",
  ent: "legal entity",
  usr: "user",
  mbr: "membership",
  apr: "approval request",
  apd: "approval decision",
  bgr: "break-glass grant",
  sgr: "support access grant (tenant-consented, R1-D-76)",
  srd: "read made under a support access grant (R1-D-76)",
  imp: "impersonation session",
  led: "audit ledger entry",
  anc: "audit anchor",
  lct: "cut of the oldest part of the ledger (audit/0018; R1-D-826)",
  set: "setting value",
  stv: "effective-dated setting version (config/0007; PR-FBX-15, R1-D-503)",
  run: "seed, job or AI run (IPB-03 §03.2)",
  evt: "internal event",
  ers: "erasure (tenancy/0052; R1-D-667)",
  rmk: "mark of a restored database (tenancy/0052; R1-D-667)",
  org: "organisation (Ecosystem Spec §4.1)",
  re: "regulated entity (Ecosystem Spec §4.1)",
  itb: "batch of a tenant's own files (connectors/0030; R1-D-675)",
  itf: "file of such a batch (connectors/0030; R1-D-675)",
  ita: "opening of its rows (connectors/0030; R1-D-675)",
  brd: "brand pack (IPB-D-10)",
  idm: "port idempotency record (PL2 plan §3.5)",
  rvk: "revoked session or user (IDENTITY, IPB-02-05)",
  rls: "rule set (RULES, PL3)",
  dcs: "rule decision (RULES decision log)",
  rrv: "review of one row of a rule set (rules/0007; R1-D-710)",
  sca: "scheduled action (workflow timers, IPB-02-80)",
  ibx: "Work Inbox item (IPB-07 §07.4.9)",
  ntf: "notification (NOTIFY)",
  dlv: "notification delivery (NOTIFY)",
  sup: "suppression entry (NOTIFY)",
  ptk: "push device token (NOTIFY)",
  inm: "in-app message (NOTIFY)",
  exj: "export job (export)",
  arc: "export archive (Ecosystem entity 40)",
  esr: "e-sign envelope (ESIGN)",
  skl: "Vidhi skill (IPB-03 §03.2)",
  tsk: "Vidhi task",
  msn: "Vidhi mission",
  sch: "Vidhi scheduled task",
  agt: "Vidhi agent identity",
  nbk: "knowledge notebook",
  src: "notebook source",
  out: "notebook output",
  fbk: "feedback item (IPB-04 feedback widget; Vidhi AI feedback, IPB-03-84)",
  img: "generated image (IMAGE_GEN)",
  idx: "retrieval index",
  chk: "retrieval chunk",
  grt: "autonomy grant",
  // PL5 (IPB-04 §04.4.1, IPB-05, IPB-08 §08.4.2; Ecosystem §5.2–§5.4).
  brv: "brand pack revision",
  pg: "CMS page",
  sec: "CMS reusable section",
  nav: "CMS navigation menu",
  ftr: "CMS footer",
  ofc: "CMS office record",
  faq: "CMS FAQ item",
  job: "CMS job posting",
  tm: "CMS team member",
  prs: "CMS press item",
  pst: "CMS blog post",
  vlg: "CMS vlog item",
  res: "CMS resource",
  lgl: "CMS legal page",
  frm: "CMS form",
  fsb: "CMS form submission",
  rsv: "CMS resource version",
  rdl: "CMS resource download",
  prc: "CMS pricing copy",
  chg: "CMS changelog entry",
  cs: "CMS case study",
  tst: "CMS testimonial",
  lp: "CMS landing page",
  gco: "CMS group company",
  gls: "CMS glossary term (mirrors hlp)",
  rev: "CMS revision",
  cap: "CMS approval",
  med: "CMS media",
  rdr: "CMS redirect",
  clm: "Claims Register claim",
  prv: "CMS preview token",
  pol: "policy set (IPB-05)",
  pin: "policy instance (IPB-05)",
  cns: "consent receipt (Ecosystem entity 29)",
  cpn: "a tenant's notice for a product consent purpose (PR-FBX-26)",
  cst: "a tenant's itemised consent notice set (PR-EQ-008)",
  rrq: "a person's request about their own data (PR-EQ-026)",
  rre: "one entry of a person's request about their own data (PR-EQ-026)",
  cpr: "a product-purpose consent record (PR-FBX-26)",
  ctx: "consent text version",
  acc: "policy acceptance record",
  vad: "vendor assurance document (IPB-08, mirrored)",
  vada: "vendor assurance acknowledgement",
  vadr: "vendor assurance request",
  nda: "NDA acceptance",
  hld: "legal hold (common part C3; tenancy/0057; R1-D-726)",
  plk: "link that lets another product ask about one company (tenancy/0058; R1-D-738)",
  flc: "chosen lock for the files of a class (tenancy/0057; R1-D-726)",
  inc: "incident of an organisation (common part C4; trust/0005; R1-D-729)",
  ien: "entry in the record of an incident (trust/0005; R1-D-729)",
  pic: "incident at the provider (PR-FBX-111)",
  pia: "a tenant affected by an incident at the provider (PR-FBX-111)",
  pid: "a written incident notice that waits for its approval (PR-FBX-111)",
  pnt: "an incident notice to a tenant (PR-FBX-111)",
  vads: "vendor assurance subscription",
  fbs: "feedback status change",
  svw: "saved table view (IPB-07-13)",
  lic: "licence (entitlement) version (PR-FBX-43)",
  lcn: "licence notice to the tenant (PR-FBX-43)",
  rvg: "rule decision input reveal grant (PR-LDC-59)",
  wsn: "web snapshot kept as evidence (PR-LDC-40)",
  sta: "bank statement analysis (PR-UDF-048)",
  rpl: "inbound email reply accepted by NOTIFY (PR-LDC-50)",
  mbx: "a message read from a mailbox (PR-OH-38)",
  tga: "TallyPrime agent enrolled for a tenant's books (PR-FBX-46)",
  tbr: "TallyPrime trial-balance read (PR-FBX-46)",
  sev: "security audit event, outside the business ledger (owner answer #132 (5))",
} as const;
export type IdPrefix = keyof typeof ID_PREFIXES | (string & {});

/**
 * The one tenant-id rule, platform-wide (Finbyx PR-FBX-40; R1-D-103; tenancy/0019): `tnt_` then
 * letters and digits only, either lower-case letters and digits (1 to 60, so the id fits every
 * 64-character tenant column) or a ULID. The database refuses any other id when a tenant is
 * created, and every port's storage prefix (`tenant/<tenant id>/<module>`) admits every id it
 * allows. No underscore after `tnt_`.
 */
export const TENANT_ID_PATTERN = `tnt_(?:[a-z0-9]{1,60}|${ULID_PATTERN})`;
export const TENANT_ID_REGEX = new RegExp(`^${TENANT_ID_PATTERN}$`);
export function isTenantId(v: unknown): v is string {
  return typeof v === "string" && TENANT_ID_REGEX.test(v);
}

/** Reserved well-known IDs (IPB-11-26 platform, demo and sandbox tenants). */
export const RESERVED_IDS = ["tnt_platform", "tnt_demo", "tnt_sandbox"] as const;
export const PLATFORM_TENANT_ID = "tnt_platform";

const PREFIX_REGEX = /^[a-z]{2,6}$/;

/** Zod schema for `<prefix>_<ULID>`; reserved IDs with the same prefix are accepted. */
export function idSchema(prefix: IdPrefix) {
  if (!PREFIX_REGEX.test(prefix)) throw new Error(`invalid id prefix "${prefix}"`);
  const re = new RegExp(`^${prefix}_${ULID_PATTERN}$`);
  const reserved = RESERVED_IDS.filter((r) => r.startsWith(`${prefix}_`)) as readonly string[];
  return z
    .string()
    .refine((v) => re.test(v) || reserved.includes(v), { message: `expected ${prefix}_<ULID>` });
}

/** Any prefixed ID. */
export const AnyId = z
  .string()
  .regex(
    new RegExp(`^[a-z]{2,6}_(${ULID_PATTERN}|[a-z][a-z0-9]{1,30})$`),
    "expected <prefix>_<ULID>",
  );

export function prefixOf(id: string): string {
  const i = id.indexOf("_");
  return i > 0 ? id.slice(0, i) : "";
}

export const TenantId = idSchema("tnt");
export type TenantId = string;
