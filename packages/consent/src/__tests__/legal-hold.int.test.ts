// PR-OH-24 of 23 Dec, second part (R1-D-547): the consent purges skip what the product holds, and
// never leave a held consent without the later record that withdrew it.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditEntryInput } from "@infrabyx/contracts/kernel";
import type { LegalHoldCheck } from "@infrabyx/contracts/legal-hold";
import { newId } from "@infrabyx/crypto";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { ConsentPurge, ConsentSubjects, PurposeConsents } from "../index.js";

let db: TestDatabase;
const T = "tnt_consent_hold";
const MARKETING = "fbx.updates";
const entries: AuditEntryInput[] = [];
const purge = (legalHoldCheck?: LegalHoldCheck) =>
  new ConsentPurge({
    kernel: db.kernel,
    audit: {
      record: (tx, e) => {
        entries.push(e);
        return db.audit.record(tx, e);
      },
    },
    ...(legalHoldCheck ? { legalHoldCheck } : {}),
  });
const asked = new Map<string, readonly string[]>();
const holding =
  (type: string, ids: readonly string[]): LegalHoldCheck =>
  async (q) => {
    expect(q.tenantId).toBe(T);
    if (q.resourceType !== type) return [];
    for (const x of q.records) asked.set(x.id, x.subjectRefs);
    return q.records.map((x) => x.id).filter((id) => ids.includes(id));
  };
const down: LegalHoldCheck = async () => {
  throw new Error("register down");
};
const left = async (table: string, col: string, ids: string[]) =>
  (
    await db.admin.query<{ id: string }>(
      `select ${col} as id from consent.${table} where ${col} = any($1) order by ${col}`,
      [ids],
    )
  ).rows.map((r) => r.id);
const held = (action: string) =>
  entries.filter((e) => e.action === action).map((e) => (e.after as { held?: number }).held);

/** A cookie choice of a visitor (or of a signed-in person on that cookie), so many years old. */
async function choice(cid: string, years: number, person?: string): Promise<string> {
  const id = newId("cns");
  await db.admin.query(
    `insert into consent.record (id, tenant_id, cid, principal_ref, method, functional, analytics,
       marketing, text_key, text_version, text_shown, region, gpc, recorded_at)
     values ($1, $2, $3, $4, 'CMP_BANNER', true, true, true, 'consent.cookie.banner', '1.0', 'x',
             'IN', false, now() - make_interval(years => $5))`,
    [id, T, cid, person ?? null, years],
  );
  return id;
}

beforeAll(async () => {
  db = await startPostgres();
});
afterAll(async () => {
  await db?.end();
});

describe("ConsentPurge.sweep asks the product (PR-OH-24 of 23 Dec)", () => {
  it("keeps a held record with that person's later ones, and deletes the records behind them", async () => {
    const a = "HeldHeldHeldHeldHeld01";
    const b = "FreeFreeFreeFreeFree01";
    // The visitor accepted, then changed the choice: only the first record is held.
    const accepted = await choice(a, 9);
    const changed = await choice(a, 8, "usr_person");
    const free = [await choice(b, 7), await choice(b, 6)];
    const all = [accepted, changed, ...free];
    await expect(purge(down).sweep()).rejects.toThrow("register down");
    expect(await left("record", "id", all)).toEqual([...all].sort());

    entries.length = 0;
    const r = await purge(holding("consent.record", [accepted])).sweep({ batch: 1 });
    expect(r.deleted).toBe(2);
    // Alone, the first record would read as a consent that still stands.
    expect(await left("record", "id", all)).toEqual([accepted, changed].sort());
    expect(asked.get(accepted)).toEqual([`cid:${a}`]);
    expect(held("consent.record.purge")).toEqual([2, 0]);
    // A signed-in choice names the person and the visitor: a hold on either is seen.
    await purge(holding("consent.record", [accepted, changed])).sweep();
    await purge(async (q) => {
      for (const x of q.records) asked.set(x.id, x.subjectRefs);
      return q.records.map((x) => x.id);
    }).sweep();
    expect(asked.get(changed)).toEqual(["usr_person", `cid:${a}`]);

    expect((await purge().sweep()).deleted).toBe(2);
    expect(held("consent.record.purge").at(-1)).toBeUndefined();
  });

  it("keeps a held person's status row and deletes the next one", async () => {
    const refs = ["form:held@example.org", "form:free@example.org"];
    const subjects = new ConsentSubjects({ kernel: db.kernel, audit: db.audit });
    for (const [i, ref] of refs.entries()) {
      await subjects.recordInteraction(withTenant(T), ref, new Date());
      await db.admin.query(
        "update consent.subject_status set updated_at = now() - make_interval(months => $2) where subject_ref = $1",
        [ref, 40 - i],
      );
    }
    const check = holding("consent.subject_status", [refs[0]!]);
    expect((await purge(check).sweep({ batch: 1 })).subjects).toBe(1);
    expect(await left("subject_status", "subject_ref", refs)).toEqual([refs[0]]);
    expect(asked.get(refs[0]!)).toEqual([refs[0]]);
    expect((await purge(check).sweep()).subjects).toBe(0);
    expect((await purge().sweep()).subjects).toBe(1);
  });
});

