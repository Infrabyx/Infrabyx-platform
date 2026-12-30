// PR-OH-52 (R1-D-787) on PostgreSQL with every platform migration applied: the price of a model with
// its day, the monthly cap of a caller, what a model does not take, a refusal and a cut-off answer,
// the estimate, and batches. Every model call goes to a FakeLlm: no provider is called.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { LlmPortRequest } from "@infrabyx/contracts/ports";
import { AiProviderError } from "@infrabyx/contracts";
import { platformSeedModule, runSeed } from "@infrabyx/seed";
import { ApprovalsEngine, PgOutbox } from "@infrabyx/tenancy";
import {
  FakeEmbedding,
  FakeLlm,
  platformContext,
  providerError,
  startPostgres,
  withTenant,
  type TestDatabase,
} from "@infrabyx/testing";
import { EmbeddingGateway } from "../embedding.js";
import { LlmGateway, type LlmBatchRequest, type LlmRequest } from "../gateway.js";
import { KillSwitches, type SettingsReader } from "../kill.js";
import { PromptRegistry } from "../prompts.js";
import { ModelRegistry, type CandidateInput } from "../registry.js";
import { usageSummary } from "../usage.js";

let db: TestDatabase;
let approvals: ApprovalsEngine;
let registry: ModelRegistry;
let prompts: PromptRegistry;
const values = new Map<string, unknown>();
const settings: SettingsReader = {
  async get(_ctx, key) {
    if (values.has(key)) return values.get(key);
    if (key === "ai.enabled" || key === "trust.privacy.cross_border_ai_allowed") return true;
    if (key === "ai.cost.tenant_daily_token_cap") return 50_000_000;
    if (key.startsWith("ai.kill.")) return false;
    return null;
  },
};
const staff = platformContext(["PLT_SUPER_ADMIN"], "tnt_platform", "usr_staff");
const officer = platformContext(["PLT_SECURITY_OFFICER"], "tnt_platform", "usr_officer");
let n = 0;
/** A new member for each test, so that no test counts the runs of another. */
let user = withTenant("tnt_demo", ["ORG_MEMBER"], { principal: { id: "usr_ways" } });
const failure = (p: Promise<unknown>) =>
  p.then(
    () => ({ code: null, meta: {}, message: "" }),
    (e: { code?: string; meta?: Record<string, unknown>; message: string }) => ({
      code: e.code ?? null,
      meta: e.meta ?? {},
      message: e.message,
    }),
  );
const code = async (p: Promise<unknown>) => (await failure(p)).code;

const CHAT = ["chat", "tools", "structured", "stream"] as const;
const direct = new FakeLlm({
  adapterKey: "anthropic_direct",
  aiResidency: "US",
  region: "us",
  maxDataClass: "INTERNAL",
  capabilities: [...CHAT, "batch"],
});
const india = new FakeLlm({
  adapterKey: "bedrock_claude_in",
  aiResidency: "IN",
  region: "ap-south-1",
});
const embedder = new FakeEmbedding({
  adapterKey: "bedrock_claude_in",
  aiResidency: "IN",
  region: "ap-south-1",
});

const deps = () => ({
  kernel: db.kernel,
  audit: db.audit,
  product: "REF",
  settings,
  registry,
  prompts,
  outbox: new PgOutbox(),
  kill: new KillSwitches(settings, { cacheSeconds: 0 }),
});
const gateway = (o: { now?: () => Date } = {}) =>
  new LlmGateway({ ...deps(), adapters: [direct, india], ...o });

const DIRECT = "anthropic_direct/claude-test";
const INDIA = "bedrock_claude_in/in.anthropic.claude-test";
const EMBED = "bedrock_claude_in/amazon.embed-test";
/** Invented prices, easy to add up. */
const PRICE = {
  inPerMtok: 10,
  outPerMtok: 100,
  currency: "USD",
  asOf: "2026-12-30",
  sourceUrl: "https://example.org/pricing",
  cacheReadPerMtok: 1,
  cacheWritePerMtok: 20,
  batchFactor: 0.5,
};

