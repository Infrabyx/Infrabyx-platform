// A licence from the Operations Hub and the trial (LawDocs PR-LD-69; R1-D-772; tenancy/0062), on
// PostgreSQL with RLS on and through a real inbox: the Hub's signature stands for the approval, each
// version is kept, the highest counts, a licence that ended refuses writes, a workspace has one trial.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuditEntryInput, AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import {
  type EntitlementClaims,
  MemoryReplayStore,
  RegulatedKeyRing,
  localRegulatedSigner,
  signEntitlement,
  signRegulatedMessage,
  verifyEntitlementJws,
} from "@infrabyx/crypto";
import { PLATFORM_TENANT_ID } from "./context.js";
import { EcosystemInbox } from "./eco-inbox.js";
import { TenantEntitlements } from "./entitlements.js";
import { PgKernel } from "./kernel.js";
import {
  HubLicences,
  LICENCE_NEVER_TAKES,
  type HubLicencesOptions,
  type LicenceNotice,
  type LicenceUse,
} from "./licences.js";
import { TENANCY_SOURCE, freshDb, type TestDb } from "./__tests__/pg.js";

class RecordingAudit implements AuditSink {
  readonly entries: Array<AuditEntryInput & { tenantId: string }> = [];
  async record(tx: Tx, e: AuditEntryInput): Promise<{ id: string }> {
    this.entries.push({ ...e, tenantId: tx.ctx.tenantId });
    tx.markAudited();
    return { id: "led_x" };
  }
}

const hub = localRegulatedSigner("hub-1");
const keys = new RegulatedKeyRing([{ kid: hub.kid, key: hub.publicKey }]);
const audit = new RecordingAudit();
let told: LicenceNotice[] = [];
let db: TestDb;
let kernel: PgKernel;
let ents: TenantEntitlements;
let inbox: EcosystemInbox;

const make = (o: Partial<HubLicencesOptions> = {}) =>
  new HubLicences({
    kernel,
    audit,
    hubKeys: keys,
    onNotice: async (_tx, n) => {
      told.push(n);
    },
    ...o,
  });
const offer = { sku: "DOCS_CORE", modules: ["doc.core"], limits: { AI_CREDITS: 5 }, days: 14 };
const svc = (tenantId: string): KernelContext => ({
  tenantId,
  principal: { id: "svc_consumer", type: "service", roles: ["SVC_ECO_CONSUMER"] },
});
const owner = (tenantId: string, roles = ["ORG_OWNER"]): KernelContext => ({
  tenantId,
  principal: { id: "usr_owner", type: "user", roles },
});
const platform: KernelContext = {
  tenantId: PLATFORM_TENANT_ID,
  scope: "platform",
  principal: { id: "svc_sweep", type: "service", roles: ["PLT_SUPER_ADMIN"] },
};
const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; reason?: string; message: string }) => e.reason ?? e.code ?? e.message,
  );

