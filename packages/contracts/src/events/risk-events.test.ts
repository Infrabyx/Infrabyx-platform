// PR-FBX-86 and PR-FBX-88 (R1-D-414): the §6.22 `LimitBreached` and `CapitalRatioComputed` data
// schemas. Every figure and reference here is synthetic; the Aadhaar-like number is made at run time
// from a fixed stem and its Verhoeff check digit, and the PAN is a made-up test value.
import { describe, expect, it } from "vitest";
import { verhoeffValid } from "../aadhaar.js";
import { ECOSYSTEM_TYPE_REGEX } from "./envelope.js";
import { isRegulatedMessage } from "./regulated.js";
import {
  BASEL_EVENT_TYPES,
  CAPITAL_RATIO_COMPUTED_TYPE,
  CapitalRatioComputedData,
  KRI_BREACHED_TYPE,
  KRI_RAG,
  KriBreachedData,
  LIMIT_BREACHED_TYPE,
  LIMIT_TYPES,
  LimitBreachedData,
  LOSS_AMOUNT_BANDS,
  LOSS_EVENT_KINDS,
  LOSS_EVENT_RECORDED_TYPE,
  LossEventRecordedData,
  RISK_CERTIFICATION_STATES,
  RISK_EVENTS,
  RISK_PSEUDONYM,
  RISK_SNAPSHOT_GRAINS,
  RISK_SNAPSHOT_MAX_METRICS,
  RISK_SNAPSHOT_PUBLISHED_TYPE,
  RISK_SNAPSHOT_SCOPES,
  RiskSnapshotPublishedData,
  riskIdempotencyKey,
  riskPersonalDataProblems,
  STRESS_TEST_COMPLETED_TYPE,
  StressTestCompletedData,
} from "./risk-events.js";

const withCheck = (stem: string): string => {
  for (let d = 0; d < 10; d++) if (verhoeffValid(`${stem}${d}`)) return `${stem}${d}`;
  throw new RangeError("no check digit");
};
const PS = `ps_2026_${"Ab3_-".repeat(8)}xyz`;
const T = "2026-12-10T09:00:00+05:30";

const breach = {
  legal_entity_id: "le_01JA0000000000000000000001",
  limit_id: "lim_con_single_ul",
  episode_id: "ep_01",
  update_seq: 1,
  limit_type: "REGULATORY",
  status: "OPEN",
  unit: "RATIO",
  value: "0.2134",
  limit: "0.2",
  first_breach_at: T,
  projected: false,
  citation: "RBI/DoR/2025-26/351 CON 33",
  counterparty_ref: PS,
  run_ref: "run_exp_2026_12_10",
  layer: "UPPER",
};

const capital = {
  legal_entity_id: "le_01JA0000000000000000000001",
  run_type: "QUARTERLY",
  as_of: "2026-12-31",
  run_no: 1,
  layer: "BASE",
  owned_fund_paise: 5_000_000_000,
  tier1_paise: 4_800_000_000,
  tier2_paise: 300_000_000,
  rwa_total_paise: 25_000_000_000,
  rwa_by_class: [
    { class: "CAP18_1_E", rwa_paise: 20_000_000_000 },
    { class: "CAP18_3_CCF", rwa_paise: 5_000_000_000 },
  ],
  crar: "0.204",
  tier1_ratio: "0.192",
  leverage: "4.2",
  headroom: "0.054",
  pca_proximity_bps: 540,
  rule_pack_version: "cap-2026.12.0",
  runs: [{ run_ref: "run_cap_2026_q3", sha256: "b".repeat(64) }],
};

