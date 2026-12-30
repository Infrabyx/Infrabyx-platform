// VOICE_AGENT port (Equator PR-EQ-1008; ADR-0025; R1-D-794): a telephone call that an AI holds.
// TELEPHONY connects two people; here the provider's AI speaks. Interface, stand-in and contract
// cases only: a provider is an account, a cost and a place where people's voices go, so it waits
// for the owner's word. The rules every adapter keeps:
//   * a call is ordered by a person, or by the product's service on a person's approval, never by
//     an agent; it follows one approved script, named by version and SHA-256;
//   * the first words say that an AI is speaking (`disclosureId`). No tool runs before they were said
//     and the person asked for has answered; none runs for somebody else or for a machine;
//   * each tool has its own permission, signed and checked by the product, which ends with the call;
//   * the provider keeps no text and no sound and trains on nothing (`terms`); an adapter that
//     cannot say so places no call;
//   * an event tells what happened and never what was said;
//   * the same request again is the same call; another one under its key is `IPB-PORT-004`.
import { z } from "zod";
import { PortError } from "../errors.js";
import type { Port, PortCall } from "./common.js";
import { classed } from "./payload-class.js";

const PORT = "VOICE_AGENT";
const internal = <T extends z.ZodType>(s: T): T => classed(s, "INTERNAL");
const confidential = <T extends z.ZodType>(s: T): T => classed(s, "CONFIDENTIAL");
const at = () => z.iso.datetime({ offset: true });
const versioned = () => z.string().regex(/^[a-z][a-z0-9_.-]{2,79}@\d{1,6}$/, "an id and a version");
const toolName = () => z.string().regex(/^[a-z][a-z0-9_]{2,63}$/);

/** The longest call, in seconds. */
export const VOICE_CALL_MAX_SECONDS = 1800;
/** A call starts at most this long after it was ordered: a later one is ordered again. */
export const VOICE_START_WITHIN_SECONDS = 900;
/** A tool's permission may outlive the longest end of the call by this much, and no more. */
export const VOICE_PERMISSION_GRACE_SECONDS = 60;

export const VoiceToolPermission = z
  .object({
    tool: internal(toolName()),
    /** Signed by the product and checked by it when the tool is called; opaque to the port. */
    permission: confidential(z.string().regex(/^[\x21-\x7e]{16,4096}$/)),
    expiresAt: internal(at()),
  })
  .strict();
export type VoiceToolPermission = z.infer<typeof VoiceToolPermission>;

export const VoiceCallRequest = z
  .object({
    orderedBy: internal(
      z.object({ type: z.enum(["user", "service"]), id: z.string().min(3).max(120) }).strict(),
    ),
    /** The decision of a person that this call may be made. */
    approvalRef: internal(z.string().min(3).max(120)),
    to: confidential(z.string().regex(/^\+[1-9]\d{7,14}$/, "an E.164 number")),
    /** The product's reference of the person or case called, never a name. */
    subjectRef: confidential(z.string().min(3).max(120)),
    /** Why the call is made, e.g. `case.reminder`; kept with the call. */
    purpose: internal(z.string().regex(/^[a-z][a-z0-9_.]{2,79}$/)),
    script: z
      .object({
        id: internal(versioned()),
        sha256: internal(z.string().regex(/^[0-9a-f]{64}$/)),
      })
      .strict(),
    /** BCP 47, e.g. `hi-IN`. */
    language: internal(z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/)),
    /** The approved words that say an AI is speaking, for whom, and how to reach a person. */
    disclosureId: internal(versioned()),
    tools: z
      .array(VoiceToolPermission)
      .max(20)
      .refine((t) => new Set(t.map((x) => x.tool)).size === t.length, "each tool once"),
    startBefore: internal(at()),
    maxSeconds: internal(z.number().int().min(30).max(VOICE_CALL_MAX_SECONDS)),
    idempotencyKey: internal(z.string().regex(/^[A-Za-z0-9_-]{8,128}$/)),
  })
  .strict()
  .superRefine((r, ctx) => {
    const end = Date.parse(r.startBefore) + (r.maxSeconds + VOICE_PERMISSION_GRACE_SECONDS) * 1000;
    r.tools.forEach((t, i) => {
      if (Date.parse(t.expiresAt) > end)
        ctx.addIssue({
          code: "custom",
          message: "a permission ends with the call",
          path: ["tools", i, "expiresAt"],
        });
    });
  });
export type VoiceCallRequest = z.infer<typeof VoiceCallRequest>;

/**
 * `answered`: the person asked for is on the line, by their own word; it proves no identity.
 * `somebody_else`: another person. `machine`: an answering machine. `ended` is the last one.
 */
