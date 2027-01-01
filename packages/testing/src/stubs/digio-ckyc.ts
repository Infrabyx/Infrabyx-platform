// Digio CKYC stub (R1-D-776), with the paths, fields and modes of Digio's published "CKYC 2.0 Migration
// Guide & API Documentation" and no others. Where that document is silent (a search that finds nobody, a
// wrong code), the stub answers the documented 400. Proves the adapter's logic only. Test persons only.
import { randomBytes, toHex } from "@infrabyx/crypto";
import { stubCredential, startStub, type StubRequest, type VendorStub } from "./http.js";

export interface DigioCkycStub extends VendorStub {
  clientId: string;
  clientSecret: string;
  pan: string;
  ckycNumber: string;
  dob: string;
  otp: string;
  photo: Buffer;
  /** What the next search finds, in the vendor's own form. */
  searchOnce(rows: unknown[]): void;
  /** Fields over the next answer of a begun download. */
  startOnce(over: Record<string, unknown>): void;
  /** Fields over the next record. */
  recordOnce(over: Record<string, unknown>): void;
}

// Never twelve digits in a row: the contract reads such a run as an Aadhaar number, and one id in
// about 280 would have ended in one by chance.
const uuid = () => {
  const h = `${toHex(randomBytes(16)).slice(0, 31)}f`;
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join("-");
};

export async function startDigioCkycStub(): Promise<DigioCkycStub> {
  const ref: { s?: DigioCkycStub } = {};
  const begun = new Map<string, { customer: string; mode: string }>();
  let rows: unknown[] | undefined;
  let start: Record<string, unknown> = {};
  let record: Record<string, unknown> = {};
  const once = <T>(v: T, clear: () => void): T => {
    clear();
    return v;
  };
  const bad = (message: string) => ({ status: 400, body: { success: false, message } });

  const search = (r: StubRequest) => {
    const s = ref.s!;
    const b = r.json<{
      customer_id?: string;
      id_values?: { id_no?: string; id_type?: string }[];
    }>();
    const [id] = b.id_values ?? [];
    if (!b.customer_id || !id?.id_no || !id.id_type) return bad("id_values is missing");
    const mine =
      (id.id_type === "PAN" && id.id_no === s.pan) ||
      (id.id_type === "CKYC_NO" && id.id_no === s.ckycNumber);
    const list = rows ?? [
      {
        ckyc_reference_id: s.ckycNumber,
        name: "ASHA RAO",
        kyc_date: "02-01-2024",
        updated_date: "05-03-2025",
      },
    ];
    if (!rows && !mine) return bad("No record");
    return {
      status: 200,
      body: {
        success: true,
        error_message: null,
        search_response: list[0] ?? null,
        search_results: once(list, () => (rows = undefined)),
        id_type: id.id_type,
        search_key: uuid(),
      },
    };
  };

  const initiate = (r: StubRequest) => {
    const s = ref.s!;
    const b = r.json<{
      customer_id?: string;
      ckyc_id?: string;
      consent_type?: string;
      auth_values?: { auth_factor_type?: string; auth_factor_value?: string }[];
    }>();
    if (!b.customer_id || b.ckyc_id !== s.ckycNumber) return bad("Invalid CKYC ID");
    const mode = b.consent_type ?? "OTP";
    const factor = b.auth_values?.find((f) => f.auth_factor_type === "DOB")?.auth_factor_value;
    if (mode !== "OTP" && factor !== s.dob.split("-").reverse().join("-"))
      return bad("Auth factor does not match");
    const id = uuid();
    begun.set(id, { customer: b.customer_id, mode });
    return {
      status: 200,
      body: {
        success: true,
        message: "ok",
        transaction_id: uuid(),
        request_id: id,
        mode,
        consent_check: false,
        has_mobile_number: true,
        has_email_address: true,
        ...(mode === "OTP" ? { mobile: "******3210", email: "a***@example.test" } : {}),
        ...once(start, () => (start = {})),
      },
    };
  };

  const download = (r: StubRequest) => {
    const s = ref.s!;
    const b = r.json<{
      customer_id?: string;
      request_id?: string;
      otp?: string;
      base64_file?: string;
      b64_photo?: string;
    }>();
    const d = begun.get(b.request_id ?? "");
    if (!d || d.customer !== b.customer_id) return bad("Invalid request");
    if (d.mode === "OTP" && b.otp === undefined && record.held !== true)
      return { status: 200, body: { success: true, download_response: null, message: "OTP sent" } };
    const proof = {
      OTP: b.otp === s.otp || record.held,
      PHYSICAL: b.base64_file,
      FACEAUTH: b.b64_photo,
    };
    if (!proof[d.mode as keyof typeof proof]) return bad("Consent is not valid");
    const { held: _h, ...over } = once(record, () => (record = {}));
    return {
      status: 200,
      body: {
        ckyc_no: s.ckycNumber,
        personal_details: { full_name: "ASHA RAO", dob: "01-01-1990" },
        id_details: [{ type: "PAN", id_no: s.pan }],
        image_details: [
          {
            reference_id: "1",
            type: "PHOTO",
            image_file_name: "photo.jpg",
            data: `data:image/jpeg;base64,${s.photo.toString("base64")}`,
            extension: "jpg",
          },
        ],
        ocr_result: null,
        ...over,
      },
    };
  };

  const base = "/digio-ckyc/v4/client/kyc/ckyc";
  const routes: Record<string, (r: StubRequest) => { status: number; body?: unknown }> = {
    [`${base}/search`]: search,
    [`${base}/download/initiate`]: initiate,
    [`${base}/download`]: download,
  };
  const stub = await startStub((r) => {
    const s = ref.s!;
    const key = Buffer.from(`${s.clientId}:${s.clientSecret}`).toString("base64");
    if (r.headers["authorization"] !== `Basic ${key}`)
      return { status: 401, body: { message: "Unauthorized" } };
    const route = r.method === "POST" ? routes[r.path] : undefined;
    return route ? route(r) : { status: 404 };
  });
  ref.s = Object.assign(stub, {
    clientId: `ck-${stubCredential().slice(0, 12)}`,
    clientSecret: stubCredential(),
    pan: "AAAPZ1234C",
    ckycNumber: "10000000000001",
    dob: "1990-01-01",
    otp: "246810",
    photo: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("ckyc-stub-photo")]),
    searchOnce: (x: unknown[]) => {
      rows = x;
    },
    startOnce: (x: Record<string, unknown>) => {
      start = x;
    },
    recordOnce: (x: Record<string, unknown>) => {
      record = x;
    },
  });
  return ref.s;
}
