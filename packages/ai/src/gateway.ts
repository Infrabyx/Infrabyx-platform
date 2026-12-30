// The LLM gateway (IPB-03 §03.3.A–H, §03.4.2, §03.4.5; PL4 plan §4). The only path from Infrabyx
// code to a language model. For each call it: checks the kill switches; computes the data class
// (never lower than any input, raised by the PII the scrubber finds); applies the per-user rate
// and input-size limits; runs the input classifier; resolves and renders the prompt; scrubs every
// outbound text above PUBLIC into reversible tokens; checks the cost caps; routes within the band
// and fails closed; calls the adapter with failover on 429/5xx/timeout; enforces the tool
// allow-list; runs the output classifier, restores the tokens and, for `structured`, validates the
// JSON with one repair turn; and records one `ai.run` row with a ledger entry and the
// RunCompleted, RunMetered and GuardrailTriggered events. No prompt or completion text is logged,
// traced or stored in the run. In a sandbox tenant (`tx.ctx.sandbox`, set by the kernel; PR-LDC-29,
// R1-D-87) a call whose data class is above INTERNAL is refused (IPB-PORT-003) and recorded as the
// other refusals are; so is one in a tenant whose flag the kernel could not read (fail closed).
// Since PR-OH-52 (R1-D-787): a caller's own monthly cap; `effort` and the provider's prompt cache;
// request fields that a model refuses are left out and named in the answer; a refusal of the model
// and an answer cut off at the limit are results of their own; an estimate of the cost, and a check
// for room, before a call; and batches (PUBLIC and INTERNAL data only, because nothing the scrubber
// replaced can be put back later: the tokens are never stored).
import { isList, isNumber, readSetting, readSettingOr } from "@infrabyx/contracts/setting-read";
import type { DataClass } from "@infrabyx/contracts/data-class";
import { IpbError } from "@infrabyx/contracts/errors";
import {
  isSandboxed,
  type AuditSink,
  type KernelContext,
  type MutationKernel,
  type OutboxWriter,
  type Tx,
} from "@infrabyx/contracts/kernel";
import {
  AI_EVENTS,
  AiProviderError,
  AiProvenance,
  bandOf,
  type Citation,
  CostCapReachedData,
  GuardrailTriggeredData,
  RouteFailedClosedData,
  RunCompletedData,
  RunMeteredData,
  type ChatMessage,
  type DataBlock,
  type EffortLevel,
  type LlmPort,
  type LlmPortRequest,
  type LlmPortResult,
  type LlmUsage,
  type ModelCapability,
  type RefusableParameter,
  type RoutingBand,
  type StopReason,
  type ToolCall,
  type ToolSpec,
} from "@infrabyx/contracts";
import { internalEvent } from "@infrabyx/config/events";
import { newId, sha256Hex } from "@infrabyx/crypto";
import { z } from "zod";
import {
  checkOutput,
  classifyInput,
  isOutputPolicy,
  type GuardKind,
  type OutputPolicy,
} from "./guard.js";
import { keySegment, KillSwitches, type SettingsReader } from "./kill.js";
import {
  assertCaller,
  assertUnderCaps,
  capInTheWay,
  capUse,
  costMicros,
  costOf,
  crossings,
  MICROS_PER_MINOR,
  type CapUse,
} from "./meter.js";
import { aiTrace } from "./obs.js";
import { insertRunHold, type RunHold } from "./retention.js";
import { renderTemplate, type PromptRegistry, type PromptVersion } from "./prompts.js";
import { CLASS_RANK, maxClass, type ModelRecord, type ModelRegistry } from "./registry.js";
import { assertSandboxAllows } from "./sandbox.js";
import { Scrubber, type ScrubSession } from "./scrub.js";
import { Breaker, Router, type RouteCandidate, type RoutePlan } from "./routing.js";
import { DATA_INSTRUCTION, wrapDataBlocks } from "./separation.js";

export interface LlmRequest {
  featureKey: string;
  skillKey?: string;
  /**
   * Who asks: a key of the product, such as the position of an agent (`^[a-z][a-z0-9_-]{0,63}$`),
   * never a person's name. Its month has a cap of its own (`ai.cost.caller_monthly_cap.{caller}` and
   * `…caller_monthly_token_cap.{caller}`), beside those of the feature and of the tenant.
   */
  callerKey?: string;
  /** The class the caller states; raised to the highest input class, never lowered (IPB-03-18). */
  dataClass: DataClass;
  /** `prompt_key@major` (IPB-03-25). */
  promptRef: string;
  variables?: Readonly<Record<string, unknown>>;
  /** Prior turns, already scrubbed. */
  messages?: readonly ChatMessage[];
  /** Data, never instructions (IPB-03-34). */
  dataBlocks?: readonly DataBlock[];
  modelPin?: string;
  maxOutputTokens?: number;
  temperature?: number;
  /** How much the model works on the answer; sent only to a model whose record names the level. */
  effort?: EffortLevel;
  /**
   * Let the provider keep the system prompt and the tools for a few minutes, so that the next call
   * with the same ones costs less. Sent only where the model record has both cache prices.
   */
  cache?: boolean;
  stop?: readonly string[];
  budget?: { timeoutMs?: number; costMinorUnits?: number };
  idempotencyKey?: string;
  /**
   * The approval, statutory output or maker-checker request this run belongs to: the run row is
   * then kept as long as that record is kept, never by the 180-day sweep (PL4-D-05).
   */
  hold?: RunHold;
}

export interface LlmToolsRequest extends LlmRequest {
  tools: readonly ToolSpec[];
  toolChoice?: "auto" | "none" | { name: string };
}

/** `structured` (IPB-03-36): the answer must be JSON valid against `schema` (JSON Schema). */
export interface LlmStructuredRequest extends LlmRequest {
  schema: Record<string, unknown>;
}

/** A field of the request that did not go to the model, because the model does not take it. */
export type NotSent = RefusableParameter | "effort" | "cache";

/**
 * How the answer ended: whole; refused by the model (or by the provider's own filter); or cut off, at
 * the limit of tokens or at an end that the platform does not know. Only a whole answer has tool
 * calls; the text of the others is not a result.
 */
export type AnswerKind = "complete" | "refused" | "cut_off";
const WHOLE: ReadonlySet<StopReason> = new Set(["end", "tool_use", "stop_sequence"]);
export const answerKind = (r: Pick<LlmPortResult, "stopReason">): AnswerKind =>
  WHOLE.has(r.stopReason) ? "complete" : r.stopReason === "refused" ? "refused" : "cut_off";

export interface LlmResult {
  runId: string;
  modelId: string;
  adapterKey: string;
  text: string;
  toolCalls: ToolCall[];
  usage: LlmUsage;
  cost: { minorUnits: number; currency: string } | null;
  /** The cost in millionths of the currency's major unit: a cheap call is 0 minor units. */
  costMicros: number | null;
  stopReason: StopReason;
  answer: AnswerKind;
  /** With `answer: "refused"`: the provider's own word for why, when it gives one. */
  refusal?: { category: string | null };
  /** Fields of the request that the model does not take and that were left out. */
  notSent: NotSent[];
  routeReason: string;
  candidatesConsidered: { model_id: string; reason: string }[];
  guard: { inputFlags: string[]; outputFlags: string[] };
  /** True when the output classifier withheld the answer (`IPB-AI-042`, "200 with blocked"). */
  blocked: boolean;
  /** Citations to the request's data blocks (IPB-03-31). */
  citations: Citation[];
  /** Data blocks were retrieved but the answer cites none of them (IPB-03-31). */
  ungrounded: boolean;
  /** The validated JSON of a `structured` call. */
  data?: unknown;
  provenance: AiProvenance;
  dataClass: DataClass;
}