async function serve(input: CandidateInput): Promise<void> {
  const m = await registry.addCandidate(staff, input);
  await registry.transition(staff, m.modelId, "EVALUATING", { reason: "eval" });
  await registry.recordEvidence(staff, m.modelId, {
    retentionEvidenceUrl: "https://example.org/retention",
    trainingOptOut: true,
    trainingEvidenceUrl: "https://example.org/training",
    evalScores: { "ref.ways": 0.9 },
  });
  const { approvalId } = await registry.requestPromotion(staff, m.modelId);
  await approvals.decide(officer, approvalId, "approve");
  await db.admin.query(
    "update tenancy.approval_request set delay_until = now() - interval '1 minute' where id = $1",
    [approvalId],
  );
  await approvals.execute(officer, approvalId);
}

const req = (over: Partial<LlmRequest> = {}): LlmRequest => ({
  featureKey: "ref.ways",
  dataClass: "INTERNAL",
  promptRef: "ref.ways@1",
  messages: [{ role: "user", content: "Say it in one line." }],
  modelPin: DIRECT,
  maxOutputTokens: 100,
  ...over,
});
const batchOf = (keys: string[], over: Partial<LlmBatchRequest> = {}): LlmBatchRequest => ({
  featureKey: "ref.ways",
  dataClass: "INTERNAL",
  promptRef: "ref.ways@1",
  modelPin: DIRECT,
  maxOutputTokens: 100,
  items: keys.map((key) => ({
    key,
    messages: [{ role: "user" as const, content: `Task ${key}` }],
  })),
  ...over,
});
const usage = (inputTokens: number, outputTokens: number, cachedTokens = 0, written = 0) => ({
  inputTokens,
  outputTokens,
  cachedTokens,
  cacheWriteTokens: written,
});
const runRow = async (id: string) =>
  (await db.admin.query<Record<string, unknown>>("select * from ai.run where id = $1", [id]))
    .rows[0]!;

beforeAll(async () => {
  db = await startPostgres();
  await runSeed({
    kernel: db.kernel,
    audit: db.audit,
    env: { APP_ENV: "test", SEED_ENABLED: true },
    product: "LD",
    profile: "demo",
    modules: [platformSeedModule],
    randomSeed: 20261230,
    runDate: new Date("2026-12-01T00:00:00Z"),
  } as never);
  approvals = new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "REF" });
  registry = new ModelRegistry({
    kernel: db.kernel,
    audit: db.audit,
    product: "REF",
    outbox: new PgOutbox(),
    approvals,
    cacheSeconds: 0,
  });
  prompts = new PromptRegistry({ kernel: db.kernel, audit: db.audit });
  const v = await prompts.saveDraft(staff, {
    promptKey: "ref.ways",
    version: "1.0.0",
    ownerRole: "PLT_CONTENT_EDITOR",
    template: "You answer in one line and keep to the task that you are given.",
    evalSetRef: "evals/ref.ways",
    dataClassMax: "SECRET",
  });
  await prompts.recordEvalPass(staff, "ref.ways", "1.0.0", v.contentSha256);
  await prompts.activate(staff, "ref.ways", "1.0.0");
  await serve({
    adapterKey: "anthropic_direct",
    providerModelName: "claude-test",
    capabilities: [...CHAT, "batch"],
    residency: "US",
    retentionPolicy: "ABUSE_30D",
    refusedParameters: ["temperature", "tool_choice"],
    effortLevels: ["low", "medium"],
  });
  await serve({
    adapterKey: "bedrock_claude_in",
    providerModelName: "in.anthropic.claude-test",
    capabilities: [...CHAT],
    residency: "IN",
    retentionPolicy: "ZERO",
    batchNote: "the India profile takes no batch",
  });
  await serve({
    adapterKey: "bedrock_claude_in",
    providerModelName: "amazon.embed-test",
    capabilities: ["embed"],
    residency: "IN",
    retentionPolicy: "ZERO",
  });
  await registry.recordPrice(staff, DIRECT, PRICE);
});

