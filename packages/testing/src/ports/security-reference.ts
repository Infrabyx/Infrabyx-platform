// SECURITY_REFERENCE contract cases (Finbyx PR-FBX-930, 931; ADR-0023; R1-D-751).
import { expect } from "vitest";
import {
  CorporateAction,
  ListingsFile,
  codeOfIsin,
  type SecurityReferencePort,
} from "@infrabyx/contracts/ports";
import type { PublishedCorporateAction, PublishedListings } from "@infrabyx/fakes";
import type { ContractCase } from "../contract.js";
export {
  FakeSecurityReference,
  type PublishedCorporateAction,
  type PublishedListings,
} from "@infrabyx/fakes";

/** Publishes at the source under test. */
export interface SecurityReferenceScript {
  publishListings(f: PublishedListings): void;
  publishAction(a: PublishedCorporateAction): void;
}

const [A, B] = ["INE000A01012", "INE000B01010"];

export function securityReferenceContractCases(
  s: SecurityReferenceScript,
): ContractCase<SecurityReferencePort>[] {
  return [
    {
      name: "answers the newest list on or before the day, with its own day and hash",
      async run(p) {
        const row = { isin: A, code: "500001", series: "A", active: true };
        s.publishListings({ exchange: "BSE", fileAsOf: "2026-12-24", listings: [row] });
        s.publishListings({
          exchange: "BSE",
          fileAsOf: "2026-12-28",
          listings: [
            { ...row, active: false },
            { ...row, code: "500002" },
          ],
        });
        const holiday = ListingsFile.parse(
          await p.listings({ exchange: "BSE", asOf: "2026-12-27" }),
        );
        expect(holiday).toMatchObject({ asOf: "2026-12-27", fileAsOf: "2026-12-24" });
        const monday = await p.listings({ exchange: "BSE", asOf: "2026-12-28" });
        expect(monday.sourceFileSha256).not.toBe(holiday.sourceFileSha256);
        expect([codeOfIsin(holiday, A), codeOfIsin(monday, A), codeOfIsin(monday, B)]).toEqual([
          "500001",
          "500002",
          null,
        ]);
      },
    },
    {
      name: "refuses a day before the first list, and never answers with another exchange's",
      async run(p) {
        for (const q of [
          { exchange: "BSE", asOf: "2020-01-01" },
          { exchange: "NSE", asOf: "2020-01-01" },
        ] as const)
          await expect(p.listings(q)).rejects.toThrow(
            expect.objectContaining({ code: "IPB-PORT-005" }),
          );
      },
    },
    {
      name: "answers corporate actions by record date, and gives a cancelled one as cancelled",
      async run(p) {
        const bonus: PublishedCorporateAction = {
          id: "bonus-1",
          isin: A,
          kind: "BONUS",
          state: "ANNOUNCED",
          recordDate: "2026-12-15",
          held: 2,
          becomes: [{ isin: A, units: "3", underPledge: true }],
        };
        s.publishAction(bonus);
        s.publishAction({
          ...bonus,
          id: "bonus-2",
          isin: B,
          becomes: [{ ...bonus.becomes[0]!, isin: B }],
        });
        const ask = (isins: string[], from: string, to: string) =>
          p.corporateActions({ isins, from, to });
        const got = await ask([A], "2026-12-15", "2026-12-15");
        expect(got).toHaveLength(1);
        expect(CorporateAction.parse(got[0])).toMatchObject({ id: "bonus-1", held: 2 });
        expect(await ask([A], "2026-12-16", "2026-12-31")).toEqual([]);
        expect(await ask([A, B], "2026-12-01", "2026-12-31")).toHaveLength(2);
        s.publishAction({ ...bonus, state: "CANCELLED" });
        expect(await ask([A], "2026-12-01", "2026-12-31")).toMatchObject([{ state: "CANCELLED" }]);
      },
    },
    {
      name: "refuses a wrong ISIN, no ISIN and more than a year",
      async run(p) {
        const q = { isins: [A], from: "2026-01-01", to: "2026-12-31" };
        for (const wrong of [
          { ...q, isins: [] },
          { ...q, isins: ["INE000A01013"] },
          { ...q, from: "2025-01-01" },
          { ...q, to: "2025-12-31" },
        ])
          await expect(p.corporateActions(wrong)).rejects.toThrow();
      },
    },
  ];
}
