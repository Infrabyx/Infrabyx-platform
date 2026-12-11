// The two signed events of Ecosystem Specification §6.22 (Risk and capital) that FinbyxCl publishes
// before its pilot and that had no data schema (PR-FBX-86, PR-FBX-88; R1-D-414): `LimitBreached`
// and `CapitalRatioComputed`. Both are regulated messages (§3.6, `REGULATED_MESSAGE_EVENTS`).
// The other §6.22 events (`KriBreached`, `LossEventRecorded`, `StressTestCompleted`,
// `RiskSnapshotPublished`) follow when a product asks for them.
//
// The field names are §6.22's key payload fields in snake case. Where §6.22 names a field without
// its form, the form is this file's (R1-D-414, owner question #260): amounts are integer paise
// (as `origination.ts`), ratios are exact decimal strings of the fraction (0.25 is 25 %, as
// `regcalc`'s `Dec` prints them), and a `LimitBreached` value says its unit. Unknown fields pass
// through, as for the other Ecosystem schemas.
//
// The LawDocsComply risk-feed rules of §6.22 that a data schema can hold: the legal entity travels
// as `data.legal_entity_id`; every counterparty or group reference is an HMAC pseudonym
// `ps_<epoch>_<base64url(HMAC-SHA256)>`; and no name, PAN, phone, e-mail, account number or
// Aadhaar reference appears anywhere in the data (`riskPersonalDataProblems`, over every string,
// unknown fields included). The envelope's extension attributes (`asof`, `metricversion`,
// `citation`, `contenthash`, `prevhash`) are the producer's envelope, not these schemas.
import { z } from "zod";
import { findAadhaarLike } from "../aadhaar.js";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";

/** The schema version both types start at (the envelope's `schemaver`). */
export const RISK_SCHEMA_VERSION = "1.0.0";

const PAN_LIKE = /(?<![A-Za-z0-9])[A-Z]{5}[0-9]{4}[A-Z](?![A-Za-z0-9])/;
// A match starts only where a run of address characters starts (the lookbehind), so a long run
// with no `@` is read once, not once per character (quadratic before R1-D-429).
const EMAIL_LIKE = /(?<![^\s@"])[^\s@"]+@[^\s@"]+\.[A-Za-z]{2,}/;
const PHONE_LIKE = /(?<![A-Za-z0-9])(?:\+?91[-\s]?)?[6-9][0-9]{9}(?![A-Za-z0-9])/;

function strings(v: unknown, out: string[]): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v !== null && typeof v === "object") for (const x of Object.values(v)) strings(x, out);
  return out;
}

/**
 * The personal data a `risk` payload may never hold (§6.22, "no raw PII"), as a list of problems
 * (empty when clean). Every string in the data is read, unknown fields included; numbers are
 * amounts and ratios and are not read (nor are `LimitBreached`'s `value` and `limit`, figures held
 * as decimal strings). A name cannot be recognised in general: the reference
 * patterns below (`ps_` pseudonyms, codes) are what keeps names out.
 */
export function riskPersonalDataProblems(data: unknown): string[] {
  const text = strings(data, []).join("\n");
  const out: string[] = [];
  if (findAadhaarLike(text, { letters: "join" }).length > 0)
    out.push("an Aadhaar number or VID (no raw PII in a risk payload, §6.22)");
  if (PAN_LIKE.test(text)) out.push("a PAN (no raw PII in a risk payload, §6.22)");
  if (EMAIL_LIKE.test(text)) out.push("an e-mail address (no raw PII in a risk payload, §6.22)");
  if (PHONE_LIKE.test(text)) out.push("a phone number (no raw PII in a risk payload, §6.22)");
  return out;
}

const noPersonalData = (d: unknown, ctx: z.RefinementCtx) => {
  for (const message of riskPersonalDataProblems(d)) ctx.addIssue({ code: "custom", message });
};

/**
 * §6.22's HMAC pseudonym: `ps_`, the key's epoch (one to eight digits; the key rotates yearly
 * with a new epoch), `_`, and the base64url HMAC-SHA256 without padding (43 characters).
 */
