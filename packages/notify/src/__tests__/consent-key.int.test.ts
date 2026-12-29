// The change of the group's consent key (Operations Hub PR-OH-49; R1-D-725): a block and a "no" that were
// kept under the old key count at every step of the change, and move to the new one.
import type { EmailPort } from "@infrabyx/contracts/ports";
import { SecretKey } from "@infrabyx/crypto";
import { PgOutbox } from "@infrabyx/tenancy";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Catalogue, PLATFORM_CATALOGUE_PATH, readCatalogueFiles } from "../catalogue.js";
import { NotifyService } from "../service.js";

let db: TestDatabase;
const KEYS = [1, 2].map(
  (n) => new SecretKey(`consent:test@${n}`, "hmac-sha-256", new Uint8Array(32).fill(n)),
) as [SecretKey, SecretKey];
const sent: string[] = [];
const email = {
  descriptor: { port: "EMAIL", adapter: "fake-email", residency: "IN", maxDataClass: "INTERNAL" },
  send: async (m: { to: string[] }) => {
    sent.push(m.to[0]!);
    return { messageId: `msg-${sent.length}` };
  },
} as unknown as EmailPort;
const cls = (id: string, over: object) => ({
  id,
  category: "security",
  mandatory: true,
  urgent: true,
  bypass_quiet_hours: true,
  resend: "safe",
  default_channels: ["email"],
  help_key: `ntf.${id}`,
  deep_link: "/x/{id}",
  templates: { email: { key: id, locales: ["en"] } },
  ...over,
});
const catalogue = {
  catalogue: "test",
  version: 1,
  classes: [
    cls("security.example_notice", {}),
    cls("mkt.example_offer", {
      category: "marketing",
      mandatory: false,
      marketing_purpose: "MARKETING_EMAIL",
    }),
  ],
};
/** One product's NOTIFY, with the key that writes and those that are read as well. */
const notify = (write: SecretKey, ...read: SecretKey[]) =>
  new NotifyService({
    kernel: db.kernel,
    audit: db.audit,
    product: "LD",
    outbox: new PgOutbox(),
    catalogue: new Catalogue([
      ...readCatalogueFiles([PLATFORM_CATALOGUE_PATH]),
      { file: "test.yaml", doc: catalogue },
    ]),
    contacts: { resolve: async (r) => ({ address: `${r.ref}@example.test` }) },
    channels: { email: { port: email, brand: "ld" } },
    flags: { isOn: async () => false },
    consentKey: write,
    otherConsentKeys: read,
    now: () => new Date("2026-12-29T06:00:00Z"),
  });
const admin = (tenant = "tnt_a") =>
  withTenant(tenant, ["ORG_ADMIN"], { principal: { id: "usr_admin" } });
let n = 0;
async function state(
  svc: NotifyService,
  ref: string,
  id = "security.example_notice",
  ctx = admin(),
) {
  const r = await svc.send(ctx, {
    class: id,
    to: [{ ref }],
    vars: { id: "x1" },
    deepLink: "/x/x1",
    idempotencyKey: `consent-key-${++n}`,
  });
  return (await svc.deliveryStatus(ctx, r.notificationId)).find((d) => d.channel === "email")!
    .state;
}
const block = (svc: NotifyService, ref: string, scope: "tenant" | "platform" = "tenant") =>
  svc.suppress(admin(), {
    channel: "email",
    address: `${ref}@example.test`,
    reason: scope === "tenant" ? "manual" : "hard_bounce",
    scope,
    classScope: "all",
    source: "test",
  });
const answer = (svc: NotifyService, ref: string, s: "GRANTED" | "WITHDRAWN") =>
  svc.setMarketingConsent(admin(), {
    channel: "email",
    address: `${ref}@example.test`,
    purpose: "MARKETING_EMAIL",
    state: s,
  });
const at = (...refs: string[]) =>
  refs.map((r) => ({ channel: "email" as const, address: `${r}@example.test` }));

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    `insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B'),
       ('tnt_platform', 'LD', 'P') on conflict (id) do nothing`,
  );
});
afterAll(async () => void (await db?.end()));

