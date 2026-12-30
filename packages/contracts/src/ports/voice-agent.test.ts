// The rules of the VOICE_AGENT port, the rate helpers of FX and the borrower's step (Equator
// PR-EQ-1008 and 1006, Udofin PR-UDF-1005 (2); ADR-0025; R1-D-794).
import { describe, expect, it } from "vitest";
import { PortError } from "../errors.js";
import { PORT_CATALOGUE, R1_PORTS } from "./catalogue.js";
import { portDefaultDataClass } from "./common.js";
import { fxUnitRate, latestFxRates, type FxRate } from "./fx.js";
import { LienRecordSchema } from "./lien-rta.js";
import { PledgeRecordSchema } from "./pledge-dep.js";
import {
  VoiceCallEvent,
  VoiceCallRequest,
  assertVoiceTerms,
  prepareVoiceCall,
  voiceToolsOpen,
} from "./voice-agent.js";

const now = new Date("2026-12-30T10:00:00Z");
const later = (s: number) => new Date(now.getTime() + s * 1000).toISOString();
const request = {
  orderedBy: { type: "user", id: "usr_1" },
  approvalRef: "apr_1",
  to: "+910000000001",
  subjectRef: "case_1",
  purpose: "case.reminder",
  script: { id: "reminder@3", sha256: "a".repeat(64) },
  language: "hi-IN",
  disclosureId: "ai_voice_notice@1",
  tools: [{ tool: "confirm_time", permission: "x".repeat(20), expiresAt: later(960) }],
  startBefore: later(600),
  maxSeconds: 300,
  idempotencyKey: "voice-key-1",
};

describe("VOICE_AGENT (PR-EQ-1008)", () => {
  it("is registered without an adapter and is confidential", () => {
    expect(R1_PORTS).toContain("VOICE_AGENT");
    expect(PORT_CATALOGUE.VOICE_AGENT.ownerFile).toMatch(/^ADR-0025/);
    expect(portDefaultDataClass("VOICE_AGENT")).toBe("CONFIDENTIAL");
  });

  it("lets a permission end with the call, and each tool have one", () => {
    expect(VoiceCallRequest.safeParse(request).success).toBe(true);
    const [t] = request.tools;
    for (const tools of [
      [{ ...t, expiresAt: later(961) }],
      [t, t],
      [{ ...t, permission: "has a space in it" }],
    ])
      expect(VoiceCallRequest.safeParse({ ...request, tools }).success).toBe(false);
    expect(VoiceCallRequest.safeParse({ ...request, maxSeconds: 1801 }).success).toBe(false);
    expect(VoiceCallRequest.safeParse({ ...request, note: "x" }).success).toBe(false);
  });

  it("is ordered by a person or a service, and starts soon", () => {
    expect(prepareVoiceCall("a", request, now).purpose).toBe("case.reminder");
    expect(() =>
      prepareVoiceCall("a", { ...request, orderedBy: { type: "agent", id: "agt" } }, now),
    ).toThrow(expect.objectContaining({ code: "IPB-SEC-004" }));
    for (const startBefore of [later(0), later(901)])
      expect(() => prepareVoiceCall("a", { ...request, tools: [], startBefore }, now)).toThrow(
        expect.objectContaining({ code: "IPB-PORT-003" }),
      );
  });

  it("has events without words, with a reason at the end only", () => {
    const e = { callId: "vcl_1", seq: 1, kind: "answered", at: later(1), disclosurePlayed: true };
    expect(VoiceCallEvent.safeParse(e).success).toBe(true);
    expect(VoiceCallEvent.safeParse({ ...e, transcript: "hello" }).success).toBe(false);
    expect(VoiceCallEvent.safeParse({ ...e, kind: "ended" }).success).toBe(false);
    expect(VoiceCallEvent.safeParse({ ...e, endReason: "busy" }).success).toBe(false);
  });

  it("opens the tools for the person asked for alone", () => {
    const e = (seq: number, kind: "answered" | "somebody_else", disclosurePlayed = true) =>
      VoiceCallEvent.parse({ callId: "vcl_1", seq, kind, at: later(seq), disclosurePlayed });
    expect(voiceToolsOpen([])).toBe(false);
    expect(voiceToolsOpen([e(1, "answered")])).toBe(true);
    expect(voiceToolsOpen([e(1, "answered", false)])).toBe(false);
    expect(voiceToolsOpen([e(2, "somebody_else"), e(1, "answered")])).toBe(false);
  });

  it("takes no provider that keeps something, or does not say", () => {
    const none = { keepsText: false, keepsSound: false, trainsOnCalls: false };
    expect(() => assertVoiceTerms("a", none)).not.toThrow();
    expect(() => assertVoiceTerms("a", { ...none, keepsSound: true })).toThrow(PortError);
    expect(() => assertVoiceTerms("a", {} as never)).toThrow(PortError);
  });
});

describe("the last rates of several currencies (PR-EQ-1006)", () => {
  it("gives rupees for one unit in hundred-millionths, exactly or not at all", () => {
    expect(fxUnitRate({ inr: "90.1234", per: 1 })).toBe(9_012_340_000n);
    expect(fxUnitRate({ inr: "90", per: 1 })).toBe(9_000_000_000n);
    expect(fxUnitRate({ inr: "58.01", per: 100 })).toBe(58_010_000n);
    expect(() => fxUnitRate({ inr: "58.01234567", per: 100 })).toThrow(RangeError);
  });

  it("names what has no rate, and does not hide an outage", async () => {
    const port = {
      referenceRate: async (q: { currency: string }) => {
        if (q.currency === "SGD") throw new PortError("IPB-PORT-005", "FX", {});
        if (q.currency === "EUR") throw new PortError("IPB-PORT-002", "FX", {});
        return { currency: q.currency } as FxRate;
      },
    };
    expect(await latestFxRates(port, ["USD", "SGD", "USD"], "2026-12-30")).toEqual({
      rates: [{ currency: "USD" }],
      missing: ["SGD"],
    });
    await expect(latestFxRates(port, ["USD", "EUR"], "2026-12-30")).rejects.toThrow(PortError);
  });
});

describe("the borrower's own step (PR-UDF-1005 (2))", () => {
  const step = { url: "https://step.example.in/abc", expiresAt: later(900) };
  const pledge = {
    pledgeRequestId: "plr_01",
    state: "PENDING_BORROWER_OTP",
    securities: [{ isin: "INE002A01018", units: "1" }],
    updatedAt: later(0),
    adapter: "fake",
  };
  const lien = {
    lienRequestId: "lnr_01",
    state: "PENDING_INVESTOR_OTP",
    units: [{ scheme_code: "120503", units: "1" }],
    updatedAt: later(0),
    adapter: "fake",
  };
  it("stands on a record that waits for the borrower, and on no other", () => {
    for (const [schema, r] of [
      [PledgeRecordSchema, pledge],
      [LienRecordSchema, lien],
    ] as const) {
      expect(schema.safeParse(r).success).toBe(true);
      expect(schema.safeParse({ ...r, borrowerStep: step }).success).toBe(true);
      expect(schema.safeParse({ ...r, state: "REQUESTED", borrowerStep: step }).success).toBe(
        false,
      );
      for (const url of ["http://step.example.in/abc", "https://a:b@step.example.in/abc"])
        expect(schema.safeParse({ ...r, borrowerStep: { ...step, url } }).success, url).toBe(false);
    }
  });
});
