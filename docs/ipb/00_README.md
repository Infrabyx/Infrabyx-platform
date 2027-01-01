# Infrabyx Platform Baseline Standard (IPB) v1.4

**Version:** v1.4 of 1 January 2027 (changes: §8) · **Prepared:** 26 October 2026 · **Owner:** Company Secretary, Infrabyx Group · **Status:** Binding for every Infrabyx product build-prompt pack · **Companions:** Infrabyx Ecosystem Integration Specification v1.2 · LawDocs Build Prompt Pack v1.1 · LawDocsComply Build Prompt Pack v1.3 · Equator Build Prompt Pack v3.2 · Finbyx Master Prompt v1.6 · Udofin Master Prompt v1.3 · Infrabyx Operations Hub Master Prompt v1.1

A reference to "IPB v1.0" in a product pack means the current 1.x version of this standard.

---

## 1. What this pack is

The IPB is the shared baseline that all six Infrabyx products inherit by reference. It was created on 25–26 October 2026 after a 34-criteria audit of the seven existing build-prompt documents found the same cross-cutting needs specified six different ways (or not at all): the public website and super-admin Studio, the AI gateway and Vidhi AI, accessibility, the settings tree and "i" help system, the vendor assurance room, legal policies, engineering governance, the API standard, environment and seed files, security and certification mapping, and the 2028–2030 technology watchlist.

Each product pack now carries one paragraph (its "IPB adoption clause") instead of repeating these specifications, and records only what it does differently. The result: one place to improve a shared capability, and every product gets it.

**Precedence on conflict:** product master prompt → **IPB** → Ecosystem Integration Specification (prevails for cross-product contracts) → product phase files → product appendices. A product may tighten an IPB rule, never loosen it. Any deviation is recorded in the product's decision log as `IPB-DEV-nn` with the reason and an owner.

## 2. Files

