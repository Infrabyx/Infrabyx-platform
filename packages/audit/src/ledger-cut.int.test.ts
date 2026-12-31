// The end of the ledger's oldest part (PR-UDF-178; R1-D-826), on PostgreSQL. The old lines are written
// as the trigger would have written them ten years ago: the same chain, the same lane heads.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { ObjectMeta, StoragePort, VerifiedClaims } from "@infrabyx/contracts/ports";
import {
  LOCAL_KMS_KEYS,
  LocalKms,
  canonicalize,
  localDevKey,
  newId,
  signRecord,
} from "@infrabyx/crypto";
import { PgKernel, PLATFORM_TENANT_ID, lockErasures } from "@infrabyx/tenancy";
import { lintRls } from "@infrabyx/tenancy/rls-lint";
import { GENESIS_HASH, entryHash, lanesRoot, type LaneHead, type LedgerEntry } from "./chain.js";
import { LedgerCuts, type LedgerCutsOptions, type LedgerStay } from "./ledger-cut.js";
import { AuditService, verifyAgainstAnchor, type AnchorFile } from "./service.js";
import { PgAuditSink } from "./sink.js";
import { freshDb } from "./__tests__/db.js";

const files = new Map<string, Uint8Array>();
const storage = {
  putWithRetention: async (key: string, body: Uint8Array, _u: Date, _m: ObjectMeta) =>
    void files.set(key, body),
  get: async (key: string) => ({ key, body: files.get(key)!, meta: {} as ObjectMeta }),
} as unknown as StoragePort;

let db: Awaited<ReturnType<typeof freshDb>>;
let kernel: PgKernel;
let svc: AuditService;
let pub: Uint8Array;
const kms = new LocalKms();
const sink = new PgAuditSink({ pseudonymKey: localDevKey(LOCAL_KMS_KEYS.auditPseudonym) });
const SWITCH = "UDF:ledger:8:R1-D-900";
const settings = { list: [SWITCH] as string[], years: 8 };
const stay: LedgerStay = { hold: "none", keepFrom: "2100-01-01" };

const staff = (id: string, roles = ["PLT_SECURITY_OFFICER"]): KernelContext => ({
  tenantId: PLATFORM_TENANT_ID,
  scope: "platform",
  principal: { id, type: "user", roles, subject: `sub_${id}` },
});
const passkey = (id: string): VerifiedClaims =>
  ({
    sub: `sub_${id}`,
    uid: id,
    tid: PLATFORM_TENANT_ID,
    typ: "user",
    acr: "aal3",
    amr: ["hwk"],
    auth_time: Math.floor(Date.now() / 1000),
  }) as unknown as VerifiedClaims;
const tenant = (tenantId: string): KernelContext => ({
  tenantId,
  principal: { id: "usr_t", type: "user", roles: ["ORG_ADMIN"] },
});
const cuts = (o: Partial<LedgerCutsOptions> = {}) =>
  new LedgerCuts({
    kernel,
    audit: sink,
    settings: {
      get: (async (_c: unknown, key: string) =>
        key === "trust.cleanup.decisions" ? settings.list : settings.years) as never,
    },
    storage,
    kms,
    anchorKeyId: LOCAL_KMS_KEYS.anchorSigning,
    product: "UDF",
    keepYears: 8,
    decision: "R1-D-900",
    stays: async () => stay,
    ...o,
  });

const YEAR = new Date().getUTCFullYear();
const day = (back: number, md: string) => `${YEAR - back}-${md}`;

/** The database as its owner, with every guard off: for what lies years back. */
async function asPast<T>(work: () => Promise<T>): Promise<T> {
  await db.admin.query("set session_replication_role = replica");
  try {
    return await work();
  } finally {
    await db.admin.query("set session_replication_role = origin");
  }
}

