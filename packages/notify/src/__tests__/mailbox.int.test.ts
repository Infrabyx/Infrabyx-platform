// A mailbox as an intake, on PostgreSQL with every migration applied (PR-OH-38; R1-D-621).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { INBOUND_MAIL_LIMITS } from "@infrabyx/contracts/ports";
import {
  EICAR,
  FakeFileScan,
  FakeMailbox,
  MemoryStorage,
  startPostgres,
  withTenant,
  type TestDatabase,
} from "@infrabyx/testing";
import {
  MailboxIntake,
  type IntakeMessage,
  type MailboxRun,
  type SetAsideMessage,
} from "../mailbox.js";

const SINCE = "2026-12-01T00:00:00Z";
const HOUR = 3_600_000;
let db: TestDatabase;
let intake: MailboxIntake;
let box: FakeMailbox;
let now: number;
let taken: IntakeMessage[];
let aside: SetAsideMessage[];
let n = 0;
let mailbox: string;
const storage = new MemoryStorage();
const ctx = (tenant = "tnt_a"): KernelContext =>
  withTenant(tenant, ["ORG_ADMIN"], { principal: { id: "svc_intake" } });

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'OH', 'A'), ('tnt_b', 'OH', 'B') on conflict do nothing",
  );
  intake = new MailboxIntake({
    kernel: db.kernel,
    audit: db.audit,
    storage,
    av: new FakeFileScan(storage),
    now: () => new Date(now),
  });
}, 120_000);
afterAll(async () => db?.end());
beforeEach(() => {
  box = new FakeMailbox();
  now = Date.UTC(2026, 11, 24, 10);
  taken = [];
  aside = [];
  mailbox = `box${String(++n)}`;
});

const run = (over: Partial<MailboxRun> = {}, tenant = "tnt_a") =>
  intake.run(ctx(tenant), {
    mailbox,
    port: box,
    since: SINCE,
    authServer: "mx.example.in",
    take: async (_tx, m) => void taken.push(m),
    setAside: async (_tx, m) => void aside.push(m),
    ...over,
  });
let minute = 0;
const mail = (subject: string, body = "hello", headers = "") => {
  box.deliver(
    `From: Asha <asha@sender.example>\r\nTo: intake@example.in\r\nSubject: ${subject}\r\n${headers}\r\n${body}\r\n`,
    new Date(Date.UTC(2026, 11, 2, 10, ++minute)),
  );
};
const rows = async (sql: string) => (await db.admin.query(sql, [mailbox])).rows;
const ledger = async () =>
  (await db.admin.query("select * from audit.ledger")).rows as {
    action: string;
    after: unknown;
  }[];