| File | Contents | Words (approx.) |
|---|---|---|
| `00_README.md` | This guide, adoption clause, decisions, version table | — |
| `IPB-01_Reference_Stack_and_Portability.md` | Locked stack (Node 24.22.3 *(v1.1, PR-055)*, Next.js 16, NestJS 11 modular monolith, PostgreSQL-only, Temporal, Redis, Keycloak, Cerbos, GoRules), monorepo layout, 42 + 32 port catalogue with ≥2 adapters each, `provider_routing`, database and object-storage portability, containers/Helm/Terraform per cloud, Supabase non-prod rules, exit as a design property | 12,800 |
| `IPB-02_Security_Baseline_and_Certification_Map.md` | Control library mapped to CERT-In, ISO 27001/27701/42001/22301, SOC 2, PCI DSS v4.0.1 SAQ A, DPDP Act + Rules, RBI outsourcing/IT directions, SEBI CSCRF, OWASP ASVS 5.0 / LLM / Agentic; identity, isolation, data protection, secrets, supply chain, uploads, logging, incident response, backup/DR, vulnerability management, AI security, "cannot be demolished" list, threat model and red-team templates | 11,200 |
| `IPB-03_AI_Gateway_and_Vidhi_AI_Kernel.md` | Provider-neutral AI gateway (Anthropic, Bedrock India, OpenAI/Azure, Gemini, Grok, Sarvam/Bhashini, self-hosted; image generation; speech), model registry, data-class routing, guardrails, evals, BYOK; the Vidhi AI kernel: skills, missions, scheduled tasks, autonomy L0–L4, locked human-approval list, MCP server/client, calendar/workspace actions, knowledge notebooks, per-product capability floor | 10,100 |
| `IPB-04_Public_Website_and_Super_Admin_Studio.md` | Headless CMS, Brand Studio (logo, favicon, colours, display name, brand packs for white-label), Pricing Studio, Blog (toggle, bulk import, user posts), Vlog, Resources library, standard pages incl. About/Team/Investors/Careers/Trust Centre, binding footer, cookie CMP, marketing tooling (tag manager, analytics, pixels, UTM, webhooks), feedback widget, Studio information architecture | 15,800 |
| `IPB-05_Legal_Policy_Templates.md` | Eighteen parameterised, review-ready policy templates (privacy, terms, payment and subscription, refund, cookie, AI use, grievance, acceptable use, retention, accessibility statement, responsible disclosure, user content, resources, marketplace, DPA, SLA, vendor assurance statement, consent texts), product inserts, payment-gateway and search-engine trust checklists | 16,100 |
| `IPB-06_Accessibility_and_Inclusive_Design.md` | WCAG 2.2 A/AA criterion table, IS 17802, GIGW 3.0, EN 301 549; hearing (captions, live captions, visual alerts, ISL), vision (screen readers, contrast, scaling, dyslexia font, TTS), motor/cognitive, low literacy; accessibility settings; CI gates and manual test plan | 11,000 |
| `IPB-07_UX_System_Settings_Tree_and_Help.md` | Design-system rules (minimal, contrast, click budgets, Cmd+K, Work Inbox), per-product visual identity, binding 20-node Settings tree, "i" glossary registry with CI lint and regulatory-reference panel, help centre, tours, tutorial pipeline, What's new | 10,800 |
| `IPB-08_Vendor_Assurance_Room_and_Trust_Centre.md` | Compliance Documents menu for the super admin with cadences (monthly to annual), tenant download room under Settings › Security & trust, evidence packs, auditor grants, public Trust Centre, data model and state machine, OH14.6 as system of record | 9,000 |
| `IPB-09_Engineering_Governance_Release_and_Data_Safety.md` | Branch model incl. Claude Code conventions, required CI checks, per-PR preview environments, environment catalogue, flags and rings, zero-downtime migrations, data-safety gates, change classes, patch SLAs, release notes pipeline, tenant beta programme, Engineering console | 8,400 |
| `IPB-10_API_Integration_and_Event_Standard.md` | `/v1` REST standard, OpenAPI 3.1 / AsyncAPI 3.0, RFC 9457, idempotency, pagination, auth and scopes, Standard Webhooks, webhook designer, connector marketplace, SDKs, MCP exposure rules, CloudEvents alignment, ten proposed Ecosystem events | 8,100 |
| `IPB-11_Environment_and_Seed_Standard.md` | `.env` philosophy and the annotated 196-variable `.env.example`, boot validation, production guard-rails, seed profiles, `SEED_CREDENTIALS.md` template (super admin address from `AUTH_SUPER_ADMIN_EMAIL` *(v1.1, PR-016)*, test personas), password generation rules | 7,000 |
| `IPB-12_Future_Ready_Technology_Watchlist_2028_2030.md` | 46 watch items (identity and crypto, digital identity, payments and DPI, regulation, AI, platform, courts) with triggers, `fut.*` flags, architecture touchpoints; design-now checklist; yearly review ritual | 7,900 |
| `IPB-13_Claude_Artefacts_and_Collaborative_Content.md` | Optional uses of Claude Docs, Slides, Design, interactive tools, Mermaid, dashboards and motion in the build process and in-product | 3,900 |
| `_research/` | R_FutureTech_2028_2030, R_Jupitice_and_ODR_Websites, R_Standards_Quick_Reference (with source URLs) | 9,700 |
| **Total (IPB-01…13)** | | **≈132,000** |

## 3. Adoption clause (paste into every product master prompt, "Stack" or "Standards" section)

> **Infrabyx Platform Baseline Standard (IPB) v1.0 applies.** This product adopts IPB-01 to IPB-13 (`docs/ipb/`) in full. Where this pack and the IPB differ, this pack may only be stricter; any other difference is an `IPB-DEV-nn` entry in the decision log. Runtime is Node.js 24.22.3 (IPB-D-01). All external services sit behind IPB-01 ports with at least two adapters (IPB-D-02). The AI employee is Vidhi AI on the shared kernel (IPB-D-03). The public website, super-admin Studio, blog, resources, cookie consent, footer and standard pages follow IPB-04; policies follow IPB-05; accessibility IPB-06; settings tree and "i" help IPB-07; vendor assurance room IPB-08; engineering governance IPB-09; APIs and events IPB-10; environment and seeds IPB-11 (super admin address from `AUTH_SUPER_ADMIN_EMAIL`; seeds never run in production); future-readiness flags IPB-12. Product-specific additions are listed in the product's "IPB adoption notes" section.

In the repository, commit the IPB pack as `docs/ipb/` and the Ecosystem Specification as `docs/ecosystem/`. Claude Code reads `docs/ipb/00_README.md` in every session before a phase file.

## 4. Decisions recorded for the IPB (25–26 October 2026)

