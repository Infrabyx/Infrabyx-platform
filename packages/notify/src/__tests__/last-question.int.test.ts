// Equator PR-EQ-1011 (R1-D-793): the question before a delivery leaves, a send on one named channel, the
// legal review of a text and the registration of SMS and WhatsApp texts. PostgreSQL, RLS on.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { SmsPort, EmailPort } from "@infrabyx/contracts/ports";
import { SecretKey } from "@infrabyx/crypto";
import { ApprovalsEngine } from "@infrabyx/tenancy";
import { platformContext, startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { Catalogue, PLATFORM_CATALOGUE_PATH, readCatalogueFiles } from "../catalogue.js";
import { NotifyService, type DeliveryQuestion, type NotifyServiceOptions } from "../service.js";
import { TemplateRegistrations } from "../template-registration.js";
import { TenantTemplateStore } from "../template-store.js";

let db: TestDatabase;
const CLASS = "case.hearing_reminder";
const ALERT = "case.sign_in_alert";
const sent: string[] = [];
const port = (name: "email" | "sms") => ({
  descriptor: {
    port: name.toUpperCase(),
    adapter: `fake-${name}`,
    residency: "IN",
    maxDataClass: "INTERNAL",
    capabilities: { content: "native" },
  },
  health: async () => ({ status: "up", latency_ms: 0, checked_at: new Date().toISOString() }),
  send: async (m: { templateId?: string }) => {
    sent.push(`${name}:${m.templateId ?? ""}`);
    return { messageId: `${name}-${sent.length}` };
  },
});
const cls = (id: string, category: string) => ({
  id,
  category,
  urgent: true,
  bypass_quiet_hours: true,
  resend: "safe",
  default_channels: ["email"],
  help_key: `hlp.${id}`,
  deep_link: "/cases/{id}",
  variables: ["name", "date"],
  templates: {
    email: { key: id, locales: ["en"] },
    sms: { dlt_template_id: "1107160000000000001", header: "IBXPLT", vars: ["name", "date"] },
  },
});
const catalogue = new Catalogue([
  ...readCatalogueFiles([PLATFORM_CATALOGUE_PATH]),
  {
    file: "test.yaml",
    doc: {
      catalogue: "test",
      version: 1,
      classes: [cls(CLASS, "transactional"), cls(ALERT, "security")],
    },
  },
]);
const T = "tnt_a";
const as = (id: string, ...roles: string[]): KernelContext =>
  withTenant(T, roles, { principal: { id } });
const maker = as("usr_maker", "ORG_MAKER");
const lawyer = as("usr_lawyer", "ORG_LEGAL");
const checker = as("usr_checker", "ORG_CHECKER");
const other = withTenant("tnt_b", ["ORG_OWNER", "ORG_LEGAL"], { principal: { id: "usr_b" } });
let settings: Record<string, unknown> = {};
const service = (o: Partial<NotifyServiceOptions> = {}) =>
  new NotifyService({
    kernel: db.kernel,
    audit: db.audit,
    product: "EQ",
    catalogue,
    contacts: {
      resolve: async (_r, ch) => ({
        address: ch === "email" ? "party@example.test" : "+919800000077",
      }),
    },
    channels: {
      email: { port: port("email") as unknown as EmailPort, brand: "eq" },
      sms: {
        port: port("sms") as unknown as SmsPort,
        senderId: "IBXPLT",
        dltEntityId: "1101160000000000000",
      },
    },
    flags: { isOn: async () => false },
    settings: { get: async (_c: KernelContext, key: string) => settings[key] } as never,
    consentKey: new SecretKey("consent:test", "hmac-sha-256", new Uint8Array(32).fill(7)),
    deferDelivery: true,
    ...o,
  });
let n = 0;
const send = (s: NotifyService, more: Record<string, unknown> = {}) =>
  s.send(as("usr_sender", "ORG_MEMBER"), {
    class: CLASS,
    to: [{ ref: "usr_party" }],
    vars: { name: "Asha", date: "3 Dec", id: "c1" },
    deepLink: "/cases/c1",
    idempotencyKey: `eq1011-${++n}-x`,
    ...more,
  });
const states = async (s: NotifyService, id: string) =>
  (await s.deliveryStatus(as("usr_admin", "ORG_ADMIN"), id)).map(
    (d) => `${d.channel}:${d.state}${d.lastErrorCode ? `:${d.lastErrorCode}` : ""}`,
  );
const failure = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; name: string }) => e.code ?? e.name,
  );

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'EQ', 'A'), ('tnt_b', 'EQ', 'B') on conflict do nothing",
  );
});
afterAll(async () => db?.end());
beforeEach(() => {
  sent.length = 0;
  settings = {};
});

