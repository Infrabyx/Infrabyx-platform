// EMAIL alternative `smtp` (Finbyx PR-FBX-998, R1-D-507): sends rendered messages to a mail
// provider's SMTP submission service, for NOTIFY, so a provider can be chosen later by
// configuration alone. Rules:
// - Off (`int.email.smtp.enabled`, default false, read on every send) and unproven in
//   sandbox-status.json until the owner picks a relay: while off, nothing connects.
// - TLS required, never optional: `implicit` (port 465, TLS from the first byte) or `starttls`
//   (port 587, the server must offer STARTTLS, and nothing but EHLO is sent before it). TLS 1.2 or
//   later, the server's certificate checked against the configured host name; a server that does
//   not offer STARTTLS, or a failed handshake, refuses the send before any credential or address
//   leaves.
// - Credentials from SECRETS (`get` only, read on every connection, never kept); AUTH PLAIN, or
//   LOGIN where PLAIN is not offered, only inside TLS. A server that offers neither refuses.
// - The address guard of the EGRESS adapters (IPB-02-43): the host is resolved once and every answer
//   must be public; the socket goes to the checked address, with the host name for SNI and the
//   certificate check.
// - Rendered content only (`content`): a template message is refused, as is `sendRaw` (no envelope
//   recipients), `getStatus` and `verifyWebhook` (SMTP returns a queue id, not a delivery status;
//   bounces arrive as mail), `verifyDomain` and `suppress` (the provider's console).
// - A 4xx reply is transient (`IPB-PORT-002`, retryable); a 5xx reply is definite (`IPB-PORT-001`
//   with `definite: true`), so the router neither retries nor fails over a refused recipient.
// - With an idempotency key the Message-ID is derived from it, so a resend carries the same id for
//   the provider's or the recipient's de-duplication; SMTP itself has none (at-least-once, PL2-D-64).
// - The relay is Zoho ZeptoMail's India data centre (owner question #313; `ZEPTOMAIL_IN`), set
//   through `int.email.smtp.*` (`smtpRelayOptions`); a tenant mails from its own verified domain
//   (`tenantSender`, `int.email.sender.*`; R1-D-513).
// Residency follows the chosen provider: GLOBAL needs a DPA reference (IPB-DEV-05).
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP, connect as netConnect, type Socket } from "node:net";
import { connect as tlsConnect, type TLSSocket } from "node:tls";
import { PortError } from "@infrabyx/contracts/errors";
import {
  EmailMessage,
  type AdapterDescriptor,
  type EmailEvent,
  type EmailPort,
  type PortCall,
  type PortHealth,
  type SecretsPort,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import type { Residency } from "@infrabyx/contracts/data-class";
import { randomBytes, sha256Hex, ulid } from "@infrabyx/crypto";
import { isPublicAddress } from "../egress/guard.js";
import { assertBodyClass, loadAttachments, type LoadedAttachment } from "../messaging/common.js";

export interface SmtpBrand {
  /** `int.email.from.<brand>`: the envelope sender and the From address. */
  from: string;
  fromName?: string;
  replyTo?: string;
}

/**
 * A tenant's own sender (`int.email.sender.address` and `int.email.sender.domain`; owner question
 * #313, R1-D-513): each lender mails from its own domain, verified at the relay. The address's
 * domain must be `domain`, or the send is refused.
 */
export interface SmtpTenantSender {
  address: string;
  domain: string;
  fromName?: string;
  replyTo?: string;
}

/** Zoho ZeptoMail's India data centre, the relay the owner chose (owner question #313, R1-D-510). */
export const ZEPTOMAIL_IN = {
  host: "smtp.zeptomail.in",
  port: 587,
  tls: "starttls",
  residency: "IN",
} as const;

/** The `int.email.smtp.*` relay settings, as a product reads them from `@infrabyx/config`. */
export interface SmtpRelaySettings {
  /** `int.email.smtp.host` */
  host: string;
  /** `int.email.smtp.port` */
  port: number;
  /** `int.email.smtp.tls` */
  tls: "implicit" | "starttls";
  /** `int.email.smtp.credential_path`: the SECRETS folder holding `username` and `password`. */
  credentialPath: string;
}

const CREDENTIAL_PATH = /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*){0,7}$/;