describe("PR-OH-49 the group's consent key changes and nothing is forgotten", () => {
  it("with the new key alone a blocked person would be written to: this is the fault", async () => {
    await block(notify(KEYS[0]), "usr_fault");
    expect(await state(notify(KEYS[0]), "usr_fault")).toBe("suppressed");
    expect(await state(notify(KEYS[1]), "usr_fault")).toBe("sent");
  });

  it("a block counts at each step, whichever of the two keys wrote it", async () => {
    const first = notify(KEYS[0], KEYS[1]);
    const then = notify(KEYS[1], KEYS[0]);
    await block(first, "usr_old");
    await block(then, "usr_new");
    for (const svc of [first, then])
      for (const ref of ["usr_old", "usr_new"]) expect(await state(svc, ref)).toBe("suppressed");
    // Blocked already under the old key: no second entry, which would outlive the lifting of the first.
    const before = (await db.admin.query("select 1 from notify.suppression")).rowCount;
    await block(then, "usr_old");
    expect((await db.admin.query("select 1 from notify.suppression")).rowCount).toBe(before);
  });

  it("the later answer counts, whichever key it was given under", async () => {
    const offer = (svc: NotifyService, ref: string) => state(svc, ref, "mkt.example_offer");
    const [old, both] = [notify(KEYS[0]), notify(KEYS[1], KEYS[0])];
    await answer(old, "usr_yes", "GRANTED");
    expect(await offer(both, "usr_yes")).toBe("sent");
    await answer(both, "usr_yes", "WITHDRAWN");
    expect(await offer(both, "usr_yes")).toBe("suppressed");
    expect(await offer(notify(KEYS[0], KEYS[1]), "usr_yes")).toBe("suppressed");
  });

  it("moves blocks and answers to the new key, for its own tenant alone, and may run again", async () => {
    const [old, both, alone] = [notify(KEYS[0]), notify(KEYS[1], KEYS[0]), notify(KEYS[1])];
    await block(old, "usr_m1");
    await answer(old, "usr_m2", "GRANTED");
    await answer(old, "usr_m3", "GRANTED");
    await answer(both, "usr_m3", "WITHDRAWN");
    const all = at("usr_m1", "usr_m2", "usr_m3");
    expect(await both.moveToConsentKey(admin("tnt_b"), all)).toEqual({ blocks: 0, answers: 0 });
    expect(await state(alone, "usr_m1")).toBe("sent");
    expect(await both.moveToConsentKey(admin(), all)).toEqual({ blocks: 1, answers: 1 });
    expect(await state(alone, "usr_m1")).toBe("suppressed");
    expect(await state(alone, "usr_m2", "mkt.example_offer")).toBe("sent");
    // Its "no" is later than the "yes" of the old key, and stays.
    expect(await state(alone, "usr_m3", "mkt.example_offer")).toBe("suppressed");
    expect(await both.moveToConsentKey(admin(), all)).toEqual({ blocks: 0, answers: 0 });
    const led = await db.admin.query<{ n: string }>(
      "select count(*) as n from audit.ledger where action = 'notify.consent_key.move'",
    );
    expect(Number(led.rows[0]!.n)).toBe(3);
  });

  it("a block for everybody moves in a platform context alone", async () => {
    const both = notify(KEYS[1], KEYS[0]);
    await block(notify(KEYS[0]), "usr_bounce", "platform");
    const one = at("usr_bounce");
    expect(await both.moveToConsentKey(admin(), one)).toEqual({ blocks: 0, answers: 0 });
    const platform = withTenant("tnt_platform", ["PLT_SECURITY_OFFICER"], {
      principal: { id: "usr_plt" },
      scope: "platform",
    });
    expect(await both.moveToConsentKey(platform, one)).toEqual({ blocks: 1, answers: 0 });
    expect(await state(notify(KEYS[1]), "usr_bounce", undefined, admin("tnt_b"))).toBe(
      "suppressed",
    );
  });

  it("has nothing to do without another key, and takes no more than 1,000 addresses", async () => {
    const svc = notify(KEYS[1]);
    expect(await svc.moveToConsentKey(admin(), at("usr_m1"))).toEqual({ blocks: 0, answers: 0 });
    const many = Array.from({ length: 1001 }, (_, i) => at(`usr_${i}`)[0]!);
    await expect(svc.moveToConsentKey(admin(), many)).rejects.toThrow(/1,000/);
  });
});