/** Old days with a signed anchor each, on `lanes` lanes (`null`: written before the lanes). */
async function past(
  tenantId: string,
  days: { day: string; lines: number }[],
  lanes: number | null,
) {
  const heads = new Map<number, LaneHead>();
  const all: LedgerEntry[] = [];
  const anchors: AnchorFile[] = [];
  await asPast(async () => {
    for (const d of days) {
      for (let i = 0; i < d.lines; i++) {
        const seq = all.length + 1;
        const lane = lanes === null ? 0 : i % lanes;
        const h = heads.get(lane) ?? { lane, seq: 0, hash: GENESIS_HASH };
        const e = {
          id: newId("led"),
          tenant_id: tenantId,
          seq,
          actor_id: "usr_old",
          actor_type: "user" as const,
          action: "loans.loan.update",
          resource_type: i === 0 ? "job_step" : "loan",
          resource_id: `ln_${seq}`,
          before_digest: null,
          after_digest: null,
          corrects_id: null,
          trace_id: null,
          ip_hash: null,
          ua_hash: null,
          lane: lanes === null ? null : lane,
          lane_seq: lanes === null ? null : h.seq + 1,
          occurred_at: new Date(Date.parse(`${d.day}T10:00:00Z`) + i * 1000).toISOString(),
        };
        const line: LedgerEntry = { ...e, prev_hash: h.hash, entry_hash: entryHash(h.hash, e) };
        heads.set(lane, { lane, seq: h.seq + 1, hash: line.entry_hash });
        all.push(line);
        await db.admin.query(
          `insert into audit.ledger select * from jsonb_populate_record(null::audit.ledger, $1::jsonb)`,
          [JSON.stringify(line)],
        );
        if (i === 0)
          await db.admin.query("insert into audit.batch_member values ($1, $2, 0, $3)", [
            tenantId,
            line.id,
            `ln_${seq}`,
          ]);
      }
      const list = [...heads.values()].sort((a, b) => a.lane - b.lane);
      const body = {
        format: "infrabyx-audit-anchor/3" as const,
        tenant_id: tenantId,
        anchor_date: d.day,
        seq: all.length,
        head_hash: lanesRoot(list),
        head_entry_id: all.at(-1)!.id,
        lanes: list,
        created_at: `${d.day}T23:59:59.000Z`,
      };
      const signature = await signRecord(kms, LOCAL_KMS_KEYS.anchorSigning, canonicalize(body));
      const file: AnchorFile = { ...body, signature };
      const id = newId("anc");
      files.set(`${tenantId}/${id}`, new TextEncoder().encode(JSON.stringify(file)));
      await db.admin.query(
        `insert into audit.anchor (id, tenant_id, anchor_date, seq, head_hash, signature, alg, key_id, storage_key)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          id,
          tenantId,
          d.day,
          body.seq,
          body.head_hash,
          signature.value,
          signature.alg,
          signature.key_id,
          `${tenantId}/${id}`,
        ],
      );
      anchors.push(file);
    }
    for (const h of heads.values())
      await db.admin.query("insert into audit.ledger_lane values ($1, $2, $3, $4)", [
        tenantId,
        h.lane,
        h.seq,
        h.hash,
      ]);
    if (lanes === null)
      await db.admin.query("insert into audit.chain_head values ($1, $2, $3)", [
        tenantId,
        all.length,
        heads.get(0)!.hash,
      ]);
  });
  return { all, anchors };
}

/** Days written, one after the other, so that a cut can be asked for and carried out. */
const shift = (id: string, hours: number) =>
  asPast(() =>
    db.admin.query(
      `update audit.ledger_cut set approved_at = approved_at - make_interval(hours => $2) where id = $1`,
      [id, hours],
    ),
  );
async function decide(tenantId: string, d: string, entries: number, c = cuts()) {
  const asked = await c.request(staff("usr_a"), passkey("usr_a"), { tenantId, day: d, entries });
  await c.approve(staff("usr_b"), passkey("usr_b"), { tenantId, id: asked.id });
  await shift(asked.id, 73);
  return asked.id;
}
const lines = async (tenantId: string) =>
  Number(
    (
      await db.admin.query(
        "select count(*) as n from audit.ledger where tenant_id = $1 and actor_id = 'usr_old'",
        [tenantId],
      )
    ).rows[0].n,
  );
const code = (p: Promise<unknown>) =>
  p.then(
    () => "went through",
    (e: { meta?: { refusal?: string }; problem?: { meta?: { refusal?: string } }; name: string }) =>
      e.meta?.refusal ?? e.name,
  );
const reset = () => {
  settings.list = [SWITCH];
  settings.years = 8;
  stay.hold = "none";
  stay.keepFrom = "2100-01-01";
};

beforeAll(async () => {
  db = await freshDb();
  // The old lines take the first numbers of the one sequence of the ledger.
  await db.admin.query("select setval('audit.ledger_seq', 1000)");
  kernel = new PgKernel({ pool: db.pool });
  svc = new AuditService({
    kernel,
    sink,
    product: "UDF",
    storage,
    kms,
    anchorKeyId: LOCAL_KMS_KEYS.anchorSigning,
  });
  pub = await kms.getPublicKey(LOCAL_KMS_KEYS.anchorSigning);
});
afterAll(async () => db?.end());

describe("@IPB-02-51 @IPB-02-52 the end of the ledger's oldest part (PR-UDF-178)", () => {
  it("two cuts of a ledger with several lanes; the chain stays provable, also with the anchor files alone", async () => {
    const t = "tnt_two";
    const { all, anchors } = await past(
      t,
      [
        { day: day(12, "03-01"), lines: 9 },
        { day: day(11, "03-01"), lines: 7 },
        { day: day(3, "03-01"), lines: 5 },
      ],
      3,
    );
    const c = cuts({ batch: 4 });
    expect(await svc.verify(tenant(t))).toMatchObject({ ok: true, checked: 21 });
    expect(await svc.beginsAfter(tenant(t))).toBeNull();
    const one = await c.count(staff("usr_a"), t, day(12, "03-01"));
    expect(one).toMatchObject({ entries: 9, lastAt: all[8]!.occurred_at });
    await decide(t, day(12, "03-01"), 9, c);
    expect(await c.run(tenant(t))).toEqual({ gone: 9, state: "done" });
    expect(await lines(t)).toBe(12);
    // The resources of a line went with it; those of the others stay.
    const members = await db.admin.query("select 1 from audit.batch_member where tenant_id = $1", [
      t,
    ]);
    expect(members.rows).toHaveLength(2);
    expect(await svc.verify(tenant(t))).toMatchObject({ ok: true });

    await decide(t, day(11, "03-01"), 7, c);
    expect(await c.run(tenant(t))).toEqual({ gone: 7, state: "done" });
    expect(await lines(t)).toBe(5);
    expect(await svc.verify(tenant(t))).toMatchObject({ ok: true });
    expect(await svc.beginsAfter(tenant(t))).toEqual({
      day: day(11, "03-01"),
      at: all[15]!.occurred_at,
    });
    expect((await c.list(tenant(t))).map((x) => [x.throughDay, x.entries, !!x.doneAt])).toEqual([
      [day(11, "03-01"), 7, true],
      [day(12, "03-01"), 9, true],
    ]);
    // Every anchor and its file stay, and every step is a line.
    const kept = await db.admin.query("select 1 from audit.anchor where tenant_id = $1", [t]);
    expect(kept.rows).toHaveLength(3);
    const steps = await db.admin.query(
      "select distinct action from audit.ledger where tenant_id = $1 and action like 'audit.ledger_cut.%' order by 1",
      [t],
    );
    expect(steps.rows.map((r) => r.action.split(".")[2])).toEqual([
      "approve",
      "batch",
      "begin",
      "end",
      "request",
    ]);

    // An auditor with the lines that are left and the anchor files.
    const left = (await svc.query(tenant(t))).filter((e) => e.actor_id === "usr_old");
    const [, second, third] = anchors;
    expect(verifyAgainstAnchor(left, third!, pub, second)).toMatchObject({
      ok: true,
      signatureValid: true,
      checked: 5,
    });
    expect(verifyAgainstAnchor(left, third!, pub).ok).toBe(false);
    const forged = { ...second!, head_hash: "0".repeat(64) };
    expect(verifyAgainstAnchor(left, third!, pub, forged).signatureValid).toBe(false);
    // The anchors that come later carry on from there.
    const today = new Date().toISOString().slice(0, 10);
    const fresh = await svc.writeAnchor(tenant(t), today);
    expect(verifyAgainstAnchor(await svc.query(tenant(t)), fresh, pub, second)).toMatchObject({
      ok: true,
      signatureValid: true,
    });
    await expect(svc.writeAnchor(tenant(t), day(11, "03-01"))).rejects.toThrow(/begins after/);
  });

  it("a chain from before the lanes, whose lines all went, goes on in the same lane", async () => {
    const t = "tnt_old";
    const { anchors } = await past(t, [{ day: day(10, "02-01"), lines: 6 }], null);
    await decide(t, day(10, "02-01"), 6);
    expect(await cuts().run(tenant(t))).toMatchObject({ gone: 6 });
    expect(await svc.verify(tenant(t))).toMatchObject({ ok: true });
    const file = await svc.writeAnchor(tenant(t), new Date().toISOString().slice(0, 10));
    expect(verifyAgainstAnchor(await svc.query(tenant(t)), file, pub, anchors[0])).toMatchObject({
      ok: true,
      signatureValid: true,
    });
  });

  it("a changed anchor, a changed cut and a line that is missing afterwards are a broken chain", async () => {
    const t = "tnt_bad";
    await past(
      t,
      [
        { day: day(10, "02-01"), lines: 4 },
        { day: day(2, "02-01"), lines: 4 },
      ],
      2,
    );
    const id = await decide(t, day(10, "02-01"), 4);
    await cuts().run(tenant(t));
    const change = async (sql: string, back: string) => {
      const was = (await db.admin.query("select * from audit.ledger_cut where id = $1", [id]))
        .rows[0];
      await asPast(() => db.admin.query(sql, [id]));
      const v = await svc.verify(tenant(t));
      await asPast(() =>
        db.admin.query(`update audit.ledger_cut set ${back} = $2 where id = $1`, [
          id,
          typeof was[back] === "object" ? JSON.stringify(was[back]) : was[back],
        ]),
      );
      return v.break?.reason;
    };
    expect(
      await change(
        "update audit.ledger_cut set approved_by = 'usr_x' where id = $1",
        "approved_by",
      ),
    ).toBe("cut-mismatch");
    expect(await change("update audit.ledger_cut set entries = 3 where id = $1", "entries")).toBe(
      "cut-mismatch",
    );
    expect(
      await change(
        "update audit.ledger_cut set anchor_file = jsonb_set(anchor_file, '{created_at}', '\"x\"') where id = $1",
        "anchor_file",
      ),
    ).toBe("cut-mismatch");
    expect(await svc.verify(tenant(t))).toMatchObject({ ok: true });
    await asPast(() =>
      db.admin.query("update audit.anchor set head_hash = repeat('a', 64) where tenant_id = $1", [
        t,
      ]),
    );
    expect((await svc.verify(tenant(t))).break).toMatchObject({ reason: "cut-mismatch", id });
  });

  it("refuses: no anchor, too young, a hold, a day that must stay, a product that cannot say, another count", async () => {
    const t = "tnt_no";
    await past(
      t,
      [
        { day: day(12, "05-01"), lines: 3 },
        { day: day(10, "05-01"), lines: 3 },
        { day: day(5, "05-01"), lines: 3 },
      ],
      2,
    );
    const c = cuts();
    const ask = (d: string, entries: number, by = c) =>
      code(by.request(staff("usr_a"), passkey("usr_a"), { tenantId: t, day: d, entries }));
    expect(await ask(day(11, "05-01"), 3)).toBe("no_anchor");
    expect(await ask(day(5, "05-01"), 9)).toBe("too_young");
    expect(await ask(day(12, "05-01"), 4)).toBe("ConflictError");
    // A product whose law asks for longer.
    settings.list = ["UDF:ledger:11:R1-D-900"];
    expect(await ask(day(10, "05-01"), 6, cuts({ keepYears: 11 }))).toBe("too_young");
    reset();
    stay.hold = "held";
    expect(await ask(day(12, "05-01"), 3)).toBe("legal_hold");
    reset();
    // One line of that day must stay: neither it nor a later day goes, but an earlier one may.
    stay.keepFrom = day(10, "05-01");
    expect(await ask(day(10, "05-01"), 6)).toBe("must_stay");
    for (const bad of [undefined, "", "soon", "2030-02-31", null] as unknown[]) {
      stay.keepFrom = bad as string;
      expect(await ask(day(12, "05-01"), 3)).toBe("stay_unknown");
    }
    reset();
    expect(await ask(day(12, "05-01"), 3, cuts({ stays: async () => undefined as never }))).toBe(
      "legal_hold",
    );
    // Off: by the setting, by another decision, by the platform's own years.
    settings.list = [];
    expect(await ask(day(12, "05-01"), 3)).toBe("switched_off");
    settings.list = ["UDF:ledger:8:R1-D-901"];
    expect(await ask(day(12, "05-01"), 3)).toBe("switched_off");
    reset();
    settings.years = 9;
    expect(await ask(day(12, "05-01"), 3)).toBe("switched_off");
    reset();
    expect(await lines(t)).toBe(9);
    expect(() => cuts({ keepYears: 7 })).toThrow(RangeError);
    // A broken chain is evidence.
    await asPast(() =>
      db.admin.query(
        "update audit.ledger set resource_id = 'other' where tenant_id = $1 and seq = 2",
        [t],
      ),
    );
    expect(await ask(day(12, "05-01"), 3)).toBe("chain_broken");
  });

  it("two people with a passkey, 72 hours, and a hold that comes later", async () => {
    const t = "tnt_who";
    await past(t, [{ day: day(9, "01-15"), lines: 6 }], 2);
    const c = cuts({ batch: 2 });
    const r = { tenantId: t, day: day(9, "01-15"), entries: 6 };
    expect(await code(c.request(tenant(t), passkey("usr_t"), r))).not.toBe("went through");
    expect(await code(c.request(staff("usr_a", ["PLT_SUPPORT"]), passkey("usr_a"), r))).not.toBe(
      "went through",
    );
    const plain = { ...passkey("usr_a"), acr: "aal2" } as VerifiedClaims;
    expect(await code(c.request(staff("usr_a"), plain, r))).toBe("passkey");
    const { id } = await c.request(staff("usr_a"), passkey("usr_a"), r);
    expect(await code(c.request(staff("usr_c"), passkey("usr_c"), r))).toBe("ConflictError");
    expect(await code(c.approve(staff("usr_a"), passkey("usr_a"), { tenantId: t, id }))).toBe(
      "same_person",
    );
    expect(await c.run(tenant(t))).toEqual({ gone: 0, state: "waits" });
    await c.approve(staff("usr_b"), passkey("usr_b"), { tenantId: t, id });
    expect(await c.run(tenant(t))).toEqual({ gone: 0, state: "waits" });
    await shift(id, 71);
    expect(await c.run(tenant(t))).toEqual({ gone: 0, state: "waits" });
    await shift(id, 2);
    stay.hold = "held";
    expect(await code(c.run(tenant(t)))).toBe("legal_hold");
    expect(await lines(t)).toBe(6);
    reset();
    // The hold comes after the first batch: what is left stays, and the chain is whole.
    let asked = 0;
    const late = cuts({
      batch: 2,
      stays: async (tx) => {
        await lockErasures(tx);
        return ++asked > 2 ? { ...stay, hold: "held" } : stay;
      },
    });
    expect(await code(late.run(tenant(t)))).toBe("legal_hold");
    expect(await lines(t)).toBe(4);
    expect(await svc.verify(tenant(t))).toMatchObject({ ok: true });
    expect(await code(c.cancel(staff("usr_b"), { tenantId: t, id }))).toBe("ConflictError");
    expect(await c.run(tenant(t))).toEqual({ gone: 4, state: "done" });
    expect(await svc.verify(tenant(t))).toMatchObject({ ok: true });
    expect(await c.run(tenant(t))).toEqual({ gone: 0, state: "none" });
  });

  it("a cut that stops half-way: what is left is checked too, one person ends it, a later cut takes the rest", async () => {
    const t = "tnt_rest";
    const { anchors } = await past(
      t,
      [
        { day: day(12, "04-01"), lines: 6 },
        { day: day(10, "04-01"), lines: 4 },
        { day: day(2, "04-01"), lines: 3 },
      ],
      2,
    );
    const id = await decide(t, day(12, "04-01"), 6);
    let asked = 0;
    const late = cuts({
      batch: 2,
      stays: async () => (++asked > 2 ? { ...stay, hold: "held" } : stay),
    });
    expect(await code(late.run(tenant(t)))).toBe("legal_hold");
    expect(await lines(t)).toBe(11);
    const left = async () =>
      (await svc.query(tenant(t))).filter((e) => e.actor_id === "usr_old") as LedgerEntry[];
    const holds = async () => ({
      here: (await svc.verify(tenant(t))).ok,
      file: verifyAgainstAnchor(await left(), anchors[2]!, pub, anchors[0]).ok,
    });
    expect(await holds()).toEqual({ here: true, file: true });
    // A line that a hold keeps is evidence: a changed one and a missing one show, as everywhere.
    for (const seq of [3, 6]) {
      await asPast(() =>
        db.admin.query(
          "update audit.ledger set resource_id = 'x' || resource_id where tenant_id = $1 and seq = $2",
          [t, seq],
        ),
      );
      expect(await holds()).toEqual({ here: false, file: false });
      await asPast(() =>
        db.admin.query(
          "update audit.ledger set resource_id = substr(resource_id, 2) where tenant_id = $1 and seq = $2",
          [t, seq],
        ),
      );
    }
    await db.admin.query(
      "create temp table gone_line as select * from audit.ledger where tenant_id = 'tnt_rest' and seq = 5",
    );
    await asPast(() =>
      db.admin.query("delete from audit.ledger where tenant_id = $1 and seq = 5", [t]),
    );
    expect(await holds()).toEqual({ here: false, file: false });
    await asPast(() => db.admin.query("insert into audit.ledger select * from gone_line"));
    expect(await holds()).toEqual({ here: true, file: true });

    // In between the product decided anew: the old cut is blocked, and says so.
    settings.list = ["UDF:ledger:9:R1-D-950"];
    const anew = cuts({ keepYears: 9, decision: "R1-D-950" });
    expect(await anew.run(tenant(t))).toEqual({ gone: 0, state: "blocked" });
    expect(await code(anew.cancel(staff("usr_c"), { tenantId: t, id }))).toBe("ConflictError");
    expect(await code(anew.stop(tenant(t), { tenantId: t, id }))).not.toBe("went through");
    settings.list = [];
    expect(await anew.stop(staff("usr_c"), { tenantId: t, id })).toMatchObject({
      stoppedBy: "usr_c",
    });
    expect(await code(anew.stop(staff("usr_c"), { tenantId: t, id }))).toBe("ConflictError");
    expect(await holds()).toEqual({ here: true, file: true });
    expect(await lines(t)).toBe(11);
    settings.list = ["UDF:ledger:9:R1-D-950"];
    expect(await anew.count(staff("usr_a"), t, day(10, "04-01"))).toMatchObject({ entries: 8 });
    await decide(t, day(10, "04-01"), 8, anew);
    expect(await anew.run(tenant(t))).toEqual({ gone: 8, state: "done" });
    expect(await svc.verify(tenant(t))).toMatchObject({ ok: true });
    reset();
  });

  it("a cut that somebody made up: nothing goes, verify says so, no later cut hides it, and anchors go on", async () => {
    const t = "tnt_forged";
    const { anchors } = await past(
      t,
      [
        { day: day(12, "06-01"), lines: 4 },
        { day: day(10, "06-01"), lines: 4 },
      ],
      2,
    );
    const [a] = anchors;
    await asPast(() =>
      db.admin.query(
        `insert into audit.ledger_cut (id, tenant_id, decision, keep_years, through_day, anchor_id, anchor_seq,
           anchor_hash, anchor_file, lanes, entries, last_at, requested_by, approved_by, approved_at, begun_at, signature)
         select $1, $2, 'R1-D-900', 8, a.anchor_date, a.id, a.seq, a.head_hash, '{}', $3, 4, $4, 'usr_a', 'usr_b',
           now() - interval '73 hours', now(), '{}' from audit.anchor a where a.tenant_id = $2 and a.seq = $5`,
        [
          newId("lct"),
          t,
          JSON.stringify([...a!.lanes!, { lane: 200, seq: 7, hash: "b".repeat(64) }]),
          `${day(12, "06-01")}T10:00:05Z`,
          a!.seq,
        ],
      ),
    );
    expect(await code(cuts().run(tenant(t)))).toBe("cut_signature");
    expect(await lines(t)).toBe(8);
    expect((await svc.verify(tenant(t))).break?.reason).toBe("cut-mismatch");
    const today = await svc.writeAnchor(tenant(t), new Date().toISOString().slice(0, 10));
    expect(today.lanes!.some((l) => l.lane === 200)).toBe(false);
    await asPast(() =>
      db.admin.query("update audit.ledger_cut set done_at = now() where tenant_id = $1", [t]),
    );
    expect(
      await code(
        cuts().request(staff("usr_a"), passkey("usr_a"), {
          tenantId: t,
          day: day(10, "06-01"),
          entries: 8,
        }),
      ),
    ).toBe("chain_broken");
  });

  it("a restore from a backup older than the cut: the old lines are back, verify, and can go again", async () => {
    const t = "tnt_back";
    const tables = ["ledger", "batch_member", "ledger_lane", "ledger_cut"];
    const { anchors } = await past(
      t,
      [
        { day: day(9, "02-01"), lines: 5 },
        { day: day(1, "02-01"), lines: 5 },
      ],
      2,
    );
    for (const x of tables)
      await db.admin.query(
        `create temp table was_${x} as select * from audit.${x} where tenant_id = '${t}'`,
      );
    await decide(t, day(9, "02-01"), 5);
    await cuts().run(tenant(t));
    expect(await lines(t)).toBe(5);
    await asPast(async () => {
      for (const x of tables) {
        await db.admin.query(`delete from audit.${x} where tenant_id = '${t}'`);
        await db.admin.query(`insert into audit.${x} select * from was_${x}`);
      }
    });
    expect(await svc.verify(tenant(t))).toMatchObject({ ok: true, checked: 10 });
    await decide(t, day(9, "02-01"), 5);
    expect(await cuts().run(tenant(t))).toMatchObject({ gone: 5, state: "done" });
    expect(await svc.verify(tenant(t))).toMatchObject({ ok: true });
    const left = (await svc.query(tenant(t))).filter((e) => e.actor_id === "usr_old");
    expect(verifyAgainstAnchor(left, anchors[1]!, pub, anchors[0])).toMatchObject({ ok: true });
  });

  it("one person alone cancels; an approval grows old", async () => {
    const t = "tnt_stop";
    await past(t, [{ day: day(9, "01-15"), lines: 2 }], 1);
    const id = await decide(t, day(9, "01-15"), 2);
    await shift(id, 30 * 24);
    expect(await cuts().run(tenant(t))).toEqual({ gone: 0, state: "waits" });
    settings.list = [];
    expect(await cuts().cancel(staff("usr_c"), { tenantId: t, id })).toMatchObject({
      cancelledBy: "usr_c",
    });
    reset();
    expect(await cuts().run(tenant(t))).toEqual({ gone: 0, state: "none" });
    expect(await decide(t, day(9, "01-15"), 2)).not.toBe(id);
  });
});

describe("PostgreSQL holds the rule, whatever the code does (audit/0018)", () => {
  const t = "tnt_sql";
  const run = (sql: string, p: unknown[] = [], action = "audit.ledger_cut.batch", scope = true) =>
    kernel
      .mutate(
        {
          ...tenant(t),
          ...(scope
            ? {
                scope: "platform" as const,
                principal: { id: "usr_a", type: "user" as const, roles: ["PLT_SUPER_ADMIN"] },
              }
            : {}),
        },
        async (tx) => {
          await tx.query(sql, p);
          await sink.record(tx, { action, resourceType: "ledger_cut", resourceId: "x" });
        },
        { action },
      )
      .then(
        () => "went through",
        (e: Error) => e.message,
      );

  it("no delete, no step out of order, no line before its eight years, nothing of another workspace", async () => {
    const { anchors } = await past(
      t,
      [
        { day: day(9, "01-15"), lines: 4 },
        { day: day(4, "01-15"), lines: 4 },
      ],
      2,
    );
    expect(await run("delete from audit.ledger")).toMatch(/permission denied/);
    expect(await run("select audit.ledger_cut_rows('lct_x', 10)")).toMatch(/has begun/);
    const row = (a: AnchorFile, last: string, years = 8) => [
      newId("lct"),
      t,
      years,
      a.anchor_date,
      a.seq,
      a.head_hash,
      JSON.stringify(a),
      JSON.stringify(a.lanes),
      last,
    ];
    const INSERT = `insert into audit.ledger_cut (id, tenant_id, decision, keep_years, through_day, anchor_id,
        anchor_seq, anchor_hash, anchor_file, lanes, entries, last_at, requested_by)
      select $1, $2, 'D', $3, $4::date, a.id, $5, $6, $7, $8, 4, $9, 'usr_z' from audit.anchor a
       where a.anchor_date = $4::date`;
    const old = `${day(9, "01-15")}T10:00:05Z`;
    const asks = "audit.ledger_cut.request";
    expect(await run(INSERT, row(anchors[1]!, `${day(4, "01-15")}T10:00:05Z`), asks)).toMatch(
      /kept for 8 years/,
    );
    expect(await run(INSERT, row(anchors[0]!, old, 7), asks)).toMatch(/check constraint/);
    expect(await run(INSERT, row(anchors[0]!, old), asks, false)).toMatch(/platform's staff/);
    expect(await run(INSERT, row({ ...anchors[0]!, seq: 5 }, old), asks)).toMatch(/signed anchor/);
    // Nor can the day be younger, whatever the row says about its lines.
    expect(await run(INSERT, row(anchors[1]!, old), asks)).toMatch(/kept for 8 years/);
    const good = row(anchors[0]!, old);
    expect(await run(INSERT, good, asks)).toBe("went through");
    const id = good[0] as string;
    const who = await db.admin.query("select requested_by from audit.ledger_cut where id = $1", [
      id,
    ]);
    expect(who.rows[0].requested_by).toBe("usr_a");
    // Even a row that names a younger day gets as far as the line itself: it does not go.
    await asPast(() =>
      db.admin.query(
        "update audit.ledger_cut set anchor_seq = $2, lanes = $3, anchor_file = $4 where id = $1",
        [id, anchors[1]!.seq, JSON.stringify(anchors[1]!.lanes), JSON.stringify(anchors[1])],
      ),
    );
    const set = (sql: string, action: string) =>
      run(`update audit.ledger_cut set ${sql} where id = '${id}'`, [], action);
    expect(await set("begun_at = now(), signature = '{}'", "audit.ledger_cut.begin")).toMatch(
      /between 72 hours/,
    );
    // The same person as asker and approver.
    expect(
      await set("approved_at = now(), approved_by = 'usr_b'", "audit.ledger_cut.approve"),
    ).toMatch(/check constraint/);
    expect(await set("done_at = now()", "audit.ledger_cut.end")).toMatch(/not begun/);
    await asPast(() =>
      db.admin.query(
        "update audit.ledger_cut set approved_by = 'usr_b', approved_at = now() - interval '73 hours' where id = $1",
        [id],
      ),
    );
    expect(await set("begun_at = now(), signature = '{}'", "audit.ledger_cut.begin")).toBe(
      "went through",
    );
    expect(await run("select audit.ledger_cut_rows($1, 100)", [id], "x.y")).toMatch(/has begun/);
    const stop = `update audit.ledger_cut set done_at = now(), stopped_by = 'usr_z' where id = '${id}'`;
    expect(await run(stop, [], "audit.ledger_cut.stop", false)).toMatch(/one step at a time/);
    expect(await run(stop, [], "audit.ledger_cut.end")).toMatch(/one step at a time/);
    expect(await run("select audit.ledger_cut_rows($1, 100)", [id])).toBe("went through");
    expect(await lines(t)).toBe(4);
    await expect(
      db.admin.query("delete from audit.ledger_cut where id = $1", [id]),
    ).rejects.toThrow(/append-only/);
    await expect(db.admin.query("delete from audit.ledger")).rejects.toThrow(/append-only/);
    await expect(db.admin.query("delete from audit.batch_member")).rejects.toThrow(/append-only/);
  });

  it("nobody holds the role that deletes, and the schema is clean", async () => {
    const r = await db.admin.query(
      `select rolname from pg_roles where pg_has_role(oid, 'svc_ledger_cutter', 'member') and not rolsuper
          and rolname <> 'svc_ledger_cutter' and rolname ~ '^(app|svc)_'`,
    );
    expect(r.rows).toEqual([]);
    expect(await lintRls(db.admin, { schemas: ["audit"] })).toEqual([]);
  });
});
