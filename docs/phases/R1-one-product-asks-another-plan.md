# Plan: how one product asks another (PR-OH-48)

Asked for by the owner on 29 December 2026. **Part 1 is built** (R1-D-719): it gives nobody a right. **Part 2 is built too, and off** (owner answer #391 of the same day; R1-D-738; guide §7ow). It differs from point 4 below in one thing: a call is signed with the same assertion as the sign-in, not by RFC 9421, for which the platform has no signer.

## What the specification says already

- §3.6: machines sign in with OAuth client credentials, by a certificate or by a signed assertion (`private_key_jwt`, RFC 7523). A token lives for at most 10 minutes and is meant for one receiver.
- §4.2: one client for each product, counterparty, environment and purpose, with an owner, scopes, a link that authorises it and an end. When the link ends, the client is off.
- §4.5: the right `directory.professional:read` exists. It is given to Finbyx RS and Udolex, and since version 1.2 to LawDocs on the same terms. The rows of the two calls in §6.29 still name Finbyx RS, Udolex and the group's own tools only.

Today `issueToken` works for a product's own client with a shared secret, and a token says nothing about a purpose or a company. That is not enough to ask another product.

## Part 1. The two messages

`ProfessionalEmpanelled` and `ProfessionalSuspended` in `contracts`, strict: a field that is not named is refused.

| Message                  | Fields                                                                                                                                                                                                                                         | Key                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `ProfessionalEmpanelled` | `professional_id`, `version` (counts up from 1); the fields of BCI Rule 36: name, address, telephone, e-mail, enrolment number, State Bar Council, date of enrolment, qualifications, practice areas; `courts`, `languages`, `equator_neutral` | (`professional_id`, `version`)        |
| `ProfessionalSuspended`  | `professional_id`, `suspension_seq` (counts up from 1), `reason_class`, `effective_at`                                                                                                                                                         | (`professional_id`, `suspension_seq`) |

- Operations Hub counts ten fields of an advocate. The tenth, "place of practice", is not in §6.29, and its place in the Schedule to Rule 36 is not verified. It is left out until the owner answers question #392; a field can be added later without harm, but not taken away.
- `reason_class` is one of `SUSPENSION`, `REMOVAL`, `DISCIPLINARY_ORDER`, `CERTIFICATE_LAPSED`, the four of §6.29. There is no field for a reason in words, a score or a fee.
- The first message holds personal data of a professional. It gets the class `CONFIDENTIAL` and goes only to the consumers that §6.29 names.
- A receiver takes the highest number and leaves an older message alone. After a suspension, only a new `ProfessionalEmpanelled` with a higher version opens the entry again.

## Part 2. The sign-in of a machine

1. **Who issues the token:** the product that is asked. Operations Hub's own IdP knows a client for each product that may ask, so Operations Hub can end the access alone.
2. **How the asking product shows who it is:** by an assertion that it signs with its own key in KMS (ES256, 60 seconds, used once). The other side holds the public key only. There is no shared secret to lose.
3. **What a token says:** the client, the receiver, one right, and an end after at most 10 minutes. No role and no person. The API guard of a product does not take it as a person's sign-in, and refuses it on every route that does not name this right.
4. **For which company:** the asking product names the company with each call, and the call is signed (RFC 9421, as between our products today). The product that is asked keeps a list of links: this client, this company, this right, until this day. No link, no answer. So a mistake in the asking product cannot open the data of a company that never agreed.
5. **Who makes a link:** two people of the product that is asked. A link ends after at most 90 days without a new yes, or at once by one person.
6. **The first right** is `directory.professional:read`, to read and nothing else. Any other right is a decision of its own.
7. **The ledger** gets each new and ended link, and each call: client, company, right and time. Never the answer.
8. **Off:** without a link nobody gets a token, and a setting of the platform closes all of it at once.

## What has to be decided (#391)

1. The signed assertion as the way to sign in: a new use of ES256, which is approved for other uses.
2. The link for each company, made by two people, for at most 90 days.
3. Which products get `directory.professional:read` now. The specification allows Finbyx, Udolex and LawDocs (§4.5).

## Size

Part 1: one minor of `contracts`. Part 2: one minor of `contracts`, `connectors`, `tenancy` and `testing`, one migration for the list of links, no new dependency. It is tested against a real Keycloak in CI, as the other sign-ins are. The realm gets a client only where a product turns it on.

## Reversal

End the links: at once, nobody gets an answer. Tokens that are out end within 10 minutes. Then take the clients out of the realm.
