// LLM adapter `anthropic_direct` (IPB-03-03; PR-OH-52; R1-D-787): Anthropic's own Messages API at
// api.anthropic.com, from its published pages.
// - It is answered outside India: residency US (every request says `inference_geo: "us"`) or GLOBAL.
//   So it carries PUBLIC and INTERNAL data only; the gateway refuses anything higher, and a tenant
//   must allow AI across the border.
// - What Anthropic keeps is a fact of the contract, not of a call: the model record says 30 days, or
//   zero with the proof. Some models need the 30 days and answer 400 to an organisation without them.
// - The key comes from the SECRETS port and is read for every call, so a rotated key is taken up
//   without a restart; after a 401 the port's own cache is emptied and the key is read once more.
// - API version 2026-10-21, on which no model takes `temperature`; it is named in the descriptor and
//   never sent. Thinking blocks are not text and are left out; they count against `max_tokens`.
// - Many requests at once through the Message Batches API, at half the price, within 24 hours.
// - Over the platform's guarded client, as the other two HTTP adapters; no further package. Bodies are
//   never logged (IPB-03-10). Streaming is emulated (PL4-D-04).
import {
  AiProviderError,
  type AiAdapterDescriptor,
  type LlmBatchItemResult,
  type LlmBatchPort,
  type LlmChunk,
  type LlmPort,
  type LlmPortRequest,
  type LlmPortResult,
  type ModelCapability,
  type PortHealth,
  type SecretsPort,
  type StopReason,
  type ToolCall,
} from "@infrabyx/contracts";
import { createEgress, type EgressResponse } from "../core/http.js";
import {
  aiDescriptor,
  emulatedStream,
  estimateTokens,
  parseArgs,
  refuse,
  toProviderError,
  unavailable,
} from "./common.js";

export const ANTHROPIC_ADAPTER_KEY = "anthropic_direct";
export const ANTHROPIC_VERSION = "2026-10-21";
const HOST = "api.anthropic.com";
/** The results of a batch: one line for each request, up to this much in all. */
const MAX_RESULT_BYTES = 256 * 1024 * 1024;

export interface AnthropicDirectOptions {
  /** `int.llm.anthropic_direct.enabled`, read on every call. */
  enabled: () => Promise<boolean> | boolean;
  /** US: every request asks to be answered in the United States. GLOBAL: anywhere. */
  residency: "US" | "GLOBAL";
  secrets: Pick<SecretsPort, "get"> & { clear?(): void };
  /** e.g. `secrets/<env>/ai/anthropic/api_key`. */
  keyPath: string;
  /** Tests only: the stub. */
  baseUrl?: string;
  allowLoopbackHttp?: boolean;
}

interface MessageBody {
  id?: string;
  model?: string;
  content?: { type?: string; text?: string; id?: string; name?: string; input?: unknown }[];
  stop_reason?: string | null;
  stop_details?: { category?: string | null } | null;
  usage?: {
    input_tokens?: number | null;
    output_tokens?: number | null;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
    inference_geo?: string | null;
  };
}

const STOP: Record<string, StopReason> = {
  end_turn: "end",
  tool_use: "tool_use",
  max_tokens: "max_tokens",
  model_context_window_exceeded: "max_tokens",
  stop_sequence: "stop_sequence",
  refusal: "refused",
};

const MARK = { cache_control: { type: "ephemeral" } } as const;

export class AnthropicDirectLlm implements LlmPort {
  readonly descriptor: AiAdapterDescriptor;
  readonly batch: LlmBatchPort;
  private readonly base: string;

