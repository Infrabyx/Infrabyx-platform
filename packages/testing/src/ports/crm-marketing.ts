// The CRM_MARKETING contract cases (Operations Hub PR-OH-32; R1-D-604), for every adapter.
import { expect } from "vitest";
import type {
  CrmMarketingPort,
  MarketingChannel,
  MarketingHolding,
  MarketingPerson,
} from "@infrabyx/contracts/ports";
import type { ContractCase } from "../contract.js";

export { FakeCrmMarketing } from "@infrabyx/fakes";

/** Everybody the provider holds, over all pages. */
export async function everyMarketingPerson(p: CrmMarketingPort): Promise<MarketingHolding[]> {
  const all: MarketingHolding[] = [];
  let cursor: string | undefined;
  do {
    const r = await p.people(cursor);
    all.push(...r.people);
    cursor = r.next;
  } while (cursor);
  return all;
}

export interface CrmMarketingContractOptions {
  /** The person says no at the provider, as its own page or message would do it. */
  sayNo(p: CrmMarketingPort, ref: string, channel: MarketingChannel): Promise<void>;
}

const person = (n: number, over: Partial<MarketingPerson> = {}): MarketingPerson => ({
  ref: `per_contract_${String(n)}`,
  email: `person${String(n)}@example.com`,
  lists: ["newsletter"],
  consent: { email: `cns_${String(n)}` },
  ...over,
});

export function crmMarketingContractCases(
  o: CrmMarketingContractOptions,
): Array<ContractCase<CrmMarketingPort>> {
  const one = async (p: CrmMarketingPort, ref: string) =>
    (await everyMarketingPerson(p)).find((h) => h.ref === ref);
  return [
    {
      name: "reads back everybody it was given, with the lists of the last change, and removes",
      method: "people",
      async run(p) {
        await p.put([person(1), person(2), person(3), person(4), person(5)]);
        await p.put([person(2, { lists: ["events", "newsletter"] })]);
        const refs = (await everyMarketingPerson(p)).map((h) => h.ref);
        for (let i = 1; i <= 5; i++)
          expect(refs.filter((r) => r === person(i).ref)).toHaveLength(1);
        expect([...(await one(p, person(2).ref))!.lists].sort()).toEqual(["events", "newsletter"]);
        await p.remove(person(3).ref);
        await p.remove(person(3).ref);
        expect(await one(p, person(3).ref)).toBeUndefined();
      },
    },
    {
      name: "a no from either side stays when the person is sent again, until a newer consent",
      method: "refuse",
      async run(p) {
        const since = new Date(Date.now() - 1000).toISOString();
        const [mine, theirs] = [person(11), person(12)];
        await p.put([mine, theirs]);
        await p.refuse(mine.ref, ["email"]);
        await o.sayNo(p, theirs.ref, "email");
        const taken = await p.refusalsSince(since);
        expect(taken.some((r) => r.ref === theirs.ref && r.channel === "email")).toBe(true);
        for (const again of [mine, theirs]) {
          expect(await p.put([again])).toEqual([{ ref: again.ref, refused: ["email"] }]);
          expect((await one(p, again.ref))?.channels).toEqual([]);
          await p.remove(again.ref);
          expect(await p.put([again])).toEqual([{ ref: again.ref, refused: ["email"] }]);
        }
        const allow = (consentAt: string) =>
          p.allowAgain({ ref: mine.ref, channel: "email", consentId: "cns_new", consentAt });
        await expect(allow("2020-01-01T00:00:00Z")).rejects.toThrow();
        expect((await one(p, mine.ref))?.channels).toEqual([]);
        await allow(new Date(Date.now() + 1000).toISOString());
        expect((await one(p, mine.ref))?.channels).toEqual(["email"]);
      },
    },
    {
      name: "refuses a person without consent, or an address that no consent covers",
      method: "put",
      async run(p) {
        await expect(p.put([person(21, { consent: {} })])).rejects.toThrow();
        await expect(p.put([person(22, { mobile: "+919900000022" })])).rejects.toThrow();
        expect(await one(p, person(21).ref)).toBeUndefined();
      },
    },
  ];
}
