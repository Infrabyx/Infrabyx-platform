# Messages about licences and use

**Date:** 1 January 2027. **State:** text request PR-132 (question #432), approved by the owner on 1 January 2027 (R1-D-836). Version 1.9 of the Specification (#970) holds the words.

## The point

Finbyx has built how it takes a licence, counts the use of a client and lets the client dispute a count, all switched off (PR-FBX-2013, PR-FBX-2014). Three things are missing in section 6.27: the names of the parts of Finbyx, the exact form of two answers, and the way in which the Hub's decision about a dispute comes back. The package has all of them now, marked as proposed. They are additive, and nothing is sent.

**Recommended answer: yes to all four rows.**

## Old and new words of section 6.27

| No. | Place                                                   | Old words                                                                                 | New words                                                                                                                                                                                                                                                                                                                                                                                                        |
| --- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | A new row after `POST /v1/usage-disputes`               | none                                                                                      | `UsageDisputeAnswered`, not signed. OH → FX, UD, LD, LDC, EQ. Trigger: the Hub decided a dispute about a count. Fields: `dispute_id`, `meter`, `period` (a month), `statement_version`, `decision` (`UPHELD`, `REJECTED`), `answer` (always with `REJECTED`), `decided_at`. Key: dispute_id. SLA: the day of the decision                                                                                        |
| 2   | The row `POST /v1/usage-disputes`                       | "tenantid, meter, period, statement_version, reason; holds invoicing for that meter only" | "tenantid, meter, period, statement_version, reason **(words or a code of the product, never personal data); the answer is `dispute_id` and `decide_by`;** holds invoicing for that meter only"                                                                                                                                                                                                                  |
| 3   | The row `GET /v1/entitlements`                          | "applied entitlement ids and versions, modules, limits, module states (11.1)"             | "**`tenantid`, `as_of`, `entitlements[]` {`entitlement_id`, `version`, `sku`, `modules[]`, `limits`, `state` `OVER` for a licence that is over}, `modules[]` {`module_id`, `state` (11.1)}**"                                                                                                                                                                                                                    |
| 4   | A new paragraph after "What the Hub signs in a licence" | none                                                                                      | "**The parts of Finbyx** in `modules`: `fbx.basic`, `fbx.accounting`, `fbx.returns`, `fbx.risk`, `fbx.audit`, `fbx.governance`, `fbx.listed`, `fbx.staff`, `fbx.workplace`, `fbx.recovery`, `fbx.institutions`, `fbx.investments`, `fbx.portability`, `fbx.voice`, `fbx.assistant`, `fbx.portal`, `fbx.partner`, `fbx.field`. The SKU of its trial is `FBX_TRIAL`, the only licence of Finbyx with an end date." |

**Why the decision is a message of its own.** Today an upheld dispute is answered by a new count, and a refused one by nothing. The client would wait on the page without an end.

**Why it is not signed.** It changes no licence, no count and no invoice. The count changes only by a new `UsageRecorded`, and the invoice itself is signed.

## Who needs it

| Product        | What it does                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Finbyx         | Answers the daily question, sends a dispute, shows the decision. Asked for it                                            |
| Operations Hub | Asks for the licences as applied, takes a dispute (built), sends the decision (new), and signs licences with these names |
| The others     | Nothing now. The same shapes serve them when they let a client dispute a count                                           |
