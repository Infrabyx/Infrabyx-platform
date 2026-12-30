// Cashfree Payouts stand-in (R1-D-782), with the paths, fields, states and refusals of the pages that
// Cashfree publishes for version 2 (2024-01-01) and no others. Proves the adapter's logic only: no
// money, no bank, test data only.
import { SecretKey, hmacSha256 } from "@infrabyx/crypto";
import { stubCredential, startStub, type StubReply, type VendorStub } from "./http.js";

export interface CashfreePayoutsStub extends VendorStub {
  clientId: string;
  clientSecret: string;
  fundSourceId: string;
  /** What the bank did: the transfer has this state from now on. */
  setTransfer(transferId: string, state: Record<string, unknown>): void;
  transfers(): Record<string, unknown>[];
  /** The next `POST /transfers` is carried out, and its answer is this instead. */
  answerNextTransfer(reply: StubReply): void;
  /** The next `POST /transfers` is refused, and nothing is carried out. */
  refuseNextTransfer(reply: StubReply): void;
  /** Asked for, this transfer is not known: Cashfree forgot it, or the wrong account is asked. */
  forget(transferId: string): void;
  /** The next transfer is made and not shown when it is asked for, until the returned function runs. */
  hideNext(): () => void;
  /** New receivers get this state (default VERIFIED). */
  beneficiaryStatus(status: string): void;
  /** A notice as Cashfree sends it, signed. */
  notice(type: string, data: unknown): { body: Uint8Array; headers: Record<string, string> };
}

const refuse = (status: number, code: string): StubReply => ({
  status,
  body: { type: "invalid_request_error", code, message: code.replaceAll("_", " ") },
});

export async function startCashfreePayoutsStub(): Promise<CashfreePayoutsStub> {
  const ref: { s?: CashfreePayoutsStub } = {};
  const beneficiaries = new Map<string, Record<string, unknown>>();
  const transfers = new Map<string, Record<string, unknown>>();
  const forgotten = new Set<string>();
  let seq = 1000;
  let verified = "VERIFIED";
  let hiding: { id?: string } | undefined;
  let answer: StubReply | undefined;
  let refusal: StubReply | undefined;
  const instrument = (b: Record<string, unknown>) =>
    (b["beneficiary_instrument_details"] ?? {}) as Record<string, unknown>;

  const stub = await startStub((r) => {
    const s = ref.s!;
    if (r.headers["x-client-id"] !== s.clientId || r.headers["x-client-secret"] !== s.clientSecret)
      return { status: 401, body: { type: "authentication_error", code: "authentication_failed" } };
    if (r.headers["x-api-version"] !== "2024-01-01") return refuse(400, "api_version_invalid");

    if (r.path === "/beneficiary" && r.method === "POST") {
      const b = r.json<Record<string, unknown>>();
      const id = String(b["beneficiary_id"] ?? "");
      const i = instrument(b);
      if (!/^[A-Za-z0-9_|.]{1,50}$/.test(id)) return refuse(400, "beneficiary_id_invalid");
      if (!/^[A-Za-z ]{1,100}$/.test(String(b["beneficiary_name"] ?? "")))
        return refuse(400, "beneficiary_name_invalid");
      if (beneficiaries.has(id)) return refuse(409, "beneficiary_id_already_exists");
      for (const x of beneficiaries.values())
        if (
          i["bank_account_number"] !== undefined &&
          instrument(x)["bank_account_number"] === i["bank_account_number"] &&
          instrument(x)["bank_ifsc"] === i["bank_ifsc"]
        )
          return refuse(409, "beneficiary_already_exists");
      const made = { ...b, beneficiary_status: verified };
      beneficiaries.set(id, made);
      return { status: 201, body: made };
    }
    if (r.path === "/beneficiary" && r.method === "GET") {
      for (const x of beneficiaries.values())
        if (
          instrument(x)["bank_account_number"] === r.query.get("bank_account_number") &&
          instrument(x)["bank_ifsc"] === r.query.get("bank_ifsc")
        )
          return { status: 200, body: x };
      return refuse(404, "beneficiary_not_found");
    }
    if (r.path === "/transfers" && r.method === "GET") {
      const id = r.query.get("transfer_id") ?? "";
      const t = forgotten.has(id) ? undefined : transfers.get(id);
      return t ? { status: 200, body: t } : refuse(404, "transfer_id_not_found");
    }
    if (r.path === "/transfers" && r.method === "POST") {
      if (refusal) {
        const no = refusal;
        refusal = undefined;
        return no;
      }
      const b = r.json<Record<string, unknown>>();
      const id = String(b["transfer_id"] ?? "");
      if (!/^[A-Za-z0-9_]{1,40}$/.test(id)) return refuse(400, "transfer_id_invalid");
      if (typeof b["transfer_amount"] !== "number" || b["transfer_amount"] < 1)
        return refuse(400, "transfer_amount_invalid");
      if (!["imps", "neft", "rtgs", "upi", "banktransfer"].includes(String(b["transfer_mode"])))
        return refuse(400, "transfer_mode_invalid");
      const to = (b["beneficiary_details"] ?? {}) as Record<string, unknown>;
      if (!beneficiaries.has(String(to["beneficiary_id"])))
        return refuse(404, "beneficiary_not_found");
      if (transfers.has(id))
        return {
          status: 200,
          body: { transfer_id: id, status: "REJECTED", status_code: "DUPLICATE_TRANSFER" },
        };
      const t = {
        transfer_id: id,
        cf_transfer_id: String(++seq),
        status: "RECEIVED",
        status_code: "RECEIVED",
        beneficiary_details: { beneficiary_id: to["beneficiary_id"] },
        transfer_amount: b["transfer_amount"],
        transfer_mode: "BANK",
        fundsource_id: b["fundsource_id"],
      };
      transfers.set(id, t);
      if (hiding) {
        hiding.id = id;
        hiding = undefined;
        forgotten.add(id);
      }
      const other = answer;
      answer = undefined;
      return other ?? { status: 200, body: t };
    }
    return { status: 404, body: { code: "not_found" } };
  });

  ref.s = Object.assign(stub, {
    clientId: stubCredential(),
    clientSecret: stubCredential(),
    fundSourceId: "STUB_FUNDS_1",
    setTransfer(id: string, state: Record<string, unknown>) {
      const t = transfers.get(id);
      if (!t) throw new Error("unknown transfer");
      transfers.set(id, { ...t, ...state });
    },
    transfers: () => [...transfers.values()],
    answerNextTransfer(r: StubReply) {
      answer = r;
    },
    refuseNextTransfer(r: StubReply) {
      refusal = r;
    },
    forget(id: string) {
      forgotten.add(id);
    },
    hideNext() {
      const h: { id?: string } = {};
      hiding = h;
      return () => {
        if (h.id) forgotten.delete(h.id);
      };
    },
    beneficiaryStatus(x: string) {
      verified = x;
    },
    notice(type: string, data: unknown) {
      const body = Buffer.from(JSON.stringify({ data, event_time: "2026-12-30T10:00:00", type }));
      const at = String(Math.floor(Date.now() / 1000));
      const key = new SecretKey(
        "cashfree-payouts-stub",
        "hmac-sha-256",
        Buffer.from(ref.s!.clientSecret),
      );
      const mac = hmacSha256(key, Buffer.concat([Buffer.from(at), body]));
      return {
        body,
        headers: {
          "x-webhook-timestamp": at,
          "x-webhook-signature": Buffer.from(mac).toString("base64"),
        },
      };
    },
  });
  return ref.s;
}
