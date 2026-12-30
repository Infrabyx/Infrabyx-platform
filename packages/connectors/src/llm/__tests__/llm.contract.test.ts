// LLM contract legs (PL4 plan §5, §15). Hermetic: Bedrock Runtime, Vertex AI and vLLM stubs. The
// sandbox legs need the owner's provider accounts and an approved paid run (owner decision O-6):
// they are not defined until then, so nothing here can reach a provider.
import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  defineContractSuite,
  llmContractCases,
  startAnthropicStub,
  startBedrockStub,
  startFcmStub,
  startVertexStub,
  startVllmStub,
  stubCredential,
  type AiStub,
  type AnthropicStub,
  type BedrockStub,
} from "@infrabyx/testing";
import { AnthropicDirectLlm } from "../anthropic_direct.js";
import { BedrockClaudeLlm, bedrockObservedRegion } from "../bedrock_claude_in.js";
import {
  VertexGeminiLlm,
  vertexObservedRegion,
  vertexServiceAccountToken,
} from "../gemini_vertex_asia_south1.js";
import { VllmLlm } from "../self_hosted_vllm.js";

let bedrock: BedrockStub;
let anthropic: AnthropicStub;
let vertex: AiStub;
let vllm: AiStub;
const token = stubCredential();
beforeAll(async () => {
  bedrock = await startBedrockStub();
  anthropic = await startAnthropicStub(token);
  vertex = await startVertexStub(token);
  vllm = await startVllmStub();
});
afterAll(async () => {
  await Promise.all([bedrock?.close(), anthropic?.close(), vertex?.close(), vllm?.close()]);
});

const bedrockAdapter = () =>
  new BedrockClaudeLlm({
    endpoint: bedrock.url,
    allowLoopbackHttp: true,
    credentials: { accessKeyId: "AKIASTUB", secretAccessKey: stubCredential() },
  });
const secretOf = (value: string | (() => string)) => ({
  get: async () => ({
    value: typeof value === "string" ? value : value(),
    version: "1",
    meta: {},
  }),
});
const anthropicAdapter = (o: Partial<ConstructorParameters<typeof AnthropicDirectLlm>[0]> = {}) =>
  new AnthropicDirectLlm({
    enabled: () => true,
    residency: "US",
    secrets: secretOf(token),
    keyPath: "secrets/test/ai/anthropic/api_key",
    baseUrl: anthropic.url,
    allowLoopbackHttp: true,
    ...o,
  });
const vertexAdapter = () =>
  new VertexGeminiLlm({
    project: "infrabyx-test",
    accessToken: async () => token,
    baseUrl: vertex.url,
    allowLoopbackHttp: true,
  });
const vllmAdapter = () => new VllmLlm({ baseUrl: vllm.url, allowLoopbackHttp: true });

defineContractSuite("LLM", bedrockAdapter, llmContractCases("anthropic.claude-contract"), {
  leg: "hermetic",
});
defineContractSuite("LLM", anthropicAdapter, llmContractCases("claude-contract"), {
  leg: "hermetic",
});
defineContractSuite("LLM", vertexAdapter, llmContractCases("gemini-contract"), { leg: "hermetic" });
defineContractSuite("LLM", vllmAdapter, llmContractCases("open-weights-contract"), {
  leg: "hermetic",
});