  constructor(private readonly o: AnthropicDirectOptions) {
    this.base = (o.allowLoopbackHttp && o.baseUrl ? o.baseUrl : `https://${HOST}`).replace(
      /\/$/,
      "",
    );
    const region = o.residency.toLowerCase();
    this.descriptor = aiDescriptor({
      port: "LLM",
      adapterKey: ANTHROPIC_ADAPTER_KEY,
      aiResidency: o.residency,
      region,
      observedRegion: region,
      maxDataClass: "INTERNAL",
      capabilities: { stream: "emulated", batch: "native" },
      refusedParameters: ["temperature"],
    });
    this.batch = {
      keptDays: 29, // the results stay 29 days from the day of the batch
      submit: async (items) => {
        const r = await this.call("POST", "/v1/messages/batches", 60_000, {
          requests: items.map((i) => ({ custom_id: i.id, params: this.params(i.request) })),
        });
        const { id } = r.json<{ id?: string }>();
        if (!id) throw refuse(ANTHROPIC_ADAPTER_KEY, "no id for the batch in the response");
        return { batchId: id };
      },
      status: async (batchId) => {
        const r = await this.call("GET", this.batchPath(batchId), 30_000);
        return { ended: r.json<{ processing_status?: string }>().processing_status === "ended" };
      },
      results: async (batchId) => {
        const r = await this.call("GET", `${this.batchPath(batchId)}/results`, 300_000);
        return r
          .text()
          .split("\n")
          .filter((l) => l.trim())
          .map((l) => this.item(l));
      },
      cancel: async (batchId) => {
        await this.call("POST", `${this.batchPath(batchId)}/cancel`, 30_000, {});
      },
    };
  }

  capabilities(): readonly ModelCapability[] {
    return ["chat", "tools", "structured", "stream", "batch"];
  }

  private async on(): Promise<boolean> {
    return (await this.o.enabled()) === true;
  }

  /** Down while it is off, without a key, or once an answer came from another geography than the one asked for. */
  async health(): Promise<PortHealth> {
    const ok =
      this.descriptor.region === this.descriptor.observedRegion &&
      (await this.on().catch(() => false)) &&
      (await this.key().then(
        () => true,
        () => false,
      ));
    return { status: ok ? "up" : "down", latency_ms: 0, checked_at: new Date().toISOString() };
  }

  estimateTokens(req: LlmPortRequest): { input: number; output: number } {
    return estimateTokens(req);
  }

  async chat(req: LlmPortRequest): Promise<LlmPortResult> {
    const r = await this.call("POST", "/v1/messages", req.timeoutMs, this.params(req));
    return this.result(r.json<MessageBody>(), r.headers.get("request-id"));
  }

  stream(req: LlmPortRequest): AsyncIterable<LlmChunk> {
    return emulatedStream((r) => this.chat(r), req);
  }

  private params(req: LlmPortRequest): Record<string, unknown> {
    const tools = req.toolChoice === "none" ? [] : (req.tools ?? []);
    return {
      model: req.model,
      max_tokens: req.maxOutputTokens,
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
      // The mark after the system prompt covers the tools too, which come before it.
      ...(req.system
        ? { system: [{ type: "text", text: req.system, ...(req.cache ? MARK : {}) }] }
        : {}),
      ...(tools.length
        ? {
            tools: tools.map((t, i) => ({
              name: t.name,
              description: t.description,
              input_schema: t.parameters,
              ...(req.cache && !req.system && i === tools.length - 1 ? MARK : {}),
            })),
            ...(typeof req.toolChoice === "object"
              ? { tool_choice: { type: "tool", name: req.toolChoice.name } }
              : {}),
          }
        : {}),
      ...(req.stop?.length ? { stop_sequences: [...req.stop] } : {}),
      ...(req.effort || req.schema
        ? {
            output_config: {
              ...(req.effort ? { effort: req.effort } : {}),
              ...(req.schema ? { format: { type: "json_schema", schema: req.schema } } : {}),
            },
          }
        : {}),
      ...(this.o.residency === "US" ? { inference_geo: "us" } : {}),
    };
  }

