// @infrabyx/notify on PostgreSQL 18 with every platform migration applied (PL3 plan §6, §12).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PortError } from "@infrabyx/contracts/errors";
import { EcoMarketingConsentUpdated } from "@infrabyx/contracts/events";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import {
  SealedAddress,
  type EmailMessage,
  type EmailPort,
  type SmsPort,
} from "@infrabyx/contracts/ports";
import { PgSettingsStore, SettingsService } from "@infrabyx/config/settings";
import { ExpoPush } from "@infrabyx/connectors/push";
import { SecretKey, addressHash, localTenantKeyId } from "@infrabyx/crypto";
import { FieldCrypto, PgOutbox } from "@infrabyx/tenancy";
import {
  fakeKms,
  startExpoStub,
  startPostgres,
  withTenant,
  type ExpoStub,
  type TestDatabase,
} from "@infrabyx/testing";
import {
  Catalogue,
  lintCatalogues,
  PLATFORM_CATALOGUE_PATH,
  readCatalogueFiles,
} from "../catalogue.js";
import { notifyApprovalNotifier } from "../approval-notifier.js";
import { notifySettingsNotifier } from "../settings-notifier.js";
import { PgPushTokenStore } from "../push-store.js";
import { notifyOtpSender } from "../otp-sender.js";
import { notifyContext, NotifyService } from "../service.js";

let db: TestDatabase;
let expo: ExpoStub;
let svc: NotifyService;
let pushStore: PgPushTokenStore;
const killed = new Set<string>();
const sent: Array<{ to: string[]; template: string; key?: string }> = [];
let emailMode: "ok" | "unknown" | "unknown_once" = "ok";
const CONSENT_KEY = new SecretKey("consent:test", "hmac-sha-256", new Uint8Array(32).fill(3));
const consentEvents: Array<Record<string, unknown>> = [];
let now = new Date("2026-10-26T16:45:00Z"); // 22:15 IST

const email: EmailPort = {
  descriptor: { port: "EMAIL", adapter: "fake-email", residency: "IN", maxDataClass: "INTERNAL" },
  health: async () => ({ status: "up", latency_ms: 0, checked_at: new Date().toISOString() }),
  async send(m: EmailMessage, call) {
    if (emailMode !== "ok") {
      if (emailMode === "unknown_once") emailMode = "ok";
      throw new PortError("IPB-PORT-002", "EMAIL", { adapter: "fake-email", detail: "timeout" });
    }
    sent.push({
      to: m.to,
      template: m.template,
      ...(call?.idempotencyKey ? { key: call.idempotencyKey } : {}),
    });
    return { messageId: `msg-${sent.length}` };
  },
  sendRaw: async () => ({ messageId: "raw" }),
  getStatus: async () => ({ status: "sent" }),
  verifyWebhook: async () => [],
  verifyDomain: async () => ({
    verified: true,
    dnsRecords: [
      { type: "TXT", name: "example.test", value: "v=spf1 include:amazonses.com ~all" },
      { type: "CNAME", name: "abc._domainkey.example.test", value: "abc.dkim.amazonses.com" },
    ],
  }),
  suppress: async () => undefined,
};
const smsSent: string[] = [];
const smsVars: string[][] = [];
const sms = {
  descriptor: { port: "SMS", adapter: "fake-sms", residency: "IN", maxDataClass: "INTERNAL" },
  health: email.health,
  send: async (m: { to: string; templateId: string; vars: string[] }) => {
    smsSent.push(m.templateId);
    smsVars.push(m.vars);
    return { messageId: `sms-${smsSent.length}` };
  },
  getStatus: async () => ({ status: "sent" }),
  registerTemplate: async () => undefined,
  verifyWebhook: async () => [],
} as unknown as SmsPort;

const contacts: Record<string, { email?: string; phone?: string }> = {
  usr_u: { email: "user.u@example.test", phone: "+919800000001" },
  usr_c: { email: "checker.c@example.test" },
  usr_m: { email: "marketing.m@example.test" },
  usr_b: { email: "bounce.b@example.test" },
};
let contactsDown = false;
const user = (id: string, tenantId = "tnt_a"): KernelContext =>
  withTenant(tenantId, ["ORG_MEMBER"], { principal: { id } });
const admin = withTenant("tnt_a", ["ORG_ADMIN"], { principal: { id: "usr_admin" } });
const svcCtxFor = (): KernelContext =>
  withTenant("tnt_a", ["SVC_CONFIG"], { principal: { id: "svc_config", type: "service" } });
const req = (cls: string, to: string[], key: string, over: Record<string, unknown> = {}) => ({
  class: cls,
  to: to.map((ref) => ({ ref })),
  vars: { id: "x1" },
  deepLink: "/x/x1",
  idempotencyKey: key,
  ...over,
});
const states = async (id: string) =>
  Object.fromEntries(
    (await svc.deliveryStatus(admin, id)).map((d) => [`${d.recipient}:${d.channel}`, d.state]),
  );

const product = {
  catalogue: "test",
  version: 1,
  classes: [
    {
      id: "mkt.offers",
      category: "marketing",
      marketing_purpose: "MARKETING_EMAIL",
      urgent: true,
      resend: "hold",
      default_channels: ["email"],
      help_key: "ntf.mkt.offers",
      deep_link: "/offers",
      templates: { email: { key: "mkt.offers", locales: ["en"] } },
    },
    {
      id: "loan.collection_reminder",
      category: "regulatory",
      mandatory: true,
      urgent: true,
      resend: "hold",
      default_channels: ["sms", "email"],
      never_channels: ["whatsapp"],
      help_key: "ntf.loan.collection_reminder",
      deep_link: "/loans/{id}",
      templates: {
        email: { key: "loan.collection", locales: ["en"] },
        sms: { dlt_template_id: "1107161234567890123", header: "IBXLND" },
      },
    },
    {
      id: "loan.notice",
      category: "regulatory",
      mandatory: true,
      urgent: true,
      resend: "hold",
      default_channels: ["inapp", "email"],
      help_key: "ntf.loan.notice",
      deep_link: "/loans/{id}",
      templates: { email: { key: "loan.notice", locales: ["en"] } },
    },
    {
      id: "security.sign_in_code",
      category: "security",
      mandatory: true,
      urgent: true,
      bypass_quiet_hours: true,
      resend: "hold",
      default_channels: ["sms"],
      help_key: "ntf.security.sign_in_code",
      deep_link: "/sign-in",
      templates: { sms: { dlt_template_id: "1107161234567890999", header: "IBXLND" } },
    },
  ],
};

