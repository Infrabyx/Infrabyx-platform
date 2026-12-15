// LIEN_RTA adapters `mf-central` (reference), `cams` and `kfintech` (Finbyx PR-FBX-909, R1-D-433,
// ADR-0019): a lender's lien on mutual fund units at the fund's registrar or through MF Central, spoken
// over the egress client. No SDK. The registrars' lender interfaces are read only with an account, so
// EVERY path, field and authentication step below is STUB-SHAPED, TO CONFIRM AGAINST EACH SANDBOX
// ([VERIFY]), each in one small mapping function; all three speak the same stub shape until then:
// - auth: `authorization: Bearer <token>` (SECRETS `secrets/<env>/lien_rta/<adapter>/token`);
// - `POST /v1/liens` with `idempotency-key: <lienRequestId>`, answered with the lien (`{
//   lien_request_id, lien_ref, status, units: [{ scheme_code, quantity }], reason_code?, updated_at }`);
//   `GET /v1/liens/{id}`; `POST /v1/liens/by-ref/{ref}/revocation` and `/redemption` keyed by the
//   action's request id; `GET /v1/folios/{folio}/statement?as_of=`; `GET /v1/health`;
// - the lienee's statement (PR-FBX-928, R1-D-460): `GET /v1/lienees/{lienee_ref}/statement?as_of=`,
//   answered `{ statement_ref, liens: [{ lien_ref, lien_request_id?, folio_no, scheme_code,
//   quantity, status }] }`, one item per lien and scheme in force; more than 10,000 items is
//   refused `unsupported`, never cut short; each item may carry the request's `agreement_no`
//   (PR-FBX-978 (3));
// - a lien may carry `last_action: { kind: REVOCATION | INVOCATION, request_id }`, the action last
//   lodged (PR-FBX-978 (1)); an action's own answer is given it from the request id sent when the
//   registrar leaves it out;
// - refusals `{ code }`: 404 `not_found`, 409 `invalid_state`, 422 `idempotency_key_reused`, 400
//   `unsupported`.
// The investor's OTP is entered at the registrar, never here. Nothing is kept here (no migration).
// Off behind `int.lien_rta.<adapter>.enabled` (default false) and `unproven`.
import {
  FolioStatementQuery,
  LienActionRequest,
  LienRecordSchema,
  LienRequest,
  LieneeStatementSchema,
  assertLieneeStatementSize,
  lienRtaRefusal,
  prepareLienRef,
  prepareLienRta,
  prepareLieneeStatementQuery,
  statementAgreementNo,
  type AdapterDescriptor,
  type FolioStatement,
  type LienRecord,
  type LienRtaPort,
  type LieneeStatement,
  type LieneeStatementQuery,
  type PortCall,
  type PortHealth,
} from "@infrabyx/contracts/ports";
import { createEgress, type EgressResponse } from "../core/http.js";
import { vendorError } from "../messaging/common.js";

const PORT = "LIEN_RTA";
const MF_CENTRAL_ADAPTER = "mf-central";
const CAMS_ADAPTER = "cams";
const KFINTECH_ADAPTER = "kfintech";
export type RegistrarAdapter =
  typeof MF_CENTRAL_ADAPTER | typeof CAMS_ADAPTER | typeof KFINTECH_ADAPTER;
const HOST =
  /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const DEC = /^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,4})?$/;

export interface RegistrarLienOptions {
  /** `int.lien_rta.<adapter>.enabled`, read on every call; off by default. */
  enabled: () => Promise<boolean> | boolean;
  /** `int.lien_rta.<adapter>.host`, read on every call; empty refuses `adapter_unconfigured`. */
  host: () => Promise<string> | string;
  /** `secrets/<env>/lien_rta/<adapter>/token`. */
  token: () => Promise<string> | string;
  now?: () => Date;
  /** Tests only: the stub's base URL instead of `https://<host>`. */
  baseUrl?: string;
  allowLoopbackHttp?: boolean;
}

// ---- stub-shaped mappings (to confirm against each registrar's sandbox) ------------------------

/** STUB-SHAPED [VERIFY]: the request as the registrar's body. */
export function registrarLienBody(r: LienRequest): Record<string, unknown> {
  return {
    lien_request_id: r.lienRequestId,
    folio_no: r.folio,
    lienee_ref: r.lieneeRef,
    agreement_no: r.agreementNo,
    units: r.units.map((s) => ({ scheme_code: s.scheme_code, quantity: s.units })),
    expires_at: r.expiresAt,
    ...(r.consentRef ? { consent_ref: r.consentRef } : {}),
  };
}

