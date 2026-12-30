// AA_FIU adapter `cashfree-aa` (owner order of 29 Dec 2026, group C; R1-D-777): Cashfree's account
// aggregator calls, the second technology service provider after Setu. Over the egress client, no SDK.
// India (IN), REGULATED. Off behind `int.aa_fiu.cashfree.enabled` (default false) and `unproven` until
// its sandbox leg runs.
//
// Vendor facts are from the four pages that Cashfree publishes (Request Consent, Get Consent Status,
// Request Financial Information, Fetch Financial Information; interface version 2023-12-18, read on
// 30 Dec 2026), and nothing else:
// - hosts `api.cashfree.com` and `sandbox.cashfree.com`, both under `/verification`; headers
//   `x-client-id` and `x-client-secret`;
// - `POST /aa/consent` with an id of ours, the customer's mobile number, the dates, `redirect_url`,
//   `consent_mode`, `consent_type`, `fi_types` and `data_life_expiry`, answered with our id,
//   `consent_ref_id`, `consent_redirect_url` and `status`; `GET /aa/consent?consent_verification_id=`;
// - `POST /aa/fi` with an id of ours, the consent's id and the dates; `GET /aa/fi?fi_verification_id=`,
//   answered with `status` and `fi_data: [{ fip_id, accounts: [{ masked_acc_number, status, data }] }]`.
//
// What this provider does not have is refused before a call, and never passed over:
// - other data than DEPOSIT, a PERIODIC consent and an unlimited keeping time;
// - an FIU's id: it reports none, so a request that names one is refused `fiu_mismatch`;
// - a purpose: its request has no field for ReBIT's code. A request is taken only for the codes that the
//   product lists in `purposeCodes`, which are those that Cashfree has set for the account;
// - a call to revoke: `revoke` ends every fetch here and says `stillOpenAtAa`, and the state stays what
//   Cashfree reports, because the customer ends the consent at the account aggregator;
// - a published notice: `handleWebhook` takes only the platform's own relayed form, and reads back.
// The customer is named by a mobile number, so the handle's first part must be one; the account
// aggregator after the `@` is not sent, and `aaId` is absent. What comes back has Cashfree's own layout
// and not ReBIT's: `schemaVersion` says so. docs/connections/account-aggregators.md has the questions.
import type { AppEnv } from "@infrabyx/contracts/env";
import { PortError } from "@infrabyx/contracts/errors";
import {
  AA_APPROVAL_URL_REFUSED,
  AA_FIU_MISMATCH,
  AaConsentRequest,
  AaFetchRequest,
  aaApprovalUrlAllowed,
  signatureNotVerified,
  type AA_PURPOSE_CODES,
  type AaConsent,
  type AaConsentState,
  type AaFetchResult,
  type AaNotification,
  type AccountAggregatorPort,
  type AdapterDescriptor,
  type FileScanPort,
  type FiPayload,
  type FiType,
  type PortCall,
  type PortHealth,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { newId, ulid } from "@infrabyx/crypto";
import { createEgress, type EgressResponse } from "../core/http.js";
import { warnWithoutScanner, writeScanned, type QuarantineRemoval } from "../core/scanned.js";
import { vendorError } from "../messaging/common.js";
import { maskAccount } from "./setu.js";

const PORT = "AA_FIU";
const ADAPTER = "cashfree-aa";
const HOSTS = { production: "api.cashfree.com", sandbox: "sandbox.cashfree.com" } as const;
/** The version of the interface that this adapter was written for; the layout of its payloads too. */
export const CASHFREE_AA_LAYOUT = "cashfree-2023-12-18";
const TYPES: readonly FiType[] = ["DEPOSIT"];

/** What the adapter keeps for each consent (the product's table). */
export interface CashfreeAaConsentRecord {
  /** `revoke` was called: nothing is fetched any more, whatever Cashfree reports. */
  ended?: boolean;
  /**
   * The request for data that has not been answered in full. The next `fetch` reads this one again,
   * because the consent is for one fetch. Null: none is open.
   */
  open?: { id: string; from: string; to: string } | null;
}

export interface CashfreeAccountAggregatorOptions {
  storage: StoragePort;
  /** Every payload is scanned before it is stored as clean (PR-FBX-57); without it nothing is. */
  scan: FileScanPort;
  removal?: QuarantineRemoval;
  appEnv?: AppEnv;
  warn?: (message: string) => void;
  /** The product's consent records, by `consentId`. */
  consents: {
    get(consentId: string): Promise<CashfreeAaConsentRecord | undefined>;
    /** Writes the given fields only, in one statement; makes the record when there is none. */
    patch(consentId: string, change: CashfreeAaConsentRecord): Promise<void>;
  };
  /** `int.aa_fiu.cashfree.enabled`, read on every call. */
  enabled: () => Promise<boolean> | boolean;
  /** `secrets/<env>/aa_fiu/cashfree/client_id` and `client_secret`. */
  clientId: () => Promise<string> | string;
  clientSecret: () => Promise<string> | string;
  /** `sandbox` takes Cashfree's test data only. */
  environment?: keyof typeof HOSTS;
  /** Where the customer comes back to after the consent page: `https:`, the product's own. */
  returnUrl: string;
  /** The purposes that Cashfree has confirmed for the account; its request cannot name one. */
  purposeCodes: readonly (typeof AA_PURPOSE_CODES)[number][];
  /** The hosts of the consent page, exactly. Cashfree does not publish them, so there is no default. */
  approvalHosts: readonly string[];
  /** Reads of one request before `fetch` answers PENDING (default 10, 1 s apart). */
  pollAttempts?: number;
  pollDelayMs?: number;
  /** Tests only: the stub. */
  baseUrl?: string;
  allowLoopbackHttp?: boolean;
  now?: () => Date;
}

const refused = (detail: string, reason: string): PortError =>
  new PortError("IPB-PORT-001", PORT, {
    adapter: ADAPTER,
    detail,
    meta: { reason, definite: true },
  });

const STATES: Readonly<Record<string, AaConsentState>> = {
  PENDING: "PENDING",
  PROCESSING: "PENDING",
  SUCCESS: "ACTIVE",
  PAUSED: "PAUSED",
  EXPIRED: "EXPIRED",
  REVOKED: "REVOKED",
  REJECTED: "REJECTED",
};
const CLOSED = new Set<AaConsentState>(["REVOKED", "EXPIRED", "REJECTED"]);

/** The mobile number in a handle, ten digits; undefined when its first part is something else. */
export function mobileOfHandle(handle: string): string | undefined {
  return /^(?:91)?([6-9][0-9]{9})@/.exec(handle)?.[1];
}

/** The last day of the keeping time, from `start`. */
function lifeEnd(start: string, life: { unit: string; value: number }): string {
  const d = new Date(start);
  if (life.unit === "DAY") d.setUTCDate(d.getUTCDate() + life.value);
  else {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + life.value * (life.unit === "YEAR" ? 12 : 1));
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  }
  return d.toISOString().slice(0, 10);
}

