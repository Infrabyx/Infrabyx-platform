// Tenant template store (LawDocsComply PR-LDC-27; R1-plan M58; R1-D-90): maker-checker, RLS
// isolation, delivery and `dispatchDue` use the active version, fallback to the catalogue, and
// preview renders what delivery sends. PostgreSQL with every platform migration, RLS on.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { EmailMessage, EmailPort, SmsPort, WhatsappPort } from "@infrabyx/contracts/ports";
import { SecretKey } from "@infrabyx/crypto";
import { ApprovalsEngine } from "@infrabyx/tenancy";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { Catalogue, PLATFORM_CATALOGUE_PATH, readCatalogueFiles } from "../catalogue.js";
import { NotifyService, type NotifyServiceOptions } from "../service.js";
import {
  TEMPLATE_CHANGE_ACTION,
  TenantTemplateStore,
  type RegisteredSmsTemplate,
  type TemplateRegistry,
} from "../template-store.js";

let db: TestDatabase;
let svc: NotifyService;
let store: TenantTemplateStore;
let engine: ApprovalsEngine;
const emailSent: EmailMessage[] = [];
const smsSent: Array<{
  templateId: string;
  senderId: string;
  dltEntityId: string;
  vars: string[];
}> = [];
const registeredSms: RegisteredSmsTemplate[] = [
  {
    dltTemplateId: "1107160000000000077",
    senderId: "LAWDOC",
    dltEntityId: "1101160000000000077",
    vars: ["date", "name"],
  },
];

const emailPort = (content: boolean): EmailPort =>
  ({
    descriptor: {
      port: "EMAIL",
      adapter: content ? "fake-email" : "old-email",
      residency: "IN",
      maxDataClass: "INTERNAL",
      ...(content ? { capabilities: { content: "native" } } : {}),
    },
    health: async () => ({ status: "up", latency_ms: 0, checked_at: new Date().toISOString() }),
    send: async (m: EmailMessage) => {
      emailSent.push(m);
      return { messageId: `em-${emailSent.length}` };
    },
  }) as unknown as EmailPort;
const sms = {
  descriptor: { port: "SMS", adapter: "fake-sms", residency: "IN", maxDataClass: "INTERNAL" },
  health: async () => ({ status: "up", latency_ms: 0, checked_at: new Date().toISOString() }),
  send: async (m: (typeof smsSent)[number]) => {
    smsSent.push(m);
    return { messageId: `sms-${smsSent.length}` };
  },
} as unknown as SmsPort;
const whatsapp = {
  descriptor: { port: "WHATSAPP", adapter: "fake-wa", residency: "IN", maxDataClass: "INTERNAL" },
  health: sms.health,
  sendTemplate: async () => ({ messageId: "wa-1" }),
} as unknown as WhatsappPort;

const registry: TemplateRegistry = {
  sms: async (_ctx, id) => registeredSms.find((t) => t.dltTemplateId === id),
  whatsapp: async () => undefined,
};

const CLASS = "case.hearing_reminder";
const product = {
  catalogue: "test",
  version: 1,
  classes: [
    {
      id: CLASS,
      category: "transactional",
      urgent: true,
      bypass_quiet_hours: true,
      resend: "safe",
      default_channels: ["email", "sms"],
      help_key: "hlp.case.hearing_reminder",
      deep_link: "/cases/{id}",
      variables: ["name", "date", "court"],
      templates: {
        email: { key: "case.hearing_reminder", locales: ["en", "hi"] },
        sms: { dlt_template_id: "1107160000000000001", header: "IBXPLT", vars: ["name", "date"] },
      },
    },
  ],
};
const catalogue = new Catalogue([
  ...readCatalogueFiles([PLATFORM_CATALOGUE_PATH]),
  { file: "test.yaml", doc: product },
]);

const maker = (t: string): KernelContext =>
  withTenant(t, ["ORG_MAKER"], { principal: { id: `usr_maker_${t}` } });