beforeAll(async () => {
  db = await startPostgres();
  expo = await startExpoStub();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B'), ('tnt_platform', 'LD', 'P') on conflict do nothing",
  );
  const outbox = new PgOutbox();
  const fieldCrypto = new FieldCrypto({ kms: fakeKms(), keyIdFor: localTenantKeyId });
  const settings = new SettingsService({
    store: new PgSettingsStore(),
    kernel: db.kernel,
    audit: db.audit,
    product: "LD",
    outbox,
  });
  pushStore = new PgPushTokenStore({ kernel: db.kernel, audit: db.audit, fieldCrypto });
  svc = new NotifyService({
    kernel: db.kernel,
    audit: db.audit,
    product: "LD",
    outbox,
    catalogue: new Catalogue([
      ...readCatalogueFiles([PLATFORM_CATALOGUE_PATH]),
      { file: "test.yaml", doc: product },
    ]),
    contacts: {
      async resolve(r, ch, at) {
        if (contactsDown) throw new Error("contacts down");
        // An account whose address only the platform knows (PR-LD-56).
        if (r.ref === "usr_sealed")
          return at?.tenantId === "tnt_a" && ch === "email"
            ? { address: new SealedAddress("sealed.person@example.test") }
            : null;
        const c = contacts[r.ref];
        const address = ch === "email" ? c?.email : c?.phone;
        return address ? { address } : null;
      },
    },
    channels: {
      email: { port: email, brand: "ld" },
      sms: { port: sms, senderId: "IBXLND", dltEntityId: "1101161234567890123" },
      push: {
        port: new ExpoPush({
          store: pushStore,
          dpaRef: "VAR-EXPO",
          baseUrl: expo.url,
          allowLoopbackHttp: true,
        }),
      },
    },
    flags: { isOn: async (k: string) => killed.has(k) },
    consentKey: CONSENT_KEY,
    settings,
    humanQueue: {
      raise: async (tx, item) => ({
        id: `ibx_${(await tx.query("select 1")).rowCount}${item.recordRef.slice(-4)}`,
      }),
    },
    onConsentChanged: async (_tx, d) => void consentEvents.push(d),
    now: () => now,
  });
});
afterAll(async () => {
  await expo?.close();
  await db?.end();
});

describe("@IPB-07-AT-22 digest-first and quiet hours", () => {
  it("a mention at 22:15 waits for the 08:30 digest; an approval request is sent at once", async () => {
    const m = await svc.send(admin, req("inbox.mention", ["usr_u"], "mention-0001"));
    expect(m.deliveries.map((d) => d.state)).toEqual(["digested", "digested"]);
    const due = await db.admin.query<{ send_after: Date }>(
      "select send_after from notify.delivery where notification_id = $1",
      [m.notificationId],
    );
    expect(due.rows.every((r) => r.send_after.toISOString() === "2026-10-27T03:00:00.000Z")).toBe(
      true,
    );
    const a = await svc.send(admin, req("approval.requested", ["usr_c"], "approval-0001"));
    expect(await states(a.notificationId)).toEqual({
      "usr_c:inapp": "delivered",
      "usr_c:email": "sent",
    });
    expect(sent.at(-1)).toMatchObject({
      to: ["checker.c@example.test"],
      template: "approval.requested",
    });
  });
  it("disabling every channel of a mandatory class is IPB-NTF-001", async () => {
    await expect(
      svc.setPreferences(user("usr_c"), "usr_c", {
        "approval.requested": { inapp: false, email: false },
      }),
    ).rejects.toMatchObject({ code: "IPB-NTF-001" });
    await svc.setPreferences(user("usr_u"), "usr_u", { "inbox.mention": { email: false } });
    const m = await svc.send(admin, req("inbox.mention", ["usr_u"], "mention-0002"));
    expect(m.deliveries.map((d) => d.channel)).toEqual(["inapp"]);
  });
  it("a channel that is switched off does not count as one that still reaches the person (PR-OH-22 (2))", async () => {
    const off = { "loan.notice": { inapp: false } };
    killed.add("kill.msg.email");
    try {
      await expect(svc.setPreferences(user("usr_u"), "usr_u", off)).rejects.toMatchObject({
        code: "IPB-NTF-001",
      });
    } finally {
      killed.delete("kill.msg.email");
    }
    await svc.setPreferences(user("usr_u"), "usr_u", off);
    await svc.setPreferences(user("usr_u"), "usr_u", { "inbox.mention": { email: false } });
  });
  it("the dispatcher sends one digest per recipient and channel", async () => {
    now = new Date("2026-10-27T03:01:00Z");
    const r = await svc.dispatchDue();
    expect(r.digests).toBeGreaterThanOrEqual(2);
    const ev = await db.admin.query<{ type: string }>(
      "select type from notify.outbox where type like '%NotificationDigestSent%'",
    );
    expect(ev.rowCount).toBeGreaterThanOrEqual(2);
    const left = await db.admin.query(
      "select 1 from notify.delivery where state = 'digested' and send_after <= now()",
    );
    expect(left.rowCount).toBe(0);
    expect((await svc.inapp(user("usr_u"), "usr_u")).some((x) => x.deepLink === "/inbox")).toBe(
      true,
    );
    // PR-FBX-1005 (b): the person opens the digest and reads what it carried; nobody else does.
    const digest = (await svc.inapp(user("usr_u"), "usr_u")).find((x) => x.deepLink === "/inbox")!;
    const entries = await svc.digestEntries(user("usr_u"), digest.id);
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(e.classId).toBe("inbox.mention");
      expect(e.title.length).toBeGreaterThan(0);
      expect(e.deepLink).toMatch(/^\//);
    }
    expect(new Set(entries.map((e) => e.notificationId)).size).toBe(entries.length);
    expect(await svc.digestEntries(user("usr_c"), digest.id)).toEqual([]);
    const own = (await svc.inapp(user("usr_u"), "usr_u")).find((x) => x.deepLink !== "/inbox");
    if (own) expect(await svc.digestEntries(user("usr_u"), own.id)).toEqual([]);
    await expect(svc.digestEntries(user("usr_u"), "x")).rejects.toThrow(RangeError);
    await expect(svc.digestEntries(svcCtxFor(), digest.id)).rejects.toMatchObject({
      code: "IPB-UX-011",
    });
    now = new Date("2026-10-26T16:45:00Z");
  });
});

