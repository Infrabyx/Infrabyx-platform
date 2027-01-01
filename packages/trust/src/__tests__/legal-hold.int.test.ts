// PR-OH-24 of 23 Dec, second part (R1-D-547): the purge skips an acknowledgement the product holds,
// beside the platform's own hold.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditEntryInput } from "@infrabyx/contracts/kernel";
import type { LegalHoldCheck } from "@infrabyx/contracts/legal-hold";
import { newId } from "@infrabyx/crypto";
import { startPostgres, type TestDatabase } from "@infrabyx/testing";
import { TrustSweep } from "../index.js";

let db: TestDatabase;
const T = "tnt_01JB0000000000000000000TH1";
const PERSON = "usr_01JB00000000000000000TH01";
const DOC = "vad_01JB0000000000000000000TH1";
const entries: AuditEntryInput[] = [];
const sweep = (legalHoldCheck?: LegalHoldCheck) =>
  new TrustSweep({
    kernel: db.kernel,
    audit: {
      record: (tx, e) => {
        entries.push(e);
        return db.audit.record(tx, e);
      },
    },
    room: {} as never,
    ...(legalHoldCheck ? { legalHoldCheck } : {}),
  });
const ack = async (daysOld: number, platformHold = false): Promise<string> => {
  const id = newId("vada");
  await db.admin.query(
    `insert into trust.acknowledgement
       (id, tenant_id, vad_id, version, user_id, user_role, action, legal_hold, acknowledged_at)
     values ($1, $2, $3, 1, $4, 'ORG_ADMIN', 'VIEWED', $5, now() - make_interval(days => $6))`,
    [id, T, DOC, PERSON, platformHold, daysOld],
  );
  return id;
};
const left = async (ids: string[]) =>
  (
    await db.admin.query<{ id: string }>(
      "select id from trust.acknowledgement where id = any($1)",
      [ids],
    )
  ).rows
    .map((r) => r.id)
    .sort();

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    `insert into trust.mirror_document
       (vad_id, version, title, category, cadence, valid_from, storage_ref, sha256, visibility,
        publication_targets, nda_required, summary, oh_state, mirror_state, ended_at, source_event_id)
     values ($1, 1, 'Policy', 'POLICY', 'ANNUAL', '2010-01-01', 'vad/x', repeat('a', 64), 'TENANT',
             '{OH}', false, 'A policy', 'SUPERSEDED', 'SUPERSEDED', now() - interval '11 years', 'evt_1')`,
    [DOC],
  );
});
afterAll(async () => {
  await db?.end();
});

describe("the purge asks the product which acknowledgements it holds (PR-OH-24 of 23 Dec)", () => {
  it("fails and deletes nothing without an answer; then skips the held ones and deletes the rest", async () => {
    const own = await ack(5000, true);
    const held = [await ack(4900), await ack(4800)];
    const free = [await ack(4700), await ack(4600)];
    const all = [own, ...held, ...free];
    const down = async () => {
      throw new Error("register down");
    };
    await expect(sweep(down).purge()).rejects.toThrow("register down");
    expect(await left(all)).toEqual([...all].sort());

    entries.length = 0;
    const asked = new Map<string, readonly string[]>();
    const r = await sweep(async (q) => {
      expect(q).toMatchObject({ tenantId: T, resourceType: "trust.acknowledgement" });
      for (const x of q.records) asked.set(x.id, x.subjectRefs);
      return q.records.map((x) => x.id).filter((id) => held.includes(id));
    }).purge({ batch: 1 });
    expect(r).toEqual({ deleted: 2 });
    expect(await left(all)).toEqual([own, ...held].sort());
    // The platform's own hold needs no question.
    expect([...asked.keys()].sort()).toEqual([...held, ...free].sort());
    expect(asked.get(held[0]!)).toEqual([PERSON]);
    const purges = entries.filter((e) => e.action === "trust.acknowledgement.purge");
    expect(purges.map((e) => (e.after as { held: number }).held)).toEqual([2, 0]);

    // A product that holds nothing never lifts the platform's own hold.
    expect(await sweep(async () => []).purge()).toEqual({ deleted: 2 });
    expect(await left(all)).toEqual([own]);
  });
});

describe("the end of the audit ledger's oldest part asks for this hold (PR-UDF-178, R1-D-826)", () => {
  it("as the app and as the role that deletes, and only in this workspace", async () => {
    const asks = async (tenantId: string) => {
      const answers: boolean[] = [];
      for (const who of ["app_rw", "svc_ledger_cutter"]) {
        await db.admin.query("begin");
        try {
          await db.admin.query(`set local role ${who}`);
          await db.admin.query("select set_config('app.tenant_id', $1, true)", [tenantId]);
          const r = await db.admin.query<{ held: boolean }>("select audit.ledger_held() as held");
          answers.push(r.rows[0]!.held);
        } finally {
          await db.admin.query("rollback");
        }
      }
      return answers;
    };
    const id = await ack(10);
    const hold = (on: boolean) =>
      db.admin.query("update trust.acknowledgement set legal_hold = $2 where id = $1", [id, on]);
    await db.admin.query("update trust.acknowledgement set legal_hold = false");
    expect(await asks(T)).toEqual([false, false]);
    await hold(true);
    expect(await asks(T)).toEqual([true, true]);
    expect(await asks("tnt_another")).toEqual([false, false]);
    await hold(false);
    expect(await asks(T)).toEqual([false, false]);
  });
});
