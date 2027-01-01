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
  days: { day: string; lines: number; signedAt?: string }[],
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
        created_at:
          d.signedAt ?? new Date(Date.parse(`${d.day}T00:05:00Z`) + 86_400_000).toISOString(),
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
const holdOn = async (t: string) => {
  const id = newId("hld");
  await asPast(() =>
    db.admin.query(
      `insert into tenancy.legal_hold (id, tenant_id, holds, why, placed_by) values ($1, $2, 'all', 'a court asks for it', 'usr_h')`,
      [id, t],
    ),
  );
  return () => asPast(() => db.admin.query("delete from tenancy.legal_hold where id = $1", [id]));
};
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
    expect(await change("update audit.ledger_cut set entries = 5 where id = $1", "entries")).toBe(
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

describe("what an independent review found (PR-UDF-178)", () => {
  /** A cut of six lines that a hold of the product stopped after the first two. */
  const halfway = async (t: string) => {
    const r = await past(
      t,
      [
        { day: day(12, "04-01"), lines: 6 },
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
    expect(await lines(t)).toBe(7);
    return { ...r, id };
  };

  it("the platform's own legal hold stops every step, also when the product knows of none", async () => {
    const t = "tnt_hold";
    await past(t, [{ day: day(12, "04-01"), lines: 4 }], 2);
    const r = { tenantId: t, day: day(12, "04-01"), entries: 4 };
    let lift = await holdOn(t);
    expect(await code(cuts().request(staff("usr_a"), passkey("usr_a"), r))).toBe("legal_hold");
    await lift();
    const { id } = await cuts().request(staff("usr_a"), passkey("usr_a"), r);
    lift = await holdOn(t);
    const yes = () => cuts().approve(staff("usr_b"), passkey("usr_b"), { tenantId: t, id });
    expect(await code(yes())).toBe("legal_hold");
    await lift();
    await yes();
    await shift(id, 73);
    lift = await holdOn(t);
    expect(await code(cuts().run(tenant(t)))).toBe("legal_hold");
    expect(await lines(t)).toBe(4);
    await lift();
    expect(await cuts().run(tenant(t))).toEqual({ gone: 4, state: "done" });
  });

  it("the approver too needs the role, a passkey and the switch, and decides on the same words", async () => {
    const t = "tnt_yes";
    await past(t, [{ day: day(12, "04-01"), lines: 2 }], 1);
    const r = { tenantId: t, day: day(12, "04-01"), entries: 2 };
    const { id } = await cuts().request(staff("usr_a"), passkey("usr_a"), r);
    const yes = (who = staff("usr_b"), key = passkey("usr_b"), c = cuts()) =>
      code(c.approve(who, key, { tenantId: t, id }));
    expect(await yes(staff("usr_b", ["PLT_SUPPORT"]))).not.toBe("went through");
    expect(await yes(undefined, { ...passkey("usr_b"), acr: "aal2" } as VerifiedClaims)).toBe(
      "passkey",
    );
    settings.list = [];
    expect(await yes()).toBe("switched_off");
    settings.list = ["UDF:ledger:9:R1-D-950"];
    expect(await yes(undefined, undefined, cuts({ keepYears: 9, decision: "R1-D-950" }))).toBe(
      "ConflictError",
    );
    reset();
    // The line of the ledger about the request says something else than the row: nothing begins.
    expect(await yes()).toBe("went through");
    await shift(id, 73);
    await asPast(() =>
      db.admin.query(
        "update audit.ledger set after_digest = repeat('0', 64) where resource_id = $1 and action = 'audit.ledger_cut.approve'",
        [id],
      ),
    );
    expect(await code(cuts().run(tenant(t)))).toBe("not_decided");
    expect(await lines(t)).toBe(2);
  });

  it("a day goes as a whole: not with an anchor from before its end, nor when it is mixed with another day", async () => {
    const t = "tnt_day";
    const d = day(12, "04-01");
    await past(t, [{ day: d, lines: 2, signedAt: `${d}T23:00:00.000Z` }], 1);
    expect(await code(cuts().count(staff("usr_a"), t, d))).toBe("day_split");
    const late = "tnt_day2";
    await past(
      late,
      [
        { day: d, lines: 2 },
        { day: day(11, "04-01"), lines: 2 },
      ],
      1,
    );
    expect(await code(cuts().count(staff("usr_a"), late, d))).toBe("went through");
    // A line of that day that the anchor does not know, and one of a later day before it.
    const move = (seq: number, at: string) =>
      asPast(() =>
        db.admin.query(
          "update audit.ledger set occurred_at = $3 where tenant_id = $1 and seq = $2",
          [late, seq, at],
        ),
      );
    await move(3, `${d}T23:59:59.999Z`);
    expect(await code(cuts().count(staff("usr_a"), late, d))).toBe("day_split");
    await move(3, `${day(11, "04-01")}T10:00:00Z`);
    await move(2, `${day(12, "04-02")}T00:00:00Z`);
    expect(await code(cuts().count(staff("usr_a"), late, d))).toBe("day_split");
  });

  it("what changed between the approval and the start: the cut does not begin", async () => {
    const t = "tnt_between";
    const d = day(12, "04-01");
    await past(
      t,
      [
        { day: d, lines: 2 },
        { day: day(11, "04-01"), lines: 1 },
      ],
      1,
    );
    const id = await decide(t, d, 2);
    const starts = async (c = cuts()) => {
      const why = await code(c.run(tenant(t)));
      expect((await c.list(tenant(t)))[0]).toMatchObject({ id, begunAt: null, gone: 0 });
      return why;
    };
    expect(await starts(cuts({ anchorKeyId: "local:sign:anchor-next" }))).toBe("anchor_signature");
    const line = (set: string, seq: number) =>
      asPast(() =>
        db.admin.query(`update audit.ledger set ${set} where tenant_id = $1 and seq = $2`, [
          t,
          seq,
        ]),
      );
    await line("resource_id = 'x' || resource_id", 2);
    expect(await starts()).toBe("chain_broken");
    await line("resource_id = substr(resource_id, 2)", 2);
    await line(`occurred_at = '${d}T22:00:00Z'`, 3);
    expect(await starts()).toBe("day_split");
    // Another file for that day, with a good signature, is not the one that the anchor's row names.
    const key = (
      await db.admin.query(
        "select storage_key from audit.anchor where tenant_id = $1 and anchor_date = $2",
        [t, d],
      )
    ).rows[0].storage_key as string;
    const { signature: _, ...body } = JSON.parse(new TextDecoder().decode(files.get(key)!));
    body.created_at = `${day(12, "04-02")}T09:00:00.000Z`;
    const signature = await signRecord(kms, LOCAL_KMS_KEYS.anchorSigning, canonicalize(body));
    files.set(key, new TextEncoder().encode(JSON.stringify({ ...body, signature })));
    expect(await code(cuts().count(staff("usr_a"), t, d))).toBe("ConflictError");
  });

  it("a line that was changed while a hold lasted does not go, and the break stays", async () => {
    const t = "tnt_late";
    await halfway(t);
    await asPast(() =>
      db.admin.query(
        "update audit.ledger set resource_id = 'other' where tenant_id = $1 and seq = 5",
        [t],
      ),
    );
    expect(await code(cuts().run(tenant(t)))).toBe("chain_broken");
    expect(await lines(t)).toBe(7);
    expect((await svc.verify(tenant(t))).ok).toBe(false);
  });

  it("a line that goes missing from the front of a stopped cut shows, and so does a deletion that nobody wrote down", async () => {
    const t = "tnt_front";
    const { id } = await halfway(t);
    await cuts().stop(staff("usr_c"), { tenantId: t, id });
    expect((await cuts().list(tenant(t)))[0]).toMatchObject({ entries: 6, gone: 2 });
    expect(await svc.verify(tenant(t))).toMatchObject({ ok: true });
    const count = (gone: number) =>
      asPast(() =>
        db.admin.query("update audit.ledger_cut set gone = $2 where id = $1", [id, gone]),
      );
    await count(1);
    expect((await svc.verify(tenant(t))).break?.reason).toBe("cut-mismatch");
    await count(2);
    await asPast(() =>
      db.admin.query("delete from audit.ledger where tenant_id = $1 and seq = 3", [t]),
    );
    expect((await svc.verify(tenant(t))).break?.reason).toBe("cut-mismatch");
    // Also when the row counts it: the ledger says another number.
    await count(3);
    expect((await svc.verify(tenant(t))).break?.reason).toBe("cut-mismatch");

    const u = "tnt_quiet";
    await halfway(u);
    await kernel.mutate(
      tenant(u),
      async (tx) => {
        await tx.query(
          "select audit.ledger_cut_rows((select id from audit.ledger_cut where done_at is null), 2)",
        );
        await sink.record(tx, { action: "x.y", resourceType: "x", resourceId: "x" });
      },
      { action: "audit.ledger_cut.batch" },
    );
    expect(await lines(u)).toBe(5);
    expect((await svc.verify(tenant(u))).break?.reason).toBe("cut-mismatch");
    expect(await code(cuts().run(tenant(u)))).toBe("chain_broken");
  });

  it("only the keys that sign anchors count, today's and the retired ones", async () => {
    const t = "tnt_keys";
    await past(t, [{ day: day(12, "04-01"), lines: 2 }], 1);
    const NEXT = "local:sign:anchor-next";
    const d = day(12, "04-01");
    expect(await code(cuts({ anchorKeyId: NEXT }).count(staff("usr_a"), t, d))).toBe(
      "anchor_signature",
    );
    const c = cuts({ anchorKeyId: NEXT, retiredAnchorKeyIds: [LOCAL_KMS_KEYS.anchorSigning] });
    await decide(t, d, 2, c);
    expect(await c.run(tenant(t))).toEqual({ gone: 2, state: "done" });
    const check = (anchorKeyId: string, retiredAnchorKeyIds: string[]) =>
      new AuditService({
        kernel,
        sink,
        product: "UDF",
        storage,
        kms,
        anchorKeyId,
        retiredAnchorKeyIds,
      });
    expect((await check(NEXT, [LOCAL_KMS_KEYS.anchorSigning]).verify(tenant(t))).ok).toBe(true);
    expect((await check(NEXT, []).verify(tenant(t))).break?.reason).toBe("cut-mismatch");
    // A cut that is not genuine does not tell where the ledger begins.
    expect(await check(NEXT, []).beginsAfter(tenant(t))).toBeNull();
    await expect(
      new AuditService({ kernel, sink, product: "UDF" }).verify(tenant(t)),
    ).rejects.toThrow(/needs the KMS/);
  });

  it("a made-up cut of any form is a broken chain and never an error: verify says so, anchors go on", async () => {
    const t = "tnt_shape";
    const { anchors } = await past(t, [{ day: day(12, "07-01"), lines: 4 }], 2);
    const a = anchors[0]!;
    const good = { ...a };
    const sig = a.signature;
    await asPast(() =>
      db.admin.query(
        `insert into audit.ledger_cut (id, tenant_id, decision, keep_years, through_day, anchor_id, anchor_seq,
           anchor_hash, anchor_file, lanes, entries, last_at, requested_by, approved_by, approved_at, begun_at, signature)
         select $1, $2, 'R1-D-900', 8, a.anchor_date, a.id, a.seq, a.head_hash, '{}', $3, 4, $4, 'usr_a', 'usr_b',
           now() - interval '73 hours', now(), '{}' from audit.anchor a where a.tenant_id = $2`,
        [newId("lct"), t, JSON.stringify(a.lanes), `${day(12, "07-01")}T10:00:03Z`],
      ),
    );
    const forms: [unknown, unknown][] = [
      [good, { ...sig, value: 1 }],
      [good, { ...sig, value: "no base64 !" }],
      [good, []],
      [{ ...good, lanes: 5 }, sig],
      [{ ...good, lanes: [null] }, sig],
      [{ ...good, lanes: [{ lane: "0", seq: {}, hash: 7 }] }, sig],
      [{ ...good, signature: { ...sig, value: 1 } }, sig],
      [{ ...good, signature: "x" }, sig],
      [[], sig],
      ["text", sig],
    ];
    for (const [file, signature] of forms) {
      await asPast(() =>
        db.admin.query(
          "update audit.ledger_cut set anchor_file = $2, signature = $3 where tenant_id = $1",
          [t, JSON.stringify(file), JSON.stringify(signature)],
        ),
      );
      expect((await svc.verify(tenant(t))).break?.reason).toBe("cut-mismatch");
      expect(await code(cuts().run(tenant(t)))).toBe("cut_signature");
    }
    // A number that JSON cannot hold, in a file that fits in everything else.
    await asPast(() =>
      db.admin.query(
        `update audit.ledger_cut set signature = $3,
           anchor_file = ($2::jsonb || '{"more": 1e400}'::jsonb) where tenant_id = $1`,
        [t, JSON.stringify(good), JSON.stringify(sig)],
      ),
    );
    expect((await svc.verify(tenant(t))).break?.reason).toBe("cut-mismatch");
    for (const lanes of [
      "[5]",
      "[null]",
      '["x"]',
      '[{"lane": "x", "seq": "y"}]',
      '[{"lane": 0, "seq": 1e99}]',
    ]) {
      await asPast(() =>
        db.admin.query(
          "update audit.ledger_cut set lanes = $2, anchor_file = $3 where tenant_id = $1",
          [t, lanes, JSON.stringify(good)],
        ),
      );
      expect((await svc.verify(tenant(t))).break?.reason).toBe("cut-mismatch");
      expect(await code(cuts().run(tenant(t)))).toBe("cut_signature");
    }
    const today = new Date().toISOString().slice(0, 10);
    expect((await svc.writeAnchor(tenant(t), today)).anchor_date).toBe(today);
  });

  it("runs that overlap end quietly, and the chain is whole", async () => {
    const ids = ["tnt_race1", "tnt_race2", "tnt_race3", "tnt_race4"];
    for (const t of ids) {
      await past(t, [{ day: day(12, "08-01"), lines: 24 }], 3);
      await decide(t, day(12, "08-01"), 24);
    }
    for (const t of ids) {
      const at = (ms: number) =>
        new Promise((r) => setTimeout(r, ms)).then(() => cuts({ batch: 3 }).run(tenant(t)));
      const r = await Promise.all([at(0), at(15), at(40)]);
      expect(r.map((x) => x.state)).toEqual(["done", "done", "done"]);
      expect(r.reduce((n, x) => n + x.gone, 0)).toBe(24);
      expect((await svc.verify(tenant(t))).ok).toBe(true);
    }
  });

  it("after a stop the rest goes with a later day, and the same day is refused in words", async () => {
    const t = "tnt_again";
    await past(
      t,
      [
        { day: day(12, "09-01"), lines: 4 },
        { day: day(11, "09-01"), lines: 2 },
      ],
      2,
    );
    const id = await decide(t, day(12, "09-01"), 4);
    let asked = 0;
    const held = cuts({
      batch: 2,
      stays: async () => (++asked > 2 ? { ...stay, hold: "held" } : stay),
    });
    expect(await code(held.run(tenant(t)))).toBe("legal_hold");
    await cuts().stop(staff("usr_c"), { tenantId: t, id });
    await expect(cuts().count(staff("usr_a"), t, day(12, "09-01"))).rejects.toThrow("a later day");
    const { entries } = await cuts().count(staff("usr_a"), t, day(11, "09-01"));
    await decide(t, day(11, "09-01"), entries);
    expect(await cuts().run(tenant(t))).toEqual({ gone: entries, state: "done" });
    expect((await svc.verify(tenant(t))).ok).toBe(true);
  });

  it("switched off between two batches: it stops there", async () => {
    const t = "tnt_offs";
    await past(t, [{ day: day(12, "04-01"), lines: 6 }], 1);
    await decide(t, day(12, "04-01"), 6);
    let asked = 0;
    const c = cuts({
      batch: 2,
      stays: async () => {
        if (++asked === 2) settings.list = [];
        return stay;
      },
    });
    expect(await c.run(tenant(t))).toEqual({ gone: 2, state: "waits" });
    reset();
    expect(await cuts().run(tenant(t))).toEqual({ gone: 4, state: "done" });
  });

  it("a hold that is being placed and a batch wait for each other", async () => {
    const t = "tnt_wait";
    await past(t, [{ day: day(12, "04-01"), lines: 2 }], 1);
    await decide(t, day(12, "04-01"), 2);
    let free!: () => void;
    const gate = new Promise<void>((ok) => (free = ok));
    let took!: () => void;
    const taken = new Promise<void>((ok) => (took = ok));
    const placing = kernel.mutate(
      tenant(t),
      async (tx) => {
        await lockErasures(tx);
        took();
        await gate;
        await sink.record(tx, { action: "x.y", resourceType: "x", resourceId: "x" });
      },
      { action: "x.y" },
    );
    await taken;
    let ended = false;
    const job = cuts()
      .run(tenant(t))
      .then((r) => ((ended = true), r));
    await new Promise((ok) => setTimeout(ok, 300));
    expect(ended).toBe(false);
    expect(await lines(t)).toBe(2);
    free();
    await placing;
    expect(await job).toEqual({ gone: 2, state: "done" });
  });
});

describe("PostgreSQL holds the rule, whatever the code does (audit/0018)", () => {
  const t = "tnt_sql";
  const run = (
    sql: string,
    p: unknown[] = [],
    action = "audit.ledger_cut.batch",
    scope = true,
    at: { tenant?: string; by?: string; cut?: string } = {},
  ) =>
    kernel
      .mutate(
        {
          ...tenant(at.tenant ?? t),
          ...(scope
            ? {
                scope: "platform" as const,
                principal: {
                  id: at.by ?? "usr_a",
                  type: "user" as const,
                  roles: ["PLT_SUPER_ADMIN"],
                },
              }
            : {}),
        },
        async (tx) => {
          await tx.query(sql, p);
          await sink.record(tx, { action, resourceType: "ledger_cut", resourceId: at.cut ?? "x" });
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
    const old = `${day(9, "01-15")}T10:00:03Z`;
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
    const id = good[0] as string;
    // What would go is counted, and the lanes are the anchor's.
    expect(await run(INSERT, row(anchors[0]!, `${day(9, "01-15")}T10:00:02Z`), asks)).toMatch(
      /are counted/,
    );
    expect(await run(INSERT.replace("$8, 4,", "$8, 3,"), row(anchors[0]!, old), asks)).toMatch(
      /are counted/,
    );
    const lanesOf = (l: unknown) => Object.assign(row(anchors[0]!, old), { 7: JSON.stringify(l) });
    const [l0, l1] = anchors[0]!.lanes!;
    for (const l of [
      [l0],
      [l0, l1, { lane: 7, seq: 3, hash: "b".repeat(64) }],
      [l0, { ...l1!, seq: 1 }],
      [l0, l1, l1],
    ])
      expect(await run(INSERT, lanesOf(l), asks)).toMatch(/those of its anchor/);
    // An anchor that somebody made up over lines that are not there.
    const made = [{ lane: 0, seq: 2, hash: "c".repeat(64) }];
    await asPast(() =>
      db.admin.query(
        `insert into audit.anchor (id, tenant_id, anchor_date, seq, head_hash, signature, alg, key_id, storage_key)
         values ($1, $2, $3, 4, $4, 's', 'ecdsa-p256-sha256', 'k', 'x')`,
        [newId("anc"), t, day(9, "01-20"), lanesRoot(made)],
      ),
    );
    const fake = {
      ...anchors[0]!,
      anchor_date: day(9, "01-20"),
      head_hash: lanesRoot(made),
      lanes: made,
    };
    expect(await run(INSERT, row(fake, old), asks)).toMatch(/those of its anchor/);
    expect(await run(INSERT, good, asks, true, { cut: id })).toBe("went through");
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
      run(`update audit.ledger_cut set ${sql} where id = '${id}'`, [], action, true, {
        cut: id,
        ...(action.endsWith("approve") ? { by } : {}),
      });
    let by = "usr_a";
    expect(await set("begun_at = now(), signature = '{}'", "audit.ledger_cut.begin")).toMatch(
      /between 72 hours/,
    );
    // The same person as asker and approver.
    expect(
      await set("approved_at = now(), approved_by = 'usr_b'", "audit.ledger_cut.approve"),
    ).toMatch(/check constraint/);
    expect(await set("done_at = now()", "audit.ledger_cut.end")).toMatch(/not begun/);
    // A second person that only the row names.
    await asPast(() =>
      db.admin.query(
        "update audit.ledger_cut set approved_by = 'usr_b', approved_at = now() - interval '73 hours' where id = $1",
        [id],
      ),
    );
    expect(await set("begun_at = now(), signature = '{}'", "audit.ledger_cut.begin")).toMatch(
      /names who asked/,
    );
    await asPast(() =>
      db.admin.query(
        "update audit.ledger_cut set approved_by = null, approved_at = null where id = $1",
        [id],
      ),
    );
    by = "usr_b";
    // Staff alone approves and cancels.
    for (const step of ["approve", "cancel"])
      expect(
        await run(
          `update audit.ledger_cut set ${step === "approve" ? "approved_at" : "cancelled_at"} = now() where id = '${id}'`,
          [],
          `audit.ledger_cut.${step}`,
          false,
          { cut: id },
        ),
      ).toMatch(/one step at a time/);
    expect(
      await set("approved_at = now(), approved_by = 'usr_x'", "audit.ledger_cut.approve"),
    ).toBe("went through");
    await shift(id, 30 * 24 + 1);
    expect(await set("begun_at = now(), signature = '{}'", "audit.ledger_cut.begin")).toMatch(
      /30 days/,
    );
    await shift(id, -(27 * 24));
    expect(await set("gone = 1", "audit.ledger_cut.batch")).toMatch(/permission denied/);
    expect(await set("begun_at = now(), signature = '{}'", "audit.ledger_cut.begin")).toBe(
      "went through",
    );
    expect(await run("select audit.ledger_cut_rows($1, 100)", [id], "x.y")).toMatch(/has begun/);
    const stop = `update audit.ledger_cut set done_at = now(), stopped_by = 'usr_z' where id = '${id}'`;
    expect(await run(stop, [], "audit.ledger_cut.stop", false)).toMatch(/one step at a time/);
    expect(await run(stop, [], "audit.ledger_cut.end")).toMatch(/one step at a time/);
    expect(
      await set("cancelled_at = now(), cancelled_by = 'usr_b'", "audit.ledger_cut.cancel"),
    ).toMatch(/has begun/);
    expect(await set("done_at = now()", "audit.ledger_cut.end")).toMatch(/are left/);
    const take = (at: { tenant?: string } = {}) =>
      run("select audit.ledger_cut_rows($1, 100)", [id], undefined, true, at);
    expect(await take({ tenant: "tnt_else" })).toMatch(/has begun/);
    // The platform's own legal hold, whatever the code asked before.
    const hold = newId("hld");
    await asPast(() =>
      db.admin.query(
        `insert into tenancy.legal_hold (id, tenant_id, holds, ref, why, placed_by)
         values ($1, $2, 'all', null, 'a court asks for it', 'usr_h')`,
        [hold, t],
      ),
    );
    expect(await take()).toMatch(/legal hold/);
    expect(await lines(t)).toBe(8);
    await asPast(() => db.admin.query("delete from tenancy.legal_hold where id = $1", [hold]));
    // The function waits by itself for whoever places a hold.
    await db.admin.query("begin");
    await db.admin.query(
      "select pg_advisory_xact_lock(hashtextextended('tenancy.erasure:' || $1, 0))",
      [t],
    );
    const waits = take();
    const first = await Promise.race([
      waits,
      new Promise((ok) => setTimeout(() => ok("waits"), 300)),
    ]);
    await db.admin.query("commit");
    expect(first).toBe("waits");
    expect(await waits).toBe("went through");
    expect(await lines(t)).toBe(4);
    const gone = await db.admin.query("select gone::int from audit.ledger_cut where id = $1", [id]);
    expect(gone.rows[0].gone).toBe(4);
    // The guard of the lines holds the eight years once more, apart from the function and its row.
    await db.admin.query("grant svc_ledger_cutter to postgres");
    await db.admin.query("begin");
    await db.admin.query("set local role svc_ledger_cutter");
    await db.admin.query("select set_config('app.tenant_id', $1, true)", [t]);
    await expect(
      db.admin.query("delete from audit.ledger where tenant_id = $1", [t]),
    ).rejects.toThrow(/append-only/);
    await db.admin.query("rollback");
    await db.admin.query("revoke svc_ledger_cutter from postgres");
    await expect(
      db.admin.query("delete from audit.ledger_cut where id = $1", [id]),
    ).rejects.toThrow(/append-only/);
    await expect(db.admin.query("delete from audit.ledger")).rejects.toThrow(/append-only/);
    await expect(db.admin.query("delete from audit.batch_member")).rejects.toThrow(/append-only/);
  });

  it("a hold that came in after the transaction had begun to read stops the lines too", async () => {
    const w = "tnt_isolated";
    await past(w, [{ day: day(12, "10-01"), lines: 4 }], 2);
    await decide(w, day(12, "10-01"), 4);
    // Begun, and held before the first batch.
    let asked = 0;
    const late = cuts({ stays: async () => (++asked > 1 ? { ...stay, hold: "held" } : stay) });
    expect(await code(late.run(tenant(w)))).toBe("legal_hold");
    const cut = (await cuts().list(tenant(w)))[0]!.id;
    const lift = await holdOn(w);
    const c = await db.pool.connect();
    try {
      for (const level of ["repeatable read", "serializable"]) {
        await c.query(`begin isolation level ${level}`);
        await c.query(
          "select set_config('app.tenant_id', $1, true), set_config('app.action', 'audit.ledger_cut.batch', true)",
          [w],
        );
        await expect(c.query("select audit.ledger_cut_rows($1, 10)", [cut])).rejects.toThrow(
          "read committed",
        );
        await c.query("rollback");
      }
    } finally {
      c.release();
    }
    expect(await lines(w)).toBe(4);
    await lift();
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
