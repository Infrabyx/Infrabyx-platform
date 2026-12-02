// TELEPHONY fake and contract cases (Finbyx PR-FBX-38; ADR-0007; R1-D-97). The fake places no
// call: a test scripts each number's outcome (`answer`, `no_answer`, `busy`, `fail`) and whether
// the disclosure plays; `finish` ends an answered call. Recordings go to an in-memory STORAGE map
// under the request's output prefix, by SHA-256. The cases hold every adapter to the port's rules:
// people place calls (never agents), one call per idempotency key, and no recording kept without
// its disclosure.
//
// Inbound calls (PR-FBX-74 (c)): `configureInbound` sets the lines the fake answers for, and
// `inbound(line, from, …)` returns the delivery a vendor would send (signed with the fake's own
// marker, which `receiveInbound` checks); `finish` ends it like an outbound call.
import { PortError } from "@infrabyx/contracts/errors";
import {
  CallRecording,
  ClickToCallRequest,
  FINAL_CALL_STATES,
  InboundLineConfig,
  recordingLock,
  type InboundCall,
  type InboundDelivery,
  type AdapterDescriptor,
  type CallHandle,
  type CallOutcome,
  type CallState,
  type PortHealth,
  type StoredRecording,
  type TelephonyPort,
} from "@infrabyx/contracts/ports";
import { canonicalDigest, newId, sha256Hex } from "@infrabyx/crypto";

export type ScriptedOutcome = "answer" | "no_answer" | "busy" | "fail";

interface FakeCall {
  req: Pick<ClickToCallRequest, "recording" | "idempotencyKey">;
  digest: string;
  outcome: CallOutcome;
  stored?: StoredRecording;
  inbound?: { line: string; from: string };
}

const SIGNATURE_HEADER = "x-fake-telephony-signature";
const sign = (body: string) => sha256Hex(Buffer.from(`fake-telephony:${body}`));

const iso = () => new Date().toISOString();

export class FakeTelephony implements TelephonyPort {
  readonly descriptor: AdapterDescriptor = {
    port: "TELEPHONY",
    adapter: "fake-telephony",
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };
  /** Objects the fake "stored" in the tenant's STORAGE, by key. */
  readonly storage = new Map<string, Buffer>();
  /** Each stored object's lock (`retainUntil` as STORAGE's `putWithRetention` would set it), by key. */
  readonly retention = new Map<string, string>();
  private readonly calls = new Map<string, FakeCall>();
  private readonly byKey = new Map<string, string>();
  private readonly scripts = new Map<string, { outcome: ScriptedOutcome; disclosure: boolean }>();
  private readonly lines = new Map<string, InboundLineConfig>();

  /** The conveyed lines this fake answers inbound calls for. */
  configureInbound(lines: readonly InboundLineConfig[]): void {
    for (const l of lines) {
      const cfg = InboundLineConfig.parse(l);
      this.lines.set(cfg.line, cfg);
    }
  }

  /**
   * Test control: a call from `from` to `line` (answered by default, the disclosure played); returns
   * the vendor's signed delivery. The same `callId` again is the same call.
   */
  inbound(
    line: string,
    from: string,
    o: { outcome?: ScriptedOutcome; disclosurePlayed?: boolean; callId?: string } = {},
  ): InboundDelivery {
    const callId = o.callId ?? newId("cal");
    const body = JSON.stringify({
      callId,
      line,
      from,
      outcome: o.outcome ?? "answer",
      disclosurePlayed: o.disclosurePlayed ?? true,
      at: iso(),
    });
    return { headers: { [SIGNATURE_HEADER]: sign(body) }, body };
  }

  async receiveInbound(delivery: InboundDelivery): Promise<InboundCall> {
    const body =
      typeof delivery.body === "string" ? delivery.body : Buffer.from(delivery.body).toString();
    if (delivery.headers[SIGNATURE_HEADER] !== sign(body))
      throw new PortError("IPB-API-018", "TELEPHONY", { detail: "the delivery is not signed" });
    const d = JSON.parse(body) as {
      callId: string;
      line: string;
      from: string;
      outcome: ScriptedOutcome;
      disclosurePlayed: boolean;
      at: string;
    };
    const cfg = this.lines.get(d.line);
    if (!cfg)
      throw new PortError("IPB-PORT-003", "TELEPHONY", { detail: "not a configured inbound line" });
    if (!this.calls.has(d.callId)) {
      const state: CallState =
        d.outcome === "answer" ? "in_progress" : d.outcome === "fail" ? "failed" : d.outcome;
      const recording = CallRecording.parse(cfg.recording);
      this.calls.set(d.callId, {
        req: { recording, idempotencyKey: `inbound-${d.callId}` },
        digest: d.callId,
        inbound: { line: d.line, from: d.from },
        outcome: {
          callId: d.callId,
          state,
          purpose: cfg.purpose,
          startedAt: d.at,
          answeredAt: state === "in_progress" ? d.at : null,
          endedAt: state === "in_progress" ? null : d.at,
          talkSeconds: 0,
          hangupBy: state === "in_progress" ? null : "system",
          recording:
            recording.enabled && state === "in_progress"
              ? {
                  state: d.disclosurePlayed ? "pending" : "not_kept",
                  disclosurePlayed: d.disclosurePlayed,
                  disclosureId: recording.disclosureId,
                }
              : null,
        },
      });
    }
    const c = this.must(d.callId);
    return {
      callId: d.callId,
      line: c.inbound!.line,
      purpose: c.outcome.purpose,
      from: c.inbound!.from,
      state: c.outcome.state,
      startedAt: c.outcome.startedAt ?? d.at,
      answeredAt: c.outcome.answeredAt,
      endedAt: c.outcome.endedAt,
      talkSeconds: c.outcome.talkSeconds,
      recording: c.outcome.recording ? { ...c.outcome.recording } : null,
    };
  }

