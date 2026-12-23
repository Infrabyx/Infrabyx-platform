// SMS and EMAIL fakes that keep what they were asked to send (Equator PR-EQ-014; R1-D-563), so a local
// stack or a test can read a sign-in code. They hold addresses and codes in memory: the constructor
// refuses every environment but local, dev and test.
import type { AppEnv } from "@infrabyx/contracts/env";
import { PortError } from "@infrabyx/contracts/errors";
import {
  EmailMessage,
  SmsMessage,
  type AdapterDescriptor,
  type EmailEvent,
  type EmailPort,
  type PortCall,
  type PortHealth,
  type SmsDeliveryReport,
  type SmsPort,
} from "@infrabyx/contracts/ports";
import { ulid } from "@infrabyx/crypto";

const RECORDING_ENVS: readonly AppEnv[] = ["local", "dev", "test"];
/** The oldest is forgotten first. */
const KEPT = 200;

class Recorder<M> {
  readonly sent: Array<{ messageId: string; message: M; at: string }> = [];
  constructor(
    readonly port: "EMAIL" | "SMS",
    env: AppEnv,
  ) {
    if (!RECORDING_ENVS.includes(env))
      throw new PortError("IPB-PORT-005", port, {
        adapter: "recording",
        detail: `a recording fake keeps messages in memory and never runs in ${env}`,
      });
  }
  add(message: M, call?: PortCall): { messageId: string } {
    const messageId = `rec_${call?.idempotencyKey ?? ulid().toLowerCase()}`;
    if (!this.sent.some((s) => s.messageId === messageId)) {
      this.sent.push({ messageId, message, at: new Date().toISOString() });
      if (this.sent.length > KEPT) this.sent.shift();
    }
    return { messageId };
  }
  status(messageId: string): { status: string; at?: string } {
    const s = this.sent.find((x) => x.messageId === messageId);
    return s ? { status: "delivered", at: s.at } : { status: "unknown" };
  }
}
const up = async (): Promise<PortHealth> => ({
  status: "up",
  latency_ms: 0,
  checked_at: new Date().toISOString(),
});
const descriptor = (port: "EMAIL" | "SMS"): AdapterDescriptor => ({
  port,
  adapter: "recording",
  residency: "IN",
  maxDataClass: "INTERNAL",
  ...(port === "EMAIL"
    ? { capabilities: { content: "native", attachments: "native", inbound: "unsupported" } }
    : {}),
});

export class RecordingSms implements SmsPort {
  readonly descriptor = descriptor("SMS");
  private readonly r: Recorder<SmsMessage>;
  constructor(o: { env: AppEnv }) {
    this.r = new Recorder("SMS", o.env);
  }
  /** Oldest first. */
  get sent(): ReadonlyArray<{ messageId: string; message: SmsMessage; at: string }> {
    return this.r.sent;
  }
  /** The newest message to a number. */
  lastTo(to: string): SmsMessage | undefined {
    return this.r.sent.findLast((s) => s.message.to === to)?.message;
  }
  clear(): void {
    this.r.sent.length = 0;
  }
  health = up;
  async send(message: SmsMessage, call?: PortCall): Promise<{ messageId: string }> {
    return this.r.add(SmsMessage.parse(message), call);
  }
  async getStatus(messageId: string): Promise<{ status: string; at?: string }> {
    return this.r.status(messageId);
  }
  async registerTemplate(): Promise<void> {}
  async verifyWebhook(): Promise<SmsDeliveryReport[]> {
    return [];
  }
}

export class RecordingEmail implements EmailPort {
  readonly descriptor = descriptor("EMAIL");
  private readonly r: Recorder<EmailMessage>;
  constructor(o: { env: AppEnv }) {
    this.r = new Recorder("EMAIL", o.env);
  }
  /** Oldest first. */
  get sent(): ReadonlyArray<{ messageId: string; message: EmailMessage; at: string }> {
    return this.r.sent;
  }
  /** The newest message to an address. */
  lastTo(to: string): EmailMessage | undefined {
    const a = to.toLowerCase();
    return this.r.sent.findLast((s) => s.message.to.some((t) => t.toLowerCase() === a))?.message;
  }
  clear(): void {
    this.r.sent.length = 0;
  }
  health = up;
  async send(message: EmailMessage, call?: PortCall): Promise<{ messageId: string }> {
    return this.r.add(EmailMessage.parse(message), call);
  }
  async sendRaw(): Promise<{ messageId: string }> {
    throw new PortError("IPB-PORT-001", "EMAIL", {
      adapter: "recording",
      detail: "raw MIME is not recorded; use send",
    });
  }
  async getStatus(messageId: string): Promise<{ status: string; at?: string }> {
    return this.r.status(messageId);
  }
  async verifyWebhook(): Promise<EmailEvent[]> {
    return [];
  }
  async verifyDomain(): Promise<{
    verified: boolean;
    dnsRecords: Array<{ type: string; name: string; value: string }>;
  }> {
    return { verified: true, dnsRecords: [] };
  }
  async suppress(): Promise<void> {}
}