/** STUB-SHAPED [VERIFY]: the registrar's lien, as the port's record. */
export function mapRegistrarLien(adapter: RegistrarAdapter, body: unknown): LienRecord {
  const b = (body ?? {}) as Record<string, unknown>;
  const r = LienRecordSchema.safeParse({
    lienRequestId: b.lien_request_id,
    ...(typeof b.lien_ref === "string" ? { lienRef: b.lien_ref } : {}),
    state: b.status,
    units: Array.isArray(b.units)
      ? b.units.map((s: { scheme_code?: unknown; quantity?: unknown }) => ({
          scheme_code: s.scheme_code,
          units: s.quantity,
        }))
      : b.units,
    ...(typeof b.reason_code === "string" ? { reason: b.reason_code } : {}),
    ...(b.last_action === undefined || b.last_action === null
      ? {}
      : {
          lastAction: {
            kind: (b.last_action as { kind?: unknown }).kind,
            requestId: (b.last_action as { request_id?: unknown }).request_id,
          },
        }),
    updatedAt: b.updated_at,
    adapter,
  });
  if (!r.success) throw vendorError(PORT, adapter, 502, "a lien outside the port's shape");
  return r.data;
}

/** STUB-SHAPED [VERIFY]: a refusal the registrar answered, as the port's. */
export function registrarRefusal(
  adapter: RegistrarAdapter,
  status: number,
  body: unknown,
  what: string,
): Error {
  const c = (body as { code?: unknown } | undefined)?.code;
  if (status === 404 && c === "not_found")
    return lienRtaRefusal("IPB-PORT-001", adapter, "not_found", `the registrar has no ${what}`);
  if (status === 409 && c === "invalid_state")
    return lienRtaRefusal(
      "IPB-PORT-001",
      adapter,
      "invalid_state",
      `the registrar refused the ${what}`,
    );
  if (status === 422 && c === "idempotency_key_reused")
    return lienRtaRefusal(
      "IPB-PORT-004",
      adapter,
      "idempotency_conflict",
      "the registrar took this request id with another body",
    );
  if (status === 400 && c === "unsupported")
    return lienRtaRefusal("IPB-PORT-001", adapter, "unsupported", `the ${what} is unsupported`);
  return vendorError(PORT, adapter, status, what);
}

/** STUB-SHAPED [VERIFY]: the folio statement, cut to the port's fields (no investor name). */
export function mapRegistrarStatement(
  adapter: RegistrarAdapter,
  folio: string,
  asOf: string,
  body: unknown,
): FolioStatement {
  const items = (body as { schemes?: unknown } | undefined)?.schemes;
  if (!Array.isArray(items)) throw vendorError(PORT, adapter, 502, "a statement without schemes");
  return {
    folio,
    asOf,
    holdings: items.map(
      (h: { scheme_code?: unknown; quantity?: unknown; lien_quantity?: unknown }) => {
        if (
          typeof h.scheme_code !== "string" ||
          typeof h.quantity !== "string" ||
          typeof h.lien_quantity !== "string" ||
          !DEC.test(h.quantity) ||
          !DEC.test(h.lien_quantity)
        )
          throw vendorError(PORT, adapter, 502, "a scheme outside the port's shape");
        return { scheme_code: h.scheme_code, units: h.quantity, lienUnits: h.lien_quantity };
      },
    ),
    adapter,
  };
}

/**
 * STUB-SHAPED [VERIFY]: the lienee's statement, cut to the port's fields (no investor's name). More
 * items than one statement holds is refused `unsupported`; an item outside the shape is the
 * registrar's error.
 */
export function mapRegistrarLieneeStatement(
  adapter: RegistrarAdapter,
  lieneeRef: string,
  asOf: string,
  body: unknown,
): LieneeStatement {
  const b = (body ?? {}) as { statement_ref?: unknown; liens?: unknown };
  if (!Array.isArray(b.liens)) throw vendorError(PORT, adapter, 502, "a statement without liens");
  assertLieneeStatementSize(adapter, b.liens.length);
  const r = LieneeStatementSchema.safeParse({
    lieneeRef,
    asOf,
    statementRef: b.statement_ref,
    entries: b.liens.map((l: Record<string, unknown> | null) => {
      const x = l ?? {};
      return {
        lienRef: x.lien_ref,
        ...(typeof x.lien_request_id === "string" ? { lienRequestId: x.lien_request_id } : {}),
        ...statementAgreementNo(x.agreement_no),
        folio: x.folio_no,
        scheme_code: x.scheme_code,
        units: x.quantity,
        state: x.status,
      };
    }),
    adapter,
  });
  if (!r.success) throw vendorError(PORT, adapter, 502, "a statement outside the port's shape");
  return r.data;
}

export class RegistrarLien implements LienRtaPort {
  readonly descriptor: AdapterDescriptor;
  private readonly now: () => Date;
  private readonly egress = new Map<string, ReturnType<typeof createEgress>>();

