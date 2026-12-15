// PLEDGE_DEP adapters `cdsl-las` (reference) and `nsdl-epledge` (second) (Finbyx PR-FBX-909, R1-D-433,
// ADR-0019): a lender's pledge of demat securities at the depository, spoken over the egress client.
// No SDK. The depositories' lender interfaces are read only with an account, so EVERY path, field and
// authentication step below is STUB-SHAPED, TO CONFIRM AGAINST EACH DEPOSITORY'S SANDBOX ([VERIFY]),
// each in one small mapping function; both speak the same stub shape until then:
// - auth: `authorization: Bearer <token>` (SECRETS `secrets/<env>/pledge_dep/<adapter>/token`);
// - `POST /v1/pledges` with `idempotency-key: <pledgeRequestId>`, the request in snake case, answered
//   with the pledge (`{ pledge_request_id, psn, status, securities: [{ isin, quantity }], reason_code?,
//   updated_at }`); `GET /v1/pledges/{id}`; `POST /v1/pledges/{id}/cancel`;
//   `POST /v1/pledges/by-psn/{psn}/closure` and `/invocation` keyed by the action's request id;
//   `GET /v1/accounts/{bo_id}/holdings?as_of=`; `GET /v1/health`;
// - the pledgee's statement (PR-FBX-928, R1-D-460): `GET /v1/pledgees/{bo_id}/statement?as_of=`,
//   answered `{ statement_ref, pledges: [{ psn, pledge_request_id?, pledgor_bo_id, isin, quantity,
//   status }] }`, one item per pledge and ISIN in force; more than 10,000 items is refused
//   `unsupported`, never cut short; each item may carry the request's `agreement_no` (PR-FBX-978 (3));
// - a pledge may carry `last_action: { kind: CLOSURE | INVOCATION, request_id }`, the action last
//   lodged (PR-FBX-978 (1)); an action's own answer is given it from the request id sent when the
//   depository leaves it out;
// - refusals `{ code }`: 404 `not_found`, 409 `not_cancellable` or `invalid_state`, 422
//   `idempotency_key_reused`, 400 `unsupported`.
// The borrower's OTP is entered at the depository, never here; the consent reference passes through.
// Nothing is kept here (no migration): the depository is the system of record for the encumbrance.
// Off behind `int.pledge_dep.cdsl_las.enabled` and `int.pledge_dep.nsdl_epledge.enabled` (default
// false) and `unproven`.
import {
  HoldingsStatementQuery,
  PledgeActionRequest,
  PledgeRecordSchema,
  PledgeRequest,
  PledgeeStatementSchema,
  assertPledgeeStatementSize,
  pledgeDepRefusal,
  preparePledgeDep,
  preparePledgeRef,
  preparePledgeeStatementQuery,
  statementAgreementNo,
  type AdapterDescriptor,
  type HoldingsStatement,
  type PledgeDepPort,
  type PledgeRecord,
  type PledgeeStatement,
  type PledgeeStatementQuery,
  type PortCall,
  type PortHealth,
} from "@infrabyx/contracts/ports";
import { createEgress, type EgressResponse } from "../core/http.js";
import { vendorError } from "../messaging/common.js";

const PORT = "PLEDGE_DEP";
const CDSL_LAS_ADAPTER = "cdsl-las";
const NSDL_EPLEDGE_ADAPTER = "nsdl-epledge";
export type DepositoryAdapter = typeof CDSL_LAS_ADAPTER | typeof NSDL_EPLEDGE_ADAPTER;
const HOST =
  /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export interface DepositoryPledgeOptions {
  /** `int.pledge_dep.<adapter>.enabled`, read on every call; off by default. */
  enabled: () => Promise<boolean> | boolean;
  /** `int.pledge_dep.<adapter>.host`, read on every call; empty refuses `adapter_unconfigured`. */
  host: () => Promise<string> | string;
  /** `secrets/<env>/pledge_dep/<adapter>/token`. */
  token: () => Promise<string> | string;
  now?: () => Date;
  /** Tests only: the stub's base URL instead of `https://<host>`. */
  baseUrl?: string;
  allowLoopbackHttp?: boolean;
}