describe("bedrock_claude_in specifics", () => {
  it("residency check: only the ap-south-1 runtime host counts as Mumbai (IPB-03-23)", () => {
    expect(bedrockObservedRegion("ap-south-1")).toBe("ap-south-1");
    expect(
      bedrockObservedRegion("ap-south-1", "https://bedrock-runtime.ap-south-1.amazonaws.com"),
    ).toBe("ap-south-1");
    expect(
      bedrockObservedRegion("ap-south-1", "https://bedrock-runtime.us-east-1.amazonaws.com"),
    ).toBe("us-east-1");
    expect(
      bedrockObservedRegion("ap-south-1", "http://bedrock-runtime.ap-south-1.amazonaws.com"),
    ).toBeNull();
    expect(bedrockObservedRegion("ap-south-1", "https://proxy.example.org")).toBeNull();
    const wrong = new BedrockClaudeLlm({
      region: "us-east-1",
      credentials: { accessKeyId: "x", secretAccessKey: "y" },
    });
    expect(wrong.descriptor.observedRegion).toBe("us-east-1");
    expect(wrong.descriptor.region).toBe("ap-south-1");
  });

  const ask = (model: string, over = {}) => ({
    model,
    system: "s",
    messages: [{ role: "user" as const, content: "hi" }],
    maxOutputTokens: 8,
    timeoutMs: 2000,
    ...over,
  });

  it("refuses every profile but `in.`, and an ARN, before any call", async () => {
    const before = bedrock.requests.length;
    for (const model of [
      ...["apac", "global", "us", "eu", "jp", "au", "ca", "us-gov"].map(
        (x) => `${x}.anthropic.claude-x`,
      ),
      "in.amazon.nova-x",
      "abc123profile",
      "apac.claude-x",
      "newmaker.model-1",
      "arn:aws:bedrock:ap-south-1:111122223333:application-inference-profile/abc",
    ])
      await expect(bedrockAdapter().chat(ask(model)), model).rejects.toMatchObject({
        retryable: false,
      });
    expect(bedrock.requests.length).toBe(before);
  });

  it("an India profile is used once Bedrock says that it stays in the two regions", async () => {
    bedrock.profiles = {
      "in.anthropic.claude-x": ["ap-south-1", "ap-south-2"],
      "in.anthropic.claude-y": ["ap-south-1", "ap-southeast-1"],
      "in.anthropic.claude-z": [],
    };
    const a = bedrockAdapter();
    expect(a.descriptor.processingRegions).toEqual(["ap-south-1", "ap-south-2"]);
    const before = bedrock.requests.length;
    expect((await a.chat(ask("in.anthropic.claude-x"))).text).toBe("stub:in.anthropic.claude-x");
    await a.chat(ask("in.anthropic.claude-x"));
    // Two regions and one profile asked once, then two chats.
    expect(bedrock.requests.slice(before).map((r) => r.method)).toEqual([
      "GET",
      "GET",
      "GET",
      "POST",
      "POST",
    ]);
    for (const m of ["in.anthropic.claude-y", "in.anthropic.claude-z", "in.anthropic.claude-none"])
      await expect(a.chat(ask(m)), m).rejects.toMatchObject({ retryable: false });
    expect(bedrock.requests.filter((r) => r.path.includes("claude-y/converse"))).toHaveLength(0);
  });

  it("does not start, and sends nothing, unless both regions keep nothing", async () => {
    const chats = () => bedrock.requests.filter((r) => r.method === "POST").length;
    try {
      for (const [region, mode] of [
        ["ap-south-2", "default"],
        ["ap-south-1", "provider_data_share"],
        ["ap-south-2", ""], // refused by the account's policy: cannot be told
      ] as const) {
        bedrock.retention = { "ap-south-1": "none", "ap-south-2": "none", [region]: mode };
        const before = chats();
        const a = bedrockAdapter();
        await expect(a.start(), `${region} ${mode}`).rejects.toThrow(region);
        await expect(a.chat(ask("anthropic.claude-x"))).rejects.toMatchObject({ retryable: false });
        expect((await a.health()).status).toBe("down");
        expect(chats()).toBe(before);
      }
    } finally {
      bedrock.retention = { "ap-south-1": "none", "ap-south-2": "none" };
    }
    const a = bedrockAdapter();
    await expect(a.start()).resolves.toBeUndefined();
    expect((await a.health()).status).toBe("up");
  });

  it("asks again after the recheck time, so a changed account stops the calls", async () => {
    const a = new BedrockClaudeLlm({
      endpoint: bedrock.url,
      allowLoopbackHttp: true,
      credentials: { accessKeyId: "AKIASTUB", secretAccessKey: stubCredential() },
      recheckSeconds: 0,
    });
    await a.chat(ask("anthropic.claude-x"));
    bedrock.retention["ap-south-1"] = "default";
    try {
      await expect(a.chat(ask("anthropic.claude-x"))).rejects.toThrow("ap-south-1 is default");
    } finally {
      bedrock.retention["ap-south-1"] = "none";
    }
  });

  it("a key of another account is checked anew, before anything is sent with it", async () => {
    let value = "bedrock-api-key-one";
    const a = new BedrockClaudeLlm({
      endpoint: bedrock.url,
      allowLoopbackHttp: true,
      secret: { secrets: secretOf(() => value), path: "secrets/test/ai/bedrock/key" },
    });
    try {
      bedrock.token = value;
      await a.chat(ask("anthropic.claude-x"));
      bedrock.token = value = "bedrock-api-key-other-account";
      bedrock.retention["ap-south-2"] = "default";
      const before = bedrock.requests.filter((r) => r.method === "POST").length;
      await expect(a.chat(ask("anthropic.claude-x"))).rejects.toMatchObject({
        message: expect.stringContaining("is default, not none"),
        nothingSent: true,
      });
      expect(bedrock.requests.filter((r) => r.method === "POST")).toHaveLength(before);
    } finally {
      bedrock.token = null;
      bedrock.retention["ap-south-2"] = "none";
    }
  });

  it("sends with the key it checked, though the port has a new one by then", async () => {
    const keys = ["bedrock-api-key-one", "bedrock-api-key-two"];
    const a = new BedrockClaudeLlm({
      endpoint: bedrock.url,
      allowLoopbackHttp: true,
      secret: { secrets: secretOf(() => keys.shift() ?? "bedrock-api-key-three"), path: "p" },
    });
    try {
      bedrock.token = "bedrock-api-key-one";
      await a.chat(ask("anthropic.claude-x"));
      expect(bedrock.requests.at(-1)!.headers.authorization).toBe("Bearer bedrock-api-key-one");
      expect(keys).toEqual(["bedrock-api-key-two"]);
    } finally {
      bedrock.token = null;
    }
  });

  it("outside AWS: a key from the SECRETS port, taken up when it changes, of either kind", async () => {
    let value = "bedrock-api-key-one";
    const a = new BedrockClaudeLlm({
      endpoint: bedrock.url,
      allowLoopbackHttp: true,
      secret: { secrets: secretOf(() => value), path: "secrets/test/ai/bedrock/key" },
    });
    try {
      bedrock.token = value;
      await a.chat(ask("anthropic.claude-x"));
      bedrock.token = value = "bedrock-api-key-two";
      await a.chat(ask("anthropic.claude-x"));
      expect(bedrock.requests.at(-1)!.headers.authorization).toBe("Bearer bedrock-api-key-two");
      bedrock.token = null;
      value = JSON.stringify({ accessKeyId: "AKIAPAIR", secretAccessKey: stubCredential() });
      await a.chat(ask("anthropic.claude-x"));
      expect(bedrock.requests.at(-1)!.headers.authorization).toContain("Credential=AKIAPAIR/");
      for (const bad of ["", "{", '{"accessKeyId":"x"}']) {
        value = bad;
        await expect(a.chat(ask("anthropic.claude-x")), bad).rejects.toThrow();
      }
    } finally {
      bedrock.token = null;
    }
  });

  it("effort, the cache mark, cached tokens, a refusal and a cut-off answer", async () => {
    const a = bedrockAdapter();
    const r = await a.chat(ask("anthropic.claude-x", { effort: "low", cache: true }));
    const sent = bedrock.requests.at(-1)!.json<{ system: unknown[]; outputConfig: unknown }>();
    expect(sent.system).toEqual([{ text: "s" }, { cachePoint: { type: "default" } }]);
    expect(sent.outputConfig).toEqual({ effort: "low" });
    expect(r.usage).toMatchObject({ cachedTokens: 30, cacheWriteTokens: 10 });
    expect(r.usage.inputTokens).toBeGreaterThan(40);
    const say = (content: string) => ({ messages: [{ role: "user" as const, content }] });
    expect(await a.chat(ask("anthropic.claude-x", say("REFUSE_THIS")))).toMatchObject({
      stopReason: "refused",
      refusal: { category: "content_filtered" },
    });
    expect((await a.chat(ask("anthropic.claude-x", say("CUT_OFF")))).stopReason).toBe("max_tokens");
    expect((await a.chat(ask("anthropic.claude-x", say("MALFORMED")))).stopReason).toBe("other");
  });

  it("signs with SigV4 and sends system, messages and tool specs in the Converse shape", async () => {
    await bedrockAdapter().chat({
      model: "anthropic.claude-contract",
      system: "SYS",
      messages: [{ role: "user", content: "hello" }],
      tools: [{ name: "t", description: "d", parameters: { type: "object" } }],
      maxOutputTokens: 8,
      timeoutMs: 2000,
    });
    const r = bedrock.requests.at(-1)!;
    expect(r.path).toBe("/model/anthropic.claude-contract/converse");
    expect(r.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIASTUB\/\d{8}\/ap-south-1\/bedrock\/aws4_request/,
    );
    expect(r.json()).toMatchObject({
      system: [{ text: "SYS" }],
      messages: [{ role: "user", content: [{ text: "hello" }] }],
      inferenceConfig: { maxTokens: 8 },
      toolConfig: {
        tools: [{ toolSpec: { name: "t", inputSchema: { json: { type: "object" } } } }],
      },
    });
  });
});