  private result(m: MessageBody, requestId: string | null): LlmPortResult {
    // IPB-03-23: an answer from elsewhere blocks the adapter from the next call on.
    const geo = m.usage?.inference_geo;
    if (this.o.residency === "US" && geo && geo !== "us") this.descriptor.observedRegion = geo;
    const blocks = m.content ?? [];
    const toolCalls: ToolCall[] = blocks
      .filter((b) => b.type === "tool_use")
      .map((b) => ({ id: b.id ?? "", name: b.name ?? "", arguments: parseArgs(b.input) }));
    const cachedTokens = m.usage?.cache_read_input_tokens ?? 0;
    const cacheWriteTokens = m.usage?.cache_creation_input_tokens ?? 0;
    const stopReason = STOP[m.stop_reason ?? ""] ?? "other";
    return {
      text: blocks.map((b) => (b.type === "text" ? (b.text ?? "") : "")).join(""),
      toolCalls,
      usage: {
        inputTokens: (m.usage?.input_tokens ?? 0) + cachedTokens + cacheWriteTokens,
        outputTokens: m.usage?.output_tokens ?? 0,
        cachedTokens,
        cacheWriteTokens,
      },
      stopReason,
      ...(stopReason === "refused"
        ? { refusal: { category: m.stop_details?.category ?? null } }
        : {}),
      providerRequestId: requestId ?? m.id ?? null,
      responseModel: m.model ?? null,
    };
  }

  private item(line: string): LlmBatchItemResult {
    const r = JSON.parse(line) as {
      custom_id: string;
      result?: { type?: string; message?: MessageBody };
    };
    const t = r.result?.type;
    if (t === "succeeded" && r.result?.message)
      return { id: r.custom_id, result: this.result(r.result.message, null) };
    return { id: r.custom_id, error: t === "expired" || t === "canceled" ? t : "errored" };
  }

  private batchPath(id: string): string {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id))
      throw refuse(ANTHROPIC_ADAPTER_KEY, "not the id of a batch");
    return `/v1/messages/batches/${id}`;
  }

  private async key(): Promise<string> {
    let value: string;
    try {
      ({ value } = await this.o.secrets.get(this.o.keyPath));
    } catch {
      throw unavailable(ANTHROPIC_ADAPTER_KEY, "the key cannot be read from the SECRETS port");
    }
    if (!value.trim())
      throw unavailable(ANTHROPIC_ADAPTER_KEY, "the key in the SECRETS port is empty");
    return value.trim();
  }

  private async call(
    method: "GET" | "POST",
    path: string,
    timeoutMs: number,
    body?: unknown,
  ): Promise<EgressResponse> {
    const egress = createEgress({
      port: "LLM",
      adapter: ANTHROPIC_ADAPTER_KEY,
      allow: [HOST],
      retries: 0, // the gateway fails over
      timeoutMs,
      ...(path.endsWith("/results") ? { maxBytes: MAX_RESULT_BYTES } : {}),
      ...(this.o.allowLoopbackHttp ? { allowLoopbackHttp: true } : {}),
    });
    const send = async (key: string): Promise<EgressResponse> => {
      try {
        return await egress(`${this.base}${path}`, {
          method,
          headers: {
            "x-api-key": key,
            "anthropic-version": ANTHROPIC_VERSION,
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      } catch (e) {
        throw toProviderError(e, ANTHROPIC_ADAPTER_KEY);
      }
    };
    if (!(await this.on()))
      throw unavailable(ANTHROPIC_ADAPTER_KEY, "off (int.llm.anthropic_direct.enabled)");
    const first = await this.key();
    let res = await send(first);
    if (res.status === 401) {
      this.o.secrets.clear?.();
      const again = await this.key();
      if (again !== first) res = await send(again);
    }
    if (res.status >= 400)
      throw new AiProviderError(
        `${ANTHROPIC_ADAPTER_KEY}: refused ${res.status}`,
        res.status,
        res.status === 408,
      );
    return res;
  }
}