describe("two workers and one queue (PR-OH-22 (4))", () => {
  const queued = async (key: string, cls = "loan.notice") => {
    const m = await svc.send(admin, req(cls, ["usr_u"], key));
    await db.admin.query(
      "update notify.delivery set state = 'queued', claimed_until = null where notification_id = $1",
      [m.notificationId],
    );
    await db.admin.query("delete from notify.inapp_message where notification_id = $1", [
      m.notificationId,
    ]);
    return m;
  };
  const rows = async (id: string) =>
    (await db.admin.query("select 1 from notify.inapp_message where notification_id = $1", [id]))
      .rowCount;

  it("deliver one message once, whichever worker takes it", async () => {
    const m = await queued("two-workers-1");
    const before = sent.length;
    const ids = m.deliveries.map((d) => d.deliveryId);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => ids.map((id) => svc.deliver(admin, id))).flat(),
    );
    expect(results.filter(Boolean)).toHaveLength(2);
    expect(await rows(m.notificationId)).toBe(1);
    expect(sent.length - before).toBe(1);
  });

  it("two dispatchers at once send each due message and each digest once", async () => {
    const m = await queued("two-workers-2");
    const before = sent.length;
    await Promise.all([svc.dispatchDue(), svc.dispatchDue(), svc.dispatchDue()]);
    expect(await rows(m.notificationId)).toBe(1);
    expect(sent.length - before).toBe(1);

    const d = await svc.send(admin, req("inbox.mention", ["usr_c"], "two-workers-digest"));
    await db.admin.query(
      "update notify.delivery set send_after = now() where notification_id = $1",
      [d.notificationId],
    );
    const digests = async () =>
      Number(
        (
          await db.admin.query<{ n: string }>(
            "select count(*) n from notify.notification where class_id = 'digest.daily'",
          )
        ).rows[0]?.n,
      );
    const had = await digests();
    await Promise.all([svc.dispatchDue(1), svc.dispatchDue(), svc.dispatchDue()]);
    expect((await digests()) - had).toBe(2); // one in-app, one email
  });

  it("a message whose worker stopped is taken again once its claim has run out", async () => {
    const m = await queued("two-workers-3");
    const id = m.deliveries.find((d) => d.channel === "inapp")!.deliveryId;
    const claim = (until: string) =>
      db.admin.query(
        `update notify.delivery set claimed_until = now() + interval '${until}' where id = $1`,
        [id],
      );
    await claim("5 minutes");
    expect(await svc.deliver(admin, id)).toBeNull();
    await claim("-1 second");
    expect(await svc.deliver(admin, id)).toBe("delivered");
    expect(await rows(m.notificationId)).toBe(1);
  });

  it("lets go of a message when delivery stops on an error, so the next run takes it", async () => {
    const m = await queued("two-workers-4");
    const id = m.deliveries.find((d) => d.channel === "email")!.deliveryId;
    contactsDown = true;
    try {
      await expect(svc.deliver(admin, id)).rejects.toThrow("contacts down");
    } finally {
      contactsDown = false;
    }
    expect(await svc.deliver(admin, id)).toBe("sent");
  });
});

describe("@IPB-02-AT-20 pattern: kill.msg.<channel> at NOTIFY", () => {
  it("a killed channel is refused before any I/O while the others still deliver", async () => {
    killed.add("kill.msg.email");
    const before = sent.length;
    const r = await svc.send(admin, req("security.login_alert", ["usr_u"], "login-0001"));
    expect(await states(r.notificationId)).toMatchObject({
      "usr_u:email": "killed",
      "usr_u:inapp": "delivered",
    });
    expect(sent.length).toBe(before);
    killed.delete("kill.msg.email");
  });
});

describe("@PL3-NTF-RESEND resend classes (owner, PL2-D-65)", () => {
  it("a safe class is resent once after an unknown outcome, on the same delivery row", async () => {
    emailMode = "unknown_once";
    const r = await svc.send(admin, req("security.mfa_changed", ["usr_u"], "mfa-0001"));
    const d = (await svc.deliveryStatus(admin, r.notificationId)).find(
      (x) => x.channel === "email",
    );
    expect(d).toMatchObject({ state: "sent", attempt: 2 });
    expect(sent.at(-1)?.key).toBe(`${d?.deliveryId}:2`);
  });
  it("a hold class is never resent automatically: held, an inbox task, then a person decides", async () => {
    emailMode = "unknown";
    const r = await svc.send(admin, req("breach.notice", ["usr_u"], "breach-0001"));
    const d = (await svc.deliveryStatus(admin, r.notificationId)).find(
      (x) => x.channel === "email",
    );
    expect(d).toMatchObject({ state: "held", attempt: 1 });
    const held = await db.admin.query<{ type: string }>(
      "select type from notify.outbox where type like '%NotificationHeld%'",
    );
    expect(held.rowCount).toBe(1);
    emailMode = "ok";
    expect(await svc.decideHeld(admin, d?.deliveryId as string, "resend")).toBe("sent");
    const ledger = await db.admin.query(
      "select 1 from audit.ledger where action = 'notify.delivery.resend' and actor_id = 'usr_admin'",
    );
    expect(ledger.rowCount).toBe(1);
  });
});

