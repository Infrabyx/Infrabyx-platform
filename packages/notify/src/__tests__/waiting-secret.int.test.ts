// A letter with a secret that is written in the caller's transaction and sent later (LawDocsComply LDC-97;
// R1-D-799): the secret waits sealed, and is gone once the letter is settled or has run out.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PortError } from "@infrabyx/contracts/errors";
import type { EmailMessage, EmailPort } from "@infrabyx/contracts/ports";
import { LocalKms, localTenantKeyId, SecretKey } from "@infrabyx/crypto";
import { FieldCrypto, PgOutbox } from "@infrabyx/tenancy";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { Catalogue, PLATFORM_CATALOGUE_PATH, readCatalogueFiles } from "../catalogue.js";
import { NotifyService, type NotifyServiceOptions } from "../service.js";

const invite = {
  id: "ldc.account.invited",
  category: "transactional",
  resend: "safe",
  default_channels: ["email"],
  help_key: "hlp.notify.ldc.account.invited",
  deep_link: "/invitation",
  secret_variables: ["link"],
  variables: ["link", "title"],
  templates: { email: { key: "ldc.account.invited", locales: ["en"] } },
};
const held = { ...invite, id: "ldc.account.held", resend: "hold" };
const LINK = "https://ldc.example.test/i/8Jq0-very-secret-token";
const DAY = 86_400_000;

let db: TestDatabase;
let sent: EmailMessage[] = [];
let failures: Error[] = [];
let clock: number;
let kmsDown: boolean;
let asked: unknown[] = [];
let n = 0;
const A = withTenant("tnt_a", ["ORG_MEMBER"], { principal: { id: "usr_caller" } });
const B = withTenant("tnt_b", ["ORG_MEMBER"], { principal: { id: "usr_other" } });

const email: EmailPort = {
  descriptor: { port: "EMAIL", adapter: "fake-email", residency: "IN", maxDataClass: "INTERNAL" },
  health: async () => ({ status: "up", latency_ms: 0, checked_at: new Date().toISOString() }),
  async send(m) {
    const e = failures.shift();
    if (e) throw e;
    sent.push(m);
    return { messageId: `msg-${sent.length}` };
  },
  sendRaw: async () => ({ messageId: "raw" }),
  getStatus: async () => ({ status: "sent" }),
  verifyWebhook: async () => [],
  verifyDomain: async () => ({ verified: true, dnsRecords: [] }),
  suppress: async () => undefined,
};
const down = () =>
  new PortError("IPB-PORT-002", "EMAIL", { adapter: "fake-email", detail: "timeout" });
const letter = (over: Record<string, unknown> = {}) => ({
  class: invite.id,
  ref: "acc_1",
  channel: "email" as const,
  secrets: { link: LINK },
  vars: { title: "Company Secretary" },
  expiresAt: new Date(clock + 2 * DAY),
  idempotencyKey: `invite-${String(++n).padStart(4, "0")}`,
  ...over,
});
/** Everything the schemas hold, as text; a sealed value stands there as bytes in hex. */
const everything = async () => {
  const t = await db.admin.query<{ s: string; t: string }>(
    `select table_schema s, table_name t from information_schema.tables
      where table_schema in ('notify', 'audit', 'tenancy') and table_type = 'BASE TABLE'`,
  );
  let all = "";
  for (const { s, t: name } of t.rows)
    all += (
      await db.admin.query(
        `select coalesce(string_agg(to_jsonb(x)::text, ''), '') as v from "${s}"."${name}" x`,
      )
    ).rows[0].v;
  return all;
};
const waiting = async () =>
  Number((await db.admin.query("select count(*) c from notify.waiting_secret")).rows[0].c);
const state = async (id: string) =>
  (
    await db.admin.query(
      "select state, last_error_code e, attempt from notify.delivery where id = $1",
      [id],
    )
  ).rows[0];
const again = (id: string) =>
  db.admin.query("update notify.delivery set send_after = now() where id = $1", [id]);

