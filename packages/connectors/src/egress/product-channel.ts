// The channel to one other Infrabyx product, both ways (LawDocs PR-LD-68 (1); R1-D-771; Ecosystem
// Spec §3.1, §3.4 to §3.6):
//   * `HttpProductChannel` sends a message (`ProductWebhookSender`: mutual TLS, `whsec_` signature,
//     RFC 9421, a fresh detached JWS for a regulated one) and asks for missed ones by a signed `GET`;
//   * `ProductChannelReceiver` checks the same on what comes in: the client certificate, both
//     signatures, the product, the environment and the form; and the signed `GET` of the other side.
// Nothing here stores, logs or decides: the outbox, the inbox and the link are the product's.
import { isIpbError } from "@infrabyx/contracts/errors";
import {
  EcosystemEnvelope,
  MISSED_EVENTS_MAX_LIMIT,
  MissedEventsPage,
  isRegulatedMessage,
  missedEventsQuery,
  parseMissedEventsQuery,
  regulatedJwsFromHeaders,
  type MissedEvents,
  type MissedEventsQuery,
  type ProductChannel,
  type ProductWebhookOutcome,
} from "@infrabyx/contracts/events";
import {
  HttpSignatureVerifier,
  StandardWebhookReceiver,
  readClientCertificate,
  signHttpRequest,
  type ClientCertificateSource,
  type HttpSignatureKeyRing,
  type HttpSignatureSigner,
  type ReplayStore,
  type WebhookHeaderBag,
} from "@infrabyx/crypto";
import type { PartnerMtlsClient } from "./partner-mtls.js";
import { ProductWebhookSender, TRANSIENT } from "./product-webhooks.js";

/** A page of 500 messages of 32 KiB each; the client's own limit goes before it. */
const MAX_PAGE_BYTES = MISSED_EVENTS_MAX_LIMIT * 32 * 1024;
const SOURCE = /^urn:infrabyx:[a-z]+:$/;

/** What both sides of one channel know of the other product. */
export interface ProductChannelPeer {
  /** The product, as you name it in the key ring. */
  product: string;
  /** How its `source` begins (Spec §3.2), such as `urn:infrabyx:oh:`. */
  source: string;
  environment: "live" | "test";
}

function checkPeer(p: ProductChannelPeer): void {
  if (!p.product || !SOURCE.test(p.source))
    throw new RangeError("a peer has a product and a source such as urn:infrabyx:oh:");
}

/** The message as this peer may send it, or the label of what is wrong with it. */
function readEvent(
  raw: unknown,
  peer: ProductChannelPeer,
): EcosystemEnvelope | "schema" | "source" | "environment" {
  const e = EcosystemEnvelope.safeParse(raw);
  if (!e.success) return "schema";
  if (!e.data.source.startsWith(peer.source)) return "source";
  return (e.data.environment ?? "live") === peer.environment ? e.data : "environment";
}

// ---- Out -----------------------------------------------------------------------------------------

export interface HttpProductChannelOptions extends ProductChannelPeer {
  /** The mutual-TLS client of this one product, built with its hosts. */
  client: Pick<PartnerMtlsClient, "request" | "get">;
  /** `kmsHttpSigner(kms, keyId)`: your product's key. */
  signer: HttpSignatureSigner;
  /** Where the other product takes messages. */
  inboxUrl: string;
  /** Its `GET /v1/events`, without a query. */
  eventsUrl: string;
  /** The `whsec_` secrets, read for every message: the current one, and the one before in a change. */
  secrets: () => Promise<readonly string[]> | readonly string[];
  /**
   * Makes the detached JWS of a regulated message (`signRegulatedMessage` with your signing key of
   * the ecosystem). Without it such a message is refused, not sent.
   */
  signRegulated?: (event: EcosystemEnvelope) => Promise<string>;
  now?: () => Date;
}

export class HttpProductChannel implements ProductChannel {
  readonly product: string;
  private readonly sender: ProductWebhookSender;

  constructor(private readonly o: HttpProductChannelOptions) {
    checkPeer(o);
    if (new URL(o.eventsUrl).search) throw new RangeError("eventsUrl has no query");
    this.product = o.product;
    this.sender = new ProductWebhookSender(o);
  }

