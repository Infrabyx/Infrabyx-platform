// The words of a product on every notice, and the reader's name (LawDocsComply PR-LDC-91; R1-D-690).
// PostgreSQL 18 with every platform migration.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { EmailPort, NotificationClass, SmsPort } from "@infrabyx/contracts/ports";
import { SecretKey } from "@infrabyx/crypto";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { Catalogue, PLATFORM_CATALOGUE_PATH, readCatalogueFiles } from "../catalogue.js";
import type { NoticeDescriber, NoticeWords } from "../notices.js";
import { NotifyService, type NotifyServiceOptions } from "../service.js";

let db: TestDatabase;
const mails: Array<{ to: string[]; content?: { subject: string; text: string; html?: string } }> =
  [];
const texts: Array<{ vars: string[] }> = [];
const names = new Map<string, string>();
let answer: NoticeWords | undefined;
const seen: Array<{ cls: string; tenant: string; vars: unknown; deepLink: string }> = [];

const health = async () => ({ status: "up", latency_ms: 0, checked_at: new Date().toISOString() });
const email = {
  descriptor: {
    port: "EMAIL",
    adapter: "fake-email",
    residency: "IN",
    maxDataClass: "INTERNAL",
    capabilities: { content: "native" },
  },
  health,
  send: async (m: (typeof mails)[number]) => {
    mails.push(m);
    return { messageId: `m-${mails.length}` };
  },
} as unknown as EmailPort;
const sms = {
  descriptor: { port: "SMS", adapter: "fake-sms", residency: "IN", maxDataClass: "INTERNAL" },
  health,
  send: async (m: { vars: string[] }) => {
    texts.push(m);
    return { messageId: `s-${texts.length}` };
  },
} as unknown as SmsPort;

const base = {
  category: "transactional",
  urgent: true,
  bypass_quiet_hours: true,
  resend: "safe",
  help_key: "hlp.t",
  deep_link: "/t/{id}",
};
const product = {
  catalogue: "test",
  version: 1,
  classes: [
    {
      ...base,
      id: "t.sms",
      default_channels: ["sms"],
      templates: { sms: { dlt_template_id: "1107160000000000001", header: "IBXPLT" } },
    },
    {
      ...base,
      id: "t.staff",
      audience: "staff",
      variables: ["id"],
      subject_variables: ["id"],
      default_channels: ["inapp"],
      templates: { inapp: { title_key: "t.staff.title" } },
    },
  ],
};

const describer: NoticeDescriber = {
  variables: ["title", "detail", "page_url", "tenant_name"],
  describe: async (tx, cls: NotificationClass, vars, deepLink) => {
    seen.push({ cls: cls.id, tenant: tx.ctx.tenantId, vars, deepLink });
    return answer;
  },
};
const WORDS: NoticeWords = {
  vars: {
    title: "Approve a change of the settings",
    detail: "Two people must approve it.",
    page_url: "https://app.example.test/decisions/apr_1",
    tenant_name: "Example <Finance>",
  },
  deepLink: "/decisions/apr_1",
};
const TEMPLATE = {
  subject: "{{title}} ({{tenant_name}})",
  text: "Dear {{recipient_name}}, {{detail}} {{page_url}}",
  html: '<p>Dear {{recipient_name}}</p><p>{{tenant_name}}</p><p><a href="{{page_url}}">Open</a></p>',
};

const service = (o: Partial<NotifyServiceOptions> = {}) =>
  new NotifyService({
    kernel: db.kernel,
    audit: db.audit,
    product: "LDC",
    catalogue: new Catalogue([
      ...readCatalogueFiles([PLATFORM_CATALOGUE_PATH]),
      { file: "test.yaml", doc: product },
    ]),
    contacts: {
      resolve: async ({ ref }, channel) => {
        const name = names.get(ref);
        return {
          address: channel === "email" ? `${ref}@example.test` : "+919800000001",
          ...(name !== undefined ? { name } : {}),
        };
      },
    },
    channels: {
      email: { port: email, brand: "ldc" },
      sms: { port: sms, senderId: "IBXPLT", dltEntityId: "1101160000000000000" },
    } as NotifyServiceOptions["channels"],
    flags: { isOn: async () => false },
    consentKey: new SecretKey("consent:test", "hmac-sha-256", new Uint8Array(32).fill(5)),
    templates: async (_ctx, _cls, channel) =>
      channel === "email" ? { channel: "email", key: "own", content: TEMPLATE } : undefined,
    messages: { "ntf.approval.requested.title": { en: "{title}" } },
    emailTemplates: { linkHosts: ["app.example.test"], recipientName: "colleague" },
    notices: describer,
    ...o,
  });