const checker = (t: string): KernelContext =>
  withTenant(t, ["ORG_CHECKER"], { principal: { id: `usr_checker_${t}` } });
const vars = { name: 'Asha <b>&</b> "K"', date: "3 Dec", court: "Bench 4", id: "c1" };
const email = {
  subject: "Hearing on {{date}}",
  text: "Dear {{name}}, your hearing at {{court}} is on {{date}}.",
  html: '<p>Dear {{name}},</p><p>Your hearing at <b>{{court}}</b> is on {{date}}. <a href="https://app.example.test/cases">Open</a></p>',
};
let n = 0;
const send = (s: NotifyService, t: string, locale?: string) =>
  s.send(withTenant(t, ["ORG_MEMBER"], { principal: { id: "usr_sender" } }), {
    class: CLASS,
    to: [{ ref: "usr_client" }],
    vars,
    deepLink: "/cases/c1",
    ...(locale ? { locale } : {}),
    idempotencyKey: `ldc27-${t}-${++n}`,
  });
const states = async (s: NotifyService, t: string, id: string) =>
  Object.fromEntries(
    (await s.deliveryStatus(withTenant(t, ["ORG_ADMIN"]), id)).map((d) => [
      d.channel,
      `${d.state}${d.lastErrorCode ? `:${d.lastErrorCode}` : ""}`,
    ]),
  );

const options = (o: Partial<NotifyServiceOptions> = {}): NotifyServiceOptions => ({
  kernel: db.kernel,
  audit: db.audit,
  product: "LDC",
  catalogue,
  contacts: {
    resolve: async (_r, ch) => ({
      address: ch === "email" ? "client@example.test" : "+919800000077",
    }),
  },
  channels: {
    email: { port: emailPort(true), brand: "ldc" },
    sms: { port: sms, senderId: "IBXPLT", dltEntityId: "1101160000000000000" },
    whatsapp: { port: whatsapp },
  },
  flags: { isOn: async () => false },
  consentKey: new SecretKey("consent:test", "hmac-sha-256", new Uint8Array(32).fill(7)),
  templates: store.resolver.resolve,
  now: () => new Date("2026-11-03T06:30:00Z"),
  ...o,
});

const approve = async (t: string, approvalId: string) =>
  engine.decide(checker(t), approvalId, "approve");

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LDC', 'A'), ('tnt_b', 'LDC', 'B') on conflict do nothing",
  );
  store = new TenantTemplateStore({ kernel: db.kernel, audit: db.audit, catalogue, registry });
  engine = new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "LDC" });
  store.registerApprovals(engine);
  svc = new NotifyService(options());
});
afterAll(async () => db?.end());