describe("anthropic_direct specifics", () => {
  const ask = (content: string, over = {}) => ({
    model: "claude-contract",
    system: "SYS",
    messages: [{ role: "user" as const, content }],
    maxOutputTokens: 8,
    timeoutMs: 2000,
    ...over,
  });

  it("is outside India and carries INTERNAL at most; US is asked for in every request", async () => {
    expect(anthropicAdapter().descriptor).toMatchObject({
      aiResidency: "US",
      maxDataClass: "INTERNAL",
      residency: "GLOBAL",
      refusedParameters: ["temperature"],
    });
    await anthropicAdapter().chat(
      ask("hello", {
        effort: "low",
        cache: true,
        temperature: 0,
        schema: { type: "object" },
        tools: [{ name: "t", description: "d", parameters: { type: "object" } }],
      }),
    );
    const r = anthropic.requests.at(-1)!;
    expect(r.headers).toMatchObject({ "x-api-key": token, "anthropic-version": "2026-10-21" });
    expect(r.json()).toEqual({
      model: "claude-contract",
      max_tokens: 8,
      system: [{ type: "text", text: "SYS", cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: "hello" }],
      tools: [{ name: "t", description: "d", input_schema: { type: "object" } }],
      output_config: { effort: "low", format: { type: "json_schema", schema: { type: "object" } } },
      inference_geo: "us",
    });
    await anthropicAdapter({ residency: "GLOBAL" }).chat(ask("hello"));
    expect(anthropic.requests.at(-1)!.json()).not.toHaveProperty("inference_geo");
  });

  it("is off until the setting is on: no request, and down", async () => {
    let on = false;
    const a = anthropicAdapter({ enabled: () => on });
    const before = anthropic.requests.length;
    await expect(a.chat(ask("hello"))).rejects.toMatchObject({
      message: expect.stringContaining("int.llm.anthropic_direct.enabled"),
      nothingSent: true,
    });
    await expect(a.batch.submit([{ id: "r", request: ask("x") }])).rejects.toThrow("off");
    expect((await a.health()).status).toBe("down");
    expect(anthropic.requests.length).toBe(before);
    on = true;
    await a.chat(ask("hello"));
    expect((await a.health()).status).toBe("up");
  });

  it("an answer from another geography blocks the adapter (IPB-03-23)", async () => {
    const a = anthropicAdapter();
    anthropic.geo = "global";
    try {
      await a.chat(ask("hello"));
    } finally {
      anthropic.geo = "us";
    }
    expect(a.descriptor.observedRegion).toBe("global");
    expect((await a.health()).status).toBe("down");
  });

  it("counts cached tokens; a refusal and a cut-off answer are told apart", async () => {
    const a = anthropicAdapter();
    const r = await a.chat(ask("hello", { cache: true }));
    expect(r.usage).toMatchObject({ cachedTokens: 30, cacheWriteTokens: 10 });
    expect(r.usage.inputTokens).toBeGreaterThan(40);
    expect(await a.chat(ask("REFUSE_THIS"))).toMatchObject({
      text: "",
      stopReason: "refused",
      refusal: { category: "bio" },
    });
    expect((await a.chat(ask("CUT_OFF"))).stopReason).toBe("max_tokens");
    await expect(a.chat(ask("RATE_LIMIT"))).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 7000,
    });
  });

  it("takes up a rotated key: at the next call, and after a 401 past the port's cache", async () => {
    let current = "old-key";
    let cached: string | null = "old-key";
    const secrets = {
      get: async () => ({ value: (cached ??= current), version: "1", meta: {} }),
      clear: () => void (cached = null),
    };
    const a = anthropicAdapter({ secrets });
    await expect(a.chat(ask("hello"))).rejects.toMatchObject({ status: 401, retryable: false });
    cached = "old-key";
    current = token;
    expect((await a.chat(ask("hello"))).text).toBe("stub:claude-contract");
    const none = anthropicAdapter({
      secrets: {
        get: async () => {
          throw new Error("no such secret");
        },
      },
    });
    await expect(none.chat(ask("hello"))).rejects.toMatchObject({ retryable: false });
    expect((await none.health()).status).toBe("down");
  });

  it("a batch: submitted, asked for, and its results matched by id", async () => {
    const { batch } = anthropicAdapter();
    const { batchId } = await batch.submit([
      { id: "run_a", request: ask("one") },
      { id: "run_b", request: ask("REFUSE_THIS") },
      { id: "run_c", request: ask("BAD_REQUEST") },
    ]);
    anthropic.ended = false;
    expect(await batch.status(batchId)).toEqual({ ended: false });
    anthropic.ended = true;
    expect(await batch.status(batchId)).toEqual({ ended: true });
    const byId = new Map((await batch.results(batchId)).map((r) => [r.id, r]));
    expect(byId.get("run_a")).toMatchObject({ result: { text: "stub:claude-contract" } });
    expect(byId.get("run_b")).toMatchObject({ result: { stopReason: "refused" } });
    expect(byId.get("run_c")).toEqual({ id: "run_c", error: "errored" });
    await batch.cancel(batchId);
    expect(anthropic.requests.at(-1)!.path).toBe(`/v1/messages/batches/${batchId}/cancel`);
    await expect(batch.status("../messages")).rejects.toMatchObject({ retryable: false });
  });
});

