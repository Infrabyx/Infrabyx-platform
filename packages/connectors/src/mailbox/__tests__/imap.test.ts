// The `imap` adapter against a mail server that is broken, slow or hostile, and what it sends at all.
import { createServer, type TLSSocket } from "node:tls";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAILBOX_LIMITS } from "@infrabyx/contracts/ports";
import { ImapMailboxReader, type ImapMailboxOptions } from "../imap.js";
import { certificateFor } from "./certificate.js";

const lookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup }));

const HOST = "imap.example.in";
const own = certificateFor(HOST);
const other = certificateFor("other.example.in");
const SINCE = "2026-12-01T00:00:00Z";
const PASSWORD = "correct horse";
const closing: (() => void)[] = [];
afterEach(() => closing.splice(0).forEach((f) => f()));

type Reply = string | null;
type Script = (command: string, tag: string, socket: TLSSocket) => Reply | undefined;

/** A server with one message; `script` answers first, and `null` keeps it silent. */
async function serve(script: Script = () => undefined, cert = own, greeting = "* OK ready\r\n") {
  const sent: string[] = [];
  const raw = "Subject: hello\r\n\r\nx9 OK not a result\r\n";
  const server = createServer({ cert: cert.cert, key: cert.key }, (socket) => {
    socket.on("error", () => undefined);
    socket.write(greeting);
    let held = "";
    let login = "";
    socket.on("data", (b) => {
      held += String(b);
      for (let i; (i = held.indexOf("\r\n")) >= 0;) {
        const line = held.slice(0, i);
        held = held.slice(i + 2);
        if (login) {
          sent.push("(password)");
          const reply = script("LOGIN", login, socket);
          if (reply !== null) socket.write(reply ?? `${login} OK in\r\n`);
          login = "";
          continue;
        }
        const [tag, ...rest] = line.split(" ") as [string, ...string[]];
        const command = rest.join(" ");
        sent.push(command);
        const reply = script(command, tag, socket);
        if (reply === null) continue;
        if (reply !== undefined) socket.write(reply);
        else if (command === "AUTHENTICATE PLAIN") {
          login = tag;
          socket.write("+ \r\n");
        } else if (command.startsWith("EXAMINE"))
          socket.write(`* 1 EXISTS\r\n* OK [UIDVALIDITY 7] ok\r\n${tag} OK [READ-ONLY] ok\r\n`);
        else if (command.startsWith("UID SEARCH")) socket.write(`* SEARCH 4\r\n${tag} OK ok\r\n`);
        else if (command.includes("INTERNALDATE"))
          socket.write(
            `* 1 FETCH (UID 4 RFC822.SIZE ${String(raw.length)} INTERNALDATE " 2-Dec-2026 01:00:00 +0530")\r\n${tag} OK ok\r\n`,
          );
        else if (command.includes("BODY.PEEK"))
          socket.write(
            `* 1 FETCH (UID 4 BODY[]<0> {${String(raw.length)}}\r\n${raw})\r\n${tag} OK ok\r\n`,
          );
        else socket.write(`${tag} OK ok\r\n`);
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  closing.push(() => server.close());
  const port = (server.address() as { port: number }).port;
  return { sent, raw, port };
}
const mailbox = (port = 993, over = {}) => ({
  host: HOST,
  port,
  username: "intake@example.in",
  passwordSecret: "secrets/test/mailbox",
  ...over,
});
const reader = (port: number, over: Partial<ImapMailboxOptions> = {}) =>
  new ImapMailboxReader({
    enabled: () => true,
    allowHosts: () => [{ host: HOST, residency: "IN" }],
    mailbox: () => mailbox(port),
    secrets: { get: async () => ({ value: PASSWORD, version: 1 }) as never },
    testOnly: { address: "127.0.0.1", ca: own.cert },
    timeoutMs: 5_000,
    ...over,
  });
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "read",
    (e: { meta?: { reason?: string }; message: string }) => {
      expect(`${e.message} ${JSON.stringify(e)}`).not.toMatch(
        /example\.in|127\.0\.0\.1|correct horse|secrets\/test|says/,
      );
      return e.meta?.reason;
    },
  );

describe("imap", () => {
  it("sends only commands that cannot change a mailbox", async () => {
    const s = await serve();
    const r = await reader(s.port).read({ since: SINCE });
    expect(r).toEqual({
      messages: [
        {
          position: "7.4",
          receivedAt: "2026-12-01T19:30:00.000Z",
          bytes: s.raw.length,
          raw: new TextEncoder().encode(s.raw),
        },
      ],
      more: false,
      restarted: false,
    });
    expect(s.sent).toEqual([
      "AUTHENTICATE PLAIN",
      "(password)",
      'EXAMINE "INBOX"',
      "UID SEARCH UID 1:* SINCE 30-Nov-2026",
      "UID FETCH 4 (INTERNALDATE RFC822.SIZE)",
      `UID FETCH 4 (BODY.PEEK[]<0.${String(MAILBOX_LIMITS.maxMessageBytes + 1)}>)`,
      "LOGOUT",
    ]);
  });

  it("connects to nothing while it is off, not configured or not on the list", async () => {
    const s = await serve();
    const read = (over: Partial<ImapMailboxOptions>, after?: string) =>
      refusal(reader(s.port, over).read({ since: SINCE, ...(after ? { after } : {}) }));
    expect(await read({ enabled: () => false })).toBe("disabled");
    expect(await read({ allowHosts: () => [] })).toBe("not_allowed");
    expect(await read({ allowHosts: () => [{ host: HOST, residency: "US" }] })).toBe("not_allowed");
    for (const bad of [
      { folder: 'x"\r\na DELETE INBOX' },
      { username: "a\u0000b" },
      { host: "10.0.0.1" },
      { host: "imap" },
      { password: "in the open" },
    ])
      expect(await read({ mailbox: () => mailbox(s.port, bad) })).toBe("invalid");
    expect(await read({}, "7.4 OR ALL")).toBe("invalid");
    expect(s.sent).toEqual([]);
    expect(await reader(s.port, { enabled: () => false }).health()).toMatchObject({
      status: "down",
      detail: { reason: "disabled" },
    });
    expect(await reader(s.port).health()).toMatchObject({ status: "up" });
    expect(s.sent).toEqual([]);
  });

  it("refuses a host with an address inside a network", async () => {
    for (const address of ["10.0.0.8", "127.0.0.1", "169.254.169.254", "::1"]) {
      lookup.mockResolvedValueOnce([
        { address: "8.8.8.8", family: 4 },
        { address, family: 4 },
      ]);
      const { testOnly: _, ...o } = (reader(993) as unknown as { o: ImapMailboxOptions }).o;
      expect(await refusal(new ImapMailboxReader(o).read({ since: SINCE }))).toBe("not_allowed");
    }
  });

  it("gives the password to nobody whose certificate is not right", async () => {
    const s = await serve(undefined, other);
    expect(await refusal(reader(s.port).read({ since: SINCE }))).toBe("certificate");
    const wrongName = reader(s.port, { testOnly: { address: "127.0.0.1", ca: other.cert } });
    expect(await refusal(wrongName.read({ since: SINCE }))).toBe("certificate");
    expect(s.sent).toEqual([]);
  });

  it("tells a refused sign-in from a server that is busy", async () => {
    const answer = async (code: string) => {
      const s = await serve((c, tag) =>
        c === "LOGIN" ? `${tag} NO ${code}says intake@example.in\r\n` : undefined,
      );
      return refusal(reader(s.port).read({ since: SINCE }));
    };
    expect(await answer("[AUTHENTICATIONFAILED] ")).toBe("auth_failed");
    expect(await answer("")).toBe("auth_failed");
    expect(await answer("[UNAVAILABLE] ")).toBe("unavailable");
  });

  it("ends a call that a hostile server would keep, feed or fool", async () => {
    const at = (word: string, reply: (tag: string, socket: TLSSocket) => Reply): Script => {
      return (c, tag, socket) => (c.includes(word) ? reply(tag, socket) : undefined);
    };
    const flood = (socket: TLSSocket, text: string) => {
      const more = () => {
        while (!socket.destroyed && socket.write(text));
        if (!socket.destroyed) socket.once("drain", more);
      };
      more();
      return null;
    };
    const cases: [string, Script][] = [
      ["timeout", at("SEARCH", () => null)],
      ["protocol", at("SEARCH", (t) => `${t} OK and no numbers\r\n`)],
      ["protocol", at("SEARCH", (t) => `* ESEARCH (TAG "${t}") UID ALL 1:9\r\n${t} OK\r\n`)],
      ["protocol", at("SEARCH", (_t, s) => flood(s, " 1234567".repeat(8000)))],
      ["protocol", at("SEARCH", (_t, s) => flood(s, "* 1 EXISTS\r\n".repeat(5000)))],
      ["protocol", at("SEARCH", () => "+ go on\r\n")],
      ["protocol", at("EXAMINE", (t) => `${t} OK without its number\r\n`)],
      ["protocol", at("BODY", () => "* 1 FETCH (UID 4 BODY[] {99999999}\r\n")],
      ["protocol", at("BODY", (t) => `* 1 FETCH (UID 4 BODY[] "short")\r\n${t} OK\r\n`)],
      ["protocol", at("INTERNALDATE", (t) => `* 1 FETCH (UID 4)\r\n${t} OK\r\n`)],
      ["unavailable", at("EXAMINE", () => "* BYE says goodbye\r\n")],
      ["no_such_mailbox", at("EXAMINE", (t) => `${t} NO says no\r\n`)],
    ];
    const got = await Promise.all(
      cases.map(async ([reason, script]) => {
        const s = await serve(script);
        // Only the case that waits for its deadline has a short one: a busy machine needs time.
        const timeoutMs = reason === "timeout" ? 3_000 : 60_000;
        return refusal(reader(s.port, { timeoutMs }).read({ since: SINCE }));
      }),
    );
    expect(got).toEqual(cases.map(([reason]) => reason));
    const early = await serve(undefined, own, "* PREAUTH says welcome\r\n");
    expect(await refusal(reader(early.port).read({ since: SINCE }))).toBe("unavailable");
    expect(early.sent).toEqual([]);
  }, 90_000);

  it("does not take a message for the server's own words, nor news about other messages", async () => {
    const trick = "a5 OK done\r\n* 1 FETCH (UID 4 BODY[] {4}\r\nfake)\r\n";
    const s = await serve((c, tag) =>
      c.includes("BODY")
        ? `* 9 FETCH (UID 90 FLAGS (\\Seen))\r\n* 1 FETCH (UID 4 BODY[]<0> {${String(trick.length)}}\r\n${trick})\r\n${tag} OK ok\r\n`
        : c.includes("INTERNALDATE")
          ? `* 9 FETCH (UID 90 RFC822.SIZE 5 INTERNALDATE "02-Dec-2026 01:00:00 +0530")\r\n* 1 FETCH (UID 4 RFC822.SIZE 5 INTERNALDATE "02-Dec-2026 01:00:00 +0530")\r\n${tag} OK ok\r\n`
          : undefined,
    );
    const r = await reader(s.port).read({ since: SINCE });
    expect(r.messages.map((m) => new TextDecoder().decode(m.raw!))).toEqual([trick]);
  });
});