/**
 * The adapter's relay options from the settings: the host, port and TLS mode, and the two SECRETS
 * paths `<prefix>/<env>/<credentialPath>/username` and `.../password` (`int.secrets.path_prefix`).
 */
export function smtpRelayOptions(
  s: SmtpRelaySettings,
  secrets: { prefix: string; env: string },
): Pick<SmtpEmailOptions, "host" | "port" | "tls" | "usernamePath" | "passwordPath"> {
  const refuse = (detail: string) =>
    new PortError("IPB-PORT-001", "EMAIL", { adapter: "smtp", detail });
  if (!CREDENTIAL_PATH.test(s.credentialPath))
    throw refuse("int.email.smtp.credential_path is a SECRETS path, never a literal");
  for (const part of [secrets.prefix, secrets.env])
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(part)) throw refuse("invalid SECRETS prefix or env");
  const base = `${secrets.prefix}/${secrets.env}/${s.credentialPath}`;
  return {
    host: s.host,
    port: s.port,
    tls: s.tls,
    usernamePath: `${base}/username`,
    passwordPath: `${base}/password`,
  };
}

export interface SmtpEmailOptions {
  /** `int.email.smtp.enabled`, read on every send; off by default (unproven until the owner picks a relay). */
  enabled: () => Promise<boolean> | boolean;
  /** The provider's submission host, as its certificate names it. */
  host: string;
  /** `implicit`: TLS from the first byte (default port 465); `starttls`: upgrade (default 587). */
  tls: "implicit" | "starttls";
  port?: number;
  /** Where the credentials are read from, on every connection. */
  secrets: Pick<SecretsPort, "get">;
  /** e.g. `secrets/<env>/email/smtp/username` */
  usernamePath: string;
  /** e.g. `secrets/<env>/email/smtp/password` */
  passwordPath: string;
  brands: Readonly<Record<string, SmtpBrand>>;
  /**
   * The tenant's own sender, read per send for `call.tenantId` (`int.email.sender.*`); when it
   * gives one, it replaces the brand's From. None, or no tenant on the call: the brand's.
   */
  tenantSender?: (tenantId: string) => Promise<SmtpTenantSender | null> | SmtpTenantSender | null;
  /** The provider's processing location: `IN` (default) or `GLOBAL` with `dpaRef`. */
  residency?: Residency;
  /** Vendor Assurance Room reference of the DPA (IPB-DEV-05); required when GLOBAL. */
  dpaRef?: string;
  storage?: StoragePort;
  /** The EHLO name; default the domain of the first brand's sender. */
  ehloName?: string;
  /** Default 10 s to connect and 60 s for the whole send. */
  connectTimeoutMs?: number;
  timeoutMs?: number;
  /** `health()` connects, says EHLO and QUIT (off by default: a probe every 30 s loads the provider). */
  healthProbe?: boolean;
  /** Tests only: the CA that issued the test server's certificate. */
  testOnlyCa?: string;
  /** Tests only: resolve names without DNS. */
  testOnlyResolve?: (host: string) => Promise<ReadonlyArray<{ address: string; family: number }>>;
  /** Tests only: admit 127.0.0.1 and ::1. Never in a deployment. */
  testOnlyAllowLoopback?: boolean;
  now?: () => number;
}

const ADDR = /^[^\s<>()[\]\\,;:"]+@[^\s<>()[\]\\,;:"]+$/;
const EHLO_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,253}[A-Za-z0-9])?$/;
const MAX_REPLY_BYTES = 64 * 1024;

export interface Reply {
  code: number;
  lines: string[];
}

export class SmtpReplyError extends Error {
  constructor(
    readonly step: string,
    readonly reply: Reply,
  ) {
    super(`${step}: ${reply.code}`);
  }
}