describe("@PL3-NTF-SUPPRESSION the platform suppression list (C-23)", () => {
  it("a hard bounce suppresses the address for every tenant; the list holds only keyed hashes", async () => {
    const first = await svc.send(admin, req("security.mfa_changed", ["usr_b"], "bounce-0001"));
    const msg = (await svc.deliveryStatus(admin, first.notificationId)).find(
      (x) => x.channel === "email",
    );
    const vendor = (
      await db.admin.query<{ vendor_ref: string }>(
        "select vendor_ref from notify.delivery where id = $1",
        [msg?.deliveryId],
      )
    ).rows[0]?.vendor_ref as string;
    await svc.handleEmailEvents(admin, "fake-email", [
      {
        vendorEventId: "e1",
        messageId: vendor,
        type: "bounced",
        recipient: "Bounce.B@example.test",
        at: new Date().toISOString(),
      },
    ]);
    expect(
      (await svc.deliveryStatus(admin, first.notificationId)).find((x) => x.channel === "email")
        ?.state,
    ).toBe("failed");
    for (const [ctx, key] of [
      [admin, "bounce-0002"],
      [withTenant("tnt_b", ["ORG_ADMIN"], { principal: { id: "usr_admin_b" } }), "bounce-0003"],
    ] as const) {
      const r = await svc.send(ctx, req("security.mfa_changed", ["usr_b"], key));
      expect(
        (await svc.deliveryStatus(ctx, r.notificationId)).find((x) => x.channel === "email")?.state,
      ).toBe("suppressed");
    }
    const rows = JSON.stringify((await db.admin.query("select * from notify.suppression")).rows);
    expect(rows).not.toMatch(/bounce\.b@/i);
    expect(rows).toContain("tnt_platform");
  });
  it("lifting a tenant entry is an R2 maker-checker request (A-08)", async () => {
    const { ApprovalsEngine } = await import("@infrabyx/tenancy");
    const engine = new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "LD" });
    svc.registerApprovals(engine);
    await svc.suppress(admin, {
      channel: "email",
      address: "user.u@example.test",
      reason: "manual",
      scope: "tenant",
      classScope: "all",
      source: "admin",
    });
    const [row] = (
      await db.admin.query<{ id: string }>(
        "select id from notify.suppression where tenant_id = 'tnt_a' and reason = 'manual'",
      )
    ).rows;
    const { approvalId } = await svc.requestLift(admin, engine, row?.id as string);
    const blocked = await svc.send(admin, req("security.mfa_changed", ["usr_u"], "lift-0001"));
    expect((await states(blocked.notificationId))["usr_u:email"]).toBe("suppressed");
    await engine.decide(
      withTenant("tnt_a", ["ORG_CHECKER"], { principal: { id: "usr_checker2" } }),
      approvalId,
      "approve",
    );
    const after = await svc.send(admin, req("security.mfa_changed", ["usr_u"], "lift-0002"));
    expect((await states(after.notificationId))["usr_u:email"]).toBe("sent");
  });
  it("only address facts are platform-wide", async () => {
    await expect(
      svc.suppress(admin, {
        channel: "email",
        address: "x@example.test",
        reason: "manual",
        scope: "platform",
        classScope: "all",
        source: "test",
      }),
    ).rejects.toMatchObject({ code: "IPB-UX-011" });
  });
});

describe("@PL3-NTF-CONSENT marketing consent (Ecosystem §6.39)", () => {
  beforeAll(() => void (now = new Date("2026-10-26T06:00:00Z")));
  it("default deny; a grant sends; one-click unsubscribe withdraws before the next send", async () => {
    const a = await svc.send(admin, req("mkt.offers", ["usr_m"], "offers-0001"));
    expect(await states(a.notificationId)).toEqual({ "usr_m:email": "suppressed" });
    await svc.setMarketingConsent(admin, {
      channel: "email",
      address: "marketing.m@example.test",
      purpose: "MARKETING_EMAIL",
      state: "GRANTED",
    });
    const b = await svc.send(admin, req("mkt.offers", ["usr_m"], "offers-0002"));
    expect(await states(b.notificationId)).toEqual({ "usr_m:email": "sent" });
    const token = await svc.issueUnsubscribeToken(admin, {
      recipientRef: "usr_m",
      channel: "email",
      purpose: "MARKETING_EMAIL",
    });
    const t0 = Date.now();
    await svc.unsubscribe(token);
    const c = await svc.send(admin, req("mkt.offers", ["usr_m"], "offers-0003"));
    expect(Date.now() - t0).toBeLessThan(60_000);
    expect(await states(c.notificationId)).toEqual({ "usr_m:email": "suppressed" });
    expect(consentEvents.at(-1)).toMatchObject({
      state: "WITHDRAWN",
      channel: "EMAIL_LINK",
      purpose: "MARKETING_EMAIL",
      // Every product with the group consent key makes the same hash of the address (PR-018).
      principal_hash: addressHash(CONSENT_KEY, "email", "marketing.m@example.test"),
      brand_pack_id: null,
    });
    expect(EcoMarketingConsentUpdated.safeParse(consentEvents.at(-1)).error).toBeUndefined();
    await expect(svc.unsubscribe(token)).rejects.toThrow(/not found/);
    expect(
      JSON.stringify((await db.admin.query("select * from notify.unsubscribe_token")).rows),
    ).not.toContain(token);
  });
});

describe("@PL3-NTF-NEVER-WHATSAPP collections and legal notices never use WhatsApp", () => {
  beforeAll(() => void (now = new Date("2026-10-26T06:00:00Z")));
  it("the lint refuses a collection class without whatsapp under never_channels", () => {
    const bad = { ...product, classes: [{ ...product.classes[1], never_channels: [] }] };
    expect(lintCatalogues([{ file: "bad.yaml", doc: bad }]).map((f) => f.message)).toContainEqual(
      expect.stringMatching(/never_channels/),
    );
    expect(lintCatalogues(readCatalogueFiles([PLATFORM_CATALOGUE_PATH]))).toEqual([]);
  });
  it("org routing cannot add WhatsApp to a collection reminder", async () => {
    await db.admin.query(
      `insert into config.setting_value (id, key, tier, scope_id, tenant_id, value, updated_by)
       values ('set_01M5XQT0PRXMKBEGFFSHNHTA61', 'ntf.org.routing', 'TENANT', 'tnt_a', 'tnt_a', '{"loan.collection_reminder": ["whatsapp", "sms"]}'::jsonb, 'usr_admin')`,
    );
    const r = await svc.send(admin, req("loan.collection_reminder", ["usr_u"], "collect-0001"));
    expect(r.deliveries.map((d) => d.channel)).toEqual(["sms"]);
    expect(smsSent.at(-1)).toBe("1107161234567890123");
  });
});

