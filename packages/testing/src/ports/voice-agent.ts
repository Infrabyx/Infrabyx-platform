// VOICE_AGENT contract cases (Equator PR-EQ-1008; ADR-0025; R1-D-794).
import { expect } from "vitest";
import {
  VoiceCallRequest,
  type VoiceAgentPort,
  type VoiceDelivery,
  type VoiceProviderTerms,
} from "@infrabyx/contracts/ports";
import type { ContractCase } from "../contract.js";
import type { VoicePlayed, VoiceStep } from "@infrabyx/fakes";
export { type VoicePlayed, type VoiceStep, FakeVoiceAgent } from "@infrabyx/fakes";

/** Holds a written conversation at the provider under test. */
export interface VoiceScript {
  play(
    callId: string,
    steps: readonly VoiceStep[],
    deliver: (d: VoiceDelivery) => Promise<unknown>,
  ): Promise<VoicePlayed>;
  setTerms(t: Partial<VoiceProviderTerms>): void;
}

let n = 0;
/** A request that every adapter takes; no real number and no real case. */
export function voiceCallSample(o: Partial<VoiceCallRequest> = {}): VoiceCallRequest {
  const soon = new Date(Date.now() + 300_000).toISOString();
  return VoiceCallRequest.parse({
    orderedBy: { type: "service", id: "svc_reminders" },
    approvalRef: "apr_0001",
    to: "+910000000001",
    subjectRef: "case_0001",
    purpose: "case.reminder",
    script: { id: "reminder@3", sha256: "a".repeat(64) },
    language: "hi-IN",
    disclosureId: "ai_voice_notice@1",
    tools: [{ tool: "confirm_time", permission: "permission-for-a-test", expiresAt: soon }],
    startBefore: soon,
    maxSeconds: 300,
    idempotencyKey: `voice-${Date.now()}-${(n += 1)}`,
    ...o,
  });
}

const code = (c: string) => expect.objectContaining({ code: c });

export function voiceAgentContractCases(s: VoiceScript): ContractCase<VoiceAgentPort>[] {
  return [
    {
      name: "places one call for one key, on a person's word, and soon",
      async run(p) {
        const req = voiceCallSample();
        const first = await p.placeCall(req);
        expect(first).toMatchObject({ state: "placed", endReason: null });
        expect((await p.placeCall(req)).callId).toBe(first.callId);
        await expect(p.placeCall({ ...req, maxSeconds: 60 })).rejects.toThrow(code("IPB-PORT-004"));
        await expect(
          p.placeCall({ ...voiceCallSample(), orderedBy: { type: "agent", id: "agt_1" } } as never),
        ).rejects.toThrow(code("IPB-SEC-004"));
        for (const minutes of [-1, 60])
          await expect(
            p.placeCall(
              voiceCallSample({
                startBefore: new Date(Date.now() + minutes * 60_000).toISOString(),
                tools: [],
              }),
            ),
          ).rejects.toThrow(code("IPB-PORT-003"));
        await expect(p.callStatus("vcl_unknown")).rejects.toThrow(code("IPB-PORT-005"));
      },
    },
    {
      name: "runs a tool with its permission for the person asked for, and tells no words",
      async run(p) {
        const req = voiceCallSample();
        const { callId } = await p.placeCall(req);
        const bodies: string[] = [];
        const played = await s.play(
          callId,
          [
            { who: "person" },
            { says: "a sentence that nobody keeps" },
            { tool: "confirm_time", input: { slot: 2 } },
            { ends: "completed" },
          ],
          async (d) => {
            bodies.push(d.body.toString());
            try {
              await p.receiveEvent(d);
              return undefined;
            } catch {
              const t = await p.receiveToolCall(d);
              expect(t).toMatchObject({ callId, tool: "confirm_time", input: { slot: 2 } });
              expect(t.permission).toBe(req.tools[0]?.permission);
              return { ok: true };
            }
          },
        );
        expect(played.events.map((e) => [e.seq, e.kind])).toEqual([
          [1, "answered"],
          [2, "ended"],
        ]);
        expect(played.results).toEqual([{ ok: true }]);
        expect(await p.callStatus(callId)).toMatchObject({
          state: "ended",
          endReason: "completed",
        });
        expect(bodies.join("\n")).not.toContain("nobody keeps");
        expect((await p.endCall(callId)).endReason).toBe("completed");
      },
    },
    {
      name: "runs no tool for somebody else or a machine, nor one the call does not have",
      async run(p) {
        for (const who of ["somebody_else", "machine"] as const) {
          const { callId } = await p.placeCall(voiceCallSample());
          await expect(
            s.play(callId, [{ who }, { tool: "confirm_time", input: {} }], (d) =>
              p.receiveEvent(d),
            ),
          ).rejects.toThrow(code("IPB-PORT-003"));
        }
        const { callId } = await p.placeCall(voiceCallSample());
        await expect(
          s.play(callId, [{ who: "person" }, { tool: "pay_money", input: {} }], (d) =>
            p.receiveEvent(d),
          ),
        ).rejects.toThrow(code("IPB-PORT-003"));
      },
    },
    {
      name: "refuses a delivery that somebody changed",
      async run(p) {
        const { callId } = await p.placeCall(voiceCallSample());
        await s.play(callId, [{ who: "person" }], async (d) => {
          const body = d.body.toString().replace(callId, "vcl_another");
          await expect(p.receiveEvent({ ...d, body })).rejects.toThrow(code("IPB-API-018"));
          await expect(p.receiveToolCall(d)).rejects.toThrow(code("IPB-API-018"));
        });
      },
    },
    {
      name: "stops a call that has not started, and places none where the provider keeps something",
      async run(p) {
        const { callId } = await p.placeCall(voiceCallSample());
        expect(await p.endCall(callId)).toMatchObject({ state: "ended", endReason: "cancelled" });
        for (const kept of ["keepsText", "keepsSound", "trainsOnCalls"] as const) {
          s.setTerms({ [kept]: true });
          await expect(p.placeCall(voiceCallSample())).rejects.toThrow(code("IPB-PORT-003"));
          s.setTerms({ [kept]: false });
        }
      },
    },
  ];
}
