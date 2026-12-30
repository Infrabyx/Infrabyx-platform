// LLM and EMBEDDING reference adapter `bedrock_claude_in` (IPB-03-03; owner decision PL2-D-06):
// Anthropic Claude and an embeddings model on Amazon Bedrock in ap-south-1 (Mumbai), through
// `@aws-sdk/client-bedrock-runtime` (Converse for chat and tools, InvokeModel for embeddings).
// - Residency is checked at construction: the client region must be the configured `ap-south-1`
//   and a custom endpoint must be the Bedrock runtime host of that region (IPB-03-23); a mismatch
//   leaves `observedRegion` different, and the gateway never selects the adapter.
// - An India profile (`in.anthropic.claude-…`) is answered in ap-south-1 or ap-south-2 and nowhere
//   else; it is accepted once Bedrock's own answer names those regions only. Every other profile and
//   every ARN may process outside India and is refused before any call (PR-OH-52; R1-D-787).
// - Nothing is sent unless the account's data retention is `none` in both regions of India
//   (`bedrock-india.ts`): call `start()` at boot, which throws, and the calls check it again.
// - Credentials come from the default AWS chain (an IAM role) or, on a server outside AWS, from the
//   SECRETS port. Nothing is read from environment variables here. Bodies are never logged (IPB-03-10).
// - Many requests at once: not through this adapter. Bedrock's batches go through files in a bucket,
//   which would keep prompts at rest, and some models have none; the model record says so.
// - Streaming is emulated over Converse in PL4 (PL4-D-04), so HTTP/1.1 is enough.
// Vendor facts are [VERIFY] until the sandbox leg runs with the owner's approval (PL4 plan §10).
import {
  BedrockRuntimeClient,
  ConverseCommand,
  InvokeModelCommand,
  type BedrockRuntimeClientConfig,
  type ContentBlock,
  type ConverseCommandInput,
  type Message,
} from "@aws-sdk/client-bedrock-runtime";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import {
  BEDROCK_INDIA_REGIONS,
  bedrockProcessingRegions,
  type AiAdapterDescriptor,
  type EmbeddingPort,
  type EmbeddingPortRequest,
  type LlmChunk,
  type LlmPort,
  type LlmPortRequest,
  type LlmPortResult,
  type LlmUsage,
  type ModelCapability,
  type PortHealth,
  type StopReason,
  type ToolCall,
} from "@infrabyx/contracts";
import { BedrockIndia, bedrockSecretAuth, type BedrockSecret } from "./bedrock-india.js";
import {
  aiDescriptor,
  emulatedStream,
  estimateTokens,
  parseArgs,
  refuse,
  toProviderError,
} from "./common.js";

export const BEDROCK_ADAPTER_KEY = "bedrock_claude_in";
export const BEDROCK_REGION = "ap-south-1";

export interface BedrockOptions {
  /** Default ap-south-1; anything else is reported as configured and checked against the endpoint. */
  region?: string;
  /** Tests only: the Bedrock stub. */
  endpoint?: string;
  allowLoopbackHttp?: boolean;
  /** Tests only: static stub credentials; production uses the default chain (IAM role). */
  credentials?: BedrockRuntimeClientConfig["credentials"];
  /**
   * A server outside AWS has no role: the key at this path of the SECRETS port is used instead. It
   * is read again for every call, so a rotated key is taken up without a restart. Its value is a
   * Bedrock API key, or `{"accessKeyId", "secretAccessKey", "sessionToken"?}`.
   */
  secret?: BedrockSecret;
  /** Seconds that a proven data retention and a proven profile stand (default 900). */
  recheckSeconds?: number;
  /** A prepared client (tests, or a product's own configuration). */
  client?: BedrockRuntimeClient;
}

/** The region the endpoint actually serves (IPB-03-23), or null when it cannot be told. */
export function bedrockObservedRegion(
  region: string,
  endpoint?: string,
  loopbackOk = false,
): string | null {
  if (!endpoint) return region;
  const u = new URL(endpoint);
  if (loopbackOk && ["127.0.0.1", "localhost"].includes(u.hostname)) return region;
  const m = /^bedrock-runtime(?:-fips)?\.([a-z0-9-]+)\.amazonaws\.com$/.exec(u.hostname);
  return u.protocol === "https:" && m ? (m[1] as string) : null;
}

