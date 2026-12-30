// `ProductChannelStandIn`: the other Infrabyx product in memory (LawDocs PR-LD-68; R1-D-771). It keeps
// what was sent, answers as you tell it, and gives the messages that you put in as missed ones. It
// signs and checks nothing: the checks of what comes in are `ProductChannelReceiver`'s.
import {
  EcosystemEnvelope,
  MISSED_EVENTS_LIMIT,
  missedEventsPage,
  missedEventsQuery,
  type MissedEvents,
  type MissedEventsQuery,
  type ProductChannel,
  type ProductWebhookOutcome,
} from "@infrabyx/contracts/events";

export class ProductChannelStandIn implements ProductChannel {
  /** What arrived, each once, in order. */
  readonly sent: EcosystemEnvelope[] = [];
  /** The other product's log, in the order it wrote it. */
  readonly log: EcosystemEnvelope[] = [];
  /** The regulated messages that were asked for: the other product sends each again on its own. */
  readonly redelivered: EcosystemEnvelope[] = [];
  /** The answers of the next attempts, first one first; then it takes everything. */
  readonly answers: Exclude<ProductWebhookOutcome, { outcome: "delivered" }>[] = [];

  constructor(readonly product = "OPERATIONS_HUB") {}

  async send(event: EcosystemEnvelope): Promise<ProductWebhookOutcome> {
    if (!EcosystemEnvelope.safeParse(event).success)
      return { outcome: "refused", reason: "not_an_event" };
    const next = this.answers.shift();
    if (next) return next;
    if (!this.sent.some((e) => e.id === event.id)) this.sent.push(structuredClone(event));
    return { outcome: "delivered", status: 202 };
  }

  async missed(q: MissedEventsQuery): Promise<MissedEvents> {
    missedEventsQuery(q);
    const next = this.answers.shift();
    if (next) return next.outcome === "gone" ? { outcome: "refused", reason: "status_410" } : next;
    const limit = q.limit ?? MISSED_EVENTS_LIMIT;
    const from = this.log.findIndex((e) => e.id === q.after) + 1;
    const rows = this.log.slice(from).filter((e) => q.types.includes(e.type));
    const { page, redeliver } = missedEventsPage(rows.slice(0, limit + 1), limit);
    this.redelivered.push(...redeliver);
    return {
      outcome: "page",
      events: structuredClone(page.data),
      after: page.next_cursor ?? page.through ?? q.after,
      more: page.has_more,
    };
  }
}
