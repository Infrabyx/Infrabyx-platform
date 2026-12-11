# R1 plan: PR-FBX-911, the four missing §6.22 risk events (batch 60)

Status: **approved by the owner on 12 Dec 2026 with all its defaults** (R1-D-430; owner question #266, with the plans for batches 61 to 63). Queued by the owner on
11 Dec 2026 (R1-D-424; placement R1-D-426). The owner approved it on 12 Dec 2026, so it is built in its batch PR.

## 1. The request

| Request                                                        | Asked                                                                                                                                                                                                            | Meanwhile at FinbyxCl                                                             |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **PR-FBX-911** (11 Dec, 14d WP1 P14-961; Ecosystem Spec §6.22) | `KriBreached`, `LossEventRecorded`, `StressTestCompleted`, `RiskSnapshotPublished` with §6.22's payloads and idempotency keys. `contracts` 1.65.0 has `LimitBreached` and `CapitalRatioComputed` only (R1-D-414) | Product-local schemas under the same names; replaced when the platform ships them |

Phase 14d (FinbyxCl's LawDocsComply risk feed) needs them before the pilot. The publish itself (`prevhash` chain,
acknowledgement, the KRI and obligation pulls) is PR-FBX-912, after the pilot; this batch is the data schemas only.

## 2. Approach

The four schemas go in `packages/contracts/src/events/risk-events.ts`, next to `LimitBreached` and
`CapitalRatioComputed`, under the rules that file already applies (R1-D-414; owner question #260 answered):

- the field names are §6.22's key payload fields in snake case; unknown fields pass through (`.loose()`), as for the
  other Ecosystem schemas;
- amounts are integer paise; ratios are exact decimal strings of the fraction (`RISK_RATIO`); a metric value states its
  unit (`RATIO`, `PAISE`, `COUNT`, as `LIMIT_UNITS`);
- the legal entity travels as `data.legal_entity_id`; a counterparty or group is a `ps_<epoch>_<HMAC>` pseudonym; no
  raw personal data anywhere in the data (`riskPersonalDataProblems`, every string read);
- each is registered in `RISK_EVENTS` with §6.22's idempotency key, so `riskIdempotencyKey` and the envelope check
  (`in.infrabyx.risk.<Name>.v1`) work for them as for the first two.

None of the four is signed in §6.22 (only `CapitalRatioComputed` and `LimitBreached` are), so
`REGULATED_MESSAGE_EVENTS` does not change.

## 3. The schemas

| Event                   | Idempotency key (§6.22)                  | Fields (§6.22 → this schema)                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `KriBreached`           | (`kri_id`, `episode_id`, `update_seq`)   | `legal_entity_id`, `kri_id`, `metric_id`, `metric_version`, `value` with `unit`, `threshold_version`, `rag` (`GREEN`, `AMBER`, `RED`), `episode_id`, `update_seq`, `status` (`OPEN`, `CURED`), `observed_at`; optional `threshold` (the crossed figure, same unit), `ldc_approval_ref` (the LawDocsComply approval of the threshold version, §6.22 "Inbound"), `citation`. A cure is an update with a higher `update_seq` and `status: CURED`, as for `LimitBreached`                      |
| `LossEventRecorded`     | (`loss_event_id`, `version`)             | `legal_entity_id`, `loss_event_id`, `version`, `kind` (`LOSS`, `NEAR_MISS`, `GAIN`), `taxonomy` (`event_type` from the seven Basel level-1 types, `level2` and `level3` codes), `occurred_on`, `discovered_on`, `accounted_on` (ORM para 42), `gross_paise`, `recoveries_paise`, `net_paise` (net = gross − recoveries), `root_cause` (a code), `controls_failed` (control references), `approved_at`; for an individual borrower `amount_band` in place of the three amounts (decision 2) |
| `StressTestCompleted`   | (`scenario_id`, `run_id`)                | `legal_entity_id`, `scenario_id`, `scenario_version`, `run_id`, `reverse` (a reverse-stress run), `horizon_months`, `snapshot_sha256`, `model_versions` (`{model, version}`), `periods` (per period end: `crar`, `tier1_ratio`, optional `cet1_ratio`, `lcr`, `sls_gap_ratio`, `pca_proximity_bps`), `approved_at`                                                                                                                                                                         |
| `RiskSnapshotPublished` | (`producer`, `scope`, `as_of`, `run_no`) | `producer` (`FX`, `UD`), `scope` (`ENTITY`, `RE_PACK`, decision 4) with `legal_entity_id`, `as_of`, `run_no`, `grain` (`DAILY`, `MONTH_END`, `QUARTERLY`), `certification` (`COMPUTED`, `CERTIFIED`), `lineage_ref`, `schema` (`risk_snapshot_v1`), `metrics` (each `metric_id`, `metric_version`, `value`, `unit`, optional `threshold_version`, `threshold`, `rag`); a metric appears once per snapshot                                                                                  |

Shared checks: references match the existing `ref` pattern (never a name); dates are ISO dates and instants carry an
offset; `discovered_on` and `accounted_on` are not before `occurred_on`; a `RiskSnapshotPublished` holds 1 to 2,000
metrics; `periods` is ordered by period end with no repeat.

## 4. Interfaces

```ts
// @infrabyx/contracts (minor), from "@infrabyx/contracts/events"
export const KRI_RAG: readonly ["GREEN", "AMBER", "RED"];
export const LOSS_EVENT_KINDS: readonly ["LOSS", "NEAR_MISS", "GAIN"];
export const BASEL_EVENT_TYPES: readonly [/* the seven level-1 types */];
export const LOSS_AMOUNT_BANDS: readonly [/* decision 2 */];
export const RISK_SNAPSHOT_GRAINS: readonly ["DAILY", "MONTH_END", "QUARTERLY"];
export const KriBreachedData,
  LossEventRecordedData,
  StressTestCompletedData,
  RiskSnapshotPublishedData; // zod
export const KRI_BREACHED_TYPE = "in.infrabyx.risk.KriBreached.v1"; // and the three others
// RISK_EVENTS gains the four; RiskEventName widens; riskIdempotencyKey covers them.
```

## 5. Tests (IPB-09 required checks)

- `risk-events.test.ts`: per event, a full example parses; each required field missing is refused; each enum's
  values; the idempotency key from `riskIdempotencyKey`; an unknown field passes through.
- Rules: a PAN, phone, e-mail or Aadhaar number anywhere in the data is refused (an unknown field included); a
  counterparty that is not a `ps_` pseudonym is refused; `net_paise ≠ gross − recoveries` and a discovery before the
  occurrence are refused; an individual borrower's loss with raw amounts is refused; a metric twice in a snapshot is
  refused.
- The envelope check accepts `in.infrabyx.risk.KriBreached.v1` and the others with these data schemas, and the
  catalogue test (`spec-events`) lists them.

## 6. Owner decisions needed (defaults proposed; each reversible in a minor)

1. **Forms (as R1-D-414):** paise, decimal-fraction ratios and a stated unit for every metric value. **Proposed:** as
   for `LimitBreached`.
2. **Banding of individual-borrower losses (§6.22 "net (banded for individual borrowers)"):** §6.22 bands the
   amounts but names no bands. **Proposed:** `amount_band` from a fixed list (`UP_TO_10K`, `10K_1L`, `1L_10L`,
   `10L_1CR`, `ABOVE_1CR`, in rupees), with the three amounts refused when `individual_borrower` is true. FinbyxCl may
   ask for other bands before the release.
3. **Basel taxonomy:** level 1 is the seven Basel event types as an enum; levels 2 and 3 are codes the producer's
   taxonomy owns (`^[A-Z0-9_.]{1,32}$`), not enumerated. **Proposed:** as stated.
4. **`RiskSnapshotPublished` scope:** §6.22 has Finbyx's entity snapshots (daily and month-end) and Udofin's
   quarterly RE pack. **Proposed:** `ENTITY` (with `legal_entity_id`) and `RE_PACK` (with the RE's reference), and
   `producer` limited to `FX` and `UD`, the two §6.22 names.
5. **Nothing signed:** the four are not regulated messages; the feed's `contenthash` and `prevhash` (PR-FBX-912) carry
   their integrity. **Proposed:** as §6.22.

## 7. Release and docs

- One PR: a `contracts` minor; decision fragment; product guide §7hm; threat model §3.225 extended (the new schemas
  keep the no-PII rule; no new data flow); platform request PR-FBX-911 updated; released through the version PR.
- FinbyxCl replaces its product-local schemas with these; no migration, setting or environment variable.

## 8. Exit

The tests above pass; every IPB-09 required check is green; released and attested as for run 525.
