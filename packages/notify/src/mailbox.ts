// A mailbox as an intake (Operations Hub PR-OH-38; ADR-0021; R1-D-621; threat model §3.335). It reads new
// messages through the MAILBOX port and hands each one to the product once; the product decides what a
// message becomes.
//   * Once: a message is known by the SHA-256 of its bytes. The row that says "taken", the product's own
//     work, the place in the mailbox and the ledger entry are one transaction, so a crash or a second
//     worker gives neither a message twice nor a message lost.
//   * In order: a message that the product cannot take stops the reading, and the error reaches the caller.
//     After five tries over at least an hour it is set aside, so that one message cannot block all others.
//   * Never in silence: whatever is not handed over (too large, not readable, failed five times) goes to
//     `setAside`, in the same kind of transaction; the message itself stays in the mailbox.
//   * Nothing of a message is stored, logged or ledgered here: only its hash, size, dates and verdicts.
//     Attachments go to the tenant's STORAGE and through the virus scan before the product sees them.
import type { AuditSink, KernelContext, Tx, MutationKernel } from "@infrabyx/contracts/kernel";
import {
  INBOUND_MAIL_LIMITS,
  type FileScanPort,
  type InboundDropReason,
  type MailboxMessage,
  type MailboxPort,
  type ReplyAttachment,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { deterministicId, sha256Hex } from "@infrabyx/crypto";
import { keepAttachment } from "./attachment.js";
import { mailAuth, type MailAuth } from "./mail-auth.js";
import { htmlToText, parseInbound, singleFrom } from "./reply.js";

export { mailAuth, type MailAuth } from "./mail-auth.js";

/** A message is set aside when it has failed this often, and for this long. */
export const MAILBOX_TRIES = { times: 5, overMs: 60 * 60 * 1000 } as const;
export const MAILBOX_TEXT_MAX = 100_000;

export interface MailAddress {
  address: string;
  /** What the sender calls itself. Anybody can write any name: never show it without the address. */
  name: string | null;
}
export interface IntakeMessage {
  /** `mbx_…`; the same message keeps its id when it is tried again. */
  id: string;
  mailbox: string;
  receivedAt: string;
  /** The one address in `From`, or null when there is none or more than one. */
  sender: MailAddress | null;
  to: MailAddress[];
  cc: MailAddress[];
  subject: string;
  /** Plain text; made from the HTML where the message has no other. Quoted parts stay in. */
  text: string;
  /** The text was longer than `MAILBOX_TEXT_MAX` characters. */
  cut: boolean;
  /** What the mail server found out about the sender; null is "unknown". Only `pass` is a pass. */
  auth: MailAuth | null;
  /** Use only what is `RELEASED`. */
  attachments: ReplyAttachment[];
  /** The message's own id and the one it answers, as the sender wrote them. */
  messageId: string | null;
  inReplyTo: string | null;
  /** Sent by a machine (RFC 3834, a list or a bounce): do not answer it, or two machines write forever. */
  automatic: boolean;
}
export type SetAsideReason = Extract<
  InboundDropReason,
  "too_large" | "line_length" | "parse" | "parts" | "depth" | "headers" | "charset" | "attachments"
>;
/** A message that was not handed over. A person finds it in the mailbox by the time it came. */
export interface SetAsideMessage {
  id: string;
  mailbox: string;
  receivedAt: string;
  bytes: number;
  /** `failed`: the product could not take it; otherwise why it could not be read. */
  reason: SetAsideReason | "failed";
}
export interface MailboxIntakeOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  storage: StoragePort;
  av: FileScanPort;
  now?: () => Date;
}
export interface MailboxRun {
  /** The product's own name for the mailbox, such as `support`; it never changes. */
  mailbox: string;
  port: MailboxPort;
  /** Messages from before this moment are left alone. */
  since: string;
  /**
   * The name that the receiving mail server writes at the start of `Authentication-Results`. Leave it out
   * when the server writes none: then every `auth` is null.
   */
  authServer?: string;
  /** Turns a message into whatever the product makes of it, in this transaction. */
  take: (tx: Tx, m: IntakeMessage) => Promise<void>;
  /** Tells a person, in this transaction. */
  setAside: (tx: Tx, m: SetAsideMessage) => Promise<void>;
  /** At most this many messages in one run (default 200). */
  max?: number;
}
export interface MailboxResult {
  taken: number;
  setAside: number;
  /** Seen before, after the mail server had numbered its messages anew. */
  known: number;
  /** There is more to read: run again soon. */
  more: boolean;
}