describe("the purpose-consent purge asks the product (PR-OH-24 of 23 Dec)", () => {
  const admin = withTenant(T, ["ORG_ADMIN"], { principal: { id: "usr_hold_admin" } });
  const checker = withTenant(T, ["ORG_CHECKER"], { principal: { id: "usr_hold_chk" } });
  let svc: PurposeConsents;
  let notice: string;
  async function due(person: string, years: number): Promise<[string, string]> {
    const g = await svc.grant(admin, {
      subjectRef: person,
      purpose: MARKETING,
      noticeId: notice,
      method: "ASSISTED",
    });
    const w = await svc.withdraw(admin, {
      subjectRef: person,
      purpose: MARKETING,
      method: "ASSISTED",
    });
    const trigger = (on: string) =>
      db.admin.query(`alter table consent.purpose_record ${on} trigger purpose_record_append_only`);
    await trigger("disable");
    for (const [id, y] of [
      [g.receiptId, years + 1],
      [w.receiptId, years],
    ])
      await db.admin.query(
        "update consent.purpose_record set recorded_at = now() - make_interval(years => $2) where id = $1",
        [id, y],
      );
    await trigger("enable");
    await new ConsentSubjects({ kernel: db.kernel, audit: db.audit }).endRelationship(
      admin,
      person,
      new Date(Date.now() - 9 * 366 * 86_400_000),
    );
    return [g.receiptId, w.receiptId];
  }

  it("leaves a held grant and its withdrawal out of the dry run, the live run and the sweep", async () => {
    svc = new PurposeConsents({
      kernel: db.kernel,
      audit: db.audit,
      product: "FBX",
      purposes: [{ code: MARKETING, description: "Account updates" }],
    });
    const d = await svc.draftNotice(admin, { purpose: MARKETING, language: "en-IN", body: "U." });
    notice = (await svc.approveNotice(checker, d.id)).id;
    const kept = await due("per_held", 20);
    const late = await due("per_late", 15);
    const free = await due("per_free", 10);
    const all = [...kept, ...late, ...free];
    await expect(purge(down).dryRunPurposes(T)).rejects.toThrow("register down");
    await expect(purge(down).sweepPurposes()).rejects.toThrow("register down");
    expect(await left("purpose_record", "id", all)).toEqual([...all].sort());

    const report = await purge(holding("consent.purpose_record", [kept[0]])).dryRunPurposes(T);
    expect(report.records.map((x) => x.id).sort()).toEqual([...late, ...free].sort());
    expect(asked.get(kept[0])).toEqual(["per_held"]);

    // Held between the dry run and the live run: it stays too.
    const now = holding("consent.purpose_record", [kept[0], late[0]]);
    entries.length = 0;
    const live = await purge(now).purgePurposesFor(T, { dryRunId: report.runId, batch: 1 });
    expect(live.records).toBe(2);
    expect(await left("purpose_record", "id", all)).toEqual([...kept, ...late].sort());
    expect(held("consent.purpose.purge")).toEqual([2, 0]);

    expect((await purge(now).sweepPurposes({ batch: 1 })).records).toBe(0);
    expect((await purge().sweepPurposes({ batch: 1 })).records).toBe(4);
  });
});
