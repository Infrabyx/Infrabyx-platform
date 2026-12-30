// VOICE_AGENT stand-in (Equator PR-EQ-1008; ADR-0025; R1-D-794). It calls nobody: `play` goes
// through a written conversation and hands each event and each tool the AI asks for to `deliver`, as
// a provider would send it to the product's address. What is said is never kept.
import { PortError } from "@infrabyx/contracts/errors";
import {
  VoiceCallEvent,
  assertVoiceTerms,
  prepareVoiceCall,
  voiceToolsOpen,
  type AdapterDescriptor,
  type PortHealth,
  type VoiceAgentPort,
  type VoiceCallHandle,
  type VoiceCallRequest,
  type VoiceDelivery,
  type VoiceEndReason,
  type VoiceProviderTerms,
  type VoiceToolCall,
} from "@infrabyx/contracts/ports";
import { canonicalDigest, newId, sha256Hex } from "@infrabyx/crypto";

/** One step of a written conversation. */
export type VoiceStep =
  | { who: "person" | "somebody_else" | "machine" }
  | { says: string }
  | { tool: string; input: unknown }
  | { ends: VoiceEndReason };

export interface VoicePlayed {
  events: VoiceCallEvent[];
  /** What the product answered for each tool, in order. */
  results: unknown[];
}

interface FakeVoiceCall {
  req: VoiceCallRequest;
  digest: string;
  events: VoiceCallEvent[];
}

const ADAPTER = "fake-voice-agent";
const HEADER = "x-fake-voice-signature";

export class FakeVoiceAgent implements VoiceAgentPort {
  readonly descriptor: AdapterDescriptor = {
    port: "VOICE_AGENT",
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };
  private readonly calls = new Map<string, FakeVoiceCall>();
  private readonly byKey = new Map<string, string>();
  private readonly secret = newId("fke");
  private readonly now: () => Date;
  private provider: VoiceProviderTerms = {
    keepsText: false,
    keepsSound: false,
    trainsOnCalls: false,
  };

  constructor(o: { now?: () => Date } = {}) {
    this.now = o.now ?? (() => new Date());
  }

  async health(): Promise<PortHealth> {
    return { status: "up", latency_ms: 0, checked_at: this.now().toISOString() };
  }

  /** Test control: somebody changes the provider's account. */
  setTerms(t: Partial<VoiceProviderTerms>): void {
    this.provider = { ...this.provider, ...t };
  }

  async terms(): Promise<VoiceProviderTerms> {
    return { ...this.provider };
  }

  async placeCall(raw: VoiceCallRequest): Promise<VoiceCallHandle> {
    const req = prepareVoiceCall(ADAPTER, raw, this.now());
    const digest = canonicalDigest(req);
    const prior = this.byKey.get(req.idempotencyKey);
    if (prior) {
      if (this.must(prior).digest !== digest)
        throw new PortError("IPB-PORT-004", "VOICE_AGENT", { adapter: ADAPTER });
      return this.handle(prior);
    }
    assertVoiceTerms(ADAPTER, await this.terms());
    const callId = newId("vcl");
    this.calls.set(callId, { req, digest, events: [] });
    this.byKey.set(req.idempotencyKey, callId);
    return this.handle(callId);
  }

  async callStatus(callId: string): Promise<VoiceCallHandle> {
    return this.handle(callId);
  }

  async endCall(callId: string): Promise<VoiceCallHandle> {
    const c = this.must(callId);
    if (c.events.at(-1)?.kind !== "ended") this.add(callId, "ended", "cancelled");
    return this.handle(callId);
  }

  /**
   * Test control: the conversation is held. `deliver` is the product's address: give what arrives
   * to `receiveEvent` or `receiveToolCall` (the header `x-fake-voice-kind` says which) and return
   * the tool's result. It ends as `completed` unless a step ends it.
   */
  async play(
    callId: string,
    steps: readonly VoiceStep[],
    deliver: (d: VoiceDelivery) => Promise<unknown>,
  ): Promise<VoicePlayed> {
    const c = this.must(callId);
    if (c.events.length > 0) throw new Error("this call was held already");
    const results: unknown[] = [];
    const event = async (kind: VoiceCallEvent["kind"], reason?: VoiceEndReason) => {
      await deliver(this.sealed("event", this.add(callId, kind, reason)));
    };
    for (const s of steps) {
      if (c.events.at(-1)?.kind === "ended") throw new Error("a step after the end of the call");
      if ("who" in s) await event(s.who === "person" ? "answered" : s.who);
      else if ("ends" in s) await event("ended", s.ends);
      else if ("tool" in s) {
        const t = c.req.tools.find((x) => x.tool === s.tool);
        if (!t || !voiceToolsOpen(c.events))
          throw new PortError("IPB-PORT-003", "VOICE_AGENT", {
            adapter: ADAPTER,
            detail: t ? "nobody a tool may run for is on the line" : "this call has no such tool",
          });
        const call: VoiceToolCall = {
          callId,
          toolCallId: newId("vtc"),
          tool: s.tool,
          permission: t.permission,
          input: s.input,
        };
        results.push(await deliver(this.sealed("tool", call)));
      } else if (c.events.length === 0) throw new Error("nobody has answered yet");
    }
    if (c.events.at(-1)?.kind !== "ended")
      await event("ended", c.events.length === 0 ? "no_answer" : "completed");
    return { events: structuredClone(c.events), results };
  }

  async receiveEvent(delivery: VoiceDelivery): Promise<VoiceCallEvent> {
    return VoiceCallEvent.parse(this.opened("event", delivery));
  }

  async receiveToolCall(delivery: VoiceDelivery): Promise<VoiceToolCall> {
    return this.opened("tool", delivery) as VoiceToolCall;
  }

  private add(callId: string, kind: VoiceCallEvent["kind"], reason?: VoiceEndReason) {
    const { events } = this.must(callId);
    const spoke = events.length > 0;
    const e = VoiceCallEvent.parse({
      callId,
      seq: events.length + 1,
      kind,
      at: this.now().toISOString(),
      ...(reason ? { endReason: reason, talkSeconds: spoke ? 42 : 0 } : {}),
      disclosurePlayed: spoke || kind !== "ended",
    });
    events.push(e);
    return e;
  }

  private sealed(kind: "event" | "tool", value: unknown): VoiceDelivery {
    const body = JSON.stringify(value);
    return { headers: { "x-fake-voice-kind": kind, [HEADER]: this.sign(kind, body) }, body };
  }

  private opened(kind: "event" | "tool", d: VoiceDelivery): unknown {
    const body = typeof d.body === "string" ? d.body : Buffer.from(d.body).toString();
    if (d.headers[HEADER] !== this.sign(kind, body))
      throw new PortError("IPB-API-018", "VOICE_AGENT", {
        adapter: ADAPTER,
        detail: "the delivery is not signed by the provider",
      });
    return JSON.parse(body);
  }

  private sign(kind: string, body: string): string {
    return sha256Hex(`${this.secret}:${kind}:${body}`);
  }

  private handle(callId: string): VoiceCallHandle {
    const c = this.must(callId);
    const last = c.events.at(-1);
    return {
      callId,
      state: last?.kind ?? "placed",
      endReason: last?.endReason ?? null,
      idempotencyKey: c.req.idempotencyKey,
    };
  }

  private must(callId: string): FakeVoiceCall {
    const c = this.calls.get(callId);
    if (!c) throw new PortError("IPB-PORT-005", "VOICE_AGENT", { adapter: ADAPTER });
    return c;
  }
}
