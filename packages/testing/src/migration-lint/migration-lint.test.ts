import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lintDir, lintSql, recordChecksums, type RuleId } from "./index.js";

const HEAD = "set lock_timeout = '5s';\nset statement_timeout = '60s';\n";
const rules = async (sql: string, head = HEAD) =>
  (await lintSql("t.sql", head + sql)).filter((f) => f.severity === "error").map((f) => f.rule);
const codes = async (sql: string) => (await lintSql("t.sql", HEAD + sql)).map((f) => f.code);

describe("@IPB-09-AT-11 migration lint examples", () => {
  const cases: Array<[string, RuleId[] | "pass"]> = [
    ["ALTER TABLE cases.case DISABLE ROW LEVEL SECURITY;", ["forbidden"]],
    ["CREATE INDEX idx ON cases.case(status);", ["index-concurrently"]],
    ["ALTER TABLE cases.case RENAME COLUMN status TO state;", ["rename-forbidden"]],
    [
      "ALTER TABLE cases.case ADD COLUMN state text; COMMENT ON COLUMN cases.case.state IS 'dataclass:INTERNAL'; ALTER TABLE cases.case DROP COLUMN status;",
      ["no-expand-contract-same-release"],
    ],
    ["ALTER TABLE cases.case ALTER COLUMN amount SET NOT NULL;", ["not-null-two-step"]],
  ];
  for (const [sql, want] of cases) {
    it(sql, async () => {
      expect(await rules(sql)).toEqual(want);
    });
  }
  it("CREATE INDEX CONCURRENTLY with lock_timeout set passes", async () => {
    expect(
      await rules(
        "CREATE INDEX CONCURRENTLY idx ON cases.case(status);",
        `-- infrabyx:no-transaction\n${HEAD}`,
      ),
    ).toEqual([]);
  });
  it("forbidden statements fail with IPB-ENG-004", async () => {
    expect(await codes("ALTER TABLE cases.case DISABLE ROW LEVEL SECURITY;")).toEqual([
      "IPB-ENG-004",
    ]);
  });
});

describe("@IPB-01-AT-11 extension whitelist", () => {
  it("CREATE EXTENSION postgis fails with IPB-DB-001; whitelisted extensions pass", async () => {
    expect(await codes("CREATE EXTENSION postgis;")).toEqual(["IPB-DB-001"]);
    expect(
      await rules(
        "CREATE EXTENSION IF NOT EXISTS pgcrypto; CREATE EXTENSION IF NOT EXISTS vector;",
      ),
    ).toEqual([]);
    expect(await codes("CREATE EXTENSION pg_graphql;")).toEqual(["IPB-DB-002"]);
  });
});

