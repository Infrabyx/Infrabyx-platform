// TELEPHONY fake and contract cases (Finbyx PR-FBX-38; ADR-0007; R1-D-97). The fake places no
// call: a test scripts each number's outcome (`answer`, `no_answer`, `busy`, `fail`) and whether
// the disclosure plays; `finish` ends an answered call. Recordings go to an in-memory STORAGE map
// under the request's output prefix, by SHA-256. The cases hold every adapter to the port's rules:
// people place calls (never agents), one call per idempotency key, and no recording kept without
// its disclosure.
// TELEPHONY fake and contract cases (Finbyx PR-FBX-38; ADR-0007; R1-D-97). The fake places no
// call: a test scripts each number's outcome (`answer`, `no_answer`, `busy`, `fail`) and whether
// the disclosure plays; `finish` ends an answered call. Recordings go to an in-memory STORAGE map
// under the request's output prefix, by SHA-256. The cases hold every adapter to the port's rules:
// people place calls (never agents), one call per idempotency key, and no recording kept without
// its disclosure.
import { expect } from "vitest";
import {
  ClickToCallRequest,
  type InboundDelivery,
  type InboundLineConfig,
  type TelephonyPort,
} from "@infrabyx/contracts/ports";
import type { ContractCase } from "../contract.js";
import { type ScriptedOutcome } from "@infrabyx/fakes";
export { type ScriptedOutcome, FakeTelephony } from "@infrabyx/fakes";

/** Scripts outcomes on the adapter under test (the fake's own controls, or a sandbox's). */
export interface TelephonyScript {
  script(to: string, outcome: ScriptedOutcome, o?: { disclosurePlayed?: boolean }): void;
  finish(callId: string, talkSeconds?: number, by?: "agent" | "customer"): void;
  /** Inbound calls (PR-FBX-74): the lines the adapter answers for, and a vendor's delivery. */
  configureInbound?(lines: readonly InboundLineConfig[]): void;
  inbound?(
    line: string,
    from: string,
    o?: { outcome?: ScriptedOutcome; disclosurePlayed?: boolean; callId?: string },
  ): InboundDelivery;
}

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const keepUntil = (retainUntil: string, minRetentionDays?: number) =>
  ({
    enabled: true,
    disclosureId: "call_recording_notice@1",
    retainUntil,
    ...(minRetentionDays ? { minRetentionDays } : {}),
    outputPrefix: "tenant/tnt_a/calls",
  }) as const;

let n = 0;
const request = (to: string, recording = true): ClickToCallRequest => ({
  initiatedBy: { type: "user", id: "usr_collector" },
  agentLine: "ext-101",
  to,
  purpose: "collections.reminder",
  subjectRef: "loan_0001",
  recording: recording
    ? {
        enabled: true,
        disclosureId: "call_recording_notice@1",
        retentionDays: 365,
        outputPrefix: "tenant/tnt_a/calls",
      }
    : { enabled: false },
  maxMinutes: 15,
  idempotencyKey: `call-key-${Date.now()}-${++n}`,
});
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string }) => e.code ?? "error",
  );

