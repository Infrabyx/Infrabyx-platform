// A message with a secret to an account by its id (LawDocs PR-LD-65; R1-D-743): the address comes from
// the platform, the secret is in the message and in no table, ledger entry or event.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PgSettingsStore, SettingsService } from "@infrabyx/config/settings";
import {
  NotificationClass,
  SealedAddress,
  type EmailMessage,
  type EmailPort,
} from "@infrabyx/contracts/ports";
import { SecretKey } from "@infrabyx/crypto";
import { PgOutbox } from "@infrabyx/tenancy";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { Catalogue, PLATFORM_CATALOGUE_PATH, readCatalogueFiles } from "../catalogue.js";
import { NotifyService } from "../service.js";

const letter = {
  id: "clm.letter.sign",
  category: "transactional",
  resend: "hold",
  default_channels: ["email"],
  help_key: "hlp.notify.clm.letter.sign",
  deep_link: "/letters",
  secret_variables: ["link"],
  variables: ["link", "title"],
  templates: { email: { key: "clm.letter.sign", locales: ["en"] } },
};
const plain = { ...letter, id: "clm.letter.plain", secret_variables: undefined };
const LINK = "https://ld.example.test/l/8Jq0-very-secret-token";
const ADDRESS = "asha.reader@example.test";

let db: TestDatabase;
let svc: NotifyService;
let sent: EmailMessage[] = [];
let failWith: Error | null;
let lookup: () => Promise<string | null>;
let killed: boolean;
let n = 0;
const ctx = withTenant("tnt_a", ["ORG_MEMBER"], { principal: { id: "usr_caller" } });

const email: EmailPort = {
  descriptor: { port: "EMAIL", adapter: "fake-email", residency: "IN", maxDataClass: "INTERNAL" },
  health: async () => ({ status: "up", latency_ms: 0, checked_at: new Date().toISOString() }),
  async send(m) {
    if (failWith) throw failWith;
    sent.push(m);
    return { messageId: `msg-${sent.length}` };
  },
  sendRaw: async () => ({ messageId: "raw" }),
  getStatus: async () => ({ status: "sent" }),
  verifyWebhook: async () => [],
  verifyDomain: async () => ({ verified: true, dnsRecords: [] }),
  suppress: async () => undefined,
};
const message = (over: Record<string, unknown> = {}) => ({
  class: letter.id,
  ref: "acc_1",
  channel: "email" as const,
  secrets: { link: LINK },
  vars: { title: "Agreement" },
  idempotencyKey: `letter-${String(++n).padStart(4, "0")}`,
  ...over,
});
/** Everything the database holds, as text. */
const everything = async () => {
  const t = await db.admin.query<{ s: string; t: string }>(
    `select table_schema s, table_name t from information_schema.tables
      where table_schema in ('notify', 'audit', 'tenancy') and table_type = 'BASE TABLE'`,
  );
  let all = "";
  for (const { s, t: name } of t.rows)
    all += (
      await db.admin.query(`select coalesce(string_agg(to_jsonb(x)::text, ''), '') as v
      from "${s}"."${name}" x`)
    ).rows[0].v;
  return all;
};

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A')",
  );
  const outbox = new PgOutbox();
  svc = new NotifyService({
    kernel: db.kernel,
    audit: db.audit,
    product: "LD",
    outbox,
    catalogue: new Catalogue([
      ...readCatalogueFiles([PLATFORM_CATALOGUE_PATH]),
      {
        file: "ld.yaml",
        doc: { catalogue: "ld", version: 1, classes: [letter, JSON.parse(JSON.stringify(plain))] },
      },
    ]),
    contacts: {
      async resolve() {
        const a = await lookup();
        return a ? { address: new SealedAddress(a) } : null;
      },
    },
    channels: { email: { port: email, brand: "ld" } },
    flags: { isOn: async () => killed },
    consentKey: new SecretKey("consent:test", "hmac-sha-256", new Uint8Array(32).fill(3)),
    settings: new SettingsService({
      store: new PgSettingsStore(),
      kernel: db.kernel,
      audit: db.audit,
      product: "LD",
      outbox,
    }),
    messages: {},
  });
});
afterAll(async () => db?.end());
beforeEach(() => {
  sent = [];
  failWith = null;
  killed = false;
  lookup = async () => ADDRESS;
});

