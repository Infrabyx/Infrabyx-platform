// Tenant keys with a replica in the recovery region (PR-FBX-110 (3)), against `KmsStub`.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AwsKms, type AwsKmsOptions } from "../aws-kms.js";
import { KmsStub } from "./kms-stub.js";

const HOME = "ap-south-1";
const DR = "ap-south-2";
const ALIAS = "alias/ipb/tenant/tnt_a";
const DAY = 86_400_000;
const stub = new KmsStub();

beforeAll(() => stub.start());
afterAll(() => stub.stop());
beforeEach(() => stub.reset());

const kms = (o: Partial<AwsKmsOptions> = {}) =>
  AwsKms.create({
    region: HOME,
    endpoint: stub.endpoint,
    credentials: { accessKeyId: "test", secretAccessKey: "test" },
    replicaWaitMs: 1500,
    ...o,
  });
const replicated = () => kms({ replicaRegion: DR });
const inDays = (date: string) => Math.round((Date.parse(date) - Date.now()) / DAY);

describe("AwsKms without replicaRegion", () => {
  it("makes the same single-Region key, with the same calls, as before", async () => {
    const { keyId } = await (await kms()).createTenantKey("tnt_a");
    expect(stub.calls.map((c) => `${c.region} ${c.op}`)).toEqual([
      `${HOME} DescribeKey`,
      `${HOME} CreateKey`,
      `${HOME} EnableKeyRotation`,
      `${HOME} CreateAlias`,
    ]);
    expect(stub.calls[1]?.body).not.toHaveProperty("MultiRegion");
    expect(await (await kms()).createTenantKey("tnt_a")).toEqual({ keyId });
  });

  it("still finds a multi-Region key that an operator made first", async () => {
    const k = stub.add({ region: HOME, multiRegion: true });
    stub.aliases.set(`${HOME} ${ALIAS}`, k.id);
    expect(await (await kms()).createTenantKey("tnt_a")).toEqual({ keyId: k.id });
    expect(stub.writes()).toEqual([]);
  });

  it("schedules a single-Region key's deletion with one call, as before", async () => {
    const p = await kms();
    const { keyId } = await p.createTenantKey("tnt_a");
    stub.calls = [];
    expect(inDays((await p.scheduleKeyDeletion(keyId, 30)).deletionDate)).toBe(30);
    expect(stub.calls.map((c) => c.op)).toEqual(["ScheduleKeyDeletion"]);
  });
});