describe("may this still go? (PR-EQ-1011 (1))", () => {
  it("is asked when the delivery leaves, and a no settles it with the product's code", async () => {
    const asked: DeliveryQuestion[] = [];
    let open = true;
    const s = service({
      mayDeliver: async (ctx, d) => {
        expect(ctx.tenantId).toBe(T);
        asked.push(d);
        return open || { refused: "case_closed" };
      },
    });
    const a = await send(s);
    expect(asked).toHaveLength(0);
    await s.dispatchDue();
    expect(asked).toEqual([
      expect.objectContaining({
        class: CLASS,
        channel: "email",
        recipientRef: "usr_party",
        notificationId: a.notificationId,
        vars: { name: "Asha", date: "3 Dec", id: "c1" },
      }),
    ]);
    expect(await states(s, a.notificationId)).toEqual(["email:sent"]);
    const b = await send(s);
    open = false;
    await s.dispatchDue();
    expect(await states(s, b.notificationId)).toEqual(["email:suppressed:case_closed"]);
    expect(sent).toEqual(["email:"]);
  });

  it("anything that is not a plain yes is a no; a code that is no code is not kept", async () => {
    const s = service({ mayDeliver: async () => ({ refused: "Asha has closed it" }) });
    const a = await send(s);
    const odd = service({ mayDeliver: async () => undefined as never });
    await s.dispatchDue();
    const b = await send(odd);
    await odd.dispatchDue();
    expect(await states(s, a.notificationId)).toEqual(["email:suppressed:refused_by_product"]);
    expect(await states(s, b.notificationId)).toEqual(["email:suppressed:refused_by_product"]);
    expect(sent).toEqual([]);
  });

  it("an error sends nothing, waits, and does not hold up the others", async () => {
    let down = "";
    const s = service({
      mayDeliver: async (_c, d) => {
        if (d.notificationId === down) throw new Error("down");
        return true;
      },
    });
    const a = await send(s);
    down = a.notificationId;
    const b = await send(s);
    expect((await s.dispatchDue()).delivered).toBe(1);
    expect(await states(s, a.notificationId)).toEqual(["email:queued"]);
    expect(await states(s, b.notificationId)).toEqual(["email:sent"]);
    down = "";
    // Not before its wait is over.
    expect((await s.dispatchDue()).delivered).toBe(0);
    await db.admin.query(
      "update notify.delivery set send_after = now() - interval '1 second' where notification_id = $1",
      [a.notificationId],
    );
    await s.dispatchDue();
    expect(await states(s, a.notificationId)).toEqual(["email:sent"]);
  });

  it("a security message is never held back by the product", async () => {
    const s = service({ mayDeliver: async () => ({ refused: "no" }) });
    const a = await send(s, { class: ALERT });
    await s.dispatchDue();
    expect(await states(s, a.notificationId)).toEqual(["email:sent"]);
  });
});

describe("one named channel (PR-EQ-1011 (2))", () => {
  it("goes on that channel alone, though it is no default of the class", async () => {
    const s = service();
    const a = await send(s, { channel: "sms" });
    await s.dispatchDue();
    expect(await states(s, a.notificationId)).toEqual(["sms:sent"]);
    expect(sent).toEqual(["sms:1107160000000000001"]);
  });

  it("only narrows: no template, the routing and the person's own choice refuse it", async () => {
    const s = service();
    expect(await failure(send(s, { channel: "whatsapp" }))).toBe("IPB-NTF-003");
    settings = { "ntf.org.routing": { [CLASS]: ["email"] } };
    expect(await failure(send(s, { channel: "sms" }))).toBe("IPB-NTF-003");
    settings = { "ntf.user.channels": { [CLASS]: { sms: false } } };
    expect(await failure(send(s, { channel: "sms" }))).toBe("IPB-NTF-003");
    expect((await send(s, { channel: "email" })).deliveries).toHaveLength(1);
  });
});