let service: (o?: Partial<NotifyServiceOptions>) => NotifyService;
const enqueue = (svc: NotifyService, m = letter(), ctx = A) =>
  db.kernel.mutate(ctx, (tx) => svc.enqueueSecretTo(tx, m), { action: "test.invite" });

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LDC', 'A'), ('tnt_b', 'LDC', 'B')",
  );
  const kms = new LocalKms();
  for (const t of ["tnt_a", "tnt_b"]) await kms.createTenantKey(t);
  const field = new FieldCrypto({ kms, keyIdFor: localTenantKeyId });
  service = (o = {}) =>
    new NotifyService({
      kernel: db.kernel,
      audit: db.audit,
      product: "LDC",
      outbox: new PgOutbox(),
      catalogue: new Catalogue([
        ...readCatalogueFiles([PLATFORM_CATALOGUE_PATH]),
        { file: "ldc.yaml", doc: { catalogue: "ldc", version: 1, classes: [invite, held] } },
      ]),
      contacts: { resolve: async () => ({ address: "asha.reader@example.test" }) },
      channels: { email: { port: email, brand: "ldc" } },
      flags: { isOn: async () => false },
      consentKey: new SecretKey("consent:test", "hmac-sha-256", new Uint8Array(32).fill(3)),
      messages: {},
      fieldCrypto: {
        encryptField: (...a) => field.encryptField(...a),
        decryptFieldText: async (...a) => {
          if (kmsDown) throw new Error("the key service is down");
          return field.decryptFieldText(...a);
        },
      },
      now: () => new Date(clock),
      ...o,
    });
});
afterAll(async () => db?.end());
beforeEach(async () => {
  await db.admin.query("delete from notify.waiting_secret");
  await db.admin.query(
    "update notify.delivery set state = 'failed' where state in ('queued', 'held')",
  );
  sent = [];
  failures = [];
  asked = [];
  kmsDown = false;
  clock = Date.now();
});