  async send(
    event: EcosystemEnvelope,
    opts: { signal?: AbortSignal } = {},
  ): Promise<ProductWebhookOutcome> {
    if (!EcosystemEnvelope.safeParse(event).success)
      return { outcome: "refused", reason: "not_an_event" };
    if ((event.environment ?? "live") !== this.o.environment)
      return { outcome: "refused", reason: "environment" };
    let secrets: readonly string[];
    let jws: string | undefined;
    try {
      secrets = await this.o.secrets();
      if (isRegulatedMessage(event.type)) jws = await this.o.signRegulated?.(event);
    } catch {
      // SECRETS or the KMS may be away for a moment.
      return { outcome: "retry", reason: "key_unavailable" };
    }
    return this.sender.deliver({ url: this.o.inboxUrl, secrets }, event, {
      ...opts,
      ...(jws !== undefined ? { jws } : {}),
    });
  }

  async missed(q: MissedEventsQuery, opts: { signal?: AbortSignal } = {}): Promise<MissedEvents> {
    const url = this.o.eventsUrl + missedEventsQuery(q);
    const now = this.o.now?.() ?? new Date();
    let r: Awaited<ReturnType<PartnerMtlsClient["get"]>>;
    try {
      const headers = await signHttpRequest({ method: "GET", url, now }, this.o.signer);
      r = await this.o.client.get({
        url,
        headers: { ...headers },
        maxResponseBytes: MAX_PAGE_BYTES,
        ...opts,
      });
    } catch (e) {
      if (!isIpbError(e)) return { outcome: "refused", reason: "cannot_be_signed" };
      if (e.code === "IPB-KMS-001") return { outcome: "retry", reason: "kms" };
      const reason = String(e.meta?.reason ?? "failed");
      // The same page will be as long the next time: ask with a smaller `limit`.
      return TRANSIENT.has(reason) && reason !== "too_large"
        ? { outcome: "retry", reason }
        : { outcome: "refused", reason };
    }
    if (r.status === 429 || r.status >= 500) {
      const after = /^\d{1,4}$/.test(r.headers["retry-after"] ?? "")
        ? Math.min(Number(r.headers["retry-after"]), 3600)
        : 0;
      return {
        outcome: "retry",
        reason: "status",
        status: r.status,
        ...(after ? { retryAfterSeconds: after } : {}),
      };
    }
    if (r.status !== 200) return { outcome: "refused", reason: `status_${r.status}` };
    let body: unknown;
    try {
      body = r.json();
    } catch {
      return { outcome: "refused", reason: "schema" };
    }
    const page = MissedEventsPage.safeParse(body);
    if (!page.success) return { outcome: "refused", reason: "schema" };
    const { data, next_cursor: next, has_more: more, through } = page.data;
    // One message that must not be here makes the whole page untrustworthy.
    for (const e of data) {
      const read = readEvent(e, this.o);
      if (typeof read === "string") return { outcome: "refused", reason: read };
      if (!q.types.includes(e.type)) return { outcome: "refused", reason: "type_not_asked_for" };
      if (isRegulatedMessage(e.type)) return { outcome: "refused", reason: "unsigned" };
    }
    if (more && (next === null || next === q.after))
      return { outcome: "refused", reason: "cursor" };
    return { outcome: "page", events: data, after: next ?? through ?? q.after, more };
  }
}

// ---- In ------------------------------------------------------------------------------------------

export interface ProductChannelReceiverOptions extends ProductChannelPeer {
  /** Your public address, such as `https://api.example.in`: a setting, never a header. */
  origin: string;
  /**
   * The SHA-256 thumbprints (`x5t#S256`) of the client certificates of this product: the current
   * one, and the next one before it changes. A certificate that is not here is refused, whoever
   * issued it.
   */
  certificates: readonly string[] | (() => Promise<readonly string[]>);
  /** The Ed25519 keys of this product alone or of all; the product of the key is compared. */
  keys: HttpSignatureKeyRing;
  /** The `whsec_` secrets you gave this product. */
  secrets: () => Promise<readonly string[]> | readonly string[];
  /** Shared by every instance in production (`RedisReplayStore`). */
  replay: ReplayStore;
  /** Default 64 KiB, at most 1 MiB. */
  maxBodyBytes?: number;
  now?: () => Date;
  /** Tests only: a local server over plain http. */
  testAllowLoopback?: boolean;
}