describe("@IPB-01 §6.22 risk events (PR-FBX-86, PR-FBX-88)", () => {
  it("names both as regulated Ecosystem types in the risk domain, with §6.22's keys", () => {
    expect(RISK_EVENTS.LimitBreached.type).toBe(LIMIT_BREACHED_TYPE);
    expect(RISK_EVENTS.CapitalRatioComputed.type).toBe(CAPITAL_RATIO_COMPUTED_TYPE);
    for (const s of [RISK_EVENTS.LimitBreached, RISK_EVENTS.CapitalRatioComputed]) {
      expect(s.type).toMatch(ECOSYSTEM_TYPE_REGEX);
      expect(s.regulated).toBe(true);
      expect(isRegulatedMessage(s.type)).toBe(true);
    }
    expect(RISK_EVENTS.LimitBreached.idempotency).toEqual(["limit_id", "episode_id", "update_seq"]);
    expect(riskIdempotencyKey("CapitalRatioComputed", capital)).toBe(
      "legal_entity_id=le_01JA0000000000000000000001|as_of=2026-12-31|run_type=QUARTERLY|run_no=1",
    );
    expect(() => riskIdempotencyKey("LimitBreached", { ...breach, episode_id: undefined })).toThrow(
      /episode_id/,
    );
  });

  it("LimitBreached: accepts an open breach and its cure, keeps unknown fields", () => {
    expect(LimitBreachedData.parse(breach)).toMatchObject(breach);
    const cure = { ...breach, status: "CURED", update_seq: 2, value: "0.19", x_note: "kept" };
    expect(LimitBreachedData.parse(cure)).toMatchObject({ status: "CURED", x_note: "kept" });
    expect(LIMIT_TYPES).toHaveLength(15);
  });

  it("LimitBreached: refuses a name for a reference, two references, a PCA naming a counterparty", () => {
    expect(RISK_PSEUDONYM.test(PS)).toBe(true);
    expect(LimitBreachedData.safeParse({ ...breach, counterparty_ref: "Acme Ltd" }).success).toBe(
      false,
    );
    expect(LimitBreachedData.safeParse({ ...breach, group_ref: PS }).success).toBe(false);
    const pca = { ...breach, limit_type: "PCA_RT1", unit: "RATIO", value: "0.14", limit: "0.15" };
    expect(LimitBreachedData.safeParse(pca).success).toBe(false);
    const { counterparty_ref: _, ...entityLevel } = pca;
    expect(LimitBreachedData.safeParse({ ...entityLevel, projected: true }).success).toBe(true);
  });

  it("LimitBreached: an amount or a count is a whole number; the unit is required", () => {
    const amt = { ...breach, unit: "PAISE", value: "125000000000", limit: "100000000000" };
    expect(LimitBreachedData.safeParse(amt).success).toBe(true);
    expect(LimitBreachedData.safeParse({ ...amt, value: "1250.5" }).success).toBe(false);
    // A ten-digit amount starting 9 is a figure, not a phone number.
    expect(LimitBreachedData.safeParse({ ...amt, value: "9876543210" }).success).toBe(true);
    const { unit: _, ...noUnit } = breach;
    expect(LimitBreachedData.safeParse(noUnit).success).toBe(false);
    expect(LimitBreachedData.safeParse({ ...breach, value: "21.34%" }).success).toBe(false);
  });

  it("CapitalRatioComputed: accepts a run whose classes add up; refuses one that does not", () => {
    expect(CapitalRatioComputedData.parse(capital)).toMatchObject({ crar: "0.204" });
    const off = { ...capital, rwa_total_paise: 25_000_000_001 };
    expect(CapitalRatioComputedData.safeParse(off).success).toBe(false);
    const twice = {
      ...capital,
      rwa_by_class: [
        { class: "CAP18_1_E", rwa_paise: 12_500_000_000 },
        { class: "CAP18_1_E", rwa_paise: 12_500_000_000 },
      ],
    };
    expect(CapitalRatioComputedData.safeParse(twice).success).toBe(false);
    expect(CapitalRatioComputedData.safeParse({ ...capital, rwa_by_class: [] }).success).toBe(true);
  });

  it("CapitalRatioComputed: CET1 never above Tier 1, no CET1 ratio without CET1, negative Tier 1 allowed", () => {
    const ul = { ...capital, layer: "UPPER", cet1_paise: 4_000_000_000, cet1_ratio: "0.16" };
    expect(CapitalRatioComputedData.safeParse(ul).success).toBe(true);
    expect(CapitalRatioComputedData.safeParse({ ...ul, cet1_paise: 4_900_000_000 }).success).toBe(
      false,
    );
    const { cet1_paise: _, ...noCet1 } = ul;
    expect(CapitalRatioComputedData.safeParse(noCet1).success).toBe(false);
    const distressed = { ...capital, tier1_paise: -10_000, headroom: "-0.03", crar: "0.12" };
    expect(CapitalRatioComputedData.safeParse(distressed).success).toBe(true);
  });

  it("refuses raw PII anywhere in a risk payload, unknown fields included; amounts are not read", () => {
    const uid = withCheck("23456789012");
    for (const bad of [uid, "ABCPE1234F", "someone@example.com", "+91 9876543210"]) {
      expect(riskPersonalDataProblems({ x: bad })).toHaveLength(1);
      expect(LimitBreachedData.safeParse({ ...breach, x_note: `see ${bad}` }).success).toBe(false);
      expect(CapitalRatioComputedData.safeParse({ ...capital, x_note: bad }).success).toBe(false);
    }
    // A twelve-digit amount in paise is a number, not a string: never read as an Aadhaar number.
    expect(riskPersonalDataProblems({ owned_fund_paise: Number(uid) })).toEqual([]);
    expect(riskPersonalDataProblems(breach)).toEqual([]);
  });

  it("scans a long value with no address in linear time and still finds an address (R1-D-429)", () => {
    const long = "a".repeat(1024 * 1024);
    const t0 = performance.now();
    expect(riskPersonalDataProblems({ x: long })).toEqual([]);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(riskPersonalDataProblems({ x: `${"a".repeat(4096)} someone@example.com` })).toHaveLength(
      1,
    );
    expect(riskPersonalDataProblems({ x: `"someone@example.com"` })).toHaveLength(1);
  });
});

