// PR-FBX-86 and PR-FBX-88 (R1-D-414): the §6.22 `LimitBreached` and `CapitalRatioComputed` data
// schemas. Every figure and reference here is synthetic; the Aadhaar-like number is made at run time
// from a fixed stem and its Verhoeff check digit, and the PAN is a made-up test value.
import { describe, expect, it } from "vitest";
import { verhoeffValid } from "../aadhaar.js";
import { ECOSYSTEM_TYPE_REGEX } from "./envelope.js";
import { isRegulatedMessage } from "./regulated.js";
import {
  CAPITAL_RATIO_COMPUTED_TYPE,
  CapitalRatioComputedData,
  LIMIT_BREACHED_TYPE,
  LIMIT_TYPES,
  LimitBreachedData,
  RISK_EVENTS,
  RISK_PSEUDONYM,
  riskIdempotencyKey,
  riskPersonalDataProblems,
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
    for (const s of Object.values(RISK_EVENTS)) {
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