export function telephonyContractCases(s: TelephonyScript): ContractCase<TelephonyPort>[] {
  const inboundCases: ContractCase<TelephonyPort>[] =
    s.inbound && s.configureInbound
      ? [
          {
            name: "an inbound call to a conveyed line is reported once per call id, and its recording kept only after the disclosure (PR-FBX-74)",
            async run(p) {
              s.configureInbound!([
                {
                  line: "+918000000001",
                  purpose: "collections.inbound",
                  recording: keepUntil(day(183)),
                },
              ]);
              const d = s.inbound!("+918000000001", "+919811111111");
              const a = await p.receiveInbound!(d);
              expect(a).toMatchObject({
                line: "+918000000001",
                from: "+919811111111",
                purpose: "collections.inbound",
                state: "in_progress",
              });
              expect(await p.receiveInbound!(d)).toEqual(a);
              expect(await code(p.storeRecording(a.callId))).toBe("IPB-PORT-003");
              s.finish(a.callId, 90, "customer");
              const r = await p.storeRecording(a.callId);
              expect(r.file.storageKey.startsWith("tenant/tnt_a/calls/")).toBe(true);
              expect(r.file.storageKey).not.toContain("9811111111");
              expect(r).toMatchObject({ retainUntil: day(183), retentionDays: 183 });
              const silent = await p.receiveInbound!(
                s.inbound!("+918000000001", "+919822222222", { disclosurePlayed: false }),
              );
              s.finish(silent.callId);
              expect(await code(p.storeRecording(silent.callId))).toBe("IPB-PORT-003");
            },
          },
          {
            name: "an unsigned delivery, or a call to a line not configured, is refused (PR-FBX-74)",
            async run(p) {
              s.configureInbound!([
                {
                  line: "+918000000002",
                  purpose: "collections.inbound",
                  recording: { enabled: false },
                },
              ]);
              const d = s.inbound!("+918000000002", "+919833333333");
              expect(await code(p.receiveInbound!({ ...d, headers: {} }))).toBe("IPB-API-018");
              expect(
                await code(p.receiveInbound!(s.inbound!("+918000000099", "+919833333333"))),
              ).toBe("IPB-PORT-003");
              const ok = await p.receiveInbound!(d);
              expect(ok.recording).toBeNull();
            },
          },
        ]
      : [];
  return [
    ...inboundCases,
    {
      name: "a call with a class minimum cannot be given an earlier keep-until date: the floor is the larger of 1 day and minRetentionDays from the call's start in UTC (owner answer #245)",
      async run(p) {
        for (const [to, until, floor, stored] of [
          ["+919800000020", day(89), 90, false],
          ["+919800000021", day(1), 2, false],
          ["+919800000022", day(90), 90, true],
          ["+919800000023", day(1), undefined, true],
        ] as const) {
          s.script(to, "answer");
          const h = await p.clickToCall({ ...request(to), recording: keepUntil(until, floor) });
          s.finish(h.callId);
          if (stored)
            expect(await p.storeRecording(h.callId)).toMatchObject({ retainUntil: until });
          else expect(await code(p.storeRecording(h.callId))).toBe("IPB-PORT-003");
        }
      },
    },
    {
      name: "a keep-until date locks the recording to the end of that day; never before the floor, never past 3650 days (owner answer #240)",
      async run(p) {
        s.script("+919800000010", "answer");
        const ok = await p.clickToCall({
          ...request("+919800000010"),
          recording: keepUntil(day(30)),
        });
        s.finish(ok.callId);
        const r = await p.storeRecording(ok.callId);
        expect(r).toMatchObject({ retainUntil: day(30), retentionDays: 30 });
        expect(r.deleteAfter).toBe(new Date(Date.parse(`${day(31)}T00:00:00Z`)).toISOString());
        for (const [to, rec] of [
          ["+919800000011", keepUntil(day(0))],
          ["+919800000012", keepUntil(day(3651))],
          ["+919800000013", keepUntil(day(30), 90)],
        ] as const) {
          s.script(to, "answer");
          const h = await p.clickToCall({ ...request(to), recording: rec });
          s.finish(h.callId);
          expect(await code(p.storeRecording(h.callId))).toBe("IPB-PORT-003");
        }
        const both = {
          ...request("+919800000014"),
          recording: { ...keepUntil(day(30)), retentionDays: 30 },
        } as unknown as ClickToCallRequest;
        await expect(p.clickToCall(both)).rejects.toThrow();
      },
    },
    {
      name: "a recorded, answered call keeps its recording only after the disclosure, in tenant STORAGE",
      async run(p) {
        s.script("+919800000001", "answer");
        const h = await p.clickToCall(request("+919800000001"));
        expect(h.state).toBe("in_progress");
        expect(await code(p.storeRecording(h.callId))).toBe("IPB-PORT-003");
        s.finish(h.callId, 60, "customer");
        const o = await p.callOutcome(h.callId);
        expect(o).toMatchObject({ state: "completed", talkSeconds: 60, hangupBy: "customer" });
        expect(o.recording).toMatchObject({ state: "available", disclosurePlayed: true });
        const r = await p.storeRecording(h.callId);
        expect(r.file.storageKey.startsWith("tenant/tnt_a/calls/")).toBe(true);
        expect(r.file.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(r).toMatchObject({ disclosureId: "call_recording_notice@1", retentionDays: 365 });
        expect(await p.storeRecording(h.callId)).toEqual(r);
        expect((await p.callOutcome(h.callId)).recording?.state).toBe("stored");
      },
    },
    {
      name: "no recording is kept when the disclosure did not play, or when the call was not recorded",
      async run(p) {
        s.script("+919800000002", "answer", { disclosurePlayed: false });
        const h = await p.clickToCall(request("+919800000002"));
        s.finish(h.callId);
        expect((await p.callOutcome(h.callId)).recording).toMatchObject({ state: "not_kept" });
        expect(await code(p.storeRecording(h.callId))).toBe("IPB-PORT-003");
        s.script("+919800000003", "answer");
        const u = await p.clickToCall(request("+919800000003", false));
        s.finish(u.callId);
        expect((await p.callOutcome(u.callId)).recording).toBeNull();
        expect(await code(p.storeRecording(u.callId))).toBe("IPB-PORT-003");
      },
    },
    {
      name: "unanswered outcomes are final and carry no recording; an unanswered call can be cancelled",
      async run(p) {
        for (const [to, outcome, state] of [
          ["+919800000004", "no_answer", "no_answer"],
          ["+919800000005", "busy", "busy"],
          ["+919800000006", "fail", "failed"],
        ] as const) {
          s.script(to, outcome);
          const h = await p.clickToCall(request(to));
          const o = await p.callOutcome(h.callId);
          expect(o).toMatchObject({ state, answeredAt: null, talkSeconds: 0, recording: null });
          expect(await code(p.storeRecording(h.callId))).toBe("IPB-PORT-003");
          expect((await p.cancel(h.callId)).state).toBe(state);
        }
      },
    },
    {
      name: "one call per idempotency key: the same request is the same call, another is refused",
      async run(p) {
        const req = request("+919800000007");
        const a = await p.clickToCall(req);
        expect(await p.clickToCall(req)).toEqual(a);
        expect(await code(p.clickToCall({ ...req, to: "+919800000008" }))).toBe("IPB-PORT-004");
      },
    },
    {
      name: "an agent never places a call, and a malformed request is refused before any call",
      async run(p) {
        const agent = {
          ...request("+919800000009"),
          initiatedBy: { type: "agent", id: "agt_vidhi" },
        } as unknown as ClickToCallRequest;
        expect(await code(p.clickToCall(agent))).not.toBeNull();
        const bad = { ...request("+919800000009"), to: "98000 00009" };
        await expect(p.clickToCall(bad)).rejects.toThrow();
        const noDisclosure = {
          ...request("+919800000009"),
          recording: { enabled: true, retentionDays: 30, outputPrefix: "tenant/tnt_a/calls" },
        } as unknown as ClickToCallRequest;
        await expect(p.clickToCall(noDisclosure)).rejects.toThrow();
      },
    },
  ];
}