// PR-FBX-911 (R1-D-430, R1-D-431): the four unsigned §6.22 events. Synthetic figures and references.
const LE = "le_01JA0000000000000000000001";

const kri = {
  legal_entity_id: LE,
  kri_id: "kri_pca_proximity",
  metric_id: "met_crar_pca_proximity",
  metric_version: "3",
  unit: "RATIO",
  value: "0.0120",
  threshold_version: "2026.12",
  rag: "RED",
  episode_id: "ep_kri_01",
  update_seq: 1,
  status: "OPEN",
  observed_at: T,
  threshold: "0.015",
  ldc_approval_ref: "ldc_appr_01JA",
  citation: "MSD para 17",
};

const loss = {
  legal_entity_id: LE,
  loss_event_id: "loss_01JA",
  version: 1,
  kind: "LOSS",
  taxonomy: { event_type: "EXTERNAL_FRAUD", level2: "EF.THEFT", level3: "EF.THEFT.CHEQUE" },
  occurred_on: "2026-11-02",
  discovered_on: "2026-11-20",
  accounted_on: "2026-11-30",
  gross_paise: 12_500_000,
  recoveries_paise: 2_500_000,
  net_paise: 10_000_000,
  root_cause: "RC.PROCESS.VERIFY",
  controls_failed: ["ctl.cheque_verification"],
  approved_at: T,
};

const stress = {
  legal_entity_id: LE,
  scenario_id: "scn_rate_shock_200",
  scenario_version: "2",
  run_id: "run_stress_2026_12",
  reverse: false,
  horizon_months: 12,
  snapshot_sha256: "c".repeat(64),
  model_versions: [
    { model: "mdl_pd_retail", version: "4.1" },
    { model: "mdl_alm_cashflow", version: "2026.11" },
  ],
  periods: [
    {
      period_end: "2027-03-31",
      crar: "0.181",
      tier1_ratio: "0.17",
      lcr: "1.12",
      sls_gap_ratio: "-0.08",
    },
    { period_end: "2027-06-30", crar: "0.164", tier1_ratio: "0.152", pca_proximity_bps: 140 },
  ],
  approved_at: T,
};

const snapshot = {
  producer: "FX",
  scope: "ENTITY",
  legal_entity_id: LE,
  as_of: "2026-12-11",
  run_no: 1,
  grain: "DAILY",
  certification: "COMPUTED",
  lineage_ref: "lin_2026_12_11_01",
  schema: "risk_snapshot_v1",
  metrics: [
    {
      metric_id: "met_crar",
      metric_version: "3",
      unit: "RATIO",
      value: "0.204",
      threshold_version: "2026.12",
      threshold: "0.15",
      rag: "GREEN",
    },
    { metric_id: "met_gnpa_amount", metric_version: "1", unit: "PAISE", value: "9876543210" },
    { metric_id: "met_smA_count", metric_version: "1", unit: "COUNT", value: "412" },
  ],
};

