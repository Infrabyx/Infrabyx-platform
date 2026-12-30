// What must be true of the AWS account before anything is sent to Amazon Bedrock (PR-OH-52;
// R1-D-787), asked of Bedrock itself and never taken from configuration:
// - data retention is `none` in ap-south-1 and in ap-south-2 (`GetAccountDataRetention`; the setting
//   is one per region, and an `in.` profile may answer in either);
// - an `in.` profile leads to those two regions only (`GetInferenceProfile`, which AWS names as the
//   way to read the current routing).
// Both answers stand for `recheckSeconds` and are then asked again, so a change of the account stops
// the calls within that time. An answer that cannot be had refuses, as a wrong one does. An answer
// belongs to the key it was asked with: a new key may lead to another account, which is asked anew,
// and a call is sent with the very key that was checked for it.
// The two requests go through the platform's guarded client, signed by the runtime client's own
// signer (or with the Bedrock API key), so no further AWS package is needed. The role needs
// `bedrock:GetAccountDataRetention` and `bedrock:GetInferenceProfile` beside `bedrock:InvokeModel*`,
// and `bedrock:CallWithBearerToken` with an API key.
import { AsyncLocalStorage } from "node:async_hooks";
import type {
  BedrockRuntimeClient,
  BedrockRuntimeClientConfig,
} from "@aws-sdk/client-bedrock-runtime";
import {
  AiProviderError,
  BEDROCK_INDIA_REGIONS,
  bedrockProcessingRegions,
  type SecretsPort,
} from "@infrabyx/contracts";
import { sha256Hex } from "@infrabyx/crypto";
import { createEgress } from "../core/http.js";
import { toProviderError, unavailable } from "./common.js";

const ADAPTER = "bedrock_claude_in";
const HOST = (region: string): string => `bedrock.${region}.amazonaws.com`;

/** Where the key is kept (IPB-02-40): never an environment variable. */
export interface BedrockSecret {
  secrets: Pick<SecretsPort, "get">;
  path: string;
}

export interface BedrockIndiaOptions {
  secret?: BedrockSecret;
  recheckSeconds?: number;
  /** Tests only: the Bedrock stub, which answers for both regions. */
  endpoint?: string;
  allowLoopbackHttp?: boolean;
  now?: () => number;
}

type Key =
  | { kind: "bearer"; token: string }
  | { kind: "pair"; accessKeyId: string; secretAccessKey: string; sessionToken?: string };

/** The key of the call that is running: checked, and then used to send. */
const inUse = new AsyncLocalStorage<Key>();

async function readKey(s: BedrockSecret): Promise<Key> {
  let value: string;
  try {
    ({ value } = await s.secrets.get(s.path));
  } catch {
    throw unavailable(ADAPTER, "the key cannot be read from the SECRETS port");
  }
  const text = value.trim();
  if (!text.startsWith("{")) {
    if (!text) throw unavailable(ADAPTER, "the key in the SECRETS port is empty");
    return { kind: "bearer", token: text };
  }
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw unavailable(ADAPTER, "the key in the SECRETS port is not usable JSON");
  }
  const { accessKeyId, secretAccessKey, sessionToken } = o;
  if (typeof accessKeyId !== "string" || typeof secretAccessKey !== "string")
    throw unavailable(
      ADAPTER,
      "the key in the SECRETS port has no accessKeyId and secretAccessKey",
    );
  return {
    kind: "pair",
    accessKeyId,
    secretAccessKey,
    ...(typeof sessionToken === "string" ? { sessionToken } : {}),
  };
}

const keyNow = async (s: BedrockSecret): Promise<Key> => inUse.getStore() ?? readKey(s);

/**
 * The client configuration for a key in the SECRETS port. Each identity is given out as already
 * expiring, so the client asks for it again with every call; the port keeps its own short cache.
 */
export function bedrockSecretAuth(
  s: BedrockSecret,
): Pick<BedrockRuntimeClientConfig, "credentials" | "token" | "authSchemePreference"> {
  const expiration = () => new Date(Date.now() + 1000);
  return {
    // Asked with every call too: a key of the other kind may have taken the first one's place.
    authSchemePreference: async () =>
      (await keyNow(s)).kind === "bearer" ? ["httpBearerAuth"] : ["sigv4"],
    token: async () => {
      const k = await keyNow(s);
      if (k.kind !== "bearer") throw unavailable(ADAPTER, "the key is not a Bedrock API key");
      return { token: k.token, expiration: expiration() };
    },
    credentials: async () => {
      const k = await keyNow(s);
      if (k.kind !== "pair") throw unavailable(ADAPTER, "the key is not an access key pair");
      const { kind: _kind, ...pair } = k;
      return { ...pair, expiration: expiration() };
    },
  };
}

/** Who a question is asked as, and the name that its answer is kept under (never the key itself). */
interface Asker {
  id: string;
  key: Key | null;
}

export class BedrockIndia {
  private readonly proven = new Map<string, number>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly now: () => number;

  constructor(
    private readonly client: BedrockRuntimeClient,
    private readonly o: BedrockIndiaOptions = {},
  ) {
    this.now = o.now ?? Date.now;
  }

  /** Data retention `none` in both regions of India, or an error that names the region. */
  async assertNothingKept(): Promise<void> {
    await this.nothingKept(await this.asker());
  }