// ---- stub-shaped mappings (to confirm against each depository's sandbox) -----------------------

/** STUB-SHAPED [VERIFY]: the request as the depository's body. */
export function depositoryPledgeBody(r: PledgeRequest): Record<string, unknown> {
  return {
    pledge_request_id: r.pledgeRequestId,
    pledgor_bo_id: r.pledgorAccount,
    pledgee_bo_id: r.pledgeeAccount,
    agreement_no: r.agreementNo,
    securities: r.securities.map((s) => ({ isin: s.isin, quantity: s.units })),
    expires_at: r.expiresAt,
    ...(r.consentRef ? { consent_ref: r.consentRef } : {}),
  };
}

/** STUB-SHAPED [VERIFY]: `last_action` as the record's `lastAction`; nothing when absent. */
function lastActionOf(v: unknown): { lastAction?: unknown } {
  if (v === undefined || v === null) return {};
  const a = v as { kind?: unknown; request_id?: unknown };
  return { lastAction: { kind: a.kind, requestId: a.request_id } };
}

/** STUB-SHAPED [VERIFY]: the depository's pledge, as the port's record. */
export function mapDepositoryPledge(adapter: DepositoryAdapter, body: unknown): PledgeRecord {
  const b = (body ?? {}) as Record<string, unknown>;
  const r = PledgeRecordSchema.safeParse({
    pledgeRequestId: b.pledge_request_id,
    ...(typeof b.psn === "string" ? { pledgeRef: b.psn } : {}),
    state: b.status,
    securities: Array.isArray(b.securities)
      ? b.securities.map((s: { isin?: unknown; quantity?: unknown }) => ({
          isin: s.isin,
          units: s.quantity,
        }))
      : b.securities,
    ...(typeof b.reason_code === "string" ? { reason: b.reason_code } : {}),
    ...lastActionOf(b.last_action),
    updatedAt: b.updated_at,
    adapter,
  });
  if (!r.success) throw vendorError(PORT, adapter, 502, "a pledge outside the port's shape");
  return r.data;
}

/** STUB-SHAPED [VERIFY]: a refusal the depository answered, as the port's. */
export function depositoryRefusal(
  adapter: DepositoryAdapter,
  status: number,
  body: unknown,
  what: string,
): Error {
  const c = (body as { code?: unknown } | undefined)?.code;
  if (status === 404 && c === "not_found")
    return pledgeDepRefusal("IPB-PORT-001", adapter, "not_found", `the depository has no ${what}`);
  if (status === 409 && (c === "not_cancellable" || c === "invalid_state"))
    return pledgeDepRefusal("IPB-PORT-001", adapter, c, `the depository refused the ${what}`);
  if (status === 422 && c === "idempotency_key_reused")
    return pledgeDepRefusal(
      "IPB-PORT-004",
      adapter,
      "idempotency_conflict",
      "the depository took this request id with another body",
    );
  if (status === 400 && c === "unsupported")
    return pledgeDepRefusal("IPB-PORT-001", adapter, "unsupported", `the ${what} is unsupported`);
  return vendorError(PORT, adapter, status, what);
}

/** STUB-SHAPED [VERIFY]: the holdings answer, cut to the port's fields. */
export function mapDepositoryHoldings(
  adapter: DepositoryAdapter,
  account: string,
  asOf: string,
  body: unknown,
): HoldingsStatement {
  const items = (body as { holdings?: unknown } | undefined)?.holdings;
  if (!Array.isArray(items)) throw vendorError(PORT, adapter, 502, "holdings without items");
  const dec = /^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,4})?$/;
  return {
    account,
    asOf,
    holdings: items.map((h: { isin?: unknown; quantity?: unknown; pledged_quantity?: unknown }) => {
      if (
        typeof h.isin !== "string" ||
        typeof h.quantity !== "string" ||
        typeof h.pledged_quantity !== "string" ||
        !dec.test(h.quantity) ||
        !dec.test(h.pledged_quantity)
      )
        throw vendorError(PORT, adapter, 502, "a holding outside the port's shape");
      return { isin: h.isin, units: h.quantity, pledgedUnits: h.pledged_quantity };
    }),
    adapter,
  };
}