afterAll(async () => {
  await db?.end();
});

beforeEach(async () => {
  values.clear();
  n += 1;
  user = withTenant("tnt_demo", ["ORG_MEMBER"], { principal: { id: `usr_ways_${n}` } });
  direct.endBatches(false);
  for (const a of [direct, india]) {
    a.calls.length = 0;
    a.script({ text: "one line" });
  }
});

describe("the model record", () => {
  const candidate = (over: Partial<CandidateInput>): CandidateInput => ({
    adapterKey: "bedrock_claude_in",
    providerModelName: "anthropic.claude-x",
    capabilities: ["chat"],
    residency: "IN",
    retentionPolicy: "ZERO",
    ...over,
  });

  it("names the regions that may answer, and refuses an id that may leave India", async () => {
    expect((await registry.get(staff, INDIA)).processingRegions).toEqual([
      "ap-south-1",
      "ap-south-2",
    ]);
    expect((await registry.addCandidate(staff, candidate({}))).processingRegions).toEqual([
      "ap-south-1",
    ]);
    for (const providerModelName of ["apac.anthropic.claude-x", "global.anthropic.claude-x"])
      expect(await code(registry.addCandidate(staff, candidate({ providerModelName })))).toBe(
        "IPB-AI-013",
      );
  });

  it("anthropic_direct: US or GLOBAL only, and zero retention only with its proof", async () => {
    const own = (over: Partial<CandidateInput>) =>
      registry.addCandidate(
        staff,
        candidate({ adapterKey: "anthropic_direct", residency: "US", ...over }),
      );
    expect(await code(own({ providerModelName: "claude-a", residency: "IN" }))).toBe("IPB-AI-013");
    expect(await code(own({ providerModelName: "claude-b" }))).toBe("IPB-AI-013");
    const proven = { retentionEvidenceUrl: "https://example.org/agreement" };
    expect((await own({ providerModelName: "claude-c", ...proven })).retentionPolicy).toBe("ZERO");
  });

  it("keeps a price with its day and its page; a new one replaces the whole of the old", async () => {
    const m = await registry.get(staff, DIRECT);
    expect(m).toMatchObject({
      priceInPerMtok: 10,
      priceAsOf: "2026-12-30",
      priceSourceUrl: PRICE.sourceUrl,
      priceBatchFactor: 0.5,
      priceLongAboveTokens: null,
    });
    const id = (await registry.addCandidate(staff, candidate({ providerModelName: "anthropic.y" })))
      .modelId;
    await registry.recordPrice(staff, id, { ...PRICE, longAboveTokens: 100_000, longFactor: 5 });
    const { cacheReadPerMtok: _r, cacheWritePerMtok: _w, batchFactor: _b, ...plain } = PRICE;
    expect(await registry.recordPrice(staff, id, plain)).toMatchObject({
      priceCacheReadPerMtok: null,
      priceBatchFactor: null,
      priceLongFactor: null,
    });
    for (const bad of [
      { asOf: "2999-01-01" },
      { asOf: "today" },
      { sourceUrl: "a page" },
      { longAboveTokens: 5 },
    ])
      expect(await code(registry.recordPrice(staff, id, { ...plain, ...bad }))).toBe("IPB-AI-013");
    const audit = await db.admin.query(
      "select 1 from audit.ledger where action = 'ai.model.price' and resource_id = $1",
      [id],
    );
    expect(audit.rows).toHaveLength(2);
    expect(
      await registry.recordTraits(staff, id, { effortLevels: ["high"], batchNote: "none" }),
    ).toMatchObject({ effortLevels: ["high"], batchNote: "none", refusedParameters: [] });
  });
});