export const VOICE_EVENT_KINDS = ["answered", "somebody_else", "machine", "ended"] as const;
export type VoiceEventKind = (typeof VOICE_EVENT_KINDS)[number];
export const VOICE_END_REASONS = [
  "completed",
  "no_answer",
  "busy",
  "failed",
  "cancelled",
  "time_up",
  /** The person asked for a human being. */
  "wants_a_person",
  /** The person does not want such calls. The product records the objection. */
  "no_more_calls",
] as const;
export type VoiceEndReason = (typeof VOICE_END_REASONS)[number];

/** What happened, never what was said: an unknown field is refused. */
export const VoiceCallEvent = z
  .object({
    callId: internal(z.string().min(3).max(128)),
    /** From 1, without gaps, for each call. */
    seq: internal(z.number().int().min(1).max(1000)),
    kind: internal(z.enum(VOICE_EVENT_KINDS)),
    at: internal(at()),
    endReason: internal(z.enum(VOICE_END_REASONS).optional()),
    talkSeconds: internal(z.number().int().min(0).max(VOICE_CALL_MAX_SECONDS).optional()),
    /** Whether the words that an AI is speaking were said. */
    disclosurePlayed: internal(z.boolean()),
  })
  .strict()
  .refine((e) => (e.kind === "ended") === (e.endReason !== undefined), {
    message: "an end has a reason, and nothing else has one",
    path: ["endReason"],
  });
export type VoiceCallEvent = z.infer<typeof VoiceCallEvent>;

export interface VoiceCallHandle {
  callId: string;
  /** `placed` until the first event. */
  state: "placed" | VoiceEventKind;
  endReason: VoiceEndReason | null;
  idempotencyKey: string;
}

/** A tool that the AI asks for. Check `permission` before you do anything with `input`. */
export interface VoiceToolCall {
  callId: string;
  toolCallId: string;
  tool: string;
  permission: string;
  /** What the AI understood, not what the person proved. */
  input: unknown;
}

/** A delivery of the provider as it was received; the adapter checks its signature. */
export interface VoiceDelivery {
  headers: Record<string, string>;
  body: Uint8Array | string;
}

export interface VoiceProviderTerms {
  keepsText: boolean;
  keepsSound: boolean;
  trainsOnCalls: boolean;
}

export interface VoiceAgentPort extends Port {
  /** What the provider keeps, as it is set in the account today. */
  terms(): Promise<VoiceProviderTerms>;
  placeCall(req: VoiceCallRequest, call?: PortCall): Promise<VoiceCallHandle>;
  callStatus(callId: string, call?: PortCall): Promise<VoiceCallHandle>;
  /** Ends a call, or stops one that has not started. An ended call stays as it is. */
  endCall(callId: string, call?: PortCall): Promise<VoiceCallHandle>;
  /** An event of the provider; the same delivery again gives the same event. */
  receiveEvent(delivery: VoiceDelivery): Promise<VoiceCallEvent>;
  /** A tool the AI asks for. The product answers the provider's request with the result. */
  receiveToolCall(delivery: VoiceDelivery): Promise<VoiceToolCall>;
}

/** Refuses a call that an agent orders, one that starts too late, and permissions already over. */
export function prepareVoiceCall(adapter: string, raw: unknown, now: Date): VoiceCallRequest {
  if ((raw as { orderedBy?: { type?: string } } | null)?.orderedBy?.type === "agent")
    throw new PortError("IPB-SEC-004", PORT, { adapter, detail: "an agent never orders a call" });
  const req = VoiceCallRequest.parse(raw);
  const refuse = (detail: string) => new PortError("IPB-PORT-003", PORT, { adapter, detail });
  const wait = Date.parse(req.startBefore) - now.getTime();
  if (wait <= 0 || wait > VOICE_START_WITHIN_SECONDS * 1000)
    throw refuse(`the call starts within ${VOICE_START_WITHIN_SECONDS} seconds`);
  if (req.tools.some((t) => Date.parse(t.expiresAt) <= now.getTime()))
    throw refuse("a permission is already over");
  return req;
}

/** Refuses a provider that keeps anything of a call. */
export function assertVoiceTerms(adapter: string, t: VoiceProviderTerms): void {
  if (t.keepsText !== false || t.keepsSound !== false || t.trainsOnCalls !== false)
    throw new PortError("IPB-PORT-003", PORT, {
      adapter,
      detail: "the provider keeps text or sound, or trains on calls",
    });
}

/** Whether a tool may run after these events: the person asked for is on the line, told of the AI. */
export function voiceToolsOpen(events: readonly VoiceCallEvent[]): boolean {
  const last = [...events].sort((a, b) => a.seq - b.seq).at(-1);
  return last?.kind === "answered" && last.disclosurePlayed;
}
