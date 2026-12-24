// Evidence on a purpose record and itemised notice sets: the shapes and their checks (Equator
// PR-EQ-008; R1-D-553; DPDP Act 2023 s.5, s.6, s.9). `purposes.ts` stores them. The database checks
// the same rules again (`consent/0008`); here they give the caller a clear error first.

/**
 * Why personal data is processed for a purpose. A person gives and withdraws `consent` only; the
 * others are explained in a notice and never recorded as a grant. `s16_transfer` is the condition a
 * transfer outside India must meet, not a ground of its own.
 */
export const LAWFUL_BASES = [
  "consent",
  "legitimate_use_s7",
  "legal_claim_s17_1_a",
  "legal_obligation",
  "s16_transfer",
] as const;
export type LawfulBasis = (typeof LAWFUL_BASES)[number];

export const CONSENT_CHANNELS = [
  "web",
  "mobile",
  "whatsapp",
  "sms",
  "ivr",
  "assisted",
  "paper",
  "api",
] as const;
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number];

/**
 * Who said yes or no: the person, their parent or lawful guardian, or the person with a member of
 * staff who recorded it for them.
 */
export type ConsentActor =
  | { type: "self" }
  | { type: "assisted" }
  | {
      type: "guardian";
      /** The guardian's own subject reference; never the person's. */
      ref: string;
      /** Your record of the link between the two people. */
      linkId?: string;
      /**
       * How the guardian was verified (DPDP Act s.9(1)); required for a grant. How to verify is the
       * product's own matter. `method` is a short code such as `digilocker_age_token`; `ref` is
       * your record of the check, never a document number.
       */
      verification?: { method: string; at: Date; ref?: string };
    };

/** What a product may record beside a grant or a withdrawal; every field is optional. */
export interface PurposeEvidence {
  channel?: ConsentChannel;
  /**
   * The screen, and the exact words it showed. The words are kept once per text, under their
   * SHA-256, and never deleted: they must hold no personal data.
   */
  surface?: { id: string; copy?: string };
  actor?: ConsentActor;
  /** Your own evidence as a JSON object, at most 8,000 characters. CONFIDENTIAL. */
  details?: Record<string, unknown>;
  /** The consent manager's reference of its consent artefact. */
  consentManagerRef?: string;
  /** A grant only: from this instant `consentState` answers `granted: false`. */
  expiresAt?: Date;
}

/** One line of a notice set, as drafted. */
export interface NoticeSetItemInput {
  /** An approved notice in the set's language; it says which purpose the item is for. */
  noticeId: string;
  dataCategories: readonly string[];
  retention: string;
  recipients: readonly string[];
  /** Where the data goes outside India and on what condition; null when it does not. */
  transfer: string | null;
  /** Another basis than the purpose's own, never `consent`: the item is then only explained. */
  basis?: Exclude<LawfulBasis, "consent">;
  /**
   * What the person cannot do without it in this set, as your own code; null when it is optional
   * here (PR-EQ-053). Without it, the purpose's own `requiredFor` counts.
   */
  requiredFor?: string | null;
}

/** One line of a notice set, as shown and hashed. */
export interface NoticeSetItem {
  purpose: string;
  noticeId: string;
  noticeVersion: number;
  noticeSha256: string;
  /** The notice's own text, so that the set's hash covers every word shown. */
  body: string;
  basis: LawfulBasis;
  /** What it is required for in this set, or null: optional. */
  requiredFor: string | null;
  sealed: boolean;
  dataCategories: string[];
  retention: string;
  recipients: string[];
  transfer: string | null;
}

/** What a notice says once for all its purposes (DPDP Act s.5(1)). */
export interface NoticeSetGeneral {
  controller: string;
  dpoContact: string;
  grievanceContact: string;
  /** How to use the rights of access, correction and erasure. */
  rights: string;
  /** How to withdraw consent. */
  withdrawal: string;
  /** How to complain to the Data Protection Board. */
  boardComplaint: string;
}
export const NOTICE_SET_GENERAL_KEYS = [
  "controller",
  "dpoContact",
  "grievanceContact",
  "rights",
  "withdrawal",
  "boardComplaint",
] as const satisfies readonly (keyof NoticeSetGeneral)[];

export interface NoticeSet {
  id: string;
  code: string;
  language: string;
  version: number;
  items: NoticeSetItem[];
  general: NoticeSetGeneral;
  /** SHA-256 of `content`. */
  sha256: string;
  /** The canonical JSON (RFC 8785) of `items` and `general` that the hash is over. */
  content: string;
  state: "draft" | "published" | "retired";
  makerId: string;
  /** Whether this version needs the legal approval too; fixed when it was drafted. */
  legalRequired: boolean;
  approvedBy: string | null;
  legalApprovedBy: string | null;
  publishedAt: string | null;
}