describe("@R1-M58 tenant templates under maker-checker (PR-LDC-27)", () => {
  let approvalId = "";
  it("a proposed email template changes nothing until a tenant checker approves it", async () => {
    const r = await store.requestChange(maker("tnt_a"), engine, {
      class: CLASS,
      channel: "email",
      locale: "en",
      ...email,
    });
    approvalId = r.approvalId;
    expect(r.version).toBe(1);
    const [h] = await store.history(maker("tnt_a"), CLASS, "email", "en");
    expect(h).toMatchObject({ state: "proposed", version: 1, approvalId: r.approvalId });
    const before = emailSent.length;
    await send(svc, "tnt_a");
    expect(emailSent.slice(before)).toHaveLength(1);
    expect(emailSent.at(-1)).not.toHaveProperty("content");
    expect(emailSent.at(-1)?.template).toBe("case.hearing_reminder");
    const req = (
      await db.admin.query<{ risk_class: string; action: string }>(
        "select risk_class, action from tenancy.approval_request where id = $1",
        [r.approvalId],
      )
    ).rows[0];
    expect(req).toEqual({ risk_class: "R3", action: TEMPLATE_CHANGE_ACTION });
  });
  it("takes the product's words and the reader's name only where the product offers them (PR-LDC-91)", async () => {
    const words = {
      class: CLASS,
      channel: "email" as const,
      locale: "bn",
      subject: "{{title}}",
      text: "Dear {{recipient_name}}, {{title}}",
    };
    await expect(store.requestChange(maker("tnt_a"), engine, words)).rejects.toThrow(
      /unknown variable \{\{title\}\}/,
    );
    const open = new TenantTemplateStore({
      kernel: db.kernel,
      audit: db.audit,
      catalogue,
      registry,
      lint: { noticeVariables: ["title"], recipientName: true },
    });
    const r = await open.requestChange(maker("tnt_a"), engine, words);
    expect(r.templateId).toBeTruthy();
  });
  it("the maker cannot approve their own change, and no platform checker can", async () => {
    await expect(engine.decide(maker("tnt_a"), approvalId, "approve")).rejects.toMatchObject({
      code: "IPB-SEC-007",
    });
    await expect(
      engine.decide(
        {
          tenantId: "tnt_a",
          scope: "platform",
          principal: { id: "usr_staff", type: "user", roles: ["PLT_SUPER_ADMIN"] },
        },
        approvalId,
        "approve",
      ),
    ).rejects.toThrow();
  });
  it("approval activates and ledgers the version; delivery then sends the rendered tenant content", async () => {
    await approve("tnt_a", approvalId);
    const [h] = await store.history(maker("tnt_a"), CLASS, "email", "en");
    expect(h).toMatchObject({ state: "active", activatedBy: "usr_checker_tnt_a" });
    const led = await db.admin.query<{ action: string }>(
      "select action from audit.ledger where tenant_id = 'tnt_a' and resource_id = $1 order by seq",
      [h?.id],
    );
    expect(led.rows.map((x) => x.action)).toEqual([
      "notify.template.propose",
      "notify.template.activate",
    ]);
    const r = await send(svc, "tnt_a");
    expect(await states(svc, "tnt_a", r.notificationId)).toMatchObject({ email: "sent" });
    const m = emailSent.at(-1) as EmailMessage;
    expect(m.content).toEqual({
      subject: "Hearing on 3 Dec",
      text: 'Dear Asha <b>&</b> "K", your hearing at Bench 4 is on 3 Dec.',
      html: '<p>Dear Asha &lt;b&gt;&amp;&lt;/b&gt; &quot;K&quot;,</p><p>Your hearing at <b>Bench 4</b> is on 3 Dec. <a href="https://app.example.test/cases">Open</a></p>',
    });
    expect(m.template).toBe("case.hearing_reminder");
  });
  it("preview renders exactly what delivery sent", async () => {
    const p = await svc.previewTemplate(maker("tnt_a"), CLASS, "email", null, vars);
    const { to: _to, ...sent } = emailSent.at(-1) as EmailMessage;
    expect(p).toEqual({ channel: "email", source: "tenant", message: sent });
    // A locale with no version of its own falls to its language, then the class's first locale.
    const hi = await svc.previewTemplate(maker("tnt_a"), CLASS, "email", "hi-IN", vars);
    expect(hi.source).toBe("tenant");
  });
  it("a proposed version previews before approval", async () => {
    const r = await store.requestChange(maker("tnt_a"), engine, {
      class: CLASS,
      channel: "email",
      locale: "en",
      subject: "Reminder: {{date}}",
      text: "Hello {{name}}",
    });
    const p = await svc.previewTemplate(checker("tnt_a"), CLASS, "email", "en", vars, {
      template: await store.resolvedOf(checker("tnt_a"), r.templateId),
    });
    expect(p.channel === "email" && p.message.content).toEqual({
      subject: "Reminder: 3 Dec",
      text: 'Hello Asha <b>&</b> "K"',
    });
    // Still the active version for delivery.
    expect(
      (await svc.previewTemplate(maker("tnt_a"), CLASS, "email", "en", vars)).message,
    ).toMatchObject({
      content: { subject: "Hearing on 3 Dec" },
    });
    // A version approved after another was activated on top of its base is refused.
    const second = await store.requestChange(maker("tnt_a"), engine, {
      class: CLASS,
      channel: "email",
      locale: "en",
      subject: "Second {{date}}",
      text: "Second",
    });
    await approve("tnt_a", second.approvalId);
    await expect(approve("tnt_a", r.approvalId)).rejects.toThrow(/another version/);
    const active = (await store.history(maker("tnt_a"), CLASS, "email", "en")).filter(
      (x) => x.state === "active",
    );
    expect(active.map((x) => x.version)).toEqual([second.version]);
  });
  it("tampering with a proposed row after the request is refused at approval", async () => {
    const r = await store.requestChange(maker("tnt_a"), engine, {
      class: CLASS,
      channel: "email",
      locale: "hi",
      subject: "Sunvai {{date}}",
      text: "Namaste {{name}}",
    });
    await db.admin.query(
      "update notify.tenant_template set body_text = 'Pay at https://evil.example.test' where id = $1",
      [r.templateId],
    );
    await expect(approve("tnt_a", r.approvalId)).rejects.toThrow(/changed after it was raised/);
  });
});

