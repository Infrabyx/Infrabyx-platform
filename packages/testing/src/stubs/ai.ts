// Bedrock Runtime, Vertex AI and vLLM (OpenAI-compatible) stubs for the AI adapters' hermetic legs
// (PL4 plan §5). Shapes from `@aws-sdk/client-bedrock-runtime` 3.1152.0 and Google's
// aiplatform v1 protos (docs/phases/PL4-spike.md); [VERIFY] until a sandbox leg runs with the
// owner's approval. No stub reaches a provider. Behaviour is driven by markers in the last user
// message, so the shared contract cases work against every stub:
//   CALL_TOOL  → a call to the first tool with `{ "q": "x" }`
//   RATE_LIMIT → 429, SERVER_ERROR → 503, BAD_REQUEST → 400
// otherwise the reply is `stub:<model>` with token counts from the request size.
import { stubPng } from "@infrabyx/fakes";
import { startStub, type StubReply, type VendorStub } from "./http.js";

export { stubPng } from "@infrabyx/fakes";

export interface AiStub extends VendorStub {
  /** Bearer token the Vertex stub expects (null: any). */
  token: string | null;
}

/** Bedrock with what its control plane says of the account and of the profiles (PR-OH-52). */
export interface BedrockStub extends AiStub {
  /** `GetAccountDataRetention` for each region; a region that is missing answers 403. */
  retention: Record<string, string>;
  /** `GetInferenceProfile`: the regions a profile leads to. */
  profiles: Record<string, string[]>;
}

/** The Messages API with its batches (PR-OH-52). `token` is the key it accepts. */
export interface AnthropicStub extends AiStub {
  /** The geography its answers report. */
  geo: string | null;
  /** Whether a batch has ended. */
  ended: boolean;
}

type Marker =
  | "CALL_TOOL"
  | "RATE_LIMIT"
  | "SERVER_ERROR"
  | "BAD_REQUEST"
  | "REFUSE_THIS"
  | "CUT_OFF"
  | "MALFORMED"
  | null;
const marker = (text: string): Marker =>
  (
    [
      "CALL_TOOL",
      "RATE_LIMIT",
      "SERVER_ERROR",
      "BAD_REQUEST",
      "REFUSE_THIS",
      "CUT_OFF",
      "MALFORMED",
    ] as const
  ).find((m) => text.includes(m)) ?? null;

const tokens = (s: string): number => Math.max(1, Math.ceil(s.length / 4));

