# R1 — FinbyxCl's requests since 11 December: triage (plan)

**Status:** §1 to §5 **approved by the owner with one change, 15 Dec 2026 (question #281, R1-D-452):** the 14c OpenPGP request
(item 4) moves to the after-pilot list, since FinbyxCl uploads every CIC file by hand for the pilot and its direct SFTP
is off. Proposed 15 Dec 2026 (fifty-ninth session, R1-D-451). **§6 proposed 15 Dec 2026 (sixty-first session, R1-D-470, owner question #296): waits for the owner; nothing built from it.** Asked by the owner on 15 Dec 2026 (R1-D-447): read every PR-FBX row filed since
11 Dec not yet built, mark the ones already covered as done, and sort the rest into pre-pilot and after-pilot, with a
one-line reason each; PR-FBX-906, 976, 977 and the 14c requests for PGP and the WD/LD file format first; PR-FBX-94 after
the pilot.

**Read:** FinbyxCl's `docs/platform-requests.md` on its default branch, and the 14c specification on its open branch
`claude/phase-14c-spec` (`docs/specs/phase-14c-credit-bureau-submissions.md` §12.3, `docs/phases/phase-14c-plan.md`),
read-only through the API on 15 Dec 2026. Nothing was cloned or written there. The pilot goes live with LAS (R1-D-424),
so LAS rows count as pre-pilot unless a shim already covers them safely.

**Not found:** PR-FBX-942 is not in FinbyxCl's file (the numbers go from 941 to 943); it is left out until it is filed.

## 1. Already covered: mark done

| Request    | What asked                                                               | Where it already ships                                                                                                                                                           |
| ---------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR-FBX-914 | Payload schemas of the four regulated collateral events                  | `contracts` 1.71.0, `events/collateral-events` (PR-FBX-908, batch 61): `CollateralPledgeCreatedData`, `MarginCallRaisedData`, `CollateralInvokedData`, `CollateralReleasedData`  |
| PR-FBX-941 | Request and answer schemas of the eligibility-quote and cure-intent APIs | `contracts` 1.71.0: `EligibilityQuoteRequest`/`Response`, `CureIntentRequest`/`Response`, `collateralOpenApi()` (PR-FBX-908)                                                     |
| PR-FBX-915 | Pledge closure, lien revocation and invocation with references           | `contracts` 1.71.0 and `connectors` 1.46.x: `PLEDGE_DEP` (closure, invocation, holdings statement) and `LIEN_RTA` (revocation, invocation by redemption, statement) (PR-FBX-909) |
| PR-FBX-937 | One `LimitBreached` schema for breaches and limit cases                  | `contracts` (PR-FBX-86): `LimitBreachedData` with §6.22's `limit_type` list (REGULATORY, BOARD, LE, LCR and the rest), episodes OPEN to CURED, `run_ref`; the payload stays open |
| PR-FBX-946 | `limit_type` LCR and HQLA_STRESS with the draft's reference              | The same schema: both types are in `LIMIT_TYPES`; the draft intimation's reference rides in the open payload (a named field would be an Ecosystem §6.22 change)                  |
| PR-FBX-93  | A `ps_<epoch>_<HMAC>` builder with a KMS-held key and its rotation       | `tenancy` `FeedPseudonyms` (PR-FBX-90, batch 63, #588): the KMS-held per-tenant feed key with epochs, matching `contracts`' `RISK_PSEUDONYM`                                     |

## 2. Pre-pilot

In the order proposed. Each gets a short plan of its own where §3 says so; small ones go in batches of up to five.

| #   | Request                   | Package                              | One-line reason                                                                                                                                          |
| --- | ------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | PR-FBX-906                | `testing`, `fakes`                   | Blocks the borrower portal's sign-in routes and DPoP round trip; a product cannot build either under IPB-12-05. Moves `connectors`' test-only pieces out |
| 2   | PR-FBX-976                | `ui`                                 | The shell's navigation variants, `Tooltip` and density tokens are needed for the design Step 0; Finbyx's local copies would fork the shell               |
| 3   | PR-FBX-977                | `ui` (tokens)                        | Hindi text needs Noto Sans Devanagari in the token font stacks; a small token change                                                                     |
| 4   | 14c: WD/LD Annex I and II | `returns-packs`, `returns-kernel`    | The monthly wilful and large defaulter files to the four CICs (RR8.4) have no pack or writer                                                             |
| 5   | PR-FBX-907                | `contracts`, `tenancy`               | A wrong role must answer 403, not 409 (the owner's answer of 10 Dec); a catalogue code and its use in approvals                                          |
| 6   | PR-FBX-916                | `contracts`                          | `NOCIssued` follows `CollateralReleased` on every closed LAS loan; one schema                                                                            |
| 7   | PR-FBX-921                | `contracts`                          | `ReconciliationBreakRaised` goes on the risk feed (accepted pre-pilot with PR-FBX-911); one schema                                                       |
| 8   | PR-FBX-920                | `tenancy`                            | Every CloudEvent needs the entity's `reid`; the shim puts the legal entity id there, which LawDocsComply cannot resolve                                  |
| 9   | PR-FBX-928                | `contracts`, `connectors`, `fakes`   | LAS's daily reconciliation needs the pledgee-side statement of every pledge and lien; an addition to the ports of PR-FBX-909                             |
| 10  | PR-FBX-961                | `regcalc`                            | ALM rate sensitivity needs a falling shock and the duration gap (ALM paras 45, 46, 52); the shim's linear negation is approximate                        |
| 11  | PR-FBX-92                 | `contracts`, `connectors` (`aa-fiu`) | The AA's identity, the signed consent artefact and the FIP signature's verification are records the AA Directions ask for (paras 17, 24)                 |
| 12  | PR-FBX-945                | `contracts`, `tenancy`               | Least privilege for annex G's teams: today every screen maps to the six `ORG_*` roles. A plan first (a roles change touches every product)               |

## 3. After the pilot

| Request     | Package                         | One-line reason                                                                                                                                                                 |
| ----------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR-FBX-94   | `tenancy`, `connectors`         | The owner's decision (13 Dec): after batches 64 and 65; the GRC pull is served only below production meanwhile                                                                  |
| PR-FBX-940  | `identity`, `contracts`         | The same mechanism as PR-FBX-94, built once with it; Udofin's LAS calls stay below production meanwhile                                                                         |
| PR-FBX-917  | `contracts`, `connectors` (KMS) | BYOK through cross-account grants is large and needs accounts; the pilot uses the platform-managed tenant key                                                                   |
| PR-FBX-918  | `export`, `contracts`           | Only matters once a tenant key can be revoked (PR-FBX-917); Finbyx gates `run` itself meanwhile                                                                                 |
| PR-FBX-919  | `tenancy`, `export`, `consent`  | No tenant purge exists (#910); the hold matters at a tenant's exit, not in the pilot                                                                                            |
| PR-FBX-922  | `workflow`                      | The Work Inbox task shim records owner and status adequately                                                                                                                    |
| PR-FBX-929  | `export`                        | Finbyx's own submission tables already keep the hash, versions and upload record                                                                                                |
| PR-FBX-930  | `contracts`, `connectors`       | A corporate action shows as a reconciliation break meanwhile, which is safe; no provider is named (#925)                                                                        |
| PR-FBX-931  | `connectors`                    | The BSE scrip code is keyed under maker-checker meanwhile                                                                                                                       |
| PR-FBX-932  | `workflow`                      | A scheduler is a new subsystem; the 24-hour timer behind its switch works for the pilot                                                                                         |
| PR-FBX-943  | `ui`                            | Three fixed LTV bands on the form, longer grids by the API                                                                                                                      |
| PR-FBX-944  | `ui`                            | A typed SHA-256 field works; a browser-hashing field is convenience                                                                                                             |
| 14c OpenPGP | `crypto` or `connectors`        | Owner, 15 Dec 2026 (R1-D-452): CIC files are uploaded by hand for the pilot and direct SFTP is off; the C-item and the OpenPGP.js licence (LGPL-3.0) wait until after the pilot |

## 4. Decisions for the owner (question #281)

1. **Approve the triage** in §1 to §3, the done rows marked in `docs/platform-requests.md`. Default: as proposed.
2. **Order:** §2 in the order shown, small ones batched (906; 976 and 977; 907, 916, 921; 920, 928; 961; 92). 945 gets a
   plan of its own first.
3. **WD/LD (item 5):** the Annex I and II layouts are taken from RBI's Master Direction on wilful and large defaulters,
   read at build time from `rbi.org.in`, as a `returns-packs` pack and a `returns-kernel` writer, `unproven` until a CIC
   accepts a test file. Default: yes.
4. **OpenPGP is a cryptography choice (locked list). Answered 15 Dec 2026 (R1-D-452): after the pilot; nothing built.** Proposed C-item: **encrypt only**, to a tenant's public
   key held by reference (never a private key on the platform), OpenPGP v4 keys and messages (RFC 4880, the form CICs'
   GnuPG accepts), AES-256 with an RSA-3072-or-larger or Curve25519 recipient key, a fingerprint pinned per CIC channel,
   no compression of CONFIDENTIAL data; signing and decryption are not offered. The library would be OpenPGP.js
   (`openpgp`), which is LGPL-3.0: not on the licence list, so it needs a narrow exception like #53's for
   libvips, or a different library is named. Default: **nothing built until the owner approves the C-item and the library**; Finbyx keeps the manual
   channel unencrypted (its Q2).
5. **Not triaged here:** the other three 14c items in FinbyxCl's draft §12.3 (an MFI pack, the five bureau event
   schemas, SFTP key types other than Ed25519) are not filed yet; they are triaged when FinbyxCl files them.

## 5. Exit

The owner answers #281; each approved item then goes as a normal PR on its own branch, with its threat-model, guide and
STATUS entries, released in its own version PR.

## 6. Update: FinbyxCl's requests filed after this triage (proposed 15 Dec 2026, owner question #296)

**Asked by the owner on 15 Dec 2026 (evening):** read every PR-FBX row in FinbyxCl's `docs/platform-requests.md` filed
since this triage (#606) and add each as pre-pilot or after-pilot with a one-line reason; nothing is built from them
until the owner approves. **Read** on FinbyxCl's default branch, read-only through the API, on 15 Dec 2026. Five rows
are new (PR-FBX-978 to 982, all 15 Dec). **Missed by #606:** PR-FBX-95 (filed 12 Dec, in the file when #606 read it)
was not triaged; it is added here.

**Already shipped:** PR-FBX-980 part (1), `ReconciliationBreakRaised`, is in `contracts` 1.75.0 (PR-FBX-921, #614);
FinbyxCl can switch from its local copy. PR-FBX-980 part (4), the pseudonym key for counterparty references, may be met
by `tenancy`'s `FeedPseudonyms` (PR-FBX-90, guide §7hq); to confirm with FinbyxCl.

### 6.1 Pre-pilot (after item 12, in this order)

| #   | Request    | Package                                                     | One-line reason                                                                                                                                                                                                            |
| --- | ---------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 13  | PR-FBX-978 | `contracts` (`collateral`), `connectors` (pledge and price) | LAS goes live in the pilot and its bridge to the ports is unwired and in memory: a closure's release reference, one date's price file, holdings per loan, one provider reference and a margin call due at once (CF 106(1)) |

### 6.2 After the pilot

| Request    | Package                     | One-line reason                                                                                                                                                                              |
| ---------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR-FBX-981 | `contracts` (`collateral`)  | The shim sends §6.5's `freeze` flag with the last valued figures and their date, which a consumer can read; a nullable value changes Ecosystem Spec §6.5 and is the owner's; part (5) of 978 |
| PR-FBX-982 | `contracts` (`risk`)        | The risk feed to LawDocsComply is not on the pilot's path and the shim keeps RK2.4's bands locally; RK2.4's bands would come as a named `band_scheme`, a minor                               |
| PR-FBX-980 | `contracts` (`risk` events) | (2), (3) and (5) stay local without sending anything wrong; (1) is shipped and (4) may be; the entity in the snapshot key and a feed envelope form come together after the pilot             |
| PR-FBX-979 | `export`                    | The read-only chain shim is safe; (1), an incremental run by a worker under a standing approval, is an approval-policy change (locked list) and waits for the owner                          |
| PR-FBX-95  | `crypto`, `export`          | Version 4 UUIDs from SHA-256 are already stable; `uuidV5` needs SHA-1, a cryptography choice for a C-item, and a shared OSCAL builder is large                                               |

### 6.3 Decisions for the owner (question #296)

1. **Approve §6.1 and §6.2.** Default: as proposed; nothing is built until the owner answers.
2. **PR-FBX-978 (7):** a `MarginCallRaised` due at once as a `due_immediately` flag with the cure deadline equal to the
   call time allowed, in a `contracts` minor. Default: the flag (additive; the existing check stays for calls with days).
3. **PR-FBX-981:** if brought forward, an optional `status` (`VALUED`, `FROZEN`, `NO_COLLATERAL`) in a minor rather than
   nullable values, which §6.5 does not allow. Default: after the pilot; FinbyxCl's shim stays.
4. **PR-FBX-979 (1)** and **PR-FBX-95 (1)** are locked-list items (approval policy; SHA-1 for a C-item): nothing is
   built without a fresh yes.

## 7. Survey of 22 Dec 2026: open requests not yet built (owner question #325, R1-D-528)

**Asked by the owner on 22 Dec 2026, 14:35 IST (queue item 3):** survey FinbyxCl's `docs/platform-requests.md` for
open PR-FBX requests not yet built, rank them with pilot blockers first, plan the top three as owner questions with
sizes, and build any whose default is safe. **Read:** FinbyxCl's default branch at `43f8619` (22 Dec 2026, 14:05 IST),
read-only. The rows filed since §6 (PR-FBX-983 to 1000 and 101) were checked against the platform's code, STATUS and
DECISIONS; so were the four October and November rows with no platform record.

**Already met (not every row is marked yet):** PR-FBX-88 (`CapitalRatioComputedData`, `contracts`), 988 (`ui` 1.15.x,
R1-D-480), 989 (`IdentityPort.displayNameOf`, R1-D-492), 991 and 992 (`ui` 1.10 and 1.11.1), 993 (`ui` 1.13.0), 998
(`connectors` 1.54.0), 999 (`crypto` 1.21.0), 101 (`returns-packs` 1.3.0), and PR-FBX-15 parts (1) to (5). **Partly
met:** PR-FBX-983. `primary-tint` and `Field`'s `inputMode` exist; `panel`, `primary-fill`, `border-control` and a
prefix slot do not.

**No pilot blocker is open.** No open row is marked pre-pilot by the owner. PR-FBX-985, 986 and 983 follow the
design system (PR-FBX-988, pre-pilot priority 1), and PR-FBX-984 is a defect that a shim covers.

### 7.1 Ranked

| Rank | Request           | Package                                           | Size   | Default                                                                                                                              | State                                                                                                          |
| ---- | ----------------- | ------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| 1    | PR-FBX-984        | `config` minor                                    | S      | An event's `traceid` is derived from a non-W3C trace ID (first 32 hex of SHA-256 over `trace:<id>`); the ledger keeps the ID as sent | Built; its PR waits for #326                                                                                   |
| 2    | PR-FBX-985        | `ui` minor                                        | S      | `NavPage.section`; `PageTabs` renders one labelled list per run of pages                                                             | Built; its PR waits for #326                                                                                   |
| 3    | PR-FBX-986        | `ui` minor                                        | XS     | `WorkspaceSwitcher labelVisible`, off by default, read once                                                                          | Built; its PR waits for #326                                                                                   |
| 4    | PR-FBX-983        | `ui` minor                                        | S      | The three tokens with the handoff's light and dark values, and a `prefix` slot on `Field`                                            | Next; values from FinbyxCl's handoff file                                                                      |
| 5    | PR-FBX-1000       | `ui` minor                                        | M      | A client filter over server-rendered rows, a polite count, and a plain GET form without script                                       | Plan first                                                                                                     |
| 6    | PR-FBX-987        | `config` minor                                    | M      | **Locked list (maker-checker policy):** a key naming who may check it. Nothing is built without the owner's yes                      | Owner question #325 (2)                                                                                        |
| 7    | PR-FBX-47         | `contracts` minor                                 | M to L | A `RouteContract`, an OpenAPI 3.1 generator from Zod 4's `toJSONSchema`, and a drift check (IPB-10-02)                               | Plan first; FinbyxCl's shim covers it                                                                          |
| 8    | PR-FBX-16, 17, 18 | `rules`, `tenancy`/`workflow`, new reference data | L each | Rule layers; an `executeAt` on approvals and a workflow designer; national reference data                                            | After the pilot. 17 (1) is partly met by effective-dated settings (PR-FBX-15 part (2)). 18 needs data licences |

**After the pilot, unchanged** (§3, §6.2, R1-D-451, #296): PR-FBX-94 and 940, 917, 918, 919, 922, 929 to 932, 943,
944, 979 to 982 and 95.

### 7.2 Decisions for the owner (question #325)

1. **Ranking and the three built.** Default: as above, with 984, 985 and 986 built as minors. They are released once
   the `containers` check passes again (CVE-2026-149235 in the Keycloak base, owner question #326). Reverse:
   each is additive (a new export, an optional field, an optional prop), so a later minor can change it.
2. **PR-FBX-987** is on the locked list (approval and maker-checker policy). Default: not built. FinbyxCl's keys keep
   the platform's R2 rule (any checker other than the maker).
3. **PR-FBX-983's token values** come from FinbyxCl's design handoff, not the spec. Default: build them with the
   handoff's values, each checked against the contrast pairs the theme already tests.

### 7.3 Plan: search as the person types (PR-FBX-1000 and PR-FBX-1002, one `ui` minor)

**Approved to build without a stop** by the owner on 23 Dec 2026, 00:30 IST (R1-D-535), as long as it is additive and
opt-in: two new components and one new check; nothing that exists changes its markup or behaviour.

**Two uses, one search field.** Both are a `GET` form with one search field, no button when script runs, and the URL as
the state. They differ in who filters:

| Component       | Who filters                                    | What leaves the browser                                          |
| --------------- | ---------------------------------------------- | ---------------------------------------------------------------- |
| `TypeAheadList` | The browser, over rows the server already sent | Nothing until Enter                                              |
| `FilterBar`     | The server, from the URL                       | The query, after each pause, once the product wires a navigation |

**Interfaces.**

- `TypeAheadList` (server component): `id`, `action`, `label`, `name` (default `q`), `hint`, `value`, `idle` (`hide` or
  `show` the rows while the field is empty; default `hide`), and `items` of `{ id, row, text? }`. `row` is a `ListRow`'s
  props, so every row is a whole block; `text` is what is searched (default: the title and description).
- `FilterBar` (server component): `id`, `action`, `query` (the page's current query), `search` (`name`, `label`, `hint`)
  and `rows` of `{ key, label, options }`, and `count` (the size of the filtered list, announced politely).
- `FilterBarNavigate` (client): `id` and `navigate(href)`. A function cannot cross from a server component, and `ui` has no
  Next.js dependency, so the product writes a three-line client component that passes `router.replace`. Without it, the
  bar still works on Enter.
- `listQuery(raw)` in `@infrabyx/ui/search`: the query a server may use, or `undefined` when it is empty, too long or a
  protected identifier.

**Protected identifiers.** The check is TopSearch's (`searchRefusal`, R1-D-497), with three additions that searching as
the person types needs:

1. **Cleared:** at once for a PAN or a paste, on Enter, on leaving the field, and after a 1.5 s pause for typed digits. A
   run of twelve digits is not cleared on the twelfth key, because 14-digit loan account numbers pass through it.
2. **Never sent in part:** a pause in the middle of an Aadhaar number would send its first digits. So text with a run of five
   or more digits, or the first six characters of a PAN, is not sent by a pause. The field says "Press Enter to search",
   and Enter runs the full check. After a refusal, further digits are held the same way.
3. **Without script:** the field has a `pattern`, so the browser itself refuses to submit 12 to 19 digits or a PAN. The
   server component never repeats a refused value in the field or in a chip's link.

`searchRefusal` also reads digits of the Indian scripts, so an identifier typed on a Hindi keyboard is refused
everywhere the check runs.

**Chips.** Each filter is a labelled group of links: "All" and each value, the chosen one with `aria-current="true"`, a
tick and a filled look. A link keeps the other filters and the search, and drops `page` and `cursor`. No drop-downs.

**Tests.** Unit: the link builder, `listQuery`, the partial check, the markup. Browser: each identifier class typed key by
key, pasted, submitted and left in the field, with every request and URL recorded; a pause mid-number; the count
announced; the chips; without script; 360 and 1280 px without sideways scroll, targets of 44 px, and axe in light and
dark. **Exit:** screenshots at 360 and 1280 px in the PR; the guide section; FinbyxCl's shims named for removal.