interface State {
  position: string | null;
  failed_sha256: string | null;
  failures: number;
  failed_since: Date | null;
}
/** Another worker has moved the mailbox on. */
class Overtaken extends Error {}

const MAILBOX = /^[a-z][a-z0-9_-]{0,39}$/;
const clean = (s: string, max: number): string => {
  // No control characters, and nothing that changes the direction of the text around it.
  // eslint-disable-next-line no-control-regex
  const t = s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "");
  return [...t.slice(0, 2 * max)].slice(0, max).join("");
};
const line = (s: string | undefined, max: number) =>
  clean((s ?? "").replace(/\s+/g, " "), max).trim();

export class MailboxIntake {
  constructor(private readonly o: MailboxIntakeOptions) {}

  /** Reads what is new. Run it from a job, one at a time for each mailbox; a second one does no harm. */
  async run(ctx: KernelContext, r: MailboxRun): Promise<MailboxResult> {
    if (!MAILBOX.test(r.mailbox)) throw new Error("the mailbox's name is not usable");
    const out: MailboxResult = { taken: 0, setAside: 0, known: 0, more: true };
    let left = r.max ?? 200;
    let state = await this.state(ctx, r.mailbox);
    /** Where the next reading starts: ahead of the stored place while known messages are passed over. */
    let position = state.position;
    while (left > 0) {
      const answer = await r.port.read({
        since: r.since,
        max: Math.min(left, 50),
        ...(position === null ? {} : { after: position }),
      });
      const mails = answer.messages.map((m) => ({ m, sha256: hashOf(m) }));
      const known = await this.known(
        ctx,
        r.mailbox,
        mails.map((x) => x.sha256),
      );
      for (const { m, sha256 } of mails) {
        left--;
        if (known.has(sha256)) out.known++;
        else {
          try {
            out[await this.one(ctx, r, m, sha256, state)]++;
          } catch (e) {
            if (!(e instanceof Overtaken)) throw e;
            return out;
          }
          known.add(sha256);
          state = { position: m.position, failed_sha256: null, failures: 0, failed_since: null };
        }
        position = m.position;
      }
      out.more = answer.more;
      if (!answer.more) break;
    }
    if (position !== state.position && position !== null)
      await this.passOver(ctx, r.mailbox, state.position, position);
    return out;
  }

  private async one(
    ctx: KernelContext,
    r: MailboxRun,
    m: MailboxMessage,
    sha256: string,
    state: State,
  ): Promise<"taken" | "setAside"> {
    // The same id at every try, so that attachments are stored once.
    const at = new Date(m.receivedAt);
    const id = deterministicId("mbx", `${ctx.tenantId}/${r.mailbox}`, sha256, at);
    const base = { id, mailbox: r.mailbox, receivedAt: m.receivedAt };
    const read = await this.message(ctx, r, m, base, sha256);
    const aside = (reason: SetAsideMessage["reason"]) =>
      this.finish(ctx, r.mailbox, m, sha256, state, { id, outcome: "SET_ASIDE", reason }, (tx) =>
        r.setAside(tx, { ...base, bytes: m.bytes, reason }),
      );
    if (typeof read === "string") {
      await aside(read);
      return "setAside";
    }
    try {
      const about = {
        auth: read.auth,
        attachments: read.attachments.map((a) => ({ sha256: a.sha256, state: a.state })),
      };
      await this.finish(
        ctx,
        r.mailbox,
        m,
        sha256,
        state,
        { id, outcome: "TAKEN", ...about },
        (tx) => r.take(tx, read),
      );
      return "taken";
    } catch (e) {
      if (e instanceof Overtaken) throw e;
      if (!(await this.failed(ctx, r.mailbox, sha256, state))) throw e;
      await aside("failed");
      return "setAside";
    }
  }

