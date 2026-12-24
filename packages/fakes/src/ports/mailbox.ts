// The MAILBOX fake (Operations Hub PR-OH-38; ADR-0021): a mailbox in memory. `deliver` puts a message in,
// `renumber` does what a server does when it has lost its numbers.
import {
  MAILBOX_LIMITS,
  mailboxRequest,
  type AdapterDescriptor,
  type MailboxAnswer,
  type MailboxMessage,
  type MailboxPort,
  type MailboxReadRequest,
  type PortHealth,
} from "@infrabyx/contracts/ports";

const ADAPTER = "fake-mailbox";

export class FakeMailbox implements MailboxPort {
  readonly descriptor: AdapterDescriptor = {
    port: "MAILBOX",
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };
  private life = 1;
  private readonly held: { n: number; at: Date; raw: Uint8Array }[] = [];

  async health(): Promise<PortHealth> {
    return { status: "up", latency_ms: 0, checked_at: new Date().toISOString() };
  }

  /** A message arrives. */
  deliver(raw: string | Uint8Array, at: Date = new Date()): void {
    const bytes = typeof raw === "string" ? new TextEncoder().encode(raw) : raw;
    this.held.push({ n: this.held.length + 1, at, raw: bytes });
  }
  /** The numbers are lost; the messages stay. */
  renumber(): void {
    this.life += 1;
  }

  async read(raw: MailboxReadRequest): Promise<MailboxAnswer> {
    const req = mailboxRequest(ADAPTER, raw);
    const [life, n] = (req.after ?? "").split(".").map(Number);
    const same = life === this.life;
    const from = same ? (n ?? 0) : 0;
    const found = this.held.filter((m) => m.n > from && m.at >= req.since);
    const messages: MailboxMessage[] = [];
    let bytes = 0;
    for (const m of found.slice(0, req.max)) {
      const big = m.raw.byteLength > MAILBOX_LIMITS.maxMessageBytes;
      if (!big) bytes += m.raw.byteLength;
      if (messages.length && bytes > MAILBOX_LIMITS.maxAnswerBytes) break;
      messages.push({
        position: `${String(this.life)}.${String(m.n)}`,
        receivedAt: m.at.toISOString(),
        bytes: m.raw.byteLength,
        raw: big ? null : m.raw,
      });
    }
    return {
      messages,
      more: messages.length < found.length,
      restarted: req.after !== undefined && !same,
    };
  }
}