/** What a call would cost before it is made (IPB-03-09). */
export interface CostEstimate {
  modelId: string;
  /** From the length of the text; the output is the most that the request allows. */
  inputTokens: number;
  outputTokens: number;
  /** Null when the model has no price. */
  costMicros: number | null;
  cost: { minorUnits: number; currency: string } | null;
  /** The day of the price, and the page it was read from. */
  priceAsOf: string | null;
  priceSourceUrl: string | null;
  /** The same call in a batch; `note` says why it cannot be in one. */
  batch: { possible: true; costMicros: number | null } | { possible: false; note: string };
}

/** Whether there is room under the caps now, and until when the work can wait if there is not. */
export type Room =
  | { free: true; caps: CapUse[] }
  | {
      free: false;
      scope: string;
      /** Null: waiting does not help, the work is larger than the whole cap. */
      waitUntil: Date | null;
      caps: CapUse[];
    };

/** One request of a batch; everything else is the same for all of them. */
export interface LlmBatchItem {
  /** The product's own key, unique in the batch; it stays here and never goes to the provider. */
  key: string;
  variables?: Readonly<Record<string, unknown>>;
  messages?: readonly ChatMessage[];
  dataBlocks?: readonly DataBlock[];
}

export interface LlmBatchRequest extends Omit<
  LlmRequest,
  "variables" | "messages" | "dataBlocks" | "hold" | "budget" | "idempotencyKey"
> {
  items: readonly LlmBatchItem[];
  /** Sent where the model has a JSON mode. Give the same one to `batchResults`, which validates it. */
  schema?: Record<string, unknown>;
}

export interface LlmBatchItemAnswer {
  key: string;
  runId: string;
  /** `failed`: the provider gave no answer. `invalid`: not JSON of the schema. */
  answer: AnswerKind | "failed" | "invalid";
  refusal?: { category: string | null };
  text: string;
  data?: unknown;
  usage: LlmUsage;
  costMicros: number | null;
  blocked: boolean;
  outputFlags: string[];
  /** Source ids of the item's data blocks that the answer cites. */
  cited: string[];
  provenance: AiProvenance;
}

export type LlmBatchState =
  | { state: "open" }
  /** It never reached the provider, or nobody can tell: submit it again. */
  | { state: "failed" }
  /** The provider no longer keeps the answers; what was not collected counts with its estimate. */
  | { state: "gone" }
  | { state: "ended"; items: LlmBatchItemAnswer[] };

/** The most requests in one batch of the gateway. */
export const MAX_BATCH_ITEMS = 1000;
/** A batch that has no provider id after this long was never submitted. */
const SUBMIT_GRACE_MS = 60 * 60 * 1000;

export interface LlmGatewayOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  product: string;
  settings: SettingsReader;
  registry: ModelRegistry;
  prompts: PromptRegistry;
  adapters: readonly LlmPort[];
  outbox?: OutboxWriter;
  kill?: KillSwitches;
  breaker?: Breaker;
  /** `ai.routing.breaker_failures` and `ai.routing.breaker_window_s`, read at boot (5 and 60). */
  breakerFailures?: number;
  breakerWindowSeconds?: number;
  /** Hosts whose markdown links survive inside data blocks. */
  allowedLinkHosts?: readonly string[];
  /** Overrides the scrubber built from `ai.scrub.patterns` (tests). */
  scrubber?: Scrubber;
  now?: () => Date;
}

type Op = "chat" | "tools" | "stream" | "structured";
interface StructuredSpec {
  schema: Record<string, unknown>;
  validator: z.ZodType;
}
const REPAIR_INSTRUCTION =
  "Your previous reply was not valid JSON for the required schema. Reply again with only the corrected JSON object, and nothing else.";

/** The JSON inside a reply: the whole text, or the first fenced block. */
function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  try {
    return { ok: true, value: JSON.parse((fenced ? fenced[1] : text) ?? "") };
  } catch {
    return { ok: false };
  }
}
/** The flag a run gets when its answer is not whole. */
const ANSWER_FLAG = { refused: "model_refused", cut_off: "cut_off" } as const;
const hasCachePrices = (m: ModelRecord): boolean =>
  typeof m.priceCacheReadPerMtok === "number" && typeof m.priceCacheWritePerMtok === "number";

/** Another collection of the same batch wrote this run first; its answer is the same. */
class AlreadyRecorded extends Error {}

interface BatchRow {
  id: string;
  feature_key: string;
  skill_key: string | null;
  caller_key: string | null;
  principal_id: string;
  principal_type: string;
  data_class: DataClass;
  prompt_key: string;
  prompt_version: string;
  model_id: string;
  route_reason: string;
  schema_sha256: string | null;
  provider_batch_id: string | null;
  state: "SUBMITTING" | "SUBMITTED" | "COLLECTED" | "FAILED" | "GONE";
  created_at: Date;
}
interface BatchItemRow {
  run_id: string;
  item_key: string;
  source_ids: string[];
  guard_flags: string[];
  est_tokens: number;
  /** A bigint: the driver gives it as text. */
  est_micros: string | null;
  open: boolean;
}
const schemaHash = (schema: Record<string, unknown> | undefined): string | null =>
  schema ? sha256Hex(JSON.stringify(schema)) : null;
const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_OUTPUT = 1024;

interface Prepared {
  dataClass: DataClass;
  band: RoutingBand;
  prompt: PromptVersion;
  /** As sent: rendered, with the data instruction when blocks are present, and scrubbed. */
  system: string;
  messages: ChatMessage[];
  inputFlags: string[];
  caps: CapUse[];
  scrubber: Scrubber;
  /** Null for PUBLIC requests, which are not scrubbed. */
  session: ScrubSession | null;
  policy: OutputPolicy;
}

interface RunRecord {
  id: string;
  featureKey: string;
  skillKey?: string;
  operation: Op;
  dataClass: DataClass;
  band: RoutingBand;
  prompt?: PromptVersion;
  modelId?: string;
  adapterKey?: string;
  outcome: "ok" | "failed" | "refused" | "blocked";
  errorCode?: string;
  routeReason: string;
  candidates: { model_id: string; reason: string }[];
  usage?: LlmUsage;
  cost?: { minorUnits: number; currency: string } | null;
  micros?: number | null;
  callerKey?: string;
  /** A run of a batch: who submitted it, and the item it closes. */
  batch?: { id: string; principalId: string; principalType: string };
  guardFlags: string[];
  providerRequestId?: string | null;
  durationMs: number;
  caps?: CapUse[];
  guardEvents: { kind: GuardKind | "tool_disallowed"; action: string }[];
  failedClosed?: boolean;
  hold?: RunHold;
}

export class LlmGateway {
  private readonly kill: KillSwitches;
  private readonly breaker: Breaker;
  private readonly router: Router<LlmPort>;
  private readonly now: () => Date;

  constructor(private readonly o: LlmGatewayOptions) {
    this.now = o.now ?? (() => new Date());
    this.kill = o.kill ?? new KillSwitches(o.settings);
    this.breaker =
      o.breaker ??
      new Breaker({
        failures: () => o.breakerFailures ?? 5,
        windowSeconds: () => o.breakerWindowSeconds ?? 60,
      });
    this.router = new Router(o.adapters, {
      settings: o.settings,
      kill: this.kill,
      breaker: this.breaker,
      now: this.now,
    });
  }

