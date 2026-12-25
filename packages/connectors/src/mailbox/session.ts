// The few parts of IMAP (RFC 9051 and RFC 3501) that reading a mailbox needs: tagged commands one at a time,
// answers with literals, and limits on both. Internal to the `imap` adapter, which names the commands.
import type { Socket } from "node:net";

/** The other side broke the protocol or a limit, or hung up. */
export class ImapFault extends Error {
  constructor(readonly kind: "protocol" | "closed") {
    super(kind);
  }
}
/** The server answered NO or BAD; `code` is its response code, such as `UNAVAILABLE`, and never its words. */
export class ImapNo extends Error {
  constructor(readonly code: string) {
    super("no");
  }
}

/** One answer: text and literals in turn, so a literal can never pass for protocol text. */
export type ImapLine = (string | Buffer)[];

const MAX_LINE = 4 * 1024 * 1024;
const MAX_LINES = 20_000;

export class ImapSession {
  private readonly source: AsyncIterator<Buffer>;
  private held: Buffer = Buffer.alloc(0);
  private n = 0;

  constructor(
    private readonly socket: Socket,
    /** The largest literal to accept: the limit of one message and a little more. */
    private readonly maxLiteral: number,
  ) {
    this.source = socket[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  }

  /** The server's first line. */
  async greeting(): Promise<void> {
    const [first] = await this.line();
    if (typeof first !== "string" || !/^\* OK\b/i.test(first)) throw new ImapFault("closed");
  }

  /** Sends one command and answers what came before its result. `reply` answers one `+` of the server. */
  async command(text: string, reply?: string): Promise<ImapLine[]> {
    const tag = `a${String(++this.n)}`;
    this.socket.write(`${tag} ${text}\r\n`);
    const out: ImapLine[] = [];
    let left = reply;
    for (;;) {
      const line = await this.line();
      const first = line[0] as string;
      if (first.startsWith("+")) {
        if (left === undefined) throw new ImapFault("protocol");
        this.socket.write(`${left}\r\n`);
        left = undefined;
      } else if (first.startsWith(`${tag} `)) {
        const m = /^\S+ (OK|NO|BAD)\b(?: \[([A-Z-]+))?/i.exec(first);
        if (!m) throw new ImapFault("protocol");
        if (m[1]!.toUpperCase() === "OK") return out;
        throw new ImapNo((m[2] ?? "").toUpperCase());
      } else if (/^\* BYE\b/i.test(first)) throw new ImapFault("closed");
      else if (first.startsWith("* ")) {
        if (out.push(line) > MAX_LINES) throw new ImapFault("protocol");
      } else throw new ImapFault("protocol");
    }
  }

  private async more(): Promise<Buffer> {
    const r = await this.source.next();
    if (r.done) throw new ImapFault("closed");
    return r.value;
  }

  private async line(): Promise<ImapLine> {
    const out: ImapLine = [];
    let length = 0;
    for (;;) {
      let end: number;
      let from = 0;
      while ((end = this.held.indexOf("\r\n", from)) < 0) {
        if (this.held.length + length > MAX_LINE) throw new ImapFault("protocol");
        from = Math.max(this.held.length - 1, 0);
        this.held = Buffer.concat([this.held, await this.more()]);
      }
      const text = this.held.toString("utf8", 0, end);
      length += end;
      if (length > MAX_LINE) throw new ImapFault("protocol");
      this.held = this.held.subarray(end + 2);
      out.push(text);
      const m = /\{(\d{1,10})\}$/.exec(text);
      if (!m) return out;
      const size = Number(m[1]);
      if (size > this.maxLiteral) throw new ImapFault("protocol");
      const parts = [this.held];
      let have = this.held.length;
      while (have < size) {
        const b = await this.more();
        parts.push(b);
        have += b.length;
      }
      const all = Buffer.concat(parts, have);
      out.push(Buffer.from(all.subarray(0, size)));
      this.held = all.subarray(size);
    }
  }
}
