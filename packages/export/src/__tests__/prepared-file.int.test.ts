// PR-FBX-929 (R1-D-750): the versions of a file that a person uploads, and the record of the upload.
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { PreparedFiles } from "../prepared-file.js";

let db: TestDatabase;
let files: PreparedFiles;
let records: string;
const of = { series: "las.annex3", ref: "2027-Q1", fileName: "annex3.csv" };
const render = async () => new TextEncoder().encode(records);
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const person = {
  ...withTenant("tnt_a"),
  principal: { id: "usr_a", type: "user" as const, roles: ["ORG_ADMIN"] },
};
const upload = { portal: "Example exchange", reference: "ACK-1", filedOn: "2027-04-10" };
beforeAll(async () => {
  db = await startPostgres();
  files = new PreparedFiles({
    kernel: db.kernel,
    audit: db.audit,
    now: () => new Date("2027-04-10T20:00:00Z"), // 11 April in India
  });
});
afterAll(async () => db?.end());
beforeEach(async () => {
  records = "isin,units\nINE000A01001,10\n";
  await db.admin.query("truncate export.prepared_file cascade");
});

it("keeps a version for each change, and the same one while nothing has changed", async () => {
  const one = await files.build(person, of, render);
  expect(one).toMatchObject({ isNew: true, file: { version: 1, bytes: records.length } });
  expect(await files.build(person, of, render)).toMatchObject({
    isNew: false,
    file: { id: one.file.id },
  });
  expect(text((await files.again(person, one.file.id, render)).body)).toBe(records);
  records += "INE000A01002,5\n";
  await expect(files.again(person, one.file.id, render)).rejects.toMatchObject({ reason: "stale" });
  const two = await files.build(person, of, render);
  expect(two).toMatchObject({ isNew: true, file: { version: 2 } });
  expect((await files.list(person, { series: "las.annex3" })).map((f) => f.version)).toEqual([
    2, 1,
  ]);
});

it("records an upload of the newest version only, while it is not stale, once", async () => {
  const one = (await files.build(person, of, render)).file;
  const { id } = await files.filed(person, one.id, upload, render);
  await expect(files.filed(person, one.id, upload, render)).rejects.toMatchObject({
    reason: "filed_already",
  });
  records += "INE000A01002,5\n";
  const again = { ...upload, reference: "ACK-2" };
  await expect(files.filed(person, one.id, again, render)).rejects.toMatchObject({
    reason: "stale",
  });
  const two = (await files.build(person, of, render)).file;
  await expect(files.filed(person, one.id, again, render)).rejects.toMatchObject({
    reason: "superseded",
  });
  await files.filed(person, two.id, { ...again, filedOn: "2027-04-11" }, render);
  const list = await files.list(person, of);
  expect(list.map((f) => f.filings.map((x) => x.reference))).toEqual([["ACK-2"], ["ACK-1"]]);
  expect(list[1]!.filings[0]).toMatchObject({ id, filedOn: "2027-04-10", recordedBy: "usr_a" });
});

it("only a person records an upload, and never one of tomorrow", async () => {
  const { id } = (await files.build(person, of, render)).file;
  for (const ctx of [
    { ...person, principal: { id: "svc_x", type: "service" as const, roles: ["ORG_ADMIN"] } },
    { ...person, breakGlassGrantId: "bgg_1" },
  ])
    expect(() => files.filed(ctx, id, upload, render)).toThrow();
  for (const wrong of [
    { filedOn: "2027-04-12" },
    { filedOn: "10/04/2027" },
    { portal: " " },
    { reference: "a\nb" },
  ])
    expect(() => files.filed(person, id, { ...upload, ...wrong }, render)).toThrow(RangeError);
});

it("another tenant and another legal entity see nothing, and the rows cannot be changed", async () => {
  const entity = { ...person, entityId: "ent_1" };
  const mine = (await files.build(entity, of, render)).file;
  expect(mine.version).toBe(1);
  expect((await files.build(person, of, render)).file.version).toBe(1);
  for (const ctx of [person, { ...person, entityId: "ent_2" }, { ...entity, tenantId: "tnt_b" }])
    await expect(files.again(ctx, mine.id, render)).rejects.toThrow("no such file");
  await expect(
    db.kernel.mutate(
      person,
      async (tx) => {
        await db.audit.record(tx, { action: "test.change", resourceType: "t", resourceId: "t" });
        await tx.query("update export.prepared_file set version = 9");
      },
      { action: "test.change" },
    ),
  ).rejects.toThrow("permission denied");
});