function client(o: BedrockOptions, region: string): BedrockRuntimeClient {
  return (
    o.client ??
    new BedrockRuntimeClient({
      region,
      ...(o.endpoint ? { endpoint: o.endpoint } : {}),
      // Without a key of ours the server's role signs, never a key from the environment: the account
      // that is checked is then the one that is used.
      ...(o.secret ? bedrockSecretAuth(o.secret) : { authSchemePreference: ["sigv4"] }),
      ...(o.credentials ? { credentials: o.credentials } : {}),
      maxAttempts: 1, // the gateway fails over; the SDK must not retry on its own
      // HTTP/1.1: Converse and InvokeModel need no HTTP/2, which the client would otherwise pick
      // for its bidirectional-stream operation (unused here).
      requestHandler: new NodeHttpHandler(),
    })
  );
}

const MARK = { type: "default" as const };

const STOP: Record<string, StopReason> = {
  end_turn: "end",
  tool_use: "tool_use",
  max_tokens: "max_tokens",
  model_context_window_exceeded: "max_tokens",
  stop_sequence: "stop_sequence",
  content_filtered: "refused",
  refusal: "refused",
  guardrail_intervened: "refused",
  // A tool call or an answer that the model did not write whole.
  malformed_tool_use: "other",
  malformed_model_output: "other",
};

export class BedrockClaudeLlm implements LlmPort {
  readonly descriptor: AiAdapterDescriptor;
  private readonly c: BedrockRuntimeClient;
  private readonly india: BedrockIndia;

  constructor(o: BedrockOptions = {}) {
    const region = o.region ?? BEDROCK_REGION;
    this.c = client(o, region);
    this.india = new BedrockIndia(this.c, o);
    this.descriptor = aiDescriptor({
      port: "LLM",
      adapterKey: BEDROCK_ADAPTER_KEY,
      aiResidency: "IN",
      region: BEDROCK_REGION,
      observedRegion: bedrockObservedRegion(region, o.endpoint, o.allowLoopbackHttp === true),
      maxDataClass: "REGULATED",
      capabilities: { stream: "emulated", batch: "unsupported" },
      processingRegions: BEDROCK_INDIA_REGIONS,
    });
  }

  capabilities(): readonly ModelCapability[] {
    return ["chat", "tools", "structured", "stream"];
  }

  /** At boot: throws unless the account keeps nothing in either region of India. */
  start(): Promise<void> {
    return this.india.assertNothingKept();
  }

  async health(): Promise<PortHealth> {
    const ok =
      this.descriptor.region === this.descriptor.observedRegion &&
      (await this.start().then(
        () => true,
        () => false,
      ));
    return { status: ok ? "up" : "down", latency_ms: 0, checked_at: new Date().toISOString() };
  }

  estimateTokens(req: LlmPortRequest): { input: number; output: number } {
    return estimateTokens(req);
  }

  async chat(req: LlmPortRequest): Promise<LlmPortResult> {
    const messages: Message[] = req.messages.map((m) => ({
      role: m.role,
      content: [{ text: m.content }],
    }));
    const input: ConverseCommandInput = {
      modelId: req.model,
      messages,
      ...(req.system
        ? { system: [{ text: req.system }, ...(req.cache ? [{ cachePoint: MARK }] : [])] }
        : {}),
      inferenceConfig: {
        maxTokens: req.maxOutputTokens,
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        ...(req.stop?.length ? { stopSequences: [...req.stop] } : {}),
      },
      ...(req.tools?.length && req.toolChoice !== "none"
        ? {
            toolConfig: {
              tools: [
                ...req.tools.map((t) => ({
                  toolSpec: {
                    name: t.name,
                    description: t.description,
                    inputSchema: { json: t.parameters as never },
                  },
                })),
                // The mark after the system prompt covers the tools too.
                ...(req.cache && !req.system ? [{ cachePoint: MARK }] : []),
              ],
              ...(typeof req.toolChoice === "object"
                ? { toolChoice: { tool: { name: req.toolChoice.name } } }
                : {}),
            },
          }
        : {}),
      ...(req.schema || req.effort
        ? {
            outputConfig: {
              ...(req.effort ? { effort: req.effort } : {}),
              ...(req.schema
                ? {
                    textFormat: {
                      type: "json_schema" as const,
                      structure: {
                        jsonSchema: { schema: JSON.stringify(req.schema), name: "output" },
                      },
                    },
                  }
                : {}),
            },
          }
        : {}),
    };
    let out;
    try {
      out = await this.india.inIndia(req.model, () =>
        this.c.send(new ConverseCommand(input), {
          abortSignal: req.signal ?? AbortSignal.timeout(req.timeoutMs),
        }),
      );
    } catch (e) {
      throw toProviderError(e, BEDROCK_ADAPTER_KEY);
    }
    const blocks: ContentBlock[] =
      out.output && "message" in out.output ? (out.output.message?.content ?? []) : [];
    const text = blocks
      .map((b) => ("text" in b && typeof b.text === "string" ? b.text : ""))
      .join("");
    const toolCalls: ToolCall[] = blocks.flatMap((b) =>
      "toolUse" in b && b.toolUse
        ? [
            {
              id: b.toolUse.toolUseId ?? "",
              name: b.toolUse.name ?? "",
              arguments: parseArgs(b.toolUse.input),
            },
          ]
        : [],
    );
    // Bedrock counts what was read from and written to the cache beside `inputTokens`.
    const cachedTokens = out.usage?.cacheReadInputTokens ?? 0;
    const cacheWriteTokens = out.usage?.cacheWriteInputTokens ?? 0;
    const usage: LlmUsage = {
      inputTokens: (out.usage?.inputTokens ?? 0) + cachedTokens + cacheWriteTokens,
      outputTokens: out.usage?.outputTokens ?? 0,
      cachedTokens,
      cacheWriteTokens,
    };
    const stopReason = STOP[out.stopReason ?? ""] ?? "other";
    return {
      text,
      toolCalls,
      usage,
      stopReason,
      ...(stopReason === "refused" ? { refusal: { category: out.stopReason ?? null } } : {}),
      providerRequestId: out.$metadata.requestId ?? null,
      responseModel: req.model,
    };
  }