  /** Plain completion (IPB-03-02 `chat`). */
  chat(ctx: KernelContext, req: LlmRequest): Promise<LlmResult> {
    return this.execute(ctx, "chat", req, undefined);
  }

  /** Function calling with the skill's tool allow-list (IPB-03-02 `tools`, IPB-03-35). */
  tools(ctx: KernelContext, req: LlmToolsRequest): Promise<LlmResult> {
    return this.execute(ctx, "tools", req, req);
  }

  /**
   * JSON valid against `req.schema` (IPB-03-36): native JSON mode where the model record declares
   * `structured`, schema validation always, one bounded repair turn, then `IPB-AI-041`.
   */
  structured(ctx: KernelContext, req: LlmStructuredRequest): Promise<LlmResult> {
    let validator: z.ZodType;
    try {
      validator = z.fromJSONSchema(req.schema as Parameters<typeof z.fromJSONSchema>[0]);
    } catch {
      return Promise.reject(
        new IpbError("IPB-AI-041", { detail: "the output schema is not a usable JSON Schema" }),
      );
    }
    return this.execute(ctx, "structured", req, undefined, { schema: req.schema, validator });
  }

  /**
   * What a request would cost, on the model that it would go to now. Nothing is sent or recorded, and
   * the caps are not asked (`room` does that).
   */
  async estimateCost(
    ctx: KernelContext,
    req: LlmRequest & { tools?: readonly ToolSpec[] },
  ): Promise<CostEstimate> {
    const run = this.newRun("chat", req);
    const p = await this.prepare(ctx, req, run, { free: true });
    const tools = req.tools ? { ...req, tools: req.tools } : undefined;
    const plan = await this.plan(ctx, req, p, tools ? ["chat", "tools"] : ["chat"]);
    const c = plan.ordered[0];
    if (!c)
      throw new IpbError("IPB-AI-021", {
        detail: "no eligible model",
        meta: { degraded: true, candidates: plan.considered.length },
      });
    const est = c.adapter.estimateTokens(this.portRequest(c, p, req, tools).request);
    const usage = { inputTokens: est.input, outputTokens: est.output, cachedTokens: 0 };
    const batch = c.model.capabilities.includes("batch") && c.adapter.batch !== undefined;
    return {
      modelId: c.model.modelId,
      inputTokens: est.input,
      outputTokens: est.output,
      costMicros: costMicros(c.model, usage),
      cost: costOf(c.model, usage),
      priceAsOf: c.model.priceAsOf ?? null,
      priceSourceUrl: c.model.priceSourceUrl ?? null,
      batch:
        batch && CLASS_RANK[p.dataClass] <= CLASS_RANK.INTERNAL
          ? { possible: true, costMicros: costMicros(c.model, usage, { batch: true }) }
          : {
              possible: false,
              note: batch
                ? "a batch carries PUBLIC and INTERNAL data only"
                : (c.model.batchNote ?? "the model record does not name `batch`"),
            },
    };
  }

  /** Whether a call of this feature and caller would be let through now, and if not until when to wait. */
  async room(
    ctx: KernelContext,
    q: { featureKey: string; callerKey?: string; costMicros?: number; tokens?: number },
  ): Promise<Room> {
    assertCaller(q.callerKey);
    const caps = await this.o.kernel.read(ctx, (tx) =>
      capUse(tx, this.o.settings, ctx, q.featureKey, q.callerKey),
    );
    const add = { minor: (q.costMicros ?? 0) / MICROS_PER_MINOR, tokens: q.tokens ?? 0 };
    const hit = capInTheWay(caps, add);
    if (!hit) return { free: true, caps };
    const more = hit.unit === "tokens" ? add.tokens : add.minor;
    return {
      free: false,
      scope: hit.scope,
      waitUntil: hit.cap > 0 && more <= hit.cap ? (hit.resetsAt ?? null) : null,
      caps,
    };
  }