/**
 * STUB-SHAPED [VERIFY]: the pledgee's statement, cut to the port's fields (no pledgor's name). More
 * items than one statement holds is refused `unsupported`; an item outside the shape is the
 * depository's error.
 */
export function mapDepositoryPledgeeStatement(
  adapter: DepositoryAdapter,
  pledgeeAccount: string,
  asOf: string,
  body: unknown,
): PledgeeStatement {
  const b = (body ?? {}) as { statement_ref?: unknown; pledges?: unknown };
  if (!Array.isArray(b.pledges))
    throw vendorError(PORT, adapter, 502, "a statement without pledges");
  assertPledgeeStatementSize(adapter, b.pledges.length);
  const r = PledgeeStatementSchema.safeParse({
    pledgeeAccount,
    asOf,
    statementRef: b.statement_ref,
    entries: b.pledges.map((p: Record<string, unknown> | null) => {
      const x = p ?? {};
      return {
        pledgeRef: x.psn,
        ...(typeof x.pledge_request_id === "string"
          ? { pledgeRequestId: x.pledge_request_id }
          : {}),
        ...statementAgreementNo(x.agreement_no),
        pledgorAccount: x.pledgor_bo_id,
        isin: x.isin,
        units: x.quantity,
        state: x.status,
      };
    }),
    adapter,
  });
  if (!r.success) throw vendorError(PORT, adapter, 502, "a statement outside the port's shape");
  return r.data;
}

export class DepositoryPledge implements PledgeDepPort {
  readonly descriptor: AdapterDescriptor;
  private readonly now: () => Date;
  private readonly egress = new Map<string, ReturnType<typeof createEgress>>();

  constructor(
    private readonly adapter: DepositoryAdapter,
    private readonly o: DepositoryPledgeOptions,
  ) {
    this.descriptor = { port: PORT, adapter, residency: "IN", maxDataClass: "CONFIDENTIAL" };
    this.now = o.now ?? (() => new Date());
  }

  private async target(): Promise<{ base: string; egress: ReturnType<typeof createEgress> }> {
    const flag = `int.pledge_dep.${this.adapter.replace("-", "_")}`;
    if (!(await this.o.enabled()))
      throw pledgeDepRefusal(
        "IPB-PORT-001",
        this.adapter,
        "adapter_disabled",
        `the ${this.adapter} adapter is off (${flag}.enabled)`,
      );
    const host = String(await this.o.host())
      .trim()
      .toLowerCase();
    if (!HOST.test(host))
      throw pledgeDepRefusal(
        "IPB-PORT-001",
        this.adapter,
        "adapter_unconfigured",
        `no depository host (${flag}.host)`,
      );
    let egress = this.egress.get(host);
    if (!egress) {
      egress = createEgress({
        port: PORT,
        adapter: this.adapter,
        allow: [host],
        // Every POST is keyed by the request id, so a resend answers the same pledge.
        retryUnsafe: true,
        retries: 2,
        timeoutMs: 10_000,
        maxBytes: 4 * 1024 * 1024,
        ...(this.o.allowLoopbackHttp ? { allowLoopbackHttp: true } : {}),
      });
      this.egress.set(host, egress);
    }
    return { base: (this.o.baseUrl ?? `https://${host}`).replace(/\/$/, ""), egress };
  }