describe("what a model is sent, and what it answers", () => {
  it("leaves out what the model refuses and says so; effort and cache go where they are known", async () => {
    const tools = [{ name: "t", description: "d", parameters: { type: "object" } }];
    const r = await gateway().tools(user, {
      ...req({ temperature: 0, effort: "low", cache: true, stop: ["END"] }),
      tools,
      toolChoice: { name: "t" },
    });
    const sent = direct.calls[0]!;
    expect(sent).toMatchObject({ effort: "low", cache: true, stop: ["END"], tools });
    expect(sent).not.toHaveProperty("temperature");
    expect(sent).not.toHaveProperty("toolChoice");
    expect([...r.notSent].sort()).toEqual(["temperature", "tool_choice"]);

    const other = await gateway().chat(
      user,
      req({ modelPin: INDIA, temperature: 0, effort: "low", cache: true }),
    );
    expect(india.calls[0]).toMatchObject({ temperature: 0 });
    expect(india.calls[0]).not.toHaveProperty("effort");
    expect(india.calls[0]).not.toHaveProperty("cache");
    expect([...other.notSent].sort()).toEqual(["cache", "effort"]);
    expect((await gateway().chat(user, req())).notSent).toEqual([]);
  });

  it("a refusal and a cut-off answer are results of their own, without a tool call", async () => {
    const tools = [{ name: "t", description: "d", parameters: { type: "object" } }];
    const call = { id: "c1", name: "t", arguments: {} };
    direct.script(
      { text: "", stopReason: "refused", refusal: { category: "bio" }, toolCalls: [call] },
      { text: "half a", stopReason: "max_tokens", toolCalls: [call] },
      // An end that the adapter does not know: the tool call may be half written.
      { text: "", stopReason: "other", toolCalls: [call] },
      { text: "whole", toolCalls: [call] },
    );
    const g = gateway();
    const refused = await g.tools(user, { ...req(), tools });
    expect(refused).toMatchObject({ answer: "refused", refusal: { category: "bio" } });
    expect(refused.toolCalls).toEqual([]);
    expect(await runRow(refused.runId)).toMatchObject({
      outcome: "refused",
      guard_flags: ["model_refused"],
    });
    const cut = await g.tools(user, { ...req(), tools });
    expect(cut).toMatchObject({ answer: "cut_off", text: "half a", toolCalls: [] });
    expect((await runRow(cut.runId)).outcome).toBe("ok");
    expect(await g.tools(user, { ...req(), tools })).toMatchObject({
      answer: "cut_off",
      toolCalls: [],
    });
    const whole = await g.tools(user, { ...req(), tools });
    expect(whole).toMatchObject({ answer: "complete" });
    expect(whole.toolCalls).toHaveLength(1);
    expect(whole).not.toHaveProperty("refusal");
  });

  it("structured: no second turn is paid for a refusal or a cut-off answer", async () => {
    const schema = { type: "object", properties: { a: { type: "number" } }, required: ["a"] };
    for (const [stopReason, answer] of [
      ["refused", "refused"],
      ["max_tokens", "cut_off"],
    ] as const) {
      direct.calls.length = 0;
      direct.script({ text: '{"a":', stopReason });
      const f = await failure(gateway().structured(user, { ...req(), schema }));
      expect(f).toMatchObject({ code: "IPB-AI-041", meta: { answer } });
      expect(direct.calls).toHaveLength(1);
    }
    // One repair turn as before: both turns are paid, each at its own length.
    direct.script(
      { text: "no", usage: usage(1000, 10) },
      { text: '{"a":1}', usage: usage(2000, 20) },
    );
    const ok = await gateway().structured(user, { ...req(), schema });
    expect(ok).toMatchObject({ data: { a: 1 }, answer: "complete", costMicros: 33_000 });
  });

  it("a provider's rate limit says how long to wait", async () => {
    direct.script(Object.assign(providerError(429), { retryAfterMs: 7000 }));
    expect(await failure(gateway().chat(user, req()))).toMatchObject({
      code: "IPB-AI-023",
      meta: { retry_after_ms: 7000 },
    });
  });

  it("takes the next model when one is off, and does not count that as a failure", async () => {
    values.set("ai.routing.policy.ref_ways.open", {
      candidates: [
        { model_id: DIRECT, weight: 2 },
        { model_id: INDIA, weight: 1 },
      ],
    });
    direct.script(new AiProviderError("anthropic_direct: off", null, false, null, true));
    const g = gateway();
    const { modelPin: _pin, ...free } = req();
    for (let i = 0; i < 6; i += 1) {
      const r = await g.chat(user, free);
      expect(r).toMatchObject({ modelId: INDIA, routeReason: "policy" });
      expect(r.candidatesConsidered).toEqual([
        { model_id: DIRECT, reason: "not available: anthropic_direct: off" },
      ]);
    }
  });

  it("never sends CONFIDENTIAL to an adapter that carries INTERNAL at most", async () => {
    await db.admin.query("update ai.model set residency = 'IN' where model_id = $1", [DIRECT]);
    try {
      const f = await failure(gateway().chat(user, req({ dataClass: "CONFIDENTIAL" })));
      expect(f.code).toBe("IPB-AI-012");
    } finally {
      await db.admin.query("update ai.model set residency = 'US' where model_id = $1", [DIRECT]);
    }
    expect(direct.calls).toHaveLength(0);
  });
});