  stream(req: LlmPortRequest): AsyncIterable<LlmChunk> {
    return emulatedStream((r) => this.chat(r), req);
  }
}

/**
 * Embeddings on Bedrock through InvokeModel, in the Titan Text Embeddings v2 body shape
 * (`{ inputText, dimensions, normalize }` → `{ embedding, inputTextTokenCount }`) [VERIFY: the
 * embeddings model available in ap-south-1]. One text per call, as that model takes one.
 */
export class BedrockEmbedding implements EmbeddingPort {
  readonly descriptor: AiAdapterDescriptor;
  private readonly c: BedrockRuntimeClient;
  private readonly india: BedrockIndia;

  constructor(o: BedrockOptions = {}) {
    const region = o.region ?? BEDROCK_REGION;
    this.c = client(o, region);
    this.india = new BedrockIndia(this.c, o);
    this.descriptor = aiDescriptor({
      port: "EMBEDDING",
      adapterKey: BEDROCK_ADAPTER_KEY,
      aiResidency: "IN",
      region: BEDROCK_REGION,
      observedRegion: bedrockObservedRegion(region, o.endpoint, o.allowLoopbackHttp === true),
      maxDataClass: "REGULATED",
    });
  }

  capabilities(): readonly ModelCapability[] {
    return ["embed"];
  }

  /** At boot: throws unless the account keeps nothing in either region of India. */
  start(): Promise<void> {
    return this.india.assertNothingKept();
  }

  async health(): Promise<PortHealth> {
    const ok =
      this.descriptor.region === this.descriptor.observedRegion &&
      (await this.start().then(
        () => true,
        () => false,
      ));
    return { status: ok ? "up" : "down", latency_ms: 0, checked_at: new Date().toISOString() };
  }

  async embed(req: EmbeddingPortRequest): Promise<{ vectors: number[][]; usage: LlmUsage }> {
    if (bedrockProcessingRegions(req.model)?.length !== 1)
      throw refuse(BEDROCK_ADAPTER_KEY, "an embeddings model is asked for in ap-south-1 alone");
    const vectors: number[][] = [];
    let tokens = 0;
    for (const text of req.texts) {
      let out;
      try {
        out = await this.india.inIndia(req.model, () =>
          this.c.send(
            new InvokeModelCommand({
              modelId: req.model,
              contentType: "application/json",
              accept: "application/json",
              body: new TextEncoder().encode(
                JSON.stringify({ inputText: text, dimensions: req.dims, normalize: true }),
              ),
            }),
            { abortSignal: AbortSignal.timeout(req.timeoutMs) },
          ),
        );
      } catch (e) {
        throw toProviderError(e, BEDROCK_ADAPTER_KEY);
      }
      const body = JSON.parse(new TextDecoder().decode(out.body)) as {
        embedding?: number[];
        inputTextTokenCount?: number;
      };
      const v = body.embedding ?? [];
      if (v.length !== req.dims)
        throw refuse(
          BEDROCK_ADAPTER_KEY,
          `embedding has ${v.length} dimensions, expected ${req.dims}`,
        );
      vectors.push(v);
      tokens += body.inputTextTokenCount ?? 0;
    }
    return { vectors, usage: { inputTokens: tokens, outputTokens: 0, cachedTokens: 0 } };
  }
}
