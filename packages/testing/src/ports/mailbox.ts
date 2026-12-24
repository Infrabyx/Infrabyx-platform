// The MAILBOX contract cases (Operations Hub PR-OH-38; ADR-0021), for every adapter.
import { expect } from "vitest";
import {
  MAILBOX_LIMITS,
  type MailboxMessage,
  type MailboxPort,
  type MailboxReadRequest,
} from "@infrabyx/contracts/ports";
import type { ContractCase } from "../contract.js";

export { FakeMailbox } from "@infrabyx/fakes";

export interface MailboxContractOptions<P extends MailboxPort> {
  /** A message arrives in the mailbox. Every case starts with a mailbox that holds nothing. */
  deliver(p: P, raw: Uint8Array, at: Date): Promise<void> | void;
  /** The server numbers the messages anew; they stay. */
  renumber(p: P): Promise<void> | void;
}

const SINCE = "2026-12-01T00:00:00Z";
const at = (minute: number) => new Date(Date.UTC(2026, 11, 2, 10, minute));
/** A small message; `text` tells one from the other. */
export const mailboxMail = (text: string): Uint8Array =>
  new TextEncoder().encode(
    `From: sender@example.com\r\nTo: intake@example.com\r\nSubject: ${text}\r\n\r\n${text} नमस्ते\r\n`,
  );
const textOf = (m: MailboxMessage) => (m.raw ? new TextDecoder().decode(m.raw) : null);

export function mailboxContractCases<P extends MailboxPort>(
  o: MailboxContractOptions<P>,
): Array<ContractCase<P>> {
  const all = async (p: P, req: Partial<MailboxReadRequest> = {}) => {
    const out: MailboxMessage[] = [];
    let after = req.after;
    for (;;) {
      const r = await p.read({ since: SINCE, ...req, ...(after ? { after } : {}) });
      out.push(...r.messages);
      after = r.messages.at(-1)?.position ?? after;
      if (!r.more) return out;
      expect(r.messages.length).toBeGreaterThan(0);
    }
  };
  return [
    {
      name: "hands over every message once, oldest first, byte for byte, and reading changes nothing",
      method: "read",
      async run(p) {
        expect(await p.read({ since: SINCE })).toEqual({
          messages: [],
          more: false,
          restarted: false,
        });
        const mails = [1, 2, 3, 4, 5].map((n) => mailboxMail(`mail ${String(n)}`));
        for (const [i, m] of mails.entries()) await o.deliver(p, m, at(i));
        const first = await p.read({ since: SINCE, max: 2 });
        expect(first.messages.map(textOf)).toEqual(
          mails.slice(0, 2).map((m) => new TextDecoder().decode(m)),
        );
        expect(first.more).toBe(true);
        expect(first.messages.map((m) => Date.parse(m.receivedAt))).toEqual([+at(0), +at(1)]);
        expect(first.messages[0]!.bytes).toBe(mails[0]!.byteLength);
        for (const max of [1, 2, 50])
          expect((await all(p, { max })).map(textOf)).toEqual(
            mails.map((m) => new TextDecoder().decode(m)),
          );
        const last = (await all(p)).at(-1)!.position;
        expect((await p.read({ since: SINCE, after: last })).messages).toEqual([]);
        await o.deliver(p, mailboxMail("mail 6"), at(6));
        const next = await p.read({ since: SINCE, after: last });
        expect(next.messages.map(textOf)).toEqual([
          new TextDecoder().decode(mailboxMail("mail 6")),
        ]);
      },
    },
    {
      name: "leaves alone what came before the start",
      method: "read",
      async run(p) {
        await o.deliver(p, mailboxMail("old"), new Date("2026-11-30T23:59:58Z"));
        await o.deliver(p, mailboxMail("new"), new Date("2026-12-01T00:00:01Z"));
        expect((await all(p)).map(textOf)).toEqual([new TextDecoder().decode(mailboxMail("new"))]);
      },
    },
    {
      name: "says that the numbers are new, and starts again",
      method: "read",
      async run(p) {
        await o.deliver(p, mailboxMail("one"), at(1));
        await o.deliver(p, mailboxMail("two"), at(2));
        const [, two] = await all(p);
        await o.renumber(p);
        const r = await p.read({ since: SINCE, after: two!.position });
        expect(r.restarted).toBe(true);
        expect(r.messages).toHaveLength(2);
        const again = await p.read({ since: SINCE, after: r.messages[1]!.position });
        expect(again).toEqual({ messages: [], more: false, restarted: false });
      },
    },
    {
      name: "names a message over the limit without its bytes, and goes on",
      method: "read",
      async run(p) {
        const line = "0123456789".repeat(7) + "\r\n";
        const big = new TextEncoder().encode(
          "Subject: big\r\n\r\n" + line.repeat(MAILBOX_LIMITS.maxMessageBytes / line.length + 1),
        );
        await o.deliver(p, big, at(1));
        await o.deliver(p, mailboxMail("after it"), at(2));
        const found = await all(p);
        expect(found.map((m) => m.raw === null)).toEqual([true, false]);
        expect(found[0]!.bytes).toBeGreaterThan(MAILBOX_LIMITS.maxMessageBytes);
      },
    },
    {
      name: "refuses a request it cannot use before it reads",
      method: "read",
      async run(p) {
        for (const bad of [{ since: "yesterday" }, { since: SINCE, max: 0 }])
          await expect(p.read(bad)).rejects.toMatchObject({
            code: "IPB-PORT-001",
            meta: { reason: "invalid" },
          });
      },
    },
  ];
}