describe("IPB-09 §09.4.6.2 rules and §09.4.6.3 forbidden operations", () => {
  const fail: Array<[string, RuleId]> = [
    [
      "create table cases.note (id text primary key, tenant_id text not null); comment on column cases.note.id is 'dataclass:INTERNAL'; comment on column cases.note.tenant_id is 'dataclass:INTERNAL';",
      "rls-required",
    ],
    ["create table cases.tag (id text primary key);", "data-class-tag"],
    [
      "alter table cases.case add constraint fk foreign key (owner) references tenancy.user (id);",
      "fk-not-valid",
    ],
    [
      "update cases.case set status = 'x'; create table cases.t (id text); comment on column cases.t.id is 'dataclass:INTERNAL';",
      "no-data-in-ddl",
    ],
    ["alter table cases.case alter column amount type bigint;", "type-change-forbidden"],
    ["alter table audit.ledger add constraint x check (true);", "audit-ledger-untouched"],
    ["alter table audit.ledger disable trigger ledger_no_update;", "audit-ledger-untouched"],
    [
      "insert into config.setting_value (id, key) values ('x', 'int.storage.retention.audit_days');",
      "object-lock-untouched",
    ],
    ["drop schema cases cascade;", "forbidden"],
    ["truncate cases.case;", "forbidden"],
    ["alter table cases.case no force row level security;", "forbidden"],
    ["alter role app_rw bypassrls;", "forbidden"],
    ["alter role app_rw superuser;", "forbidden"],
    ["do $$ begin create role x bypassrls; end $$;", "forbidden"],
    ["delete from audit.ledger;", "forbidden"],
    ["update audit.ledger set seq = 1;", "forbidden"],
    ["reindex table cases.case;", "forbidden"],
    ["vacuum full cases.case;", "forbidden"],
    ["cluster cases.case;", "forbidden"],
    ["update pg_catalog.pg_class set relrowsecurity = false;", "forbidden"],
    ["set session_replication_role = replica;", "forbidden"],
    [
      "create unlogged table cases.u (id text); comment on column cases.u.id is 'dataclass:INTERNAL';",
      "no-engine-specific",
    ],
    ["listen events;", "no-engine-specific"],
    ["create policy p on cases.case using (auth.uid() = owner);", "no-engine-specific"],
  ];
  for (const [sql, rule] of fail) {
    it(`${rule}: ${sql.slice(0, 70)}`, async () => {
      expect(await rules(sql)).toContain(rule);
    });
  }
  const pass = [
    "create table cases.note (id text primary key, tenant_id text not null); comment on column cases.note.id is 'dataclass:INTERNAL'; comment on column cases.note.tenant_id is 'dataclass:INTERNAL'; alter table cases.note enable row level security; alter table cases.note force row level security; create policy p on cases.note for all using (tenant_id = current_setting('app.tenant_id', true)); create index note_idx on cases.note (tenant_id);",
    "alter table cases.case add constraint fk foreign key (owner) references tenancy.user (id) not valid; alter table cases.case validate constraint fk;",
    "alter table cases.case add constraint amount_nn check (amount is not null) not valid; alter table cases.case validate constraint amount_nn; alter table cases.case alter column amount set not null;",
    "alter table cases.case add column notes text; comment on column cases.case.notes is 'dataclass:CONFIDENTIAL';",
    "alter table audit.ledger add column region text; comment on column audit.ledger.region is 'dataclass:INTERNAL';",
    "create role app_x nologin nobypassrls nosuperuser;",
  ];
  for (const sql of pass) {
    it(`passes: ${sql.slice(0, 70)}`, async () => {
      expect(await rules(sql)).toEqual([]);
    });
  }
  it("lock-timeout-set requires both timeouts", async () => {
    expect(await rules("select 1;", "set lock_timeout = '5s';\n")).toEqual(["lock-timeout-set"]);
  });
  it("drops warn without the migration:contract label", async () => {
    const f = await lintSql("t.sql", `${HEAD}alter table cases.case drop column legacy;`);
    expect(f.map((x) => [x.rule, x.severity])).toEqual([["drop-requires-contract-label", "warn"]]);
    expect(
      await lintSql("t.sql", `${HEAD}alter table cases.case drop column legacy;`, new Map(), {
        contractLabel: true,
      }),
    ).toEqual([]);
  });
  it("a parse error is reported", async () => {
    expect(await rules("creat tabel x;")).toEqual(["parse-error"]);
  });
});

describe("@IPB-09-AT-12 released migration immutability", () => {
  it("an edited file listed in checksums.json fails with IPB-ENG-005", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mig-"));
    await writeFile(join(dir, "0001_init.sql"), `${HEAD}select 1;\n`);
    expect(await recordChecksums(dir)).toEqual(["0001_init.sql"]);
    expect((await lintDir(dir)).findings).toEqual([]);
    await writeFile(join(dir, "0001_init.sql"), `${HEAD}select 2;\n`);
    expect((await lintDir(dir)).findings.map((f) => [f.rule, f.code])).toEqual([
      ["checksum-immutable", "IPB-ENG-005"],
    ]);
    expect(await recordChecksums(dir)).toEqual([]);
    expect(
      JSON.parse(await readFile(join(dir, "checksums.json"), "utf8"))["0001_init.sql"],
    ).toMatch(/^[0-9a-f]{64}$/);
  });
});

