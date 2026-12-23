# R1 plan: identity requests of Equator, the Hub and Finbyx

Owner's message of 23 December 2026, 14:45 IST, group (2): one plan, approved in advance if every change is additive and opt-in, checked by a second reader, then built. Decision R1-D-554. Requests: PR-OH-25 (first), PR-OH-14, PR-FBX-108, PR-EQ-007, 012, 013 (second login), 015 and 025 (3).

Rules for all of it: new port methods are optional, and an adapter without one refuses with `IPB-PORT-001` `unsupported`. No existing setting, migration or default changes. No new cryptography: codes, salted hashes and device proofs are those of R1-D-19 and R1-D-244. Every `sub` or `tid` pair is checked against the tenant before anything is read or changed.

## 1. A recent sign-in (PR-OH-25), claims (PR-OH-14) and names (PR-FBX-108): built

- `assertRecentSignIn(claims, { maxAgeSeconds, now? })` in `connectors`, beside `assertMfaForRoles`. A missing `auth_time`, one older than the limit, or one more than 30 seconds ahead is refused with `IPB-SEC-001` and `meta { step_up, max_age }`. A renewed `iat` changes nothing. `stepUpChallenge` answers it as RFC 9470 asks.
- `recentSignInContractCases` in `testing`: the shared cases that a product runs against its own guard.
- `VerifiedClaims` gains `org_id`, `entity_scope`, `grant_ids` (Ecosystem Spec v1.2 §4.6) and `ext`. An adapter reads them only with its options `staffClaims` and `extraClaims`; then a malformed one refuses the token. Without the options nothing changes. An extra claim may not take a name that the platform uses.
- `displayNamesOf(tid, subs)`: at most 100 ids, answers `Record<sub, name>`. A person of another tenant, an unknown id and a person with no name are left out, and nothing says which. The product decides who may ask.

## 2. Sign-in factors and sessions of a person (PR-EQ-007, PR-EQ-015)

Each call takes the person's own verified claims. One with `act` (someone acting for the person) is refused.

