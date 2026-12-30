// The sender of messages to another Infrabyx product (Finbyx PR-FBX-C01; R1-D-744; IPB-10-21, -23,
// -24; Ecosystem Spec §3.4, §3.6): one CloudEvent as a Standard Webhook (`whsec_` secret), signed
// again by RFC 9421 with the product's Ed25519 key, over mutual TLS (`PartnerMtlsClient`: the exact
// hosts, public addresses only, no redirect).
//
// `deliver` makes one attempt and says what to do next; `nextAttemptAt` is the schedule of IPB-10
// §10.4.5.3. The outbox, the row of each delivery, the dead letters and the alert are the product's,
// in its own transaction. Nothing here logs, and no answer names the address, a header or the event.
import { isIpbError } from "@infrabyx/contracts/errors";
import {
  REGULATED_JWS_HEADER,
  isRegulatedMessage,
  type ProductWebhookOutcome,
} from "@infrabyx/contracts/events";
import { signHttpRequest, signStandardWebhook, type HttpSignatureSigner } from "@infrabyx/crypto";
import type { PartnerMtlsClient } from "./partner-mtls.js";

// The schedule is shared with the relay of the outbox, so it lives in the contracts (PR-LD-68).
export { WEBHOOK_ATTEMPT_OFFSETS, nextAttemptAt } from "@infrabyx/contracts/events";
export type { ProductWebhookOutcome } from "@infrabyx/contracts/events";

const MAX_RETRY_AFTER_SECONDS = 3600;
const TIMEOUT_MS = 10_000;

export interface ProductWebhookEndpoint {
  /** `https://…`, its host one of the client's. */
  url: string;
  /** `whsec_…` from SECRETS: the current one first, and the one before during a change. */
  secrets: readonly string[];
}

export interface ProductWebhookSenderOptions {
  /** The mutual-TLS client of this one product, built with its hosts. */
  client: Pick<PartnerMtlsClient, "request">;
  /** `kmsHttpSigner(kms, keyId)`. */
  signer: HttpSignatureSigner;
  environment: "live" | "test";
  now?: () => Date;
}

/** A failure that a second try may mend; every other refusal of the client is final. */
export const TRANSIENT = new Set([
  "dns",
  "timeout",
  "aborted",
  "tls",
  "unreachable",
  "secret_unavailable",
  "too_large",
  "content_encoding",
]);

/** A ULID as the UUIDv7 of the same moment, so every try of one event has one `Idempotency-Key`. */
export function eventIdempotencyKey(eventId: string): string {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(eventId))
    return eventId;
  if (!/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(eventId))
    throw new RangeError("an event id is a ULID or a UUIDv7");
  let n = 0n;
  for (const c of eventId) n = n * 32n + BigInt("0123456789ABCDEFGHJKMNPQRSTVWXYZ".indexOf(c));
  const b = Buffer.from(n.toString(16).padStart(32, "0"), "hex");
  b[6] = ((b[6] as number) & 0x0f) | 0x70;
  b[8] = ((b[8] as number) & 0x3f) | 0x80;
  return b.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

export class ProductWebhookSender {
  constructor(private readonly o: ProductWebhookSenderOptions) {}

  /**
   * One attempt. `jws` is the detached JWS of a regulated message, made for this attempt
   * (`signRegulatedMessage`; it lives five minutes): such a message is not sent without it.
   */
  async deliver(
    to: ProductWebhookEndpoint,
    event: Readonly<Record<string, unknown>>,
    opts: { jws?: string; signal?: AbortSignal } = {},
  ): Promise<ProductWebhookOutcome> {
    const now = this.o.now?.() ?? new Date();
    const id = event.id;
    const type = event.type;
    if (typeof id !== "string" || typeof type !== "string" || event.specversion !== "1.0")
      return { outcome: "refused", reason: "not_an_event" };
    if (isRegulatedMessage(type) !== (opts.jws !== undefined))
      return { outcome: "refused", reason: opts.jws ? "jws_not_expected" : "jws_missing" };
    let headers: Record<string, string>;
    let body: Uint8Array;
    let key: string;
    try {
      key = eventIdempotencyKey(id);
      body = new TextEncoder().encode(JSON.stringify(event));
      headers = {
        ...signStandardWebhook(to.secrets, id, body, now),
        "webhook-environment": this.o.environment,
        ...(opts.jws ? { [REGULATED_JWS_HEADER.toLowerCase()]: opts.jws } : {}),
      };
    } catch {
      return { outcome: "refused", reason: "cannot_be_signed" };
    }
    const contentType = "application/cloudevents+json; charset=utf-8";
    try {
      const signed = await signHttpRequest(
        {
          method: "POST",
          url: to.url,
          headers: { ...headers, "content-type": contentType, "idempotency-key": key },
          body,
          cover: ["webhook-id", "webhook-timestamp"],
          now,
        },
        this.o.signer,
      );
      Object.assign(headers, signed);
    } catch (e) {
      // The KMS may be away for a moment; a wrong address or key is wrong every time.
      return isIpbError(e) && e.code === "IPB-KMS-001"
        ? { outcome: "retry", reason: "kms" }
        : { outcome: "refused", reason: "cannot_be_signed" };
    }
    try {
      const r = await this.o.client.request({
        method: "POST",
        url: to.url,
        body,
        contentType,
        idempotencyKey: key,
        headers,
        timeoutMs: TIMEOUT_MS,
        maxResponseBytes: 64 * 1024,
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      if (r.status >= 200 && r.status < 300) return { outcome: "delivered", status: r.status };
      if (r.status === 410) return { outcome: "gone", status: 410 };
      const after = /^\d{1,6}$/.test(r.headers["retry-after"] ?? "")
        ? Math.min(Number(r.headers["retry-after"]), MAX_RETRY_AFTER_SECONDS)
        : 0;
      return {
        outcome: "retry",
        reason: "status",
        status: r.status,
        ...((r.status === 429 || r.status === 503) && after > 0
          ? { retryAfterSeconds: after }
          : {}),
      };
    } catch (e) {
      const reason = isIpbError(e) ? String(e.meta?.reason ?? "failed") : "failed";
      return TRANSIENT.has(reason) || reason === "failed"
        ? { outcome: "retry", reason }
        : { outcome: "refused", reason };
    }
  }
}
