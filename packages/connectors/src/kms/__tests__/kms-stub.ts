// A small AWS KMS over HTTP for the multi-Region cases (PR-FBX-110 (3)): one set of keys and aliases
// per region, with the states and refusals of the AWS KMS API reference. The region of a call is the
// one it is signed for. No cryptography: `Decrypt` only says whether the copy may be used.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface StubKey {
  id: string;
  region: string;
  multiRegion: boolean;
  type: "PRIMARY" | "REPLICA";
  state: string;
  description?: string;
  tags?: unknown;
  policy: string;
  rotation: boolean;
  /** `DescribeKey` calls that still answer NotFound, then Creating, before the copy is Enabled. */
  hidden: number;
  creating: number;
  deletionDate?: number;
}

type Body = Record<string, unknown>;
class Refused extends Error {
  constructor(override readonly name: string) {
    super(name);
  }
}

export class KmsStub {
  keys: StubKey[] = [];
  aliases = new Map<string, string>();
  calls: { region: string; op: string; body: Body }[] = [];
  /** Throw a `Refused` name to make a call fail. */
  fail: (region: string, op: string, body: Body) => string | undefined = () => undefined;
  newReplica = { hidden: 0, creating: 0 };
  private n = 0;
  private server: Server | undefined;

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += String(c)));
      req.on("end", () => {
        const op = String(req.headers["x-amz-target"]).replace("TrentService.", "");
        const region = /Credential=[^/]+\/\d+\/([^/]+)\//.exec(
          String(req.headers.authorization),
        )?.[1];
        res.setHeader("content-type", "application/x-amz-json-1.1");
        try {
          const body = JSON.parse(raw) as Body;
          this.calls.push({ region: String(region), op, body });
          const failure = this.fail(String(region), op, body);
          if (failure) throw new Refused(failure);
          res.end(JSON.stringify(this.answer(String(region), op, body)));
        } catch (e) {
          res.statusCode = 400;
          res.end(JSON.stringify({ __type: (e as Error).name, message: "stub" }));
        }
      });
    });
    await new Promise<void>((r) => this.server!.listen(0, "127.0.0.1", r));
  }
  async stop(): Promise<void> {
    await new Promise((r) => this.server?.close(r));
  }
  get endpoint(): string {
    return `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`;
  }
  reset(): void {
    this.keys = [];
    this.aliases.clear();
    this.calls = [];
    this.fail = () => undefined;
    this.newReplica = { hidden: 0, creating: 0 };
  }
  /** The calls that change something, as `region op`. */
  writes(): string[] {
    return this.calls
      .filter((c) => !/^(Describe|Get|Decrypt)/.test(c.op))
      .map((c) => `${c.region} ${c.op}`);
  }
  arn(k: Pick<StubKey, "region" | "id">): string {
    return `arn:aws:kms:${k.region}:000000000000:key/${k.id}`;
  }
  copy(region: string, ref: string): StubKey | undefined {
    const id = ref.startsWith("alias/")
      ? this.aliases.get(`${region} ${ref}`)
      : ref.replace(/^arn:aws:kms:[^:]+:\d+:key\//, "");
    return this.keys.find((k) => k.region === region && k.id === id);
  }
  add(k: Partial<StubKey> & { region: string }): StubKey {
    this.n += 1;
    const multi = k.multiRegion ?? false;
    const key: StubKey = {
      id: multi ? `mrk-${String(this.n).padStart(32, "0")}` : `0000-${this.n}`,
      multiRegion: multi,
      type: "PRIMARY",
      state: "Enabled",
      policy: "default-policy",
      rotation: false,
      hidden: 0,
      creating: 0,
      ...k,
    };
    this.keys.push(key);
    return key;
  }

  private metadata(k: StubKey) {
    const all = this.keys.filter((x) => x.id === k.id);
    const primary = all.find((x) => x.type === "PRIMARY");
    const ref = (x: StubKey) => ({ Arn: this.arn(x), Region: x.region });
    return {
      KeyId: k.id,
      Arn: this.arn(k),
      KeyState: k.state,
      MultiRegion: k.multiRegion,
      ...(k.deletionDate ? { DeletionDate: k.deletionDate } : {}),
      ...(k.multiRegion
        ? {
            MultiRegionConfiguration: {
              MultiRegionKeyType: k.type,
              ...(primary ? { PrimaryKey: ref(primary) } : {}),
              ReplicaKeys: all.filter((x) => x.type === "REPLICA").map(ref),
            },
          }
        : {}),
    };
  }

  private answer(region: string, op: string, b: Body): unknown {
    if (op === "CreateKey") {
      const k = this.add({
        region,
        multiRegion: b.MultiRegion === true,
        description: b.Description as string,
        tags: b.Tags,
      });
      return { KeyMetadata: this.metadata(k) };
    }
    if (op === "CreateAlias") {
      const at = `${region} ${String(b.AliasName)}`;
      if (this.aliases.has(at)) throw new Refused("AlreadyExistsException");
      const k = this.copy(region, String(b.TargetKeyId));
      if (!k) throw new Refused("NotFoundException");
      this.aliases.set(at, k.id);
      return {};
    }
    const k = this.copy(region, String(b.KeyId));
    if (!k) throw new Refused("NotFoundException");
    const pending = k.state.startsWith("Pending");
    switch (op) {
      case "DescribeKey": {
        if (k.hidden > 0) {
          k.hidden -= 1;
          throw new Refused("NotFoundException");
        }
        const answer = { KeyMetadata: this.metadata(k) };
        if (k.state === "Creating" && --k.creating <= 0) k.state = "Enabled";
        return answer;
      }
      case "EnableKeyRotation":
        k.rotation = true;
        return {};
      case "GetKeyPolicy":
        return { Policy: k.policy, PolicyName: "default" };
      case "ReplicateKey": {
        if (k.state === "Disabled") throw new Refused("DisabledException");
        if (pending) throw new Refused("KMSInvalidStateException");
        const to = String(b.ReplicaRegion);
        if (this.copy(to, k.id)) throw new Refused("AlreadyExistsException");
        const r = this.add({
          region: to,
          multiRegion: true,
          id: k.id,
          type: "REPLICA",
          rotation: k.rotation,
          policy: (b.Policy as string | undefined) ?? "default-policy",
          description: b.Description as string,
          tags: b.Tags,
          ...this.newReplica,
          state: this.newReplica.creating > 0 ? "Creating" : "Enabled",
        });
        return { ReplicaKeyMetadata: this.metadata(r) };
      }
      case "ScheduleKeyDeletion": {
        if (pending) throw new Refused("KMSInvalidStateException");
        const waits = k.type === "PRIMARY" && this.keys.some((x) => x.id === k.id && x !== k);
        k.state = waits ? "PendingReplicaDeletion" : "PendingDeletion";
        if (!waits)
          k.deletionDate = Math.floor(Date.now() / 1000) + Number(b.PendingWindowInDays) * 86_400;
        return {
          KeyId: this.arn(k),
          KeyState: k.state,
          ...(k.deletionDate ? { DeletionDate: k.deletionDate } : {}),
        };
      }
      case "Decrypt":
        if (k.state !== "Enabled") throw new Refused("KMSInvalidStateException");
        return { Plaintext: "eA==", KeyId: this.arn(k) };
      default:
        throw new Refused("UnsupportedOperationException");
    }
  }
}