const ctx: KernelContext = withTenant("tnt_a", ["ORG_ADMIN"], { principal: { id: "usr_a" } });
let n = 0;
const approval = (svc: NotifyService, to = ["usr_a"], vars = {}) =>
  svc.send(ctx, {
    class: "approval.requested",
    to: to.map((ref) => ({ ref })),
    vars: { action: "cfg.change", id: "apr_1", ...vars },
    deepLink: "/approvals/apr_1",
    idempotencyKey: `words-${++n}-key`,
  });
const stored = async (id: string) =>
  (
    await db.admin.query<{ vars: Record<string, unknown>; deep_link: string }>(
      "select vars, deep_link from notify.notification where id = $1",
      [id],
    )
  ).rows[0];

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LDC', 'A') on conflict do nothing",
  );
});
afterAll(async () => db?.end());

describe("the words of the product on a platform notice (PR-LDC-91)", () => {
  it("fills them in the mail, the bell and the link, and greets each reader by name", async () => {
    answer = WORDS;
    names.set("usr_a", "Anita Rao").set("usr_b", "अनीता राव");
    mails.length = 0;
    const r = await approval(service(), ["usr_a", "usr_b"]);
    expect(r.deliveries.map((d) => d.state).sort()).toEqual([
      "delivered",
      "delivered",
      "sent",
      "sent",
    ]);
    const byReader = Object.fromEntries(mails.map((m) => [m.to[0], m.content]));
    expect(byReader["usr_a@example.test"]).toMatchObject({
      subject: "Approve a change of the settings (Example <Finance>)",
      text: "Dear Anita Rao, Two people must approve it. https://app.example.test/decisions/apr_1",
    });
    expect(byReader["usr_a@example.test"]?.html).toContain("Example &lt;Finance&gt;");
    expect(byReader["usr_b@example.test"]?.text).toContain("Dear अनीता राव,");
    expect(seen.at(-1)).toEqual({
      cls: "approval.requested",
      tenant: "tnt_a",
      vars: { action: "cfg.change", id: "apr_1" },
      deepLink: "/approvals/apr_1",
    });
    const bell = await db.admin.query(
      "select distinct title, deep_link from notify.inapp_message where notification_id = $1",
      [r.notificationId],
    );
    expect(bell.rows).toEqual([
      { title: "Approve a change of the settings", deep_link: "/decisions/apr_1" },
    ]);
    // The words are stored; a person's name is not.
    const row = await stored(r.notificationId);
    expect(row?.vars).toEqual({ ...WORDS.vars, action: "cfg.change", id: "apr_1" });
    expect(row?.deep_link).toBe("/decisions/apr_1");
  });

  it("asks once: the same key again answers the first notice", async () => {
    answer = WORDS;
    const svc = service();
    const req = {
      class: "approval.requested",
      to: [{ ref: "usr_a" }],
      vars: { action: "x", id: "apr_1" },
      deepLink: "/approvals/apr_1",
      idempotencyKey: "words-replayed",
    };
    const first = await svc.send(ctx, req);
    const asked = seen.length;
    expect((await svc.send(ctx, req)).notificationId).toBe(first.notificationId);
    expect(seen.length).toBe(asked);
  });

  it("keeps the sender's value, and the notice as it was without an answer", async () => {
    answer = { vars: { ...WORDS.vars, detail: "said by the hook" } };
    const kept = await approval(service(), ["usr_a"], { detail: "said by the sender" });
    expect((await stored(kept.notificationId))?.vars.detail).toBe("said by the sender");
    answer = undefined;
    const bare = await approval(service({ templates: async () => undefined }));
    expect(await stored(bare.notificationId)).toEqual({
      vars: { action: "cfg.change", id: "apr_1" },
      deep_link: "/approvals/apr_1",
    });
  });

  it.each([
    ["a name it does not list", { vars: { other: "x" } }, /does not list/],
    ["a link out of the product", { deepLink: "https://evil.example.test" }, /.*/],
  ])("writes nothing for %s", async (_what, said, message) => {
    answer = said as NoticeWords;
    const count = async () =>
      (await db.admin.query("select count(*)::int as n from notify.notification")).rows[0];
    const before = await count();
    await expect(approval(service())).rejects.toThrow(message);
    expect(await count()).toEqual(before);
  });

  it("leaves an SMS with the class's own values, in their order", async () => {
    answer = WORDS;
    texts.length = 0;
    await service().send(ctx, {
      class: "t.sms",
      to: [{ ref: "usr_a" }],
      vars: { v1: "one", v2: "two" },
      deepLink: "/t/1",
      idempotencyKey: "words-sms-1",
    });
    expect(texts[0]?.vars).toEqual(["one", "two"]);
  });

  it("refuses personal data in the words of a staff class", async () => {
    await db.admin.query(
      "insert into tenancy.user (id, idp_subject, status, type) values ('usr_00000000000000000000000001', 'usr_00000000000000000000000001', 'active', 'user')",
    );
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id, roles) values ('tnt_a', 'usr_00000000000000000000000001', '{LDC_CHECKER}')",
    );
    const staff = (key: string) =>
      service().notifyStaff(ctx, {
        class: "t.staff",
        roles: ["LDC_CHECKER"],
        vars: { id: "t-1" },
        deepLink: "/t/1",
        idempotencyKey: key,
      });
    answer = { vars: { detail: "Ask priya@example.test" } };
    await expect(staff("words-staff-1")).rejects.toMatchObject({
      code: "IPB-NTF-007",
      meta: { reason: "personal_data", variables: "detail" },
    });
    answer = { vars: { detail: "Two people must approve it." } };
    const r = await staff("words-staff-2");
    expect(r.outcome).toBe("targeted");
    expect((await stored(r.notificationId))?.vars).toEqual({
      id: "t-1",
      detail: "Two people must approve it.",
    });
  });

  it("refuses a reserved name, a wrong one and a name given twice when it starts", () => {
    for (const variables of [["code"], ["brand_logo"], ["recipient_name"], ["A b"], ["a", "a"]])
      expect(() => service({ notices: { ...describer, variables } })).toThrow(/notices.variables/);
  });
});

