// The events of Ecosystem Specification §6.22 (Risk and capital) that FinbyxCl publishes before its
// pilot: the two signed ones, `LimitBreached` and `CapitalRatioComputed` (PR-FBX-86, PR-FBX-88;
// R1-D-414), both regulated messages (§3.6, `REGULATED_MESSAGE_EVENTS`), and the four unsigned
// ones, `KriBreached`, `LossEventRecorded`, `StressTestCompleted` and `RiskSnapshotPublished`
// (PR-FBX-911; R1-D-430, R1-D-431), whose integrity on the feed is its `contenthash` and `prevhash`.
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

// ---- KriBreached ---------------------------------------------------------------------------------

/** A KRI observation's RAG status (§6.22 "RAG"). */
export const KRI_RAG = ["GREEN", "AMBER", "RED"] as const;

export const KRI_BREACHED_TYPE = "in.infrabyx.risk.KriBreached.v1";

/** A metric or threshold version: the producer's own label (`3`, `2026.12`, `v4.1`). */
const version = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/, "a version label");

/** A figure in its unit: a whole number unless the unit is `RATIO` (as `LimitBreached`). */
function wholeUnlessRatio(
  unit: (typeof LIMIT_UNITS)[number],
  figure: string | undefined,
  path: (string | number)[],
  ctx: z.RefinementCtx,
): void {
  if (unit !== "RATIO" && figure !== undefined && !/^-?(0|[1-9][0-9]*)$/.test(figure))
    ctx.addIssue({ code: "custom", path, message: `a whole number in ${unit}` });
}

/**
 * Idempotency key (kri_id, episode_id, update_seq). An episode runs from the observation that
 * turns red to its cure; a cure is an update with a higher `update_seq` and `status: CURED`, as for
 * `LimitBreached`. `value` and the crossed `threshold` are figures in `unit`. `ldc_approval_ref` is
 * the LawDocsComply approval of the threshold version where the threshold came from there (§6.22
 * "Inbound"). The PCA-proximity KRI (§6.22 "PCA") is one of these, not a `LimitBreached`.
 */
export const KriBreachedData = z
  .object({
    legal_entity_id: ref,
    kri_id: ref,
    metric_id: ref,
    metric_version: version,
    unit: z.enum(LIMIT_UNITS),
    value: decimal,
    threshold_version: version,
    rag: z.enum(KRI_RAG),
    episode_id: ref,
    update_seq: seq,
    status: z.enum(LIMIT_BREACH_STATUSES),
    observed_at: at,
    threshold: decimal.optional(),
    ldc_approval_ref: ref.optional(),
    citation: citation.optional(),
  })
  .loose()
  .superRefine((d, ctx) => {
    wholeUnlessRatio(d.unit, d.value, ["value"], ctx);
    wholeUnlessRatio(d.unit, d.threshold, ["threshold"], ctx);
    // The figures are not text: a long amount is never read as a phone or an Aadhaar number.
    const { value: _v, threshold: _t, ...rest } = d;
    noPersonalData(rest, ctx);
  });
export type KriBreachedData = z.infer<typeof KriBreachedData>;

// ---- LossEventRecorded ---------------------------------------------------------------------------

/** §6.22 "Loss, near-miss or gain event". */
export const LOSS_EVENT_KINDS = ["LOSS", "NEAR_MISS", "GAIN"] as const;
/** The seven Basel level-1 operational-risk event types (§6.22 "Basel event type"). */
export const BASEL_EVENT_TYPES = [
  "INTERNAL_FRAUD",
  "EXTERNAL_FRAUD",
  "EMPLOYMENT_PRACTICES_WORKPLACE_SAFETY",
  "CLIENTS_PRODUCTS_BUSINESS_PRACTICES",
  "DAMAGE_TO_PHYSICAL_ASSETS",
  "BUSINESS_DISRUPTION_SYSTEM_FAILURES",
  "EXECUTION_DELIVERY_PROCESS_MANAGEMENT",
] as const;
/**
 * The bands of an individual borrower's loss, in rupees (§6.22 "net (banded for individual
 * borrowers)"; R1-D-430, plan decision 2): up to ₹10,000; to ₹1 lakh; to ₹10 lakh; to ₹1 crore;
 * above ₹1 crore. Each band includes its upper bound.
 */
export const LOSS_AMOUNT_BANDS = ["UP_TO_10K", "10K_1L", "1L_10L", "10L_1CR", "ABOVE_1CR"] as const;

export const LOSS_EVENT_RECORDED_TYPE = "in.infrabyx.risk.LossEventRecorded.v1";

/** A code of the producer's own taxonomy (Basel levels 2 and 3, root causes). */
const taxonomyCode = z.string().regex(/^[A-Z0-9_.]{1,32}$/, "a taxonomy code");

const LossTaxonomy = z
  .object({
    event_type: z.enum(BASEL_EVENT_TYPES),
    level2: taxonomyCode,
    level3: taxonomyCode,
  })
  .strict();