describe("PR-UDF-088 an SMS value DLT would not take is refused, never cut (R1-D-296)", () => {
  beforeAll(() => void (now = new Date("2026-10-26T06:00:00Z")));
  const long = "Grievance officer: A. Rao, 080"; // 30 characters: sent whole
  it("sends a value of exactly 30 characters unchanged", async () => {
    expect(long).toHaveLength(30);
    await svc.send(
      admin,
      req("loan.collection_reminder", ["usr_u"], "sms-088-0001", { vars: { id: long } }),
    );
    expect(smsVars.at(-1)).toEqual([long]);
  });
  it("refuses a longer value at the request: nothing is written or sent", async () => {
    const before = smsVars.length;
    await expect(
      svc.send(
        admin,
        req("loan.collection_reminder", ["usr_u"], "sms-088-0002", { vars: { id: `${long}0` } }),
      ),
    ).rejects.toMatchObject({
      code: "IPB-NTF-008",
      meta: { reason: "sms_var_too_long", variable: "id", length: 31, max: 30 },
    });
    expect(smsVars.length).toBe(before);
    const n = await db.admin.query(
      "select 1 from notify.notification where idempotency_key = 'sms-088-0002'",
    );
    expect(n.rowCount).toBe(0);
  });
  it("refuses it in a preview too", async () => {
    await expect(
      svc.previewTemplate(admin, "loan.collection_reminder", "sms", null, { id: `${long}0` }),
    ).rejects.toMatchObject({ code: "IPB-NTF-008" });
  });
});

describe("push through NOTIFY with sealed device tokens", () => {
  it("registers a token sealed at rest and delivers title and deep link only", async () => {
    const push = new ExpoPush({
      store: pushStore,
      dpaRef: "VAR-EXPO",
      baseUrl: expo.url,
      allowLoopbackHttp: true,
    });
    const token = "ExponentPushToken[notifytest0123456789]";
    await notifyContext.run(user("usr_u"), () => push.register(token, "android", "usr_u"));
    const raw = JSON.stringify(
      (await db.admin.query("select token_enc::text, token_digest from notify.device_token")).rows,
    );
    expect(raw).not.toContain("notifytest0123456789");
    const r = await svc.send(admin, req("security.login_alert", ["usr_u"], "login-push-0001"));
    expect((await states(r.notificationId))["usr_u:push"]).toBe("sent");
    expect(expo.sent.at(-1)).toMatchObject({ to: token, data: { deep_link: "/x/x1" } });
  });
});