/** Cashfree's consent, of its create and of its read. */
export function mapCashfreeConsent(json: unknown): {
  id: string;
  ref: string;
  state: AaConsentState;
  dataRange: { from: string; to: string };
  consentExpiry: string;
  url?: string;
} {
  const b = json as Record<string, unknown> | undefined;
  const state = typeof b?.status === "string" ? STATES[b.status] : undefined;
  const ref = b?.consent_ref_id;
  if (
    !b ||
    !state ||
    typeof b.consent_verification_id !== "string" ||
    (typeof ref !== "number" && typeof ref !== "string") ||
    typeof b.fi_from !== "string" ||
    typeof b.fi_to !== "string" ||
    typeof b.consent_expiry !== "string"
  )
    throw vendorError(PORT, ADAPTER, 502, "a consent without its id, state or dates");
  return {
    id: b.consent_verification_id,
    ref: String(ref).slice(0, 100),
    state,
    dataRange: { from: b.fi_from, to: b.fi_to },
    consentExpiry: b.consent_expiry,
    ...(typeof b.consent_redirect_url === "string" ? { url: b.consent_redirect_url } : {}),
  };
}

interface FiAccount {
  masked_acc_number?: unknown;
  status?: unknown;
  data?: { account?: { type?: unknown } } | null;
}
/** The account's data came with this answer. READY alone does not say so: `data` may still be null. */
const here = (a: FiAccount | null) =>
  (a?.status === "READY" || a?.status === "DELIVERED") && !!a.data?.account;
const settled = (a: FiAccount | null) =>
  here(a) || a?.status === "DENIED" || a?.status === "TIMEOUT";

/** The `code` of Cashfree's error. */
function errorCode(res: EgressResponse): string {
  try {
    const { code } = res.json<{ code?: unknown }>();
    return typeof code === "string" ? code : "";
  } catch {
    return "";
  }
}

interface FiAnswer {
  state: AaFetchResult["state"];
  accounts: FiAccount[];
}

export class CashfreeAccountAggregator implements AccountAggregatorPort {
  readonly descriptor: AdapterDescriptor = {
    port: PORT,
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "REGULATED",
  };
  private readonly egress;
  private readonly base: string;
  private readonly now: () => Date;

