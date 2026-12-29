// R1-D-721 (beside PR-FBX-117): a timer's handler sees the rows of every branch. One that saw none
// would answer "stale", and the timer would be over without an error.
import { afterAll, beforeAll, expect, it } from "vitest";
import { startPostgres, type TestDatabase } from "@infrabyx/testing";
import { timerContext } from "../timers.js";

let db: TestDatabase;
beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(`
    create schema loans;
    grant usage on schema loans to app_rw, app_ro;
    create table loans.account (id text primary key, tenant_id text not null, branch_id text);
    alter table loans.account enable row level security;
    alter table loans.account force row level security;
    create policy account_t on loans.account for all
      using (tenant_id = current_setting('app.tenant_id', true) and tenancy.branch_allowed(branch_id));
    grant select on loans.account to app_rw, app_ro;
    insert into loans.account values ('a1', 'tnt_a', 'br_north'), ('a2', 'tnt_a', null),
      ('b1', 'tnt_b', 'br_north');`);
});
afterAll(async () => db?.end());

it("a timer's handler sees the rows of every branch of its own tenant", async () => {
  const seen = await db.kernel.read(timerContext("tnt_a"), async (tx) =>
    (await tx.query<{ id: string }>("select id from loans.account order by id")).rows.map(
      (r) => r.id,
    ),
  );
  expect(seen).toEqual(["a1", "a2"]);
});