describe("cost, the estimate and the cap of a caller", () => {
  it("counts cached tokens at their own price, to the millionth", async () => {
    direct.script({ text: "x", usage: usage(1000, 10, 600, 200) });
    const r = await gateway().chat(user, req({ callerKey: "agent_a" }));
    // 200 at 10, 600 at 1, 200 at 20, 10 at 100.
    expect(r.costMicros).toBe(2000 + 600 + 4000 + 1000);
    expect(r.cost).toEqual({ minorUnits: 1, currency: "USD" });
    expect(await runRow(r.runId)).toMatchObject({
      caller_key: "agent_a",
      cost_micros: "7600",
      cached_tokens: 600,
      cache_write_tokens: 200,
    });
    const range = { from: new Date(Date.now() - 3_600_000), to: new Date(Date.now() + 1000) };
    const sum = await usageSummary(db.kernel, user, { ...range, callerKey: "agent_a" });
    expect(sum).toMatchObject({ runs: 1, costMicros: { USD: 7600 } });
  });

  it("estimates a call without sending or recording it, with the day of the price", async () => {
    const e = await gateway().estimateCost(user, req());
    expect(e).toMatchObject({
      modelId: DIRECT,
      outputTokens: 100,
      priceAsOf: "2026-12-30",
      priceSourceUrl: PRICE.sourceUrl,
      batch: { possible: true },
    });
    expect(e.costMicros).toBe(e.inputTokens * 10 + 100 * 100);
    expect(e.batch).toMatchObject({ costMicros: Math.round(e.costMicros! / 2) });
    expect(await gateway().estimateCost(user, req({ modelPin: INDIA }))).toMatchObject({
      costMicros: null,
      priceAsOf: null,
      batch: { possible: false, note: "the India profile takes no batch" },
    });
    expect(direct.calls).toHaveLength(0);
    const runs = await db.admin.query("select 1 from ai.run where principal_id = $1", [
      user.principal.id,
    ]);
    expect(runs.rows).toHaveLength(0);
  });

  it("stops one caller at the cap of its month, says until when to wait, and leaves the others", async () => {
    values.set("ai.cost.caller_monthly_cap.agent_b", 1);
    direct.script({ text: "x", usage: usage(500, 0) });
    const g = gateway();
    const b = { featureKey: "ref.ways", callerKey: "agent_b" };
    // Half a minor unit each: two calls fill it, though each alone rounds to a whole one.
    await g.chat(user, req(b));
    expect(await g.room(user, b)).toMatchObject({ free: true });
    expect(await g.room(user, { ...b, costMicros: 6000 })).toMatchObject({ free: false });
    await g.chat(user, req(b));
    const f = await failure(g.chat(user, req(b)));
    const now = new Date();
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    expect(f).toMatchObject({
      code: "IPB-AI-022",
      meta: { scope: "caller_monthly:agent_b", wait_until: next.toISOString() },
    });
    expect(direct.calls).toHaveLength(2);
    expect(await g.room(user, b)).toMatchObject({
      free: false,
      scope: "caller_monthly:agent_b",
      waitUntil: next,
    });
    // Larger than the whole cap: waiting does not help.
    expect(await g.room(user, { ...b, costMicros: 20_000 })).toMatchObject({ waitUntil: null });
    await g.chat(user, req({ callerKey: "agent_c" }));
    await g.chat(user, req());
  });

  it("a cap in tokens holds too, also for embeddings; a caller is a key", async () => {
    values.set("ai.cost.caller_monthly_token_cap.agent_d", 5);
    const e = new EmbeddingGateway({ ...deps(), adapters: [embedder] });
    const ask = {
      featureKey: "ref.ways",
      callerKey: "agent_d",
      dataClass: "INTERNAL" as const,
      texts: ["a text of more than twenty characters"],
      modelPin: EMBED,
      dims: 8,
      taskType: "document" as const,
    };
    await e.embed(user, ask);
    expect(await code(e.embed(user, ask))).toBe("IPB-AI-022");
    expect((await failure(gateway().chat(user, req({ callerKey: "A Person" })))).message).toBe(
      "callerKey is not a key",
    );
    expect(direct.calls).toHaveLength(0);
    // Refused before the provider is asked and paid.
    const sent = embedder.calls.length;
    await expect(e.embed(user, { ...ask, callerKey: "A Person" })).rejects.toThrow("not a key");
    expect(embedder.calls).toHaveLength(sent);
  });
});