// Reviewed exceptions: a CHECK dropped and re-added wider in the same migration accepts every
// existing row (expand-only; as workflow/0002 and 0003, PL3-D-21). Only this exact warning is let
// through, and it must still be raised.
// Reviewed widenings: a check constraint dropped and re-added wider in the same migration, so no
// row becomes invalid and no contract step follows. Each entry: the file and its number of drops.
const WIDENED_CHECKS: Record<string, ReadonlyArray<readonly [string, number]>> = {
  // LawDocsComply PR-LDC-07 (R1-D-75): the external grantee kinds; and owner addition (A) to #203
  // (R1-D-286): 0031's no-second-approver-for-read check dropped, and its awaiting check replaced
  // by a wider one (add not valid, validate; every existing row passes).
  tenancy: [
    ["0016_grantee_kinds_breakglass_scope.sql", 1],
    ["0032_breakglass_tenant_read_two_approvers.sql", 2],
    // PR-FBX-79 (R1-D-413): not a widened check but the same kind of reviewed drop: 0035 builds
    // the per-entity unique index concurrently, then drops 0011's narrower one; no data and no
    // row's validity is lost (the PR carries `migration:contract`).
    ["0035_function_assignment_per_entity.sql", 1],
    // PR-OH-16 of 23 Dec (R1-D-543): the checkers a request may need, 1 to 3 widened to 1 to 15.
    ["0040_approval_required_checkers.sql", 1],
    // PR-OH-22 of 2 Dec (R1-D-582): up to ten levels, so the level and checker counts are wider.
    ["0046_approval_ten_levels.sql", 3],
    // PR-FBX-940 (R1-D-753): a link's right may be more than reading. The one right that the released
    // code can write (`directory.professional:read`) passes the new check, so an older app works on.
    ["0059_links_of_bound_clients.sql", 1],
    // PR-UDF-180 (R1-D-822): one more reason why an erasure is held, `exit`.
    ["0069_erasure_held_exit.sql", 1],
    // PR-FBX-2004 (R1-D-823): two more kinds of an outside reader.
    ["0071_external_grantee_kinds.sql", 1],
  ],
  // PR-042 (R1-D-95): the UNIT tier in the tier and scope checks of setting_value and setting_change.
  // PR-FBX-15 part (1) (R1-D-525): PRODUCT, BRANCH and ROLE in the tier and scope checks of
  // setting_value, setting_change and setting_version.
  config: [
    ["0005_unit_tier.sql", 4],
    ["0009_product_branch_role_tiers.sql", 6],
    // PR-EQ-032 (R1-D-586): a saved table layout may also be `spacious`.
    ["0013_table_layout_spacious.sql", 1],
    // PR-LD-07 (R1-D-619): one more kind of rule for the settings guard.
    ["0014_setting_guard_custom_fields.sql", 1],
    // Common part C6 (R1-D-727): the CLIENT tier in the same six checks as 0009.
    ["0017_client_tier.sql", 6],
  ],
  // PR-LDC-30 (R1-D-125, R1-D-133): not a widened check but the same kind of reviewed drop: the
  // concurrent GIN build drops only an invalid index a failed earlier run of this file left, then
  // builds it again; no data and no constraint is lost.
  // and PR-UDF-072 (R1-D-262): the security-event kind check widened to admit
  // connector.retrieval.host_refused (drop, add not valid, validate; every existing row passes).
  audit: [
    ["0011_business_ids_index.sql", 1],
    ["0013_security_event_retrieval_host.sql", 1],
    // PR-LD-20 (R1-D-674): `erasure_covers` in the same file has just made this policy; the relay still
    // tells of a break in the ledger of a closed workspace. No policy that has shipped is dropped.
    ["0016_workspace_erasure.sql", 1],
  ],
};

describe("PL1 migrations", () => {
  for (const p of ["tenancy", "audit", "config", "seed"]) {
    it(`${p} migrations lint clean and match their checksums`, async () => {
      const r = await lintDir(join(import.meta.dirname, "../../..", p, "migrations"));
      const widened = WIDENED_CHECKS[p] ?? [];
      const reviewed = (f: (typeof r.findings)[number]) =>
        f.rule === "drop-requires-contract-label" &&
        f.severity === "warn" &&
        widened.some(([w]) => f.file.endsWith(w));
      expect(r.findings.filter((f) => !reviewed(f))).toEqual([]);
      expect(r.findings.filter(reviewed).length).toBe(widened.reduce((a, [, k]) => a + k, 0));
      expect(r.files.length).toBeGreaterThan(0);
      // A file without a recorded checksum is not protected. `tenancy` 0038 was missed and stays so: the
      // secret scan reads its name beside the checksum as a key, and a shipped file keeps its name.
      const sums = JSON.parse(
        await readFile(
          join(import.meta.dirname, "../../..", p, "migrations/checksums.json"),
          "utf8",
        ),
      ) as Record<string, string>;
      expect(r.files.filter((f) => !(f in sums))).toEqual(
        p === "tenancy" ? ["0038_feed_key.sql"] : [],
      );
    });
  }
});
