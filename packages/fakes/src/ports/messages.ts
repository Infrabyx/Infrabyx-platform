// SMS, EMAIL, WHATSAPP and PUSH fakes that keep what they were asked to send (Equator PR-EQ-014, PR-EQ-1009;
// R1-D-563), so a local stack or a test can read a sign-in code. `receipt` answers the webhook a provider would
// send later, so that what follows a delivery, a reading or a refusal can be tried. They hold addresses and codes in memory: the constructor
// refuses every environment but local, dev and test.
import type { AppEnv } from "@infrabyx/contracts/env";
import { PortError } from "@infrabyx/contracts/errors";
import {
  EmailMessage,
  PushNotification,
  SmsMessage,
  WhatsappSessionMessage,
  WhatsappTemplateMessage,
  type AdapterDescriptor,
  type EmailEvent,
  type EmailPort,
  type PortCall,
  type PortHealth,
  type PushPlatform,
  type PushPort,
  type PushReceipt,
  type PushSendResult,
  type SmsDeliveryReport,
  type SmsPort,
  type WhatsappEvent,
  type WhatsappPort,
} from "@infrabyx/contracts/ports";
import { SecretKey, hmacSha256Hex, sha256Hex, ulid } from "@infrabyx/crypto";

const RECORDING_ENVS: readonly AppEnv[] = ["local", "dev", "test"];
/** The oldest is forgotten first. */
const KEPT = 200;
const SIGNATURE = "x-recording-signature";
type MessagePort = "EMAIL" | "SMS" | "WHATSAPP" | "PUSH";

/** What `verifyWebhook` of the same fake takes. */
export interface RecordedReceipt {
  body: Uint8Array;
  headers: Record<string, string>;
}