  /**
   * Many requests at the provider's batch price, answered within a day (IPB-03-02 `batch`). All go to
   * one model whose record names `batch`; without one it is IPB-AI-010. Each is checked as a single
   * call is. The estimate of all of them must fit under every cap, and counts against the caps until
   * the batch is collected.
   */
  async batch(ctx: KernelContext, req: LlmBatchRequest): Promise<{ batchId: string }> {
    const { items, schema, ...common } = req;
    if (!items.length || items.length > MAX_BATCH_ITEMS)
      throw new RangeError(`a batch has 1 to ${MAX_BATCH_ITEMS} items`);
    if (new Set(items.map((i) => i.key)).size !== items.length)
      throw new RangeError("two items of the batch have the same key");
    const started = this.now().getTime();
    const ready: { item: LlmBatchItem; run: RunRecord; p: Prepared; req: LlmRequest }[] = [];
    for (const item of items) {
      const { key: _key, ...own } = item;
      const one: LlmRequest = { ...common, ...own };
      const run = this.newRun(schema ? "structured" : "chat", one);
      try {
        const p = await this.prepare(ctx, one, run, { count: items.length });
        if (CLASS_RANK[p.dataClass] > CLASS_RANK.INTERNAL || p.session?.detections.length) {
          run.outcome = "refused";
          throw new IpbError("IPB-AI-012", {
            detail: `a batch carries PUBLIC and INTERNAL data without personal data; item ${item.key} has more`,
          });
        }
        ready.push({ item, run, p, req: one });
      } catch (e) {
        run.errorCode = (e as { code?: string }).code ?? "IPB-API-500";
        run.durationMs = this.now().getTime() - started;
        await this.record(ctx, run);
        throw e;
      }
    }
    const first = ready[0]!;
    // INTERNAL if any item is: all of them go the same way.
    const dataClass = maxClass(...ready.map((r) => r.p.dataClass));
    const plan = await this.plan(ctx, common, { band: bandOf(dataClass), dataClass }, [
      "chat",
      "batch",
    ]);
    const c = plan.ordered.find((x) => x.adapter.batch);
    if (!c?.adapter.batch)
      throw new IpbError("IPB-AI-010", {
        detail: "no eligible model takes a batch",
        meta: { candidates: plan.considered },
      });
    const structured = schema ? { schema, validator: z.unknown() } : undefined;
    const sent = ready.map((r) => {
      const { request } = this.portRequest(c, r.p, r.req, undefined, structured);
      const est = c.adapter.estimateTokens(request);
      const usage = { inputTokens: est.input, outputTokens: est.output, cachedTokens: 0 };
      return {
        ...r,
        request,
        tokens: est.input + est.output,
        micros: costMicros(c.model, usage, { batch: true }),
      };
    });
    const all = {
      minor: sent.reduce((n, s) => n + (s.micros ?? 0), 0) / MICROS_PER_MINOR,
      tokens: sent.reduce((n, s) => n + s.tokens, 0),
    };
    const id = newId("aib");
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        // One batch of an organisation at a time: the next one sees the estimate of this one.
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
          `ai.batch:${ctx.tenantId}`,
        ]);
        const caps = await capUse(tx, this.o.settings, ctx, req.featureKey, req.callerKey);
        assertUnderCaps(caps, all);
        await tx.query(
          `insert into ai.batch
             (id, tenant_id, feature_key, skill_key, caller_key, principal_id, principal_type,
              data_class, prompt_key, prompt_version, model_id, route_reason,
              schema_sha256)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            id,
            ctx.tenantId,
            req.featureKey,
            req.skillKey ?? null,
            req.callerKey ?? null,
            ctx.principal.id,
            ctx.principal.type,
            dataClass,
            first.p.prompt.promptKey,
            first.p.prompt.version,
            c.model.modelId,
            plan.reason,
            schemaHash(schema),
          ],
        );
        for (const s of sent)
          await tx.query(
            `insert into ai.batch_item
               (run_id, batch_id, tenant_id, item_key, source_ids, guard_flags, est_tokens, est_micros)
             values ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              s.run.id,
              id,
              ctx.tenantId,
              s.item.key,
              [...new Set((s.item.dataBlocks ?? []).map((b) => b.sourceId))],
              s.p.inputFlags,
              s.tokens,
              s.micros,
            ],
          );
        await this.o.audit.record(tx, {
          action: "ai.batch.submit",
          resourceType: "ai_batch",
          resourceId: id,
          after: { model_id: c.model.modelId, items: sent.length, data_class: dataClass },
        });
        await this.emitCaps(tx, ctx, caps, all);
      },
      { action: "ai.batch.submit" },
    );
    let providerId: string;
    try {
      ({ batchId: providerId } = await c.adapter.batch.submit(
        sent.map((s) => ({ id: s.run.id, request: s.request })),
      ));
    } catch (e) {
      if (!(e as AiProviderError).nothingSent) await this.breaker.failure(c.model.modelId);
      await this.closeBatch(ctx, id, "FAILED");
      throw new IpbError((e as AiProviderError).status === 429 ? "IPB-AI-023" : "IPB-AI-021", {
        detail: "the provider did not take the batch",
        meta: { degraded: true },
      });
    }
    this.breaker.success(c.model.modelId);
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          "update ai.batch set state = 'SUBMITTED', provider_batch_id = $2 where id = $1",
          [id, providerId],
        );
        await this.o.audit.record(tx, {
          action: "ai.batch.submitted",
          resourceType: "ai_batch",
          resourceId: id,
          after: { provider_batch_id: providerId },
        });
      },
      { action: "ai.batch.submitted" },
    );
    return { batchId: id };
  }

  /**
   * The answers of a batch, or that it is still open. Each item becomes a run once, with its tokens
   * and its cost; asked again, the answers come again from the provider for as long as it keeps them,
   * then the state is `gone`. No answer is stored here. A batch with a schema is collected with it.
   */
  async batchResults(
    ctx: KernelContext,
    batchId: string,
    o: { schema?: Record<string, unknown> } = {},
  ): Promise<LlmBatchState> {
    const { b, items } = await this.o.kernel.read(ctx, async (tx) => ({
      b: (await tx.query<BatchRow>("select * from ai.batch where id = $1", [batchId])).rows[0],
      items: (
        await tx.query<BatchItemRow>(
          "select * from ai.batch_item where batch_id = $1 order by run_id",
          [batchId],
        )
      ).rows,
    }));
    if (!b) throw new RangeError("no such batch");
    if (b.state === "FAILED") return { state: "failed" };
    if (b.state === "GONE") return { state: "gone" };
    if (b.schema_sha256 !== schemaHash(o.schema))
      throw new RangeError(
        b.schema_sha256
          ? "the batch was submitted with a schema: give the same one"
          : "the batch was submitted without a schema",
      );
    if (!b.provider_batch_id) {
      if (this.now().getTime() - b.created_at.getTime() < SUBMIT_GRACE_MS) return { state: "open" };
      await this.closeBatch(ctx, batchId, "FAILED");
      return { state: "failed" };
    }
    const model = await this.o.registry.get(ctx, b.model_id);
    const adapter = this.o.adapters.find((a) => a.descriptor.adapterKey === model.adapterKey);
    if (!adapter?.batch)
      throw new IpbError("IPB-AI-010", { detail: `${model.adapterKey} is not configured` });
    const port = adapter.batch;
    const provider = b.provider_batch_id;
    let results;
    try {
      if (!(await port.status(provider)).ended) return { state: "open" };
      results = await port.results(provider);
    } catch (e) {
      const x = e as AiProviderError;
      // Only after the provider's own time: before it, a refusal may come from a wrong key.
      const kept = this.now().getTime() - b.created_at.getTime() < port.keptDays * DAY_MS;
      if (kept || !(e instanceof AiProviderError) || x.retryable || x.nothingSent)
        throw new IpbError(x.status === 429 ? "IPB-AI-023" : "IPB-AI-021", {
          detail: "the provider did not give the results of the batch",
          meta: { degraded: true },
        });
      results = null;
    }
    if (!results && b.state === "COLLECTED") return { state: "gone" };
    const prompt = await this.o.prompts.version(ctx, b.prompt_key, b.prompt_version);
    const scrubber = await this.scrubberFor(ctx);
    const policy = await this.outputPolicy(ctx, b.feature_key);
    const validator = o.schema
      ? z.fromJSONSchema(o.schema as Parameters<typeof z.fromJSONSchema>[0])
      : null;
    const byId = new Map((results ?? []).map((r) => [r.id, r]));
    const out: LlmBatchItemAnswer[] = [];
    for (const i of items) {
      const got = byId.get(i.run_id);
      const run: RunRecord = {
        id: i.run_id,
        featureKey: b.feature_key,
        ...(b.skill_key ? { skillKey: b.skill_key } : {}),
        ...(b.caller_key ? { callerKey: b.caller_key } : {}),
        batch: { id: b.id, principalId: b.principal_id, principalType: b.principal_type },
        operation: o.schema ? "structured" : "chat",
        dataClass: b.data_class,
        band: bandOf(b.data_class),
        prompt,
        modelId: model.modelId,
        adapterKey: model.adapterKey,
        outcome: "failed",
        routeReason: b.route_reason,
        candidates: [],
        guardFlags: [...i.guard_flags],
        guardEvents: [],
        // The column is an integer: enough for 24 days, and a batch may be collected later.
        durationMs: Math.min(this.now().getTime() - b.created_at.getTime(), 2_147_483_647),
      };
      const res = got && "result" in got ? got.result : null;
      let answer: LlmBatchItemAnswer["answer"] = "failed";
      let text = "";
      let data: unknown;
      let blocked = false;
      let flags: string[] = [];
      let cited: string[] = [];
      if (res) {
        answer = answerKind(res);
        run.usage = res.usage;
        run.cost = costOf(model, res.usage, { batch: true });
        run.micros = costMicros(model, res.usage, { batch: true });
        run.providerRequestId = res.providerRequestId;
        const checked = checkOutput(res.text, {
          scrubber,
          systemPrompt: prompt.template,
          sourceIds: i.source_ids.length ? new Set(i.source_ids) : null,
          policy,
        });
        ({ flags, blocked, cited, text } = checked);
        run.guardEvents.push(...checked.events);
        if (answer !== "complete") flags = [...flags, ANSWER_FLAG[answer]];
        else if (validator && !blocked) {
          const j = parseJson(text);
          const v = j.ok ? validator.safeParse(j.value) : null;
          if (v?.success) data = v.data;
          else {
            answer = "invalid";
            flags = [...flags, "schema_invalid"];
            run.errorCode = "IPB-AI-041";
          }
        }
        run.guardFlags.push(...flags);
        if (blocked) run.errorCode = "IPB-AI-042";
        run.outcome = blocked || answer === "refused" || answer === "invalid" ? "refused" : "ok";
      } else {
        run.errorCode = "IPB-AI-021";
        if (!results) {
          // The provider may have answered and billed it: it is counted as it was estimated.
          run.usage = { inputTokens: i.est_tokens, outputTokens: 0, cachedTokens: 0 };
          run.micros = i.est_micros === null ? null : Number(i.est_micros);
          run.cost =
            run.micros === null
              ? null
              : {
                  minorUnits: Math.round(run.micros / MICROS_PER_MINOR),
                  currency: model.currency as string,
                };
          run.guardFlags.push("cost_estimated");
        }
      }
      if (i.open)
        await this.record(ctx, run).catch((e: unknown) => {
          if (!(e instanceof AlreadyRecorded)) throw e;
        });
      out.push({
        key: i.item_key,
        runId: i.run_id,
        answer,
        ...(res?.refusal ? { refusal: res.refusal } : {}),
        text,
        ...(data !== undefined ? { data } : {}),
        usage: run.usage ?? { inputTokens: 0, outputTokens: 0, cachedTokens: 0 },
        costMicros: run.micros ?? null,
        blocked,
        outputFlags: flags,
        cited,
        provenance: this.provenance(run.id, model.modelId, prompt),
      });
    }
    if (!results) {
      await this.closeBatch(ctx, batchId, "GONE");
      return { state: "gone" };
    }
    if (b.state !== "COLLECTED") await this.closeBatch(ctx, batchId, "COLLECTED");
    return { state: "ended", items: out };
  }

  private async closeBatch(
    ctx: KernelContext,
    id: string,
    state: "COLLECTED" | "FAILED" | "GONE",
  ): Promise<void> {
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query("update ai.batch set state = $2, collected_at = now() where id = $1", [
          id,
          state,
        ]);
        await tx.query("update ai.batch_item set open = false where batch_id = $1 and open", [id]);
        await this.o.audit.record(tx, {
          action: state === "COLLECTED" ? "ai.batch.collect" : "ai.batch.fail",
          resourceType: "ai_batch",
          resourceId: id,
          after: { state },
        });
      },
      { action: state === "COLLECTED" ? "ai.batch.collect" : "ai.batch.fail" },
    );
  }

  private provenance(runId: string, modelId: string, prompt: PromptVersion): AiProvenance {
    return AiProvenance.parse({
      generated_by: "vidhi",
      model_id: modelId,
      prompt_ref: `${prompt.promptKey}@${prompt.version}`,
      prompt_hash: prompt.contentSha256,
      run_id: runId,
      created_at: this.now().toISOString(),
      c2pa_manifest_ref: null,
    });
  }

  private newRun(op: Op, req: LlmRequest): RunRecord {
    return {
      id: newId("run"),
      featureKey: req.featureKey,
      ...(req.skillKey ? { skillKey: req.skillKey } : {}),
      ...(req.callerKey ? { callerKey: req.callerKey } : {}),
      ...(req.hold ? { hold: req.hold } : {}),
      operation: op,
      dataClass: req.dataClass,
      band: bandOf(req.dataClass),
      outcome: "failed",
      routeReason: "none",
      candidates: [],
      guardFlags: [],
      guardEvents: [],
      durationMs: 0,
    };
  }

  private async plan(
    ctx: KernelContext,
    req: Pick<LlmRequest, "featureKey" | "modelPin">,
    p: Pick<Prepared, "band" | "dataClass">,
    capabilities: ModelCapability[],
  ): Promise<RoutePlan<LlmPort>> {
    return this.router.plan(ctx, await this.o.registry.routingSnapshot(ctx), {
      featureKey: req.featureKey,
      band: p.band,
      dataClass: p.dataClass,
      capabilities,
      primary: "chat",
      ...(req.modelPin ? { modelPin: req.modelPin } : {}),
      crossBorderAllowed: await this.crossBorder(ctx),
    });
  }

  /** A limit or policy of the organisation; the run is refused while it cannot be read. */
  private async limit(
    ctx: KernelContext,
    run: RunRecord,
    key: string,
    unset: number,
  ): Promise<number> {
    try {
      return (await readSetting(this.o.settings, ctx, key, { is: isNumber })) ?? unset;
    } catch (e) {
      run.outcome = "refused";
      throw e;
    }
  }

  private scrubberCache: { key: string; scrubber: Scrubber } | null = null;
  /** The scrubber for `ai.scrub.patterns`; an unreadable or invalid setting fails closed. */
  private async scrubberFor(ctx: KernelContext): Promise<Scrubber> {
    if (this.o.scrubber) return this.o.scrubber;
    const extra = await readSetting(this.o.settings, ctx, "ai.scrub.patterns", { is: isList });
    const key = JSON.stringify(extra ?? []);
    if (this.scrubberCache?.key !== key)
      this.scrubberCache = { key, scrubber: new Scrubber(extra ?? []) };
    return this.scrubberCache.scrubber;
  }

  /** `free`: an estimate, which counts against no limit. `count`: the runs asked for at once. */
  private async prepare(
    ctx: KernelContext,
    req: LlmRequest,
    run: RunRecord,
    o: { free?: boolean; count?: number } = {},
  ): Promise<Prepared> {
    try {
      assertCaller(req.callerKey);
    } catch (e) {
      run.outcome = "refused";
      delete run.callerKey; // not a key: not written either
      throw e;
    }
    const gate = await this.kill.gateway(ctx, req.featureKey);
    if (gate.on) {
      run.outcome = "blocked";
      throw new IpbError("IPB-AI-001", { detail: `${gate.on} is on`, meta: { switch: gate.on } });
    }
    const feature = keySegment(req.featureKey);
    // IPB-03-38: runs per user per hour.
    const perHour = await this.limit(ctx, run, "ai.limits.user_runs_per_hour", 120);
    // The same read gives the tenant's sandbox flag, as the kernel read it (R1-D-87).
    const { recent, sandbox } = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<{ n: number }>(
        `select (
             (select count(*) from ai.run
               where principal_id = $1 and created_at > now() - interval '1 hour'
                 and batch_id is null)
           + (select count(*) from ai.batch_item i join ai.batch b on b.id = i.batch_id
               where b.principal_id = $1 and i.created_at > now() - interval '1 hour')
         )::int as n`,
        [ctx.principal.id],
      );
      return { recent: r.rows[0]?.n ?? 0, sandbox: isSandboxed(tx.ctx) };
    });
    if (!o.free && recent + (o.count ?? 1) > perHour) {
      run.outcome = "refused";
      throw new IpbError("IPB-SEC-019", { meta: { limit: "ai.limits.user_runs_per_hour" } });
    }

    const blocksMax = maxClass(...(req.dataBlocks ?? []).map((b) => b.dataClass));
    if (CLASS_RANK[req.dataClass] < CLASS_RANK[blocksMax]) {
      run.outcome = "refused";
      throw new IpbError("IPB-AI-020", {
        detail: `stated ${req.dataClass} is below an input of class ${blocksMax}`,
      });
    }
    // IPB-03-18, 03-28: what the scrubber finds raises the class; scrubbing never lowers it.
    const scrubber = await this.scrubberFor(ctx);
    const variableText = Object.values(req.variables ?? {}).map((v) =>
      typeof v === "string" ? v : JSON.stringify(v),
    );
    const inputs = [
      ...variableText,
      ...(req.messages ?? []).map((m) => m.content),
      ...(req.dataBlocks ?? []).map((b) => b.text),
    ];
    const detected = maxClass(
      ...inputs.flatMap((t) => scrubber.detect(t).map((d) => scrubber.classOf(d.kind))),
    );
    const dataClass = maxClass(req.dataClass, blocksMax, detected);
    const inputFlags: string[] = [];
    if (CLASS_RANK[dataClass] > CLASS_RANK[maxClass(req.dataClass, blocksMax)])
      inputFlags.push("class_raised");
    const band = bandOf(dataClass);
    run.dataClass = dataClass;
    run.band = band;
    try {
      assertSandboxAllows(sandbox, dataClass, run.guardFlags);
    } catch (e) {
      run.outcome = "refused";
      throw e;
    }
    const prompt = await this.o.prompts.resolve(ctx, req.promptRef);
    run.prompt = prompt;
    if (CLASS_RANK[dataClass] > CLASS_RANK[prompt.dataClassMax]) {
      run.outcome = "refused";
      throw new IpbError("IPB-AI-012", {
        detail: `${dataClass} data is above ${prompt.promptKey}@${prompt.version}'s ${prompt.dataClassMax}`,
      });
    }

    // IPB-03-33: the input classifier, over the caller's own text (data blocks are data).
    const threshold = await this.limit(ctx, run, `ai.guard.input_threshold.${feature}`, 0.7);
    const verdict = classifyInput([
      ...variableText,
      ...(req.messages ?? []).filter((m) => m.role === "user").map((m) => m.content),
    ]);
    if (verdict.score >= threshold) {
      run.outcome = "refused";
      run.guardFlags.push("injection_blocked");
      run.guardEvents.push({ kind: "injection", action: "refuse" });
      throw new IpbError("IPB-AI-042", {
        detail: "the request was blocked by the input classifier",
        meta: { blocked: true, stage: "input", score: verdict.score },
      });
    }

    let system = renderTemplate(prompt.template, req.variables ?? {});
    const messages: ChatMessage[] = [...(req.messages ?? [])];
    if (req.dataBlocks?.length) {
      const w = wrapDataBlocks(req.dataBlocks, this.o.allowedLinkHosts ?? []);
      if (w.neutralised) {
        inputFlags.push("injection_neutralised");
        run.guardEvents.push({ kind: "injection", action: "neutralise" });
      }
      const first = messages[0];
      if (first && first.role === "user")
        messages[0] = { role: "user", content: `${w.text}\n\n${first.content}` };
      else messages.unshift({ role: "user", content: w.text });
      system = `${system}\n\n${DATA_INSTRUCTION}`;
    }
    if (!messages.length) messages.push({ role: "user", content: "Follow the instructions." });

    // IPB-03-38: oversized input is refused for the caller to chunk; never truncated silently.
    const maxTokens = await this.limit(ctx, run, "ai.limits.max_input_tokens", 200_000);
    const chars = system.length + messages.reduce((n, m) => n + m.content.length, 0);
    const estimated = Math.ceil(chars / 4);
    if (estimated > maxTokens) {
      run.outcome = "refused";
      throw new IpbError("IPB-SEC-013", {
        detail: "the input is larger than ai.limits.max_input_tokens; split it and retry",
        meta: { truncated: false, estimated_tokens: estimated, limit: maxTokens },
      });
    }

    // IPB-03-27: every outbound text above PUBLIC is scrubbed into reversible tokens.
    let session: ScrubSession | null = null;
    let sent: ChatMessage[] = messages;
    if (dataClass !== "PUBLIC") {
      const sc = scrubber.session();
      session = sc;
      system = sc.scrub(system);
      sent = messages.map((m) => ({ role: m.role, content: sc.scrub(m.content) }));
      if (sc.detections.length) inputFlags.push("scrubbed");
    }

    let caps: CapUse[];
    try {
      caps = await this.o.kernel.read(ctx, (tx) =>
        capUse(tx, this.o.settings, ctx, req.featureKey, req.callerKey),
      );
      if (!o.free) assertUnderCaps(caps);
    } catch (e) {
      run.outcome = "refused";
      throw e;
    }
    return {
      dataClass,
      band,
      prompt,
      system,
      messages: sent,
      inputFlags,
      caps,
      scrubber,
      session,
      policy: await this.outputPolicy(ctx, req.featureKey),
    };
  }

  private async outputPolicy(ctx: KernelContext, featureKey: string): Promise<OutputPolicy> {
    const key = `ai.guard.output_policy.${keySegment(featureKey)}`;
    const policy = await readSettingOr(this.o.settings, ctx, key, {
      is: isOutputPolicy,
      unreadable: "refuse" as const,
      used: "strict",
    });
    return policy === "refuse" ? "refuse" : "redact";
  }

  private async crossBorder(ctx: KernelContext): Promise<boolean> {
    try {
      return (await this.o.settings.get(ctx, "trust.privacy.cross_border_ai_allowed")) === true;
    } catch {
      return false;
    }
  }

  private portRequest(
    c: RouteCandidate<LlmPort>,
    p: Prepared,
    req: LlmRequest,
    tools: LlmToolsRequest | undefined,
    structured?: StructuredSpec,
  ): { request: LlmPortRequest; notSent: NotSent[] } {
    const refused = new Set<NotSent>([
      ...(c.model.refusedParameters ?? []),
      ...(c.adapter.descriptor.refusedParameters ?? []),
    ]);
    if (req.effort && !c.model.effortLevels?.includes(req.effort)) refused.add("effort");
    // Without both prices the caps would not see what the cache costs.
    if (!hasCachePrices(c.model)) refused.add("cache");
    const forced = typeof tools?.toolChoice === "object";
    const asked: Record<NotSent, boolean> = {
      temperature: req.temperature !== undefined,
      stop: Boolean(req.stop?.length),
      tool_choice: forced,
      effort: req.effort !== undefined,
      cache: req.cache === true,
    };
    const send = (k: NotSent) => asked[k] && !refused.has(k);
    const request: LlmPortRequest = {
      model: c.model.providerModelName,
      system: p.system,
      messages: p.messages,
      // Native JSON mode only where the model record declares it; validation always follows.
      ...(structured && c.model.capabilities.includes("structured")
        ? { schema: structured.schema }
        : {}),
      ...(tools
        ? {
            tools: tools.tools,
            ...(tools.toolChoice && (!forced || send("tool_choice"))
              ? { toolChoice: tools.toolChoice }
              : {}),
          }
        : {}),
      maxOutputTokens: Math.min(
        req.maxOutputTokens ?? DEFAULT_MAX_OUTPUT,
        c.model.maxOutputTokens ?? Number.MAX_SAFE_INTEGER,
      ),
      ...(send("temperature") ? { temperature: req.temperature as number } : {}),
      ...(send("effort") ? { effort: req.effort as EffortLevel } : {}),
      ...(send("cache") ? { cache: true } : {}),
      ...(send("stop") ? { stop: req.stop as readonly string[] } : {}),
      timeoutMs: req.budget?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      ...(req.idempotencyKey ? { idempotencyKey: req.idempotencyKey } : {}),
    };
    const notSent = (Object.keys(asked) as NotSent[]).filter((k) => asked[k] && refused.has(k));
    return { request, notSent };
  }

  private async execute(
    ctx: KernelContext,
    op: Op,
    req: LlmRequest,
    tools: LlmToolsRequest | undefined,
    structured?: StructuredSpec,
  ): Promise<LlmResult> {
    const started = this.now().getTime();
    const run = this.newRun(op, req);
    const finish = async () => {
      run.durationMs = this.now().getTime() - started;
      await this.record(ctx, run);
    };
    let p: Prepared;
    try {
      p = await this.prepare(ctx, req, run);
    } catch (e) {
      run.errorCode = (e as { code?: string }).code ?? "IPB-API-500";
      await finish();
      throw e;
    }
    run.guardFlags.push(...p.inputFlags);
    const capabilities: ModelCapability[] = tools ? ["chat", "tools"] : ["chat"];
    let plan;
    try {
      plan = await this.plan(ctx, req, p, capabilities);
    } catch (e) {
      run.outcome = "refused";
      run.errorCode = (e as { code?: string }).code ?? "IPB-API-500";
      await finish();
      throw e;
    }
    run.routeReason = plan.reason;
    run.candidates = [...plan.considered];

    let lastStatus: number | null = null;
    let retryAfterMs = 0;
    for (const c of plan.ordered) {
      const { request: preq, notSent } = this.portRequest(c, p, req, tools, structured);
      const budget = req.budget?.costMinorUnits;
      if (budget !== undefined) {
        const est = c.adapter.estimateTokens(preq);
        const cost = costOf(c.model, {
          inputTokens: est.input,
          outputTokens: est.output,
          cachedTokens: 0,
        });
        if (cost && cost.minorUnits > budget) {
          run.candidates.push({ model_id: c.model.modelId, reason: "over the call budget" });
          continue;
        }
      }
      let res: LlmPortResult;
      try {
        res = await aiTrace(
          "chat",
          {
            provider: c.adapter.descriptor.adapterKey,
            requestModel: c.model.providerModelName,
            tenantId: ctx.tenantId,
            featureKey: req.featureKey,
            dataClass: p.dataClass,
            runId: run.id,
            routeReason: plan.reason,
          },
          async (span) => {
            const r = await c.adapter.chat(preq);
            span.set({
              ...(r.responseModel ? { responseModel: r.responseModel } : {}),
              inputTokens: r.usage.inputTokens,
              outputTokens: r.usage.outputTokens,
            });
            return r;
          },
        );
      } catch (e) {
        if (e instanceof AiProviderError && e.nothingSent) {
          run.candidates.push({ model_id: c.model.modelId, reason: `not available: ${e.message}` });
          continue;
        }
        if (e instanceof AiProviderError && e.retryable) {
          lastStatus = e.status;
          retryAfterMs = Math.max(retryAfterMs, e.retryAfterMs ?? 0);
          await this.breaker.failure(c.model.modelId);
          run.candidates.push({
            model_id: c.model.modelId,
            reason: `failed ${e.status ?? "timeout"}`,
          });
          continue;
        }
        await this.breaker.failure(c.model.modelId);
        run.modelId = c.model.modelId;
        run.adapterKey = c.model.adapterKey;
        run.errorCode = "IPB-AI-021";
        run.candidates.push({
          model_id: c.model.modelId,
          reason: `failed ${(e as AiProviderError).status ?? "error"}`,
        });
        await finish();
        throw new IpbError("IPB-AI-021", {
          detail: "the provider refused the request",
          meta: { degraded: true },
        });
      }
      this.breaker.success(c.model.modelId);
      run.modelId = c.model.modelId;
      run.adapterKey = c.model.adapterKey;
      run.usage = res.usage;
      run.cost = costOf(c.model, res.usage);
      run.micros = costMicros(c.model, res.usage);
      run.providerRequestId = res.providerRequestId;
      run.caps = p.caps;
      // IPB-03-35: a tool the request did not allow halts the run.
      const allowed = new Set((tools?.tools ?? []).map((t) => t.name));
      const rogue = res.toolCalls.filter((t) => !allowed.has(t.name));
      if (rogue.length) {
        run.outcome = "refused";
        run.errorCode = "IPB-AI-040";
        run.guardFlags.push("tool_disallowed");
        run.guardEvents.push({ kind: "tool_disallowed", action: "halt" });
        await finish();
        throw new IpbError("IPB-AI-040", {
          detail: `the model called tools outside the allow-list`,
          meta: { tools: rogue.map((t) => t.name) },
        });
      }

      // IPB-03-37, 03-39: the output classifier, on the text as the model wrote it (tokens in).
      const blocks = req.dataBlocks ?? [];
      const sourceIds = blocks.length ? new Set(blocks.map((b) => b.sourceId)) : null;
      const check = (raw: string) => {
        const out = checkOutput(raw, {
          scrubber: p.scrubber,
          systemPrompt: p.system,
          sourceIds,
          policy: p.policy,
        });
        for (const f of out.flags) if (!run.guardFlags.includes(f)) run.guardFlags.push(f);
        run.guardEvents.push(...out.events);
        return out;
      };
      const restore = (t: string) => (p.session ? p.session.restore(t) : t);
      let out = check(res.text);
      let data: unknown;
      // A refusal and an answer cut off at the limit are results, not faults: no repair turn is paid
      // for, and a tool call that may be half written is not handed over.
      let answer = answerKind(res);
      let refusal = res.refusal;
      let stopReason = res.stopReason;
      const unfinished = async (): Promise<never> => {
        run.guardFlags.push(ANSWER_FLAG[answer as "refused" | "cut_off"]);
        run.outcome = "refused";
        run.errorCode = "IPB-AI-041";
        await finish();
        throw new IpbError("IPB-AI-041", {
          detail:
            answer === "refused"
              ? "the model refused the request"
              : "the answer was cut off before its end",
          meta: { answer, ...(refusal ? { refusal_category: refusal.category } : {}) },
        });
      };
      if (structured && !out.blocked && answer !== "complete") await unfinished();
      // IPB-03-36: structured output is validated, with one bounded repair turn.
      if (structured && !out.blocked) {
        const validate = (text: string) => {
          const j = parseJson(restore(text));
          if (!j.ok) return { ok: false as const };
          const v = structured.validator.safeParse(j.value);
          return v.success ? { ok: true as const, value: v.data } : { ok: false as const };
        };
        let v = validate(out.text);
        if (!v.ok) {
          run.guardFlags.push("schema_repair");
          let repaired: LlmPortResult | null;
          try {
            repaired = await c.adapter.chat({
              ...preq,
              messages: [
                ...preq.messages,
                { role: "assistant", content: res.text },
                { role: "user", content: REPAIR_INSTRUCTION },
              ],
            });
          } catch {
            repaired = null;
          }
          if (repaired) {
            run.usage = {
              inputTokens: run.usage.inputTokens + repaired.usage.inputTokens,
              outputTokens: run.usage.outputTokens + repaired.usage.outputTokens,
              cachedTokens: run.usage.cachedTokens + repaired.usage.cachedTokens,
              cacheWriteTokens:
                (run.usage.cacheWriteTokens ?? 0) + (repaired.usage.cacheWriteTokens ?? 0),
            };
            // Two requests: each has its own length, so their costs are added, not worked out anew.
            const second = costMicros(c.model, repaired.usage);
            run.micros = run.micros === null || second === null ? null : (run.micros ?? 0) + second;
            run.cost =
              run.micros === null
                ? null
                : {
                    minorUnits: Math.round(run.micros / MICROS_PER_MINOR),
                    currency: c.model.currency as string,
                  };
            out = check(repaired.text);
            answer = answerKind(repaired);
            refusal = repaired.refusal;
            stopReason = repaired.stopReason;
            if (!out.blocked && answer !== "complete") await unfinished();
            v = out.blocked ? { ok: false } : validate(out.text);
          }
          if (!out.blocked && !v.ok) {
            run.outcome = "refused";
            run.errorCode = "IPB-AI-041";
            run.guardFlags.push("schema_invalid");
            run.guardEvents.push({ kind: "schema", action: "refuse" });
            await finish();
            throw new IpbError("IPB-AI-041", {
              detail: "the output failed schema validation after one repair",
            });
          }
        }
        if (v.ok) data = v.value;
      }
      const cited: Citation[] = out.cited.map((id) => {
        const b = blocks.find((x) => x.sourceId === id) as DataBlock;
        return {
          source_id: id,
          resource_ref: b.resourceRef ?? null,
          locator: b.locator ?? null,
          quote_hash: sha256Hex(b.text),
        };
      });
      const ungrounded = blocks.some((b) => b.kind === "retrieved") && !cited.length;
      if (ungrounded) run.guardFlags.push("ungrounded");
      if (out.blocked) run.errorCode = "IPB-AI-042";
      if (answer !== "complete") run.guardFlags.push(ANSWER_FLAG[answer]);
      run.outcome = out.blocked || answer === "refused" ? "refused" : "ok";
      await finish();
      return {
        runId: run.id,
        modelId: c.model.modelId,
        adapterKey: c.model.adapterKey,
        text: out.blocked ? "" : restore(out.text),
        toolCalls: (answer === "complete" ? res.toolCalls : []).map((t) => ({
          ...t,
          arguments: p.session ? p.session.restoreDeep(t.arguments) : t.arguments,
        })),
        usage: run.usage,
        cost: run.cost,
        costMicros: run.micros ?? null,
        stopReason,
        answer,
        ...(refusal ? { refusal } : {}),
        notSent,
        routeReason: plan.reason,
        candidatesConsidered: run.candidates,
        guard: { inputFlags: p.inputFlags, outputFlags: out.flags },
        blocked: out.blocked,
        citations: cited,
        ungrounded,
        ...(data !== undefined ? { data } : {}),
        provenance: this.provenance(run.id, c.model.modelId, p.prompt),
        dataClass: p.dataClass,
      };
    }
    // Nothing eligible, or every eligible candidate failed: fail closed (IPB-03-20).
    const code = lastStatus === 429 ? "IPB-AI-023" : "IPB-AI-021";
    run.outcome = "refused";
    run.errorCode = code;
    run.failedClosed = code === "IPB-AI-021";
    await finish();
    throw new IpbError(code, {
      detail: plan.ordered.length ? "every eligible model failed" : "no eligible model",
      meta: {
        degraded: true,
        candidates: run.candidates.length,
        ...(retryAfterMs ? { retry_after_ms: retryAfterMs } : {}),
      },
    });
  }

  private async emit(
    tx: Tx,
    ctx: KernelContext,
    event: { module: string; name: string },
    data: Record<string, unknown>,
  ): Promise<void> {
    await this.o.outbox?.publish(tx, "ai", {
      envelope: internalEvent({ product: this.o.product, event, tenantId: ctx.tenantId, data }),
    });
  }

  /** `CostCapReached` for each cap that `add` takes across 80 % or 100 %. */
  private async emitCaps(
    tx: Tx,
    ctx: KernelContext,
    caps: readonly CapUse[],
    add: { minor: number | null; tokens: number },
  ): Promise<void> {
    for (const c of crossings(caps, add))
      await this.emit(
        tx,
        ctx,
        AI_EVENTS.CostCapReached,
        CostCapReachedData.parse({
          tenant_id: ctx.tenantId,
          scope: c.scope,
          cap: c.cap,
          used: c.after,
          level: c.level,
        }),
      );
  }

  /** One `ai.run` row, its ledger entry and events, in one transaction. */
  private async record(ctx: KernelContext, run: RunRecord): Promise<void> {
    const usage = run.usage ?? { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        // The item is closed with its run: of two collections at once, only the first writes.
        if (run.batch) {
          const closed = await tx.query(
            "update ai.batch_item set open = false where run_id = $1 and open returning run_id",
            [run.id],
          );
          if (!closed.rows.length) throw new AlreadyRecorded();
        }
        await tx.query(
          `insert into ai.run
             (id, tenant_id, feature_key, skill_key, principal_id, principal_type, operation,
              data_class, band, prompt_ref, prompt_sha256, model_id, adapter_key, outcome,
              error_code, route_reason, candidates, tokens_in, tokens_out, cached_tokens,
              cost_minor_units, currency, guard_flags, provider_request_id, duration_ms,
              caller_key, cost_micros, cache_write_tokens, batch_id)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
                   $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29)`,
          [
            run.id,
            ctx.tenantId,
            run.featureKey,
            run.skillKey ?? null,
            run.batch?.principalId ?? ctx.principal.id,
            run.batch?.principalType ?? ctx.principal.type,
            run.operation,
            run.dataClass,
            run.band,
            run.prompt ? `${run.prompt.promptKey}@${run.prompt.version}` : null,
            run.prompt?.contentSha256 ?? null,
            run.modelId ?? null,
            run.adapterKey ?? null,
            run.outcome,
            run.errorCode ?? null,
            run.routeReason,
            JSON.stringify(run.candidates),
            usage.inputTokens,
            usage.outputTokens,
            usage.cachedTokens,
            run.cost?.minorUnits ?? null,
            run.cost?.currency ?? null,
            run.guardFlags,
            run.providerRequestId ?? null,
            run.durationMs,
            run.callerKey ?? null,
            run.micros ?? null,
            usage.cacheWriteTokens ?? 0,
            run.batch?.id ?? null,
          ],
        );
        await this.o.audit.record(tx, {
          action: "ai.run",
          resourceType: "ai_run",
          resourceId: run.id,
          after: {
            outcome: run.outcome,
            error: run.errorCode ?? null,
            model_id: run.modelId ?? null,
            data_class: run.dataClass,
            route: run.routeReason,
          },
        });
        if (run.hold) await insertRunHold(tx, this.o.audit, ctx, run.id, run.hold);
        const emit = (event: { module: string; name: string }, data: Record<string, unknown>) =>
          this.emit(tx, ctx, event, data);
        if (run.failedClosed)
          await emit(
            AI_EVENTS.RouteFailedClosed,
            RouteFailedClosedData.parse({
              tenant_id: ctx.tenantId,
              feature_key: run.featureKey,
              data_class: run.dataClass,
              candidates_considered: run.candidates,
            }),
          );
        for (const g of run.guardEvents)
          await emit(
            AI_EVENTS.GuardrailTriggered,
            GuardrailTriggeredData.parse({ run_id: run.id, ...g }),
          );
        if (!run.modelId) return;
        const tokens = {
          input_tokens: usage.inputTokens,
          output_tokens: usage.outputTokens,
          cached_tokens: usage.cachedTokens,
        };
        await emit(
          AI_EVENTS.RunCompleted,
          RunCompletedData.parse({
            run_id: run.id,
            tenant_id: ctx.tenantId,
            feature_key: run.featureKey,
            model_id: run.modelId,
            data_class: run.dataClass,
            usage: tokens,
            cost_minor_units: run.cost?.minorUnits ?? null,
            currency: run.cost?.currency ?? null,
            guard_flags: run.guardFlags,
            duration_ms: run.durationMs,
          }),
        );
        await emit(
          AI_EVENTS.RunMetered,
          RunMeteredData.parse({
            run_id: run.id,
            tenant_id: ctx.tenantId,
            feature_key: run.featureKey,
            cost_minor_units: run.cost?.minorUnits ?? null,
            currency: run.cost?.currency ?? null,
            tokens,
          }),
        );
        await this.emitCaps(tx, ctx, run.caps ?? [], {
          minor: run.micros == null ? null : run.micros / MICROS_PER_MINOR,
          tokens: usage.inputTokens + usage.outputTokens,
        });
      },
      { action: "ai.run" },
    );
  }
}
