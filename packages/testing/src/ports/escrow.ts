// ESCROW contract cases (Equator PR-EQ-1002; ADR-0022; R1-D-747): every adapter pays one of the two
// sides, once for each number, never more than it holds, and its daily list adds up.
import { expect } from "vitest";
import { EscrowDayLine, type EscrowAccountSpec, type EscrowPort } from "@infrabyx/contracts/ports";
import type { ContractCase } from "../contract.js";
export { FakeEscrow } from "@infrabyx/fakes";

/** What the partner's side does, on the adapter under test (the fake's controls, or a sandbox's). */
export interface EscrowScript {
  payIn(accountId: string, amountMinor: number, fromName?: string): { creditId: string };
  settle(accountId: string, number: number, failure?: string): void;
  setState(accountId: string, state: "open" | "frozen" | "closed"): void;
  /** India's day of the movements. */
  day(): string;
}

let n = 0;
const account = (): EscrowAccountSpec => ({
  accountRef: `case-${++n}`,
  depositor: { partyRef: "pty_dep", name: "Asha Traders", bankAccountRef: "ba_dep" },
  beneficiary: { partyRef: "pty_ben", name: "Bharat Supplies", bankAccountRef: "ba_ben" },
  currency: "INR",
  targetMinor: 50_000_00,
});
const instruction = (accountId: string, number: number, amountMinor: number) => ({
  accountId,
  number,
  kind: "RELEASE" as const,
  amountMinor,
  basisSha256: "a".repeat(64),
  authorisation: {
    approvalRef: "apr_release_1",
    initiatedBy: { principalId: "usr_checker", principalType: "user" as const },
  },
});
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; meta?: { reason?: string } }) => [e.code, e.meta?.reason],
  );

export function escrowContractCases(s: EscrowScript): ContractCase<EscrowPort>[] {
  return [
    {
      name: "opens one account for a reference, says where to pay in and what came in",
      async run(p) {
        const spec = account();
        const a = await p.openAccount(spec);
        expect(a).toMatchObject({ state: "open", balanceMinor: 0, currency: "INR" });
        expect(a.payIn?.accountNumber.length).toBeGreaterThan(0);
        expect((await p.openAccount(spec)).accountId).toBe(a.accountId);
        expect(await refusal(p.openAccount({ ...spec, targetMinor: 1 }))).toEqual([
          "IPB-PORT-004",
          undefined,
        ]);
        s.payIn(a.accountId, 30_000_00);
        s.payIn(a.accountId, 5_000_00, "Somebody Else");
        expect((await p.credits(a.accountId)).map((c) => c.fromDepositor)).toEqual([true, false]);
        expect((await p.account(a.accountId)).balanceMinor).toBe(35_000_00);
        const same = { ...spec, accountRef: "x", beneficiary: spec.depositor };
        await expect(p.openAccount(same)).rejects.toThrow();
        expect((await refusal(p.account("esc_unknown")))?.[0]).toBe("IPB-PORT-005");
      },
    },
    {
      name: "pays once for each number, and says what became of it when the answer was lost",
      async run(p) {
        const { accountId } = await p.openAccount(account());
        s.payIn(accountId, 1_000_00);
        const first = await p.instruct(instruction(accountId, 1, 600_00));
        expect(first.state).toBe("accepted");
        expect(await p.instruct(instruction(accountId, 1, 600_00))).toEqual(first);
        expect((await p.account(accountId)).balanceMinor).toBe(400_00);
        const other = instruction(accountId, 1, 100_00);
        expect((await refusal(p.instruct(other)))?.[0]).toBe("IPB-PORT-004");
        s.settle(accountId, 1);
        expect(await p.findInstruction(accountId, 1)).toMatchObject({
          status: "found",
          result: { state: "paid", utr: expect.any(String) },
        });
        expect(await p.findInstruction(accountId, 2)).toEqual({ status: "absent" });
      },
    },
    {
      name: "refuses more than it holds, a frozen account, an agent and a missing approval",
      async run(p) {
        const { accountId } = await p.openAccount(account());
        s.payIn(accountId, 1_000_00);
        const go = instruction(accountId, 1, 1_000_01);
        expect(await refusal(p.instruct(go))).toEqual(["IPB-PORT-001", "balance"]);
        s.setState(accountId, "frozen");
        const ok = instruction(accountId, 1, 1_000_00);
        expect(await refusal(p.instruct(ok))).toEqual(["IPB-PORT-001", "not_open"]);
        s.setState(accountId, "open");
        const agent = {
          ...ok,
          authorisation: {
            ...ok.authorisation,
            initiatedBy: { principalId: "agt_1", principalType: "agent" },
          },
        };
        expect((await refusal(p.instruct(agent as never)))?.[0]).toBe("IPB-SEC-004");
        const { authorisation: _a, ...bare } = ok;
        expect((await refusal(p.instruct(bare as never)))?.[0]).toBe("IPB-UX-004");
        await expect(p.instruct({ ...ok, payTo: "ba_thief" } as never)).rejects.toThrow();
        expect((await p.account(accountId)).balanceMinor).toBe(1_000_00);
      },
    },
    {
      name: "gives a daily list that adds up, with what was paid and what failed left out",
      async run(p) {
        const { accountId } = await p.openAccount(account());
        const { creditId } = s.payIn(accountId, 1_000_00);
        await p.instruct(instruction(accountId, 1, 600_00));
        await p.instruct({ ...instruction(accountId, 2, 100_00), kind: "RETURN" });
        await p.instruct(instruction(accountId, 3, 300_00));
        s.settle(accountId, 1);
        s.settle(accountId, 2);
        s.settle(accountId, 3, "account closed");
        expect((await p.account(accountId)).balanceMinor).toBe(300_00);
        const line = (await p.dailyList(s.day())).find((l) => l.accountId === accountId);
        expect(EscrowDayLine.parse(line)).toMatchObject({
          openingMinor: 0,
          inMinor: 1_000_00,
          releasedMinor: 600_00,
          returnedMinor: 100_00,
          closingMinor: 300_00,
          creditIds: [creditId],
          instructions: [1, 2],
        });
      },
    },
  ];
}