export const RISK_PSEUDONYM = /^ps_[0-9]{1,8}_[A-Za-z0-9_-]{43}$/;

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const pseudonym = z.string().regex(RISK_PSEUDONYM, "a ps_<epoch>_<HMAC> pseudonym (§6.22)");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const seq = z.number().int().min(1).max(1e9);
/** A signed amount in integer paise (owned fund and Tier 1 can be negative). */
const paise = z.number().int().min(-1e15).max(1e15);
const paiseNonNegative = z.number().int().min(0).max(1e15);
/** An exact decimal fraction, 0.25 for 25 %; signed (a headroom can be negative). */
export const RISK_RATIO = /^-?(0|[1-9][0-9]{0,5})(\.[0-9]{1,12})?$/;
const ratio = z.string().regex(RISK_RATIO, "a decimal fraction (0.25 is 25 %)");
/** A `LimitBreached` value or limit: a decimal in its unit (an amount in paise can be long). */
export const RISK_DECIMAL = /^-?(0|[1-9][0-9]{0,15})(\.[0-9]{1,12})?$/;
const decimal = z.string().regex(RISK_DECIMAL, "a decimal in the unit");
const citation = z.string().min(1).max(256);

/** §6.22 layers of the Scale Based Regulation, for the producer's legal entity. */
export const RISK_LAYERS = ["BASE", "MIDDLE", "UPPER", "TOP"] as const;

// ---- LimitBreached -------------------------------------------------------------------------------

/** §6.22 `limit_type`, in its order. */
export const LIMIT_TYPES = [
  "REGULATORY",
  "BOARD",
  "INTERNAL",
  "LE",
  "SSE",
  "CME",
  "SLS_TOLERANCE",
  "LCR",
  "HQLA_STRESS",
  "DLG_CAP",
  "SR_SELF_INVESTMENT",
  "INVESTMENT",
  "PCA_RT1",
  "PCA_RT2",
  "PCA_RT3",
] as const;
/** §6.22 `status`: a cure is an update of the same episode with a higher `update_seq`. */
export const LIMIT_BREACH_STATUSES = ["OPEN", "CURED"] as const;
/**
 * The unit of `value` and `limit` ([ASSUMED – owner review] #260; §6.22 names neither): `RATIO`, a
 * decimal fraction (an exposure share of Tier 1, an LCR, a CRAR); `PAISE`, an integer amount in
 * paise as a decimal string; `COUNT`, a whole number.
 */
export const LIMIT_UNITS = ["RATIO", "PAISE", "COUNT"] as const;

export const LIMIT_BREACHED_TYPE = "in.infrabyx.risk.LimitBreached.v1";

/**
 * Idempotency key (limit_id, episode_id, update_seq). One episode runs from the first breach to the
 * cure; each update, the cure included, carries a higher `update_seq`. `projected` is true for a
 * forecast crossing (a PCA year-end projection). At most one of `counterparty_ref` and `group_ref`,
 * each a pseudonym; a PCA threshold is the entity's own and names neither.
 */
export const LimitBreachedData = z
  .object({
    legal_entity_id: ref,
    limit_id: ref,
    episode_id: ref,
    update_seq: seq,
    limit_type: z.enum(LIMIT_TYPES),
    status: z.enum(LIMIT_BREACH_STATUSES),
    unit: z.enum(LIMIT_UNITS),
    value: decimal,
    limit: decimal,
    first_breach_at: at,
    projected: z.boolean(),
    citation,
    counterparty_ref: pseudonym.optional(),
    group_ref: pseudonym.optional(),
    /** The run that found or cured the breach (PR-FBX-86). */
    run_ref: ref.optional(),
    layer: z.enum(RISK_LAYERS).optional(),
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.counterparty_ref !== undefined && d.group_ref !== undefined)
      ctx.addIssue({
        code: "custom",
        path: ["group_ref"],
        message: "a counterparty or a group, not both",
      });
    if (d.limit_type.startsWith("PCA_") && (d.counterparty_ref ?? d.group_ref) !== undefined)
      ctx.addIssue({
        code: "custom",
        path: ["limit_type"],
        message: "a PCA threshold is the entity's own and names no counterparty or group",
      });
    if (d.unit !== "RATIO")
      for (const k of ["value", "limit"] as const)
        if (!/^-?(0|[1-9][0-9]*)$/.test(d[k]))
          ctx.addIssue({ code: "custom", path: [k], message: `a whole number in ${d.unit}` });
    // `value` and `limit` are figures in a string, not text: a long amount is never read as a
    // phone or an Aadhaar number.
    const { value: _v, limit: _l, ...rest } = d;
    noPersonalData(rest, ctx);
  });
export type LimitBreachedData = z.infer<typeof LimitBreachedData>;

// ---- CapitalRatioComputed ------------------------------------------------------------------------

