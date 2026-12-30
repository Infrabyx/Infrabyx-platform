// EGRESS adapters (IPB-01 EGRESS; IPB-04 §04.4.4; PR-LDC-40, R1-D-176): `governed`, the in-process
// SSRF guard (the reference: IPB-01's internal egress proxy with an allow-list), off behind
// `int.egress.governed.enabled`. The IPB-01 alternative (cloud NAT with egress rules) is the
// deployment's network layer, not an adapter. `PartnerMtlsClient` (PR-UDF-069, R1-D-250): one
// configured partner over mutual TLS, on the same guard (`./guard.ts`). `ProductWebhookSender`
// (PR-FBX-C01, R1-D-744): signed messages to another Infrabyx product, over that client;
// `HttpProductChannel` and `ProductChannelReceiver` (PR-LD-68, R1-D-771): the whole channel, both ways.
export * from "./governed.js";
export * from "./partner-mtls.js";
export {
  allAddressesPublic,
  checkPublicHostName,
  pinnedLookup,
  type ResolvedAddress,
} from "./guard.js";
export {
  ProductWebhookSender,
  WEBHOOK_ATTEMPT_OFFSETS,
  eventIdempotencyKey,
  nextAttemptAt,
  type ProductWebhookEndpoint,
  type ProductWebhookOutcome,
  type ProductWebhookSenderOptions,
} from "./product-webhooks.js";
export * from "./product-channel.js";