  /**
   * `send`, once it is proven that the model is answered in India only, by an account that keeps
   * nothing. What `send` asks the client goes with the key that was checked.
   */
  async inIndia<T>(model: string, send: () => Promise<T>): Promise<T> {
    const regions = bedrockProcessingRegions(model);
    if (!regions)
      throw unavailable(
        ADAPTER,
        "only a model id or an `in.` profile stays in India; others may leave it",
      );
    const as = await this.asker();
    await this.nothingKept(as);
    if (regions.length > 1) await this.staysInIndia(as, model);
    return as.key ? inUse.run(as.key, send) : send();
  }

  /** The key is read once for each call. */
  private async asker(): Promise<Asker> {
    if (this.o.secret) {
      const key = await readKey(this.o.secret);
      const id = key.kind === "bearer" ? sha256Hex(key.token) : key.accessKeyId;
      return { id: `${key.kind}:${id}`, key };
    }
    try {
      return { id: `role:${(await this.client.config.credentials()).accessKeyId}`, key: null };
    } catch {
      throw unavailable(ADAPTER, "the server has no AWS credentials");
    }
  }

  private nothingKept(as: Asker): Promise<void> {
    return this.once(`retention:${as.id}`, async () => {
      const modes = await Promise.all(
        BEDROCK_INDIA_REGIONS.map(async (region) => ({
          region,
          mode: (await this.ask<{ mode?: unknown }>(as, region, "/data-retention")).mode,
        })),
      );
      const bad = modes.find((m) => m.mode !== "none");
      if (bad)
        throw unavailable(
          ADAPTER,
          `the account's data retention in ${bad.region} is ${typeof bad.mode === "string" ? bad.mode : "unknown"}, not none`,
        );
    });
  }

  private staysInIndia(as: Asker, model: string): Promise<void> {
    return this.once(`profile:${model}:${as.id}`, async () => {
      const p = await this.ask<{ status?: unknown; models?: { modelArn?: unknown }[] }>(
        as,
        "ap-south-1",
        `/inference-profiles/${encodeURIComponent(model)}`,
      );
      const to = (p.models ?? []).map(
        (m) => /^arn:aws:bedrock:([a-z0-9-]+):/.exec(String(m.modelArn))?.[1] ?? "unknown",
      );
      const outside = to.find((r) => !(BEDROCK_INDIA_REGIONS as readonly string[]).includes(r));
      if (!to.length || outside)
        throw unavailable(ADAPTER, `the profile leads to ${outside ?? "no region that it names"}`);
      if (p.status !== "ACTIVE") throw unavailable(ADAPTER, "the profile is not active");
    });
  }

  /** One question at a time for each key; a good answer stands for a while, a bad one never. */
  private async once(key: string, check: () => Promise<void>): Promise<void> {
    if ((this.proven.get(key) ?? 0) > this.now()) return;
    let run = this.running.get(key);
    if (!run) {
      run = check()
        .then(() => {
          // The answers for keys that are no longer used go with their time.
          for (const [k, until] of this.proven) if (until <= this.now()) this.proven.delete(k);
          this.proven.set(key, this.now() + (this.o.recheckSeconds ?? 900) * 1000);
        })
        .finally(() => this.running.delete(key));
      this.running.set(key, run);
    }
    return run;
  }

  private async ask<T>(as: Asker, region: string, path: string): Promise<T> {
    const base = new URL(this.o.endpoint ?? `https://${HOST(region)}`);
    const loopback = this.o.allowLoopbackHttp === true && this.o.endpoint !== undefined;
    const egress = createEgress({
      port: "LLM",
      adapter: ADAPTER,
      allow: [HOST(region)],
      timeoutMs: 10_000,
      ...(loopback ? { allowLoopbackHttp: true } : {}),
    });
    // A custom runtime endpoint outside the tests says nothing about these two hosts.
    const origin = loopback ? base.origin : `https://${HOST(region)}`;
    try {
      const res = await egress(`${origin}${path}`, {
        headers: await this.authorize(as, region, new URL(`${origin}${path}`)),
      });
      if (res.status !== 200)
        throw unavailable(
          ADAPTER,
          `Bedrock in ${region} did not answer ${path.split("/")[1]} (${res.status})`,
        );
      return res.json<T>();
    } catch (e) {
      if (e instanceof AiProviderError) throw e;
      // The question failed, not a request to the model: nothing of the caller was sent.
      throw unavailable(ADAPTER, toProviderError(e, ADAPTER).message.replace(`${ADAPTER}: `, ""));
    }
  }

  private authorize(as: Asker, region: string, url: URL): Promise<Record<string, string>> {
    if (as.key?.kind === "bearer")
      return Promise.resolve({ authorization: `Bearer ${as.key.token}` });
    return as.key ? inUse.run(as.key, () => this.sign(region, url)) : this.sign(region, url);
  }

  private async sign(region: string, url: URL): Promise<Record<string, string>> {
    const signer = await this.client.config.signer({
      name: "sigv4",
      signingName: "bedrock",
      signingRegion: region,
      properties: {},
    });
    const signed = await signer.sign(
      {
        method: "GET",
        protocol: url.protocol,
        hostname: url.hostname,
        ...(url.port ? { port: Number(url.port) } : {}),
        path: url.pathname,
        query: {},
        headers: { host: url.host },
      } as Parameters<typeof signer.sign>[0],
      { signingRegion: region, signingService: "bedrock" },
    );
    const { host: _host, ...headers } = signed.headers;
    return headers;
  }
}
