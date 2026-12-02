// TELEPHONY port (Finbyx PR-FBX-38; ADR-0007; R1-D-97): click-to-call from a staff member's
// phone or softphone to a customer, the call's outcome, and its recording, stored in the tenant's
// own STORAGE with a retention. Interfaces, the in-memory fake and the contract cases only; an
// adapter waits for a tenant's vendor choice and the owner's word (an external account and a
// recurring cost). The rules every adapter keeps:
//   * a call is placed by a person (or the product's service on a person's behalf), never an agent;
//   * a call is idempotent on its key: the same request again is the same call; another request
//     under the key is refused (IPB-PORT-004);
//   * a call is recorded only with a disclosure: the request names the disclosure (its id and
//     version, played to both parties before recording starts), and a recording is stored only if
//     the adapter reports that the disclosure was played; otherwise nothing is kept;
//   * a stored recording goes to the tenant's STORAGE under the request's output prefix, with the
//     request's retention; the vendor keeps no copy once it is stored (`providerRetention: none`).
//
// Inbound calls (Finbyx PR-FBX-74, RBC para 100P; R1-D-366, R1-D-372): a call to a number the lender
// conveyed reaches the product as an `InboundCall` (`receiveInbound`, idempotent on the call id),
// recorded only after the line's disclosure, and stored by `storeRecording` like an outbound one.
// The caller's number is handed to the product and never kept by the port. A retention may be a
// keep-until date (`retainUntil`, owner answer #240): from the day after the call to 3650 days
// after it, never before the call plus the floor (`minRetentionDays`, at least 1 day).
import { z } from "zod";
import type { Port, PortCall } from "./common.js";
import { DocFileRef, OutputPrefix } from "./doc-file.js";
import { classed } from "./payload-class.js";

const internal = <T extends z.ZodType>(s: T): T => classed(s, "INTERNAL");
const confidential = <T extends z.ZodType>(s: T): T => classed(s, "CONFIDENTIAL");
/**
 * An E.164 number. A new schema per use: a data-class annotation sits on the schema instance, so
 * the SMS port's shared `E164` is never re-classed from here.
 */
const e164 = () => z.string().regex(/^\+[1-9]\d{7,14}$/, "an E.164 number");

export const CALL_STATES = [
  "queued",
  "ringing",
  "in_progress",
  "completed",
  "no_answer",
  "busy",
  "failed",
  "cancelled",
] as const;
export type CallState = (typeof CALL_STATES)[number];
/** States a call never leaves. */
export const FINAL_CALL_STATES: readonly CallState[] = [
  "completed",
  "no_answer",
  "busy",
  "failed",
  "cancelled",
];

/** The longest a recording may be kept, from the call (the class maximum). */
export const RECORDING_MAX_DAYS = 3650;

export const CallRecording = z.discriminatedUnion("enabled", [
  z.object({ enabled: z.literal(false) }).strict(),
  z
    .object({
      enabled: z.literal(true),
      /** The disclosure played before recording starts: its id and version (e.g. `rec_notice@3`). */
      disclosureId: internal(z.string().regex(/^[a-z][a-z0-9_.-]{2,79}@\d{1,6}$/)),
      /**
       * Days the stored recording is kept, from when it is stored; the tenant's retention schedule
       * decides the value. Give this or `retainUntil`, not both.
       */
      retentionDays: internal(z.number().int().min(1).max(RECORDING_MAX_DAYS).optional()),
      /**
       * A keep-until date (`YYYY-MM-DD`, UTC; owner answer #240): the recording is locked to the end
       * of that day. At least the day after the call, at most 3650 days after it, and never before
       * the call plus `minRetentionDays`; checked against the call's start when it is stored.
       */
      retainUntil: internal(
        z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), "a calendar date")
          .optional(),
      ),
      /** The class floor in days from the call, when the tenant's schedule sets one (default 1). */
      minRetentionDays: internal(z.number().int().min(1).max(RECORDING_MAX_DAYS).optional()),
      /** Where the recording is stored: under the tenant's own STORAGE prefix. */
      outputPrefix: internal(OutputPrefix),
    })
    .strict()
    .superRefine((r, ctx) => {
      if ((r.retentionDays === undefined) === (r.retainUntil === undefined))
        ctx.addIssue({
          code: "custom",
          message: "give exactly one of retentionDays and retainUntil",
          path: ["retentionDays"],
        });
      if (
        r.retentionDays !== undefined &&
        r.minRetentionDays !== undefined &&
        r.retentionDays < r.minRetentionDays
      )
        ctx.addIssue({
          code: "custom",
          message: "retentionDays is below minRetentionDays",
          path: ["retentionDays"],
        });
    }),
]);
export type CallRecording = z.infer<typeof CallRecording>;

export const ClickToCallRequest = z
  .object({
    /** Who places the call: a staff member, or the product's service on their behalf. */
    initiatedBy: internal(
      z.object({ type: z.enum(["user", "service"]), id: z.string().min(3).max(120) }).strict(),
    ),
    /** The staff member's line as the adapter knows it (an extension or a registered number). */
    agentLine: internal(z.string().min(2).max(64)),
    /** The customer's number (personal data). */
    to: confidential(e164()),
    /** The tenant's registered caller id, when the adapter needs one. */
    callerId: internal(e164().optional()),
    /** Why the call is made, e.g. `collections.reminder`; kept with the call. */
    purpose: internal(z.string().regex(/^[a-z][a-z0-9_.]{2,79}$/)),
    /** The product's reference of the person or case called. */
    subjectRef: confidential(z.string().min(3).max(120)),
    recording: CallRecording,
    /** The longest the call may last. */
    maxMinutes: internal(z.number().int().min(1).max(120)),
    idempotencyKey: internal(z.string().regex(/^[A-Za-z0-9_-]{8,128}$/)),
  })
  .strict();
