// FX contract cases (Equator PR-EQ-1003; ADR-0022; R1-D-747).
import { expect } from "vitest";
import { FxRate, type FxPort } from "@infrabyx/contracts/ports";
import type { ContractCase } from "../contract.js";
import type { PublishedRate } from "@infrabyx/fakes";
export { type PublishedRate, FakeFx } from "@infrabyx/fakes";

/** Publishes a rate at the source under test. */
export interface FxScript {
  publish(r: PublishedRate): void;
}

export function fxContractCases(s: FxScript): ContractCase<FxPort>[] {
  return [
    {
      name: "answers the last rate published on or before the day, with its own day and hash",
      async run(p) {
        s.publish({ currency: "USD", on: "2026-12-24", inr: "90.1234" });
        s.publish({ currency: "USD", on: "2026-12-28", inr: "90.5" });
        s.publish({ currency: "JPY", on: "2026-12-28", inr: "58.01", per: 100 });
        const monday = await p.referenceRate({ currency: "USD", day: "2026-12-28" });
        expect(FxRate.parse(monday)).toMatchObject({ on: "2026-12-28", inr: "90.5", per: 1 });
        const holiday = await p.referenceRate({ currency: "USD", day: "2026-12-27" });
        expect(holiday).toMatchObject({ on: "2026-12-24", inr: "90.1234" });
        expect(holiday.sha256).not.toBe(monday.sha256);
        expect((await p.referenceRate({ currency: "JPY", day: "2026-12-29" })).per).toBe(100);
      },
    },
    {
      name: "refuses an old rate, a currency nobody publishes, and INR against itself",
      async run(p) {
        s.publish({ currency: "EUR", on: "2026-11-02", inr: "100" });
        for (const [currency, day] of [
          ["EUR", "2026-11-13"],
          ["EUR", "2026-11-01"],
          ["SGD", "2026-11-02"],
        ] as const)
          await expect(p.referenceRate({ currency, day }), `${currency} ${day}`).rejects.toThrow(
            expect.objectContaining({ code: "IPB-PORT-005" }),
          );
        await expect(
          p.referenceRate({ currency: "INR", day: "2026-11-02" } as never),
        ).rejects.toThrow();
      },
    },
  ];
}