/** One line of text for a notice, trimmed. */
export function noticeText(v: unknown, what: string, max: number): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length < 1 || s.length > max)
    throw new RangeError(`${what} is 1 to ${max.toLocaleString("en-IN")} characters`);
  return s;
}

export function noticeList(v: readonly string[], what: string): string[] {
  if (!Array.isArray(v) || v.length > 40) throw new RangeError(`${what} is a list of at most 40`);
  return v.map((x) => noticeText(x, what, 300));
}

/** The record's columns for `e`; throws a `RangeError` that names the field at fault. */
export function evidenceColumns(
  e: PurposeEvidence,
  d: { subjectRef: string; granted: boolean; method: string; now: Date },
): {
  channel: string | null;
  surfaceId: string | null;
  copy: string | null;
  actorType: string | null;
  guardianRef: string | null;
  guardianLinkId: string | null;
  verifiedBy: string | null;
  verifiedRef: string | null;
  verifiedAt: string | null;
  details: string | null;
  consentManagerRef: string | null;
  expiresAt: string | null;
} {
  const fail = (m: string): never => {
    throw new RangeError(m);
  };
  const instant = (v: Date, what: string): Date =>
    v instanceof Date && !Number.isNaN(v.getTime()) ? v : fail(`${what} is a valid date`);
  if (e.channel !== undefined && !CONSENT_CHANNELS.includes(e.channel))
    fail(`channel is one of ${CONSENT_CHANNELS.join(", ")}`);
  const a = e.actor;
  if (a && !["self", "guardian", "assisted"].includes(a.type)) fail("unknown actor type");
  if (a?.type === "assisted" && d.method !== "ASSISTED")
    fail("an assisted consent has the method ASSISTED");
  const g = a?.type === "guardian" ? a : undefined;
  const guardianRef = g ? noticeText(g.ref, "the guardian's reference", 120) : null;
  if (g && guardianRef !== null) {
    if (guardianRef.length < 3) fail("the guardian's reference is at least 3 characters");
    if (guardianRef === d.subjectRef.trim())
      fail("a guardian is another person than the one the data is about");
    if (d.granted && !g.verification)
      fail("a guardian's consent says how the guardian was verified");
    if (g.verification) {
      if (!/^[a-z][a-z0-9_.]{0,59}$/.test(g.verification.method))
        fail("the verification method is a short code in lower case");
      // The database allows the same five minutes between two clocks.
      if (instant(g.verification.at, "verification.at").getTime() > d.now.getTime() + 300_000)
        fail("the guardian was verified before the consent, not after it");
    }
  }
  let details: string | null = null;
  if (e.details !== undefined) {
    if (typeof e.details !== "object" || e.details === null || Array.isArray(e.details))
      fail("details is a JSON object");
    details = JSON.stringify(e.details);
    if (details.length > 8000) fail("details is at most 8,000 characters");
    // PostgreSQL stores no NUL in a text or a JSON value.
    if (/(?<!\\)(?:\\\\)*\\u0000/.test(details)) fail("details holds a NUL character");
  }
  if (e.expiresAt !== undefined) {
    if (!d.granted) fail("only a grant expires");
    if (instant(e.expiresAt, "expiresAt") <= d.now) fail("expiresAt is in the future");
  }
  return {
    channel: e.channel ?? null,
    surfaceId: e.surface ? noticeText(e.surface.id, "the surface id", 120) : null,
    // The words exactly as shown: not trimmed, because their hash is the evidence.
    copy:
      e.surface?.copy === undefined
        ? null
        : e.surface.copy.length >= 1 &&
            e.surface.copy.length <= 20_000 &&
            !e.surface.copy.includes("\0")
          ? e.surface.copy
          : fail("a surface copy is 1 to 20,000 characters, none of them NUL"),
    actorType: a?.type ?? null,
    guardianRef,
    guardianLinkId: g?.linkId === undefined ? null : noticeText(g.linkId, "the link id", 120),
    verifiedBy: g?.verification?.method ?? null,
    verifiedRef:
      g?.verification?.ref === undefined
        ? null
        : noticeText(g.verification.ref, "the verification reference", 200),
    verifiedAt: g?.verification?.at.toISOString() ?? null,
    details,
    consentManagerRef:
      e.consentManagerRef === undefined
        ? null
        : noticeText(e.consentManagerRef, "the consent manager's reference", 200),
    expiresAt: e.expiresAt?.toISOString() ?? null,
  };
}