  /** How the call to `to` goes (default: answered, disclosure played). */
  script(to: string, outcome: ScriptedOutcome, o: { disclosurePlayed?: boolean } = {}): void {
    this.scripts.set(to, { outcome, disclosure: o.disclosurePlayed ?? true });
  }

  async health(): Promise<PortHealth> {
    return { status: "up", latency_ms: 0, checked_at: iso() };
  }

  async clickToCall(raw: ClickToCallRequest): Promise<CallHandle> {
    if ((raw as { initiatedBy?: { type?: string } })?.initiatedBy?.type === "agent")
      throw new PortError("IPB-SEC-004", "TELEPHONY", { detail: "an agent never places a call" });
    const req = ClickToCallRequest.parse(raw);
    const digest = canonicalDigest(req);
    const prior = this.byKey.get(req.idempotencyKey);
    if (prior) {
      const c = this.calls.get(prior)!;
      if (c.digest !== digest)
        throw new PortError("IPB-PORT-004", "TELEPHONY", { meta: { key: req.idempotencyKey } });
      return { callId: prior, state: c.outcome.state, idempotencyKey: req.idempotencyKey };
    }
    const script = this.scripts.get(req.to) ?? { outcome: "answer", disclosure: true };
    const callId = newId("cal");
    const at = iso();
    const state: CallState =
      script.outcome === "answer"
        ? "in_progress"
        : script.outcome === "fail"
          ? "failed"
          : script.outcome;
    const outcome: CallOutcome = {
      callId,
      state,
      purpose: req.purpose,
      startedAt: at,
      answeredAt: state === "in_progress" ? at : null,
      endedAt: state === "in_progress" ? null : at,
      talkSeconds: 0,
      hangupBy: state === "in_progress" ? null : "system",
      recording:
        req.recording.enabled && state === "in_progress"
          ? {
              state: script.disclosure ? "pending" : "not_kept",
              disclosurePlayed: script.disclosure,
              disclosureId: req.recording.disclosureId,
            }
          : null,
    };
    this.calls.set(callId, { req, digest, outcome });
    this.byKey.set(req.idempotencyKey, callId);
    return { callId, state, idempotencyKey: req.idempotencyKey };
  }

  /** Test control: the answered call ends after `talkSeconds`, hung up by `by`. */
  finish(callId: string, talkSeconds = 42, by: "agent" | "customer" = "agent"): void {
    const c = this.must(callId);
    if (c.outcome.state !== "in_progress") throw new Error("only an answered call finishes");
    c.outcome = {
      ...c.outcome,
      state: "completed",
      endedAt: iso(),
      talkSeconds,
      hangupBy: by,
      recording:
        c.outcome.recording && c.outcome.recording.disclosurePlayed
          ? { ...c.outcome.recording, state: "available" }
          : c.outcome.recording,
    };
  }

  async callOutcome(callId: string): Promise<CallOutcome> {
    return structuredClone(this.must(callId).outcome);
  }

  async storeRecording(callId: string): Promise<StoredRecording> {
    const c = this.must(callId);
    if (c.stored) return c.stored;
    const rec = c.req.recording;
    const refuse = (why: string) =>
      new PortError("IPB-PORT-003", "TELEPHONY", { detail: `recording not kept: ${why}` });
    if (!rec.enabled || !c.outcome.recording) throw refuse("the call was not recorded");
    if (!c.outcome.recording.disclosurePlayed) throw refuse("the disclosure was not played");
    if (!FINAL_CALL_STATES.includes(c.outcome.state) || c.outcome.recording.state !== "available")
      throw refuse("the call has not finished");
    const lock = recordingLock(rec, c.outcome.startedAt ?? iso(), new Date());
    if ("refused" in lock) throw refuse(lock.refused);
    const bytes = Buffer.from(`fake recording of ${callId}`);
    const sha256 = sha256Hex(bytes);
    const storageKey = `${rec.outputPrefix}/${callId}.ogg`;
    this.storage.set(storageKey, bytes);
    this.retention.set(storageKey, lock.until.toISOString());
    const stored: StoredRecording = {
      callId,
      file: { storageKey, sha256 },
      contentType: "audio/ogg",
      durationSeconds: c.outcome.talkSeconds,
      disclosureId: rec.disclosureId,
      retentionDays: lock.retentionDays,
      ...(rec.retainUntil ? { retainUntil: rec.retainUntil } : {}),
      deleteAfter: lock.until.toISOString(),
    };
    c.stored = stored;
    c.outcome = { ...c.outcome, recording: { ...c.outcome.recording, state: "stored" } };
    return stored;
  }

  async cancel(callId: string): Promise<CallHandle> {
    const c = this.must(callId);
    if (c.outcome.answeredAt) throw new Error("an answered call is not cancelled");
    if (!FINAL_CALL_STATES.includes(c.outcome.state))
      c.outcome = { ...c.outcome, state: "cancelled", endedAt: iso(), hangupBy: "agent" };
    return { callId, state: c.outcome.state, idempotencyKey: c.req.idempotencyKey };
  }

  private must(callId: string): FakeCall {
    const c = this.calls.get(callId);
    if (!c) throw new PortError("IPB-PORT-005", "TELEPHONY", { detail: `no call ${callId}` });
    return c;
  }
}
