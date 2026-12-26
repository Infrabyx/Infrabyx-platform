// The duties of a record on PostgreSQL with every platform migration applied (LawDocs PR-LD-54;
// R1-D-682). The records, the people and who may see what are synthetic.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { sha256Hex } from "@infrabyx/crypto";
import { PgOutbox } from "@infrabyx/tenancy";
import {
  MemoryStorage,
  agentContext,
  startPostgres,
  withTenant,
  type TestDatabase,
} from "@infrabyx/testing";
import { DUTY_INBOX_MODULE, RecordDuties, type DutyInput } from "../duty.js";
import type { InboxService } from "../inbox.js";
import { holidayListCalendar, type BusinessCalendar } from "../recurrence.js";
import { createWorkflow } from "../setup.js";

let db: TestDatabase;
let inbox: InboxService;
let duties: RecordDuties;
let storage: MemoryStorage;
let clock = new Date("2027-01-11T06:00:00Z");
const calendars = new Map<string, BusinessCalendar>();
/** Who sees each record, and who may change its duties. */
const readers: Record<string, string[]> = {
  agr_1: ["usr_head", "usr_owner", "usr_second"],
  agr_2: ["usr_head", "usr_other"],
};
const changers: Record<string, string[]> = { agr_1: ["usr_head"], agr_2: ["usr_head"] };
let asked = 0;
/** Runs once while a file is read back, to let something else happen there. */
let meanwhile: (() => Promise<unknown>) | undefined;

const as = (id: string, tenantId = "tnt_a", entityId?: string): KernelContext => ({
  ...withTenant(tenantId, ["MEMBER"], { principal: { id } }),
  ...(entityId ? { entityId } : {}),
});
const head = as("usr_head");
const owner = as("usr_owner");
const job: KernelContext = {
  tenantId: "tnt_a",
  principal: { id: "svc_duties", type: "service", roles: ["SVC_WORKFLOW"] },
};
const agreement = (ref: string) => ({ type: "agreement", ref });
const input = (o: Partial<DutyInput> = {}): DutyInput => ({
  record: agreement("agr_1"),
  title: "Send the insurance certificate of Meena Example",
  ownerId: "usr_owner",
  recurrence: { kind: "once", on: "2027-01-15" },
  ...o,
});
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { reason?: string; code?: string; name?: string }) => e.reason ?? e.code ?? e.name,
  );
const items = async (turnId: string) =>
  (
    await db.admin.query<{ assignee_id: string; title: string; resolution: string | null }>(
      `select assignee_id, title, resolution from workflow.inbox_item
        where product_module = $1 and record_ref = $2 order by id`,
      [DUTY_INBOX_MODULE, turnId],
    )
  ).rows;

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B') on conflict do nothing",
  );
  ({ inbox } = createWorkflow({
    kernel: db.kernel,
    audit: db.audit,
    product: "LD",
    outbox: new PgOutbox(),
  }));
  storage = new MemoryStorage();
  const get = storage.get.bind(storage);
  storage.get = async (...a: Parameters<typeof get>) => {
    const step = meanwhile;
    meanwhile = undefined;
    await step?.();
    return get(...a);
  };
  duties = new RecordDuties({
    kernel: db.kernel,
    audit: db.audit,
    inbox,
    storage,
    records: {
      allowed: async (_ctx, what, type, refs, userId) => {
        asked++;
        const list = what === "read" ? readers : changers;
        return type === "agreement" ? refs.filter((r) => list[r]?.includes(userId)) : [];
      },
    },
    deepLink: (d) => `/agreements/${d.record.ref}/duties/${d.dutyId}`,
    calendar: async (_ctx, state) => {
      if (state === "XX") throw new Error("synthetic: the list cannot be read");
      return calendars.get(state);
    },
    now: () => clock,
  });
});
afterAll(async () => db?.end());