describe("@IPB-01 §6.22 the four unsigned risk events (PR-FBX-911)", () => {
  it("registers the four as unsigned Ecosystem types with §6.22's keys", () => {
    expect(RISK_EVENTS.KriBreached.type).toBe(KRI_BREACHED_TYPE);
    expect(RISK_EVENTS.LossEventRecorded.type).toBe(LOSS_EVENT_RECORDED_TYPE);
    expect(RISK_EVENTS.StressTestCompleted.type).toBe(STRESS_TEST_COMPLETED_TYPE);
    expect(RISK_EVENTS.RiskSnapshotPublished.type).toBe(RISK_SNAPSHOT_PUBLISHED_TYPE);
    for (const n of [
      "KriBreached",
      "LossEventRecorded",
      "StressTestCompleted",
      "RiskSnapshotPublished",
    ] as const) {
      const s = RISK_EVENTS[n];
      expect(s.type).toMatch(ECOSYSTEM_TYPE_REGEX);
      expect(s.type).toBe(`in.infrabyx.risk.${n}.v1`);
      expect(s.regulated).toBe(false);
      expect(isRegulatedMessage(s.type)).toBe(false);
    }
    expect(riskIdempotencyKey("KriBreached", kri)).toBe(
      "kri_id=kri_pca_proximity|episode_id=ep_kri_01|update_seq=1",
    );
    expect(riskIdempotencyKey("LossEventRecorded", loss)).toBe("loss_event_id=loss_01JA|version=1");
    expect(riskIdempotencyKey("StressTestCompleted", stress)).toBe(
      "scenario_id=scn_rate_shock_200|run_id=run_stress_2026_12",
    );
    expect(riskIdempotencyKey("RiskSnapshotPublished", snapshot)).toBe(
      "producer=FX|scope=ENTITY|as_of=2026-12-11|run_no=1",
    );
  });

  it("names the enums as the plan states them", () => {
    expect(KRI_RAG).toEqual(["GREEN", "AMBER", "RED"]);
    expect(LOSS_EVENT_KINDS).toEqual(["LOSS", "NEAR_MISS", "GAIN"]);
    expect(BASEL_EVENT_TYPES).toHaveLength(7);
    expect(LOSS_AMOUNT_BANDS).toEqual(["UP_TO_10K", "10K_1L", "1L_10L", "10L_1CR", "ABOVE_1CR"]);
    expect(RISK_SNAPSHOT_GRAINS).toEqual(["DAILY", "MONTH_END", "QUARTERLY"]);
    expect(RISK_SNAPSHOT_SCOPES).toEqual(["ENTITY", "RE_PACK"]);
    expect(RISK_CERTIFICATION_STATES).toEqual(["COMPUTED", "CERTIFIED"]);
  });

  it("each event parses in full and keeps an unknown field", () => {
    for (const [schema, data] of [
      [KriBreachedData, kri],
      [LossEventRecordedData, loss],
      [StressTestCompletedData, stress],
      [RiskSnapshotPublishedData, snapshot],
    ] as const) {
      expect(schema.parse(data)).toMatchObject(data);
      expect(schema.parse({ ...data, x_note: "kept" })).toMatchObject({ x_note: "kept" });
    }
  });

  it("refuses each required field missing", () => {
    const required: [
      { safeParse: (d: unknown) => { success: boolean } },
      Record<string, unknown>,
      string[],
    ][] = [
      [
        KriBreachedData,
        kri,
        [
          "legal_entity_id",
          "kri_id",
          "metric_id",
          "metric_version",
          "unit",
          "value",
          "threshold_version",
          "rag",
          "episode_id",
          "update_seq",
          "status",
          "observed_at",
        ],
      ],
      [
        LossEventRecordedData,
        loss,
        [
          "legal_entity_id",
          "loss_event_id",
          "version",
          "kind",
          "taxonomy",
          "occurred_on",
          "discovered_on",
          "accounted_on",
          "gross_paise",
          "recoveries_paise",
          "net_paise",
          "root_cause",
          "controls_failed",
          "approved_at",
        ],
      ],
      [
        StressTestCompletedData,
        stress,
        [
          "legal_entity_id",
          "scenario_id",
          "scenario_version",
          "run_id",
          "reverse",
          "horizon_months",
          "snapshot_sha256",
          "model_versions",
          "periods",
          "approved_at",
        ],
      ],
      [
        RiskSnapshotPublishedData,
        snapshot,
        [
          "producer",
          "scope",
          "legal_entity_id",
          "as_of",
          "run_no",
          "grain",
          "certification",
          "lineage_ref",
          "schema",
          "metrics",
        ],
      ],
    ];
    for (const [schema, data, fields] of required)
      for (const f of fields) {
        const { [f]: _, ...rest } = data;
        expect(schema.safeParse(rest).success, f).toBe(false);
      }
  });

  it("KriBreached: a cure is a higher update; figures whole unless a ratio; RAG and status enums", () => {
    const cure = { ...kri, status: "CURED", update_seq: 2, rag: "GREEN", value: "0.019" };
    expect(KriBreachedData.safeParse(cure).success).toBe(true);
    expect(KriBreachedData.safeParse({ ...kri, rag: "BLACK" }).success).toBe(false);
    expect(KriBreachedData.safeParse({ ...kri, status: "CLOSED" }).success).toBe(false);
    const count = { ...kri, unit: "COUNT", value: "17", threshold: "10" };
    expect(KriBreachedData.safeParse(count).success).toBe(true);
    expect(KriBreachedData.safeParse({ ...count, threshold: "10.5" }).success).toBe(false);
    expect(KriBreachedData.safeParse({ ...kri, value: "1.2%" }).success).toBe(false);
    // A ten-digit amount starting 9 is a figure, not a phone number.
    expect(
      KriBreachedData.safeParse({
        ...kri,
        unit: "PAISE",
        value: "9876543210",
        threshold: "9000000000",
      }).success,
    ).toBe(true);
  });

  it("LossEventRecorded: net is gross less recoveries; no date before the occurrence", () => {
    expect(LossEventRecordedData.safeParse({ ...loss, net_paise: 10_000_001 }).success).toBe(false);
    expect(LossEventRecordedData.safeParse({ ...loss, discovered_on: "2026-11-01" }).success).toBe(
      false,
    );
    expect(LossEventRecordedData.safeParse({ ...loss, accounted_on: "2026-11-01" }).success).toBe(
      false,
    );
    expect(LossEventRecordedData.safeParse({ ...loss, kind: "GAIN" }).success).toBe(true);
    const { accounted_on: _, ...unbooked } = loss;
    expect(LossEventRecordedData.safeParse({ ...unbooked, kind: "NEAR_MISS" }).success).toBe(true);
    expect(LossEventRecordedData.safeParse(unbooked).success).toBe(false);
    expect(
      LossEventRecordedData.safeParse({
        ...loss,
        taxonomy: { ...loss.taxonomy, event_type: "FRAUD" },
      }).success,
    ).toBe(false);
    expect(
      LossEventRecordedData.safeParse({
        ...loss,
        taxonomy: { ...loss.taxonomy, level2: "Cheque theft" },
      }).success,
    ).toBe(false);
    for (const event_type of BASEL_EVENT_TYPES)
      expect(
        LossEventRecordedData.safeParse({ ...loss, taxonomy: { ...loss.taxonomy, event_type } })
          .success,
      ).toBe(true);
  });

  it("LossEventRecorded: an individual borrower's loss is banded, never an amount", () => {
    const { gross_paise: _g, recoveries_paise: _r, net_paise: _n, ...noAmounts } = loss;
    const banded = { ...noAmounts, individual_borrower: true, amount_band: "1L_10L" };
    expect(LossEventRecordedData.safeParse(banded).success).toBe(true);
    expect(LossEventRecordedData.safeParse({ ...banded, net_paise: 10_000_000 }).success).toBe(
      false,
    );
    expect(LossEventRecordedData.safeParse({ ...banded, amount_band: undefined }).success).toBe(
      false,
    );
    expect(LossEventRecordedData.safeParse({ ...banded, amount_band: "1L_TO_5L" }).success).toBe(
      false,
    );
    expect(LossEventRecordedData.safeParse({ ...loss, amount_band: "1L_10L" }).success).toBe(false);
    expect(LossEventRecordedData.safeParse({ ...loss, individual_borrower: false }).success).toBe(
      true,
    );
  });

  it("StressTestCompleted: periods in order, none twice, within the horizon; each model once", () => {
    const [p1, p2] = stress.periods;
    expect(StressTestCompletedData.safeParse({ ...stress, periods: [p2, p1] }).success).toBe(false);
    expect(StressTestCompletedData.safeParse({ ...stress, periods: [p1, p1] }).success).toBe(false);
    expect(StressTestCompletedData.safeParse({ ...stress, horizon_months: 1 }).success).toBe(false);
    expect(StressTestCompletedData.safeParse({ ...stress, reverse: true }).success).toBe(true);
    const twice = [stress.model_versions[0], { ...stress.model_versions[0], version: "5" }];
    expect(StressTestCompletedData.safeParse({ ...stress, model_versions: twice }).success).toBe(
      false,
    );
    expect(StressTestCompletedData.safeParse({ ...stress, model_versions: [] }).success).toBe(
      false,
    );
    expect(
      StressTestCompletedData.safeParse({ ...stress, snapshot_sha256: "C".repeat(64) }).success,
    ).toBe(false);
    expect(
      StressTestCompletedData.safeParse({ ...stress, periods: [{ ...p1, crar: "18.1%" }] }).success,
    ).toBe(false);
  });

  it("RiskSnapshotPublished: a metric once, an RE pack names its RE, 1 to 2,000 metrics", () => {
    const [m1] = snapshot.metrics;
    expect(RiskSnapshotPublishedData.safeParse({ ...snapshot, metrics: [m1, m1] }).success).toBe(
      false,
    );
    expect(RiskSnapshotPublishedData.safeParse({ ...snapshot, metrics: [] }).success).toBe(false);
    const many = Array.from({ length: RISK_SNAPSHOT_MAX_METRICS + 1 }, (_, i) => ({
      ...m1,
      metric_id: `met_${i}`,
    }));
    expect(RiskSnapshotPublishedData.safeParse({ ...snapshot, metrics: many }).success).toBe(false);
    expect(
      RiskSnapshotPublishedData.safeParse({ ...snapshot, metrics: many.slice(1) }).success,
    ).toBe(true);
    const pack = {
      ...snapshot,
      producer: "UD",
      scope: "RE_PACK",
      grain: "QUARTERLY",
      as_of: "2026-12-31",
      certification: "CERTIFIED",
    };
    expect(RiskSnapshotPublishedData.safeParse(pack).success).toBe(false);
    expect(RiskSnapshotPublishedData.safeParse({ ...pack, re_ref: "re_01JA" }).success).toBe(true);
    expect(RiskSnapshotPublishedData.safeParse({ ...snapshot, re_ref: "re_01JA" }).success).toBe(
      false,
    );
    expect(RiskSnapshotPublishedData.safeParse({ ...snapshot, producer: "LD" }).success).toBe(
      false,
    );
    expect(
      RiskSnapshotPublishedData.safeParse({ ...snapshot, schema: "risk_snapshot_v2" }).success,
    ).toBe(false);
    expect(
      RiskSnapshotPublishedData.safeParse({
        ...snapshot,
        metrics: [{ ...m1, unit: "COUNT", value: "1.5" }],
      }).success,
    ).toBe(false);
    // A metric item is closed: an unknown field there could carry text the rules do not read.
    expect(
      RiskSnapshotPublishedData.safeParse({ ...snapshot, metrics: [{ ...m1, note: "x" }] }).success,
    ).toBe(false);
  });

  it("refuses raw PII anywhere in the four payloads and a name for a reference", () => {
    const uid = withCheck("23456789012");
    for (const bad of [uid, "ABCPE1234F", "someone@example.com", "+91 9876543210"])
      for (const [schema, data] of [
        [KriBreachedData, kri],
        [LossEventRecordedData, loss],
        [StressTestCompletedData, stress],
        [RiskSnapshotPublishedData, snapshot],
      ] as const)
        expect(schema.safeParse({ ...data, x_note: `see ${bad}` }).success, bad).toBe(false);
    expect(KriBreachedData.safeParse({ ...kri, kri_id: "Ravi Kumar" }).success).toBe(false);
    expect(
      LossEventRecordedData.safeParse({ ...loss, controls_failed: ["Cheque check by A. Shah"] })
        .success,
    ).toBe(false);
    expect(KriBreachedData.safeParse({ ...kri, counterparty_ref: PS }).success).toBe(true);
    expect(riskPersonalDataProblems(snapshot)).toHaveLength(1); // the PAISE figure, read raw
  });
});
