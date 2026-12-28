// A small registry shape for the Ecosystem domains whose data schemas live in one file each
// (`risk-events.ts`, `grievance-events.ts`, `portability-events.ts`; R1-D-414): the event's type,
// its data schema, the fields of the Specification's idempotency key in its order, and whether
// §3.6 makes it a regulated (signed) message. `GRC_EVENTS` keeps its own shape (it has a direction).
import type { z } from "zod";
import { ECOSYSTEM_TYPE_REGEX } from "./envelope.js";
import { REGULATED_MESSAGE_EVENTS } from "./regulated.js";

export interface DomainEventSpec {
  /** The Ecosystem type, `in.infrabyx.<domain>.<Event>.v1`. */
  type: string;
  schema: z.ZodType;
  /** The fields of the Specification's idempotency key, in its order. */
  idempotency: readonly string[];
  /** Fields of that key that join it only when the data holds them; absent for most events. */
  idempotencyWhenGiven?: readonly string[];
  /** A regulated message (§3.6): RFC 9421 in transit and a detached JWS stored with it. */
  regulated: boolean;
}

/** One event of `domain` at major version 1. */
export function domainEventSpec(
  domain: string,
  name: string,
  schema: z.ZodType,
  idempotency: readonly string[],
  idempotencyWhenGiven?: readonly string[],
): DomainEventSpec {
  const type = `in.infrabyx.${domain}.${name}.v1`;
  if (!ECOSYSTEM_TYPE_REGEX.test(type)) throw new RangeError(`not an Ecosystem type: ${type}`);
  return Object.freeze({
    type,
    schema,
    idempotency: Object.freeze([...idempotency]),
    ...(idempotencyWhenGiven
      ? { idempotencyWhenGiven: Object.freeze([...idempotencyWhenGiven]) }
      : {}),
    regulated: (REGULATED_MESSAGE_EVENTS as readonly string[]).includes(name),
  });
}

/**
 * The idempotency key of one event's data, as `field=value` pairs joined by `|` (the form
 * `grcIdempotencyKey` uses). A key field that is missing is refused, never keyed as "undefined".
 */
export function domainIdempotencyKey(
  spec: DomainEventSpec,
  data: Readonly<Record<string, unknown>>,
): string {
  const given = (spec.idempotencyWhenGiven ?? []).filter((f) => data[f] !== undefined);
  return [...spec.idempotency, ...given]
    .map((f) => {
      const v = data[f];
      if (v === undefined || v === null || typeof v === "object")
        throw new RangeError(`idempotency field ${f} is missing or not a scalar`);
      return `${f}=${String(v)}`;
    })
    .join("|");
}
