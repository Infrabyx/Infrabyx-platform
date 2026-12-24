// MAILBOX contract legs (Operations Hub PR-OH-38; ADR-0021): the `imap` adapter against the pinned Dovecot
// server, with a certificate and a password made for this run. No real mailbox is ever used.
import { connect } from "node:tls";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomInt } from "@infrabyx/crypto";
import {
  MemorySecrets,
  defineContractSuite,
  mailboxContractCases,
  mailboxMail,
  startService,
  type StartedService,
} from "@infrabyx/testing";
import { ImapMailboxReader } from "../imap.js";
import { certificateFor } from "./certificate.js";

const HOST = "imap.contract.example.in";
const USER = "intake@example.in";
const PASSWORD = `pw ${String(randomInt(1_000_000))} "é\\`;
const SECRET = "secrets/test/mailbox/contract";
const PORT = 31993;
const SINCE = "2026-12-01T00:00:00Z";
const own = certificateFor(HOST);
const secrets = new MemorySecrets();
let server: StartedService;
let address: string;

/** Commands of the person who fills the mailbox; the adapter has none that write. */
async function asOwner(...commands: (string | Uint8Array)[]): Promise<string> {
  const socket = connect({
    host: address,
    port: server.ports[PORT]!,
    servername: HOST,
    ca: own.cert,
  });
  const login = Buffer.from(`\0${USER}\0${PASSWORD}`).toString("base64");
  socket.write(`x AUTHENTICATE PLAIN ${login}\r\n`);
  for (const c of commands) socket.write(c);
  socket.write("z LOGOUT\r\n");
  let text = "";
  for await (const b of socket) text += String(b);
  expect(text).toContain("z OK");
  expect(text).not.toMatch(/^\w (NO|BAD)/m);
  return text;
}

beforeAll(async () => {
  await secrets.put(SECRET, PASSWORD);
  server = await startService("dovecot", {
    ports: [PORT],
    readyLog: /starting up/,
    files: [
      { target: "/etc/dovecot/ssl/contract.crt", content: own.cert },
      { target: "/etc/dovecot/ssl/contract.key", content: own.key },
      {
        target: "/etc/dovecot/contract.passwd",
        content: `${USER}:{PLAIN.b64}${Buffer.from(PASSWORD).toString("base64")}\n`,
      },
      {
        target: "/etc/dovecot/dovecot.conf",
        content: `dovecot_config_version = 2.4.3
dovecot_storage_version = 2.4.3
base_dir = /run/dovecot
state_dir = /run/dovecot
log_path = /dev/stdout
listen = *
protocols = imap
default_internal_user = vmail
default_internal_group = vmail
default_login_user = vmail
mail_uid = vmail
mail_gid = vmail
mail_driver = maildir
mail_home = /srv/vmail/%{user | lower}
mail_path = ~/mail
ssl = required
ssl_server {
  cert_file = /etc/dovecot/ssl/contract.crt
  key_file = /etc/dovecot/ssl/contract.key
}
passdb passwd-file {
  passwd_file_path = /etc/dovecot/contract.passwd
}
userdb static {
}
service imap-login {
  chroot =
  inet_listener imap {
    port = 0
  }
  inet_listener imaps {
    port = ${String(PORT)}
    ssl = yes
  }
}
`,
      },
    ],
  });
  address = server.host === "localhost" ? "127.0.0.1" : server.host;
}, 300_000);
afterAll(async () => server?.stop());

class TestReader extends ImapMailboxReader {
  constructor(
    readonly folder: string,
    password = SECRET,
  ) {
    super({
      enabled: () => true,
      allowHosts: () => [{ host: HOST, residency: "IN" }],
      mailbox: () => ({
        host: HOST,
        port: server.ports[PORT],
        username: USER,
        passwordSecret: password,
        folder,
      }),
      secrets,
      testOnly: { address, ca: own.cert },
    });
  }
}
let folders = 0;
/** Every case has a folder of its own. */
async function reader(): Promise<TestReader> {
  const folder = `Intake ${String(++folders)}`;
  await asOwner(`a CREATE "${folder}"\r\n`);
  return new TestReader(folder);
}
async function deliver(p: TestReader, raw: Uint8Array, at: Date) {
  const [day, month, year, time] = at.toUTCString().slice(5).split(" ");
  const when = `${day!}-${month!}-${year!} ${time!} +0000`;
  await asOwner(`a APPEND "${p.folder}" "${when}" {${String(raw.length)}+}\r\n`, raw, "\r\n");
}

defineContractSuite(
  "MAILBOX",
  reader,
  mailboxContractCases<TestReader>({
    deliver,
    // The messages move to a new folder that takes the old one's name, as after a restore.
    renumber: async (p) =>
      void (await asOwner(
        `a CREATE "${p.folder} new"\r\n`,
        `b SELECT "${p.folder}"\r\n`,
        `c COPY 1:* "${p.folder} new"\r\n`,
        "d CLOSE\r\n",
        `e DELETE "${p.folder}"\r\n`,
        `f RENAME "${p.folder} new" "${p.folder}"\r\n`,
      )),
  }),
  { leg: "hermetic" },
);

describe("@IPB-01-15 MAILBOX hermetic leg (imap, Dovecot)", () => {
  it("leaves every message unread and recent, as if nobody had looked", async () => {
    const p = await reader();
    await deliver(p, mailboxMail("untouched"), new Date("2026-12-02T10:00:00Z"));
    const status = () =>
      asOwner(`a STATUS "${p.folder}" (MESSAGES UNSEEN RECENT HIGHESTMODSEQ)\r\n`);
    const line = (s: string) => /^\* STATUS.*$/m.exec(s)?.[0];
    const before = line(await status());
    expect(before).toMatch(/MESSAGES 1 .*UNSEEN 1/);
    expect((await p.read({ since: SINCE })).messages).toHaveLength(1);
    expect(line(await status())).toBe(before);
  });

  it("skips a message that somebody deleted, and reads the rest", async () => {
    const p = await reader();
    for (const [i, t] of ["one", "two", "three"].entries())
      await deliver(p, mailboxMail(t), new Date(Date.UTC(2026, 11, 2, 10, i)));
    const [one] = (await p.read({ since: SINCE, max: 1 })).messages;
    await asOwner(
      `a SELECT "${p.folder}"\r\n`,
      "b STORE 2 +FLAGS (\\Deleted)\r\n",
      "c EXPUNGE\r\n",
    );
    const rest = await p.read({ since: SINCE, after: one!.position });
    expect(rest.messages.map((m) => Buffer.from(m.raw!).toString())).toEqual([
      Buffer.from(mailboxMail("three")).toString(),
    ]);
  });

  it("says that the password is wrong or the folder is missing, and names neither", async () => {
    await secrets.put(`${SECRET}/wrong`, "not-the-password");
    const wrong = new TestReader("INBOX", `${SECRET}/wrong`).read({ since: SINCE });
    await expect(wrong).rejects.toMatchObject({ meta: { reason: "auth_failed" } });
    const missing = await new TestReader("Nowhere").read({ since: SINCE }).catch((e: unknown) => e);
    expect(missing).toMatchObject({ meta: { reason: "no_such_mailbox" } });
    expect(JSON.stringify(missing)).not.toMatch(/Nowhere|example\.in/);
  });
});