describe("the duties of a record (PR-LD-54)", () => {
  it("belongs to a person who may see the record, and is added by who may change it", async () => {
    const d = await duties.add(head, input());
    expect(d).toMatchObject({
      record: agreement("agr_1"),
      ownerId: "usr_owner",
      proof: "note",
      late: false,
      turn: { fallsOn: "2027-01-15", dueOn: "2027-01-15", awaitsCalendar: false, state: "open" },
    });
    // It is near, so its owner has it in the inbox: without a word about the record.
    expect(await items(d.turn.id)).toEqual([
      { assignee_id: "usr_owner", title: "A duty is due on 2027-01-15", resolution: null },
    ]);
    const count = async () =>
      (await db.admin.query("select 1 from workflow.record_duty")).rows.length;
    const before = await count();
    expect(await refusal(duties.add(head, input({ ownerId: "usr_other" })))).toBe(
      "owner_cannot_see",
    );
    expect(await refusal(duties.add(owner, input()))).toBe("IPB-UX-011");
    expect(await refusal(duties.add(as("usr_nobody"), input()))).toBe("NotFoundError");
    const agent = agentContext("tnt_a");
    expect(await refusal(duties.add(agent, input()))).toBe("IPB-SEC-004");
    expect(await refusal(duties.close(agent, d.turn.id, { how: "done", note: "x" }))).toBe(
      "IPB-SEC-004",
    );
    for (const bad of [
      { title: " " },
      { title: "x".repeat(201) },
      {
        recurrence: {
          kind: "event",
          event: "AGM",
          offset: { count: 1, unit: "days", direction: "after" },
        },
      },
      { recurrence: { kind: "once", on: "2027-01-05" } },
      { from: "2027-02-30" },
      { state: "MH" },
      { onHoliday: "next" },
      { remindDays: 400 },
      { record: { type: "agreement", ref: "a b" } },
    ] as Array<Partial<DutyInput>>)
      expect(await refusal(duties.add(head, input(bad))), JSON.stringify(bad)).toBe(
        "input_invalid",
      );
    expect(await count()).toBe(before);
  });

  it("is closed with a note, by its owner or by who may change the record, and once", async () => {
    const monthly = input({
      recurrence: { kind: "interval", every: { count: 1, unit: "months" }, anchor: "2027-01-31" },
      from: "2027-01-01",
      until: "2027-03-31",
      remindDays: 0,
    });
    const d = await duties.add(head, monthly);
    expect(await items(d.turn.id)).toEqual([]);
    expect(await refusal(duties.close(owner, d.turn.id, { how: "done" }))).toBe("proof_required");
    expect(await refusal(duties.close(owner, d.turn.id, { how: "not_needed" }))).toBe(
      "proof_required",
    );
    expect(
      await refusal(duties.close(as("usr_second"), d.turn.id, { how: "done", note: "x" })),
    ).toBe("IPB-UX-011");
    expect(
      await refusal(duties.close(as("usr_other"), d.turn.id, { how: "done", note: "x" })),
    ).toBe("NotFoundError");
    const both = await Promise.all(
      [owner, head].map((c) =>
        duties
          .close(c, d.turn.id, { how: "done", note: "Sent by post" })
          .catch((e: { reason?: string }) => e.reason),
      ),
    );
    const [ok] = both.filter((r) => typeof r === "object");
    expect(both.filter((r) => r === "turn_closed")).toHaveLength(1);
    expect(ok).toMatchObject({
      turn: { state: "done", note: "Sent by post" },
      next: { fallsOn: "2027-02-28", state: "open" },
    });
    const second = (ok as { next: { id: string } }).next.id;
    const third = await duties.close(head, second, { how: "not_needed", note: "Paused" });
    expect(third.next).toMatchObject({ fallsOn: "2027-03-31" });
    // The last day that the rule may fall on.
    expect(
      (await duties.close(owner, third.next!.id, { how: "done", note: "Sent" })).next,
    ).toBeNull();
    const [page] = (await duties.ofRecord(owner, agreement("agr_1"))).filter((x) => x.id === d.id);
    expect(page!.turns.map((t) => [t.fallsOn, t.state])).toEqual([
      ["2027-03-31", "done"],
      ["2027-02-28", "not_needed"],
      ["2027-01-31", "done"],
    ]);
  });

  it("takes a file where a file is the proof, and reads it back", async () => {
    const d = await duties.add(head, input({ proof: "file" }));
    const body = new TextEncoder().encode("%PDF-1.4 synthetic\n");
    const file = {
      storageKey: "tenant/tnt_a/duty/01JTEST00000000000000000CA.pdf",
      sha256: sha256Hex(body),
    };
    await storage.put(file.storageKey, body, {
      bucketClass: "CONFIDENTIAL",
      contentType: "application/pdf",
      sha256: file.sha256,
    });
    const close = (evidence: (typeof file)[], note?: string) =>
      duties.close(owner, d.turn.id, { how: "done", evidence, ...(note ? { note } : {}) });
    expect(await refusal(close([], "Sent"))).toBe("proof_required");
    expect(await refusal(close([{ ...file, sha256: "0".repeat(64) }]))).toBe("evidence_unverified");
    expect(await refusal(close(Array.from({ length: 21 }, () => file)))).toBe("input_invalid");
    expect((await close([file])).turn).toMatchObject({ state: "done", evidence: [file] });
  });

  it("is listed only to those who may see its record", async () => {
    const secret = await duties.add(
      head,
      input({ record: agreement("agr_2"), ownerId: "usr_other", title: "Secret duty" }),
    );
    const all = async (c: KernelContext, q: { limit?: number; ownerId?: string } = {}) => {
      const out: string[] = [];
      let after: string | undefined;
      do {
        const p = await duties.upcoming(c, {
          type: "agreement",
          ...q,
          ...(after ? { after } : {}),
        });
        out.push(...p.items.map((x) => x.id));
        after = p.next;
      } while (after);
      return out;
    };
    expect(await all(head)).toContain(secret.id);
    expect(await all(as("usr_other"))).toEqual([secret.id]);
    expect(await all(owner)).not.toContain(secret.id);
    expect(await all(as("usr_nobody"))).toEqual([]);
    expect(await all(as("usr_head", "tnt_b"))).toEqual([]);
    // The same in pages of one, in order and without a gap.
    expect(await all(head, { limit: 1 })).toEqual(await all(head));
    expect(await all(head, { ownerId: "usr_other" })).toEqual([secret.id]);
    expect(await refusal(duties.ofRecord(owner, agreement("agr_2")))).toBe("NotFoundError");
    expect(await refusal(duties.assign(owner, secret.id, "usr_owner"))).toBe("NotFoundError");
    expect((await duties.upcoming(head, { type: "agreement", until: "2027-01-14" })).items).toEqual(
      [],
    );
    expect(await refusal(duties.upcoming(head, { type: "agreement", after: "x" }))).toBe(
      "input_invalid",
    );
    // A cursor names a duty of the page, and there is none where nothing may be seen.
    const one = await duties.upcoming(owner, { type: "agreement", limit: 1 });
    expect(one.next).toBe(`${one.items[0]!.turn.dueOn}.${one.items[0]!.turn.id}`);
    expect(await duties.upcoming(as("usr_nobody"), { type: "agreement" })).toEqual({ items: [] });
    // Many duties of records that the caller may not see do not cost one question each.
    asked = 0;
    await all(as("usr_other"));
    expect(asked).toBe(1);
  });

  it("goes to another person together with the inbox item, and ends with a reason", async () => {
    const d = await duties.add(head, input());
    expect(await refusal(duties.assign(head, d.id, "usr_other"))).toBe("owner_cannot_see");
    expect(await duties.assign(head, d.id, "usr_second")).toMatchObject({ ownerId: "usr_second" });
    expect((await items(d.turn.id)).map((i) => i.assignee_id)).toEqual(["usr_second"]);
    expect(await refusal(duties.close(owner, d.turn.id, { how: "done", note: "x" }))).toBe(
      "IPB-UX-011",
    );
    expect(await refusal(duties.end(head, d.id, " "))).toBe("input_invalid");
    expect((await duties.end(head, d.id, "The agreement was replaced")).endedAt).toBeDefined();
    expect((await items(d.turn.id)).map((i) => i.resolution)).toEqual(["not_needed"]);
    expect(await refusal(duties.end(head, d.id, "again"))).toBe("duty_ended");
    expect(await refusal(duties.assign(head, d.id, "usr_owner"))).toBe("duty_ended");
    const kept = db.kernel.mutate(
      head,
      (tx) =>
        tx.query("update workflow.record_duty_turn set note = 'other' where id = $1", [d.turn.id]),
      { action: "test" },
    );
    await expect(kept).rejects.toThrow(/closed turn/);
  });

  it("moves off a holiday of the State, and waits for the list of a year that is not there", async () => {
    const list = { state: "MH", weeklyOff: "SUN" as const, holidays: ["2027-01-26"] };
    calendars.set("MH", holidayListCalendar({ ...list, years: [2027] }));
    const yearly = (onHoliday: "next" | "previous") =>
      input({
        recurrence: { kind: "interval", every: { count: 1, unit: "years" }, anchor: "2027-01-26" },
        state: "MH",
        onHoliday,
      });
    const before = await duties.add(head, yearly("previous"));
    expect(before.turn).toMatchObject({ fallsOn: "2027-01-26", dueOn: "2027-01-25" });
    const d = await duties.add(head, yearly("next"));
    expect(d.turn).toMatchObject({ fallsOn: "2027-01-26", dueOn: "2027-01-27" });
    // Closed early, the next one is a year later, and its list does not exist yet.
    const { next } = await duties.close(owner, d.turn.id, { how: "done", note: "Filed" });
    expect(next).toMatchObject({
      fallsOn: "2028-01-26",
      dueOn: "2028-01-26",
      awaitsCalendar: true,
    });
    expect((await duties.remind(job)).moved).toBe(0);
    calendars.set(
      "MH",
      holidayListCalendar({ ...list, years: [2027, 2028], holidays: ["2027-01-26", "2028-01-26"] }),
    );
    expect((await duties.remind(job)).moved).toBe(1);
    const find = async () =>
      (await duties.upcoming(head, { type: "agreement" })).items.find((x) => x.id === d.id)!.turn;
    expect(await find()).toMatchObject({ dueOn: "2028-01-27", awaitsCalendar: false });
    const without = new RecordDuties({
      kernel: db.kernel,
      audit: db.audit,
      inbox,
      records: { allowed: async (_c, _w, _t, refs) => refs },
      deepLink: () => "/",
      now: () => clock,
    });
    expect(await refusal(without.add(head, yearly("next")))).toBe("calendar_required");
  });

  it("reminds once, when the day is near, and corrects an item whose day moved", async () => {
    const d = await duties.add(head, input({ recurrence: { kind: "once", on: "2027-03-20" } }));
    // The 3rd of April 2027 is a Saturday; Kerala's list is missing.
    const kl = await duties.add(
      head,
      input({
        recurrence: { kind: "once", on: "2027-04-03" },
        state: "KL",
        onHoliday: "next",
        remindDays: 30,
      }),
    );
    await duties.remind(job);
    expect(await items(d.turn.id)).toEqual([]);
    clock = new Date("2027-03-13T06:00:00Z");
    expect(await refusal(duties.remind(head))).toBe("IPB-SEC-005");
    expect((await duties.remind(job)).raised).toBeGreaterThanOrEqual(2);
    const run = { moved: 0, raised: 0, unseen: [], failed: [] };
    expect(await duties.remind(job)).toEqual(run);
    expect(await items(d.turn.id)).toHaveLength(1);
    expect((await items(kl.turn.id)).map((i) => i.title)).toEqual(["A duty is due on 2027-04-03"]);
    calendars.set(
      "KL",
      holidayListCalendar({ state: "KL", weeklyOff: "SAT_SUN", years: [2027], holidays: [] }),
    );
    expect(await duties.remind(job)).toEqual({ ...run, moved: 1, raised: 1 });
    expect(await items(kl.turn.id)).toEqual([
      { assignee_id: "usr_owner", title: "A duty is due on 2027-04-03", resolution: "moved" },
      { assignee_id: "usr_owner", title: "A duty is due on 2027-04-05", resolution: null },
    ]);
    clock = new Date("2027-03-21T06:00:00Z");
    const late = (await duties.upcoming(owner, { type: "agreement" })).items.find(
      (x) => x.id === d.id,
    );
    expect(late!.late).toBe(true);
  });

  it("tells nobody who may no longer see the record, and one failure does not stop the rest", async () => {
    const on = (o: Partial<DutyInput>) =>
      duties.add(head, input({ recurrence: { kind: "once", on: "2027-05-10" }, ...o }));
    const lost = await on({ ownerId: "usr_second" });
    const monthly = await on({
      ownerId: "usr_second",
      recurrence: { kind: "interval", every: { count: 1, unit: "days" }, anchor: "2027-05-10" },
    });
    const plain = await on({});
    // Its State's list fails, but only from the next run on.
    calendars.set(
      "KL",
      holidayListCalendar({ state: "KL", weeklyOff: "SUN", years: [2026], holidays: [] }),
    );
    const failing = await on({ state: "KL", onHoliday: "next" });
    await db.admin.query("update workflow.record_duty set state = 'XX' where id = $1", [
      failing.id,
    ]);
    clock = new Date("2027-05-05T06:00:00Z");
    readers["agr_1"] = readers["agr_1"]!.filter((u) => u !== "usr_second");
    try {
      const run = await duties.remind(job);
      expect(run.unseen.map((u) => u.dutyId).sort()).toEqual([lost.id, monthly.id].sort());
      expect(run.failed.map((f) => f.state)).toEqual(["XX"]);
      expect(await items(lost.turn.id)).toEqual([]);
      expect(await items(plain.turn.id)).toHaveLength(1);
      expect(await items(failing.turn.id)).toHaveLength(1);
      // The next turn, raised by somebody else, does not reach that owner either.
      const { next } = await duties.close(head, monthly.turn.id, { how: "done", note: "Sent" });
      expect(next).toMatchObject({ fallsOn: "2027-05-11" });
      expect(await items(next!.id)).toEqual([]);
      // Once somebody else owns it, the next run tells them.
      await duties.assign(head, lost.id, "usr_owner");
      await duties.remind(job);
      expect((await items(lost.turn.id)).map((i) => i.assignee_id)).toEqual(["usr_owner"]);
    } finally {
      readers["agr_1"]!.push("usr_second");
    }
  });

  it("does not let a former owner close it, also when the change comes in between", async () => {
    const d = await duties.add(head, input({ recurrence: { kind: "once", on: "2027-08-01" } }));
    const key = "tenant/tnt_a/duty/01JTEST00000000000000000CB.pdf";
    const body = new TextEncoder().encode("%PDF-1.4 synthetic 2\n");
    const file = { storageKey: key, sha256: sha256Hex(body) };
    await storage.put(key, body, {
      bucketClass: "CONFIDENTIAL",
      contentType: "application/pdf",
      sha256: file.sha256,
    });
    meanwhile = () => duties.assign(head, d.id, "usr_second");
    expect(await refusal(duties.close(owner, d.turn.id, { how: "done", evidence: [file] }))).toBe(
      "IPB-UX-011",
    );
    expect(meanwhile).toBeUndefined();
    const [now] = (await duties.ofRecord(head, agreement("agr_1"))).filter((x) => x.id === d.id);
    expect(now).toMatchObject({ ownerId: "usr_second", turns: [{ state: "open" }] });
  });

  it("stays in its legal entity, and writes no title or note to the ledger", async () => {
    const inEntity = as("usr_head", "tnt_a", "ent_1");
    const later: Partial<DutyInput> = { recurrence: { kind: "once", on: "2027-06-15" } };
    const own = await duties.add(inEntity, input({ ...later, legalEntityId: "ent_1" }));
    expect(own.legalEntityId).toBe("ent_1");
    // Without the field it is the context's entity too, and never open to all of them.
    expect((await duties.add(inEntity, input(later))).legalEntityId).toBe("ent_1");
    expect(await refusal(duties.add(inEntity, input({ ...later, legalEntityId: "ent_2" })))).toBe(
      "entity_mismatch",
    );
    expect(await refusal(duties.add(head, input({ ...later, legalEntityId: "ent_1" })))).toBe(
      "entity_mismatch",
    );
    const ids = async (c: KernelContext) =>
      (await duties.ofRecord(c, agreement("agr_1"))).map((x) => x.id);
    expect(await ids(inEntity)).toContain(own.id);
    expect(await ids(head)).not.toContain(own.id);
    // A digest of words that somebody could guess is as good as the words (R1-D-678).
    const led = await db.admin.query<{ action: string; j: string }>(
      `select action, row_to_json(l)::text as j from audit.ledger l where action like 'workflow.duty.%'`,
    );
    expect(new Set(led.rows.map((r) => r.action.split(".").at(-1)))).toEqual(
      new Set(["add", "turn", "close", "assign", "end", "remind"]),
    );
    for (const r of led.rows) {
      expect(r.j).not.toMatch(/Meena|Sent|Paused|replaced/);
    }
  });
});
