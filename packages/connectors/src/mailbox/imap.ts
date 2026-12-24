// MAILBOX reference adapter `imap` (Operations Hub PR-OH-38; ADR-0021; R1-D-621; threat model §3.335):
// reads one mailbox over IMAP with TLS. One connection for each call.
//   * Reading only. The commands are AUTHENTICATE, EXAMINE (the read-only way to open a mailbox), UID
//     SEARCH, UID FETCH with BODY.PEEK (which leaves a message unread) and LOGOUT, and no other.
//   * Before anything is sent: the switch `int.mailbox.imap.enabled`; the mailbox's shape; its host on
//     `int.mailbox.imap.allow_hosts`, declared as in India; every address of the host public.
//   * TLS from the first byte, version 1.2 or newer, with the server's certificate checked against its
//     name. No STARTTLS: a man in the middle can take that offer away.
//   * The password comes from SECRETS for each connection. Providers that take only OAuth are not served.
//   * A server is not trusted: limits on every line, literal and answer, and one deadline for the call.
//   * Refusals carry fixed words only: no host, no address, no user, nothing the server said.
import { lookup as dnsLookup } from "node:dns/promises";
import { connect, type ConnectionOptions, type TLSSocket } from "node:tls";
import { z } from "zod";
import { PortError } from "@infrabyx/contracts/errors";
import {
  MAILBOX_LIMITS,
  mailboxRefusal,
  mailboxRequest,
  type AdapterDescriptor,
  type MailboxAnswer,
  type MailboxMessage,
  type MailboxPort,
  type MailboxReadRequest,
  type MailboxRefusal,
  type PortCall,
  type PortHealth,
  type SecretsPort,
} from "@infrabyx/contracts/ports";
import { isPublicAddress } from "../egress/governed.js";
import { ImapFault, ImapNo, ImapSession, type ImapLine } from "./session.js";

const ADAPTER = "imap";
const refuse = (reason: MailboxRefusal, detail: string) => mailboxRefusal(ADAPTER, reason, detail);

const host = z
  .string()
  .regex(
    /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/,
  )
  // A certificate names a host, so an address in numbers is refused.
  .refine((h) => /[a-z]/.test(h.slice(h.lastIndexOf(".") + 1)));
/** One mailbox, from the product's configuration. */
export const ImapMailbox = z
  .object({
    host,
    port: z.number().int().min(1).max(65_535).default(993),
    // A control character would end the login record.
    username: z
      .string()
      .min(1)
      .max(320)
      .regex(/^\P{Cc}+$/u),
    /** The SECRETS path of the password (at some providers an "app password"). */
    passwordSecret: z.string().max(512).regex(/^\S+$/),
    /** The folder to read. */
    folder: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,199}$/)
      .default("INBOX"),
  })
  .strict();
export type ImapMailbox = z.input<typeof ImapMailbox>;

/** `int.mailbox.imap.allow_hosts`. */
export const ImapAllowList = z
  .array(
    z
      .object({
        host,
        /** The operator's record that the provider keeps the mail in India. */
        residency: z.string().max(16),
        attestation: z.string().max(256).optional(),
      })
      .strict(),
  )
  .max(256);

export interface ImapMailboxOptions {
  /** `int.mailbox.imap.enabled`, read on every call; off by default. */
  enabled: () => Promise<boolean> | boolean;
  /** `int.mailbox.imap.allow_hosts`, read on every call; empty refuses every host. */
  allowHosts: () => Promise<unknown> | unknown;
  /** The mailbox (the product's configuration), read on every call. */
  mailbox: () => Promise<unknown> | unknown;
  secrets: Pick<SecretsPort, "get">;
  /** The whole call (default 120 s). */
  timeoutMs?: number;
  /** Tests only: names without DNS, the local mail server and its own certificate authority. */
  testOnly?: { address: string; ca: string };
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
/** The day before, because the server compares days in a time zone of its own. */
function searchDay(since: Date): string {
  const d = new Date(since.getTime() - 86_400_000);
  return `${String(d.getUTCDate())}-${MONTHS[d.getUTCMonth()]!}-${String(d.getUTCFullYear())}`;
}
/** `INTERNALDATE`, as in "02-Dec-2026 10:00:00 +0530". */
function receivedAt(s: string): Date | null {
  const m = /^([ \d]\d)-([A-Z][a-z]{2})-(\d{4}) (\d\d):(\d\d):(\d\d) ([+-])(\d\d)(\d\d)$/.exec(s);
  const month = m ? MONTHS.indexOf(m[2]!) : -1;
  if (!m || month < 0) return null;
  const zone = (Number(m[8]) * 60 + Number(m[9])) * (m[7] === "-" ? -1 : 1);
  return new Date(Date.UTC(+m[3]!, month, +m[1]!, +m[4]!, +m[5]!, +m[6]!) - zone * 60_000);
}
const TLS_FAULT = /^(ERR_TLS_|ERR_SSL_|CERT_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_|HOSTNAME_)/;

interface Found {
  uid: number;
  at: Date;
  size: number;
}

export class ImapMailboxReader implements MailboxPort {
  readonly descriptor: AdapterDescriptor = {
    port: "MAILBOX",
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };

  constructor(private readonly o: ImapMailboxOptions) {}

  /** The settings only: a probe that signs in every 30 seconds would lock accounts. */
  async health(): Promise<PortHealth> {
    const at = new Date().toISOString();
    try {
      await this.prepare();
      return { status: "up", latency_ms: 0, checked_at: at, detail: { probed: false } };
    } catch (e) {
      const reason = (e as PortError).meta?.reason;
      return {
        status: "down",
        latency_ms: 0,
        checked_at: at,
        detail: { reason: typeof reason === "string" ? reason : "unavailable" },
      };
    }
  }

  private async prepare(): Promise<z.output<typeof ImapMailbox>> {
    if (!(await this.o.enabled())) throw refuse("disabled", "int.mailbox.imap.enabled is off");
    const m = ImapMailbox.safeParse(await this.o.mailbox());
    if (!m.success) throw refuse("invalid", "the mailbox's configuration is not usable");
    const list = ImapAllowList.safeParse(await this.o.allowHosts());
    if (!list.success || !list.data.some((h) => h.host === m.data.host && h.residency === "IN"))
      throw refuse("not_allowed", "the host is not on int.mailbox.imap.allow_hosts as in India");
    return m.data;
  }

  async read(raw: MailboxReadRequest, _call?: PortCall): Promise<MailboxAnswer> {
    const req = mailboxRequest(ADAPTER, raw);
    const after = /^(\d{1,10})\.(\d{1,10})$/.exec(req.after ?? "0.0");
    if (!after) throw refuse("invalid", "the position is not this adapter's");
    const box = await this.prepare();
    let late = false;
    let socket: TLSSocket | undefined;
    const timer = setTimeout(() => {
      late = true;
      socket?.destroy();
    }, this.o.timeoutMs ?? 120_000);
    try {
      let password: string;
      try {
        password = (await this.o.secrets.get(box.passwordSecret)).value;
      } catch {
        throw refuse("unavailable", "the password could not be read from SECRETS");
      }
      socket = await this.open(box.host, box.port);
      // The deadline may have passed while there was no connection to end.
      if (late) throw new ImapFault("closed");
      const s = new ImapSession(socket, MAILBOX_LIMITS.maxMessageBytes + 1);
      await s.greeting();
      const login = Buffer.from(`\u0000${box.username}\u0000${password}`).toString("base64");
      await s.command("AUTHENTICATE PLAIN", login).catch((e: unknown) => {
        if (e instanceof ImapNo && !["UNAVAILABLE", "INUSE", "LIMIT"].includes(e.code))
          throw refuse("auth_failed", "the server refused the sign-in");
        throw e;
      });
      const answer = await this.messages(s, box.folder, req, Number(after[1]), Number(after[2]));
      // The answer is complete; a server that fails at the goodbye changes nothing.
      await s.command("LOGOUT").catch(() => undefined);
      return answer;
    } catch (e) {
      if (late) throw refuse("timeout", "the mailbox took too long");
      if (e instanceof PortError) throw e;
      if (e instanceof ImapFault && e.kind === "protocol")
        throw refuse("protocol", "the server's answer is not usable");
      if (TLS_FAULT.test(String((e as { code?: unknown }).code)))
        throw refuse("certificate", "the server's certificate or TLS version is not acceptable");
      throw refuse("unavailable", "the mail server could not be read");
    } finally {
      clearTimeout(timer);
      socket?.destroy();
    }
  }

  private async open(name: string, port: number): Promise<TLSSocket> {
    const t = this.o.testOnly;
    const found = t ? [t] : await dnsLookup(name, { all: true });
    if (!found.length || (!t && found.some((a) => !isPublicAddress(a.address))))
      throw refuse("not_allowed", "the host's address is not a public one");
    const options: ConnectionOptions = {
      // The address that was checked: a second look-up cannot put another in its place.
      host: found[0]!.address,
      port,
      servername: name,
      minVersion: "TLSv1.2",
      rejectUnauthorized: true,
      timeout: 15_000,
      ...(t ? { ca: t.ca } : {}),
    };
    return new Promise((resolve, reject) => {
      const socket = connect(options);
      const fail = (e: Error) => {
        socket.destroy();
        reject(e);
      };
      socket.once("error", fail);
      socket.once("timeout", () => fail(new ImapFault("closed")));
      socket.once("secureConnect", () => {
        socket.off("error", fail);
        socket.setTimeout(0);
        // Errors from here on reach the reader; this keeps a late one from ending the process.
        socket.on("error", () => undefined);
        resolve(socket);
      });
    });
  }