let n = 0;
const seqs: Record<string, number> = {};
const licence = (over: Partial<EntitlementClaims> = {}): EntitlementClaims => ({
  entitlement_id: "ent_1",
  version: 1,
  sku: "DOCS_CORE",
  modules: ["doc.core"],
  limits: { AI_CREDITS: 100, AGENT_SEATS: 3 },
  start: iso(-1),
  end: null,
  contract_ref: "ord_1",
  ...over,
});
/** The Hub sends one licence; the product's inbox receives and handles it. */
const send = async (
  tenantId: string,
  over: Partial<EntitlementClaims> = {},
  wrong: { signedAs?: Partial<EntitlementClaims>; source?: string; unsigned?: boolean } = {},
  licences = make(),
) => {
  const c = licence(over);
  const source = wrong.source ?? "urn:infrabyx:oh:tnt_hub";
  const subject = `${tenantId}_${c.entitlement_id}`;
  const k = `${source} ${subject}`;
  const event = {
    specversion: "1.0",
    id: `01922a4f-9a3c-7b1e-8f00-${String(++n).padStart(12, "0")}`,
    source,
    type: "in.infrabyx.billing.EntitlementChanged.v1",
    subject,
    time: new Date().toISOString(),
    datacontenttype: "application/json",
    dataschema: "https://registry.example.in/schemas/billing/EntitlementChanged/1.0.0.json",
    tenantid: tenantId,
    reid: "re_a",
    productfamily: "NA",
    dataclass: "INTERNAL",
    schemaver: "1.0.0",
    seq: (seqs[k] = (seqs[k] ?? 0) + 1),
    data: {
      ...c,
      entitlement_jws: await signEntitlement({
        tenantId,
        entitlement: { ...c, ...wrong.signedAs },
        kid: hub.kid,
        sign: hub.sign,
      }),
    },
  };
  const jws = await signRegulatedMessage({ event, kid: hub.kid, sign: hub.sign });
  await inbox.receive(svc(tenantId), event, wrong.unsigned ? {} : { jws });
  let refused: unknown = null;
  let applied: boolean | undefined;
  await inbox.drain(svc(tenantId), async (tx, e) => {
    try {
      const r = await licences.apply(tx, e);
      if (e.eventId === event.id) applied = r.applied;
    } catch (err) {
      // A message refused before still waits here and is tried again.
      if (e.eventId === event.id) refused = (err as { reason?: string }).reason ?? err;
      throw err;
    }
  });
  return refused ?? applied;
};
const ask = (tenantId: string, licences = make()) =>
  kernel.read(owner(tenantId), async (tx) => ({
    status: await ents.statusIn(tx, "DOCS_CORE"),
    ai: await licences.limitIn(tx, "AI_CREDITS"),
    seats: await licences.limitIn(tx, "AGENT_SEATS"),
    core: await licences.moduleIn(tx, "doc.core"),
  }));
/** A clock for the database: rows only ever get added, so a test writes them with their dates. */
const plainly = async (sql: string, args: unknown[] = []) => {
  await db.admin.query("set session_replication_role = replica");
  await db.admin.query(sql, args);
  await db.admin.query("set session_replication_role = origin");
};

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "licences-"));
  writeFileSync(
    join(dir, "0001_consumer.sql"),
    `create schema consumer;\ngrant usage on schema consumer to app_rw, app_ro;\nselect tenancy.create_ecosystem_inbox('consumer');\n`,
  );
  db = await freshDb([TENANCY_SOURCE, { name: "consumer", dir }]);
  kernel = new PgKernel({ pool: db.pool, audit });
  ents = new TenantEntitlements({ kernel, audit });
  inbox = new EcosystemInbox({
    kernel,
    audit,
    schema: "consumer",
    environment: "live",
    regulated: { keys, replay: new MemoryReplayStore() },
  } as ConstructorParameters<typeof EcosystemInbox>[0]);
  await db.admin.query(
    `insert into tenancy.tenant (id, product, name)
     select t, 'LD', t from unnest(array['tnt_platform', 'tnt_a', 'tnt_b', 'tnt_c', 'tnt_d', 'tnt_e', 'tnt_f', 'tnt_g', 'tnt_h', 'tnt_i', 'tnt_j', 'tnt_k', 'tnt_l', 'tnt_m', 'tnt_n', 'tnt_o', 'tnt_uses']) t`,
  );
});
afterAll(async () => db?.end());
beforeEach(() => {
  told = [];
  audit.entries.length = 0;
});

