# R1 plan: C1, security headers for the browser and the API

Order of the owner of 29 December 2026 (R1-D-722). IPB-02-21, IPB-02-41, IPB-02-47, IPB-04 §04.7, IPB-10-11. Status: built in one pull request.

## 1. What is there

The three reference apps with pages each hold the same list, and the reference API holds one of its own. The products copied them. None of the four sends HSTS, `Cross-Origin-Opener-Policy` or `Cross-Origin-Resource-Policy`, which IPB-02-47 names. No test compares an app with the Standard.

## 2. What is built

One new entry of an existing package: `@infrabyx/config/security-headers`. It needs no framework, so it works in a Next.js proxy, in Express and in NestJS.

| Function                        | What it does                                                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `pageSecurity(options)`         | One call for each request of a page: a fresh nonce, the policy, the headers for the request that Next reads, and those for the answer |
| `apiSecurityHeaders(options)`   | The headers of an API as a middleware for Express and NestJS; `apiHeaders(options)` gives them as a list                              |
| `checkSecurityHeaders(options)` | The test every product can run against its started app: pages, API paths, a nonce that is new each time, and scripts that carry it    |

- **The policy is closed.** A product opens single origins for pictures, connections, frames, forms, styles, fonts and the pages that may frame it. Each must be a full `https:` origin; `wss:` is allowed for connections. `*`, `http:`, `'unsafe-inline'` and `'unsafe-eval'` are refused when the function is called.
- **There is no list for scripts.** With `'strict-dynamic'` a browser ignores it. A foreign script needs the nonce.
- **HSTS must be chosen; there is no default:** `preload` for our own domains (IPB-02-21), `host` for the domain of a customer, `off` for a local start. `preload` covers every name below the domain and is slow to undo, so it must never go out on a customer's domain.
- **A signed-in app** (`kind: "app"`) is never indexed and never cached. **A public site** (`kind: "public"`) is indexed unless the caller says no.

## 3. What is not built

No list of a provider's origins: a product writes them where it uses the provider. No receiver for the browser's reports: `reportTo` names one, and a product that has none leaves it out. No change of the edge or of a cloud module.

## 4. Tests

Unit tests for each header, each refusal and each fault that the check finds. The end-to-end tests of the three apps with pages run the check on real answers, a redirect and a missing page among them. The API's test runs it on the started application.

## 5. Rollback and swap

No migration, no setting. A product changes nothing until it calls the functions. Nobody has to swap working code before its first go-live.