class Recorder<M> {
  readonly sent: Array<{ messageId: string; message: M; at: string }> = [];
  private readonly reported = new Map<string, { status: string; at: string }>();
  // A key of this object alone: a receipt of another fake, or one written by hand, does not verify.
  private readonly key = new SecretKey(
    "recording",
    "hmac-sha-256",
    new TextEncoder().encode(`recording-${ulid()}`),
  );
  constructor(
    readonly port: MessagePort,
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
    return s
      ? { ...(this.reported.get(messageId) ?? { status: "delivered", at: s.at }) }
      : { status: "unknown" };
  }
  /** The receipt of a message this fake sent; `event` is the port's own event. */
  receipt<E>(
    messageId: string,
    status: string,
    event: (vendorEventId: string, at: string) => E,
  ): RecordedReceipt {
    if (!this.sent.some((s) => s.messageId === messageId))
      throw new RangeError("the fake sent no message with this id");
    const at = new Date().toISOString();
    this.reported.set(messageId, { status, at });
    const body = new TextEncoder().encode(
      JSON.stringify(event(`evt_rec_${ulid().toLowerCase()}`, at)),
    );
    return { body, headers: { [SIGNATURE]: hmacSha256Hex(this.key, body) } };
  }
  /** Nothing for a request without a signature, as before; a wrong one is refused. */
  verify<E>(body: Uint8Array, headers: Readonly<Record<string, string>>): E[] {
    const sig = Object.entries(headers).find(([k]) => k.toLowerCase() === SIGNATURE)?.[1];
    if (sig === undefined) return [];
    if (sha256Hex(sig) !== sha256Hex(hmacSha256Hex(this.key, body)))
      throw new PortError("IPB-API-018", this.port, {
        adapter: "recording",
        detail: `${SIGNATURE} does not verify`,
      });
    return [JSON.parse(new TextDecoder().decode(body)) as E];
  }
  clear(): void {
    this.sent.length = 0;
    this.reported.clear();
  }
}
const up = async (): Promise<PortHealth> => ({
  status: "up",
  latency_ms: 0,
  checked_at: new Date().toISOString(),
});
const descriptor = (port: MessagePort): AdapterDescriptor => ({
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
    this.r.clear();
  }
  health = up;
  async send(message: SmsMessage, call?: PortCall): Promise<{ messageId: string }> {
    return this.r.add(SmsMessage.parse(message), call);
  }
  async getStatus(messageId: string): Promise<{ status: string; at?: string }> {
    return this.r.status(messageId);
  }
  async registerTemplate(): Promise<void> {}
  /** The provider's report, later: give it to `verifyWebhook` or to the product's own webhook. */
  receipt(messageId: string, status: SmsDeliveryReport["status"]): RecordedReceipt {
    return this.r.receipt(messageId, status, (vendorEventId, at): SmsDeliveryReport => ({
      vendorEventId,
      messageId,
      status,
      at,
    }));
  }
  async verifyWebhook(
    body: Uint8Array = new Uint8Array(),
    headers: Readonly<Record<string, string>> = {},
  ): Promise<SmsDeliveryReport[]> {
    return this.r.verify(body, headers);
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
    this.r.clear();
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
  /** The provider's report, later. A bounce or a complaint names the first address, as a provider does. */
  receipt(messageId: string, type: EmailEvent["type"]): RecordedReceipt {
    const to = this.r.sent.find((s) => s.messageId === messageId)?.message.to[0];
    return this.r.receipt(messageId, type, (vendorEventId, at): EmailEvent => ({
      vendorEventId,
      messageId,
      type,
      ...(to && (type === "bounced" || type === "complained") ? { recipient: to } : {}),
      at,
    }));
  }
  async verifyWebhook(
    body: Uint8Array = new Uint8Array(),
    headers: Readonly<Record<string, string>> = {},
  ): Promise<EmailEvent[]> {
    return this.r.verify(body, headers);
  }
  async verifyDomain(): Promise<{
    verified: boolean;
    dnsRecords: Array<{ type: string; name: string; value: string }>;
  }> {
    return { verified: true, dnsRecords: [] };
  }
  async suppress(): Promise<void> {}
}

/** A template, or the text of an open conversation. */
export type RecordedWhatsapp = WhatsappTemplateMessage | WhatsappSessionMessage;

export class RecordingWhatsapp implements WhatsappPort {
  readonly descriptor = descriptor("WHATSAPP");
  private readonly r: Recorder<RecordedWhatsapp>;
  constructor(o: { env: AppEnv }) {
    this.r = new Recorder("WHATSAPP", o.env);
  }
  /** Oldest first. */
  get sent(): ReadonlyArray<{ messageId: string; message: RecordedWhatsapp; at: string }> {
    return this.r.sent;
  }
  /** The newest message to a number. */
  lastTo(to: string): RecordedWhatsapp | undefined {
    return this.r.sent.findLast((s) => s.message.to === to)?.message;
  }
  clear(): void {
    this.r.clear();
  }
  health = up;
  async sendTemplate(m: WhatsappTemplateMessage, call?: PortCall): Promise<{ messageId: string }> {
    return this.r.add(WhatsappTemplateMessage.parse(m), call);
  }
  /** The 24-hour window is not kept: the reference adapters prove that. */
  async sendSession(m: WhatsappSessionMessage, call?: PortCall): Promise<{ messageId: string }> {
    return this.r.add(WhatsappSessionMessage.parse(m), call);
  }
  async uploadMedia(_file: unknown, call?: PortCall): Promise<{ mediaId: string }> {
    return { mediaId: `media_rec_${call?.idempotencyKey ?? ulid().toLowerCase()}` };
  }
  /** The fake asks nobody: every template counts as approved, as a utility message. */
  async getTemplateStatus(): Promise<{ status: "approved"; category: "utility" }> {
    return { status: "approved", category: "utility" };
  }
  async submitTemplate(): Promise<void> {}
  /** The provider's report, later: sent, delivered, read, or failed with the provider's code. */
  receipt(
    messageId: string,
    type: Exclude<WhatsappEvent["type"], "inbound">,
    o: { errorCode?: string } = {},
  ): RecordedReceipt {
    return this.r.receipt(messageId, type, (vendorEventId, at): WhatsappEvent => ({
      vendorEventId,
      messageId,
      type,
      ...(type === "failed" && o.errorCode ? { errorCode: o.errorCode } : {}),
      at,
    }));
  }
  async verifyWebhook(
    body: Uint8Array,
    headers: Readonly<Record<string, string>>,
  ): Promise<WhatsappEvent[]> {
    return this.r.verify(body, headers);
  }
  async getConversationCost(): Promise<{ currency: string; amountMinor: number }> {
    return { currency: "INR", amountMinor: 0 };
  }
}

/** One notification to one device, or to a topic. */
export type RecordedPush = PushNotification & {
  userId?: string;
  tokenRef?: string;
  topic?: string;
};

export class RecordingPush implements PushPort {
  readonly descriptor = descriptor("PUSH");
  private readonly r: Recorder<RecordedPush>;
  private readonly devices = new Map<string, { userId: string; platform: PushPlatform }>();
  private readonly told = new Map<string, PushReceipt>();
  constructor(o: { env: AppEnv }) {
    this.r = new Recorder("PUSH", o.env);
  }
  /** Oldest first; `messageId` is the ticket's `vendorId`. */
  get sent(): ReadonlyArray<{ messageId: string; message: RecordedPush; at: string }> {
    return this.r.sent;
  }
  /** The newest notification to a user. */
  lastTo(userId: string): RecordedPush | undefined {
    return this.r.sent.findLast((s) => s.message.userId === userId)?.message;
  }
  /** Forgets the notifications; the devices stay registered. */
  clear(): void {
    this.r.clear();
    this.told.clear();
  }
  health = up;
  /** Keeps a digest of the device's token, never the token. */
  async register(
    deviceToken: string,
    platform: PushPlatform,
    userId: string,
  ): Promise<{ tokenRef: string }> {
    const tokenRef = `tok_rec_${sha256Hex(deviceToken).slice(0, 20)}`;
    this.devices.set(tokenRef, { userId, platform });
    return { tokenRef };
  }
  async unregister(tokenRef: string): Promise<void> {
    this.devices.delete(tokenRef);
  }
  async send(
    userIds: string[],
    notification: PushNotification,
    call?: PortCall,
  ): Promise<PushSendResult> {
    const n = PushNotification.parse(notification);
    const tickets: PushSendResult["tickets"] = [];
    for (const [tokenRef, d] of this.devices) {
      if (!userIds.includes(d.userId)) continue;
      const one = call?.idempotencyKey
        ? { ...call, idempotencyKey: `${call.idempotencyKey}_${tokenRef}` }
        : undefined;
      const { messageId } = this.r.add({ ...n, userId: d.userId, tokenRef }, one);
      tickets.push({ tokenRef, status: "accepted", vendorId: messageId });
    }
    return { tickets };
  }
  async sendTopic(
    topic: string,
    notification: PushNotification,
    call?: PortCall,
  ): Promise<{ vendorId: string }> {
    const n = PushNotification.parse(notification);
    return { vendorId: this.r.add({ ...n, topic }, call).messageId };
  }
  /**
   * The provider's report, later: `receipts` then says it too. After `invalid_token` the device is
   * gone, as the reference adapters do it. Push has no "read": the ports know none.
   */
  receipt(vendorId: string, status: PushReceipt["status"]): RecordedReceipt {
    const made = this.r.receipt(vendorId, status, (_id, at): PushReceipt => {
      const told = { vendorId, status, at };
      this.told.set(vendorId, told);
      return told;
    });
    const tokenRef = this.r.sent.find((s) => s.messageId === vendorId)?.message.tokenRef;
    if (status === "invalid_token" && tokenRef) this.devices.delete(tokenRef);
    return made;
  }
  /** Only what `receipt` told: a provider is silent until then. */
  async receipts(vendorIds: string[]): Promise<PushReceipt[]> {
    return vendorIds.flatMap((id) => {
      const t = this.told.get(id);
      return t ? [{ ...t }] : [];
    });
  }
  async verifyWebhook(
    body: Uint8Array,
    headers: Readonly<Record<string, string>>,
  ): Promise<PushReceipt[]> {
    return this.r.verify(body, headers);
  }
}