| ID | Decision |
|---|---|
| IPB-D-01 | Node.js 24.22.3 pinned in every product (ADR-0017, 30 Nov 2026; 24.22.1 accepted alongside it until every product has moved) *(v1.1, PR-055)*; 26.12.1 only through a dated ADR after dependency verification (not before Q2 2027) |
| IPB-D-02 | Ports + reference stack: PostgreSQL the only database engine; every cloud/vendor capability behind a port with ≥2 adapters; container-ready; reference production AWS Mumbai with DR Hyderabad; Supabase database-only in non-production |
| IPB-D-03 | One AI employee brand, Vidhi AI, on a shared kernel with product skills and autonomy ceilings; display-name override on white-label plans |
| IPB-D-04 | Seed credentials: generated 24+ character passwords in `SEED_CREDENTIALS.md` per product; a super admin (address from `AUTH_SUPER_ADMIN_EMAIL`, set in each product's private configuration) exists in every product with role `PLT_SUPER_ADMIN` in the platform tenant *(v1.1, PR-016)*; production refuses seeds; first production login forces password change and MFA |
| IPB-D-05 | All products are NestJS modular monoliths (module = schema = bounded context) |
| IPB-D-06 | Multi-provider AI with data-class routing; confidential and regulated classes only to India-resident zero-retention endpoints |
| IPB-D-07 | Payment-gateway neutral; Razorpay reference; hosted checkout only; OH8 is the billing engine of record |
| IPB-D-08 | Every product ships a public website with super-admin CMS, Brand Studio, Pricing Studio, blog, vlog, resources, cookie CMP, standard footer and pages |
| IPB-D-09 | Vendor Assurance Room with cadenced uploads; OH14.6 system of record, product mirrors |
| IPB-D-10 | Shared `brand_pack` object for white-label and multi-brand (resale of Udofin and Finbyx) |
| IPB-D-11 | Distinct visual identity per product within WCAG 2.2 AA contrast guard-rails |
| IPB-D-12 | Operations Hub staff segregated by product scope in addition to legal entity |

## 5. Product version table after this upgrade

| Product | Previous | Current | Archive location |
|---|---|---|---|
| LawDocs | Build Prompt Pack v1.0 (25 Oct 2026) | **v1.1** (26 Oct 2026) | `LawDocs Prompt/_Archive (older versions)/` |
| LawDocsComply | Build Prompt Pack v1.2 (25 Oct 2026) | **v1.3** | `LawDocsComply Prompt/_Archive (older versions)/` |
| Equator Resolution | Build Prompt Pack v3.1 (24 Oct 2026) | **v3.2** | `Equator Prompt/_Archive (older versions)/` |
| Finbyx | Master Prompt + Runbook v1.5 (24 Oct 2026) | **v1.6** | `Finbyx/Earlier versions/` |
| Udofin | Master Prompt + Runbook v1.2 (24 Oct 2026) | **v1.3** | `Udofin/Earlier versions/` |
| Operations Hub | Master Prompt + Runbook v1.0 (24 Oct 2026) | **v1.1** | `Operations Hub/Earlier versions/` |
| Ecosystem Integration Spec | v1.1 (24 Oct 2026) | **v1.2** | `Ecosystem/Earlier versions/` |

## 6. How to use the IPB with Claude Code

1. Commit `docs/ipb/` (this pack) and `docs/ecosystem/` to the product repository in the P00 / Phase 0 session.
2. The product master prompt's adoption clause (§3) is binding; the phase runbook's first session prompt says: *"Read docs/ipb/00_README.md, then IPB-01, IPB-02, IPB-09 and IPB-11 in full before writing the Phase 0 plan."*
3. Each later phase names the IPB files it depends on in its "Binding appendices" line.
4. The IPB is versioned independently (semver). A change to the IPB is proposed as a change request, approved by the owner, and propagated to each product's decision log within ten working days (same rule as the Ecosystem Specification §14).

## 7. Open items common to all products (owner decisions)

| # | Decision | Blocks |
|---|---|---|
| 1 | Investors page: publish for which products, and which documents are gated [COUNSEL on Companies Act / SEBI private-placement wording] | IPB-04 §Investors |
| 2 | White-label resale entity and commercial terms for Udofin and Finbyx brand packs | IPB-04 Brand Studio, IPB-10 WhiteLabelTenantProvisioned |
| 3 | Payroll: in-house engine (OH10) or payroll provider adapter first | OH v1.1 O10 |
| 4 | WhatsApp BSP (Gupshup / JioCX / Meta direct) and Meta business verification entity | IPB-01 WHATSAPP port, OH O16 |
| 5 | Tag management: GTM web container vs server-side tagging vs none | IPB-04 §Marketing |
| 6 | Image-generation provider for marketing (and whether human review is mandatory before publishing synthetic images — recommended yes) | IPB-03 IMAGE_GEN |
| 7 | Intern stipend policy and certificate wording | OH O10 |
| 8 | Which provider adapters to contract first beyond the reference stack (one alternative per Tier-0 port must be live in CI) | IPB-01 §01.3.C |
| 9 | Confirm the Microsoft 365 plan actually held (carried over from every product pack) | IPB-01 WORKSPACE, OH O12 |
| 10 | Approve the eighteen policy templates for counsel review, and the entity particulars to fill them | IPB-05 |

## 8. Change log

### v1.4 (1 January 2027)

A minor version, authorised by the owner's answer of 1 January 2027 (OWNER-QUESTIONS #426). An exception for a regulated lender under a signed master agreement; the words for every other customer stay.

| Request | File and section | Change |
|---|---|---|
| PR-126 | IPB-01 §01.4.4.2 BILLING | The last signed entitlement counts without a limit of time; the product's own staff are told after 7 days |
| PR-127 | IPB-05, Terms of Use, clause 1 | A signed master agreement goes before every online text |
| PR-128 | IPB-05, Terms of Use, clause 11 | The agreement alone says when service may be suspended; not for non-payment |
| PR-129 | IPB-05, Payment and Subscription Terms, clause 8 | The clause does not apply |

### v1.3 (31 December 2026)

A minor version, authorised by the owner's answers of 31 December 2026.

| Request | File and section | Change |
|---|---|---|
| PR-093 | IPB-10 IPB-10-23, §10.4.5.3, `@IPB-10-AT-13` | A webhook is tried for 72 hours, which is 18 attempts, not 24 |
| PR-097 | IPB-01 §01.4.4.3 | The rows CLAIMS, TELEPHONY, DISPATCH, COURT_DATA, ESCROW and FX; the count of ports |
| PR-098 | IPB-01 §01.4.4.2 DOCGEN, §01.4.4.3 | The rows SECURITY_REFERENCE and FILE_ENCRYPTION; `odt` as a format |
| PR-106 | IPB-03 IPB-03-03, IPB-03-12 | Claude in India through a profile of both regions; what a model record also stores |
| PR-107 | IPB-14 §14.2 | What `returns-kernel` and `returns-packs` also hold |
| PR-108 | IPB-01 §01.4.4.3 | The row VOICE_AGENT |
| PR-114 | IPB-01 IPB-01-05, the tree of a repository, §01.4.12, the paragraph on Udofin | Expo SDK 58, with ADR-0026 |
| PR-115 | IPB-01 IPB-01-28; IPB-02 §02.4.3.1 | The lock is for what has to be kept, not for every file of the class REGULATED |
| PR-118 | IPB-10 §10.4.9.2, Outbox | Sent envelopes are deleted by a ledgered clean-up and not archived |
| PR-119 | IPB-02 IPB-02-52 | How the oldest whole days of the audit ledger may end |
| PR-121 | IPB-10 §10.4.9.2, Event log | The event log is deleted after its window and not archived |

### v1.2 (29 December 2026)

A minor version, authorised by the owner's answers of 28 and 29 December 2026 (OWNER-QUESTIONS #377, #382, #388, #390, #395 and #398 of `infrabyx-platform`).

| Request | File and section | Change |
|---|---|---|
| PR-010 | IPB-01 §01.6.3 | An operation that an adapter does not support is `IPB-PORT-001` with `reason: unsupported`; no `IPB-PORT-006` |
| PR-020 | IPB-01 §01.4.4.2 ESIGN | Signed PDFs are checked by `verifyPadesSignatures` in `crypto`; the adapters refuse `verifySignature` until they are wired to it |
| PR-021 | IPB-03 §03.1, IPB-03-01, §03.4.1 | The real folders of the model adapters and the real name of the lint rule |
| PR-024 | IPB-02 IPB-02-73, IPB-02-75, §02.6.3, `@IPB-02-AT-22` | `IPB-AI` belongs to IPB-03; the codes of IPB-02 are retired |
| PR-031 | IPB-08 IPB-08-27, IPB-08-28, IPB-08-35, §08.4, §08.4.6, `@IPB-08-AT-14` | The names of Ecosystem §6.34 prevail; without the Operations Hub a download does not work |
| PR-041 | IPB-02 §02.4.2, `@IPB-02-AT-25` | On-behalf-of delegation to Vidhi and its limits (not built yet) |
| PR-065 | IPB-02 §02.6.3 | `IPB-UX-011` for a refusal by role, except where `IPB-SEC-005` hides that a record exists |
| PR-087 | IPB-01 §01.6.3; IPB-07 §07.6.3 | `IPB-PORT-001` answers 503 and `IPB-UX-007` answers 404 |
| PR-089 | IPB-01 IPB-01-28, §01.4.4.2 STORAGE, §01.4.7, §01.4.12; IPB-02 §02.4.3.1 | The bucket class `TRANSIENT`: regulated files in process, at most 30 days, without a lock; what may go into it, and the check for a legal hold |
| PR-090 | IPB-07 IPB-07-38 | The precedence names PRODUCT, BRANCH, ROLE and CLIENT; a limit of the law goes before every tier |
| PR-091 | IPB-05 §05.4 (grievance policy), §05.5, `@IPB-05-AT-14` | The periods of the IT Rules as amended from 20 February 2026: 7 days, 36 hours, 3 hours after an order, 2 hours for private pictures; three keys |
| Question #388 | IPB-03 §03.6.3 | The row `IPB-AI-032` |

Dropped: PR-022, but for the row `IPB-AI-032`. Closed without a change: PR-030 (`IPB-CMS-003` and `IPB-TUT-001` keep both meanings, told apart by `reason`).

### v1.1 (28 December 2026)

A minor version, authorised by the owner on 28 December 2026.

| Request | File and section | Change |
|---|---|---|
| PR-002 | IPB-01 §01.6.3; IPB-11 §11.6 | `IPB-ENV-011` is the failed environment schema; `IPB-ENV-001` and `-002` keep the meanings of IPB-01 |
| PR-003 | IPB-02 IPB-02-51, §02.4.7.1; IPB-11 §11.4.3 | `OBS_AUDIT_HMAC_KEY_REF` replaces `OBS_AUDIT_HASH_CHAIN_KEY_REF`; the ledger chain is unkeyed SHA-256 |
| PR-004 | IPB-11 IPB-11-25, §11.4.3 | Synthetic PAN example, `app_migrate` and Object Lock mode `COMPLIANCE` corrected |
| PR-005 | IPB-01 §01.6.3 | `IPB-MOD-003` and `IPB-UX-011` registered |
| PR-006 | IPB-11 IPB-11-29 | Seeds register `fut.*` flags with an explicit OFF override; the registry defaults stay |
| PR-007 | IPB-01 §01.4.4.2 EMAIL | Brevo added to the alternatives |
| PR-008 | IPB-01 §01.4.4.2 SMS and WHATSAPP, §01.4.12 | SMS reference MSG91; WHATSAPP reference Gupshup BSP |
| PR-009 | IPB-01 §01.4.5, §01.4.12, `@IPB-01-AT-08` | PAYMENTS failover names the configured secondary instead of one provider |
| PR-011 | IPB-01 IPB-01-15, §01.4.4.2 OBSERVABILITY | Alternatives are OTLP backends behind one OpenTelemetry adapter |
| PR-012 | IPB-01 §01.4.4.2 IDENTITY; IPB-02 IPB-02-05 | `handleLogoutToken` and `revokeSessions` added |
| PR-013 | IPB-02 IPB-02-25, §02.4.3.1; IPB-01 §01.4.4.2 EMAIL, SMS and WHATSAPP, §01.4.5 | Delivery-only rule for recipients, `recipient_delivery`, `dpa_ref`; product routing may only tighten residency |
| PR-014 | IPB-01 §01.4.4.2 STORAGE | Writes fail fast with `IPB-STOR-002`; the caller retries |
| PR-015 | IPB-01 §01.4.4.2 STORAGE, IPB-OI-01-11 | SeaweedFS and Ceph RGW are the self-hosted candidates instead of MinIO |
| PR-016 | 00_README §2 to §4; IPB-11 IPB-11-32, §11.4.3, §11.4.6, `@IPB-11-AT-03`, §11.9 | The super admin is named by role and `AUTH_SUPER_ADMIN_EMAIL`, not by a personal address |
| PR-017 | IPB-01 §01.6.3 | Error-code areas `IPB-RULE` and `IPB-EXP`; `IPB-RULE-001` to `-003` |
| PR-019 | IPB-07 §07.6.3; IPB-02 §02.6.1 | `IPB-UX-012`; events for approval expiry, approval escalation and an unreachable flag provider |
| PR-023 | IPB-03 §03.5; IPB-07 §07.5 | `trust.privacy.cross_border_ai_allowed` added |
| PR-025 | IPB-04 §04.3.2, §04.3.9, §04.3.10; IPB-06 header, §06.3, §06.4.1; IPB-07 header, §07.2, §07.4.1; IPB-13 §13.4.4, §13.9; IPB-14 §14.2 | Package names aligned with IPB-14 §14.2 |
| PR-026 | IPB-04 §04.4.1; IPB-05 template 18 | Brand, consent-text and feedback tables move to the schemas of their packages |
| PR-027 | IPB-07 §07.4.1 | Mapping of the brand-pack token fields to the semantic tokens |
| PR-028 | IPB-05 IPB-05-03, §05.3.2 | Two parameters added; the runtime variables of template 18 are a separate set |
| PR-029 | IPB-05 template 10; IPB-06 IPB-06-05 | Acknowledgement within 24 hours; `PLT_LEGAL_REVIEWER` reviews the statement |
| PR-033 | IPB-07 IPB-07-32, `@IPB-07-AT-24`; IPB-06 IPB-06-59; IPB-04 IPB-04-24 | Brand colours are checked by role |
| PR-034 | IPB-04 §04.4.3, `@IPB-04-AT-03` | Legal approval returns to review; the checker's approval follows |
| PR-035 | IPB-04 §04.4.1, `@IPB-04-AT-61` | Signed URLs of gated resources live 300 seconds |
| PR-036 | IPB-01 IPB-01-05, §01.4.1.1, §01.4.8.1, §01.4.12 | pnpm 10 |
| PR-037 | IPB-01 `@IPB-01-AT-18` | The signed BOM is verified with the keyless identity |
| PR-038 | IPB-04 IPB-04-104 (new) | Visual block editor for CMS pages |
| PR-039 | IPB-01 §01.4.4.3 | Ports `CAPTCHA` and `DEVICE_ATTESTATION`; the error code of the same request is not filed |
| PR-045 | IPB-14 §14.2 | Package `fakes` |
| PR-046 | IPB-01 §01.4.4.3 | Port `STATEMENT_ANALYSIS` |
| PR-048 | IPB-01 §01.4.4.3 | Port `GRC` |
| PR-049 | IPB-01 §01.4.4.3 | Port `FILE_TRANSFER` |
| PR-050 | IPB-01 §01.6.3 | `IPB-STOR-005` registered |
| PR-051 | IPB-14 §14.2 | Package `regcalc` |
| PR-052 | IPB-14 §14.2 | Package `registers` |
| PR-055 | 00_README §2 to §4; IPB-01 IPB-01-01, §01.4.1, §01.4.8.1, §01.4.12, §01.5, `@IPB-01-AT-01`, `@IPB-01-AT-18`; IPB-09 §09.4; IPB-11 header; IPB-12 header, §12.4; IPB-14 §14.2, §14.3, §14.4 | Node.js 24.22.3; 24.22.1 accepted alongside it until every product has moved |
| PR-058 | IPB-14 §14.2 | Packages `returns-kernel` and `returns-packs` |
| PR-059 | IPB-01 §01.4.4.3 | Ports `PLEDGE_DEP`, `LIEN_RTA` and `PRICE_FEED` |
| PR-061 | IPB-01 §01.4.4.2 KMS | Optional `mac` and `createTenantMacKey` |
| PR-063 | IPB-01 §01.4.4.3 | Port `STORAGE_TARGET` |
| PR-066 | IPB-07 §07.4.1 | Equator's colours: `#0000FF` and `#FFA500` |
| PR-074 | IPB-07 §07.2, IPB-07-13, IPB-07-22, §07.5 | Density `spacious`, where a product offers it |
| PR-076 | IPB-01 §01.6.3 | `IPB-DB-003` registered |
| PR-077 | IPB-01 §01.4.4.3 | Port `MAILBOX` |
| PR-079 | IPB-07 §07.6.3 | `IPB-UX-016` registered |
| PR-083 | IPB-05 template 18 | New text of `consent.contact_form`, a draft until approved |
| PR-084 | IPB-04 §04.3.1 | Block `drawing`; optional `drawing` on `hero` and `feature_grid`; optional `button_label` on the content type `form` |
| PR-085 | IPB-01 §01.4.7, §01.4.4.2 VIDEO_MEET; IPB-11 §11.4.3 | Only `AUDIT` and `REGULATED` run with a lock; no fixed lock on `CONFIDENTIAL` |