describe("gemini_vertex_asia_south1 specifics", () => {
  it("residency check: host prefix must be asia-south1 (IPB-03-23)", () => {
    expect(
      vertexObservedRegion("asia-south1", "https://asia-south1-aiplatform.googleapis.com"),
    ).toBe("asia-south1");
    expect(
      vertexObservedRegion("asia-south1", "https://us-central1-aiplatform.googleapis.com"),
    ).toBe("us-central1");
    expect(vertexObservedRegion("asia-south1", "https://aiplatform.googleapis.com")).toBeNull();
    const elsewhere = new VertexGeminiLlm({
      project: "infrabyx-test",
      location: "us-central1",
      accessToken: async () => token,
    });
    expect(elsewhere.descriptor.observedRegion).not.toBe(elsewhere.descriptor.region);
  });

  it("sends the bearer token and maps roles, system and generation config", async () => {
    await vertexAdapter().chat({
      model: "gemini-contract",
      system: "SYS",
      messages: [
        { role: "user", content: "a" },
        { role: "assistant", content: "b" },
        { role: "user", content: "c" },
      ],
      maxOutputTokens: 9,
      temperature: 0,
      timeoutMs: 2000,
    });
    const r = vertex.requests.at(-1)!;
    expect(r.headers.authorization).toBe(`Bearer ${token}`);
    expect(r.path).toBe(
      "/v1/projects/infrabyx-test/locations/asia-south1/publishers/google/models/gemini-contract:generateContent",
    );
    expect(r.json()).toMatchObject({
      systemInstruction: { parts: [{ text: "SYS" }] },
      contents: [{ role: "user" }, { role: "model" }, { role: "user" }],
      generationConfig: { maxOutputTokens: 9, temperature: 0 },
    });
  });

  it("C-24 for Vertex (PL4-C-01): a service-account key gives a cloud-platform token, cached", async () => {
    // A fresh RSA key from the FCM stub's generator; this test's token endpoint checks the grant
    // and the scope and returns the token the Vertex stub accepts.
    const keys = await startFcmStub();
    await keys.close();
    const scopes: string[] = [];
    const server = createServer((rq, rs) => {
      let body = "";
      rq.on("data", (c: Buffer) => (body += c.toString()));
      rq.on("end", () => {
        const f = new URLSearchParams(body);
        const claims = JSON.parse(
          Buffer.from((f.get("assertion") ?? "").split(".")[1] ?? "", "base64url").toString("utf8"),
        ) as { scope: string; iss: string };
        scopes.push(claims.scope);
        const ok =
          f.get("grant_type") === "urn:ietf:params:oauth:grant-type:jwt-bearer" &&
          claims.iss === "ai@infrabyx-test.iam.example";
        rs.writeHead(ok ? 200 : 400, { "content-type": "application/json" });
        rs.end(JSON.stringify(ok ? { access_token: token, expires_in: 3599 } : {}));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    try {
      const a = new VertexGeminiLlm({
        project: "infrabyx-test",
        accessToken: vertexServiceAccountToken({
          clientEmail: "ai@infrabyx-test.iam.example",
          privateKey: () => keys.privateKeyPem,
          tokenUrl: `http://127.0.0.1:${port}/token`,
          allowLoopbackHttp: true,
        }),
        baseUrl: vertex.url,
        allowLoopbackHttp: true,
      });
      const call = () =>
        a.chat({
          model: "gemini-contract",
          system: "",
          messages: [{ role: "user", content: "x" }],
          maxOutputTokens: 4,
          timeoutMs: 2000,
        });
      await Promise.all([call(), call()]);
      await call();
      expect(scopes).toEqual(["https://www.googleapis.com/auth/cloud-platform"]);
    } finally {
      server.close();
    }
  });

  it("an access-token failure is refused, not retried", async () => {
    const a = new VertexGeminiLlm({
      project: "infrabyx-test",
      accessToken: async () => {
        throw new Error("no identity");
      },
      baseUrl: vertex.url,
      allowLoopbackHttp: true,
    });
    await expect(
      a.chat({
        model: "gemini-contract",
        system: "",
        messages: [{ role: "user", content: "x" }],
        maxOutputTokens: 4,
        timeoutMs: 2000,
      }),
    ).rejects.toMatchObject({ retryable: false });
  });
});

describe("self_hosted_vllm specifics", () => {
  it("is the SELF route: residency SELF, max class SECRET, IPB-01 residency IN", () => {
    const a = vllmAdapter();
    expect(a.descriptor).toMatchObject({
      aiResidency: "SELF",
      maxDataClass: "SECRET",
      residency: "IN",
    });
  });

  it("refuses a host other than the configured one and plain HTTP outside tests", async () => {
    const a = new VllmLlm({ baseUrl: "http://vllm.internal.example" });
    await expect(
      a.chat({
        model: "m",
        system: "",
        messages: [{ role: "user", content: "x" }],
        maxOutputTokens: 4,
        timeoutMs: 2000,
      }),
    ).rejects.toMatchObject({ retryable: false });
  });
});
