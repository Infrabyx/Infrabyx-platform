// Four events about engineering and proof (PR-OH-46; R1-D-688): `ReleasePublished`, `ChangeApproved`
// and `ControlEvidenceCollected` of Ecosystem Specification §6.29 (`ops`), and `ConnectorCertified`
// of §6.16 (`platform`). None is a regulated message (§3.6).
//
// The shapes are strict: they name no client, and a person only as a reference (who approved a
// change, who collected or reviewed a piece of evidence). An unknown field is refused.
import { z } from "zod";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";
import { riskPersonalDataProblems } from "./risk-events.js";

/** The schema version these types start at (the envelope's `schemaver`). */
export const ENGINEERING_SCHEMA_VERSION = "1.0.0";

/** §5.3's code table `product`. A product's own code (`FBX`, `UDF`) is mapped to it by the producer. */
export const ECOSYSTEM_PRODUCTS = ["FX", "UD", "EQ", "LDC", "LD", "OH", "RS"] as const;
export type EcosystemProduct = (typeof ECOSYSTEM_PRODUCTS)[number];

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const label = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,63}$/, "a version label");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 in lower-case hex");
const once = (min: number, max: number) =>
  z
    .array(ref)
    .min(min)
    .max(max)
    .refine((v) => new Set(v).size === v.length, "one of them twice");

/** Reads the texts for personal data, but not the hashes: a run of digits in one is no number. */
const noPersonalData =
  (...except: string[]) =>
  (d: Record<string, unknown>, ctx: z.RefinementCtx) => {
    const read = Object.fromEntries(Object.entries(d).filter(([k]) => !except.includes(k)));
    for (const message of riskPersonalDataProblems(read)) ctx.addIssue({ code: "custom", message });
  };

/**
 * A production deployment is complete. Idempotency key (product, version). `change_ids` are the
 * changes in it, each with its own `ChangeApproved`.
 */
export const ReleasePublishedData = z
  .object({
    product: z.enum(ECOSYSTEM_PRODUCTS),
    version: label,
    change_ids: once(1, 1000),
    sbom_sha256: sha256,
    signature_sha256: sha256,
    release_notes_ref: ref,
    regulatory_impact: z.boolean(),
  })
  .strict()
  .superRefine(noPersonalData("sbom_sha256", "signature_sha256"));
export type ReleasePublishedData = z.infer<typeof ReleasePublishedData>;

export const CHANGE_CLASSES = ["STANDARD", "NORMAL", "REGULATED", "EMERGENCY"] as const;
export const CHANGE_RISK_RATINGS = ["LOW", "MEDIUM", "HIGH"] as const;

/**
 * A change may be deployed. Idempotency key (change_id, approval_version): a new approval of the
 * same change has a higher `approval_version`. A STANDARD change is approved by its catalogue entry
 * and may name nobody; every other class names who approved it, by reference. Only an EMERGENCY has
 * a date for the review afterwards, and it always has one.
 */
export const ChangeApprovedData = z
  .object({
    change_id: ref,
    approval_version: z.number().int().min(1).max(1e9),
    class: z.enum(CHANGE_CLASSES),
    product: z.enum(ECOSYSTEM_PRODUCTS).optional(),
    approver_ids: once(0, 50),
    window: z
      .object({ from: at, until: at })
      .strict()
      .refine((w) => Date.parse(w.until) > Date.parse(w.from), "ends before it starts"),
    risk_rating: z.enum(CHANGE_RISK_RATINGS),
    retrospective_review_due: date.optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.class !== "STANDARD" && d.approver_ids.length === 0)
      ctx.addIssue({ code: "custom", path: ["approver_ids"], message: "nobody approved it" });
    if ((d.class === "EMERGENCY") !== (d.retrospective_review_due !== undefined))
      ctx.addIssue({
        code: "custom",
        path: ["retrospective_review_due"],
        message: "an EMERGENCY change has the date of its review, and no other class has one",
      });
    noPersonalData()(d, ctx);
  });
export type ChangeApprovedData = z.infer<typeof ChangeApprovedData>;

/** What the reviewer said of a piece of evidence ([ASSUMED – owner review]; §6.29 names none). */
export const EVIDENCE_STATUSES = ["COLLECTED", "ACCEPTED", "REJECTED"] as const;

/**
 * A piece of evidence for a control of the common framework. Idempotency key (control_id, period,
 * artefact_hash). `collector` is the system or the person that collected it, by reference;
 * `reviewer` is null until somebody has looked at it.
 */
export const ControlEvidenceCollectedData = z
  .object({
    control_id: ref,
    /** A label such as `2026-Q3`, `2026-12` or `2026-12-28`. */
    period: z.string().regex(/^[0-9]{4}(-[A-Z0-9]{1,8}){0,2}$/, "a period such as 2026-Q3"),
    collector: ref,
    artefact_hash: sha256,
    reviewer: ref.nullable(),
    status: z.enum(EVIDENCE_STATUSES),
  })
  .strict()
  .refine((d) => (d.status === "COLLECTED") === (d.reviewer === null), {
    path: ["reviewer"],
    message: "a decided piece of evidence has its reviewer, and one that waits has none",
  })
  .superRefine(noPersonalData("artefact_hash"));
export type ControlEvidenceCollectedData = z.infer<typeof ControlEvidenceCollectedData>;

/** §6.16's trigger: the suite passed, or the certification was taken back. */
export const CERTIFICATION_RESULTS = ["PASSED", "REVOKED"] as const;

/**
 * A connector passed the certification suite, or lost its certification. Idempotency key
 * (connector_id, version, suite_version), which is §6.16's. It does not hold the result: a
 * revocation has the key of the pass before it, so a consumer that has the pass may drop it. The
 * change of the key waits for the owner (PR-087); until then a revocation is told in another way.
 */
export const ConnectorCertifiedData = z
  .object({
    connector_id: ref,
    version: label,
    suite_version: label,
    result: z.enum(CERTIFICATION_RESULTS),
    report_sha256: sha256,
    valid_to: at,
  })
  .strict()
  .superRefine(noPersonalData("report_sha256"));
export type ConnectorCertifiedData = z.infer<typeof ConnectorCertifiedData>;

/** The four events, by their Specification name. */
export const ENGINEERING_EVENTS = Object.freeze({
  ReleasePublished: domainEventSpec("ops", "ReleasePublished", ReleasePublishedData, [
    "product",
    "version",
  ]),
  ChangeApproved: domainEventSpec("ops", "ChangeApproved", ChangeApprovedData, [
    "change_id",
    "approval_version",
  ]),
  ControlEvidenceCollected: domainEventSpec(
    "ops",
    "ControlEvidenceCollected",
    ControlEvidenceCollectedData,
    ["control_id", "period", "artefact_hash"],
  ),
  ConnectorCertified: domainEventSpec("platform", "ConnectorCertified", ConnectorCertifiedData, [
    "connector_id",
    "version",
    "suite_version",
  ]),
} satisfies Record<string, DomainEventSpec>);
export type EngineeringEventName = keyof typeof ENGINEERING_EVENTS;

/** The key of one event, e.g. `product=UD|version=1.4.0`. */
export function engineeringIdempotencyKey(
  eventName: EngineeringEventName,
  data: Readonly<Record<string, unknown>>,
): string {
  return domainIdempotencyKey(ENGINEERING_EVENTS[eventName], data);
}
