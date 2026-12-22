// Build internal CloudEvents envelopes (IPB-10-37) for the kernel packages' outbox writes.
// Cross-product events use the Ecosystem envelope and are built by the products (D-13).
import {
  InternalEnvelope,
  PLATFORM_EVENTS,
  type PlatformEventName,
} from "@infrabyx/contracts/events";
import type { DataClass } from "@infrabyx/contracts/data-class";
import { hashedActorId, sha256Hex, ulid, type SecretKey } from "@infrabyx/crypto";

export const EVENT_SCHEMA_BASE = "https://developers.infrabyx.in/events";

/** A W3C trace ID (trace-id of a `traceparent`): 32 hex digits, not all zero. */
const W3C_TRACE_ID = /^[0-9a-f]{32}$/;
const ZERO_TRACE_ID = "0".repeat(32);

/**
 * The `traceid` an event carries for a context's trace ID (PR-FBX-984, R1-D-527). A W3C trace ID is kept (in lower
 * case); any other value, such as a caller's request ID (`req-<uuidv7>`), maps to the first 32 hex digits of
 * SHA-256 over `trace:<id>`, the same for the same ID, so the event stays traceable to the request. The audit
 * ledger keeps the context's trace ID as sent: only the event's envelope field takes the derived form.
 */
export function eventTraceIdOf(traceId: string): string {
  const lower = traceId.toLowerCase();
  if (W3C_TRACE_ID.test(lower) && lower !== ZERO_TRACE_ID) return lower;
  return sha256Hex(`trace:${traceId}`).slice(0, 32);
}

export interface InternalEventInput {
  product: string;
  event: PlatformEventName | { module: string; name: string; version?: number };
  tenantId: string;
  data: Record<string, unknown>;
  dataclass?: DataClass;
  subject?: string;
  actorId?: string;
  /** HMAC key for the hashed `actorid` (PL1-C-02); without it `actorid` is omitted. */
  pseudonymKey?: SecretKey;
  /** The context's trace ID; the envelope carries `eventTraceIdOf(traceId)`. */
  traceId?: string;
  time?: Date;
  environment?: "live" | "test";
}

export function internalEvent(input: InternalEventInput): InternalEnvelope {
  const e =
    typeof input.event === "string"
      ? { ...PLATFORM_EVENTS[input.event], version: 1 }
      : { version: 1, ...input.event };
  const product = input.product.toLowerCase();
  const type = `in.${product}.${e.module}.${e.name}.v${e.version}`;
  const env: Record<string, unknown> = {
    specversion: "1.0",
    id: ulid((input.time ?? new Date()).getTime()),
    source: `/infrabyx/${product}/${e.module}`,
    type,
    time: (input.time ?? new Date()).toISOString(),
    datacontenttype: "application/json",
    dataschema: `${EVENT_SCHEMA_BASE}/${type}.schema.json`,
    tenantid: input.tenantId,
    dataclass: input.dataclass ?? "INTERNAL",
    data: input.data,
  };
  if (input.subject) env.subject = input.subject;
  if (input.traceId) env.traceid = eventTraceIdOf(input.traceId);
  if (input.actorId && input.pseudonymKey)
    env.actorid = hashedActorId(input.pseudonymKey, input.actorId);
  if (input.environment) env.environment = input.environment;
  return InternalEnvelope.parse(env);
}