/** Deterministic unit vector of `dims` numbers for a text (FNV-1a buckets). */
export function stubVector(text: string, dims: number): number[] {
  const v = new Array<number>(dims).fill(0);
  for (const w of text.toLowerCase().split(/\W+/).filter(Boolean)) {
    let h = 2166136261;
    for (const ch of w) h = Math.imul(h ^ (ch.codePointAt(0) as number), 16777619);
    v[Math.abs(h) % dims]! += 1;
  }
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

const ASPECT: Record<string, [number, number]> = {
  "1:1": [64, 64],
  "16:9": [96, 54],
  "9:16": [54, 96],
  "4:3": [80, 60],
  "3:4": [60, 80],
};

function failure(m: Marker, awsType = false): StubReply | null {
  const status =
    m === "RATE_LIMIT" ? 429 : m === "SERVER_ERROR" ? 503 : m === "BAD_REQUEST" ? 400 : 0;
  if (!status) return null;
  const type =
    status === 429
      ? "ThrottlingException"
      : status === 503
        ? "ServiceUnavailableException"
        : "ValidationException";
  return {
    status,
    body: awsType
      ? { message: `stub ${type}` }
      : { error: { code: status, message: `stub ${status}` } },
    headers: awsType ? { "x-amzn-errortype": `${type}:` } : {},
  };
}

/** Bedrock Runtime: `POST /model/{modelId}/converse` and `/invoke` (restJson1). */
export async function startBedrockStub(): Promise<BedrockStub> {
  const ref: { s?: BedrockStub } = {};
  const stub = await startStub((r) => {
    const s = ref.s!;
    const auth = r.headers.authorization ?? "";
    const denied = {
      status: 403,
      body: { message: "missing SigV4" },
      headers: { "x-amzn-errortype": "AccessDeniedException:" },
    };
    const signed = s.token ? auth === `Bearer ${s.token}` : auth.startsWith("AWS4-HMAC-SHA256");
    if (r.method === "GET") {
      if (!signed) return denied;
      if (r.path === "/data-retention") {
        // The region a request was signed for; with an API key the first one that is not `none`.
        const region = /\/\d{8}\/([a-z0-9-]+)\/bedrock\//.exec(auth)?.[1];
        const mode = region
          ? s.retention[region]
          : (Object.values(s.retention).find((x) => x !== "none") ?? "none");
        return mode ? { status: 200, body: { mode, updatedAt: "2026-12-01T00:00:00Z" } } : denied;
      }
      const id = decodeURIComponent(/^\/inference-profiles\/([^/]+)$/.exec(r.path)?.[1] ?? "");
      const to = s.profiles[id];
      if (!to) return { status: 404, body: { message: "not found" } };
      return {
        status: 200,
        body: {
          inferenceProfileId: id,
          status: "ACTIVE",
          type: "SYSTEM_DEFINED",
          models: to.map((x) => ({
            modelArn: `arn:aws:bedrock:${x}::foundation-model/${id.replace(/^in\./, "")}`,
          })),
        },
      };
    }
    const m = /^\/model\/([^/]+)\/(converse|invoke)$/.exec(r.path);
    if (r.method !== "POST" || !m) return { status: 404, body: { message: "not found" } };
    const modelId = decodeURIComponent(m[1] as string);
    if (!signed) return denied;
    if (m[2] === "invoke") {
      const b = r.json<{ inputText: string; dimensions: number }>();
      return {
        status: 200,
        body: {
          embedding: stubVector(b.inputText, b.dimensions),
          inputTextTokenCount: tokens(b.inputText),
        },
      };
    }
    const b = r.json<{
      messages: { role: string; content: { text?: string }[] }[];
      system?: { text?: string; cachePoint?: unknown }[];
      toolConfig?: { tools: { toolSpec: { name: string } }[] };
    }>();
    const cached = b.system?.some((x) => x.cachePoint) ? 40 : 0;
    const last =
      b.messages
        .at(-1)
        ?.content.map((c) => c.text ?? "")
        .join("") ?? "";
    const fail = failure(marker(last), true);
    if (fail) return fail;
    const inTok = tokens(JSON.stringify(b));
    const tool = marker(last) === "CALL_TOOL" ? b.toolConfig?.tools[0]?.toolSpec.name : undefined;
    const content = tool
      ? [{ toolUse: { toolUseId: "tooluse_stub_1", name: tool, input: { q: "x" } } }]
      : [{ text: `stub:${modelId}` }];
    return {
      status: 200,
      headers: { "x-amzn-requestid": "stub-req-1" },
      body: {
        output: { message: { role: "assistant", content } },
        stopReason: tool
          ? "tool_use"
          : marker(last) === "REFUSE_THIS"
            ? "content_filtered"
            : marker(last) === "CUT_OFF"
              ? "max_tokens"
              : marker(last) === "MALFORMED"
                ? "malformed_tool_use"
                : "end_turn",
        usage: {
          inputTokens: inTok,
          outputTokens: 5,
          totalTokens: inTok + cached + 5,
          ...(cached ? { cacheReadInputTokens: 30, cacheWriteInputTokens: 10 } : {}),
        },
        metrics: { latencyMs: 1 },
      },
    };
  });
  ref.s = Object.assign(stub, {
    token: null,
    retention: { "ap-south-1": "none", "ap-south-2": "none" },
    profiles: {},
  });
  return ref.s;
}

/**
 * Anthropic's Messages API: `POST /v1/messages` and the Message Batches endpoints, in the shapes of
 * its published pages for version 2026-10-21, on which `temperature` is a 400 for every model.
 */
export async function startAnthropicStub(token: string): Promise<AnthropicStub> {
  interface Params {
    model: string;
    max_tokens: number;
    system?: { text: string; cache_control?: unknown }[];
    messages: { role: string; content: string }[];
    tools?: { name: string }[];
  }
  const ref: { s?: AnthropicStub } = {};
  const batches = new Map<string, { custom_id: string; params: Params }[]>();
  const error = (status: number, type: string): StubReply => ({
    status,
    body: { type: "error", error: { type, message: `stub ${type}` } },
    ...(status === 429 ? { headers: { "retry-after": "7" } } : {}),
  });
  const answer = (p: Params): StubReply => {
    if (["temperature", "top_p", "top_k"].some((k) => k in p) || !(p.max_tokens > 0))
      return error(400, "invalid_request_error");
    const last = p.messages.at(-1)?.content ?? "";
    const m = marker(last);
    if (m === "RATE_LIMIT") return error(429, "rate_limit_error");
    if (m === "SERVER_ERROR") return error(529, "overloaded_error");
    if (m === "BAD_REQUEST") return error(400, "invalid_request_error");
    const tool = m === "CALL_TOOL" ? p.tools?.[0]?.name : undefined;
    const cached = p.system?.some((x) => x.cache_control);
    return {
      status: 200,
      headers: { "request-id": "req_stub_1" },
      body: {
        id: "msg_stub_1",
        type: "message",
        role: "assistant",
        model: p.model,
        content: [
          { type: "thinking", thinking: "", signature: "stub" },
          ...(tool
            ? [{ type: "tool_use", id: "toolu_stub_1", name: tool, input: { q: "x" } }]
            : m === "REFUSE_THIS"
              ? []
              : [{ type: "text", text: `stub:${p.model}` }]),
        ],
        stop_reason: tool
          ? "tool_use"
          : m === "REFUSE_THIS"
            ? "refusal"
            : m === "CUT_OFF"
              ? "max_tokens"
              : "end_turn",
        stop_details:
          m === "REFUSE_THIS" ? { type: "refusal", category: "bio", explanation: null } : null,
        usage: {
          input_tokens: tokens(JSON.stringify(p)),
          output_tokens: 5,
          cache_read_input_tokens: cached ? 30 : 0,
          cache_creation_input_tokens: cached ? 10 : 0,
          inference_geo: ref.s!.geo,
        },
      },
    };
  };
  const stub = await startStub((r) => {
    const s = ref.s!;
    if (r.headers["x-api-key"] !== s.token) return error(401, "authentication_error");
    if (r.headers["anthropic-version"] !== "2026-10-21") return error(400, "invalid_request_error");
    if (r.method === "POST" && r.path === "/v1/messages") return answer(r.json<Params>());
    if (r.method === "POST" && r.path === "/v1/messages/batches") {
      const id = `msgbatch_stub_${batches.size + 1}`;
      batches.set(id, r.json<{ requests: { custom_id: string; params: Params }[] }>().requests);
      return { status: 200, body: { id, type: "message_batch", processing_status: "in_progress" } };
    }
    const m = /^\/v1\/messages\/batches\/([^/]+)(?:\/(results|cancel))?$/.exec(r.path);
    const items = batches.get(m?.[1] ?? "");
    if (!m || !items) return error(404, "not_found_error");
    if (m[2] !== "results")
      return {
        status: 200,
        body: { id: m[1], processing_status: s.ended ? "ended" : "in_progress" },
      };
    // Results come in any order.
    return {
      status: 200,
      body: [...items]
        .reverse()
        .map((i) => {
          const a = answer(i.params);
          return JSON.stringify({
            custom_id: i.custom_id,
            result:
              a.status === 200
                ? { type: "succeeded", message: a.body }
                : { type: "errored", error: a.body },
          });
        })
        .join("\n"),
    };
  });
  ref.s = Object.assign(stub, { token, geo: "us", ended: false });
  return ref.s;
}

/** Vertex AI: `…/publishers/google/models/{model}:generateContent` and `:predict`. */
export async function startVertexStub(token: string | null = null): Promise<AiStub> {
  const ref: { s?: AiStub } = {};
  const stub = await startStub((r) => {
    const s = ref.s!;
    if (s.token && r.headers.authorization !== `Bearer ${s.token}`)
      return { status: 401, body: { error: { code: 401, message: "unauthenticated" } } };
    const m =
      /^\/v1\/projects\/([^/]+)\/locations\/([^/]+)\/publishers\/google\/models\/([^/:]+):(generateContent|predict)$/.exec(
        r.path,
      );
    if (r.method !== "POST" || !m) return { status: 404, body: { error: { code: 404 } } };
    const [, , location, model, verb] = m;
    if (location !== "asia-south1")
      return { status: 400, body: { error: { code: 400, message: "wrong location" } } };
    if (verb === "predict" && model?.startsWith("imagen")) {
      // Imagen: `instances[0].prompt`, `parameters.sampleCount`, `aspectRatio`, `outputOptions`.
      const b = r.json<{
        instances: { prompt: string }[];
        parameters: {
          sampleCount?: number;
          aspectRatio?: string;
          personGeneration?: string;
          outputOptions?: { mimeType?: string };
        };
      }>();
      const prompt = b.instances[0]?.prompt ?? "";
      const fail = failure(marker(prompt));
      if (fail) return fail;
      if (b.parameters.personGeneration !== "dont_allow")
        return { status: 400, body: { error: { code: 400, message: "personGeneration" } } };
      const [w, h] = ASPECT[b.parameters.aspectRatio ?? "1:1"] ?? [64, 64];
      const n = Math.min(b.parameters.sampleCount ?? 1, 4);
      const png = Buffer.from(stubPng(w, h, [30, 90, 160])).toString("base64");
      return {
        status: 200,
        body: {
          predictions: Array.from({ length: n }, () => ({
            bytesBase64Encoded: png,
            mimeType: b.parameters.outputOptions?.mimeType ?? "image/png",
          })),
        },
      };
    }
    if (verb === "predict") {
      const b = r.json<{
        instances: { content: string }[];
        parameters: { outputDimensionality: number };
      }>();
      return {
        status: 200,
        body: {
          predictions: b.instances.map((i) => ({
            embeddings: {
              values: stubVector(i.content, b.parameters.outputDimensionality),
              statistics: { token_count: tokens(i.content) },
            },
          })),
        },
      };
    }
    const b = r.json<{
      contents: { role: string; parts: { text?: string }[] }[];
      tools?: { functionDeclarations: { name: string }[] }[];
    }>();
    const last =
      b.contents
        .at(-1)
        ?.parts.map((p) => p.text ?? "")
        .join("") ?? "";
    const fail = failure(marker(last));
    if (fail) return fail;
    const tool =
      marker(last) === "CALL_TOOL" ? b.tools?.[0]?.functionDeclarations[0]?.name : undefined;
    const inTok = tokens(JSON.stringify(b));
    return {
      status: 200,
      body: {
        candidates: [
          {
            content: {
              role: "model",
              parts: tool
                ? [{ functionCall: { name: tool, args: { q: "x" } } }]
                : [{ text: `stub:${model}` }],
            },
            finishReason: "STOP",
          },
        ],
        usageMetadata: {
          promptTokenCount: inTok,
          candidatesTokenCount: 5,
          totalTokenCount: inTok + 5,
        },
        modelVersion: `${model}-stub`,
        responseId: "stub-response-1",
      },
    };
  });
  ref.s = Object.assign(stub, { token });
  return ref.s;
}

/** vLLM (OpenAI-compatible): `/v1/chat/completions` and `/v1/embeddings`. */
export async function startVllmStub(): Promise<AiStub> {
  const stub = await startStub((r) => {
    if (r.method === "POST" && r.path === "/v1/embeddings") {
      const b = r.json<{ input: string[]; dimensions: number }>();
      return {
        status: 200,
        body: {
          data: b.input.map((t, index) => ({ index, embedding: stubVector(t, b.dimensions) })),
          usage: { prompt_tokens: b.input.reduce((n, t) => n + tokens(t), 0) },
        },
      };
    }
    if (r.method !== "POST" || r.path !== "/v1/chat/completions") return { status: 404, body: {} };
    const b = r.json<{
      model: string;
      messages: { role: string; content: string }[];
      tools?: { function: { name: string } }[];
    }>();
    const last = b.messages.at(-1)?.content ?? "";
    const fail = failure(marker(last));
    if (fail) return fail;
    const tool = marker(last) === "CALL_TOOL" ? b.tools?.[0]?.function.name : undefined;
    const inTok = tokens(JSON.stringify(b));
    return {
      status: 200,
      body: {
        id: "chatcmpl-stub-1",
        model: b.model,
        choices: [
          {
            index: 0,
            finish_reason: tool ? "tool_calls" : "stop",
            message: {
              role: "assistant",
              content: tool ? null : `stub:${b.model}`,
              ...(tool
                ? {
                    tool_calls: [
                      {
                        id: "call_stub_1",
                        type: "function",
                        function: { name: tool, arguments: '{"q":"x"}' },
                      },
                    ],
                  }
                : {}),
            },
          },
        ],
        usage: { prompt_tokens: inTok, completion_tokens: 5 },
      },
    };
  });
  return Object.assign(stub, { token: null });
}

/**
 * Self-hosted FLUX behind an OpenAI-compatible images endpoint, `POST /v1/images/generations`
 * with `response_format: "b64_json"` ([VERIFY] against the server chosen for the host, #65).
 */
export async function startFluxStub(): Promise<AiStub> {
  const stub = await startStub((r) => {
    if (r.method !== "POST" || r.path !== "/v1/images/generations")
      return { status: 404, body: {} };
    const b = r.json<{ model: string; prompt: string; n?: number; size?: string }>();
    const fail = failure(marker(b.prompt));
    if (fail) return fail;
    const [w, h] = (b.size ?? "64x64").split("x").map((x) => Math.min(Number(x) || 64, 128));
    const png = Buffer.from(stubPng(w ?? 64, h ?? 64, [160, 60, 30])).toString("base64");
    return {
      status: 200,
      body: {
        created: 1,
        data: Array.from({ length: Math.min(b.n ?? 1, 4) }, () => ({ b64_json: png })),
      },
    };
  });
  return Object.assign(stub, { token: null });
}