/** Line-oriented reader of SMTP replies over a socket that may be swapped for its TLS wrapper. */
export class Conversation {
  private buf = "";
  private waiters: Array<{ resolve: (r: Reply) => void; reject: (e: Error) => void }> = [];
  private failed: Error | undefined;
  constructor(public socket: Socket | TLSSocket) {
    this.attach(socket);
  }
  attach(socket: Socket | TLSSocket): void {
    this.socket = socket;
    socket.setEncoding("latin1");
    socket.on("data", (chunk: string) => this.data(chunk));
    socket.on("error", (e: Error) => this.fail(e));
    socket.on("close", () => this.fail(new Error("connection closed")));
  }
  detach(): void {
    this.socket.removeAllListeners("data");
    this.socket.removeAllListeners("error");
    this.socket.removeAllListeners("close");
  }
  private fail(e: Error): void {
    this.failed ??= e;
    for (const w of this.waiters.splice(0)) w.reject(e);
  }
  private data(chunk: string): void {
    this.buf += chunk;
    if (this.buf.length > MAX_REPLY_BYTES) return this.fail(new Error("reply too long"));
    this.drain();
  }
  /** Hands complete replies to waiting readers; a reply nobody asked for stays buffered. */
  private drain(): void {
    while (this.waiters.length > 0) {
      const lines: string[] = [];
      let rest = this.buf;
      let done: number | undefined;
      for (;;) {
        const i = rest.indexOf("\r\n");
        if (i < 0) break;
        const line = rest.slice(0, i);
        rest = rest.slice(i + 2);
        if (!/^\d{3}[ -]/.test(line) && line.length !== 3) return this.fail(new Error("bad reply"));
        lines.push(line.slice(4));
        if (line[3] !== "-") {
          done = Number(line.slice(0, 3));
          break;
        }
      }
      if (done === undefined) return;
      this.buf = rest;
      this.waiters.shift()?.resolve({ code: done, lines });
    }
  }
  /** Bytes received and not yet read as a reply (or a failed conversation). */
  pending(): boolean {
    return this.buf.length > 0 || this.failed !== undefined;
  }
  read(): Promise<Reply> {
    if (this.failed) return Promise.reject(this.failed);
    const r = new Promise<Reply>((resolve, reject) => this.waiters.push({ resolve, reject }));
    this.drain();
    return r;
  }
  async send(line: string): Promise<Reply> {
    const r = this.read();
    this.socket.write(`${line}\r\n`, "latin1");
    return r;
  }
}

const b64 = (s: string | Uint8Array) =>
  Buffer.from(typeof s === "string" ? Buffer.from(s, "utf8") : s).toString("base64");
