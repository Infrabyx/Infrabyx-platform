// What the router needs to know about each port method (plan §3.1, §3.5, §5.2): whether it reads or
// writes, where its PortCall and payload are, and whether it is a side effect with an idempotency
// key. Methods not listed are writes with the port default class and no idempotency handling.
import type { z } from "zod";
import {
  AccountValidation,
  BeneficiarySpec,
  EmailMessage,
  OrderSpec,
  PaymentPageSpec,
  PayoutSpec,
  QueueJobData,
  RefundSpec,
  SmsMessage,
  StatementAnalysisRequest,
  WhatsappSessionMessage,
  WhatsappTemplateMessage,
  assertCheckoutUrl,
  type AdapterDescriptor,
} from "@infrabyx/contracts/ports";

export interface MethodSpec {
  kind: "read" | "write";
  /** Index of the optional trailing PortCall argument. */
  callArg?: number;
  /** Index and schema of the payload whose data-class annotations apply. */
  payload?: { arg: number; schema: z.ZodType };
  /** Side effect with an idempotency key: where the key is, and whether money moves (P-05). */
  idempotent?: { keyArg: number | "call"; money?: boolean };
  /** Never moves to the secondary: it acts on something the primary (or pinned PA) owns (P-08). */
  noFailover?: boolean;
  /** Refuses an answer before the caller sees it. */
  checkResult?: (descriptor: AdapterDescriptor, result: unknown) => void;
}

const read: MethodSpec = { kind: "read" };

