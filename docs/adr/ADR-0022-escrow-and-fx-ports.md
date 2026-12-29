# ADR-0022 — Register the ESCROW and FX ports

- **Status:** Accepted — Equator PR-EQ-1002 and PR-EQ-1003, ordered by the owner on 29 Dec 2026 as ports and stand-ins only (R1-D-747); no adapter, no partner, no money moves
- **Date:** 2026-12-29
- **Deciders:** owner (`@infrabyx/platform-owners`)
- **IPB sections:** IPB-01 §01.4.4.0 (port registration), IPB-01-14, IPB-01-15, IPB-02-10 (agents never move money), IPB-02-19 (data classes); ADR-0009 for the pattern

## Context

A settlement can need money that a licensed partner holds until a condition is met. Such money must never pass through a merchant account or ours. Prices in a foreign currency need one daily rate against INR that can be proved later. IPB-01 has a port for neither.

## Decision

| §01.4.4.0 item         | ESCROW                                                                                         | FX                                                     |
| ---------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Interface              | `EscrowPort` (`openAccount`, `account`, `credits`, `instruct`, `findInstruction`, `dailyList`) | `FxPort.referenceRate({ currency, day })`              |
| Files                  | `packages/contracts/src/ports/escrow.ts`                                                       | `packages/contracts/src/ports/fx.ts`                   |
| Contract suite         | `escrowContractCases`                                                                          | `fxContractCases`                                      |
| Catalogue row          | tier 2, `int.escrow.`                                                                          | tier 3, `int.fx.`                                      |
| Reference adapter      | None. A partner is a contract, an account and money movement: the owner's word is needed       | None. A source is chosen first, and its terms are read |
| Alternatives           | `FakeEscrow`                                                                                   | `FakeFx`                                               |
| Config keys            | None yet; they come with the first adapter                                                     | None yet                                               |
| Residency / data class | `IN`, REGULATED                                                                                | `IN`, INTERNAL                                         |

**ESCROW: an instruction names no receiver.** It says RELEASE (to the beneficiary) or RETURN (to the depositor), both fixed when the account was opened. So a changed or false instruction can never send money to a third person.

**The number of an instruction makes it happen once.** The caller counts 1, 2, 3 … for each account. A lost answer is looked up under the same number. The idempotency key follows from account and number, so nobody can choose another key for the same instruction.

**FX: a rate carries the day it was published for.** On a holiday the last one answers with its own day, for at most ten days. The hash is that of the source's own bytes.

## Verification

`contracts` unit tests for the rules without an adapter; the contract suites run green against the stand-ins in `testing`. No connector folder exists, so there is no `port-contract` leg yet.

## Consequences

- Equator replaces its two small ports with these.
- The first adapter of either port brings its keys, a `PORT_EXIT` entry, a `port-contract` leg and a second adapter. For ESCROW the approval must also be checked against the approvals engine before the call, as for payouts and mandates.
- The rows of IPB-01 §01.4.4.3 are requested as PR-097.