  private async messages(
    s: ImapSession,
    folder: string,
    req: ReturnType<typeof mailboxRequest>,
    life: number,
    last: number,
  ): Promise<MailboxAnswer> {
    const opened = await s.command(`EXAMINE "${folder}"`).catch((e: unknown) => {
      if (e instanceof ImapNo) throw refuse("no_such_mailbox", "the folder could not be opened");
      throw e;
    });
    const now = opened
      .map((l) => /^\* OK \[UIDVALIDITY (\d{1,10})\]/i.exec(String(l[0]))?.[1])
      .find(Boolean);
    if (!now) throw new ImapFault("protocol");
    const same = life === Number(now);
    const from = same ? last : 0;
    const found = (
      await s.command(`UID SEARCH UID ${String(from + 1)}:* SINCE ${searchDay(req.since)}`)
    ).flatMap((l) => /^\* SEARCH((?: \d{1,10})*)\s*$/i.exec(String(l[0]))?.[1] ?? []);
    // An answer that cannot be read must not look like an empty mailbox.
    if (!found.length) throw new ImapFault("protocol");
    const uids = found
      .flatMap((l) => l.split(" ").filter(Boolean).map(Number))
      // `n:*` always means at least the newest message, also when that is below n.
      .filter((u) => u > from)
      .sort((x, y) => x - y);

    const wanted: Found[] = [];
    for (let i = 0; i < uids.length && wanted.length <= req.max; i += 100)
      wanted.push(
        ...(await this.facts(s, uids.slice(i, i + 100))).filter((f) => f.at >= req.since),
      );

    const messages: MailboxMessage[] = [];
    let bytes = 0;
    let gone = 0;
    for (const f of wanted.slice(0, req.max)) {
      let raw: Buffer | null = null;
      if (f.size <= MAILBOX_LIMITS.maxMessageBytes) {
        if (messages.length && bytes + f.size > MAILBOX_LIMITS.maxAnswerBytes) break;
        const found = await this.body(s, f.uid);
        // Deleted by somebody else in this moment.
        if (!found) {
          gone++;
          continue;
        }
        // The size that the server had named may have been wrong.
        raw = found.length > MAILBOX_LIMITS.maxMessageBytes ? null : found;
        bytes += found.length;
      }
      messages.push({
        position: `${now}.${String(f.uid)}`,
        receivedAt: f.at.toISOString(),
        bytes: raw?.length ?? f.size,
        raw: raw && new Uint8Array(raw),
      });
    }
    return {
      messages,
      // With nothing to go on from, there is nothing more to ask for.
      more: messages.length > 0 && messages.length + gone < wanted.length,
      restarted: req.after !== undefined && !same,
    };
  }

  /** When each message came, and its size, in the order of their numbers. */
  private async facts(s: ImapSession, uids: number[]): Promise<Found[]> {
    const asked = new Set(uids);
    const out: Found[] = [];
    for (const l of await s.command(`UID FETCH ${uids.join(",")} (INTERNALDATE RFC822.SIZE)`)) {
      const t = String(l[0]);
      const uid = Number(/\bUID (\d{1,10})/i.exec(t)?.[1]);
      const at = receivedAt(/\bINTERNALDATE "([^"]*)"/i.exec(t)?.[1] ?? "");
      const size = Number(/\bRFC822\.SIZE (\d{1,12})/i.exec(t)?.[1]);
      // Servers may add news about other messages at any time.
      if (!asked.delete(uid)) continue;
      if (!at || Number.isNaN(size)) throw new ImapFault("protocol");
      out.push({ uid, at, size });
    }
    return out.sort((a, b) => a.uid - b.uid);
  }

  private async body(s: ImapSession, uid: number): Promise<Buffer | null> {
    // One byte more than the limit shows that a message is over it.
    const cut = `<0.${String(MAILBOX_LIMITS.maxMessageBytes + 1)}>`;
    const of = (l: ImapLine) => {
      const text = l.filter((p) => typeof p === "string").join(" ");
      return Number(/\bUID (\d{1,10})/i.exec(text)?.[1]) === uid;
    };
    const line = (await s.command(`UID FETCH ${String(uid)} (BODY.PEEK[]${cut})`)).find(of);
    if (!line) return null;
    const i = line.findIndex((p) => typeof p === "string" && /BODY\[\](<0>)? \{\d+\}$/i.test(p));
    const body = line[i + 1];
    if (i < 0 || !Buffer.isBuffer(body)) throw new ImapFault("protocol");
    return body;
  }
}