  constructor(private readonly o: CashfreeAccountAggregatorOptions) {
    if (!/^https:\/\/[^/@?#]+(\/|$)/.test(o.returnUrl))
      throw new RangeError("returnUrl is an https address of the product");
    const host = HOSTS[o.environment ?? "production"];
    this.base = (o.baseUrl ?? `https://${host}/verification`).replace(/\/$/, "");
    this.now = o.now ?? (() => new Date());
    warnWithoutScanner({ port: PORT, adapter: ADAPTER, ...o });
    this.egress = createEgress({
      port: PORT,
      adapter: ADAPTER,
      allow: [host],
      // Reads are asked again; a consent and a request for data have an id of ours and are not.
      retries: 1,
      timeoutMs: 15_000,
      maxBytes: 16 * 1024 * 1024,
      ...(o.allowLoopbackHttp ? { allowLoopbackHttp: true } : {}),
    });
  }

  private async guard(): Promise<void> {
    if (!(await this.o.enabled()))
      throw refused(
        "the Cashfree AA adapter is off (int.aa_fiu.cashfree.enabled)",
        "adapter_disabled",
      );
  }

  private async ask(path: string, body?: unknown): Promise<EgressResponse> {
    const res = await this.egress(`${this.base}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "x-client-id": await this.o.clientId(),
        "x-client-secret": await this.o.clientSecret(),
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    // A missing key, or one of the test system, is a 400 too. It says nothing about the consent.
    if (res.status === 400 && errorCode(res).startsWith("x-client-"))
      throw vendorError(PORT, ADAPTER, 401, "Cashfree");
    return res;
  }

  private ev(vendorRef: string) {
    return {
      vendorRef,
      adapter: ADAPTER,
      apiVersion: CASHFREE_AA_LAYOUT,
      checkedAt: this.now().toISOString(),
    };
  }

  private toConsent(
    c: ReturnType<typeof mapCashfreeConsent>,
    rec: CashfreeAaConsentRecord,
  ): AaConsent {
    const lapsed = !CLOSED.has(c.state) && Date.parse(c.consentExpiry) <= this.now().getTime();
    const state = lapsed ? "EXPIRED" : c.state;
    const ended = rec.ended === true;
    return {
      ...this.ev(c.ref),
      consentId: c.id,
      consentHandle: c.id,
      state,
      fiTypes: [...TYPES],
      dataRange: c.dataRange,
      consentExpiry: c.consentExpiry,
      revokedFiTypes: ended ? [...TYPES] : [],
      ...(ended && !CLOSED.has(state) ? { stillOpenAtAa: true as const } : {}),
      // PR-FBX-92: Cashfree sends no signed artefact, so nothing was checked.
      artefactSignature: signatureNotVerified(),
      ...(state === "PENDING" && !ended && c.url !== undefined ? { approvalUrl: c.url } : {}),
    };
  }

  /** The consent as Cashfree has it now; its page is checked each time that it is given out. */
  private async read(
    consentId: string,
  ): Promise<{ consent: AaConsent; rec: CashfreeAaConsentRecord }> {
    const rec = await this.o.consents.get(consentId);
    if (!rec) throw refused("no such consent", "unknown_consent");
    const res = await this.ask(
      `/aa/consent?consent_verification_id=${encodeURIComponent(consentId)}`,
    );
    if (res.status === 400 || res.status === 404)
      throw refused("Cashfree does not know the consent", "unknown_consent");
    if (res.status !== 200) throw vendorError(PORT, ADAPTER, res.status, "Cashfree consent read");
    const c = mapCashfreeConsent(res.json());
    if (c.id !== consentId)
      throw vendorError(PORT, ADAPTER, 502, "Cashfree answered another consent");
    return { consent: this.linked(this.toConsent(c, rec)), rec };
  }

  private linked(c: AaConsent): AaConsent {
    if (c.approvalUrl !== undefined && !aaApprovalUrlAllowed(c.approvalUrl, this.o.approvalHosts))
      throw refused("the consent page's address failed its check", AA_APPROVAL_URL_REFUSED);
    return c;
  }

  async requestConsent(
    raw: Parameters<AccountAggregatorPort["requestConsent"]>[0],
    _call?: PortCall,
  ): Promise<AaConsent> {
    const r = AaConsentRequest.parse(raw);
    await this.guard();
    if (r.fiuId !== undefined)
      throw refused("Cashfree does not report the FIU of a consent", AA_FIU_MISMATCH);
    if (r.fiTypes.some((f) => !TYPES.includes(f)))
      throw refused("Cashfree gives deposit accounts only", "fi_type_unsupported");
    if (r.fetchType !== "ONETIME")
      throw refused("Cashfree's request has no repeated fetch", "fetch_type_unsupported");
    if (r.dataLife.unit === "INF")
      throw refused("Cashfree needs a last day for keeping the data", "data_life_unsupported");
    if (!this.o.purposeCodes.includes(r.purposeCode))
      throw refused("this purpose is not set for the Cashfree account", "purpose_unsupported");
    const mobile = mobileOfHandle(r.customerHandle);
    if (!mobile)
      throw refused("Cashfree needs a handle that starts with the mobile number", "handle");
    const id = newId("aac");
    const res = await this.ask("/aa/consent", {
      consent_verification_id: id,
      customer_identifiers: [{ type: "MOBILE", value: mobile }],
      consent_start: r.consentStart,
      consent_expiry: r.consentExpiry,
      fi_from: r.dataRange.from,
      fi_to: r.dataRange.to,
      redirect_url: this.o.returnUrl,
      consent_mode: "STORE",
      consent_type: ["PROFILE", "SUMMARY", "TRANSACTIONS"],
      fi_types: [...TYPES],
      data_life_expiry: lifeEnd(r.consentStart, r.dataLife),
      fetch_type: "ONETIME",
    });
    if (res.status === 400)
      throw refused("Cashfree refused the consent request", "invalid_request");
    // 401 a wrong key, 403 an address that is not listed, 422 no balance left: ours to repair.
    if (res.status !== 200) throw vendorError(PORT, ADAPTER, res.status, "Cashfree consent");
    const c = mapCashfreeConsent(res.json());
    if (c.id !== id) throw vendorError(PORT, ADAPTER, 502, "Cashfree answered another consent");
    const consent = this.linked(this.toConsent(c, {}));
    await this.o.consents.patch(id, {});
    return consent;
  }

  async consentStatus(consentId: string, _call?: PortCall): Promise<AaConsent> {
    await this.guard();
    return (await this.read(consentId)).consent;
  }

  /** Ends every fetch here. Cashfree has no call for it, so the consent stays open there. */
  async revoke(
    consentId: string,
    fiTypes?: readonly FiType[],
    _call?: PortCall,
  ): Promise<AaConsent> {
    await this.guard();
    const { consent } = await this.read(consentId);
    if (CLOSED.has(consent.state))
      throw refused(`the consent is ${consent.state}`, "consent_closed");
    if (fiTypes?.length && !fiTypes.some((f) => consent.fiTypes.includes(f))) return consent;
    await this.o.consents.patch(consentId, { ended: true });
    return (await this.read(consentId)).consent;
  }

  async fetch(
    raw: Parameters<AccountAggregatorPort["fetch"]>[0],
    _call?: PortCall,
  ): Promise<AaFetchResult> {
    const r = AaFetchRequest.parse(raw);
    await this.guard();
    const { consent: c, rec } = await this.read(r.consentId);
    if (rec.ended) throw refused("the consent was revoked here", "consent_inactive");
    if (c.state !== "ACTIVE") throw refused(`the consent is ${c.state}`, "consent_inactive");
    if (
      Date.parse(r.range.from) < Date.parse(c.dataRange.from) ||
      Date.parse(r.range.to) > Date.parse(c.dataRange.to) ||
      Date.parse(r.range.from) > Date.parse(r.range.to)
    )
      throw refused("outside the consent's data range", "range");
    if (r.fiTypes?.some((f) => !c.fiTypes.includes(f)))
      throw refused("an FI type outside the consent", "fi_type");
    const { id: sessionId, answer: s } = await this.session(c.consentId, r.range, rec.open);
    const payloads: FiPayload[] = [];
    for (const a of s.accounts) {
      // Only what was consented leaves the answer.
      if (!here(a) || String(a.data!.account!.type).toUpperCase() !== "DEPOSIT") continue;
      const file = await writeScanned(
        {
          port: PORT,
          adapter: ADAPTER,
          storage: this.o.storage,
          scan: this.o.scan,
          removal: this.o.removal,
        },
        {
          key: `${r.dataPrefix}${ulid()}.json`,
          bytes: new TextEncoder().encode(JSON.stringify(a.data)),
          contentType: "application/json",
          bucketClass: "REGULATED",
        },
      );
      payloads.push({
        fiType: "DEPOSIT",
        maskedAccount: maskAccount(a.masked_acc_number),
        storageKey: file.storageKey,
        sha256: file.sha256,
        schemaVersion: CASHFREE_AA_LAYOUT,
        scan: file.scan,
        fipSignature: signatureNotVerified(),
      });
    }
    // Not before everything is stored: a scanner that is down must not cost the customer a new consent.
    if (s.state !== "PENDING") await this.o.consents.patch(c.consentId, { open: null });
    return { ...this.ev(sessionId), sessionId, consentId: c.consentId, state: s.state, payloads };
  }

  /** The request that is still open, read again; or a new one, written down before it is sent. */
  private async session(
    consentId: string,
    range: { from: string; to: string },
    open: CashfreeAaConsentRecord["open"],
  ): Promise<{ id: string; answer: FiAnswer }> {
    if (open) {
      const answer = await this.poll(consentId, open.id);
      if (answer && (open.from !== range.from || open.to !== range.to))
        throw refused("a request for another range is still open", "range");
      if (answer) return { id: open.id, answer };
      // Cashfree does not know it, so it never arrived.
    }
    const id = newId("aaf");
    await this.o.consents.patch(consentId, { open: { id, ...range } });
    const started = await this.ask("/aa/fi", {
      fi_verification_id: id,
      consent_verification_id: consentId,
      fi_from: range.from,
      fi_to: range.to,
    });
    if (started.status !== 200)
      throw vendorError(PORT, ADAPTER, started.status, "Cashfree request for data");
    const answer = await this.poll(consentId, id);
    if (!answer) throw vendorError(PORT, ADAPTER, 502, "Cashfree does not know its request");
    return { id, answer };
  }

  /** Until each account has its data or will not have it. Undefined: Cashfree does not know the request. */
  private async poll(consentId: string, id: string): Promise<FiAnswer | undefined> {
    const attempts = Math.max(1, this.o.pollAttempts ?? 10);
    const delay = this.o.pollDelayMs ?? 1000;
    for (let i = 0; i < attempts; i++) {
      if (i > 0 && delay > 0) await new Promise((r) => setTimeout(r, delay));
      const res = await this.ask(`/aa/fi?fi_verification_id=${encodeURIComponent(id)}`);
      if (res.status === 400 || res.status === 404) return undefined;
      if (res.status !== 200) throw vendorError(PORT, ADAPTER, res.status, "Cashfree data read");
      const b = res.json<{ fi_verification_id?: unknown; status?: unknown; fi_data?: unknown }>();
      if (b.fi_verification_id !== id)
        throw vendorError(PORT, ADAPTER, 502, "Cashfree answered another request");
      if (b.status === "FAILED" || b.status === "EXPIRED") {
        await this.o.consents.patch(consentId, { open: null });
        throw vendorError(PORT, ADAPTER, 502, `Cashfree's request for data is ${b.status}`);
      }
      const accounts = (Array.isArray(b.fi_data) ? b.fi_data : []).flatMap(
        (f: { accounts?: FiAccount[] } | null) => (Array.isArray(f?.accounts) ? f.accounts : []),
      );
      // Also after SUCCESS an account without its data is waited for: the next `fetch` can still get it.
      const over = accounts.length > 0 && accounts.every(settled);
      if (over && (b.status === "SUCCESS" || b.status === "ACTIVE"))
        return { state: accounts.every(here) ? "COMPLETED" : "PARTIAL", accounts };
    }
    return { state: "PENDING", accounts: [] };
  }

  /** Cashfree's own notice is not published. The platform's relayed form names a consent, which is read back. */
  async handleWebhook(
    rawBody: Uint8Array,
    _headers: Readonly<Record<string, string>> = {},
  ): Promise<AaNotification> {
    let b: { kind?: unknown; consentId?: unknown; sessionId?: unknown } | undefined;
    try {
      b = JSON.parse(new TextDecoder().decode(rawBody)) as typeof b;
    } catch {
      b = undefined;
    }
    if ((b?.kind !== "consent" && b?.kind !== "fi") || typeof b.consentId !== "string")
      throw refused("not the platform's relayed notice", "malformed");
    return {
      kind: b.kind,
      consentId: b.consentId,
      ...(typeof b.sessionId === "string" ? { sessionId: b.sessionId } : {}),
      consent: await this.consentStatus(b.consentId),
    };
  }

  async health(): Promise<PortHealth> {
    const started = performance.now();
    let status: PortHealth["status"] = "down";
    try {
      // Without credentials Cashfree answers 400 too, so they are looked at first.
      if ((await this.o.enabled()) && (await this.o.clientId()) && (await this.o.clientSecret())) {
        // Without an id nothing is read: 400 shows that the key and the route are right.
        const res = await this.ask("/aa/consent");
        if (res.status === 400 && errorCode(res) === "invalid_request") status = "up";
      }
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
