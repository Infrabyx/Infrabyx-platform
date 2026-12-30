// Cashfree account aggregator stub (R1-D-777), with the paths, fields and statuses of the four pages that
// Cashfree publishes (interface version 2023-12-18) and no others. Proves the adapter's logic only.
// Test data only.
import { stubCredential, startStub, type VendorStub } from "./http.js";

export interface CashfreeAaStub extends VendorStub {
  clientId: string;
  clientSecret: string;
  /** Starts with a mobile number, as the adapter needs it. */
  customerHandle: string;
  /** The host of the consent page. */
  approvalHost: string;
  /** The customer approves the consent. */
  approve(consentId: string): void;
  /** Cashfree reports this status for the consent from now on. */
  setStatus(consentId: string, status: string): void;
  /** The next requests for data answer PENDING this many times. */
  pendingReads(n: number): void;
  /** The accounts of the next requests for data, in the vendor's own form (undefined: one, READY). */
  accounts(list: unknown[] | undefined): void;
  /** The status of the next requests for data (default SUCCESS). */
  dataStatus(status: string): void;
  /** Every account from now on carries `text` as a narration. */
  payloadRemarks(text: string | undefined): void;
  /** Every call answers that the secret belongs to the other environment. */
  otherEnvironment(on: boolean): void;
  /** The address of the consent page from now on (undefined: the default). */
  linkBase(base: string | undefined): void;
}

const bad = (code: string) => ({
  status: 400,
  body: { type: "validation_error", code, message: "Bad request" },
});

export async function startCashfreeAaStub(): Promise<CashfreeAaStub> {
  const ref: { s?: CashfreeAaStub } = {};
  const consents = new Map<string, Record<string, unknown>>();
  const fetches = new Map<string, { body: Record<string, unknown>; reads: number }>();
  const approvalHost = "consent.example.test";
  const link = `https://${approvalHost}/aa/`;
  let base = link;
  let seq = 1000;
  let pending = 0;
  let list: unknown[] | undefined;
  let dataStatus = "SUCCESS";
  let remarks: string | undefined;
  let otherEnvironment = false;

  const account = () => ({
    link_ref_number: "stub-link-1",
    masked_acc_number: "XXXXXX4321",
    status: "READY",
    data: {
      account: {
        type: "deposit",
        summary: { current_balance: "1000.00", currency: "INR" },
        transactions: {
          transaction: [{ amount: "129", type: "DEBIT", narration: remarks ?? "SYNTHETIC DEBIT" }],
        },
      },
    },
  });

  const stub = await startStub((r) => {
    const s = ref.s!;
    if (!r.headers["x-client-id"]) return bad("x-client-id_missing");
    if (otherEnvironment) return bad("x-client-secret_value_invalid");
    if (r.headers["x-client-id"] !== s.clientId || r.headers["x-client-secret"] !== s.clientSecret)
      return { status: 401, body: { type: "authentication_error", code: "authentication_failed" } };
    if (r.path === "/aa/consent" && r.method === "POST") {
      const b = r.json<Record<string, unknown>>();
      const id = b.consent_verification_id;
      const who = b.customer_identifiers as { type?: string; value?: string }[] | undefined;
      if (typeof id !== "string" || !/^[A-Za-z0-9._-]{1,50}$/.test(id)) return bad("id_invalid");
      if (who?.[0]?.type !== "MOBILE" || !/^[0-9]{10}$/.test(who[0].value ?? ""))
        return bad("customer_identifiers_invalid");
      for (const k of ["consent_expiry", "fi_from", "fi_to", "redirect_url"])
        if (typeof b[k] !== "string") return bad(`${k}_missing`);
      if (consents.has(id)) return { status: 409, body: { code: "verification_id_exists" } };
      const c = {
        ...b,
        consent_ref_id: ++seq,
        consent_redirect_url: `${base}${seq}`,
        status: "PENDING",
      };
      consents.set(id, c);
      return { status: 200, body: c };
    }
    if (r.path === "/aa/consent" && r.method === "GET") {
      const id = r.query.get("consent_verification_id");
      const c = id ? consents.get(id) : undefined;
      return c ? { status: 200, body: c } : bad("invalid_request");
    }
    if (r.path === "/aa/fi" && r.method === "POST") {
      const b = r.json<Record<string, unknown>>();
      const c = consents.get(String(b.consent_verification_id));
      if (typeof b.fi_verification_id !== "string" || c?.status !== "SUCCESS")
        return bad("consent_invalid");
      const body = { ...b, fi_ref_id: ++seq, status: "PENDING", fi_data: null };
      fetches.set(b.fi_verification_id, { body, reads: pending });
      return { status: 200, body };
    }
    if (r.path === "/aa/fi" && r.method === "GET") {
      const f = fetches.get(r.query.get("fi_verification_id") ?? "");
      if (!f) return bad("invalid_request");
      if (f.reads-- > 0) return { status: 200, body: f.body };
      const accounts = list ?? [account()];
      return {
        status: 200,
        body: { ...f.body, status: dataStatus, fi_data: [{ fip_id: "stub-fip", accounts }] },
      };
    }
    return { status: 404 };
  });
  ref.s = Object.assign(stub, {
    clientId: `ca-${stubCredential().slice(0, 12)}`,
    clientSecret: stubCredential(),
    customerHandle: "9999900001@stub-aa",
    approvalHost,
    approve: (id: string) => {
      consents.get(id)!.status = "SUCCESS";
    },
    setStatus: (id: string, status: string) => {
      consents.get(id)!.status = status;
    },
    pendingReads: (n: number) => {
      pending = n;
    },
    accounts: (x: unknown[] | undefined) => {
      list = x;
    },
    dataStatus: (x: string) => {
      dataStatus = x;
    },
    payloadRemarks: (x: string | undefined) => {
      remarks = x;
    },
    otherEnvironment: (on: boolean) => {
      otherEnvironment = on;
    },
    linkBase: (x: string | undefined) => {
      base = x ?? link;
    },
  });
  return ref.s;
}