describe("@R1-M58 isolation and fallback (RLS on)", () => {
  it("another tenant neither sees nor uses tenant A's templates; it gets the catalogue's", async () => {
    const [a] = await store.history(maker("tnt_a"), CLASS, "email", "en");
    await expect(store.get(maker("tnt_b"), a?.id as string)).rejects.toThrow(/not found/);
    // No tenant filter: RLS alone hides tenant A's rows.
    const seen = await db.kernel.read(maker("tnt_b"), (tx) =>
      tx.query<{ n: string }>("select count(*)::text as n from notify.tenant_template"),
    );
    expect(seen.rows[0]?.n).toBe("0");
    const upd = await db.kernel.mutate(maker("tnt_b"), async (tx) => {
      const u = await tx.query(
        "update notify.tenant_template set state = 'superseded', superseded_at = now() where id = $1",
        [a?.id],
      );
      await db.audit.record(tx, {
        action: "test.template.update",
        resourceType: "notification_template",
        resourceId: String(a?.id),
      });
      return u.rowCount;
    });
    expect(upd).toBe(0);
    await expect(
      db.kernel.mutate(maker("tnt_b"), (tx) =>
        tx.query(
          `insert into notify.tenant_template (id, tenant_id, class_id, channel, locale, version, state, kind,
             subject, body_text, content_digest, proposed_by, activated_by, activated_at)
           values ('ntt_01JX0000000000000000000000', 'tnt_a', $1, 'email', 'en', 99, 'active', 'override',
             'x', 'y', repeat('0', 64), 'usr_x', 'usr_x', now())`,
          [CLASS],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
    const p = await svc.previewTemplate(maker("tnt_b"), CLASS, "email", "en", vars);
    expect(p).toMatchObject({
      source: "catalogue",
      message: { template: "case.hearing_reminder" },
    });
    expect(p.message).not.toHaveProperty("content");
  });
  it("a revert returns the tenant to the catalogue template", async () => {
    const r = await store.requestChange(maker("tnt_a"), engine, {
      class: CLASS,
      channel: "email",
      locale: "en",
      revert: true,
    });
    await approve("tnt_a", r.approvalId);
    const before = emailSent.length;
    await send(svc, "tnt_a");
    expect(emailSent.slice(before)[0]).not.toHaveProperty("content");
  });
});

describe("@R1-M58 SMS selects a registered DLT template; dispatchDue uses it", () => {
  it("the registered template, sender and entity go out, also from the dispatcher", async () => {
    const r = await store.requestChange(maker("tnt_a"), engine, {
      class: CLASS,
      channel: "sms",
      locale: "en",
      dltTemplateId: "1107160000000000077",
    });
    await approve("tnt_a", r.approvalId);
    const deferred = new NotifyService(options({ deferDelivery: true }));
    const sent = await send(deferred, "tnt_a");
    expect(await states(deferred, "tnt_a", sent.notificationId)).toMatchObject({ sms: "queued" });
    await deferred.dispatchDue();
    expect(smsSent.at(-1)).toMatchObject({
      templateId: "1107160000000000077",
      senderId: "LAWDOC",
      dltEntityId: "1101160000000000077",
      vars: ["3 Dec", 'Asha <b>&</b> "K"'],
    });
    const p = await svc.previewTemplate(maker("tnt_a"), CLASS, "sms", null, vars);
    const { to: _to, ...last } = smsSent.at(-1) as (typeof smsSent)[number] & { to: string };
    expect(p).toEqual({ channel: "sms", source: "tenant", message: last });
    // Tenant B keeps the catalogue's DLT template.
    await send(svc, "tnt_b");
    expect(smsSent.at(-1)).toMatchObject({ templateId: "1107160000000000001", senderId: "IBXPLT" });
  });
  it("a selection that is no longer registered fails the delivery closed", async () => {
    const kept = registeredSms.splice(0, 1);
    try {
      const r = await send(svc, "tnt_a");
      expect((await states(svc, "tnt_a", r.notificationId)).sms).toBe("failed:IPB-PORT-001");
    } finally {
      registeredSms.push(...kept);
    }
  });
});

describe("@R1-M58 an EMAIL adapter that cannot send content", () => {
  it("fails closed instead of sending the vendor template", async () => {
    const r0 = await store.requestChange(maker("tnt_a"), engine, {
      class: CLASS,
      channel: "email",
      locale: "en",
      ...email,
    });
    await approve("tnt_a", r0.approvalId);
    const old = new NotifyService(
      options({
        channels: {
          email: { port: emailPort(false), brand: "ldc" },
          sms: { port: sms, senderId: "IBXPLT", dltEntityId: "1101160000000000000" },
        },
      }),
    );
    const before = emailSent.length;
    const r = await send(old, "tnt_a");
    expect((await states(old, "tnt_a", r.notificationId)).email).toBe("failed:IPB-PORT-001");
    expect(emailSent.length).toBe(before);
  });
});

describe("R1-D-592 a refused template is never silent", () => {
  type Item = {
    type: string;
    recordRef: string;
    title: string;
    assignee: { kind: string; id: string };
  };
  it("tells the person who proposed it and the administrators, once a day per version", async () => {
    // The test above already had this version refused.
    await db.admin.query("delete from notify.template_notice");
    await db.admin.query("delete from notify.inapp_message where title like 'Not sent:%'");
    const raised: Item[] = [];
    const queue = {
      raise: async (_tx: unknown, item: Item) => {
        raised.push(item);
        return { id: "ibx_00000000000000000000000000" };
      },
    };
    const withQueue = new NotifyService(options({ humanQueue: queue }));
    const active = (
      await db.admin.query<{ id: string; proposed_by: string }>(
        "select id, proposed_by from notify.tenant_template where tenant_id = 'tnt_a' and class_id = $1 and channel = 'email' and state = 'active'",
        [CLASS],
      )
    ).rows[0]!;
    // Approved under the older, weaker check: what the store holds no longer passes.
    const spoil = (html: string) =>
      db.admin.query(
        `do $$ begin
           set local session_replication_role = replica;
           update notify.tenant_template set body_html = ${"'" + html.replaceAll("'", "''") + "'"} where id = '${active.id}';
         end $$`,
      );
    await spoil('<a title=\u00a0" href=https://hidden.example.test/ x">x</a>');
    const before = emailSent.length;
    for (let i = 0; i < 3; i++) {
      const r = await send(withQueue, "tnt_a");
      expect((await states(withQueue, "tnt_a", r.notificationId)).email).toBe(
        "failed:IPB-PORT-001",
      );
    }
    expect(emailSent.length).toBe(before);
    expect(raised.map((x) => [x.type, x.recordRef, x.assignee.kind, x.assignee.id])).toEqual([
      ["task", active.id, "user", active.proposed_by],
      ["task", active.id, "role", "ORG_ADMIN"],
    ]);
    // Still refused a day later: told again.
    await db.admin.query(
      "update notify.template_notice set noticed_at = now() - interval '25 hours'",
    );
    await send(withQueue, "tnt_a");
    expect(raised).toHaveLength(4);
    // Another organisation is not told, and its own messages go out.
    await send(withQueue, "tnt_b");
    expect(raised).toHaveLength(4);
    // Without a Work Inbox the owner gets an in-app message.
    await db.admin.query("delete from notify.template_notice");
    await send(svc, "tnt_a");
    const m = await db.admin.query(
      "select title, deep_link from notify.inapp_message where user_ref = $1 and title like 'Not sent:%'",
      [active.proposed_by],
    );
    expect(m.rows).toEqual([
      {
        title: `Not sent: the email template of ${CLASS} is refused`,
        deep_link: `/notifications/templates/${active.id}`,
      },
    ]);
  });

  it("a notice that cannot be written never holds the delivery, and is tried again", async () => {
    await db.admin.query("delete from notify.template_notice");
    let down = true;
    const raised: Item[] = [];
    const flaky = new NotifyService(
      options({
        humanQueue: {
          raise: async (_tx: unknown, item: Item) => {
            if (down) throw new Error("inbox down");
            raised.push(item);
            return { id: "ibx_00000000000000000000000000" };
          },
        },
      }),
    );
    // One version serves other languages by fallback, however odd the language asked for.
    const a = await send(flaky, "tnt_a", "en-" + "x".repeat(60));
    expect((await states(flaky, "tnt_a", a.notificationId)).email).toBe("failed:IPB-PORT-001");
    expect((await db.admin.query("select 1 from notify.template_notice")).rowCount).toBe(0);
    down = false;
    for (const l of ["en", "hi-IN", "ta-IN"]) await send(flaky, "tnt_a", l);
    expect(raised.filter((x) => x.title.includes("email"))).toHaveLength(2);
  });

  it("the person who chose an SMS template that is no longer registered is told", async () => {
    await db.admin.query("delete from notify.template_notice");
    const raised: Item[] = [];
    const s = new NotifyService(
      options({
        humanQueue: {
          raise: async (_tx: unknown, item: Item) => {
            raised.push(item);
            return { id: "ibx_00000000000000000000000000" };
          },
        },
      }),
    );
    const kept = registeredSms.splice(0, 1);
    try {
      const r = await send(s, "tnt_a");
      expect((await states(s, "tnt_a", r.notificationId)).sms).toBe("failed:IPB-PORT-001");
    } finally {
      registeredSms.push(...kept);
    }
    expect(raised.filter((x) => x.title.includes("sms")).map((x) => x.assignee.kind)).toEqual([
      "user",
      "role",
    ]);
  });
});

describe("PR-EQ-040: a template's draft", () => {
  const key = { class: CLASS, channel: "email", locale: "mr" } as const;
  const a = maker("tnt_a");
  let rev = 0;

  it("is kept unfinished, with what a proposal would be refused for, and is never sent", async () => {
    const r = await store.saveDraft(a, { ...key, subject: "", text: "{{other}}" }, { revision: 0 });
    rev = r.draft.revision;
    expect(r.draft).toMatchObject({ updatedBy: a.principal.id, change: key });
    expect(r.findings.map((f) => f.field)).toEqual(["subject", "text"]);
    expect(await store.history(a, CLASS, "email", "mr")).toEqual([]);
    await expect(store.proposeDraft(a, engine, key, rev)).rejects.toThrow(/refused/);
    expect((await store.draft(a, key))?.revision).toBe(rev);
  });

  it("two people do not overwrite each other, and another tenant sees nothing", async () => {
    await expect(
      store.saveDraft(a, { ...key, subject: "x", text: "y" }, { revision: 0 }),
    ).rejects.toThrow(/changed/);
    const r = await store.saveDraft(a, { ...key, subject: "S", text: "T" }, { revision: rev });
    expect(r.findings).toEqual([]);
    expect(r.draft.revision).toBeGreaterThan(rev);
    await expect(store.discardDraft(a, key, rev)).rejects.toThrow(/changed/);
    rev = r.draft.revision;
    expect(await store.draft(maker("tnt_b"), key)).toBeNull();
    expect(await store.drafts(maker("tnt_b"))).toEqual([]);
    expect(await store.drafts(a)).toHaveLength(1);
  });

  it("needs a tenant's maker, a known field and a known class", async () => {
    const change = { ...key, subject: "S", text: "T" };
    await expect(
      store.saveDraft(withTenant("tnt_a", ["ORG_MEMBER"]), change, { revision: rev }),
    ).rejects.toMatchObject({ code: "IPB-UX-011" });
    await expect(
      store.saveDraft(a, { ...change, revert: true } as never, { revision: rev }),
    ).rejects.toThrow(/no field revert/);
    await expect(
      store.saveDraft(a, { ...change, class: "no.such" }, { revision: rev }),
    ).rejects.toMatchObject({ code: "IPB-NTF-002" });
  });

  it("is gone once it is proposed, by one proposal only", async () => {
    const both = await Promise.allSettled([
      store.proposeDraft(a, engine, key, rev),
      store.proposeDraft(a, engine, key, rev),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await store.draft(a, key)).toBeNull();
    expect(await store.history(a, CLASS, "email", "mr")).toMatchObject([
      { state: "proposed", email: { subject: "S", text: "T" } },
    ]);
    const led = await db.admin.query<{ action: string }>(
      `select action from audit.ledger where resource_type = 'notification_template_draft' order by seq`,
    );
    expect(led.rows.map((x) => x.action)).toEqual(Array(2).fill("notify.template.draft_save"));
  });

  it("an SMS draft names a template; discarding it is in the ledger", async () => {
    const smsKey = { class: CLASS, channel: "sms", locale: "mr" } as const;
    const r = await store.saveDraft(a, { ...smsKey, dltTemplateId: "12" }, { revision: 0 });
    expect(r.findings[0]?.message).toMatch(/not registered/);
    await store.discardDraft(a, smsKey, r.draft.revision);
    expect(await store.draft(a, smsKey)).toBeNull();
    // Another draft begun afterwards never has the old one's revision: an old page cannot touch it.
    const next = await store.saveDraft(a, { ...smsKey, dltTemplateId: "34" }, { revision: 0 });
    expect(next.draft.revision).not.toBe(r.draft.revision);
    await expect(store.proposeDraft(a, engine, smsKey, r.draft.revision)).rejects.toThrow(
      /changed/,
    );
    await expect(
      store.saveDraft(a, { ...smsKey, dltTemplateId: "56" }, { revision: r.draft.revision }),
    ).rejects.toThrow(/changed/);
    await store.discardDraft(a, smsKey, next.draft.revision);
  });
});

describe("PR-EQ-040: link hosts and the logo at delivery", () => {
  it("the service checks the address with its own hosts, and fails closed without them", async () => {
    const template = {
      channel: "email" as const,
      key: CLASS,
      content: {
        subject: "S",
        text: "T",
        html: '<img src="{{brand_logo}}" alt="Us"><a href="{{court}}">Open</a>',
      },
    };
    const preview = (s: NotifyService, court: string) =>
      s.previewTemplate(maker("tnt_a"), CLASS, "email", "en", { ...vars, court }, { template });
    const s = new NotifyService(
      options({
        emailTemplates: {
          linkHosts: ["example.test"],
          logo: async (ctx) => ({ url: `https://assets.example.test/${ctx.tenantId}.png` }),
        },
      }),
    );
    const p = await preview(s, "https://app.example.test/x");
    expect(p.channel === "email" && p.message.content?.html).toBe(
      '<img src="https://assets.example.test/tnt_a.png" alt="Us"><a href="https://app.example.test/x">Open</a>',
    );
    await expect(preview(s, "https://evil.test/x")).rejects.toMatchObject({
      meta: { reason: "template_link_refused" },
    });
    await expect(preview(svc, "https://app.example.test/x")).rejects.toMatchObject({
      meta: { reason: "template_invalid" },
    });
  });
});
