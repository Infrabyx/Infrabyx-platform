# R1 plan: PR-FBX-908 and PR-FBX-909, the §6.5 collateral domain and the pledge, lien and price-feed ports (batch 61)

Status: **approved by the owner on 12 Dec 2026 with all its defaults** (R1-D-430; owner question #266, with the plans for batches 60, 62 and 63). Queued by the
owner on 11 Dec 2026 (R1-D-424; placement R1-D-426): the pilot goes live with LAS. The owner approved it on 12 Dec 2026, so it is built in its batch PR. **No account is opened and no provider is chosen**: the adapters are built unproven and off, and
the fakes are the CI-green alternative.

## 1. The requests

| Request                                                                     | Asked                                                                                                                                                                                                                                                                                                                                                                                        | Meanwhile at FinbyxCl                                                                                             |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **PR-FBX-908** (10 Dec, 17-LAS plan P14-953; Ecosystem Spec §6.5, Part 7.3) | `CollateralHoldingsShared`, `CollateralPledgeRequested`, `CollateralPledgeFailed`, `CollateralChargeRegistered`, `CollateralValuationUpdated`, `MarginCallCured`, `MarginCallLapsed` with §6.5's payloads and idempotency keys; `POST /v1/collateral/eligibility-quotes` and `POST /v1/margin-calls/{id}/cure-intents` as OpenAPI fragments, so the Udofin Pact suite runs on shared schemas | Product-local schemas in its `las` module                                                                         |
| **PR-FBX-909** (10 Dec, the same plan; master prompt Part 6.4.3, 6.4.4)     | `PLEDGE-DEP` (request, status, closure, invocation, holdings statement) with NSDL and CDSL adapters; `LIEN-RTA` (lien, revocation, invocation by redemption, statement) for CAMS, KFintech and MF Central; `PRICE-FEED` (exchange bhavcopy, AMFI NAV, a bond valuer) with the file hash and as-of on each snapshot; a fake of each and contract cases                                        | Product-local shims behind the same ports, with fakes; no real provider until the owner names one (FinbyxCl #925) |

`contracts` 1.65.0 lists `CollateralPledgeCreated`, `MarginCallRaised`, `CollateralInvoked` and `CollateralReleased`
in `REGULATED_MESSAGE_EVENTS` (they are signed) but has no data schema for any §6.5 event.

## 2. Approach: `contracts` (PR-FBX-908)

- A new `packages/contracts/src/events/collateral-events.ts`, on the pattern of `risk-events.ts` and
  `origination.ts`: zod data schemas, `domainEventSpec("collateral", …)` with §6.5's idempotency keys,
  `COLLATERAL_EVENTS`, `collateralIdempotencyKey`. Types `in.infrabyx.collateral.<Name>.v1`.
- Forms as the earlier Ecosystem schemas (R1-D-414): integer paise; exact decimal strings for units (a mutual fund unit
  has up to 4 decimals; gold weight in grams to 3), prices, haircuts, DP and LTV; ISINs checked (`^IN[A-Z0-9]{9}[0-9]$`
  with the check digit); AMFI scheme codes; references, never names; no PAN, phone, e-mail or Aadhaar anywhere.
- The seven events, field by field from §6.5's "Key payload fields" and Part 7.3's state names:
  - `CollateralHoldingsShared` (`application_id`, `snapshot_id`): holdings (`isin` or `scheme_code`, `units`), `source`
    (`CDSL_LAS`, `NSDL`, `RTA_CAMS`, `RTA_KFINTECH`, `MF_CENTRAL`), `as_of`, the consent reference.
  - `CollateralPledgeRequested` (`pledge_request_id`): securities and quantities, the pledgee DP or RTA reference,
    `agreement_no`, `deadline`.
  - `CollateralPledgeFailed` (`pledge_request_id`, `attempt`): `state` (`REJECTED`, `EXPIRED`, `FAILED`, Part 7.3),
    `reason` (a code), `retry_allowed`.
  - `CollateralChargeRegistered` (`registry`, `registry_ref`): `charge_type` (`MORTGAGE`, `HYPOTHECATION`,
    `ASSIGNMENT`, `GUARANTEE_COVER`), `registry` (`CERSAI`, `VAHAN`, `TREDS`, `CGTMSE`).
  - `CollateralValuationUpdated` (`loan_id`, `valuation_run_id`): `value_paise`, `price_source` and `price_as_of`,
    `haircut_version`, `dp_paise`, `ltv`, `freeze`.
  - `MarginCallCured` (`margin_call_id`): `method` (`TOP_UP`, `PART_PAYMENT`, `SELL_TO_CURE`), `cured_at`,
    `post_cure_ltv`.
  - `MarginCallLapsed` (`margin_call_id`): `shortfall_paise`, `next_step` (`INVOCATION_REVIEW`, Part 7.3),
    `freeze`.
- **The two APIs:** request and response schemas with path constants, as `ELIGIBILITY_CHECK_PATH` (the
  `Idempotency-Key` header required): `EligibilityQuoteRequest` and `EligibilityQuoteResponse` (indicative eligible
  value and DP, labelled `indicative: true`, the haircut version), `CureIntentRequest` (`TOP_UP`, `PART_PAYMENT`,
  `SELL_TO_CURE`, with the amount or securities) and `CureIntentResponse`. A new `collateralOpenApi()` returns an
  OpenAPI 3.1 fragment (`paths` and `components.schemas`) generated from the zod schemas with `z.toJSONSchema`, so a
  Pact suite and the producer read one source (decision 2).
- The four signed §6.5 events have no data schema either; they are outside the request (decision 3).

## 3. Approach: `connectors` (PR-FBX-909)

Three new ports, registered under ADR-0019 (one ADR for the three, as ADR-0013 did for GRC), each with the §01.4.4.0
items:

| Port         | Interface (`packages/contracts/src/ports/…`)                                                                                                                                                                                              | Reference adapter (unproven, off)                                         | Alternative (CI-green) |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------- |
| `PLEDGE_DEP` | `requestPledge`, `pledgeStatus`, `requestClosure`, `invokePledge`, `holdingsStatement`; states as Part 7.3 (`REQUESTED` … `CONFIRMED`, `CLOSURE_REQUESTED`, `CLOSED`, `INVOCATION_REQUESTED`, `INVOKED`, `REJECTED`, `EXPIRED`, `FAILED`) | `cdsl-las` (reference) and `nsdl-epledge` (second)                        | `FakePledgeDepository` |
| `LIEN_RTA`   | `markLien`, `lienStatus`, `revokeLien`, `invokeByRedemption`, `statement`                                                                                                                                                                 | `mf-central` (reference); `cams`, `kfintech` (second and third)           | `FakeLienRta`          |
| `PRICE_FEED` | `snapshot(kind, asOf)` → `{kind, asOf, fileAsOf, sourceFileSha256, fetchedAt, prices[]}` for `EQUITY_BHAVCOPY`, `MF_NAV`, `BOND_VALUATION`; `fileAsOf` is the file's own date (decision 5)                                                | `nse-bhavcopy` and `amfi-nav` (public files), `bond-valuer` (stub-shaped) | `FakePriceFeed`        |

- **Built against the published file and API shapes only where they are public** (the exchange bhavcopy and the AMFI NAV
  file); the depository and RTA interfaces need an account to read, so those adapters are **stub-shaped**
  (`[VERIFY]` on every path, field and authentication step). Routing to one while its flag is off is refused at
  boot (`IPB-PORT-005`) and at call (`IPB-PORT-001`), and their flags (`int.pledge_dep.<adapter>.enabled` and the others) are false and
  registered in `packages/config`. No call leaves CI: a sandbox leg is added only when the owner opens an account.
- Every adapter keeps the common rules: egress through the allow-list; residency `IN`; the call class CONFIDENTIAL;
  the OTP and consent references are passed through, never stored; a body with an Aadhaar number or PAN refused
  before it is sent; idempotent requests keyed by `pledge_request_id` or the lien reference.
- `@infrabyx/fakes`: the three fakes, with the Part 7.3 state machine, an injectable clock, scripted failures (OTP
  failure, DP rejection with a reason, expiry) and price files with a fixed hash.
- `@infrabyx/testing`: `pledgeDepContractCases`, `lienRtaContractCases` and `priceFeedContractCases`, run on the fakes
  in the `port-contract` leg and, for the stub-shaped adapters, against a local stub of the same shapes.

## 4. Tests (IPB-09 required checks)

- `contracts`: each event's example parses and each rule refuses (bad ISIN check digit, a negative unit, a PAN in an
  unknown field, a failed pledge in a non-failure state); the idempotency keys; the OpenAPI fragment validates as
  OpenAPI 3.1 and its schemas match the zod ones on the examples.
- `connectors` and `testing`: the contract cases on each fake and stub: the pledge lifecycle to `CONFIRMED` and to
  `CLOSED` and `INVOKED`; an accepted NSDL pledge cannot be cancelled by the pledgor (Part 7.3); a repeated request
  with the same key returns the same pledge; a price snapshot carries its file hash and the file's own as-of, and
  `priceSnapshotAge` reports an old file; an unproven adapter is refused while its flag is off.
- The catalogue, the egress allow-list and `PORT_EXIT` list the three ports.

## 5. Owner decisions needed (defaults proposed; each reversible in a minor)

1. **Ports and names:** three ports, `PLEDGE_DEP`, `LIEN_RTA`, `PRICE_FEED` (the master prompt's rail names), one
   ADR-0019. **Proposed:** as stated; the IPB-01 §01.4.4.3 catalogue row goes to `docs/platform-requests.md` as for
   GRC (PR-048).
2. **OpenAPI fragment:** generated from the zod schemas (`collateralOpenApi()`) rather than a hand-written YAML file.
   **Proposed:** generated, so the two cannot drift.
3. **The four signed §6.5 events** (`CollateralPledgeCreated`, `MarginCallRaised`, `CollateralInvoked`,
   `CollateralReleased`) have names but no data schema. **Proposed:** add them in this batch too, so the §6.5 domain is
   whole and FinbyxCl's signed events are checked like the others; the alternative is the seven asked only.
4. **Adapters without an account:** stub-shaped, off and unproven, refused at start; the fakes are the alternative
   kept green. **Proposed:** as stated (the owner's "no accounts, fakes only"); each adapter is proven when the owner
   names a provider and opens its account.
5. **Stale prices:** the port answers the newest file it has with that file's own as-of (`fileAsOf`) and never a
   price it has not read; `priceSnapshotAge(snapshot, asOf, holidays)` gives the age in business days, so the product
   applies Part 7.3's freeze rule (older than one business day, `[REC]`). **Proposed:** as stated; the freeze is the
   product's credit decision, not the port's.

## 6. Release and docs

- One PR: `contracts`, `connectors`, `fakes` and `testing` minors; ADR-0019; decision fragment; product guide §7hn;
  threat model sections for the three ports (the depository and RTA calls carry holdings and pledge data,
  CONFIDENTIAL; OTP and consent references pass through); settings registered; platform requests PR-FBX-908 and 909
  updated; released through the version PR.
- FinbyxCl replaces its `las` schemas and shims with these; Udofin's Pact suite reads `collateralOpenApi()`.

## 7. Exit

The tests above pass on the fakes and stubs; every IPB-09 required check is green, the `port-contract` leg included;
released and attested as for run 525. The adapters stay unproven until an account exists.