describe("idempotency, errors, reports and the approval notifier", () => {
  it("the same idempotency key returns the same notification and sends nothing again", async () => {
    const a = await svc.send(admin, req("approval.requested", ["usr_c"], "approval-0001"));
    expect(a.deliveries).toHaveLength(2);
    const n = await db.admin.query(
      "select 1 from notify.notification where idempotency_key = 'approval-0001'",
    );
    expect(n.rowCount).toBe(1);
  });
  it("an unknown class is IPB-NTF-002", async () => {
    await expect(
      svc.send(admin, req("no.such_class", ["usr_u"], "nope-0001")),
    ).rejects.toMatchObject({ code: "IPB-NTF-002" });
  });
  it("delivery reports move a delivery to delivered", async () => {
    const r = await svc.send(admin, req("security.mfa_changed", ["usr_c"], "mfa-0002"));
    const d = (await svc.deliveryStatus(admin, r.notificationId)).find(
      (x) => x.channel === "email",
    );
    const vendor = (
      await db.admin.query<{ vendor_ref: string }>(
        "select vendor_ref from notify.delivery where id = $1",
        [d?.deliveryId],
      )
    ).rows[0]?.vendor_ref as string;
    await svc.handleEmailEvents(admin, "fake-email", [
      { vendorEventId: "e2", messageId: vendor, type: "delivered", at: new Date().toISOString() },
    ]);
    expect(
      (await svc.deliveryStatus(admin, r.notificationId)).find((x) => x.channel === "email")?.state,
    ).toBe("delivered");
  });
  it("the approval notifier records reminders in the caller's transaction for the dispatcher", async () => {
    const notifier = notifyApprovalNotifier(svc, async () => ["usr_c", "usr_maker"]);
    await db.kernel.mutate(admin, (tx) =>
      notifier.reminder(
        tx,
        { id: "apr_01M5XQT0PRXMKBEGFFSHNHTA61", action: "loans.sanction", makerId: "usr_maker" },
        ["ORG_CHECKER"],
      ),
    );
    const n = await db.admin.query<{ id: string }>(
      "select id from notify.notification where idempotency_key = 'approval.reminder:apr_01M5XQT0PRXMKBEGFFSHNHTA61'",
    );
    const ds = await svc.deliveryStatus(admin, n.rows[0]?.id as string);
    expect(ds.map((d) => `${d.recipient}:${d.state}`).sort()).toEqual([
      "usr_c:queued",
      "usr_c:queued",
    ]);
    await svc.dispatchDue();
    expect(
      (await svc.deliveryStatus(admin, n.rows[0]?.id as string)).map((d) => d.state).sort(),
    ).toEqual(["delivered", "sent"]);
  });
  it("approval.decided goes to the maker alone", async () => {
    const notifier = notifyApprovalNotifier(svc, async () => []);
    const r = { id: "apr_01M5XQT0PRXMKBEGFFSHNHTA62", action: "loans.sanction", makerId: "usr_dm" };
    const checker = withTenant("tnt_a", ["ORG_CHECKER"], { principal: { id: "usr_ck" } });
    await db.kernel.mutate(checker, (tx) => notifier.decided(tx, r, "returned"));
    await expect(
      db.kernel.mutate(checker, (tx) => notifier.decided(tx, r, "lost" as "approved")),
    ).rejects.toThrow(RangeError);
    const n = await db.admin.query<{ idempotency_key: string; recipients: string }>(
      `select n.idempotency_key, string_agg(distinct d.recipient_ref, ',') as recipients
         from notify.notification n join notify.delivery d on d.notification_id = n.id
        where n.class_id = 'approval.decided' group by n.idempotency_key`,
    );
    expect(n.rows).toEqual([
      {
        idempotency_key: "approval.decided:apr_01M5XQT0PRXMKBEGFFSHNHTA62:returned",
        recipients: "usr_dm",
      },
    ]);
  });
  it("settings.change_scheduled and change_effective reach the maker, checker and owner function", async () => {
    now = new Date("2026-10-27T06:00:00Z"); // 11:30 IST: outside quiet hours, no digest wait
    const notifier = notifySettingsNotifier(svc, async (_ctx, fn) =>
      fn === "FN:CCO" ? ["usr_cco", "usr_sm"] : [],
    );
    const v = {
      versionId: "stv_01M5XQT0PRXMKBEGFFSHNHTA64",
      key: "fbx.loan.penal_rate",
      effectiveFrom: "2027-01-01T00:00:00.000Z",
      makerId: "usr_sm",
      decidedBy: "usr_sc",
      owner: "FN:CCO",
    };
    await db.kernel.mutate(user("usr_sc"), (tx) => notifier.scheduled(tx, v));
    const svcCtx = withTenant("tnt_a", ["SVC_CONFIG"], {
      principal: { id: "svc_config", type: "service" },
    });
    await db.kernel.mutate(svcCtx, (tx) => notifier.effective(tx, { ...v, decidedBy: null }));
    const n = await db.admin.query<{ class_id: string; recipients: string }>(
      `select n.class_id, string_agg(distinct d.recipient_ref, ',' order by d.recipient_ref) as recipients
         from notify.notification n join notify.delivery d on d.notification_id = n.id
        where n.class_id like 'settings.change_%' group by n.class_id order by n.class_id`,
    );
    expect(n.rows).toEqual([
      { class_id: "settings.change_effective", recipients: "usr_cco,usr_sm" },
      { class_id: "settings.change_scheduled", recipients: "usr_sc,usr_sm" },
    ]);
  });
  it("unreadCount, markRead and markAllRead touch the caller's own messages only", async () => {
    now = new Date("2026-10-27T06:00:00Z");
    const decided = notifyApprovalNotifier(svc, async () => []);
    const checker = withTenant("tnt_a", ["ORG_CHECKER"], { principal: { id: "usr_ck" } });
    for (const [id, maker] of [
      ["apr_01M5XQT0PRXMKBEGFFSHNHTA65", "usr_sm"],
      ["apr_01M5XQT0PRXMKBEGFFSHNHTA66", "usr_sm"],
      ["apr_01M5XQT0PRXMKBEGFFSHNHTA67", "usr_cco"],
    ] as const)
      await db.kernel.mutate(checker, (tx) =>
        decided.decided(tx, { id, action: "loans.sanction", makerId: maker }, "approved"),
      );
    await svc.dispatchDue();
    const me = user("usr_sm");
    const other = user("usr_cco");
    const mine = await svc.inapp(me, "usr_sm");
    const unread = mine.filter((m) => !m.readAt);
    expect(unread.length).toBeGreaterThanOrEqual(2);
    expect(await svc.unreadCount(me)).toBe(unread.length);
    const otherBefore = await svc.unreadCount(other);
    const theirs = (await svc.inapp(other, "usr_cco")).map((m) => m.id);
    expect(otherBefore).toBeGreaterThanOrEqual(1);
    // Another person's id is left alone.
    expect(await svc.markRead(me, [unread[0]!.id, ...theirs])).toBe(1);
    expect(await svc.markRead(me, [unread[0]!.id])).toBe(0);
    expect(await svc.unreadCount(me)).toBe(unread.length - 1);
    expect(await svc.unreadCount(other)).toBe(otherBefore);
    expect(await svc.markAllRead(me)).toBe(unread.length - 1);
    expect(await svc.unreadCount(me)).toBe(0);
    expect(await svc.unreadCount(other)).toBe(otherBefore);
    const led = await db.admin.query<{ n: string }>(
      "select count(*)::text as n from audit.ledger where action = 'notify.inapp.read' and tenant_id = 'tnt_a'",
    );
    expect(Number(led.rows[0]?.n)).toBe(2);
    await expect(svc.markRead(me, [])).rejects.toThrow(RangeError);
    await expect(svc.markRead(me, ["inm_nope"])).rejects.toThrow(RangeError);
    await expect(svc.unreadCount(svcCtxFor())).rejects.toMatchObject({ code: "IPB-UX-011" });
    // Another tenant sees none of them.
    expect(await svc.unreadCount(user("usr_sm", "tnt_b"))).toBe(0);
    now = new Date("2026-10-26T16:45:00Z");
  });
  it("verifySenderDomain reads SPF, DKIM and DMARC from the EMAIL adapter", async () => {
    expect(await svc.verifySenderDomain("ld", "example.test")).toEqual({
      domain: "example.test",
      spf: true,
      dkim: true,
      dmarc: false,
    });
  });
  it("@NN-45 every write is ledgered and no address reaches the ledger", async () => {
    const ledger = JSON.stringify((await db.admin.query("select * from audit.ledger")).rows);
    for (const a of [
      "notify.notification.create",
      "notify.delivery.sent",
      "notify.delivery.held",
      "notify.suppression.add",
      "notify.consent.set",
      "notify.unsubscribe.use",
    ])
      expect(ledger, a).toContain(a);
    expect(ledger).not.toMatch(/@example\.test/);
    expect(ledger).not.toContain("+9198");
  });
});

