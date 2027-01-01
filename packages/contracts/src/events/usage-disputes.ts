// What a product and the Operations Hub say to each other about a licence and a count, besides the
// events of §6.27 (Finbyx PR-FBX-2013 and PR-FBX-2014; R1-D-833):
//   * `GET /v1/entitlements?tenant=`: the licences as the product applied them, for the daily comparison.
//   * `POST /v1/usage-disputes`: a client says that a count is wrong.
//   * `UsageDisputeAnswered`, Hub to product: what became of it. Proposed (PR-132, #432): §6.27 tells
//     only that an upheld dispute is answered by a new `UsageRecorded`, and nothing of a refused one.
//
// Only aggregates reach the Hub: an unknown field is refused, and with it any id of a loan, a
// borrower, a user or a record. `UsageRecorded` itself goes the way of every event (§3.1).
import { z } from "zod";
import { LicenceSku, MODULE_STATES } from "../module-lifecycle.js";
import { EntitlementChangedData } from "./billing-events.js";
import { domainEventSpec } from "./domain-events.js";
import { riskPersonalDataProblems } from "./risk-events.js";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const tenantid = ref;
const at = z.iso.datetime({ offset: true });
const moduleId = EntitlementChangedData.shape.modules;
const text = z
  .string()
  .trim()
  .min(3)
  .max(1000)
  .refine((t) => !/https?:|www\./i.test(t), "no link")
  .superRefine((t, ctx) => {
    for (const message of riskPersonalDataProblems(t)) ctx.addIssue({ code: "custom", message });
  });

export const APPLIED_ENTITLEMENTS_PATH = "/v1/entitlements";
export const USAGE_DISPUTES_PATH = "/v1/usage-disputes";

/** One licence as the product applied it: the values of its newest signed message. */
export const AppliedEntitlement = z
  .object({
    entitlement_id: ref,
    version: EntitlementChangedData.shape.version,
    sku: LicenceSku,
    modules: moduleId,
    limits: EntitlementChangedData.shape.limits,
    /** As in `EntitlementChanged`: this licence is over. Left out: it goes on. */
    state: z.literal("OVER").optional(),
  })
  .strict();

/** The answer to `GET /v1/entitlements?tenant=`. A client without a licence has two empty lists. */
export const AppliedEntitlements = z
  .object({
    tenantid,
    as_of: at,
    entitlements: z
      .array(AppliedEntitlement)
      .max(200)
      .refine((l) => new Set(l.map((e) => e.entitlement_id)).size === l.length, "a licence twice"),
    /** Each part with its state (§11.1). */
    modules: z
      .array(z.object({ module_id: moduleId.element, state: z.enum(MODULE_STATES) }).strict())
      .max(500)
      .refine((l) => new Set(l.map((m) => m.module_id)).size === l.length, "a module twice"),
  })
  .strict();
export type AppliedEntitlements = z.infer<typeof AppliedEntitlements>;

/** Which count: one meter of one month in one version of its statement. */
const count = {
  meter: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "a code"),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "a month"),
  statement_version: z.number().int().min(1).max(1e9),
};

/** The body of `POST /v1/usage-disputes`. The product's own id of the dispute is the `Idempotency-Key`. */
export const UsageDisputeRequest = z
  .object({
    tenantid,
    ...count,
    /** In words, or a code of the product where the client's words stay there. */
    reason: text,
  })
  .strict();
export type UsageDisputeRequest = z.infer<typeof UsageDisputeRequest>;

/** The answer to it (202). Keep `dispute_id`: the decision comes with it. */
export const UsageDisputeTaken = z.object({ dispute_id: ref, decide_by: at }).strict();
export type UsageDisputeTaken = z.infer<typeof UsageDisputeTaken>;

/**
 * The Hub decided. After `UPHELD` the product counts again and sends `UsageRecorded` with a higher
 * `statement_version`; the Hub changes no count. After `REJECTED` the count stays.
 */
export const UsageDisputeAnsweredData = z
  .object({
    dispute_id: ref,
    ...count,
    decision: z.enum(["UPHELD", "REJECTED"]),
    /** What the client is told. A refusal always says why. */
    answer: text.optional(),
    decided_at: at,
  })
  .strict()
  .refine((d) => d.decision === "UPHELD" || d.answer !== undefined, {
    path: ["answer"],
    message: "a refused dispute says why",
  });
export type UsageDisputeAnsweredData = z.infer<typeof UsageDisputeAnsweredData>;

export const USAGE_DISPUTE_EVENTS = Object.freeze({
  UsageDisputeAnswered: domainEventSpec(
    "billing",
    "UsageDisputeAnswered",
    UsageDisputeAnsweredData,
    ["dispute_id"],
  ),
});