const wrap76 = (s: string) => s.replace(/.{1,76}/g, "$&\r\n");
const ascii = (s: string) => /^[\x20-\x7e]*$/.test(s);
/** RFC 2047 encoded-word for a header value that is not plain ASCII. */
const word = (s: string) => (ascii(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const quoted = (s: string) =>
  ascii(s) ? `"${s.replace(/[\\"]/g, "\\$&")}"` : `=?UTF-8?B?${b64(s)}?=`;

/** RFC 5322 date in UTC. */
function rfc5322Date(ms: number): string {
  const d = new Date(ms);
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const p = (n: number) => String(n).padStart(2, "0");
  return `${days[d.getUTCDay()]}, ${p(d.getUTCDate())} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`;
}

function filenameParam(name: string): string {
  return ascii(name) && !/["\\]/.test(name)
    ? `filename="${name}"`
    : `filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** The message as MIME: base64 parts, so no line is long and no body line starts with a dot. */
export function smtpMime(o: {
  from: string;
  fromName?: string;
  to: readonly string[];
  cc?: readonly string[];
  replyTo?: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: readonly LoadedAttachment[];
  messageId: string;
  date: number;
}): string {
  const boundary = () => `ipb_${Buffer.from(randomBytes(12)).toString("hex")}`;
  const part = (type: string, body: string) =>
    `Content-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap76(b64(body))}`;
  let body: string;
  let type: string;
  if (o.html) {
    const b = boundary();
    type = `multipart/alternative; boundary="${b}"`;
    body = `--${b}\r\n${part("text/plain", o.text)}--${b}\r\n${part("text/html", o.html)}--${b}--\r\n`;
  } else {
    type = "text/plain; charset=UTF-8";
    body = wrap76(b64(o.text));
  }
  if (o.attachments?.length) {
    const b = boundary();
    const inner = o.html
      ? `Content-Type: ${type}\r\n\r\n${body}`
      : `Content-Type: ${type}\r\nContent-Transfer-Encoding: base64\r\n\r\n${body}`;
    const files = o.attachments
      .map(
        (f) =>
          `--${b}\r\nContent-Type: ${f.contentType}\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; ${filenameParam(f.filename)}\r\n\r\n${wrap76(b64(f.body))}`,
      )
      .join("");
    body = `--${b}\r\n${inner}${files}--${b}--\r\n`;
    type = `multipart/mixed; boundary="${b}"`;
  }
  const headers = [
    `From: ${o.fromName ? `${quoted(o.fromName)} ` : ""}<${o.from}>`,
    `To: ${o.to.join(", ")}`,
    ...(o.cc?.length ? [`Cc: ${o.cc.join(", ")}`] : []),
    ...(o.replyTo ? [`Reply-To: ${o.replyTo}`] : []),
    `Subject: ${word(o.subject)}`,
    `Date: ${rfc5322Date(o.date)}`,
    `Message-ID: ${o.messageId}`,
    "MIME-Version: 1.0",
    `Content-Type: ${type}`,
    ...(o.html || o.attachments?.length ? [] : ["Content-Transfer-Encoding: base64"]),
  ];
  return `${headers.join("\r\n")}\r\n\r\n${body}`;
}

export class SmtpEmail implements EmailPort {
  readonly descriptor: AdapterDescriptor;

  constructor(private readonly o: SmtpEmailOptions) {
    const residency = o.residency ?? "IN";
    const refuse = (detail: string) =>
      new PortError("IPB-PORT-001", "EMAIL", { adapter: "smtp", detail });
    if (residency === "GLOBAL" && !o.dpaRef)
      throw new PortError("IPB-PORT-003", "EMAIL", {
        adapter: "smtp",
        detail: "a GLOBAL provider needs a DPA reference (IPB-DEV-05)",
      });
    if (o.tls !== "implicit" && o.tls !== "starttls")
      throw refuse("tls must be implicit or starttls; plaintext SMTP is never used");
    if (!EHLO_NAME.test(o.host)) throw refuse("host is not a host name");
    if (o.port !== undefined && !(Number.isInteger(o.port) && o.port > 0 && o.port < 65536))
      throw refuse("port is not a TCP port");
    for (const [name, b] of Object.entries(o.brands))
      if (!ADDR.test(b.from) || (b.replyTo !== undefined && !ADDR.test(b.replyTo)))
        throw refuse(`brand ${name}: from and replyTo are plain addresses`);
    if (o.ehloName !== undefined && !EHLO_NAME.test(o.ehloName)) throw refuse("ehloName");
    this.descriptor = {
      port: "EMAIL",
      adapter: "smtp",
      residency,
      maxDataClass: "INTERNAL",
      ...(o.dpaRef ? { dpaRef: o.dpaRef } : {}),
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
  }

  private unsupported(what: string): never {
    throw new PortError("IPB-PORT-001", "EMAIL", {
      adapter: "smtp",
      detail: `smtp: ${what}`,
      meta: { reason: "unsupported" },
    });
  }

  /** The From of this send: the tenant's own verified sender when it has one, else the brand's. */
  private async sender(b: SmtpBrand, call?: PortCall): Promise<SmtpBrand> {
    if (!this.o.tenantSender || !call?.tenantId) return b;
    const t = await this.o.tenantSender(call.tenantId);
    if (!t) return b;
    const refuse = (reason: string, detail: string) =>
      new PortError("IPB-PORT-001", "EMAIL", {
        adapter: "smtp",
        detail,
        meta: { reason, definite: true },
      });
    const domain = t.domain.toLowerCase();
    if (!EHLO_NAME.test(domain) || !domain.includes("."))
      throw refuse("invalid_request", "int.email.sender.domain is not a domain name");
    if (!ADDR.test(t.address) || (t.replyTo !== undefined && !ADDR.test(t.replyTo)))
      throw refuse("invalid_request", "the tenant's sender is not a plain address");
    if (t.address.slice(t.address.lastIndexOf("@") + 1).toLowerCase() !== domain)
      throw refuse(
        "sender_domain_mismatch",
        "the tenant's sender address is not on its sender domain (int.email.sender.*)",
      );
    return {
      from: t.address,
      ...(t.fromName ? { fromName: t.fromName } : {}),
      ...(t.replyTo ? { replyTo: t.replyTo } : b.replyTo ? { replyTo: b.replyTo } : {}),
    };
  }

  private ehloName(): string {
    if (this.o.ehloName) return this.o.ehloName;
    const first = Object.values(this.o.brands)[0];
    const d = first?.from.split("@")[1];
    return d && EHLO_NAME.test(d) ? d : "localhost";
  }

  private async address(): Promise<string> {
    const h = this.o.host;
    const refuse = (reason: string, detail: string) =>
      new PortError("IPB-PORT-002", "EMAIL", { adapter: "smtp", detail, meta: { reason } });
    let answers: ReadonlyArray<{ address: string; family: number }>;
    if (isIP(h) !== 0) answers = [{ address: h, family: isIP(h) }];
    else {
      try {
        answers = await (this.o.testOnlyResolve
          ? this.o.testOnlyResolve(h)
          : dnsLookup(h, { all: true, verbatim: true }));
      } catch {
        throw refuse("dns", "the SMTP host did not resolve");
      }
    }
    if (answers.length === 0) throw refuse("dns", "the SMTP host has no address");
    const loopbackOk = this.o.testOnlyAllowLoopback === true;
    for (const a of answers)
      if (
        !isPublicAddress(a.address) &&
        !(loopbackOk && (a.address === "127.0.0.1" || a.address === "::1"))
      )
        throw new PortError("IPB-PORT-003", "EMAIL", {
          adapter: "smtp",
          detail: "the SMTP host resolves to a refused address range",
          meta: { reason: "address" },
        });
    return answers[0]!.address;
  }

  private tlsOptions() {
    return {
      servername: this.o.host,
      minVersion: "TLSv1.2" as const,
      rejectUnauthorized: true,
      ...(this.o.testOnlyCa ? { ca: this.o.testOnlyCa } : {}),
    };
  }

  /** Connect, secure, say EHLO and authenticate; `run` gets the conversation inside TLS. */
  private async session<T>(
    auth: boolean,
    run: (c: Conversation, ext: ReadonlySet<string>, size: number | undefined) => Promise<T>,
  ): Promise<T> {
    const address = await this.address();
    const port = this.o.port ?? (this.o.tls === "implicit" ? 465 : 587);
    const connectMs = this.o.connectTimeoutMs ?? 10_000;
    const totalMs = this.o.timeoutMs ?? 60_000;
    let socket: Socket | TLSSocket | undefined;
    const secured = (s: TLSSocket) =>
      new Promise<TLSSocket>((resolve, reject) => {
        s.once("secureConnect", () => resolve(s));
        s.once("error", reject);
      });
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_r, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new PortError("IPB-PORT-002", "EMAIL", {
              adapter: "smtp",
              detail: "smtp: the send timed out",
              meta: { reason: "timeout" },
            }),
          ),
        totalMs,
      );
    });
    const work = (async () => {
      if (this.o.tls === "implicit") {
        socket = await secured(tlsConnect({ host: address, port, ...this.tlsOptions() }));
      } else {
        const plain = netConnect({ host: address, port });
        socket = plain;
        await new Promise<void>((resolve, reject) => {
          plain.once("connect", resolve);
          plain.once("error", reject);
        });
      }
      const first = socket;
      first.setTimeout(connectMs * 3, () => first.destroy(new Error("idle timeout")));
      const c = new Conversation(first);
      const expect = (step: string, r: Reply, ...ok: number[]) => {
        if (!ok.includes(r.code)) throw new SmtpReplyError(step, r);
        return r;
      };
      expect("greeting", await c.read(), 220);
      let ehlo = expect("ehlo", await c.send(`EHLO ${this.ehloName()}`), 250);
      if (this.o.tls === "starttls") {
        const offered = ehlo.lines.slice(1).some((l) => l.toUpperCase() === "STARTTLS");
        if (!offered)
          throw new PortError("IPB-PORT-002", "EMAIL", {
            adapter: "smtp",
            detail: "smtp: the server does not offer STARTTLS; nothing was sent",
            meta: { reason: "tls_required" },
          });
        expect("starttls", await c.send("STARTTLS"), 220);
        // Anything the server sent after its 220 in plaintext is refused, never read inside TLS.
        if (c.pending())
          throw new PortError("IPB-PORT-002", "EMAIL", {
            adapter: "smtp",
            detail: "smtp: data after STARTTLS before the handshake; nothing was sent",
            meta: { reason: "tls_required" },
          });
        c.detach();
        const t = await secured(tlsConnect({ socket: first, ...this.tlsOptions() }));
        socket = t;
        c.attach(t);
        ehlo = expect("ehlo", await c.send(`EHLO ${this.ehloName()}`), 250);
      }
      const ext = new Set<string>();
      let size: number | undefined;
      let mechanisms: string[] = [];
      for (const l of ehlo.lines.slice(1)) {
        const [k, ...v] = l.split(" ");
        const key = (k ?? "").toUpperCase();
        ext.add(key);
        if (key === "SIZE" && /^\d+$/.test(v[0] ?? "")) size = Number(v[0]) || undefined;
        if (key === "AUTH") mechanisms = v.map((m) => m.toUpperCase());
      }
      if (auth) {
        const username = (await this.o.secrets.get(this.o.usernamePath)).value;
        const password = (await this.o.secrets.get(this.o.passwordPath)).value;
        if (mechanisms.includes("PLAIN")) {
          expect("auth", await c.send(`AUTH PLAIN ${b64(`\0${username}\0${password}`)}`), 235);
        } else if (mechanisms.includes("LOGIN")) {
          expect("auth", await c.send("AUTH LOGIN"), 334);
          expect("auth", await c.send(b64(username)), 334);
          expect("auth", await c.send(b64(password)), 235);
        } else
          throw new PortError("IPB-PORT-001", "EMAIL", {
            adapter: "smtp",
            detail: "smtp: the server offers neither AUTH PLAIN nor AUTH LOGIN",
            meta: { reason: "auth_unavailable" },
          });
      }
      const out = await run(c, ext, size);
      await c.send("QUIT").catch(() => undefined);
      return out;
    })();
    try {
      return await Promise.race([work, deadline]);
    } catch (e) {
      throw this.mapError(e);
    } finally {
      clearTimeout(timer);
      socket?.destroy();
      work.catch(() => undefined);
    }
  }

  private mapError(e: unknown): PortError {
    if (e instanceof PortError) return e;
    if (e instanceof SmtpReplyError) {
      const meta = { reason: `smtp_${e.reply.code}`, step: e.step, vendorStatus: e.reply.code };
      if (e.step === "auth" && e.reply.code >= 500)
        return new PortError("IPB-PORT-001", "EMAIL", {
          adapter: "smtp",
          detail: "smtp: the server refused the credentials",
          meta: { ...meta, reason: "credentials", definite: true },
        });
      if (e.reply.code >= 500)
        return new PortError("IPB-PORT-001", "EMAIL", {
          adapter: "smtp",
          detail: `smtp: ${e.step} refused (${e.reply.code})`,
          meta: { ...meta, definite: true },
        });
      return new PortError("IPB-PORT-002", "EMAIL", {
        adapter: "smtp",
        detail: `smtp: ${e.step} deferred (${e.reply.code})`,
        meta,
      });
    }
    const err = e as NodeJS.ErrnoException;
    const tlsFail = /CERT|SSL|TLS|self.signed|altname|unable to verify/i.test(
      `${err.code ?? ""} ${err.message ?? ""}`,
    );
    return new PortError("IPB-PORT-002", "EMAIL", {
      adapter: "smtp",
      detail: tlsFail ? "smtp: the TLS handshake failed" : "smtp: the connection failed",
      meta: { reason: tlsFail ? "tls" : "connection" },
    });
  }

  async send(message: EmailMessage, call?: PortCall): Promise<{ messageId: string }> {
    assertBodyClass(this.descriptor, call);
    if (!(await this.o.enabled()))
      throw new PortError("IPB-PORT-001", "EMAIL", {
        adapter: "smtp",
        detail: "the SMTP adapter is off (int.email.smtp.enabled); nothing was sent",
        meta: { reason: "adapter_disabled", definite: true },
      });
    const m = EmailMessage.parse(message);
    const b = this.o.brands[m.brand];
    if (!b)
      throw new PortError("IPB-PORT-001", "EMAIL", {
        adapter: "smtp",
        detail: `brand ${m.brand} has no sender configured (int.email.from.<brand>)`,
      });
    if (!m.content) this.unsupported("sends rendered content only; render the template first");
    const sender = await this.sender(b, call);
    const rcpts = [...m.to, ...(m.cc ?? [])];
    const replyTo = m.replyTo ?? sender.replyTo;
    for (const a of [...rcpts, ...(replyTo ? [replyTo] : [])])
      if (!ADDR.test(a))
        throw new PortError("IPB-PORT-001", "EMAIL", {
          adapter: "smtp",
          detail: "an address is not a plain address",
          meta: { reason: "invalid_request", definite: true },
        });
    const files = await loadAttachments(this.descriptor, m.attachments, this.o.storage, m.files);
    const domain = sender.from.split("@")[1]!;
    const local = call?.idempotencyKey
      ? `ipb.${sha256Hex(`ipb/smtp-message-id/${call.idempotencyKey}`).slice(0, 32)}`
      : `ipb.${ulid().toLowerCase()}`;
    const messageId = `<${local}@${domain}>`;
    const mime = smtpMime({
      from: sender.from,
      ...(sender.fromName ? { fromName: sender.fromName } : {}),
      to: m.to,
      ...(m.cc ? { cc: m.cc } : {}),
      ...(replyTo ? { replyTo } : {}),
      subject: m.content.subject,
      text: m.content.text,
      ...(m.content.html ? { html: m.content.html } : {}),
      attachments: files,
      messageId,
      date: (this.o.now ?? Date.now)(),
    });
    // Dot-stuffing (RFC 5321 §4.5.2); base64 bodies never start a line with a dot, headers may not.
    const data = mime.replace(/\r\n\./g, "\r\n..");
    await this.session(true, async (c, _ext, size) => {
      if (size !== undefined && Buffer.byteLength(data, "latin1") > size)
        throw new PortError("IPB-PORT-003", "EMAIL", {
          adapter: "smtp",
          detail: "the message is larger than the server accepts",
          meta: { reason: "size", definite: true },
        });
      const ok = (step: string, r: Reply, ...codes: number[]) => {
        if (!codes.includes(r.code)) throw new SmtpReplyError(step, r);
      };
      ok("mail", await c.send(`MAIL FROM:<${sender.from}>`), 250);
      for (const r of rcpts) ok("rcpt", await c.send(`RCPT TO:<${r}>`), 250, 251);
      ok("data", await c.send("DATA"), 354);
      const done = c.read();
      c.socket.write(`${data}${data.endsWith("\r\n") ? "" : "\r\n"}.\r\n`, "latin1");
      ok("data", await done, 250);
    });
    return { messageId: messageId.slice(1, -1) };
  }

  async sendRaw(_mime: Uint8Array, _call?: PortCall): Promise<{ messageId: string }> {
    return this.unsupported("raw MIME has no envelope recipients; use send");
  }

  async getStatus(_messageId: string): Promise<{ status: string; at?: string }> {
    return this.unsupported("SMTP answers a queue id, not a delivery status");
  }

  async verifyWebhook(
    _rawBody: Uint8Array,
    _headers: Readonly<Record<string, string>>,
  ): Promise<EmailEvent[]> {
    return this.unsupported("SMTP has no delivery webhooks; bounces arrive as mail");
  }

  async verifyDomain(_domain: string): Promise<{
    verified: boolean;
    dnsRecords: Array<{ type: string; name: string; value: string }>;
  }> {
    return this.unsupported("sending domains are verified in the provider's console");
  }

  async suppress(_address: string, _reason: "bounce" | "complaint" | "manual"): Promise<void> {
    return this.unsupported("suppressions are kept by NOTIFY and the provider");
  }

  async health(): Promise<PortHealth> {
    const t = Date.now();
    const at = () => new Date().toISOString();
    if (!this.o.healthProbe)
      return { status: "up", latency_ms: 0, checked_at: at(), detail: { probed: false } };
    try {
      await this.session(false, async () => undefined);
      return {
        status: "up",
        latency_ms: Date.now() - t,
        checked_at: at(),
        detail: { probed: true },
      };
    } catch (e) {
      return {
        status: "down",
        latency_ms: Date.now() - t,
        checked_at: at(),
        detail: { probed: true, reason: String((e as PortError).meta?.reason ?? "unknown") },
      };
    }
  }
}
