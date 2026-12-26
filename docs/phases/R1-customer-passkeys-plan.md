# Plan: passkeys and a second factor for customers (PR-LD-12, PR-LD-28)

**Status: approved for building, switched off (owner, 24 December 2026, #354, R1-D-618 (3) and (5); and 25 December 2026, B4, R1-D-636).** Turning
it on needs the owner's separate yes, for each product.

## Why

- IPB-02-01 makes passkeys the default sign-in for all users. Customers have one-time codes only. A code can be talked out of a person or read
  from a stolen SIM; a passkey cannot.
- IPB-02-02 asks for a second factor for `ORG_OWNER`, `ORG_ADMIN` and `ORG_CHECKER`: a passkey, an authenticator app or a hardware key, never a
  code by SMS. Without it no company workspace can open to customers.

## What a customer can do

1. **Add a passkey or an authenticator app.** The first one needs a code to the person's address that is at most five minutes old; every further
   one needs a factor the person already has. Somebody who can only read the codes can therefore not add a factor to an account that has one.
2. **Keep a recovery code,** shown once, when the first factor is added. A new one can be made with a fresh factor. One code, not a list: it removes
   every factor, so a second one would never be used.
3. **Sign in with the passkey,** without typing an address, or with a code as today.
4. **Confirm a step** with either factor when the product asks for it, for a role or for an action.
5. **See and remove factors,** after a fresh one. Every change is told to the person at every address of the account, and signs the other devices out.
6. **Change a login or the email address** only after a fresh factor, once the account has one. Else the codes alone could lead the account, and the
   notices about its factors, to somebody else.

## Losing the last factor

The code to the address still signs the person in, but gives no second factor. There are two ways back. Neither is open to a stranger who can only
read the codes, and support staff have no part in either:

1. **The recovery code,** with a fresh code to the address. All factors are removed, the other devices are signed out, and the person adds a new
   factor at once.
2. **A colleague.** The person asks; somebody of the same organisation whom the product allows to (an owner or administrator), with a fresh factor of
   their own, confirms; then the person waits 24 hours and finishes with a fresh code. The person is told at every address at each step. A factor of
   the account, used once in that time, ends the request: then it is not lost. PostgreSQL itself refuses a shorter wait and one's own confirmation.

Only the device that asked can finish a request. After either way, only the same device may add the first factor or move the login, for seven days. Else whoever reads the codes could be quicker.

No call lets staff remove a factor or shorten a wait: each of these calls acts for the customer whose device signed it. There is one exception for the confirmation.
Somebody alone in an organisation, without the recovery code, is confirmed by two people of the platform: OWNER-QUESTIONS #362, R1-D-661.

## How it works

- **Keycloak checks passkeys and app codes, not the platform.** The customer realm signs in without Keycloak's pages (direct grant). The step
  `ipb-customer-otp` learns further answers, each for the platform's own confidential client only, and uses Keycloak's own WebAuthn, TOTP and
  recovery-code providers. No new library and no cryptography of ours.
- **[ASSUMED – owner review] The platform makes the challenge** of a passkey, from random bytes, and keeps it as it keeps a code: used once, five minutes,
  bound to the tenant, the purpose, the account and the device key. The plan of 24 December let the extension make it. An answer is checked only with
  the platform's client secret either way, and one store of open challenges is simpler to get right than two.
- **The token stays bound to the device key** (DPoP), as after a code.
- **Fixed rules:** user verification is required; the site name (`rpId`) and the allowed origins come from the realm, never from the request; at most
  ten passkeys and two apps for an account.
- **Nobody learns whether an account exists:** the challenge of a sign-in by passkey names no account, and every refusal is the same.
- **One account per tenant:** a passkey of tenant A never opens tenant B.
- **The levels** are `otp` < `app` < `passkey`, kept with the device session with the time. A product may ask for one before a sensitive action.
- **MFA is a code and a factor,** both proved on the same session, the factor within twelve hours (a setting, 1 to 12). A sign-in by passkey alone
  does not count as MFA, as #354 says; the person who needs it types a code as well. Whether that should change is OWNER-QUESTIONS #361.
- **[ASSUMED – owner review] Zitadel** refuses these calls (`unsupported`), as it does the second login. The plan of 24 December wanted the same cases on
  both. Zitadel's passkeys need an account named first, which our sign-in by passkey does not, and no product runs customers on it.
- **No screens here.** Each product has its own customer pages; the guide gives the few lines of browser code.

## Tests

On a running Keycloak, with a software key: sign-in; a wrong origin, site name, challenge, tenant, account or signature refused; a copied counter
refused; no user verification refused; the app's code taken once; both ways back, with what a stranger would try. On the same Keycloak in Chromium, with
a virtual authenticator: add, show, sign in. The rules with a clock that the test moves: every fresh proof, every limit, answers at the same moment, a
passkey removed during the sign-in. The store on PostgreSQL, with two tenants and with what its triggers refuse. A second reader before the merge.
English, Hindi and axe belong to the products' own pages.
