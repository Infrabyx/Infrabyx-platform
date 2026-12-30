// The channel between two Infrabyx products (LawDocs PR-LD-68 (1); R1-D-771; Ecosystem Spec §3.1,
// §3.4 to §3.6): send one message, and ask for those that were missed. `HttpProductChannel` in
// `@infrabyx/connectors/egress` does it over mutual TLS with an RFC 9421 signature;
// `ProductChannelStandIn` in `@infrabyx/fakes` does it in memory.
//
// It is no port of IPB-01: the other side is our own product, so there is no vendor to exchange. It
// carries a message and decides nothing: what may go to whom is the link's (§4.1) and the product's.
import { z } from "zod";
import { EcosystemEnvelope } from "./envelope.js";
import { isRegulatedMessage } from "./regulated.js";

export type ProductWebhookOutcome =
  /** 2xx: the other side has written it down. */
  | { outcome: "delivered"; status: number }
  /** Try again at `nextAttemptAt`. */
  | { outcome: "retry"; reason: string; status?: number; retryAfterSeconds?: number }
  /** 410: the other side has closed this address. Send nothing more there and tell somebody. */
  | { outcome: "gone"; status: 410 }
  /** Nothing was sent, and trying again will not help: the call or the set-up is wrong. */
  | { outcome: "refused"; reason: string };

/** One page of messages that were missed. */
export type MissedEvents =
  | {
      outcome: "page";
      /** In the order the producer wrote them. Give each to your inbox, which knows the old ones. */
      events: EcosystemEnvelope[];
      /** Ask again from here: at once while `more`, else the next time you have missed something. */
      after: string;
      more: boolean;
    }
  | Exclude<ProductWebhookOutcome, { outcome: "delivered" } | { outcome: "gone" }>;

export interface MissedEventsQuery {
  /** The id of the last message that you have, or the `after` of the page before. */
  after: string;
  /** The full types you want, such as `in.infrabyx.ops.EntitlementChanged.v1`: 1 to 50. */
  types: readonly string[];
  /** 1 to 500; default 50. */
  limit?: number;
}

export interface ProductChannel {
  /** The other product, as you name it. */
  readonly product: string;
  /** One attempt. A regulated message gets its detached JWS here, made anew each time. */
  send(event: EcosystemEnvelope, opts?: { signal?: AbortSignal }): Promise<ProductWebhookOutcome>;
  /**
   * `GET /v1/events?after=…&types=…`. A regulated message is never in the page: the producer sends
   * it again on its own, with its signature (§3.6).
   */
  missed(q: MissedEventsQuery, opts?: { signal?: AbortSignal }): Promise<MissedEvents>;
}

/** What the outbox relay's `deliver` throws when a message did not arrive (`throwUnlessDelivered`). */
export class NotDeliveredError extends Error {
  /** `IPB-PORT-002`: try again. `IPB-PORT-003`: a retry cannot help, so the relay parks it. */
  readonly code: "IPB-PORT-002" | "IPB-PORT-003";
  readonly meta: { reason: string; retryAfterSeconds?: number };
  constructor(o: Exclude<ProductWebhookOutcome, { outcome: "delivered" }>) {
    const reason = o.outcome === "gone" ? "gone" : o.reason;
    super(`the message was not delivered (${reason})`);
    this.name = "NotDeliveredError";
    this.code = o.outcome === "retry" ? "IPB-PORT-002" : "IPB-PORT-003";
    this.meta = {
      reason,
      ...(o.outcome === "retry" && o.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: o.retryAfterSeconds }
        : {}),
    };
  }
}

/** For `OutboxRelay({ growingPauses: true, deliver: async (_s, e) => throwUnlessDelivered(…) })`. */
export function throwUnlessDelivered(o: ProductWebhookOutcome): void {
  if (o.outcome !== "delivered") throw new NotDeliveredError(o);
}

// ---- The other side: answering `GET /v1/events` --------------------------------------------------

export const MISSED_EVENTS_PATH = "/v1/events";
export const MISSED_EVENTS_LIMIT = 50;
export const MISSED_EVENTS_MAX_LIMIT = 500;
export const MISSED_EVENTS_MAX_TYPES = 50;

const CURSOR = /^[A-Za-z0-9_.~=-]{1,512}$/;
const TYPE = /^in\.infrabyx\.[a-z][a-z0-9-]*\.[A-Z][A-Za-z0-9]*\.v[1-9]\d{0,2}$/;

/** The path and query of one call, in the one order that both sides use. */
export function missedEventsQuery(q: MissedEventsQuery): string {
  const limit = q.limit ?? MISSED_EVENTS_LIMIT;
  if (
    !CURSOR.test(q.after) ||
    q.types.length < 1 ||
    q.types.length > MISSED_EVENTS_MAX_TYPES ||
    !q.types.every((t) => TYPE.test(t)) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MISSED_EVENTS_MAX_LIMIT
  )
    throw new RangeError("after, 1 to 50 full event types and a limit from 1 to 500 are needed");
  const p = new URLSearchParams({ after: q.after, types: q.types.join(","), limit: String(limit) });
  return `?${p.toString()}`;
}

/** What a caller asked for, or `null` where it is not this call (answer 400). */
export function parseMissedEventsQuery(pathAndQuery: string): Required<MissedEventsQuery> | null {
  const at = pathAndQuery.indexOf("?");
  if (at < 0) return null;
  const p = new URLSearchParams(pathAndQuery.slice(at + 1));
  for (const name of ["after", "types", "limit"]) if (p.getAll(name).length > 1) return null;
  const limit = p.get("limit") ?? String(MISSED_EVENTS_LIMIT);
  const q = {
    after: p.get("after") ?? "",
    types: (p.get("types") ?? "").split(","),
    limit: /^\d{1,3}$/.test(limit) ? Number(limit) : 0,
  };
  try {
    missedEventsQuery(q);
    return q;
  } catch {
    return null;
  }
}

/** The answer of the call (IPB-10-05). */
export const MissedEventsPage = z.object({
  data: z.array(EcosystemEnvelope).max(MISSED_EVENTS_MAX_LIMIT),
  next_cursor: z.string().regex(CURSOR).nullable(),
  has_more: z.boolean(),
  /** The last message that was looked at, also one that was left out: ask from here the next time. */
  through: z.string().regex(CURSOR).nullable(),
});
export type MissedEventsPage = z.infer<typeof MissedEventsPage>;

/**
 * The answer, from what your log holds after the cursor: read at most `limit + 1` rows, in the order
 * they were written, only of the tenants that the link names and of the types asked for. A regulated
 * message is left out of the page and given back in `redeliver`: put it in your outbox again, so
 * that it goes on its own with its signature (Spec §3.6).
 */
export function missedEventsPage(
  rows: readonly EcosystemEnvelope[],
  limit: number,
): { page: MissedEventsPage; redeliver: EcosystemEnvelope[] } {
  const here = rows.slice(0, limit);
  const more = rows.length > limit;
  return {
    page: {
      data: here.filter((e) => !isRegulatedMessage(e.type)),
      next_cursor: more ? (here.at(-1)?.id ?? null) : null,
      has_more: more,
      through: here.at(-1)?.id ?? null,
    },
    redeliver: here.filter((e) => isRegulatedMessage(e.type)),
  };
}