describe("a message with a secret (PR-LD-65)", () => {
  it("goes out once, and neither the secret nor the address is kept", async () => {
    const m = message();
    expect(await svc.sendSecretTo(ctx, m)).toEqual({ state: "sent" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toEqual([ADDRESS]);
    expect(JSON.stringify(sent[0])).toContain(LINK);
    // The same key sends nothing again.
    expect(await svc.sendSecretTo(ctx, m)).toEqual({ state: "sent" });
    expect(sent).toHaveLength(1);
    const all = await everything();
    expect(all).toContain("clm.letter.sign");
    expect(all).toContain("[redacted]");
    expect(all).not.toContain("very-secret-token");
    expect(all).not.toContain("asha.reader");
  });

  it("says why it was not sent, and leaves nothing that could be sent later", async () => {
    const none = message();
    lookup = async () => null;
    expect(await svc.sendSecretTo(ctx, none)).toEqual({ state: "failed", reason: "no_address" });
    expect(await svc.sendSecretTo(ctx, none)).toEqual({ state: "failed", reason: "no_address" });
    lookup = async () => {
      throw new Error(`the directory is down for ${ADDRESS}`);
    };
    const down = await svc.sendSecretTo(ctx, message());
    expect(down.state).toBe("failed");
    expect(JSON.stringify(down)).not.toContain("asha");
    lookup = async () => ADDRESS;
    failWith = new Error(`mailbox full: ${ADDRESS} ${LINK}`);
    expect((await svc.sendSecretTo(ctx, message())).state).toBe("failed");
    failWith = null;
    killed = true;
    expect(await svc.sendSecretTo(ctx, message())).toEqual({
      state: "killed",
      reason: "IPB-NTF-004",
    });
    killed = false;
    await svc.dispatchDue();
    expect(sent).toHaveLength(0);
    const all = await everything();
    expect(all).not.toContain("very-secret-token");
    expect(all).not.toContain("asha.reader");
  });

  it("a sender that stopped half way leaves a delivery that sends nothing", async () => {
    let stop!: (e: Error) => void;
    lookup = () => new Promise((_, no) => (stop = no));
    const m = message();
    const waits = svc.sendSecretTo(ctx, m);
    await expect.poll(() => stop !== undefined).toBe(true);
    // As if the process were gone: another worker takes the row when the claim has run out.
    const d = await db.admin.query(
      `update notify.delivery d set claimed_until = now() - interval '1 second'
         from notify.notification n
        where n.id = d.notification_id and n.idempotency_key = $1 returning d.id`,
      [m.idempotencyKey],
    );
    lookup = async () => ADDRESS;
    expect(await svc.deliver(ctx, d.rows[0].id)).toBe("failed");
    stop(new Error("gone"));
    await waits;
    expect(sent).toHaveLength(0);
  });

  it("only this way, and only with the class's own secrets", async () => {
    const refused = async (over: Record<string, unknown>) =>
      svc.sendSecretTo(ctx, message(over) as never).then(
        () => "sent",
        (e: { code?: string; message: string }) => {
          expect(`${e.message} ${JSON.stringify(e)}`).not.toContain("very-secret-token");
          return e.code ?? e.message;
        },
      );
    expect(await refused({ class: plain.id })).toBe("IPB-NTF-003");
    expect(await refused({ secrets: {} })).toBe("IPB-NTF-003");
    expect(await refused({ secrets: { link: LINK, title: "Agreement" } })).toBe("IPB-NTF-003");
    expect(await refused({ channel: "sms" })).toBe("IPB-NTF-003");
    expect(await refused({ secrets: { link: "short" } })).toMatch(/8 to 2000/);
    expect(await refused({ secrets: { link: `${LINK}\r\nBcc: x` } })).toMatch(/8 to 2000/);
    expect(await refused({ vars: { title: `Open ${LINK}` } })).toMatch(/also in vars/);
    // The ordinary way keeps every variable, so it takes no such class.
    await expect(
      svc.send(ctx, {
        class: letter.id,
        to: [{ ref: "acc_1" }],
        vars: { link: LINK },
        deepLink: "/letters",
        idempotencyKey: "letter-by-send",
      }),
    ).rejects.toMatchObject({ code: "IPB-NTF-003" });
    await expect(
      svc.sendSecurityNotice(ctx, {
        class: letter.id,
        recipientRef: "acc_1",
        channel: "email",
        address: ADDRESS,
        vars: { link: LINK },
        idempotencyKey: "letter-by-notice",
      }),
    ).rejects.toMatchObject({ code: "IPB-NTF-003" });
    expect(sent).toHaveLength(0);
    expect(await everything()).not.toContain("very-secret-token");
  });

  it("the catalogue refuses a class that would keep its secret", () => {
    const why = (over: Record<string, unknown>) =>
      NotificationClass.safeParse({ ...letter, ...over }).error?.issues.map((i) => i.message) ?? [];
    expect(why({})).toEqual([]);
    expect(why({ secret_variables: ["link", "link"] }).join()).toMatch(/twice/);
    expect(why({ secret_variables: ["other"] }).join()).toMatch(/not in variables/);
    expect(
      why({
        templates: { ...letter.templates, inapp: { title_key: "ntf.clm.letter.title" } },
      }).join(),
    ).toMatch(/in-app/);
    expect(why({ category: "marketing", marketing_purpose: "MARKETING_EMAIL" }).join()).toMatch(
      /marketing/,
    );
  });
});