  constructor(
    private readonly adapter: RegistrarAdapter,
    private readonly o: RegistrarLienOptions,
  ) {
    this.descriptor = { port: PORT, adapter, residency: "IN", maxDataClass: "CONFIDENTIAL" };
    this.now = o.now ?? (() => new Date());
  }

  private async target(): Promise<{ base: string; egress: ReturnType<typeof createEgress> }> {
    const flag = `int.lien_rta.${this.adapter.replace("-", "_")}`;
    if (!(await this.o.enabled()))
      throw lienRtaRefusal(
        "IPB-PORT-001",
        this.adapter,
        "adapter_disabled",
        `the ${this.adapter} adapter is off (${flag}.enabled)`,
      );
    const host = String(await this.o.host())
      .trim()
      .toLowerCase();
    if (!HOST.test(host))
      throw lienRtaRefusal(
        "IPB-PORT-001",
        this.adapter,
        "adapter_unconfigured",
        `no registrar host (${flag}.host)`,
      );
    let egress = this.egress.get(host);
    if (!egress) {
      egress = createEgress({
        port: PORT,
        adapter: this.adapter,
        allow: [host],
        // Every POST is keyed by its request id, so a resend answers the same lien.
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
    const json = RegistrarLien.json(res);
    if (res.status !== 200 && res.status !== 201)
      throw registrarRefusal(this.adapter, res.status, json, what);
    return json;
  }

  private static json(res: EgressResponse): unknown {
    try {
      return res.json();
    } catch {
      return undefined;
    }
  }

  async markLien(raw: LienRequest, call?: PortCall): Promise<LienRecord> {
    const r = prepareLienRta(this.adapter, LienRequest, raw, call);
    const body = await this.call("POST", "/v1/liens", "lien", {
      key: r.lienRequestId,
      body: registrarLienBody(r),
    });
    return mapRegistrarLien(this.adapter, body);
  }

  async lienStatus(id: string, call?: PortCall): Promise<LienRecord> {
    const key = prepareLienRef(this.adapter, id, call);
    return mapRegistrarLien(
      this.adapter,
      await this.call("GET", `/v1/liens/${encodeURIComponent(key)}`, "lien"),
    );
  }

  private async action(
    kind: "revocation" | "redemption",
    lienRef: string,
    raw: LienActionRequest,
    call?: PortCall,
  ): Promise<LienRecord> {
    const ref = prepareLienRef(this.adapter, lienRef, call);
    const a = prepareLienRta(this.adapter, LienActionRequest, raw, call);
    const body = await this.call(
      "POST",
      `/v1/liens/by-ref/${encodeURIComponent(ref)}/${kind}`,
      kind,
      {
        key: a.requestId,
        body: a.units
          ? { units: a.units.map((s) => ({ scheme_code: s.scheme_code, quantity: s.units })) }
          : {},
      },
    );
    const record = mapRegistrarLien(this.adapter, body);
    // PR-FBX-978 (1): this answer is to the action just lodged, keyed by its request id.
    return record.lastAction
      ? record
      : {
          ...record,
          lastAction: {
            kind: kind === "revocation" ? "REVOCATION" : "INVOCATION",
            requestId: a.requestId,
          },
        };
  }

  revokeLien(lienRef: string, a: LienActionRequest, call?: PortCall) {
    return this.action("revocation", lienRef, a, call);
  }
  invokeByRedemption(lienRef: string, a: LienActionRequest, call?: PortCall) {
    return this.action("redemption", lienRef, a, call);
  }

  async statement(raw: FolioStatementQuery, call?: PortCall): Promise<FolioStatement> {
    const q = prepareLienRta(this.adapter, FolioStatementQuery, raw, call);
    const body = await this.call(
      "GET",
      `/v1/folios/${encodeURIComponent(q.folio)}/statement?as_of=${q.asOf}`,
      "folio",
    );
    return mapRegistrarStatement(this.adapter, q.folio, q.asOf, body);
  }

  async lieneeStatement(raw: LieneeStatementQuery, call?: PortCall): Promise<LieneeStatement> {
    const q = prepareLieneeStatementQuery(this.adapter, raw, this.now(), call);
    const body = await this.call(
      "GET",
      `/v1/lienees/${encodeURIComponent(q.lieneeRef)}/statement?as_of=${q.asOf}`,
      "lienee",
    );
    return mapRegistrarLieneeStatement(this.adapter, q.lieneeRef, q.asOf, body);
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

/** `mf-central`, the reference adapter: MF Central's lien service across both registrars. */
export const createMfCentral = (o: RegistrarLienOptions) =>
  new RegistrarLien(MF_CENTRAL_ADAPTER, o);
/** `cams`, the second adapter. */
export const createCams = (o: RegistrarLienOptions) => new RegistrarLien(CAMS_ADAPTER, o);
/** `kfintech`, the third adapter. */
export const createKfintech = (o: RegistrarLienOptions) => new RegistrarLien(KFINTECH_ADAPTER, o);