/**
 * Idempotency key (loss_event_id, version); a corrected event is a higher `version`. The three ORM
 * para 42 dates: occurrence, discovery and accounting, neither of the later two before the first;
 * a near miss is not booked, so its `accounted_on` may be absent. The amounts are integer paise,
 * `net_paise` = `gross_paise` − `recoveries_paise`; for an individual borrower
 * (`individual_borrower: true`) the three amounts are refused and `amount_band` says the net loss's
 * band instead (§6.22).
 */
export const LossEventRecordedData = z
  .object({
    legal_entity_id: ref,
    loss_event_id: ref,
    version: seq,
    kind: z.enum(LOSS_EVENT_KINDS),
    taxonomy: LossTaxonomy,
    occurred_on: date,
    discovered_on: date,
    accounted_on: date.optional(),
    individual_borrower: z.boolean().optional(),
    gross_paise: paiseNonNegative.optional(),
    recoveries_paise: paiseNonNegative.optional(),
    net_paise: paise.optional(),
    amount_band: z.enum(LOSS_AMOUNT_BANDS).optional(),
    root_cause: taxonomyCode,
    controls_failed: z.array(ref).max(100),
    approved_at: at,
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.discovered_on < d.occurred_on)
      ctx.addIssue({ code: "custom", path: ["discovered_on"], message: "before the occurrence" });
    if (d.accounted_on !== undefined && d.accounted_on < d.occurred_on)
      ctx.addIssue({ code: "custom", path: ["accounted_on"], message: "before the occurrence" });
    if (d.accounted_on === undefined && d.kind !== "NEAR_MISS")
      ctx.addIssue({
        code: "custom",
        path: ["accounted_on"],
        message: "a loss or a gain has an accounting date (ORM para 42)",
      });
    const amounts = ["gross_paise", "recoveries_paise", "net_paise"] as const;
    if (d.individual_borrower === true) {
      for (const k of amounts)
        if (d[k] !== undefined)
          ctx.addIssue({
            code: "custom",
            path: [k],
            message: "an individual borrower's loss is banded, never an amount (§6.22)",
          });
      if (d.amount_band === undefined)
        ctx.addIssue({ code: "custom", path: ["amount_band"], message: "the band is required" });
    } else {
      if (d.amount_band !== undefined)
        ctx.addIssue({
          code: "custom",
          path: ["amount_band"],
          message: "a band only for an individual borrower",
        });
      for (const k of amounts)
        if (d[k] === undefined)
          ctx.addIssue({ code: "custom", path: [k], message: "required unless banded" });
      if (
        d.gross_paise !== undefined &&
        d.recoveries_paise !== undefined &&
        d.net_paise !== undefined &&
        d.net_paise !== d.gross_paise - d.recoveries_paise
      )
        ctx.addIssue({
          code: "custom",
          path: ["net_paise"],
          message: `not gross less recoveries (${d.gross_paise - d.recoveries_paise})`,
        });
    }
    noPersonalData(d, ctx);
  });
export type LossEventRecordedData = z.infer<typeof LossEventRecordedData>;

// ---- StressTestCompleted -------------------------------------------------------------------------

export const STRESS_TEST_COMPLETED_TYPE = "in.infrabyx.risk.StressTestCompleted.v1";

const ModelVersion = z.object({ model: ref, version }).strict();

/**
 * One period of the run's summary (§6.22 "summary per period"): CRAR and Tier 1 always; CET1, LCR,
 * the structural-liquidity (SLS) gap ratio and the PCA proximity where the run computes them. The
 * ratios are decimal fractions; the proximity is in basis points above PCA risk threshold 1.
 */
const StressPeriod = z
  .object({
    period_end: date,
    crar: ratio,
    tier1_ratio: ratio,
    cet1_ratio: ratio.optional(),
    lcr: ratio.optional(),
    sls_gap_ratio: ratio.optional(),
    pca_proximity_bps: z.number().int().min(-100_000).max(100_000).optional(),
  })
  .strict();

/**
 * Idempotency key (scenario_id, run_id). `reverse` marks a reverse-stress run. `snapshot_sha256`
 * is the hash of the data snapshot the run read; `model_versions` the models it ran, each once.
 * `periods` are in order of period end, none twice, at most one per month of the horizon.
 */
export const StressTestCompletedData = z
  .object({
    legal_entity_id: ref,
    scenario_id: ref,
    scenario_version: version,
    run_id: ref,
    reverse: z.boolean(),
    horizon_months: z.number().int().min(1).max(120),
    snapshot_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    model_versions: z.array(ModelVersion).min(1).max(50),
    periods: z.array(StressPeriod).min(1).max(120),
    approved_at: at,
  })
  .loose()
  .superRefine((d, ctx) => {
    for (let i = 1; i < d.periods.length; i++)
      if (d.periods[i]!.period_end <= d.periods[i - 1]!.period_end)
        ctx.addIssue({
          code: "custom",
          path: ["periods", i, "period_end"],
          message: "not after the period before it",
        });
    if (d.periods.length > d.horizon_months)
      ctx.addIssue({
        code: "custom",
        path: ["periods"],
        message: "more periods than months in the horizon",
      });
    const models = new Set<string>();
    for (const [i, m] of d.model_versions.entries()) {
      if (models.has(m.model))
        ctx.addIssue({ code: "custom", path: ["model_versions", i, "model"], message: "twice" });
      models.add(m.model);
    }
    noPersonalData(d, ctx);
  });
