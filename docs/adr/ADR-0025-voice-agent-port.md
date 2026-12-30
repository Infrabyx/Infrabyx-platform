# ADR-0025 — Register the VOICE_AGENT port

- **Status:** Accepted — Equator PR-EQ-1008, among the open requests ordered by the owner on 30 Dec 2026 (R1-D-794); interface, stand-in and contract cases only
- **Date:** 2026-12-30
- **Deciders:** owner (`@infrabyx/platform-owners`)
- **IPB sections:** IPB-01 §01.4.4.0 (port registration), IPB-01-14, IPB-01-15, IPB-02-10 (agents are makers only), IPB-02-19 (data classes), IPB-03 (AI); ADR-0007 for the pattern

## Context

TELEPHONY (ADR-0007) connects two people. Equator wants a call that an AI holds, for example to ask for a time that suits. Nobody of ours listens to such a call, and a provider hears a person's voice. So its rules are stricter than those of a call between two people, and it is a port of its own.

## Decision

| §01.4.4.0 item         | VOICE_AGENT                                                                                                                                          |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interface              | `VoiceAgentPort` (`terms`, `placeCall`, `callStatus`, `endCall`, `receiveEvent`, `receiveToolCall`) in `packages/contracts/src/ports/voice-agent.ts` |
| Contract suite         | `voiceAgentContractCases` in `packages/testing/src/ports/voice-agent.ts`                                                                             |
| Catalogue row          | `VOICE_AGENT`, tier 2, `int.voice_agent.`                                                                                                            |
| Reference adapter      | None. A provider is an account and a cost, and people's voices go there: the owner's word is needed                                                  |
| Alternatives           | `FakeVoiceAgent`, which plays a written conversation                                                                                                 |
| Config keys            | None yet; they come with the first adapter, off by default                                                                                           |
| Residency / data class | `IN`, CONFIDENTIAL                                                                                                                                   |

**A person decides that the call is made.** The request names the decision and one approved script by its version and SHA-256. An agent cannot order a call.

**The person is told first that an AI is speaking.** No tool runs before that, and none runs for somebody else or for an answering machine.

**Each tool has its own permission.** The product signs it with a key that it has and checks it when the tool is called. It ends one minute after the longest end of the call at the latest. The port chooses no signature.

**The provider keeps nothing.** `terms` says whether it keeps text or sound or trains on calls. If it does, or does not say, no call is placed.

**An event says what happened, never what was said.** An unknown field is refused.

## Verification

`contracts` unit tests for the rules without an adapter; the contract suite runs green against the stand-in in `testing`. No connector folder exists, so there is no `port-contract` leg yet.

## Consequences

- Equator replaces its own small port with this one.
- Whether and when such calls are allowed (consent, hours, the register of people who want no calls) stays the product's to decide. `no_more_calls` tells it of an objection.
- The first adapter brings its keys, a `PORT_EXIT` entry, a `port-contract` leg and a second adapter.
- The row of IPB-01 §01.4.4.3 is requested as PR-108.
