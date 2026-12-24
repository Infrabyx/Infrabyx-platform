# Plan: passkeys for customers (PR-LD-12)

**Status: plan only, no code (24 December 2026). It waits for the owner's answer to #354**, because it changes how a customer proves who they
are and adds a step to the platform's Keycloak extension.

## Why

IPB-02-01 makes passkeys the default sign-in for all users. Staff and company sign-in have them; customer sign-in has one-time codes only. A
code can be talked out of a person or read from a stolen SIM; a passkey cannot.

## What a customer sees

1. After a sign-in by code: "Use a passkey next time?", never forced. Adding one asks for a code that is at most five minutes old.
2. Next time the browser offers the passkey in the sign-in field; a person without one types the address and gets a code, as today.
3. The account page lists the passkeys with the day they were added and last used; each can be removed after a fresh code or passkey.
4. The person gets a message for each passkey added or removed, at every verified address.

## How it works

- **Keycloak checks the passkey, not the platform.** The customer realm signs in without Keycloak's pages (direct grant). The extension
  `ipb-customer-otp` gets a second step that gives out a challenge and checks the answer with Keycloak's own WebAuthn code. No new library and
  no cryptography of ours. `CustomerIdentityPort` gets `startPasskeySignIn`, `signInWithPasskey`, `startAddPasskey`, `addPasskey`,
  `listPasskeys` and `removePasskey`.
- **The token stays bound to the device key** (DPoP), as after a code.
- **Fixed rules:** user verification required; the challenge is used once, lives five minutes and belongs to the realm, the tenant and the
  device key; the site name (`rpId`) and the allowed origins come from the realm, never from the request; at most ten passkeys for an account.
- **Nobody learns whether an account exists:** the challenge is the same for every address, and the passkey itself names the account.
- **One account per tenant:** the passkey belongs to the account of one tenant. A passkey of tenant A never opens tenant B.
- **Losing every passkey** is no problem: the code still works. So a passkey makes sign-in easier and safer to use, but the account is still as
  strong as its address until the person can switch codes off, which is not in this plan.
- **Zitadel** (the second adapter) has passkeys of its own; its contract case runs the same tests.

## What needs the owner (#354)

1. Add the step to the platform's Keycloak extension. For #343 the owner said "No Keycloak extension"; that was about notices to staff. The
   other way is Keycloak's own pages, which a customer would be sent to and back from.
2. How strong a passkey counts. **Recommended:** a new level `passkey` above `otp`, so that a product may ask for it before a sensitive
   action, and a passkey always satisfies a request for a code. It does not count as MFA under IPB-02-02.
3. Off until a product turns it on.

## Tests

Contract cases on both adapters: sign-in; a wrong origin, site name, tenant, device key or an old challenge refused; a repeated answer
refused; a copied counter refused; no user verification refused; removal ends the sign-in by that passkey; no difference for an unknown
address. In a browser with a virtual authenticator, English and Hindi, with axe.
