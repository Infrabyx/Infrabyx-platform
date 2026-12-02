# R1 plan — inbound calls on TELEPHONY (PR-FBX-74 (a) to (d); batch 9)

Request: FinbyxCl PR-FBX-74, forwarded by the owner on 30 Nov 2026 (R1-D-366). Item (d) was approved by the owner on 1 Dec 2026 (owner answer #240; R1-D-367 (1)). The batch moves ahead of batches 4 to 8 (R1-D-368 (2)) because RBC para 100P applies from 1 Jan 2027.

The rule it serves: calls from the borrower or guarantor to the number the lender conveyed are recorded, and their time and number documented, as outbound calls already are.

## Today

`TelephonyPort` has `clickToCall`, `callOutcome`, `storeRecording` and `cancel`, all outbound. There is no vendor adapter, only `FakeTelephony` (`fakes`) and `telephonyContractCases` (`testing`). A recording is kept only if its disclosure played, in the tenant's STORAGE, for `retentionDays` (1 to 3650) counted from the time it is stored.

## Interface (`contracts` minor, then `fakes` and `testing` minors)

**(a) The inbound call event**

- `InboundCall`: `callId`, `line` (the conveyed number, E.164, INTERNAL), `from` (the caller's E.164, CONFIDENTIAL; handed to the product to match against its contacts and never stored by the port), `startedAt`, `answeredAt`, `endedAt`, `talkSeconds`, `state`, and `recording` (`null`, or `{ state, disclosurePlayed, disclosureId }`).
- `TelephonyPort.receiveInbound?(delivery: { headers, body }): Promise<InboundCall>` is optional, so existing adapters still compile. An adapter verifies the vendor's signature before parsing (the C-13 vendor rules); a bad signature is refused with `IPB-API-018` (IPB-10 §10.6.3). The result is idempotent on `callId`: the same delivery again gives the same `InboundCall`, and the product deduplicates on `callId`.

**(b) Recording after the disclosure**

- `InboundLineConfig { line, purpose, recording: CallRecording }` is configured per conveyed line, on the adapter (its options; the fake's `configureInbound`). The line plays `disclosureId` before recording, as `ClickToCallRequest.recording` does for outbound calls.
- `storeRecording(callId, call?)` stores an inbound call's recording too, under the line's `outputPrefix`, with its SHA-256. It refuses (`IPB-PORT-003`) when the disclosure did not play, as today.

**(c) The fake**

- `FakeTelephony.inbound(line, from, { outcome, disclosurePlayed })` produces a delivery that `receiveInbound` accepts.
- `telephonyContractCases` gains cases for inbound idempotency, no recording kept without the disclosure, and the caller's number never in a stored object's metadata.

**(d) A keep-until date (owner answer #240)**

- `CallRecording` with `enabled: true` takes **either** `retentionDays` **or** `retainUntil` (a date, `YYYY-MM-DD`).
- `retainUntil` must be at least the day after the call (its `startedAt`, in UTC) and at most the class maximum: 3650 days from the call (`RECORDING_MAX_DAYS`, the bound `retentionDays` already has). `recordingLock(rec, callStartedAt, storedAt)` in `contracts` computes the lock, or the reason it is refused, so every adapter applies the same rule; `storeRecording` refuses with `IPB-PORT-003`.
- It can never shorten a retention below the class floor. If the tenant's line or request also states a floor in days (`minRetentionDays`, optional), the date may not fall before the call plus that floor.
- The stored object is locked to the end of that day (UTC) with STORAGE's `putWithRetention`. Giving both `retentionDays` and `retainUntil`, or neither, is refused when the request is parsed; `retentionDays` below `minRetentionDays` too. `StoredRecording` gains `retainUntil`, and `deleteAfter` is that date.
- With `retentionDays`, behaviour is unchanged. Finbyx's shim `portRetentionDays` is then removed.

## Assumptions logged (R1-D-372) (`[ASSUMED – owner review]` where marked)

1. The "class floor" is the larger of 1 day (the port's floor) and the tenant's `minRetentionDays` when given. Days count from the call's start, in UTC, not from storage. [ASSUMED]
2. The caller's number is in the event only and is never put into STORAGE metadata or the ledger by the port; the product stores it under its own data class.

## Tests (contract cases, by IPB ID)

- IPB-01 port rules: idempotency on `callId`; no recording kept without the disclosure; `retainUntil` refused before the day after the call, refused beyond 3650 days, refused below the floor; a stored object's retention equals `retainUntil`.
- The existing outbound cases stay unchanged.

## Not changed

No vendor adapter (an account and a recurring cost wait for the owner). No ledger or migration in the platform: the product logs the call (`col.inbound_call`). Threat model: a new section for the inbound delivery (S: a forged delivery; I: the caller's number). Guide: a new section on taking the release and removing `portRetentionDays`.

## Exit gate

`contracts`, `fakes` and `testing` build, lint, typecheck and unit; the TELEPHONY contract cases green against the fake; `ipb:check`; CI green; then the version PR and its own release.

## Built (R1-D-372)

`contracts`: `CallRecording` (`retainUntil`, `minRetentionDays`; `retentionDays` now optional, one of the two required), `RECORDING_MAX_DAYS`, `recordingLock`, `InboundLineConfig`, `InboundDelivery`, `InboundCall`, `TelephonyPort.receiveInbound?`; `StoredRecording.retainUntil?`. `fakes`: `FakeTelephony.configureInbound`, `inbound`, `receiveInbound`, the lock in `storeRecording` (`retention` map). `testing`: three new contract cases (two run where the adapter offers inbound controls).
