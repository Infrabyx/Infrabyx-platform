// The CRM_MARKETING fake (Operations Hub PR-OH-32; R1-D-604): a marketing provider in memory. A test makes
// a person say no at the provider with `unsubscribe`.
import { PortError } from "@infrabyx/contracts/errors";
import {
  MARKETING_CHANNELS,
  MarketingPerson,
  type AdapterDescriptor,
  type CrmMarketingPort,
  type MarketingChannel,
  type MarketingHolding,
  type MarketingRefusal,
  type PortHealth,
} from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";

const PAGE = 2;

export class FakeCrmMarketing implements CrmMarketingPort {
  readonly descriptor: AdapterDescriptor = {
    port: "CRM_MARKETING",
    adapter: "fake-crm-marketing",
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };
  private readonly held = new Map<string, MarketingPerson>();
  /** `ref/channel` with the moment of the "no". It outlives the person's removal. */
  private readonly noes = new Map<string, string>();
  private readonly events: MarketingRefusal[] = [];

  async health(): Promise<PortHealth> {
    return { status: "up", latency_ms: 0, checked_at: new Date().toISOString() };
  }
  async put(people: readonly MarketingPerson[]) {
    if (people.length > 500)
      throw new PortError("IPB-PORT-001", "CRM_MARKETING", { detail: "at most 500 people" });
    const all = people.map((p) => MarketingPerson.parse(p));
    return all.map((p) => {
      this.held.set(p.ref, p);
      return {
        ref: p.ref,
        refused: MARKETING_CHANNELS.filter((c) => p.consent[c] && this.noes.has(`${p.ref}/${c}`)),
      };
    });
  }
  async refuse(ref: string, channels: readonly MarketingChannel[]): Promise<void> {
    for (const c of channels) this.noes.set(`${ref}/${c}`, new Date().toISOString());
  }
  async allowAgain(r: {
    ref: string;
    channel: MarketingChannel;
    consentId: string;
    consentAt: string;
  }): Promise<void> {
    const no = this.noes.get(`${r.ref}/${r.channel}`);
    if (no && Date.parse(r.consentAt) <= Date.parse(no))
      throw new PortError("IPB-PORT-001", "CRM_MARKETING", {
        detail: "the consent is older than the person's no",
        meta: { reason: "consent_older_than_refusal" },
      });
    this.noes.delete(`${r.ref}/${r.channel}`);
  }
  async remove(ref: string): Promise<void> {
    this.held.delete(ref);
  }
  async people(cursor?: string): Promise<{ people: MarketingHolding[]; next?: string }> {
    const all = [...this.held.values()].sort((a, b) => (a.ref < b.ref ? -1 : 1));
    const rest = cursor ? all.filter((p) => p.ref > cursor) : all;
    const page = rest.slice(0, PAGE);
    return {
      people: page.map((p) => ({
        ref: p.ref,
        lists: [...new Set(p.lists)],
        channels: MARKETING_CHANNELS.filter((c) => p.consent[c] && !this.noes.has(`${p.ref}/${c}`)),
      })),
      ...(rest.length > PAGE ? { next: page.at(-1)!.ref } : {}),
    };
  }
  async refusalsSince(since: string): Promise<MarketingRefusal[]> {
    return this.events.filter((e) => Date.parse(e.at) >= Date.parse(since));
  }

  /** The person says no at the provider, for example with the link in a message. */
  unsubscribe(
    ref: string,
    channel: MarketingChannel,
    reason: MarketingRefusal["reason"] = "unsubscribed",
  ): MarketingRefusal {
    const at = new Date().toISOString();
    const event = { id: newId("mkt"), ref, channel, reason, at };
    this.noes.set(`${ref}/${channel}`, at);
    this.events.push(event);
    return event;
  }
}