  /** The message as the product gets it, or why it cannot be read. */
  private async message(
    ctx: KernelContext,
    r: MailboxRun,
    m: MailboxMessage,
    base: Pick<IntakeMessage, "id" | "mailbox" | "receivedAt">,
    sha256: string,
  ): Promise<IntakeMessage | SetAsideReason> {
    if (!m.raw) return "too_large";
    const parsed = await parseInbound(m.raw);
    if ("drop" in parsed) return parsed.drop as SetAsideReason;
    const mail = parsed.email;
    if (mail.attachments.length > INBOUND_MAIL_LIMITS.maxAttachments) return "attachments";
    const attachments: ReplyAttachment[] = [];
    for (const [i, f] of mail.attachments.entries()) {
      const name = deterministicId(
        "mbx",
        `${ctx.tenantId}/${r.mailbox}/${sha256}`,
        String(i),
        new Date(m.receivedAt),
      );
      attachments.push(
        await keepAttachment(this.o, ctx.tenantId, name.slice(4), "mailbox_attachment", {
          ...f,
          filename: f.filename ? line(f.filename, 200) || null : null,
        }),
      );
    }
    const address = singleFrom(mail);
    const people = (list: typeof mail.to): MailAddress[] =>
      (list ?? [])
        .flatMap((a) => a.group ?? [a])
        .filter((a) => a.address)
        .slice(0, 100)
        .map((a) => ({
          address: line(a.address, 320).toLowerCase(),
          name: line(a.name, 200) || null,
        }));
    const plain = mail.text?.trim() ? mail.text : htmlToText(mail.html ?? "", { quotes: true });
    const text = clean(plain.replace(/\r\n?/g, "\n"), MAILBOX_TEXT_MAX + 1);
    const length = [...text].length;
    const header = (key: string) =>
      mail.headers
        .find((h) => h.key === key)
        ?.value.trim()
        .toLowerCase();
    return {
      ...base,
      sender: address === null ? null : { address, name: line(mail.from?.name, 200) || null },
      to: people(mail.to),
      cc: people(mail.cc),
      subject: line(mail.subject, 500),
      text: length > MAILBOX_TEXT_MAX ? [...text].slice(0, MAILBOX_TEXT_MAX).join("") : text,
      cut: length > MAILBOX_TEXT_MAX,
      auth:
        address === null
          ? null
          : mailAuth(mail.headers, r.authServer, address.slice(address.lastIndexOf("@") + 1)),
      attachments,
      messageId: line(mail.messageId, 500) || null,
      inReplyTo: line(mail.inReplyTo, 500) || null,
      automatic:
        !["no", undefined].includes(header("auto-submitted")) ||
        header("list-id") !== undefined ||
        header("return-path") === "<>" ||
        /^(bulk|junk|list|auto_reply)$/.test(header("precedence") ?? ""),
    };
  }