describe("batches", () => {
  const items = (id: string) =>
    db.admin
      .query<Record<string, unknown>>("select * from ai.batch_item where batch_id = $1", [id])
      .then((r) => r.rows);

  it("submits, waits, and gives each item its answer, its run and half the price", async () => {
    direct.script((r: LlmPortRequest) => {
      const text = r.messages.at(-1)!.content;
      if (text.includes("two")) return { text: "", stopReason: "refused" as const };
      if (text.includes("three")) return providerError(400);
      return { text: "done", usage: usage(1000, 10) };
    });
    const g = gateway();
    const { batchId } = await g.batch(
      user,
      batchOf(["one", "two", "three"], { callerKey: "agent_e", temperature: 0 }),
    );
    expect(direct.calls).toHaveLength(0);
    const open = await items(batchId);
    expect(open).toHaveLength(3);
    expect(open.every((i) => i.open && Number(i.est_micros) > 0)).toBe(true);
    expect(await g.batchResults(user, batchId)).toEqual({ state: "open" });

    direct.endBatches();
    const r = await g.batchResults(user, batchId);
    if (r.state !== "ended") throw new Error(r.state);
    const by = Object.fromEntries(r.items.map((i) => [i.key, i]));
    expect(by.one).toMatchObject({ answer: "complete", text: "done", costMicros: 5500 });
    expect(by.two).toMatchObject({ answer: "refused" });
    expect(by.three).toMatchObject({ answer: "failed", text: "", costMicros: null });
    expect(await runRow(by.one!.runId)).toMatchObject({
      outcome: "ok",
      batch_id: batchId,
      caller_key: "agent_e",
      cost_micros: "5500",
      principal_id: user.principal.id,
    });
    expect((await runRow(by.three!.runId)).error_code).toBe("IPB-AI-021");
    expect((await items(batchId)).some((i) => i.open)).toBe(false);
    // Asked again: the same answers, and no second run or cost.
    const again = await g.batchResults(user, batchId);
    expect(again).toMatchObject({ state: "ended" });
    const runs = await db.admin.query("select 1 from ai.run where batch_id = $1", [batchId]);
    expect(runs.rows).toHaveLength(3);
    // Another tenant does not see it.
    await expect(g.batchResults(withTenant("tnt_other"), batchId)).rejects.toThrow("no such batch");
  });

  it("two collections at once write each run once", async () => {
    const g = gateway();
    const { batchId } = await g.batch(user, batchOf(["a", "b", "c", "d"]));
    direct.endBatches();
    const both = await Promise.all([g.batchResults(user, batchId), g.batchResults(user, batchId)]);
    expect(both.map((r) => r.state)).toEqual(["ended", "ended"]);
    const runs = await db.admin.query("select 1 from ai.run where batch_id = $1", [batchId]);
    expect(runs.rows).toHaveLength(4);
  });

  it("the estimates count against the caps until the batch is collected", async () => {
    values.set("ai.cost.caller_monthly_token_cap.agent_f", 300);
    const g = gateway();
    const f = { callerKey: "agent_f" };
    const { batchId } = await g.batch(user, batchOf(["a", "b"], f));
    const more = await failure(g.batch(user, batchOf(["c", "d"], f)));
    expect(more).toMatchObject({
      code: "IPB-AI-022",
      meta: { scope: "caller_monthly_tokens:agent_f", wait_until: expect.any(String) },
    });
    direct.script({ text: "x", usage: usage(10, 1) });
    direct.endBatches();
    await g.batchResults(user, batchId);
    await g.batch(user, batchOf(["c", "d"], f));
  });

  it("two batches at once do not pass a cap together", async () => {
    values.set("ai.cost.caller_monthly_token_cap.agent_g", 300);
    const g = gateway();
    const two = await Promise.all(
      ["a", "b"].map((k) =>
        code(g.batch(user, batchOf([`${k}1`, `${k}2`], { callerKey: "agent_g" }))),
      ),
    );
    expect(two.sort()).toEqual(["IPB-AI-022", null]);
  });

  it("an open batch of an earlier month still counts today and in this month", async () => {
    values.set("ai.cost.caller_monthly_token_cap.agent_h", 300);
    const g = gateway();
    const h = { callerKey: "agent_h" };
    const { batchId } = await g.batch(user, batchOf(["a", "b"], h));
    await db.admin.query(
      "update ai.batch_item set created_at = now() - interval '40 days' where batch_id = $1",
      [batchId],
    );
    expect(await code(g.batch(user, batchOf(["c", "d"], h)))).toBe("IPB-AI-022");
  });

  it("tells when the estimate takes a cap across 80 %", async () => {
    values.set("ai.cost.caller_monthly_token_cap.agent_i", 250);
    await gateway().batch(user, batchOf(["a", "b"], { callerKey: "agent_i" }));
    const told = await db.admin.query<{ data: Record<string, unknown> }>(
      "select envelope->'data' as data from ai.outbox where type like '%.CostCapReached.%'",
    );
    expect(told.rows.map((r) => r.data)).toContainEqual(
      expect.objectContaining({ scope: "caller_monthly_tokens:agent_i", level: "warning" }),
    );
  });

  it("answers that the provider no longer keeps close the batch with its estimate", async () => {
    const g = gateway();
    const { batchId } = await g.batch(user, batchOf(["a"]));
    const { status, results } = direct.batch!;
    const gone = async () => {
      throw new AiProviderError("refused 404", 404, false);
    };
    direct.batch!.status = gone;
    direct.batch!.results = gone;
    const later = (days: number) =>
      gateway({ now: () => new Date(Date.now() + days * 86_400_000) }).batchResults(user, batchId);
    try {
      // Within the provider's time it may be a wrong key: nothing is closed.
      expect(await code(later(1))).toBe("IPB-AI-021");
      expect((await items(batchId)).some((i) => i.open)).toBe(true);
      expect(await later(30)).toEqual({ state: "gone" });
      expect(await later(31)).toEqual({ state: "gone" });
    } finally {
      Object.assign(direct.batch!, { status, results });
    }
    const [i] = await items(batchId);
    expect(i!.open).toBe(false);
    expect(await runRow(i!.run_id as string)).toMatchObject({
      outcome: "failed",
      cost_micros: i!.est_micros,
      tokens_in: i!.est_tokens,
      guard_flags: ["cost_estimated"],
    });
  });

  it("checks the answers against a schema and the rules for output", async () => {
    const schema = { type: "object", properties: { a: { type: "number" } }, required: ["a"] };
    direct.script((r: LlmPortRequest) => ({
      text: r.messages.at(-1)!.content.includes("good") ? '{"a":1}' : "no JSON",
    }));
    const g = gateway();
    const { batchId } = await g.batch(user, batchOf(["good", "bad"], { schema }));
    direct.endBatches();
    // Without the schema a wrong answer would pass for a whole one.
    for (const o of [{}, { schema: { type: "object" } }])
      await expect(g.batchResults(user, batchId, o)).rejects.toThrow("give the same one");
    const r = await g.batchResults(user, batchId, { schema });
    if (r.state !== "ended") throw new Error(r.state);
    const by = Object.fromEntries(r.items.map((i) => [i.key, i]));
    expect(by.good).toMatchObject({ answer: "complete", data: { a: 1 } });
    expect(by.bad).toMatchObject({ answer: "invalid" });
    expect(by.bad).not.toHaveProperty("data");
    expect(await runRow(by.bad!.runId)).toMatchObject({ error_code: "IPB-AI-041" });
  });

  it("refuses more than INTERNAL, personal data, a model without batch, and a bad list", async () => {
    const g = gateway();
    expect(await code(g.batch(user, batchOf(["a"], { dataClass: "CONFIDENTIAL" })))).toBe(
      "IPB-AI-012",
    );
    const pii = { key: "p", messages: [{ role: "user" as const, content: "PAN AAAPL1234C" }] };
    expect(await code(g.batch(user, batchOf([], { items: [pii] })))).toBe("IPB-AI-012");
    expect(await code(g.batch(user, batchOf(["a"], { modelPin: INDIA })))).toMatch(
      /^IPB-AI-01[02]$/,
    );
    await expect(g.batch(user, batchOf([]))).rejects.toThrow("1 to 1000");
    await expect(g.batch(user, batchOf(["a", "a"]))).rejects.toThrow("same key");
    const left = await db.admin.query("select 1 from ai.batch where principal_id = $1", [
      user.principal.id,
    ]);
    expect(left.rows).toHaveLength(0);
  });

  it("a batch that the provider did not take is closed and frees its estimate", async () => {
    const submit = direct.batch!.submit;
    direct.batch!.submit = async () => {
      throw providerError(429);
    };
    try {
      expect(await code(gateway().batch(user, batchOf(["a"])))).toBe("IPB-AI-023");
    } finally {
      direct.batch!.submit = submit;
    }
    const b = await db.admin.query<{ id: string; state: string }>(
      "select id, state from ai.batch where principal_id = $1",
      [user.principal.id],
    );
    expect(b.rows[0]!.state).toBe("FAILED");
    expect((await items(b.rows[0]!.id)).some((i) => i.open)).toBe(false);
    expect(await gateway().batchResults(user, b.rows[0]!.id)).toEqual({ state: "failed" });
  });

  it("a batch that stopped before the provider's id came is given up after an hour", async () => {
    const { batchId } = await gateway().batch(user, batchOf(["a"]));
    await db.admin.query(
      "update ai.batch set state = 'SUBMITTING', provider_batch_id = null where id = $1",
      [batchId],
    );
    expect(await gateway().batchResults(user, batchId)).toEqual({ state: "open" });
    const later = gateway({ now: () => new Date(Date.now() + 2 * 3_600_000) });
    expect(await later.batchResults(user, batchId)).toEqual({ state: "failed" });
    expect((await items(batchId)).some((i) => i.open)).toBe(false);
  });
});
