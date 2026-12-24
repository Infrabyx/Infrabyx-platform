// MAILBOX port (Operations Hub PR-OH-38; ADR-0021; R1-D-621): reads the messages of one mailbox, over IMAP
// or a mail provider's own interface. Reading only: the port has no way to mark, move, delete or answer a
// message, and an adapter sends no command that could. It hands over the bytes as they were received;
// `MailboxIntake` (@infrabyx/notify) reads them once and gives them to the product. Mail is CONFIDENTIAL
// at least, so an adapter works in India, and no part of it is ever logged.
import { PortError } from "../errors.js";
import type { Port, PortCall } from "./common.js";
import { INBOUND_MAIL_LIMITS } from "./email.js";

export const MAILBOX_LIMITS = {
  /** Messages in one answer. */
  maxMessages: 50,
  /** Bytes of messages in one answer; the first message always fits. */
  maxAnswerBytes: 25 * 1024 * 1024,
  /** One message; a larger one is named without its bytes. */
  maxMessageBytes: INBOUND_MAIL_LIMITS.maxBytes,
} as const;

export interface MailboxReadRequest {
  /** The `position` of the last answer; left out, the reading starts at `since`. */
  after?: string;
  /** Messages the mailbox received before this moment are left alone. */
  since: string;
  /** At most `MAILBOX_LIMITS.maxMessages`. */
  max?: number;
}
export interface MailboxMessage {
  /** The place of this message in the mailbox: a `position` to read on from. Opaque to the caller. */
  position: string;
  /** When the mailbox received it, by the mail server's clock and never by the message's own date. */
  receivedAt: string;
  bytes: number;
  /** The message as received (RFC 5322); null when it is over `maxMessageBytes`. */
  raw: Uint8Array | null;
}
export interface MailboxAnswer {
  /** Oldest first. */
  messages: MailboxMessage[];
  /** There are more: read on from the last message's position. */
  more: boolean;
  /**
   * The mailbox has numbered its messages anew, so `after` means nothing any more: this answer starts at
   * `since` again, and messages already taken come a second time. The caller knows them by their bytes.
   */
  restarted: boolean;
}
export interface MailboxPort extends Port {
  read(req: MailboxReadRequest, call?: PortCall): Promise<MailboxAnswer>;
}

/** Why a mailbox could not be read: fixed words, never a host, an address or the server's own message. */
export const MAILBOX_REFUSALS = {
  disabled: "IPB-PORT-001",
  not_allowed: "IPB-SEC-018",
  invalid: "IPB-PORT-001",
  auth_failed: "IPB-PORT-002",
  no_such_mailbox: "IPB-PORT-002",
  certificate: "IPB-SEC-018",
  protocol: "IPB-PORT-002",
  timeout: "IPB-PORT-002",
  unavailable: "IPB-PORT-002",
} as const;
export type MailboxRefusal = keyof typeof MAILBOX_REFUSALS;
export const mailboxRefusal = (adapter: string, reason: MailboxRefusal, detail: string) =>
  new PortError(MAILBOX_REFUSALS[reason], "MAILBOX", { adapter, detail, meta: { reason } });

/** A checked request, or a refusal: every adapter calls it before it connects. */
export function mailboxRequest(
  adapter: string,
  r: MailboxReadRequest,
): { after?: string; since: Date; max: number } {
  const since = new Date(r.since);
  const max = r.max ?? MAILBOX_LIMITS.maxMessages;
  if (Number.isNaN(since.getTime()) || !Number.isInteger(max) || max < 1)
    throw mailboxRefusal(adapter, "invalid", "the request is not usable");
  return {
    ...(r.after === undefined ? {} : { after: r.after }),
    since,
    max: Math.min(max, MAILBOX_LIMITS.maxMessages),
  };
}