describe("@IPB-02-23 one-time sign-in codes through NOTIFY (R1-D-19)", () => {
  const CODE_TOKEN = /(?<![0-9A-Za-z])493817(?![0-9A-Za-z])/;
  const ctx = withTenant("tnt_a", ["SVC_IDENTITY"], { principal: { id: "svc_identity" } });
  const sender = () =>
    notifyOtpSender({ notify: svc, classes: { sms: "security.sign_in_code" }, context: () => ctx });
  const msg = (key: string, over: Record<string, unknown> = {}) => ({
    tenantId: "tnt_a",
    userId: "kc-user-1",
    channel: "sms" as const,
    to: "+919800000077",
    code: "493817",
    expiresAt: new Date(now.getTime() + 300_000),
    idempotencyKey: key,
    ...over,
  });

  it("a login notice goes to the address given and stores only the masked login (PR-EQ-013)", async () => {
    expect(sender().notice).toBeUndefined();
    const s = notifyOtpSender({
      notify: svc,
      classes: {},
      noticeClasses: { sms: "security.sign_in_code" },
      context: () => ctx,
    });
    const m = {
      tenantId: "tnt_a",
      userId: "kc-user-1",
      event: "login_linked" as const,
      to: "+919800000078",
      hint: "•••• 0042",
    };
    await s.notice!({ ...m, channel: "sms", idempotencyKey: "notice-key-0001" });
    const rows = await db.admin.query<{ j: string }>(
      `select row_to_json(n)::text || row_to_json(d)::text as j from notify.notification n
         join notify.delivery d on d.notification_id = n.id where n.idempotency_key = 'notice-key-0001'`,
    );
    expect(rows.rows[0]!.j).toContain("login_linked");
    expect(rows.rows[0]!.j).not.toContain("9800000078");
    await expect(
      s.notice!({ ...m, channel: "email", idempotencyKey: "notice-key-0002" }),
    ).rejects.toMatchObject({ code: "IPB-NTF-003" });
  });

  it("a notice about second factors goes out on its own class, with the event and the time (R1-D-636)", async () => {
    expect(sender().factorNotice).toBeUndefined();
    const s = notifyOtpSender({
      notify: svc,
      classes: {},
      factorNoticeClasses: { sms: "security.sign_in_code" },
      context: () => ctx,
    });
    expect(s.notice).toBeUndefined();
    const m = { tenantId: "tnt_a", userId: "kc-user-1", to: "+919800000079" };
    await s.factorNotice!({
      ...m,
      event: "factor_reset_confirmed",
      opensAt: new Date("2026-12-26T10:00:00Z"),
      channel: "sms",
      idempotencyKey: "factor-key-0001",
    });
    const rows = await db.admin.query<{ j: string }>(
      `select row_to_json(n)::text || row_to_json(d)::text as j from notify.notification n
         join notify.delivery d on d.notification_id = n.id where n.idempotency_key = 'factor-key-0001'`,
    );
    expect(rows.rows[0]!.j).toContain("factor_reset_confirmed");
    expect(rows.rows[0]!.j).toContain("2026-12-26T10:00:00.000Z");
    expect(rows.rows[0]!.j).not.toContain("9800000079");
    await expect(
      s.factorNotice!({
        ...m,
        event: "factor_added",
        channel: "email",
        idempotencyKey: "factor-key-0002",
      }),
    ).rejects.toMatchObject({ code: "IPB-NTF-003" });
  });

  it("a code of another purpose goes out only on a class of its own (PR-EQ-012)", async () => {
    const before = smsVars.length;
    await expect(
      sender().send({ ...msg("otp-key-0100"), purpose: "contact" }),
    ).rejects.toMatchObject({ code: "IPB-NTF-003", meta: { purpose: "contact" } });
    expect(smsVars).toHaveLength(before);
    await notifyOtpSender({
      notify: svc,
      classes: {},
      purposeClasses: { contact: { sms: "security.sign_in_code" } },
      recipientRef: (m) => `usr:${m.userId}`,
      context: () => ctx,
    }).send({ ...msg("otp-key-0101"), purpose: "contact" });
    const rows = await db.admin.query<{ recipient_ref: string }>(
      `select d.recipient_ref from notify.notification n
         join notify.delivery d on d.notification_id = n.id where n.idempotency_key = 'otp-key-0101'`,
    );
    expect(rows.rows).toEqual([{ recipient_ref: "usr:kc-user-1" }]);
  });

  it("sends the code at once, records the delivery, and stores neither the code nor the address", async () => {
    await sender().send(msg("otp-key-0001"));
    expect(smsVars.at(-1)).toEqual(["493817", "5"]);
    const rows = await db.admin.query<{ vars: unknown; recipient_ref: string; state: string }>(
      `select n.vars, d.recipient_ref, d.state from notify.notification n
         join notify.delivery d on d.notification_id = n.id where n.idempotency_key = 'otp-key-0001'`,
    );
    expect(rows.rows).toEqual([
      {
        vars: { code: "[redacted]", expires_minutes: 5 },
        recipient_ref: "cus:kc-user-1",
        state: "sent",
      },
    ]);
    const dump = JSON.stringify(
      (
        await db.admin.query(
          "select * from notify.notification n join notify.delivery d on d.notification_id = n.id",
        )
      ).rows,
    );
    // As a whole token: a hash or ULID in the rows may hold these six digits by chance.
    expect(dump).not.toMatch(CODE_TOKEN);
    expect(dump).not.toContain("+919800000077");
    const ledger = JSON.stringify((await db.admin.query("select * from audit.ledger")).rows);
    expect(ledger).not.toMatch(CODE_TOKEN);
    // The same key is the same message: nothing is sent again.
    const before = smsVars.length;
    await sender().send(msg("otp-key-0001"));
    expect(smsVars.length).toBe(before);
  });

  it("never sends the stored placeholder when the sender stopped before the code went out", async () => {
    await sender().send(msg("otp-key-0005"));
    const left = await db.admin.query<{ id: string }>(
      `update notify.delivery d set state = 'queued', claimed_until = now() - interval '1 minute'
         from notify.notification n
        where n.id = d.notification_id and n.idempotency_key = 'otp-key-0005' returning d.id`,
    );
    const before = smsVars.length;
    expect(await svc.deliver(ctx, left.rows[0]!.id)).toBe("failed");
    expect(smsVars.length).toBe(before);
    const row = await db.admin.query<{ last_error_code: string }>(
      "select last_error_code from notify.delivery where id = $1",
      [left.rows[0]!.id],
    );
    expect(row.rows[0]!.last_error_code).toBe("code_lost");
  });

  it("refuses a channel without a class, a non-security class and a killed channel", async () => {
    await expect(sender().send(msg("otp-key-0002", { channel: "email" }))).rejects.toMatchObject({
      code: "IPB-NTF-003",
    });
    await expect(
      svc.sendOneTimeCode(ctx, {
        class: "loan.collection_reminder",
        recipientRef: "cus:x",
        channel: "sms",
        address: "+919800000077",
        code: "111111",
        expiresAt: now,
        idempotencyKey: "otp-key-0003",
      }),
    ).rejects.toMatchObject({ code: "IPB-NTF-003" });
    killed.add("kill.msg.sms");
    try {
      await expect(sender().send(msg("otp-key-0004"))).rejects.toMatchObject({
        code: "IPB-NTF-004",
      });
    } finally {
      killed.delete("kill.msg.sms");
    }
  });
});