  /** The message's row, the product's own work, the place in the mailbox and the ledger entry, or nothing. */
  private async finish(
    ctx: KernelContext,
    mailbox: string,
    m: MailboxMessage,
    sha256: string,
    state: State,
    o: { id: string; outcome: "TAKEN" | "SET_ASIDE"; reason?: string } & Record<string, unknown>,
    work: (tx: Tx) => Promise<void>,
  ): Promise<void> {
    const { id, outcome, reason, ...about } = o;
    const action = outcome === "TAKEN" ? "notify.mailbox.take" : "notify.mailbox.set_aside";
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await this.move(tx, mailbox, state.position, m.position);
        const added = await tx.query(
          `insert into notify.mailbox_message (id, tenant_id, mailbox, sha256, outcome, reason, bytes, received_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing`,
          [id, tx.ctx.tenantId, mailbox, sha256, outcome, reason ?? null, m.bytes, m.receivedAt],
        );
        if (!added.rowCount) throw new Overtaken();
        await work(tx);
        await this.o.audit.record(tx, {
          action,
          resourceType: "mailbox_message",
          resourceId: id,
          after: { mailbox, outcome, ...(reason ? { reason } : {}), bytes: m.bytes, ...about },
        });
      },
      { action },
    );
  }

  /** Moves the place in the mailbox, if nobody else has. */
  private async move(tx: Tx, mailbox: string, from: string | null, to: string) {
    await tx.query(
      `insert into notify.mailbox_state (tenant_id, mailbox) values ($1, $2) on conflict do nothing`,
      [tx.ctx.tenantId, mailbox],
    );
    const r = await tx.query(
      `update notify.mailbox_state
          set position = $3, failed_sha256 = null, failures = 0, failed_since = null, updated_at = now()
        where mailbox = $1 and position is not distinct from $2`,
      [mailbox, from, to],
    );
    if (!r.rowCount) throw new Overtaken();
  }

  private async passOver(ctx: KernelContext, mailbox: string, from: string | null, to: string) {
    const action = "notify.mailbox.pass_over";
    try {
      await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          await this.move(tx, mailbox, from, to);
          await this.o.audit.record(tx, {
            action,
            resourceType: "mailbox",
            resourceId: mailbox,
            after: { mailbox },
          });
        },
        { action },
      );
    } catch (e) {
      if (!(e instanceof Overtaken)) throw e;
    }
  }

  /** Counts a failed try; true when it was the last one. */
  private async failed(ctx: KernelContext, mailbox: string, sha256: string, state: State) {
    const same = state.failed_sha256 === sha256;
    const since = (same && state.failed_since) || (this.o.now?.() ?? new Date());
    const times = (same ? state.failures : 0) + 1;
    const action = "notify.mailbox.fail";
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          `insert into notify.mailbox_state (tenant_id, mailbox, failed_sha256, failures, failed_since)
           values ($1, $2, $3, $4, $5)
           on conflict (tenant_id, mailbox) do update
             set failed_sha256 = excluded.failed_sha256, failures = excluded.failures,
                 failed_since = excluded.failed_since, updated_at = now()`,
          [tx.ctx.tenantId, mailbox, sha256, times, since],
        );
        await this.o.audit.record(tx, {
          action,
          resourceType: "mailbox",
          resourceId: mailbox,
          after: { mailbox, times },
        });
      },
      { action },
    );
    const lasted = (this.o.now?.() ?? new Date()).getTime() - since.getTime();
    return times >= MAILBOX_TRIES.times && lasted >= MAILBOX_TRIES.overMs;
  }

  private async state(ctx: KernelContext, mailbox: string): Promise<State> {
    const row = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<State>(
            `select position, failed_sha256, failures, failed_since from notify.mailbox_state where mailbox = $1`,
            [mailbox],
          )
        ).rows[0],
    );
    return row ?? { position: null, failed_sha256: null, failures: 0, failed_since: null };
  }

  private async known(ctx: KernelContext, mailbox: string, hashes: string[]): Promise<Set<string>> {
    if (!hashes.length) return new Set();
    const rows = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<{ sha256: string }>(
            "select sha256 from notify.mailbox_message where mailbox = $1 and sha256 = any($2)",
            [mailbox, hashes],
          )
        ).rows,
    );
    return new Set(rows.map((x) => x.sha256));
  }
}

/** A message over the limit comes without its bytes: its size and the second it came stand for it. */
const hashOf = (m: MailboxMessage): string =>
  sha256Hex(m.raw ?? `${String(Date.parse(m.receivedAt))}/${String(m.bytes)}`);
