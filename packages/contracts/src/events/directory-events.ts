// Two messages of the directory of professionals (PR-OH-48; R1-D-718): `ProfessionalEmpanelled` and
// `ProfessionalSuspended` of Ecosystem Specification §6.29 (`directory`). Neither is a regulated
// message (§3.6).
//
// The shapes are strict. An advocate may not advertise (BCI Rules, Part VI, Chapter II, Rule 36), so
// the entry holds the fields that §6.29 names and no other: no rating, fee, badge or link. A
// suspension names its class and never a reason in words.
import { z } from "zod";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";
import { riskPersonalDataProblems } from "./risk-events.js";
import { linkFreeText } from "./text.js";

/** The schema version these types start at (the envelope's `schemaver`). */
export const DIRECTORY_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const seq = z.number().int().min(1).max(1e9);
/** Words on one line: a list of them is shown as it is. */
const words = (max: number) =>
  linkFreeText(max).refine((v) => v.trim() === v && !/[\t\r\n]/.test(v), "one line");
const list = <T extends z.ZodType>(item: T, min: number, max: number) =>
  z
    .array(item)
    .min(min)
    .max(max)
    .refine((v) => new Set(v).size === v.length, "one of them twice");

/**
 * An advocate was verified and stands in the group directory, or the entry changed. Idempotency key
 * (professional_id, version): every change is the whole entry again with the next `version`, and a
 * receiver keeps the highest. Class `CONFIDENTIAL`: it is a person's data, for the receivers that
 * §6.29 names, and shown in a neutral order.
 */
export const ProfessionalEmpanelledData = z
  .object({
    professional_id: ref,
    version: seq,
    name: words(200),
    address: linkFreeText(500),
    telephones: list(z.string().regex(/^\+[1-9][0-9]{6,14}$/, "a number such as +91…"), 0, 5),
    email: z.email().max(254).nullable(),
    /** As the State Bar Council writes it, such as `D/123/2010`. */
    enrolment_no: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 ./()-]{0,39}$/, "an enrolment number"),
    state_bar_council: words(120),
    enrolled_on: z.iso.date(),
    qualifications: list(words(200), 0, 20),
    practice_areas: list(words(120), 0, 50),
    courts: list(words(200), 0, 100),
    /** ISO 639 codes, such as `hi` or `kok`. */
    languages: list(z.string().regex(/^[a-z]{2,3}$/, "a language code"), 0, 30),
    /** Listed as a neutral of the group's ODR institution as well. */
    equator_neutral: z.boolean(),
  })
  .strict()
  .superRefine(({ telephones: _t, email: _e, ...d }, ctx) => {
    // A telephone number or an address for mail has its field, and no Aadhaar number or PAN has one.
    for (const message of riskPersonalDataProblems(d)) ctx.addIssue({ code: "custom", message });
  });
export type ProfessionalEmpanelledData = z.infer<typeof ProfessionalEmpanelledData>;

/** §6.29's triggers, in its order. */
export const PROFESSIONAL_SUSPENSION_REASONS = [
  "SUSPENSION",
  "REMOVAL",
  "DISCIPLINARY_ORDER",
  "CERTIFICATE_LAPSED",
] as const;

/**
 * An entry is closed. Idempotency key (professional_id, suspension_seq). A receiver gives this person
 * no new work from `effective_at` on; only a `ProfessionalEmpanelled` with a higher `version` than
 * the one it holds opens the entry again.
 */
export const ProfessionalSuspendedData = z
  .object({
    professional_id: ref,
    suspension_seq: seq,
    reason_class: z.enum(PROFESSIONAL_SUSPENSION_REASONS),
    effective_at: z.iso.datetime({ offset: true }),
  })
  .strict();
export type ProfessionalSuspendedData = z.infer<typeof ProfessionalSuspendedData>;

/** The two events, by their Specification name. */
export const DIRECTORY_EVENTS = Object.freeze({
  ProfessionalEmpanelled: domainEventSpec(
    "directory",
    "ProfessionalEmpanelled",
    ProfessionalEmpanelledData,
    ["professional_id", "version"],
  ),
  ProfessionalSuspended: domainEventSpec(
    "directory",
    "ProfessionalSuspended",
    ProfessionalSuspendedData,
    ["professional_id", "suspension_seq"],
  ),
} satisfies Record<string, DomainEventSpec>);
export type DirectoryEventName = keyof typeof DIRECTORY_EVENTS;

/** The key of one event, e.g. `professional_id=pro_1|version=2`. */
export function directoryIdempotencyKey(
  eventName: DirectoryEventName,
  data: Readonly<Record<string, unknown>>,
): string {
  return domainIdempotencyKey(DIRECTORY_EVENTS[eventName], data);
}