describe("a letter with a secret that waits (LDC-97)", () => {
  it("keeps the secret sealed until it was sent, and then not at all", async () => {
    const svc = service();
    const r = await enqueue(svc);
    expect(r.state).toBe("queued");
    expect(sent).toHaveLength(0);
    expect(await waiting()).toBe(1);
    const before = await everything();
    expect(before).toContain("[redacted]");
    expect(before).not.toContain("very-secret-token");
    expect(before).not.toContain(Buffer.from("very-secret-token").toString("hex"));

    await svc.dispatchDue();
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).toContain(LINK);
    expect((await state(r.deliveryId)).state).toBe("sent");
    expect(await waiting()).toBe(0);
    const after = await everything();
    expect(after).not.toContain("very-secret-token");
    expect(after).not.toContain("asha.reader");
    await svc.dispatchDue();
    expect(sent).toHaveLength(1);
  });

  it("sends nothing and keeps nothing when the caller rolls back", async () => {
    const svc = service();
    await expect(
      db.kernel.mutate(
        A,
        async (tx) => {
          await svc.enqueueSecretTo(tx, letter());
          throw new Error("the invitation was not written");
        },
        { action: "test.invite" },
      ),
    ).rejects.toThrow("not written");
    await svc.dispatchDue();
    expect(sent).toHaveLength(0);
    expect(await waiting()).toBe(0);
  });

  it("takes the same key once", async () => {
    const svc = service();
    const m = letter();
    const first = await enqueue(svc, m);
    expect(await enqueue(svc, { ...m, secrets: { link: `${LINK}-2` } })).toEqual(first);
    await svc.dispatchDue();
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).not.toContain(`${LINK}-2`);
  });

  it("tries again with the same secret, and forgets it after the last try", async () => {
    const svc = service();
    failures = [down()];
    const ok = await enqueue(svc);
    await svc.dispatchDue();
    expect(sent).toHaveLength(1);
    expect(await state(ok.deliveryId)).toMatchObject({ state: "sent", attempt: 2 });

    failures = [down(), down()];
    const lost = await enqueue(svc);
    await svc.dispatchDue();
    expect(await state(lost.deliveryId)).toMatchObject({ state: "failed", e: "IPB-PORT-002" });
    expect(await waiting()).toBe(0);
  });

  it("a held letter keeps its secret for the person who decides", async () => {
    const svc = service();
    failures = [down()];
    const r = await enqueue(svc, letter({ class: held.id }));
    await svc.dispatchDue();
    expect((await state(r.deliveryId)).state).toBe("held");
    expect(await waiting()).toBe(1);
    expect(await svc.decideHeld(A, r.deliveryId, "resend")).toBe("sent");
    expect(JSON.stringify(sent[0])).toContain(LINK);
    expect(await waiting()).toBe(0);

    failures = [down()];
    const no = await enqueue(svc, letter({ class: held.id }));
    await svc.dispatchDue();
    await svc.decideHeld(A, no.deliveryId, "discard");
    expect(await waiting()).toBe(0);
  });

  it("is not sent once the secret has run out, held or not", async () => {
    const svc = service();
    failures = [down()];
    const h = await enqueue(svc, letter({ class: held.id }));
    await svc.dispatchDue();
    const q = await enqueue(svc);
    clock += 3 * DAY;
    await svc.dispatchDue();
    expect(sent).toHaveLength(0);
    for (const id of [h.deliveryId, q.deliveryId])
      expect(await state(id)).toMatchObject({ state: "failed", e: "secret_expired" });
    expect(await waiting()).toBe(0);
  });

  it("goes on its day though the letter was settled without it, or another letter stops the run", async () => {
    const svc = service();
    const left = await enqueue(svc);
    // A worker of the version before settles a letter and knows nothing of the secret.
    await db.admin.query("update notify.delivery set state = 'failed' where id = $1", [
      left.deliveryId,
    ]);
    failures = [down()];
    const h = await enqueue(svc, letter({ class: held.id }));
    await svc.dispatchDue();
    expect(await waiting()).toBe(2);
    await enqueue(svc, letter({ expiresAt: new Date(clock + 20 * DAY) }));
    clock += 3 * DAY;
    const { contacts } = (svc as unknown as { o: NotifyServiceOptions }).o;
    const stops = service({
      contacts: {
        ...contacts,
        resolve: async () => {
          throw new Error("directory down");
        },
      } as never,
    });
    await stops.dispatchDue().catch(() => undefined);
    expect(await waiting()).toBe(1);
    expect(await state(h.deliveryId)).toMatchObject({ state: "failed", e: "secret_expired" });
    expect((await state(left.deliveryId)).e).not.toBe("secret_expired");
  });

  it("waits when the key cannot be reached, or the worker was given none", async () => {
    const svc = service();
    const r = await enqueue(svc);
    kmsDown = true;
    await svc.dispatchDue();
    expect((await state(r.deliveryId)).state).toBe("queued");
    kmsDown = false;
    await again(r.deliveryId);
    const { fieldCrypto: _none, ...without } = (svc as unknown as { o: NotifyServiceOptions }).o;
    await new NotifyService(without).dispatchDue();
    expect((await state(r.deliveryId)).state).toBe("queued");
    expect(await waiting()).toBe(1);
    await again(r.deliveryId);
    await svc.dispatchDue();
    expect(sent).toHaveLength(1);
  });

  it("asks the product last, without the secret", async () => {
    const svc = service({
      mayDeliver: async (_c, d) => {
        asked.push(d);
        return { refused: "invitation_withdrawn" };
      },
    });
    const r = await enqueue(svc);
    await svc.dispatchDue();
    expect(JSON.stringify(asked)).toContain("[redacted]");
    expect(JSON.stringify(asked)).not.toContain("very-secret-token");
    expect(await state(r.deliveryId)).toMatchObject({
      state: "suppressed",
      e: "invitation_withdrawn",
    });
    expect(await waiting()).toBe(0);
  });

  it("refuses what it cannot keep", async () => {
    const svc = service();
    const why = (over: Record<string, unknown>, s = svc) =>
      enqueue(s, letter(over) as never).then(
        () => "written",
        (e: { code?: string; message: string }) => e.code ?? e.message,
      );
    expect(await why({ expiresAt: new Date(clock - 1) })).toMatch(/in the future/);
    expect(await why({ expiresAt: new Date(clock + 31 * DAY) })).toMatch(/30 days/);
    expect(await why({ expiresAt: new Date(NaN) })).toMatch(/in the future/);
    expect(await why({ secrets: {} })).toBe("IPB-NTF-003");
    expect(await why({ channel: "sms" })).toBe("IPB-NTF-003");
    expect(await why({ vars: { title: `Open ${LINK}` } })).toMatch(/also in vars/);
    expect(await why({}, service({ fieldCrypto: undefined as never }))).toMatch(/fieldCrypto/);
    expect(await waiting()).toBe(0);
  });

  it("another tenant and the dispatcher's role never see the sealed value", async () => {
    const svc = service();
    await enqueue(svc);
    const rows = await db.kernel.read(B, (tx) => tx.query("select 1 from notify.waiting_secret"));
    expect(rows.rowCount).toBe(0);
    const may = await db.admin.query(
      `select has_column_privilege('svc_notify_dispatch', 'notify.waiting_secret', 'secret_enc', 'select') d,
              has_table_privilege('app_ro', 'notify.waiting_secret', 'select') r,
              has_table_privilege('app_rw', 'notify.waiting_secret', 'update') u`,
    );
    expect(may.rows[0]).toEqual({ d: false, r: false, u: false });
  });
});
