// An incident at the provider and the notice to each tenant it affects (Finbyx PR-FBX-111; R1-D-653;
// Ecosystem §6.15 `SecurityIncidentNotified`, §6.16; RBI outsourcing directions, para 61 [VERIFY]).
// The clocks start when the provider detected the incident, never at its cause:
//   * the provider tells each affected tenant within two hours;
//   * a regulated entity reports to RBI within six hours. It decides and files itself; the provider
//     never does.
import { z } from "zod";
import {
  grcPersonalDataProblems,
  SECURITY_INCIDENT_CLASSES,
  SECURITY_INCIDENT_STATUSES,
  SecurityIncidentNotifiedData,
} from "./events/grc-events.js";
import { PROVIDER_INCIDENT_SEVERITIES } from "./events/spec-events.js";
import { idSchema, isTenantId } from "./ids.js";

// For a screen: the values an operator chooses from.
export { PROVIDER_INCIDENT_SEVERITIES, SECURITY_INCIDENT_CLASSES, SECURITY_INCIDENT_STATUSES };

/** Detection to the first notice to an affected tenant. */
export const INCIDENT_NOTICE_WINDOW_MS = 2 * 3_600_000;
/** Detection to the regulated entity's own report to RBI. */
export const INCIDENT_REPORT_WINDOW_MS = 6 * 3_600_000;

const after = (detectedAt: string | Date, ms: number): string => {
  const t = typeof detectedAt === "string" ? Date.parse(detectedAt) : detectedAt.getTime();
  if (!Number.isFinite(t)) throw new RangeError("detectedAt is not a valid time");
  return new Date(t + ms).toISOString();
};
export const incidentNoticeDueAt = (detectedAt: string | Date): string =>
  after(detectedAt, INCIDENT_NOTICE_WINDOW_MS);
export const incidentReportDueAt = (detectedAt: string | Date): string =>
  after(detectedAt, INCIDENT_REPORT_WINDOW_MS);

// eslint-disable-next-line no-control-regex -- refuses control characters, except a tab and line ends
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
/** Text for people outside the provider: no control characters, no Aadhaar number, no PAN. */
const words = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .superRefine((v, ctx) => {
      if (CONTROL.test(v)) ctx.addIssue({ code: "custom", message: "a control character" });
      for (const message of grcPersonalDataProblems(v)) ctx.addIssue({ code: "custom", message });
    });
const tenantId = z.string().refine((v) => isTenantId(v) && v !== "tnt_platform", "a tenant's id");
const tenantIds = z
  .array(tenantId)
  .min(1)
  .max(5000)
  .refine((v) => new Set(v).size === v.length, "a tenant is named once");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/);

export const ProviderIncidentId = idSchema("pic");

/** What an operator, or a job that found it, records. */
export const ProviderIncidentInput = z.strictObject({
  detectedAt: z.iso.datetime({ offset: true }),
  /** `SEV1` (most severe) to `SEV4`. */
  severity: z.enum(PROVIDER_INCIDENT_SEVERITIES),
  class: z.enum(SECURITY_INCIDENT_CLASSES),
  /** For the provider's own people; it does not go to a tenant. */
  title: words(3, 200),
  tenantIds,
});
export type ProviderIncidentInput = z.infer<typeof ProviderIncidentInput>;

export const ProviderIncidentTenantsInput = z.strictObject({ tenantIds });
/** Tenants that were recorded by mistake, and why. */
export const ProviderIncidentWithdrawalInput = z.strictObject({ tenantIds, reason: words(3, 500) });

/** One notice to one tenant, as written; it goes out when a second person approves it. */
export const ProviderIncidentNoticeInput = z.strictObject({
  tenantId,
  /** The severity for this tenant; the incident's own unless given. */
  severity: z.enum(PROVIDER_INCIDENT_SEVERITIES).optional(),
  status: z.enum(SECURITY_INCIDENT_STATUSES),
  /** Categories of the tenant's data, as codes such as `CONTACT_DETAILS`; empty when none is known. */
  affectedData: z
    .array(code)
    .max(32)
    .refine((v) => new Set(v).size === v.length, "a category is named once"),
  /** What is known, and what is not known yet. Never another tenant, never a person. */
  known: words(10, 4000),
  notKnown: words(3, 4000),
  /** For the product's hook: open its own record from this notice, such as a draft report. */
  openCase: z.boolean(),
});
export type ProviderIncidentNoticeInput = z.infer<typeof ProviderIncidentNoticeInput>;

/** A notice that was sent, as the tenant reads it. */
export interface ProviderIncidentNotice {
  id: string;
  incidentId: string;
  /** 1 for the first notice; each later one only adds what is known. */
  seq: number;
  detectedAt: string;
  /** Two hours after detection; it counts for the first notice. */
  dueAt: string;
  notifiedAt: string;
  /** The first notice went out after `dueAt`. */
  late: boolean;
  /** When a regulated entity's own report to RBI is due. */
  reportDueAt: string;
  severity: (typeof PROVIDER_INCIDENT_SEVERITIES)[number];
  class: (typeof SECURITY_INCIDENT_CLASSES)[number];
  status: (typeof SECURITY_INCIDENT_STATUSES)[number];
  affectedData: string[];
  known: string;
  notKnown: string;
  /** What the product opened from it, by reference. */
  opened: string[];
}

/** The data of `SecurityIncidentNotified` for a notice: codes, times and references, no text. */
export const securityIncidentOf = (n: ProviderIncidentNotice): SecurityIncidentNotifiedData =>
  SecurityIncidentNotifiedData.parse({
    incident_id: n.incidentId,
    update_seq: n.seq,
    detected_at: n.detectedAt,
    class: n.class,
    affected_data_categories: n.affectedData,
    status: n.status,
    notified_re_at: n.notifiedAt,
  });

/** How a tenant stands in an incident, for the operators. */
export interface ProviderIncidentTenantView {
  tenantId: string;
  /** When the first notice went out, or null. */
  notifiedAt: string | null;
  late: boolean;
  /** No notice yet, and the two hours are over. */
  overdue: boolean;
  /** Recorded by mistake: no notice, no clock. */
  withdrawn: boolean;
  /** Of the newest notice, or null. */
  status: ProviderIncidentNotice["status"] | null;
  notices: number;
}

/** A notice that was written and waits for the second person. */
export interface ProviderIncidentDraftView {
  tenantId: string;
  requestId: string;
  writtenBy: string;
  writtenAt: string;
}

/** One incident with its tenants and its clock, for the operators. */
export interface ProviderIncidentView {
  incidentId: string;
  detectedAt: string;
  noticeDueAt: string;
  severity: ProviderIncidentNotice["severity"];
  class: ProviderIncidentNotice["class"];
  title: string;
  tenants: ProviderIncidentTenantView[];
  /** Notices that were written and wait for the second person. */
  waiting: ProviderIncidentDraftView[];
}