export interface ProductChannelRequest {
  method: string;
  /** Path and query exactly as received. */
  path: string;
  headers: WebhookHeaderBag & Parameters<typeof regulatedJwsFromHeaders>[0];
  /** The raw bytes, before any parsing. */
  body?: Uint8Array;
  /** The socket, or the header in which your edge gives the certificate (§7dr of the guide). */
  certificate: ClientCertificateSource;
}

/**
 * What to answer: the status and the `code` of Spec §3.9. `reason` is for your log alone, and never
 * carries a value of the request.
 */
export interface ProductChannelRefusal {
  ok: false;
  status: 400 | 401 | 413 | 422;
  code: "signature-invalid" | "schema-validation-failed";
  reason: string;
}

export type ProductChannelReceived =
  | {
      ok: true;
      event: EcosystemEnvelope;
      /**
       * A regulated message has its detached JWS here, NOT yet verified: give it to
       * `EcosystemInbox.receive({ jws })`, which verifies it, takes it once and keeps it.
       */
      jws?: string;
    }
  | ProductChannelRefusal;

export type ProductChannelAsked =
  { ok: true; query: Required<MissedEventsQuery> } | ProductChannelRefusal;

const unsigned = (reason: string): ProductChannelRefusal => ({
  ok: false,
  status: 401,
  code: "signature-invalid",
  reason,
});
const malformed = (reason: string, status: 400 | 413 | 422 = 422): ProductChannelRefusal => ({
  ok: false,
  status,
  code: "schema-validation-failed",
  reason,
});

export class ProductChannelReceiver {
  private readonly webhooks: StandardWebhookReceiver;
  private readonly pushes: HttpSignatureVerifier;
  private readonly reads: HttpSignatureVerifier;

  constructor(private readonly o: ProductChannelReceiverOptions) {
    checkPeer(o);
    this.webhooks = new StandardWebhookReceiver({
      ...o,
      name: `product-${o.product.toLowerCase().replace(/[^a-z0-9]/g, "-")}`,
    });
    this.pushes = new HttpSignatureVerifier({ ...o, require: ["webhook-id", "webhook-timestamp"] });
    this.reads = new HttpSignatureVerifier(o);
  }

  /** A message of the other product. Answer 2xx only after your inbox has written it down. */
  async receive(r: ProductChannelRequest): Promise<ProductChannelReceived> {
    const cert = await this.certified(r);
    if (cert) return cert;
    const body = r.body ?? new Uint8Array();
    const w = await this.webhooks.receive(body, r.headers);
    if (!w.ok) return w.reason === "body_too_large" ? malformed(w.reason, 413) : unsigned(w.reason);
    const s = await this.pushes.verify({ ...r, body });
    if (!s.ok) return unsigned(`http_${s.reason}`);
    if (s.product !== this.o.product) return unsigned("product");
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    } catch {
      return malformed("json");
    }
    const e = readEvent(raw, this.o);
    if (typeof e === "string") return malformed(e);
    if (e.id !== w.id) return malformed("webhook_id");
    if (!isRegulatedMessage(e.type)) return { ok: true, event: e };
    const jws = regulatedJwsFromHeaders(r.headers);
    return jws.ok ? { ok: true, event: e, jws: jws.jws } : unsigned(`jws_${jws.reason}`);
  }

  /**
   * The other product asks what it has missed. Read your log for it, only for the tenants that a
   * link in force names, and answer with `missedEventsPage`.
   */
  async asked(r: Omit<ProductChannelRequest, "body">): Promise<ProductChannelAsked> {
    const cert = await this.certified(r);
    if (cert) return cert;
    if (r.method.toUpperCase() !== "GET") return malformed("method", 400);
    const s = await this.reads.verify(r);
    if (!s.ok) return unsigned(`http_${s.reason}`);
    if (s.product !== this.o.product) return unsigned("product");
    const query = parseMissedEventsQuery(r.path);
    return query ? { ok: true, query } : malformed("query", 400);
  }

  private async certified(
    r: Pick<ProductChannelRequest, "certificate">,
  ): Promise<ProductChannelRefusal | null> {
    const c = readClientCertificate(r.certificate, { now: this.o.now?.() ?? new Date() });
    if (!c.ok) return unsigned(`certificate_${c.reason}`);
    const list =
      typeof this.o.certificates === "function" ? await this.o.certificates() : this.o.certificates;
    return list.includes(c.certificate.x5tS256) ? null : unsigned("certificate_not_registered");
  }
}