- `listFactors`: `{ id, type: "totp" | "passkey", label?, createdAt? }[]`. No secret or key is read out.
- `removeFactor(claims, roles, factorId)`: needs a sign-in at most 300 seconds old, checked in the adapter. `roles` are the roles the product knows, because the identity service does not see those of `tenancy.membership`. The last factor is refused where a role needs one, and so is the last credential of any kind (`last_factor`). After the removal the factors are read again: if two removals met and none is left, the person is asked to set one up at the next sign-in. The person's other sessions end.
- **Recovery codes are not built.** IPB-02-02 lists passkey, TOTP and hardware key as second factors. A recovery code is none of them, so the API would refuse a person who signed in with one. This is a question for the owner (#340).
- `listSessions`: `{ id, clients, startedAt, lastActiveAt }[]`, without the IP address.
- `revokeSession(claims, sessionId)`: the session must be this person's. The revocation is recorded first, so the API refuses its tokens even if the identity service fails.
- `signInHistory(claims, { days })`: 1 to 30 days, `{ at, outcome, client }[]`, at most 200. It needs `applyRealm({ signInEventDays })`, off by default: the realm then keeps three kinds of event (sign-in, failed sign-in, sign-out) for that many days, and the admin client may read them. The identity service stores the IP address with each event; the guide says so. The product logs each read.

Zitadel refuses these as `unsupported`.

## 3. Proving a contact point (PR-EQ-012)

- `ContactVerification` in `connectors`, over the existing code store: `start({ tenantId, principalId, session, channel, address, locale? })` and `confirm({ …, challengeId, code })` → `{ channel, address, verifiedAt }`. For staff and customers.
- The code has a purpose of its own, so it is never a sign-in, step-up or login-change code. It is bound to the person and to `session`. Only its salted hash and the address's hash are kept.
- Two guards count each send, the person's and the address's. Both are apart from the sign-in guard, so failed tries here never lock a person out of signing in.
- The message names its purpose (`CustomerOtpMessage.purpose`, new and optional), so its text can say what the code is for.
- A product with staff only runs `CustomerSignInRetention` for the code rows; the guide says so.

## 4. A second login on one customer account (PR-EQ-013)

Linking is off until `int.identity.customer.second_login.enabled`. Turning it off stops new links only: a linked login keeps leading to its account, or the person would get a second one. Turn it on after every replica runs the new version.

| Condition                                     | How                                                                                                                                                                                             |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Both logins proved afresh in the same session | `startLoginLink` sends one code to each; `confirmLoginLink` needs both, from the active device that started it, by id and key                                                                   |
| Both addresses get a notice                   | `CustomerOtpSender.notice`, after linking and after removal. A sender without it refuses the link at start. A notice that fails does not undo the change; the caller is told (`noticed: false`) |
| Removing needs a fresh step-up                | `startLoginUnlink` sends a code to the login that **stays**; `confirmLoginUnlink` needs it within 300 seconds, on the same device. A recent sign-in is not enough                               |
| The last login cannot be removed              | Refused (`last_login`)                                                                                                                                                                          |
| Staff can never link                          | The calls take the verified customer claims. A staff token has no device, and claims with `act` are refused                                                                                     |
| The second login has its own account          | Refused (`login_taken`), said only after its code was proved; nothing is merged                                                                                                                 |

- Migration `connectors` 0019: `customer_second_login (tenant_id, login_hash, user_id, channel, hint, linked_at, confirmed_at)`, forced RLS, one row per login and per account. The hash of a phone number can be guessed, so it is CONFIDENTIAL. A row goes when its login is removed or the account closes, and by nothing else.
- **No lock is held over a call to the identity service** (changed while building, R1-D-557). A new row is pending until the service says that the login has no account; a sign-in that meets a pending row is asked to try again.
- **Every sign-in checks last** that the login its code went to still leads to the account, so a code asked for before a removal is worthless after it.
- **Existing methods look at which login is named.** `confirmLoginChange` for the second login changes the row and leaves the first alone. `retireLogin` for the second login removes that login only and leaves the account open.
- **Removing the first login** moves the account to the second and then deletes the row. A row whose login is the account's own means that this stopped half-way; the next call finishes it.
- **The code says what it is for.** Linking uses its own purpose and text ("to add this number to an account"), so that nobody reads it out as a sign-in code.
- Removing a login signs the other devices out.
- Zitadel refuses linking: an account there is enrolled for one channel.
- **What remains:** whoever holds one login and a signed-in device can remove the other one. The notice to both addresses is how the person learns of it.
- **An empty account blocks linking.** Asking for a code creates an account before anything is proved, so a typed number can have one that nobody ever used. It counts as an account of its own until the owner says otherwise (#340).

## 5. A tenant's client secret, straight into SECRETS (PR-EQ-025 (3))

- `SecretHandover` in `connectors`, with a table for tickets (migration 0018, forced RLS): `invite(ctx, { alias })` makes a ticket for one use, valid 15 minutes, of which only the hash is kept. `accept(ticket, value)` claims it in one statement, writes the value to SECRETS and answers only the reference.
- **A new path for each ticket**, with tenant, alias and ticket in it. So a second hand-over never changes the secret behind a reference that a checker approved.
- `upsertIdentityProvider` refuses a hand-over reference whose tenant or alias is not that of the provider being saved.
- Nothing reads the value back, and it is never logged, in an error, an audit entry or an event. At most 4,096 printable characters.
- The product mounts one route that takes no other field. The value still passes through the product's process, because a browser cannot write to a vault without a credential. The guide says so.

## 6. Pull requests, in this order

1. §1. 2. §2. 3. §3 and §5. 4. §4, alone. One release after the four. Each has unit and contract tests, the pinned Keycloak included, plus guide, threat model and decision.

## 7. The second reader's findings

Sixteen, on 23 December 2026. All are taken into the text above, except two that are the owner's to decide and are asked in OWNER-QUESTIONS #340: recovery codes, and whether an account that nobody ever signed in to blocks linking.