/** §6.22's trigger: a shadow, monthly or quarterly capital run. */
export const CAPITAL_RUN_TYPES = ["SHADOW", "MONTHLY", "QUARTERLY"] as const;

export const CAPITAL_RATIO_COMPUTED_TYPE = "in.infrabyx.risk.CapitalRatioComputed.v1";

const RwaClass = z
  .object({
    /** The class code, e.g. the CAP row it comes from (`CAP18_1_E`). */
    class: z.string().regex(/^[A-Z0-9][A-Z0-9_.]{0,63}$/),
    rwa_paise: paiseNonNegative,
  })
  .strict();

const RunRef = z
  .object({
    run_ref: ref,
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();

/**
 * Idempotency key (legal_entity_id, as_of, run_type, run_no); §6.22 writes `legal_entity`, which
 * travels as `legal_entity_id` under its risk-feed rules. Aggregates only. `cet1_paise` and
 * `cet1_ratio` where the layer has CET1 (Upper Layer, CAP 6(4)); `leverage` where the producer
 * computes it (§6.22: the Base Layer). When `rwa_by_class` is given, its classes add up to
 * `rwa_total_paise`; CET1 is never more than Tier 1.
 */
export const CapitalRatioComputedData = z
  .object({
    legal_entity_id: ref,
    run_type: z.enum(CAPITAL_RUN_TYPES),
    as_of: date,
    run_no: seq,
    layer: z.enum(RISK_LAYERS).optional(),
    owned_fund_paise: paise,
    cet1_paise: paise.optional(),
    tier1_paise: paise,
    tier2_paise: paiseNonNegative,
    rwa_total_paise: paiseNonNegative,
    rwa_by_class: z.array(RwaClass).max(200),
    crar: ratio,
    tier1_ratio: ratio,
    cet1_ratio: ratio.optional(),
    leverage: ratio.optional(),
    /** CRAR less the minimum that applies, as a fraction; negative below it. */
    headroom: ratio,
    /** Distance above the PCA risk threshold 1, in basis points; negative once below it. */
    pca_proximity_bps: z.number().int().min(-100_000).max(100_000).optional(),
    rule_pack_version: z.string().min(1).max(64),
    /** The capital and RWA runs the figures come from, with their hashes (PR-FBX-88). */
    runs: z.array(RunRef).max(10).optional(),
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.cet1_paise !== undefined && d.cet1_paise > d.tier1_paise)
      ctx.addIssue({ code: "custom", path: ["cet1_paise"], message: "more than Tier 1" });
    if (d.cet1_ratio !== undefined && d.cet1_paise === undefined)
      ctx.addIssue({ code: "custom", path: ["cet1_ratio"], message: "a CET1 ratio without CET1" });
    if (d.rwa_by_class.length > 0) {
      const sum = d.rwa_by_class.reduce((s, c) => s + c.rwa_paise, 0);
      if (sum !== d.rwa_total_paise)
        ctx.addIssue({
          code: "custom",
          path: ["rwa_by_class"],
          message: `the classes add up to ${sum}, not rwa_total_paise ${d.rwa_total_paise}`,
        });
      const seen = new Set<string>();
      for (const [i, c] of d.rwa_by_class.entries()) {
        if (seen.has(c.class))
          ctx.addIssue({ code: "custom", path: ["rwa_by_class", i, "class"], message: "twice" });
        seen.add(c.class);
      }
    }
    noPersonalData(d, ctx);
  });
export type CapitalRatioComputedData = z.infer<typeof CapitalRatioComputedData>;

// ---- The registry --------------------------------------------------------------------------------

/** The §6.22 events with a schema, by their Specification name. */
export const RISK_EVENTS = Object.freeze({
  LimitBreached: domainEventSpec("risk", "LimitBreached", LimitBreachedData, [
    "limit_id",
    "episode_id",
    "update_seq",
  ]),
  CapitalRatioComputed: domainEventSpec("risk", "CapitalRatioComputed", CapitalRatioComputedData, [
    "legal_entity_id",
    "as_of",
    "run_type",
    "run_no",
  ]),
} satisfies Record<string, DomainEventSpec>);
export type RiskEventName = keyof typeof RISK_EVENTS;

/** The idempotency key of one event's data, as `field=value` pairs joined by `|`. */
export function riskIdempotencyKey(name: RiskEventName, data: Record<string, unknown>): string {
  return domainIdempotencyKey(RISK_EVENTS[name], data);
}