describe("a mailbox as an intake", () => {
  it("hands over the whole message with its verdicts and checked attachments", async () => {
    const part = (name: string, body: string | Uint8Array) =>
      `--b\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename="${name}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(body).toString("base64")}\r\n`;
    box.deliver(
      [
        "Authentication-Results: mx.example.in; spf=pass; dkim=pass header.d=sender.example; dmarc=pass",
        "Authentication-Results: mx.example.in; spf=fail",
        'From: "Asha\u202e Rao" <Asha@Sender.example>',
        "To: Intake <intake@example.in>, second@example.in",
        "Cc: team:one@example.in, two@example.in;",
        "Subject: =?utf-8?B?4KSo4KSu4KS44KWN4KSk4KWH?= there",
        "Message-ID: <m1@sender.example>",
        "In-Reply-To: <m0@example.in>",
        "MIME-Version: 1.0",
        "Content-Type: multipart/mixed; boundary=b",
        "",
        "--b",
        "Content-Type: text/html; charset=utf-8",
        "",
        "<p>First</p><blockquote>quoted <b>part</b></blockquote><script>no()</script>",
        part("letter.pdf", "a letter") + part("bad\u0007.pdf", EICAR) + "--b--",
      ].join("\r\n"),
      new Date("2026-12-02T10:00:00Z"),
    );
    expect(await run()).toEqual({ taken: 1, setAside: 0, known: 0, more: false });
    const [m] = taken;
    expect(m).toMatchObject({
      mailbox,
      receivedAt: "2026-12-02T10:00:00.000Z",
      sender: { address: "asha@sender.example", name: "Asha Rao" },
      to: [
        { address: "intake@example.in", name: "Intake" },
        { address: "second@example.in", name: null },
      ],
      cc: [{ address: "one@example.in" }, { address: "two@example.in" }],
      subject: "नमस्ते there",
      cut: false,
      auth: { spf: "pass", dkimAligned: "pass", dmarc: "pass" },
      messageId: "<m1@sender.example>",
      inReplyTo: "<m0@example.in>",
      automatic: false,
    });
    expect(m!.text.trim()).toBe("First\nquoted part");
    expect(m!.attachments.map((a) => [a.filename, a.state])).toEqual([
      ["letter.pdf", "RELEASED"],
      ["bad.pdf", "REJECTED"],
    ]);
    expect(
      new TextDecoder().decode((await storage.get(m!.attachments[0]!.storageKey)).body),
    ).toContain("a letter");
  });

  it("takes each message once: over runs, crashes, new numbers and two workers", async () => {
    for (const s of ["one", "two", "three"]) mail(s);
    expect(await run({ max: 2 })).toMatchObject({ taken: 2, more: true });
    expect(await run()).toMatchObject({ taken: 1, more: false });
    expect(await run()).toMatchObject({ taken: 0, known: 0 });
    box.renumber();
    expect(await run()).toMatchObject({ taken: 0, known: 3 });
    // The new place was kept, so the known ones are not read again.
    expect(await run()).toMatchObject({ taken: 0, known: 0 });
    for (const s of ["four", "five", "six"]) mail(s);
    const both = await Promise.all([run(), run()]);
    expect(both[0].taken + both[1].taken).toBe(3);
    await run();
    const subjects = taken.map((m) => m.subject);
    expect([...new Set(subjects)]).toHaveLength(6);
    expect(
      await rows("select outcome from notify.mailbox_message where mailbox = $1"),
    ).toHaveLength(6);
  });

  it("keeps nothing of a try that failed, tries again in order, and sets aside after five in an hour", async () => {
    mail("bad", "x");
    mail("good");
    const take: MailboxRun["take"] = async (tx, m) => {
      await tx.query("insert into notify.mailbox_state (tenant_id, mailbox) values ($1, 'work')", [
        tx.ctx.tenantId,
      ]);
      if (m.subject === "bad") throw new Error("the product cannot");
      taken.push(m);
    };
    for (let i = 0; i < 5; i++) await expect(run({ take })).rejects.toThrow("the product cannot");
    expect(taken).toEqual([]);
    expect(
      (await db.admin.query("select 1 from notify.mailbox_state where mailbox = 'work'")).rows,
    ).toEqual([]);
    // Five times, but within a moment: the product may only be down.
    expect(aside).toEqual([]);
    now += HOUR;
    expect(await run({ take })).toMatchObject({ taken: 1, setAside: 1 });
    expect(aside).toEqual([
      expect.objectContaining({
        mailbox,
        reason: "failed",
        receivedAt: expect.stringContaining("2026-12-02"),
      }),
    ]);
    expect(taken.map((m) => m.subject)).toEqual(["good"]);
    expect(
      await rows(
        "select outcome, reason from notify.mailbox_message where mailbox = $1 order by received_at",
      ),
    ).toEqual([
      { outcome: "SET_ASIDE", reason: "failed" },
      { outcome: "TAKEN", reason: null },
    ]);
  });

  it("stops when nobody can be told", async () => {
    box.deliver(`Subject: ${"x".repeat(2000)}\r\n\r\n`, new Date("2026-12-02T10:00:00Z"));
    const setAside = async () => {
      throw new Error("nobody was told");
    };
    await expect(run({ setAside })).rejects.toThrow("nobody was told");
    expect(await rows("select 1 from notify.mailbox_message where mailbox = $1")).toEqual([]);
    expect(await run()).toMatchObject({ setAside: 1 });
  });

  it("sets aside what is too large or cannot be read, and goes on", async () => {
    box.deliver(new Uint8Array(INBOUND_MAIL_LIMITS.maxBytes + 1), new Date("2026-12-02T10:00:00Z"));
    mail("characters", "x", "Content-Type: text/plain; charset=x-unknown\r\n");
    mail(
      "many",
      "",
      `Content-Type: multipart/mixed; boundary=b\r\n\r\n${"--b\r\nContent-Disposition: attachment; filename=a\r\n\r\nx\r\n".repeat(21)}--b--`,
    );
    mail("fine");
    expect(await run()).toMatchObject({ taken: 1, setAside: 3 });
    expect(aside.map((a) => a.reason)).toEqual(["too_large", "charset", "attachments"]);
  });

  it("knows a machine's message, a missing sender and a text that is cut", async () => {
    mail("machine", "x", "Auto-Submitted: auto-replied\r\n");
    mail("person", "x", "Auto-Submitted: no\r\n");
    mail("long", `${"y".repeat(900)}\r\n`.repeat(200));
    box.deliver(
      "From: a@x.example, b@x.example\r\nSubject: two\r\n\r\nx",
      new Date("2026-12-03T10:00:00Z"),
    );
    await run();
    expect(taken.map((m) => m.automatic)).toEqual([true, false, false, false]);
    expect(taken.map((m) => m.cut)).toEqual([false, false, true, false]);
    expect(taken[3]).toMatchObject({ sender: null, auth: null });
  });

  it("keeps the tenants apart", async () => {
    mail("same");
    expect(await run()).toMatchObject({ taken: 1 });
    expect(await run({}, "tnt_b")).toMatchObject({ taken: 1 });
    expect(taken[0]!.id).not.toBe(taken[1]!.id);
    const seen = await db.kernel.read(
      ctx("tnt_b"),
      async (tx) => (await tx.query("select tenant_id from notify.mailbox_message")).rows,
    );
    expect(new Set(seen.map((r) => (r as { tenant_id: string }).tenant_id))).toEqual(
      new Set(["tnt_b"]),
    );
  });

  it("writes no word of a message into the ledger or its tables", async () => {
    mail("confidential-subject", "confidential-body");
    await run();
    const all = JSON.stringify([
      await ledger(),
      await rows("select * from notify.mailbox_message where mailbox = $1"),
      await rows("select * from notify.mailbox_state where mailbox = $1"),
    ]);
    expect(all).toContain("notify.mailbox.take");
    expect(all).not.toMatch(/confidential-|sender\.example|asha|letter\.pdf/i);
  });
});
