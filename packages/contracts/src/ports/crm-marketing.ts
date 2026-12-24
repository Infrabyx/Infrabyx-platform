// CRM_MARKETING port (Operations Hub PR-OH-32; IPB-01-14; IPB-DEV-05; R1-D-604): the people a product may
// write to about its offers, at a marketing provider. Interface, fake and contract cases only: an adapter
// needs a vendor account, which is the owner's decision. The product stays the one record of who agreed: it
// sends a person only with the consent that allows it, and a "no" goes both ways. The provider's list never
// adds consent; `people` reads everybody back, so that the product can compare and correct.
import { z } from "zod";
import type { Port, PortCall } from "./common.js";
import { classed, recipient } from "./payload-class.js";

const internal = <T extends z.ZodType>(s: T): T => classed(s, "INTERNAL");
export const MARKETING_CHANNELS = ["email", "sms", "whatsapp"] as const;
export type MarketingChannel = (typeof MARKETING_CHANNELS)[number];
const ListKey = internal(z.string().regex(/^[a-z][a-z0-9_-]{0,62}$/));
export const MarketingRef = internal(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/));

export const MarketingPerson = z
  .object({
    /** The product's own reference, never an address or a number. */
    ref: MarketingRef,
    email: recipient(z.email().max(254).optional()),
    mobile: recipient(
      z
        .string()
        .regex(/^\+[1-9][0-9]{7,14}$/)
        .optional(),
    ),
    /** For the greeting only. */
    firstName: classed(z.string().trim().min(1).max(100).optional(), "CONFIDENTIAL"),
    /** Every list the person is on; one left out is left. */
    lists: internal(z.array(ListKey).max(50)),
    /** For each channel that may be used, the consent artefact that allows it. */
    consent: internal(z.partialRecord(z.enum(MARKETING_CHANNELS), z.string().min(1).max(200))),
  })
  .strict()
  .superRefine((p, c) => {
    if (!Object.keys(p.consent).length)
      c.addIssue({ code: "custom", path: ["consent"], message: "no consent, so not sent" });
    if (p.consent.email && !p.email)
      c.addIssue({ code: "custom", path: ["email"], message: "missing" });
    if ((p.consent.sms || p.consent.whatsapp) && !p.mobile)
      c.addIssue({ code: "custom", path: ["mobile"], message: "missing" });
    if (p.email && !p.consent.email)
      c.addIssue({ code: "custom", path: ["email"], message: "no consent for e-mail" });
    if (p.mobile && !p.consent.sms && !p.consent.whatsapp)
      c.addIssue({ code: "custom", path: ["mobile"], message: "no consent for messages" });
  });
export type MarketingPerson = z.infer<typeof MarketingPerson>;

/** A "no" that the provider took: an unsubscribe link, a STOP message, a complaint or a dead address. */
export interface MarketingRefusal {
  /** The provider's own id of the event: a second delivery of it changes nothing. */
  id: string;
  ref: string;
  channel: MarketingChannel;
  reason: "unsubscribed" | "complaint" | "bounced";
  at: string;
}
/** A person as the provider holds them. No address: the product has it. */
export interface MarketingHolding {
  ref: string;
  lists: string[];
  /** The channels on which the provider would still send. */
  channels: MarketingChannel[];
}

export interface CrmMarketingPort extends Port {
  /**
   * Add people or change them, up to 500. A "no" at the provider stays: such a channel is in `refused`,
   * and only `allowAgain`, on a newer consent, opens it.
   */
  put(
    people: readonly MarketingPerson[],
    call?: PortCall,
  ): Promise<{ ref: string; refused: MarketingChannel[] }[]>;
  /** The product's "no", at once. A person the provider does not hold is no error. */
  refuse(ref: string, channels: readonly MarketingChannel[], call?: PortCall): Promise<void>;
  /** The person agreed again after a "no"; the consent must be newer than it. */
  allowAgain(
    r: { ref: string; channel: MarketingChannel; consentId: string; consentAt: string },
    call?: PortCall,
  ): Promise<void>;
  /** Remove the person from the provider altogether (erasure, or no longer a contact). */
  remove(ref: string, call?: PortCall): Promise<void>;
  /** Everybody the provider holds, page by page. */
  people(cursor?: string, call?: PortCall): Promise<{ people: MarketingHolding[]; next?: string }>;
  /** What the provider took since a moment, for a product that missed a webhook. */
  refusalsSince(since: string, call?: PortCall): Promise<MarketingRefusal[]>;
}

export interface MarketingDifference {
  /** Held by the provider and not to be: remove. */
  remove: string[];
  /** The provider would send where the product has a "no" or no consent: refuse. */
  refuse: { ref: string; channel: MarketingChannel }[];
  /** Missing at the provider, or on other lists: put. */
  put: string[];
}
/** Compares everybody read back with the people a product wants there. */
export function marketingDifference(
  wanted: readonly MarketingPerson[],
  held: readonly MarketingHolding[],
): MarketingDifference {
  const want = new Map(wanted.map((p) => [p.ref, p]));
  const have = new Map(held.map((h) => [h.ref, h]));
  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && new Set([...a, ...b]).size === a.length;
  return {
    remove: held.filter((h) => !want.has(h.ref)).map((h) => h.ref),
    refuse: held.flatMap((h) => {
      const w = want.get(h.ref);
      return w
        ? h.channels.filter((c) => !w.consent[c]).map((channel) => ({ ref: h.ref, channel }))
        : [];
    }),
    put: wanted
      .filter((p) => !have.has(p.ref) || !same([...new Set(p.lists)], have.get(p.ref)!.lists))
      .map((p) => p.ref),
  };
}