  private async call(
    method: "GET" | "POST",
    path: string,
    what: string,
    o: { key?: string; body?: unknown } = {},
  ): Promise<unknown> {
    const { base, egress } = await this.target();
    const res = await egress(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await this.o.token()}`,
        accept: "application/json",
        ...(o.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(o.key ? { "idempotency-key": o.key } : {}),
      },
      ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
    });
    const json = DepositoryPledge.json(res);
    if (res.status !== 200 && res.status !== 201)
      throw depositoryRefusal(this.adapter, res.status, json, what);
    return json;
  }

  private static json(res: EgressResponse): unknown {
    try {
      return res.json();
    } catch {
      return undefined;
    }
  }

  async requestPledge(raw: PledgeRequest, call?: PortCall): Promise<PledgeRecord> {
    const r = preparePledgeDep(this.adapter, PledgeRequest, raw, call);
    const body = await this.call("POST", "/v1/pledges", "pledge", {
      key: r.pledgeRequestId,
      body: depositoryPledgeBody(r),
    });
    return mapDepositoryPledge(this.adapter, body);
  }

  async pledgeStatus(id: string, call?: PortCall): Promise<PledgeRecord> {
    const key = preparePledgeRef(this.adapter, id, call);
    const body = await this.call("GET", `/v1/pledges/${encodeURIComponent(key)}`, "pledge");
    return mapDepositoryPledge(this.adapter, body);
  }

  async cancelPledge(id: string, call?: PortCall): Promise<PledgeRecord> {
    const key = preparePledgeRef(this.adapter, id, call);
    const body = await this.call(
      "POST",
      `/v1/pledges/${encodeURIComponent(key)}/cancel`,
      "pledge",
      {
        key: `cancel:${key}`,
        body: {},
      },
    );
    return mapDepositoryPledge(this.adapter, body);
  }

  private async action(
    kind: "closure" | "invocation",
    pledgeRef: string,
    raw: PledgeActionRequest,
    call?: PortCall,
  ): Promise<PledgeRecord> {
    const ref = preparePledgeRef(this.adapter, pledgeRef, call);
    const a = preparePledgeDep(this.adapter, PledgeActionRequest, raw, call);
    const body = await this.call(
      "POST",
      `/v1/pledges/by-psn/${encodeURIComponent(ref)}/${kind}`,
      kind,
      {
        key: a.requestId,
        body: a.securities
          ? { securities: a.securities.map((s) => ({ isin: s.isin, quantity: s.units })) }
          : {},
      },
    );
    const record = mapDepositoryPledge(this.adapter, body);
    // PR-FBX-978 (1): this answer is to the action just lodged, keyed by its request id.
    return record.lastAction
      ? record
      : {
          ...record,
          lastAction: {
            kind: kind === "closure" ? "CLOSURE" : "INVOCATION",
            requestId: a.requestId,
          },
        };
  }

  requestClosure(pledgeRef: string, a: PledgeActionRequest, call?: PortCall) {
    return this.action("closure", pledgeRef, a, call);
  }
  invokePledge(pledgeRef: string, a: PledgeActionRequest, call?: PortCall) {
    return this.action("invocation", pledgeRef, a, call);
  }

  async holdingsStatement(
    raw: HoldingsStatementQuery,
    call?: PortCall,
  ): Promise<HoldingsStatement> {
    const q = preparePledgeDep(this.adapter, HoldingsStatementQuery, raw, call);
    const body = await this.call(
      "GET",
      `/v1/accounts/${encodeURIComponent(q.account)}/holdings?as_of=${q.asOf}`,
      "account",
    );
    return mapDepositoryHoldings(this.adapter, q.account, q.asOf, body);
  }

  async pledgeeStatement(raw: PledgeeStatementQuery, call?: PortCall): Promise<PledgeeStatement> {
    const q = preparePledgeeStatementQuery(this.adapter, raw, this.now(), call);
    const body = await this.call(
      "GET",
      `/v1/pledgees/${encodeURIComponent(q.pledgeeAccount)}/statement?as_of=${q.asOf}`,
      "pledgee",
    );
    return mapDepositoryPledgeeStatement(this.adapter, q.pledgeeAccount, q.asOf, body);
  }

  async health(): Promise<PortHealth> {
    const started = performance.now();
    let status: PortHealth["status"] = "up";
    try {
      await this.call("GET", "/v1/health", "health");
    } catch {
      status = "down";
    }
    return {
      status,
      latency_ms: Math.round(performance.now() - started),
      checked_at: this.now().toISOString(),
    };
  }
}

/** `cdsl-las`, the reference adapter: CDSL's lender interface for loans against securities. */
export const createCdslLas = (o: DepositoryPledgeOptions) =>
  new DepositoryPledge(CDSL_LAS_ADAPTER, o);
/** `nsdl-epledge`, the second adapter: NSDL's e-pledge. */
export const createNsdlEpledge = (o: DepositoryPledgeOptions) =>
  new DepositoryPledge(NSDL_EPLEDGE_ADAPTER, o);