describe("AwsKms with replicaRegion", () => {
  it.each(["us-east-1", "eu-west-1", HOME, ""])("refuses the replica region %o", async (r) => {
    await expect(kms({ replicaRegion: r })).rejects.toMatchObject({ code: "IPB-PORT-005" });
  });

  it("makes one key with the same id, tags, policy and alias in both regions", async () => {
    const p = await replicated();
    const { keyId } = await p.createTenantKey("tnt_a");
    const [home, dr] = [stub.copy(HOME, ALIAS), stub.copy(DR, ALIAS)];
    expect(keyId).toMatch(/^mrk-/);
    expect([home?.id, dr?.id]).toEqual([keyId, keyId]);
    expect([home?.type, dr?.type]).toEqual(["PRIMARY", "REPLICA"]);
    expect(home?.rotation).toBe(true);
    expect(dr?.tags).toEqual(home?.tags);
    expect(dr?.tags).toContainEqual({ TagKey: "ipb:tenant_id", TagValue: "tnt_a" });
    expect(dr?.description).toBe(home?.description);
    stub.calls = [];
    expect(await p.createTenantKey("tnt_a")).toEqual({ keyId });
    expect(stub.writes()).toEqual([]);
  });

  it("does the same for a sealed store's key", async () => {
    const { keyId } = await (await replicated()).createSealedStoreKey("tnt_a", "case_notes");
    expect(stub.copy(DR, "alias/ipb/sealed/case_notes/tnt_a")?.id).toBe(keyId);
  });

  it("waits while the replica is not there yet, or still Creating", async () => {
    stub.newReplica = { hidden: 1, creating: 1 };
    const { keyId } = await (await replicated()).createTenantKey("tnt_a");
    expect(stub.copy(DR, keyId)?.state).toBe("Enabled");
    expect(stub.copy(DR, ALIAS)?.id).toBe(keyId);
  });

  it("answers `replica_creating` when the wait ends, and the next run finishes the work", async () => {
    stub.newReplica = { hidden: 0, creating: 3 };
    const p = await kms({ replicaRegion: DR, replicaWaitMs: 1 });
    await expect(p.createTenantKey("tnt_a")).rejects.toMatchObject({
      code: "IPB-KMS-001",
      meta: { reason: "replica_creating" },
    });
    expect(stub.copy(DR, ALIAS)).toBeUndefined();
    const { keyId } = await (await replicated()).createTenantKey("tnt_a");
    expect(stub.copy(DR, ALIAS)?.id).toBe(keyId);
    expect(stub.keys).toHaveLength(2);
  });

  it.each(["GetKeyPolicy", "ReplicateKey", "CreateAlias"])(
    "a run that stopped at %s is finished by the next one, with the same key",
    async (at) => {
      const p = await replicated();
      stub.fail = (region, op) =>
        op === at && (at !== "CreateAlias" || region === DR) ? "AccessDeniedException" : undefined;
      await expect(p.createTenantKey("tnt_a")).rejects.toMatchObject({
        name: "AccessDeniedException",
      });
      const first = stub.copy(HOME, ALIAS)?.id;
      stub.fail = () => undefined;
      expect(await p.createTenantKey("tnt_a")).toEqual({ keyId: first });
      expect(stub.copy(DR, ALIAS)?.id).toBe(first);
      expect(stub.keys).toHaveLength(2);
    },
  );

  it("leaves no key behind when it stops before the alias", async () => {
    const p = await replicated();
    stub.fail = (_r, op) => (op === "EnableKeyRotation" ? "AccessDeniedException" : undefined);
    for (let i = 0; i < 2; i += 1)
      await expect(p.createTenantKey("tnt_a")).rejects.toMatchObject({
        name: "AccessDeniedException",
      });
    expect(stub.keys.map((k) => k.state)).toEqual(["PendingDeletion", "PendingDeletion"]);
    // After an unclear answer the alias may name the key, so it stays.
    stub.reset();
    stub.fail = (_r, op) => (op === "CreateAlias" ? "KMSInternalException" : undefined);
    await expect(p.createTenantKey("tnt_a")).rejects.toMatchObject({
      name: "KMSInternalException",
    });
    expect(stub.keys.map((k) => k.state)).toEqual(["Enabled"]);
  });

  it("two runs that make a new tenant's key at the same time end with one key", async () => {
    const p = await replicated();
    const both = await Promise.all([p.createTenantKey("tnt_a"), p.createTenantKey("tnt_a")]);
    const used = stub.copy(HOME, ALIAS)!.id;
    expect(both).toEqual([{ keyId: used }, { keyId: used }]);
    expect(stub.copy(DR, ALIAS)?.id).toBe(used);
    for (const k of stub.keys) expect(k.state).toBe(k.id === used ? "Enabled" : "PendingDeletion");
  });

  it("gives no key out after both regions made one at the same moment", async () => {
    const here = await replicated();
    const there = await kms({ region: DR, replicaRegion: HOME });
    await Promise.allSettled([here.createTenantKey("tnt_a"), there.createTenantKey("tnt_a")]);
    if (stub.copy(HOME, ALIAS)?.id !== stub.copy(DR, ALIAS)?.id)
      for (const p of [here, there])
        await expect(p.createTenantKey("tnt_a")).rejects.toMatchObject({
          meta: { reason: "replica_conflict" },
        });
  });

  it("two runs at the same time make one replica", async () => {
    const k = stub.add({ region: HOME, multiRegion: true });
    stub.aliases.set(`${HOME} ${ALIAS}`, k.id);
    const p = await replicated();
    const both = await Promise.all([p.createTenantKey("tnt_a"), p.createTenantKey("tnt_a")]);
    expect(both).toEqual([{ keyId: k.id }, { keyId: k.id }]);
    expect(stub.keys).toHaveLength(2);
  });

  it("gives an operator's own multi-Region key its replica, under that key's policy", async () => {
    const k = stub.add({ region: HOME, multiRegion: true, policy: "narrow-policy" });
    stub.aliases.set(`${HOME} ${ALIAS}`, k.id);
    await (await replicated()).createTenantKey("tnt_a");
    expect(stub.copy(DR, ALIAS)).toMatchObject({ id: k.id, policy: "narrow-policy" });
  });

  it("leaves a single-Region key alone and says so", async () => {
    await (await kms()).createTenantKey("tnt_a");
    stub.calls = [];
    const e: unknown = await (await replicated()).createTenantKey("tnt_a").catch((x: unknown) => x);
    expect(e).toMatchObject({ code: "IPB-PORT-001", meta: { reason: "single_region_key" } });
    expect(String((e as Error).message)).toMatch(/single-Region key/);
    expect(stub.writes()).toEqual([]);
  });

  it("refuses an alias in the recovery region that names another key, and moves nothing", async () => {
    const other = stub.add({ region: DR, multiRegion: true });
    stub.aliases.set(`${DR} ${ALIAS}`, other.id);
    const p = await replicated();
    // Nothing is made while the alias is taken there ...
    await expect(p.createTenantKey("tnt_a")).rejects.toMatchObject({
      meta: { reason: "replica_conflict" },
    });
    expect(stub.writes()).toEqual([]);
    // ... nor is the alias moved when this region has its own key.
    const k = stub.add({ region: HOME, multiRegion: true });
    stub.aliases.set(`${HOME} ${ALIAS}`, k.id);
    await expect(p.createTenantKey("tnt_a")).rejects.toMatchObject({
      meta: { reason: "replica_conflict" },
    });
    expect(stub.aliases.get(`${DR} ${ALIAS}`)).toBe(other.id);
  });

  it.each([
    [HOME, "Disabled", "disabled"],
    [HOME, "PendingReplicaDeletion", "pending_deletion"],
    [HOME, "PendingDeletion", "pending_deletion"],
    [DR, "Disabled", "disabled"],
    [DR, "PendingDeletion", "pending_deletion"],
  ])("refuses when the copy in %s is %s", async (region, state, reason) => {
    const p = await replicated();
    const { keyId } = await p.createTenantKey("tnt_a");
    stub.copy(region, keyId)!.state = state;
    stub.calls = [];
    await expect(p.createTenantKey("tnt_a")).rejects.toMatchObject({
      code: "IPB-KMS-001",
      meta: { reason },
    });
    expect(stub.writes()).toEqual([]);
  });

  it("finds the same key when the adapter runs in the recovery region", async () => {
    const { keyId } = await (await replicated()).createTenantKey("tnt_a");
    stub.calls = [];
    const there = await kms({ region: DR, replicaRegion: HOME });
    expect(await there.createTenantKey("tnt_a")).toEqual({ keyId });
    // Also while the primary's region is lost.
    stub.fail = (region) => (region === HOME ? "KMSInternalException" : undefined);
    expect(await there.createTenantKey("tnt_a")).toEqual({ keyId });
    expect(stub.writes()).toEqual([]);
  });
});