describe("a choice that cannot be read opens no channel (R1-D-631)", () => {
  beforeAll(() => void (now = new Date("2026-10-28T06:00:00Z")));
  /** Stored, but not of the key's kind, so the settings leave it out. */
  const bad = async (key: string, tier: "TENANT" | "USER", id: string, tenantId = "tnt_b") => {
    await db.admin.query(
      `insert into config.setting_value (id, key, tier, scope_id, tenant_id, value, updated_by)
       values ($1, $2, $3, $4, $5, '7'::jsonb, 'usr_x')`,
      [
        `set_01M5XQT0PRXMKBEGFFSHNHTB${id}`,
        key,
        tier,
        tier === "USER" ? "usr_m" : tenantId,
        tenantId,
      ],
    );
  };
  const clear = () => db.admin.query("delete from config.setting_value where tenant_id = 'tnt_b'");
  const adminB = withTenant("tnt_b", ["ORG_ADMIN"], { principal: { id: "usr_admin_b" } });
  let n = 0;
  const channels = async (cls: string) =>
    (
      await svc.send(adminB, req(cls, ["usr_m"], `unread-${String(++n).padStart(4, "0")}`))
    ).deliveries
      .map((d) => d.channel)
      .sort();

  it("the person's own choices, their quiet hours, the organisation's routing", async () => {
    expect(await channels("inbox.mention")).toEqual(["email", "inapp"]);
    for (const [key, tier] of [
      ["ntf.user.channels", "USER"],
      ["ntf.quiet_hours", "USER"],
      ["ntf.org.routing", "TENANT"],
    ] as const) {
      await bad(key, tier, "11");
      expect([key, await channels("inbox.mention")]).toEqual([key, ["inapp"]]);
      // What must arrive still does, by the catalogue's own channels.
      expect(await channels("loan.notice")).toEqual(["email", "inapp"]);
      // Preferences are not saved while the organisation's rule for them is unknown.
      if (key === "ntf.org.routing")
        await expect(
          svc.setPreferences(user("usr_m", "tnt_b"), "usr_m", {
            "inbox.mention": { email: false },
          }),
        ).rejects.toMatchObject({ code: "IPB-UX-016" });
      // Marketing has no in-app: refused, and it may be tried again.
      await expect(channels("mkt.offers")).rejects.toMatchObject({ code: "IPB-UX-016" });
      await clear();
    }
  });

  it("the organisation's quiet hours are not passed over", async () => {
    now = new Date("2026-10-28T18:00:00Z"); // 23:30 IST
    const after = async (key: string) => {
      const r = await svc.send(adminB, req("security.sign_in_code", ["usr_m"], key));
      const d = await db.admin.query<{ send_after: Date }>(
        "select send_after from notify.delivery where notification_id = $1",
        [r.notificationId],
      );
      return d.rows[0]!.send_after.getTime() - now.getTime();
    };
    expect(await after("unread-bypass-1")).toBe(0);
    await bad("ntf.org.allow_quiet_hours_bypass", "TENANT", "12");
    expect(await after("unread-bypass-2")).toBeGreaterThan(3_600_000);
    await clear();
  });
});

describe("PR-LD-56 an address that the product does not know", () => {
  it("reaches the channel, and no table of the platform", async () => {
    const r = await svc.send(admin, req("approval.requested", ["usr_sealed"], "sealed-0001"));
    expect(await states(r.notificationId)).toMatchObject({ "usr_sealed:email": "sent" });
    expect(sent.at(-1)).toMatchObject({ to: ["sealed.person@example.test"] });
    const { rows } = await db.admin.query<{ s: string; t: string }>(
      "select table_schema as s, table_name as t from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')",
    );
    expect(rows.length).toBeGreaterThan(5);
    for (const { s, t } of rows) {
      const hit = await db.admin.query(
        `select 1 from "${s}"."${t}" x where x::text ilike '%sealed.person%' limit 1`,
      );
      expect([`${s}.${t}`, hit.rowCount]).toEqual([`${s}.${t}`, 0]);
    }
    // In another tenant the same id finds nobody.
    const other = withTenant("tnt_b", ["ORG_ADMIN"], { principal: { id: "usr_admin_b" } });
    const o = await svc.send(other, req("approval.requested", ["usr_sealed"], "sealed-0002"));
    const row = await db.admin.query<{ state: string; error: string }>(
      "select state, last_error_code as error from notify.delivery where notification_id = $1 and channel = 'email'",
      [o.notificationId],
    );
    expect(row.rows).toEqual([{ state: "failed", error: "no_address" }]);
  });
});