describe("the name of the reader (PR-LDC-91)", () => {
  it.each([
    ["no name", undefined, "colleague"],
    ["a link", "Win at www.evil.example", "colleague"],
    ["an address", "x@example.test", "colleague"],
    ["markup", "<b>Anita</b>", "colleague"],
    ["initials", "  A.K.  O'Neil-Rao ", "A.K. O'Neil-Rao"],
  ])("writes %s as it should", async (_what, name, want) => {
    answer = WORDS;
    names.clear();
    if (name !== undefined) names.set("usr_a", name);
    mails.length = 0;
    await approval(service());
    expect(mails[0]?.content?.text).toContain(`Dear ${want},`);
  });

  it("never takes it from the sender, and asks for the word in the notice's language", async () => {
    answer = WORDS;
    names.clear();
    mails.length = 0;
    const svc = service({
      emailTemplates: {
        linkHosts: ["app.example.test"],
        recipientName: (l) => (l === "hi" ? "साथी" : "colleague"),
      },
    });
    await svc.send(ctx, {
      class: "approval.requested",
      to: [{ ref: "usr_a" }],
      vars: { action: "x", id: "apr_1", recipient_name: "Somebody Else" },
      deepLink: "/approvals/apr_1",
      locale: "hi",
      idempotencyKey: "words-locale-1",
    });
    expect(mails[0]?.content?.text).toContain("Dear साथी,");
  });

  it("is unknown to a template where the product did not turn it on", async () => {
    answer = WORDS;
    const r = await approval(service({ emailTemplates: { linkHosts: ["app.example.test"] } }));
    expect(r.deliveries.find((d) => d.channel === "email")?.state).toBe("failed");
  });
});
