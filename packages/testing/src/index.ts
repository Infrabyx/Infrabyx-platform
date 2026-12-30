// @infrabyx/testing — test kit for products and the platform (IPB-01 §01.4.2, IPB-14 §14.5 item 4):
// startPostgres, context builders, port fakes, NN pattern suites, the port contract harness,
// migration-lint (./migration-lint), the no-Aadhaar sweep (./aadhaar-scan), the AT report, the IPB ESLint plugin (./eslint), and the PL2
// port harness: pinned test images, sandbox-leg gate and fault-injection proxy.
export const PACKAGE_NAME = "@infrabyx/testing" as const;
export * from "./postgres.js";
export * from "./context.js";
export * from "./fakes.js";
export * from "./nn.js";
export * from "./contract.js";
export * from "./storage-integrity.js";
export * from "./markup-corpus.js";
export * from "./upload-corpus.js";
export * from "./at-report/index.js";
export * from "./aadhaar-scan/index.js";
export * from "./containers.js";
export * from "./ports/index.js";
export * from "./regcalc/index.js";
export * from "./returns-kernel/index.js";
export * from "./ai.js";
export * from "./ai-corpus.js";
export * from "./web.js";
export * from "./next-proxy-zstd.js";
export * from "./client-address.js";
export * from "./recent-sign-in.js";
export * from "./legal-hold.js";
export * from "./nested-transactions.js";
export * from "./seed-persona-roles.js";
export * from "./keycloak-login.js";
// PR-FBX-906 (R1-D-454): a DPoP test device for a product's sign-in, refresh and API tests.
export {
  dpopTestDevice,
  type DpopProofInput,
  type DpopTestDevice,
} from "@infrabyx/crypto/dpop-test";
export { FakeMachineIssuer, ProductChannelStandIn } from "@infrabyx/fakes";