describe("deleting a multi-Region key", () => {
  const usable = async (region: string, keyId: string) =>
    (await kms({ region })).decrypt(keyId, new Uint8Array([1])).then(
      () => true,
      () => false,
    );

  it("schedules every copy, so the tenant cannot be read in either region", async () => {
    const { keyId } = await (await replicated()).createTenantKey("tnt_a");
    expect([await usable(HOME, keyId), await usable(DR, keyId)]).toEqual([true, true]);
    // The option plays no part: the key itself says where its copies are.
    const { deletionDate } = await (await kms()).scheduleKeyDeletion(keyId, 30);
    expect([await usable(HOME, keyId), await usable(DR, keyId)]).toEqual([false, false]);
    expect(stub.copy(HOME, keyId)?.state).toBe("PendingReplicaDeletion");
    expect(stub.copy(DR, keyId)?.state).toBe("PendingDeletion");
    // 30 days for the replica, and only then the primary's 30.
    expect(inDays(deletionDate)).toBe(60);
    for (const c of stub.calls.filter((x) => x.op === "ScheduleKeyDeletion"))
      expect(c.body).toMatchObject({ PendingWindowInDays: 30 });
  });

  it("does the same from the recovery region, by the key's ARN there", async () => {
    const { keyId } = await (await replicated()).createTenantKey("tnt_a");
    const p = await kms({ region: DR });
    await p.scheduleKeyDeletion(stub.arn({ region: DR, id: keyId }), 30);
    expect([await usable(HOME, keyId), await usable(DR, keyId)]).toEqual([false, false]);
  });

  it("fails when one copy is left, and the next call finishes it", async () => {
    const { keyId } = await (await replicated()).createTenantKey("tnt_a");
    const p = await kms();
    stub.fail = (region, op) =>
      region === DR && op === "ScheduleKeyDeletion" ? "AccessDeniedException" : undefined;
    await expect(p.scheduleKeyDeletion(keyId, 30)).rejects.toMatchObject({
      code: "IPB-KMS-001",
      meta: { reason: "replica_not_scheduled" },
    });
    expect([await usable(HOME, keyId), await usable(DR, keyId)]).toEqual([false, true]);
    stub.fail = () => undefined;
    expect(inDays((await p.scheduleKeyDeletion(keyId, 30)).deletionDate)).toBe(60);
    expect(await usable(DR, keyId)).toBe(false);
    // Once all are scheduled, the call answers the same again.
    expect(inDays((await p.scheduleKeyDeletion(keyId, 30)).deletionDate)).toBe(60);
  });

  it("tries the other copy when the named one refuses, and says that one is left", async () => {
    const { keyId } = await (await replicated()).createTenantKey("tnt_a");
    const p = await kms();
    stub.fail = (region, op) =>
      region === HOME && op === "ScheduleKeyDeletion" ? "AccessDeniedException" : undefined;
    await expect(p.scheduleKeyDeletion(keyId, 30)).rejects.toMatchObject({
      meta: { reason: "replica_not_scheduled" },
    });
    expect([await usable(HOME, keyId), await usable(DR, keyId)]).toEqual([true, false]);
  });

  it.each([true, false])(
    "finishes from the recovery region when its own copy is gone already (ARN: %s)",
    async (byArn) => {
      const { keyId } = await (await replicated()).createTenantKey("tnt_a");
      const id = byArn ? stub.arn({ region: DR, id: keyId }) : keyId;
      stub.keys = stub.keys.filter((k) => k.region !== DR);
      const p = await kms({ region: DR });
      expect(inDays((await p.scheduleKeyDeletion(id, 30)).deletionDate)).toBe(30);
      expect(await usable(HOME, keyId)).toBe(false);
    },
  );

  it("does not report success when the copies cannot be listed", async () => {
    const { keyId } = await (await replicated()).createTenantKey("tnt_a");
    stub.fail = (_r, op) => (op === "DescribeKey" ? "AccessDeniedException" : undefined);
    await expect((await kms()).scheduleKeyDeletion(keyId, 30)).rejects.toMatchObject({
      meta: { reason: "replica_not_scheduled" },
    });
    expect(stub.copy(HOME, keyId)?.state).toBe("PendingReplicaDeletion");
  });

  it("answers 30 days for a multi-Region key without a replica", async () => {
    const k = stub.add({ region: HOME, multiRegion: true });
    expect(inDays((await (await kms()).scheduleKeyDeletion(k.id, 30)).deletionDate)).toBe(30);
  });

  it("schedules nothing for another number of days, or for a key that is not there", async () => {
    const { keyId } = await (await replicated()).createTenantKey("tnt_a");
    stub.calls = [];
    const p = await kms();
    await expect(p.scheduleKeyDeletion(keyId, 7)).rejects.toMatchObject({ code: "IPB-PORT-003" });
    expect(stub.calls).toHaveLength(0);
    await expect(p.scheduleKeyDeletion(`mrk-${"f".repeat(32)}`, 30)).rejects.toMatchObject({
      name: "NotFoundException",
    });
  });

  it("is not a tenant key again after its deletion is scheduled", async () => {
    const p = await replicated();
    const { keyId } = await p.createTenantKey("tnt_a");
    await p.scheduleKeyDeletion(keyId, 30);
    await expect(p.createTenantKey("tnt_a")).rejects.toMatchObject({
      meta: { reason: "pending_deletion" },
    });
  });
});