describe("legal review and registration (PR-EQ-1011 (3))", () => {
  const review = {
    roles: ["ORG_LEGAL"],
    needed: async (_c: KernelContext, t: { locale: string }) => t.locale === "hi",
  };
  const text = {
    subject: "Hearing on {{date}}",
    text: "Dear {{name}}, your hearing is on {{date}}.",
  };

  it("a version in a language that needs a review is approved only after it is cleared", async () => {
    const engine = new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "EQ" });
    const store = new TenantTemplateStore({
      kernel: db.kernel,
      audit: db.audit,
      catalogue,
      review,
    });
    store.registerApprovals(engine);
    const raise = (locale: string) =>
      store.requestChange(maker, engine, { class: CLASS, channel: "email", locale, ...text });
    const en = await raise("en");
    await engine.decide(checker, en.approvalId, "approve");
    const hi = await raise("hi");
    expect(await failure(engine.decide(checker, hi.approvalId, "approve"))).not.toBeNull();
    expect((await store.get(maker, hi.templateId)).state).toBe("proposed");
    expect(await failure(store.review(checker, hi.templateId, { outcome: "clear" }))).toBe(
      "IPB-UX-011",
    );
    const both = as("usr_maker", "ORG_MAKER", "ORG_LEGAL");
    expect(await failure(store.review(both, hi.templateId, { outcome: "clear" }))).toBe(
      "IPB-SEC-007",
    );
    expect(await failure(store.review(other, hi.templateId, { outcome: "clear" }))).not.toBeNull();
    expect(await failure(store.review(lawyer, hi.templateId, { outcome: "object" }))).toBe(
      "RangeError",
    );
    await store.review(lawyer, hi.templateId, { outcome: "clear" });
    await store.review(lawyer, hi.templateId, { outcome: "object", note: "Name the forum." });
    // The last review counts.
    expect(await failure(engine.decide(checker, hi.approvalId, "approve"))).not.toBeNull();
    await store.review(lawyer, hi.templateId, { outcome: "clear" });
    await engine.decide(checker, hi.approvalId, "approve");
    expect((await store.get(maker, hi.templateId)).state).toBe("active");
    expect((await store.reviews(maker, hi.templateId)).map((r) => r.outcome)).toEqual([
      "clear",
      "object",
      "clear",
    ]);
    expect(await store.reviews(other, hi.templateId)).toEqual([]);
  });

  it("a text goes from draft to registered, is used, and stops when it is withdrawn", async () => {
    const reg = new TemplateRegistrations({ kernel: db.kernel, audit: db.audit, review });
    const engine = new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "EQ" });
    const store = new TenantTemplateStore({
      kernel: db.kernel,
      audit: db.audit,
      catalogue,
      registry: reg.registry,
    });
    store.registerApprovals(engine);
    const ids = {
      channel: "sms" as const,
      dltTemplateId: "1107160000000000088",
      senderId: "EQUATR",
      dltEntityId: "1101160000000000088",
    };
    const { registrationId } = await reg.draft(maker, {
      channel: "sms",
      locale: "hi",
      label: "Hearing reminder",
      text: "{{date}}: {{name}}",
      classes: [CLASS],
    });
    expect(await failure(reg.submitted(maker, registrationId))).toBe("ConflictError");
    await reg.review(lawyer, registrationId, { outcome: "clear" });
    expect(await failure(reg.registeredAs(maker, registrationId, ids))).toBe("ConflictError");
    await reg.submitted(maker, registrationId);
    expect(await failure(reg.review(lawyer, registrationId, { outcome: "clear" }))).toBe(
      "ConflictError",
    );
    const choose = () =>
      store.requestChange(maker, engine, {
        class: CLASS,
        channel: "sms",
        locale: "en",
        dltTemplateId: ids.dltTemplateId,
      });
    // Not registered yet, so nobody can choose it.
    expect(await failure(choose())).not.toBeNull();
    expect(
      await failure(
        reg.registeredAs(maker, registrationId, { channel: "whatsapp", name: "x", lang: "hi" }),
      ),
    ).toBe("RangeError");
    await reg.registeredAs(maker, registrationId, ids);
    expect(await reg.get(maker, registrationId)).toMatchObject({
      state: "registered",
      vars: ["date", "name"],
      ids,
    });
    await engine.decide(checker, (await choose()).approvalId, "approve");
    const s = service({ templates: store.resolver.resolve });
    const a = await send(s, { channel: "sms", locale: "en" });
    await s.dispatchDue();
    expect(await states(s, a.notificationId)).toEqual(["sms:sent"]);
    expect(sent.filter((x) => x.startsWith("sms"))).toEqual([`sms:${ids.dltTemplateId}`]);
    // A second text under the same ids is refused.
    const second = await reg.draft(maker, {
      channel: "sms",
      locale: "en",
      label: "Again",
      text: "{{name}}",
    });
    await reg.submitted(maker, second.registrationId);
    expect(await failure(reg.registeredAs(maker, second.registrationId, ids))).toBe(
      "ConflictError",
    );
    await reg.refused(maker, second.registrationId, "The header is not ours");
    await reg.withdraw(maker, registrationId, "The operator blocked it");
    const b = await send(s, { channel: "sms", locale: "en" });
    await s.dispatchDue();
    expect((await states(s, b.notificationId))[0]).toMatch(/^sms:failed/);
    expect(sent.filter((x) => x.startsWith("sms"))).toHaveLength(1);
    expect((await reg.list(maker, { channel: "sms" })).map((r) => r.state)).toEqual([
      "refused",
      "withdrawn",
    ]);
  });

  it("refuses what cannot be sent, a platform person and another organisation", async () => {
    const reg = new TemplateRegistrations({ kernel: db.kernel, audit: db.audit });
    const d = { channel: "sms" as const, locale: "en", label: "L", text: "Hello {{name}}" };
    for (const bad of [
      { text: "{{name}} and {{name}}" },
      { text: "{{Name}}" },
      { text: " " },
      { locale: "english" },
      { classes: ["nodot"] },
      { category: "utility" as const },
    ])
      expect(await failure(reg.draft(maker, { ...d, ...bad }))).toBe("RangeError");
    expect(await failure(reg.draft(lawyer, d))).toBe("IPB-UX-011");
    expect(
      await failure(reg.draft(platformContext(["PLT_SUPER_ADMIN"], T, "usr_platform"), d)),
    ).toBe("IPB-UX-011");
    const { registrationId } = await reg.draft(maker, {
      ...d,
      channel: "whatsapp" as const,
      category: "utility" as const,
    });
    expect(await failure(reg.get(other, registrationId))).toBe("NotFoundError");
    expect(await failure(reg.withdraw(other, registrationId, "x"))).toBe("NotFoundError");
    await reg.submitted(maker, registrationId);
    await reg.registeredAs(maker, registrationId, {
      channel: "whatsapp",
      name: "hello",
      lang: "en",
    });
    expect(await reg.registry.whatsapp(maker, "hello", "en")).toMatchObject({
      category: "utility",
      vars: ["name"],
    });
    expect(await reg.registry.whatsapp(other, "hello", "en")).toBeUndefined();
    // A tenant's WhatsApp choice is stored: `notify/0004` refused every one of them.
    const engine = new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "EQ" });
    const store = new TenantTemplateStore({
      kernel: db.kernel,
      audit: db.audit,
      catalogue,
      registry: reg.registry,
    });
    store.registerApprovals(engine);
    const w = await store.requestChange(maker, engine, {
      class: CLASS,
      channel: "whatsapp",
      locale: "en",
      name: "hello",
      lang: "en",
    });
    await engine.decide(checker, w.approvalId, "approve");
    expect(await store.get(maker, w.templateId)).toMatchObject({
      state: "active",
      whatsapp: { name: "hello", lang: "en" },
    });
  });
});