export const PORT_METHODS: Readonly<Record<string, Readonly<Record<string, MethodSpec>>>> = {
  SECRETS: {
    get: read,
    list: read,
    audit: read,
    lease: read,
    put: { kind: "write" },
    rotate: { kind: "write" },
  },
  KMS: {
    encrypt: { kind: "write" },
    decrypt: { kind: "read" },
    generateDataKey: { kind: "write" },
    sign: { kind: "write" },
    verify: read,
    getPublicKey: read,
    listAlgorithms: read,
    createTenantKey: { kind: "write" },
    // PR-FBX-90: the tenant feed key lives in the primary KMS only, so neither making it nor a MAC
    // ever fails over (a key made in the secondary would never MAC in the primary).
    mac: { kind: "read", noFailover: true },
    createTenantMacKey: { kind: "write", noFailover: true },
    // PR-EQ-027: a sealed store's key lives in the primary KMS only.
    createSealedStoreKey: { kind: "write", noFailover: true },
    scheduleKeyDeletion: { kind: "write" },
  },
  OBSERVABILITY: {},
  FEATURE_FLAG: {
    getBooleanValue: read,
    getStringValue: read,
    getNumberValue: read,
    getObjectValue: read,
    snapshot: read,
  },
  IDENTITY: { getUser: read, verifyToken: read },
  AUTHZ: { check: read, checkBatch: read, planResources: read, explain: read },
  STORAGE: {
    get: read,
    list: read,
    presign: read,
    assertImmutable: read,
    // PR-UDF-068: a read, but about the primary's write keys, so a DR answer would mislead.
    keyRefStatus: { kind: "read", noFailover: true },
  },
  QUEUE: {
    enqueue: {
      kind: "write",
      callArg: 2,
      payload: { arg: 1, schema: QueueJobData },
      idempotent: { keyArg: "call" },
    },
    stats: read,
  },
  WORKFLOW: { query: read, listOpen: read, describe: read },
  EMAIL: {
    send: {
      kind: "write",
      callArg: 1,
      payload: { arg: 0, schema: EmailMessage },
      idempotent: { keyArg: "call" },
    },
    getStatus: read,
  },
  SMS: {
    send: {
      kind: "write",
      callArg: 1,
      payload: { arg: 0, schema: SmsMessage },
      idempotent: { keyArg: "call" },
    },
    getStatus: read,
  },
  WHATSAPP: {
    sendTemplate: {
      kind: "write",
      callArg: 1,
      payload: { arg: 0, schema: WhatsappTemplateMessage },
      idempotent: { keyArg: "call" },
    },
    sendSession: {
      kind: "write",
      callArg: 1,
      payload: { arg: 0, schema: WhatsappSessionMessage },
      idempotent: { keyArg: "call" },
    },
    getTemplateStatus: read,
    getConversationCost: read,
  },
  PAYMENTS: {
    createOrder: {
      kind: "write",
      callArg: 2,
      payload: { arg: 0, schema: OrderSpec },
      idempotent: { keyArg: 1, money: true },
    },
    refund: {
      kind: "write",
      callArg: 2,
      payload: { arg: 0, schema: RefundSpec },
      idempotent: { keyArg: 1, money: true },
      noFailover: true,
    },
    createMandate: {
      kind: "write",
      callArg: 2,
      idempotent: { keyArg: 1, money: true },
      noFailover: true,
    },
    createCheckoutSession: {
      kind: "write",
      noFailover: true,
      // PR-UDF-120 (2): a checkout page only on a host the adapter publishes.
      checkResult: (d, r) => {
        const url = (r as { url?: unknown } | null | undefined)?.url;
        if (url !== undefined) assertCheckoutUrl(d, String(url));
      },
    },
    // PR-OH-41: a page is a way to pay, so it has a key and its address is checked like a checkout's.
    createPaymentPage: {
      kind: "write",
      callArg: 2,
      payload: { arg: 0, schema: PaymentPageSpec },
      idempotent: { keyArg: 1, money: true },
      noFailover: true,
      checkResult: (d, r) => assertCheckoutUrl(d, String((r as { url?: unknown } | null)?.url)),
    },
    paymentPage: { kind: "read", noFailover: true },
    cancelPaymentPage: { kind: "write", noFailover: true },
    // PR-UDF-175: only the gateway that made the order can close it.
    cancelOrder: { kind: "write", noFailover: true },
    // PR-OH-43: they ask the gateway that holds the payment, never the other one.
    settlementEntries: { kind: "read", noFailover: true },
    findRefund: { kind: "read", noFailover: true },
    capture: { kind: "write", noFailover: true },
    verifySignature: { kind: "read", noFailover: true },
    reconcile: read,
    lookup: read,
  },
  // R1-D-782: a payout never moves to another vendor (IPB-01 PAYOUTS), and neither does anything that
  // belongs to it: the receiver, the state and the balance are at the vendor that took them.
  PAYOUTS: {
    createBeneficiary: {
      kind: "write",
      callArg: 1,
      payload: { arg: 0, schema: BeneficiarySpec },
      noFailover: true,
    },
    validateAccount: {
      kind: "write",
      callArg: 2,
      payload: { arg: 0, schema: AccountValidation },
      noFailover: true,
    },
    payout: {
      kind: "write",
      callArg: 2,
      payload: { arg: 0, schema: PayoutSpec },
      idempotent: { keyArg: 1, money: true },
      noFailover: true,
    },
    getStatus: { kind: "read", noFailover: true },
    handleWebhook: { kind: "write", noFailover: true },
    balance: { kind: "read", noFailover: true },
    lookup: { kind: "read", noFailover: true },
  },
  // REGULATED and kept in India (PR-UDF-048, R1-D-202): the payload and the call's class decide the
  // admissible adapter; nothing moves to a secondary (a keyed analysis or a pending one belongs to
  // the analyser that took it, and each adapter keeps its own records).
  STATEMENT_ANALYSIS: {
    analyse: {
      kind: "write",
      callArg: 1,
      payload: { arg: 0, schema: StatementAnalysisRequest },
      noFailover: true,
    },
    status: { kind: "read", callArg: 1, noFailover: true },
    handleWebhook: { kind: "write", noFailover: true },
  },
  // At most CONFIDENTIAL and kept in India (PR-FBX-51, R1-D-220): a keyed POST belongs to the GRC
  // system that took it (its Idempotency-Key and an incident's update order live there), so nothing
  // moves to a secondary; the obligations read may.
  GRC: {
    listObligations: { kind: "read", callArg: 1 },
    publishControlTestResult: { kind: "write", callArg: 1, noFailover: true },
    submitEvidence: { kind: "write", callArg: 1, noFailover: true },
    raiseIssue: { kind: "write", callArg: 1, noFailover: true },
    notifyIncident: { kind: "write", callArg: 1, noFailover: true },
    updateReturnStatus: { kind: "write", callArg: 1, noFailover: true },
    recordPolicyAttestation: { kind: "write", callArg: 1, noFailover: true },
  },
  // REGULATED by default and kept in India (PR-UDF-071, R1-D-254): a file is on one counterparty's
  // server, and another server is another set of files, so nothing moves to a secondary.
  FILE_TRANSFER: {
    list: { kind: "read", callArg: 1, noFailover: true },
    get: { kind: "read", callArg: 1, noFailover: true },
    put: { kind: "write", callArg: 2, noFailover: true },
  },
  // Nothing leaves the process (PR-FBX-114, R1-D-757): the file goes from STORAGE to STORAGE. Each call
  // makes a new file with a new key, so a failed one is asked for again by its caller.
  FILE_ENCRYPTION: { encryptFile: { kind: "write", callArg: 1, noFailover: true } },
  // At most CONFIDENTIAL and kept in India (PR-FBX-909, R1-D-433): a pledge or a lien lives at the
  // depository or registrar that took it (its request id and state machine are there), so nothing
  // moves to a secondary; a price file may be read from another source.
  PLEDGE_DEP: {
    requestPledge: { kind: "write", callArg: 1, noFailover: true },
    pledgeStatus: { kind: "read", callArg: 1, noFailover: true },
    cancelPledge: { kind: "write", callArg: 1, noFailover: true },
    requestClosure: { kind: "write", callArg: 2, noFailover: true },
    invokePledge: { kind: "write", callArg: 2, noFailover: true },
    holdingsStatement: { kind: "read", callArg: 1, noFailover: true },
    pledgeeStatement: { kind: "read", callArg: 1, noFailover: true },
  },
  LIEN_RTA: {
    markLien: { kind: "write", callArg: 1, noFailover: true },
    lienStatus: { kind: "read", callArg: 1, noFailover: true },
    revokeLien: { kind: "write", callArg: 2, noFailover: true },
    invokeByRedemption: { kind: "write", callArg: 2, noFailover: true },
    statement: { kind: "read", callArg: 1, noFailover: true },
    lieneeStatement: { kind: "read", callArg: 1, noFailover: true },
  },
  PRICE_FEED: {
    snapshot: { kind: "read", callArg: 2 },
  },
  // A tenant's own storage (PR-FBX-904, R1-D-442): one target per adapter, named by the tenant's
  // registration, so nothing ever goes to a secondary.
  STORAGE_TARGET: {
    describe: { kind: "read", callArg: 0, noFailover: true },
    verifyResidency: { kind: "read", callArg: 0, noFailover: true },
    testWrite: { kind: "write", callArg: 0, noFailover: true },
    put: { kind: "write", callArg: 3, noFailover: true },
    head: { kind: "read", callArg: 1, noFailover: true },
    list: { kind: "read", callArg: 1, noFailover: true },
    retentionInfo: { kind: "read", callArg: 1, noFailover: true },
  },
  // One mailbox per adapter, so nothing is ever read from a secondary (PR-OH-38, ADR-0021).
  MAILBOX: { read: { kind: "read", callArg: 1, noFailover: true } },
  // Provisional until PL4 (`ai`) defines the LLM interface; lets @IPB-01-AT-06 run at the router.
  LLM: {
    complete: { kind: "write", callArg: 1 },
    stream: { kind: "write", callArg: 1 },
    listModels: read,
  },
};

/** Methods that are never routed: verification of inbound payloads and health stay on the adapter. */
export const LOCAL_METHODS = new Set(["health", "verifyWebhook", "descriptor"]);

export function methodSpec(port: string, method: string): MethodSpec {
  return PORT_METHODS[port]?.[method] ?? { kind: "write" };
}