export type ClickToCallRequest = z.infer<typeof ClickToCallRequest>;

export interface CallHandle {
  callId: string;
  state: CallState;
  idempotencyKey: string;
}

export interface CallOutcome {
  callId: string;
  state: CallState;
  purpose: string;
  /** ISO 8601 instants, when known. */
  startedAt: string | null;
  answeredAt: string | null;
  endedAt: string | null;
  /** Seconds from answer to end (0 when never answered). */
  talkSeconds: number;
  hangupBy: "agent" | "customer" | "system" | null;
  recording: null | {
    state: "pending" | "available" | "stored" | "not_kept";
    /** Whether the adapter played the disclosure before recording started. */
    disclosurePlayed: boolean;
    disclosureId: string;
  };
}

export interface StoredRecording {
  callId: string;
  file: DocFileRef;
  contentType: string;
  durationSeconds: number;
  disclosureId: string;
  /** Days kept: as requested, or, with `retainUntil`, whole days from the call's date to that date. */
  retentionDays: number;
  /** The keep-until date, when the request gave one (`YYYY-MM-DD`). */
  retainUntil?: string;
  /**
   * When the tenant's STORAGE may delete it: stored time plus `retentionDays`, or the end of the
   * `retainUntil` day (UTC); the object is locked until then.
   */
  deleteAfter: string;
}

const DAY = 86_400_000;
const utcDay = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);

/**
 * When a recording's lock ends (owner answer #240). With `retainUntil`: the end of that day (UTC),
 * refused (`null`, with the reason) unless it is at least the day after the call, at most
 * `RECORDING_MAX_DAYS` after it, and not before the call plus `minRetentionDays`. With
 * `retentionDays`: the stored time plus those days, as before.
 */
export function recordingLock(
  rec: Extract<CallRecording, { enabled: true }>,
  callStartedAt: string,
  storedAt: Date,
): { until: Date; retentionDays: number } | { refused: string } {
  if (rec.retainUntil === undefined) {
    const days = rec.retentionDays ?? 1;
    return { until: new Date(storedAt.getTime() + days * DAY), retentionDays: days };
  }
  const days = Math.round((utcDay(rec.retainUntil) - utcDay(callStartedAt)) / DAY);
  const floor = Math.max(1, rec.minRetentionDays ?? 1);
  if (days < floor)
    return { refused: `retainUntil is before the call plus ${floor} day(s), the class floor` };
  if (days > RECORDING_MAX_DAYS)
    return { refused: `retainUntil is more than ${RECORDING_MAX_DAYS} days after the call` };
  return { until: new Date(utcDay(rec.retainUntil) + DAY), retentionDays: days };
}

/** A line the lender conveyed for inbound calls, and how its calls are recorded. */
export const InboundLineConfig = z
  .object({
    /** The conveyed number (E.164). */
    line: internal(e164()),
    /** Why calls to it are kept, e.g. `collections.inbound`. */
    purpose: internal(z.string().regex(/^[a-z][a-z0-9_.]{2,79}$/)),
    /** The disclosure the line plays before recording, the retention and the STORAGE prefix. */
    recording: CallRecording,
  })
  .strict();
export type InboundLineConfig = z.infer<typeof InboundLineConfig>;

/** A vendor's delivery about an inbound call, as received (raw body; verified by the adapter). */
export interface InboundDelivery {
  headers: Record<string, string>;
  body: Uint8Array | string;
}

/** An inbound call as the port reports it (PR-FBX-74 (a)). */
export interface InboundCall {
  /** The provider's call id; a repeated delivery of the same call gives the same value. */
  callId: string;
  /** The conveyed number that was called. */
  line: string;
  purpose: string;
  /**
   * The caller's number (E.164, CONFIDENTIAL): for the product to match against its contacts. The
   * port never stores it, nor puts it in a stored recording's key or metadata.
   */
  from: string;
  state: CallState;
  startedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  talkSeconds: number;
  recording: CallOutcome["recording"];
}

export interface TelephonyPort extends Port {
  /** Place a click-to-call; idempotent on `idempotencyKey`. */
  clickToCall(req: ClickToCallRequest, call?: PortCall): Promise<CallHandle>;
  /** The call's outcome so far. */
  callOutcome(callId: string, call?: PortCall): Promise<CallOutcome>;
  /**
   * Store a finished call's recording in the tenant's STORAGE and drop the vendor's copy. Refused
   * (`IPB-PORT-003`) when the call was not recorded, its disclosure was not played, or it is not
   * finished; a second call returns the same stored recording.
   */
  storeRecording(callId: string, call?: PortCall): Promise<StoredRecording>;
  /** Cancel a call that has not been answered. */
  cancel(callId: string, call?: PortCall): Promise<CallHandle>;
  /**
   * An inbound call to a configured line, from the vendor's delivery (PR-FBX-74 (a)). The adapter
   * verifies the vendor's signature on the raw body first (`IPB-API-018` when it fails) and refuses
   * a line it was not configured for (`IPB-PORT-003`). Idempotent on the call id; its recording is
   * stored by `storeRecording(callId)`. Optional: an adapter without inbound calls omits it.
   */
  receiveInbound?(delivery: InboundDelivery, call?: PortCall): Promise<InboundCall>;
}