export type StressTestCompletedData = z.infer<typeof StressTestCompletedData>;

// ---- RiskSnapshotPublished -----------------------------------------------------------------------

/** §6.22's two producers of snapshots: Finbyx (`FX`) and Udofin (`UD`). */
export const RISK_SNAPSHOT_PRODUCERS = ["FX", "UD"] as const;
/**
 * What a snapshot covers (R1-D-430, plan decision 4): a legal entity's own metrics (`ENTITY`, Finbyx
 * daily and month-end) or a regulated entity's quarterly pack (`RE_PACK`, Udofin RA1.6, with
 * `re_ref`).
 */
export const RISK_SNAPSHOT_SCOPES = ["ENTITY", "RE_PACK"] as const;
export const RISK_SNAPSHOT_GRAINS = ["DAILY", "MONTH_END", "QUARTERLY"] as const;
/** §6.22 "certification state". */
export const RISK_CERTIFICATION_STATES = ["COMPUTED", "CERTIFIED"] as const;
/** The most metrics one snapshot may hold. */
export const RISK_SNAPSHOT_MAX_METRICS = 2000;

export const RISK_SNAPSHOT_PUBLISHED_TYPE = "in.infrabyx.risk.RiskSnapshotPublished.v1";

const SnapshotMetric = z
  .object({
    metric_id: ref,
    metric_version: version,
    unit: z.enum(LIMIT_UNITS),
    value: decimal,
    threshold_version: version.optional(),
    threshold: decimal.optional(),
    rag: z.enum(KRI_RAG).optional(),
  })
  .strict();

/**
 * Idempotency key (producer, scope, as_of, run_no), §6.22's. The key names no entity, so a producer
 * numbers its runs per tenant and `as_of` across all its scopes: two entities' snapshots of one day
 * never share a `run_no`. A metric appears once; its `value` and `threshold` are figures in its
 * `unit`. `schema` is §6.22's `risk_snapshot_v1`.
 */
export const RiskSnapshotPublishedData = z
  .object({
    producer: z.enum(RISK_SNAPSHOT_PRODUCERS),
    scope: z.enum(RISK_SNAPSHOT_SCOPES),
    legal_entity_id: ref,
    re_ref: ref.optional(),
    as_of: date,
    run_no: seq,
    grain: z.enum(RISK_SNAPSHOT_GRAINS),
    certification: z.enum(RISK_CERTIFICATION_STATES),
    lineage_ref: ref,
    schema: z.literal("risk_snapshot_v1"),
    metrics: z.array(SnapshotMetric).min(1).max(RISK_SNAPSHOT_MAX_METRICS),
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.scope === "RE_PACK" && d.re_ref === undefined)
      ctx.addIssue({ code: "custom", path: ["re_ref"], message: "an RE pack names its RE" });
    if (d.scope === "ENTITY" && d.re_ref !== undefined)
      ctx.addIssue({ code: "custom", path: ["re_ref"], message: "only an RE pack names an RE" });
    const seen = new Set<string>();
    for (const [i, m] of d.metrics.entries()) {
      if (seen.has(m.metric_id))
        ctx.addIssue({ code: "custom", path: ["metrics", i, "metric_id"], message: "twice" });
      seen.add(m.metric_id);
      wholeUnlessRatio(m.unit, m.value, ["metrics", i, "value"], ctx);
      wholeUnlessRatio(m.unit, m.threshold, ["metrics", i, "threshold"], ctx);
    }
    // The figures are not text (as `KriBreached`); every other string is read.
    const metrics = d.metrics.map(({ value: _v, threshold: _t, ...m }) => m);
    noPersonalData({ ...d, metrics }, ctx);
  });
export type RiskSnapshotPublishedData = z.infer<typeof RiskSnapshotPublishedData>;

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
  KriBreached: domainEventSpec("risk", "KriBreached", KriBreachedData, [
    "kri_id",
    "episode_id",
    "update_seq",
  ]),
  LossEventRecorded: domainEventSpec("risk", "LossEventRecorded", LossEventRecordedData, [
    "loss_event_id",
    "version",
  ]),
  StressTestCompleted: domainEventSpec("risk", "StressTestCompleted", StressTestCompletedData, [
    "scenario_id",
    "run_id",
  ]),
  RiskSnapshotPublished: domainEventSpec(
    "risk",
    "RiskSnapshotPublished",
    RiskSnapshotPublishedData,
    ["producer", "scope", "as_of", "run_no"],
  ),
} satisfies Record<string, DomainEventSpec>);
export type RiskEventName = keyof typeof RISK_EVENTS;

/** The idempotency key of one event's data, as `field=value` pairs joined by `|`. */
export function riskIdempotencyKey(name: RiskEventName, data: Record<string, unknown>): string {
  return domainIdempotencyKey(RISK_EVENTS[name], data);
}