describe("a licence that comes from the Operations Hub (PR-LD-69)", () => {
  it("is taken in the inbox's transaction, kept with its signature, and counts at once", async () => {
    expect(await ask("tnt_a")).toEqual({ status: "NONE", ai: 0, seats: 0, core: false });
    expect(await send("tnt_a")).toBe(true);
    expect(await ask("tnt_a")).toEqual({ status: "ACTIVE", ai: 100, seats: 3, core: true });
    // Another workspace has nothing of it.
    expect((await ask("tnt_b")).status).toBe("NONE");
    const mine = await make().forTenant(owner("tnt_a"));
    const kept = mine.licences[0]!;
    // The proof stands by itself, later and without the message.
    expect(
      verifyEntitlementJws(kept.entitlementJws, {
        tenantId: "tnt_a",
        entitlement: kept.licence,
        keys,
      }).ok,
    ).toBe(true);
    expect(told).toMatchObject([{ source: "HUB", kind: "CHANGED", version: 1, endsAt: null }]);
    expect(audit.entries.map((e) => e.action)).toContain("tenancy.entitlement.from_hub");
  });

  it("takes a higher version, keeps a lower one without effect, and one version has one content", async () => {
    expect(await send("tnt_a", { version: 3, limits: { AI_CREDITS: 7 } })).toBe(true);
    expect(await ask("tnt_a")).toEqual({ status: "ACTIVE", ai: 7, seats: null, core: true });
    told = [];
    expect(await send("tnt_a", { version: 2, limits: { AI_CREDITS: 9000 } })).toBe(true);
    expect((await ask("tnt_a")).ai).toBe(7);
    expect(told).toEqual([]);
    const same = licence({ entitlement_id: "ent_same", sku: "DOCS_MORE", limits: {} });
    expect(await send("tnt_a", same)).toBe(true);
    expect(await send("tnt_a", same)).toBe(false);
    expect(await send("tnt_a", { ...same, limits: { AI_CREDITS: 1 } })).toBe("version_changed");
    // Of several active licences the highest ceiling counts; they are not added up.
    expect(await send("tnt_a", { entitlement_id: "ent_2", limits: { AI_CREDITS: 50 } })).toBe(true);
    expect((await ask("tnt_a")).ai).toBe(50);
  });

  it("ends with its day, and then refuses a write but no read", async () => {
    expect(await send("tnt_c", { start: iso(-9), end: iso(-1) })).toBe(true);
    expect(await ask("tnt_c")).toEqual({ status: "LAPSED", ai: 0, seats: 0, core: false });
    const write = kernel.mutate(owner("tnt_c"), (tx) => ents.assertWritableIn(tx, "DOCS_CORE"), {
      action: "doc.write",
    });
    expect(await code(write)).toBe("not_entitled");
    expect((await make().forTenant(owner("tnt_c"))).licences).toHaveLength(1);
    expect(await send("tnt_c", { version: 2, start: iso(1) })).toBe(true);
    expect((await ask("tnt_c")).status).toBe("NOT_YET");
    // Moved to another SKU: the one it had is over, and does not fall back to anything.
    expect(await send("tnt_c", { version: 3, sku: "DOCS_PLUS" })).toBe(true);
    expect((await ask("tnt_c")).status).toBe("REVOKED");
  });

  it("never takes away reading, an export or the export of an exit (PR-OH-59)", async () => {
    const may = (tenantId: string, use: LicenceUse) =>
      kernel.read(owner(tenantId), (tx) => make().mayIn(tx, "doc.core", use));
    // None at all, one that is active, and the same one revoked.
    for (const use of LICENCE_NEVER_TAKES) expect(await may("tnt_uses", use), use).toBe(true);
    expect(await may("tnt_uses", "WORK")).toBe(false);
    expect(await send("tnt_uses", {})).toBe(true);
    expect(await may("tnt_uses", "WORK")).toBe(true);
    expect(
      await send("tnt_uses", { version: 2, state: "OVER", modules: [], limits: { AI_CREDITS: 0 } }),
    ).toBe(true);
    expect(await may("tnt_uses", "WORK")).toBe(false);
    for (const use of LICENCE_NEVER_TAKES) expect(await may("tnt_uses", use), use).toBe(true);
    await expect(may("tnt_uses", "PRINT" as LicenceUse)).rejects.toThrow(RangeError);
  });

  it("refuses what the Hub did not sign for this workspace, and leaves the message waiting", async () => {
    expect(await send("tnt_d", {}, { signedAs: { limits: { AI_CREDITS: 1 } } })).toBe(
      "other_content",
    );
    expect(await send("tnt_e", {}, { source: "urn:infrabyx:udofin:tnt_x" })).toBe("source");
    expect(await send("tnt_f", {}, {}, make({ hubKeys: new RegulatedKeyRing() }))).toBe(
      "unknown_key",
    );
    expect(await send("tnt_g", {}, {}, make({ hubTenantId: () => "tnt_other" }))).toBe(
      "not_a_licence",
    );
    for (const t of ["tnt_d", "tnt_e", "tnt_f", "tnt_g"])
      expect((await ask(t)).status, t).toBe("NONE");
  });

  it("is written by an inbox only, and never changed", async () => {
    const row = `insert into tenancy.hub_entitlement (tenant_id, entitlement_id, version, sku, modules,
      limits, starts_at, contract_ref, licence, entitlement_jws, signing_kid, source, event_id)
      values ('tnt_b', 'ent_x', 1, 'DOCS_CORE', '{}', '{}', now(), 'ord_1', '{}', 'a.b.c', 'k', 's', 'e')`;
    const by = (action: string) =>
      code(
        kernel.mutate(
          owner("tnt_b"),
          async (tx) => {
            await tx.query(row);
            await audit.record(tx, { action, resourceType: "x", resourceId: "x" });
          },
          { action },
        ),
      );
    expect(await by("doc.write")).toBe("42501");
    expect(await by("tenancy.entitlement.change")).toBe("42501");
    await expect(
      db.admin.query("update tenancy.hub_entitlement set version = 9"),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(db.admin.query("delete from tenancy.hub_entitlement")).rejects.toMatchObject({
      code: "42501",
    });
  });
});

describe("one trial for a workspace (PR-LD-69)", () => {
  it("is off without an offer, and only a person of the workspace starts it", async () => {
    expect(await code(make().startTrial(owner("tnt_h")))).toBe("off");
    const on = make({ trial: offer });
    for (const c of [
      owner("tnt_h", ["ORG_MEMBER"]),
      svc("tnt_h"),
      { ...owner("tnt_h"), scope: "platform" as const },
      { ...owner("tnt_h"), act: { sub: "usr_x", sessionId: "s" } },
    ])
      expect(await code(on.startTrial(c))).toBe("IPB-SEC-005");
    expect(() => make({ trial: { ...offer, days: 91 } })).toThrow(/90 days/);
    expect(() => make({ trial: { ...offer, limits: { AI_CREDITS: 0.5 } } })).toThrow(/whole/);
  });

  it("starts once, even for two people at the same time, and gives its limits", async () => {
    const on = make({ trial: offer });
    const both = await Promise.all([
      code(on.startTrial(owner("tnt_h"))),
      code(on.startTrial(owner("tnt_h"))),
    ]);
    expect(both.sort()).toEqual([null, "used"].sort());
    expect(await ask("tnt_h")).toEqual({ status: "ACTIVE", ai: 5, seats: null, core: true });
    expect(told).toMatchObject([{ source: "TRIAL", kind: "STARTED" }]);
    expect(await code(on.startTrial(owner("tnt_h")))).toBe("used");
    const mine = await on.forTenant(owner("tnt_h"));
    expect(Date.parse(mine.trial!.endsAt) - Date.parse(mine.trial!.startsAt)).toBe(14 * 86_400_000);
  });

  it("gives way to a licence, and a workspace with a licence has none", async () => {
    expect(await send("tnt_h", { limits: { AI_CREDITS: 2 } })).toBe(true);
    // Not the trial's 5: the Hub decides about its SKU now.
    expect((await ask("tnt_h")).ai).toBe(2);
    expect(await code(make({ trial: offer }).startTrial(owner("tnt_a")))).toBe("licensed");
  });
});

describe("the workspace is told of the end (PR-LD-69)", () => {
  it("once before it, once when it has come, and not about a trial it no longer needs", async () => {
    await make({ trial: offer }).startTrial(owner("tnt_i"));
    expect(await send("tnt_j", { end: iso(3) })).toBe(true);
    told = [];
    const sweep = make({ tellDaysBefore: 5 });
    expect(await code(sweep.tellDue(owner("tnt_i")))).toBe("IPB-SEC-005");
    // tnt_c's licence that lapsed has moved on; tnt_i's trial has 14 days; tnt_j's licence has 3.
    expect(await sweep.tellDue(platform)).toBe(1);
    expect(told).toMatchObject([{ source: "HUB", kind: "ENDING", licenceId: "ent_1" }]);
    expect(await sweep.tellDue(platform)).toBe(0);
    await plainly(
      "update tenancy.trial set starts_at = now() - interval '20 days', ends_at = now() - interval '6 days'",
    );
    told = [];
    // tnt_h's trial has ended too, but it bought the SKU.
    expect(await sweep.tellDue(platform)).toBe(1);
    expect(told).toMatchObject([{ source: "TRIAL", kind: "ENDED" }]);
    expect((await ask("tnt_i")).status).toBe("LAPSED");
    expect((await sweep.forTenant(owner("tnt_i"))).notices.map((x) => x.kind)).toEqual([
      "ENDED",
      "STARTED",
    ]);
  });
});

describe("the ceiling of a meter (PR-LD-69)", () => {
  it("a licence that ends does not lift the ceiling it gave", async () => {
    const trial = { entitlement_id: "ent_1", limits: { AI_CREDITS: 100 } };
    expect(await send("tnt_k", { ...trial, start: iso(-9), end: iso(-1) })).toBe(true);
    // Another licence is active and does not name the meter.
    expect(
      await send("tnt_k", {
        entitlement_id: "ent_2",
        sku: "DOCS_MORE",
        limits: { AGENT_SEATS: 4 },
      }),
    ).toBe(true);
    expect(await ask("tnt_k")).toMatchObject({ status: "LAPSED", ai: 0, seats: 4 });
    // One that has not begun says nothing yet about a meter that nobody named.
    expect(await send("tnt_l", { entitlement_id: "ent_2", sku: "DOCS_MORE", limits: {} })).toBe(
      true,
    );
    expect(await send("tnt_l", { ...trial, start: iso(1) })).toBe(true);
    expect((await ask("tnt_l")).ai).toBeNull();
  });
});

describe("a licence without an end date that is taken back (PR-OH-57)", () => {
  const over = { modules: [], limits: { AI_CREDITS: 0 }, state: "OVER" as const };

  it("is over with a newer version that says so: no write, but reads go on, and it can open again", async () => {
    expect(await send("tnt_m")).toBe(true);
    expect(await send("tnt_m", { version: 2, ...over })).toBe(true);
    expect(await ask("tnt_m")).toEqual({ status: "REVOKED", ai: 0, seats: 0, core: false });
    expect(await ask("tnt_m", make({ leftOutMeter: "zero" }))).toMatchObject({ ai: 0, seats: 0 });
    await expect(
      kernel.mutate(owner("tnt_m"), (tx) => ents.assertWritableIn(tx, "DOCS_CORE"), {
        action: "doc.write",
      }),
    ).rejects.toBeTruthy();
    const mine = await make().forTenant(owner("tnt_m"));
    expect(mine.licences[0]).toMatchObject({ version: 2, over: true, endsAt: null });
    const lines = audit.entries.filter((e) => e.action === "tenancy.entitlement.from_hub");
    expect(lines.at(-1)?.after).toMatchObject({ version: 2, state: "OVER" });
    // A higher version opens it again.
    expect(await send("tnt_m", { version: 3 })).toBe(true);
    expect(await ask("tnt_m")).toEqual({ status: "ACTIVE", ai: 100, seats: 3, core: true });
  });

  it("must be signed: `state` is one of the fields under the Hub's signature", async () => {
    expect(await send("tnt_n")).toBe(true);
    expect(await send("tnt_n", { version: 2, ...over }, { signedAs: { state: undefined } })).toBe(
      "other_content",
    );
    expect((await ask("tnt_n")).status).toBe("ACTIVE");
  });

  it("a meter that a newer version leaves out has no ceiling, or 0 where the product chose that", async () => {
    const zero = make({ leftOutMeter: "zero" });
    expect(await send("tnt_o")).toBe(true);
    expect(await ask("tnt_o", zero)).toMatchObject({ ai: 100, seats: 3 });
    expect(await send("tnt_o", { version: 2, limits: { AI_CREDITS: 50 } })).toBe(true);
    expect(await ask("tnt_o")).toMatchObject({ status: "ACTIVE", ai: 50, seats: null });
    expect(await ask("tnt_o", zero)).toMatchObject({ status: "ACTIVE", ai: 50, seats: 0 });
    // A meter that no version ever named has no ceiling, in both ways.
    for (const l of [make(), zero])
      expect(await kernel.read(owner("tnt_o"), (tx) => l.limitIn(tx, "GSTINS"))).toBeNull();
    // Another active licence that names it counts as before: the highest.
    await send("tnt_o", { entitlement_id: "ent_2", limits: { AGENT_SEATS: 7 } });
    expect(await ask("tnt_o", zero)).toMatchObject({ seats: 7 });
    expect(() => make({ leftOutMeter: "none" as never })).toThrow(RangeError);
  });
});
