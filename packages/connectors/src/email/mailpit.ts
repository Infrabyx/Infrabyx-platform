// EMAIL adapter `mailpit` (Equator PR-EQ-014; R1-D-563): plain SMTP to the local stack's Mailpit, so a
// person can read a sign-in code in its inbox. It has no TLS and no credentials, so it is refused
// outside local, dev and test, and it never connects to a public address: `smtp` is the adapter for a
// provider, and it always asks for TLS. The provider name is already in `int.email.provider`.
import { lookup as dnsLookup } from "node:dns/promises";
import { connect } from "node:net";
import type { AppEnv } from "@infrabyx/contracts/env";
import { PortError } from "@infrabyx/contracts/errors";
import {
  EmailMessage,
  type AdapterDescriptor,
  type EmailEvent,
  type EmailPort,
  type PortCall,
  type PortHealth,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import { isPublicAddress } from "../egress/guard.js";
import { assertBodyClass, loadAttachments } from "../messaging/common.js";
import { Conversation, SmtpReplyError, smtpMime, type Reply, type SmtpBrand } from "./smtp.js";

const MAILPIT_ENVS: readonly AppEnv[] = ["local", "dev", "test"];
const ADDR = /^[^\s<>()[\]\\,;:"]+@[^\s<>()[\]\\,;:"]+$/;

export interface MailpitEmailOptions {
  env: AppEnv;
  /** `int.email.mailpit.enabled`, read on every send; off by default. */
  enabled: () => Promise<boolean> | boolean;
  brands: Readonly<Record<string, SmtpBrand>>;
  /** Default `localhost`; `mailpit` from another container of the stack. */
  host?: string;
  /** Default 51025, the port the platform's compose file publishes; 1025 inside the stack. */
  port?: number;
  storage?: StoragePort;
  /** Default 10 s for the whole send. */
  timeoutMs?: number;
}

export class MailpitEmail implements EmailPort {
  readonly descriptor: AdapterDescriptor = {
    port: "EMAIL",
    adapter: "mailpit",
    residency: "IN",
    maxDataClass: "INTERNAL",
    capabilities: {
      content: "native",
      attachments: "native",
      templates: "unsupported",
      sendRaw: "unsupported",
      getStatus: "unsupported",
      verifyWebhook: "unsupported",
      verifyDomain: "unsupported",
      suppress: "unsupported",
      inbound: "unsupported",
    },
  };

  constructor(private readonly o: MailpitEmailOptions) {
    if (!MAILPIT_ENVS.includes(o.env))
      throw new PortError("IPB-PORT-005", "EMAIL", {
        adapter: "mailpit",
        detail: `mailpit sends without TLS and never runs in ${o.env}`,
      });
  }

  private refuse(detail: string, reason: string): PortError {
    return new PortError("IPB-PORT-001", "EMAIL", {
      adapter: "mailpit",
      detail,
      meta: { reason, definite: true },
    });
  }

  private async session(run: (c: Conversation) => Promise<void>): Promise<void> {
    const host = this.o.host ?? "localhost";
    const down = (reason: string) =>
      new PortError("IPB-PORT-002", "EMAIL", {
        adapter: "mailpit",
        detail: "mailpit did not take the message; is the local stack up?",
        meta: { reason },
      });
    const answers = await dnsLookup(host, { all: true }).catch(() => {
      throw down("dns");
    });
    // Every answer must be local, and the socket goes to the address that was checked.
    if (!answers[0] || answers.some((a) => isPublicAddress(a.address)))
      throw new PortError("IPB-PORT-003", "EMAIL", {
        adapter: "mailpit",
        detail: "mailpit is only ever on a local address",
        meta: { reason: "address" },
      });
    const v4 = answers.find((a) => a.family === 4) ?? answers[0];
    const socket = connect({ host: v4.address, port: this.o.port ?? 51025 });
    const timer = setTimeout(
      () => socket.destroy(new Error("timeout")),
      this.o.timeoutMs ?? 10_000,
    );
    const c = new Conversation(socket);
    try {
      expectCode("greeting", await c.read(), 220);
      expectCode("ehlo", await c.send("EHLO localhost"), 250);
      await run(c);
      await c.send("QUIT").catch(() => undefined);
    } catch (e) {
      if (e instanceof SmtpReplyError && e.reply.code >= 500)
        throw this.refuse(`mailpit: ${e.step} refused (${e.reply.code})`, `smtp_${e.reply.code}`);
      throw down(e instanceof SmtpReplyError ? `smtp_${e.reply.code}` : "connection");
    } finally {
      clearTimeout(timer);
      socket.destroy();
    }
  }

  async send(message: EmailMessage, call?: PortCall): Promise<{ messageId: string }> {
    assertBodyClass(this.descriptor, call);
    if (!(await this.o.enabled()))
      throw this.refuse(
        "the Mailpit adapter is off (int.email.mailpit.enabled); nothing was sent",
        "adapter_disabled",
      );
    const m = EmailMessage.parse(message);
    const b = this.o.brands[m.brand];
    if (!b) throw this.refuse(`brand ${m.brand} has no sender configured`, "brand");
    if (!m.content) throw this.refuse("mailpit sends rendered content only", "unsupported");
    const rcpts = [...m.to, ...(m.cc ?? [])];
    const replyTo = m.replyTo ?? b.replyTo;
    for (const a of [b.from, ...rcpts, ...(replyTo ? [replyTo] : [])])
      if (!ADDR.test(a)) throw this.refuse("an address is not a plain address", "invalid_request");
    const files = await loadAttachments(this.descriptor, m.attachments, this.o.storage, m.files);
    const local = call?.idempotencyKey
      ? sha256Hex(`ipb/mailpit-message-id/${call.idempotencyKey}`).slice(0, 32)
      : ulid().toLowerCase();
    const messageId = `ipb.${local}@${b.from.split("@")[1]!}`;
    const data = smtpMime({
      from: b.from,
      ...(b.fromName ? { fromName: b.fromName } : {}),
      to: m.to,
      ...(m.cc ? { cc: m.cc } : {}),
      ...(replyTo ? { replyTo } : {}),
      subject: m.content.subject,
      text: m.content.text,
      ...(m.content.html ? { html: m.content.html } : {}),
      attachments: files,
      messageId: `<${messageId}>`,
      date: Date.now(),
    }).replace(/\r\n\./g, "\r\n..");
    await this.session(async (c) => {
      expectCode("mail", await c.send(`MAIL FROM:<${b.from}>`), 250);
      for (const r of rcpts) expectCode("rcpt", await c.send(`RCPT TO:<${r}>`), 250, 251);
      expectCode("data", await c.send("DATA"), 354);
      const done = c.read();
      c.socket.write(`${data}${data.endsWith("\r\n") ? "" : "\r\n"}.\r\n`, "latin1");
      expectCode("data", await done, 250);
    });
    return { messageId };
  }

  async sendRaw(): Promise<{ messageId: string }> {
    throw this.refuse("raw MIME has no envelope recipients; use send", "unsupported");
  }
  async getStatus(): Promise<{ status: string; at?: string }> {
    throw this.refuse("read the message in Mailpit", "unsupported");
  }
  async verifyWebhook(): Promise<EmailEvent[]> {
    throw this.refuse("mailpit has no webhooks", "unsupported");
  }
  async verifyDomain(): Promise<never> {
    throw this.refuse("mailpit verifies no domain", "unsupported");
  }
  async suppress(): Promise<void> {
    throw this.refuse("mailpit suppresses nothing", "unsupported");
  }

  async health(): Promise<PortHealth> {
    const t = Date.now();
    const status = await this.session(async () => undefined).then(
      () => "up" as const,
      () => "down" as const,
    );
    return { status, latency_ms: Date.now() - t, checked_at: new Date().toISOString() };
  }
}

function expectCode(step: string, r: Reply, ...codes: number[]): void {
  if (!codes.includes(r.code)) throw new SmtpReplyError(step, r);
}
