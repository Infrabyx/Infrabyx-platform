// KYC adapter `digio-ckyc` (owner order of 29 Dec 2026, group C; R1-D-776): search and download at the
// Central KYC Records Registry under its version 2.0, through Digio's CKYC service. Off behind
// `int.kyc.digio_ckyc.enabled` (default false) and `unproven` until a test entity has tried it.
//
// It is an adapter of its own beside `digio-kyc`, because it calls another place with other keys: Digio
// gives this service as a container that runs on the reporting entity's own server and holds the
// entity's certificates for the registry. So the address and the credentials belong to the tenant, and
// the hosts that they may name are fixed where the product is built (`hosts`).
//
// Vendor facts are from "CKYC 2.0 Migration Guide & API Documentation", which Digio publishes (read on
// 30 Dec 2026), and nothing else:
// - HTTP Basic with the client id and secret that the container's own page issues;
// - `POST /digio-ckyc/v4/client/kyc/ckyc/search` `{ customer_id, customer_type, id_values: [{ id_no,
//   id_type }] }`, answered `{ success, search_response, search_results: [{ ckyc_reference_id, name,
//   updated_date, … }], search_key }`;
// - `POST …/ckyc/download/initiate` `{ customer_id, ckyc_id, customer_type, consent_type?, auth_values? }`,
//   answered `{ success, transaction_id, request_id, mode, consent_check, has_mobile_number,
//   has_email_address, mobile, email }`; `consent_check` true: the entity has the consent already;
// - `POST …/ckyc/download` `{ customer_id, request_id, otp?, otp_channel?, base64_file?, b64_photo?,
//   validate: "Y" }`, answered with `ckyc_no`, `personal_details`, `id_details`, `image_details`, … ;
// - dates are DD-MM-YYYY.
//
// Not published, so not guessed (docs/connections/ckyc.md has the questions): what the answer looks like
// when nobody is found; what a wrong code answers; how the factor RELATION is written, on which the
// document says two things. Every `success: false` is therefore a refusal and never "not found".
//
// The reading of the images that the service offers (`include_ocr`) is never asked: its answer holds the
// whole Aadhaar number. A number that comes back anyway is masked before anything is stored, and the
// vendor's own text never goes into an error.
import { findAadhaarLike } from "@infrabyx/contracts/aadhaar";
import type { AppEnv } from "@infrabyx/contracts/env";
import { PortError } from "@infrabyx/contracts/errors";
import {
  CkycDownloadFinish,
  CkycDownloadStart,
  CkycSearch,
  storageKey,
  type AdapterDescriptor,
  type CKYC_ID_TYPES,
  type CkycConsentMode,
  type CkycDownloadStarted,
  type CkycRecord,
  type CkycSearchResult,
  type FileScanPort,
  type KycFileRef,
  type KycPort,
  type PortCall,
  type PortHealth,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { newId, sha256Hex } from "@infrabyx/crypto";
import { createEgress, hostAllowed } from "../core/http.js";
import { warnWithoutScanner, writeScanned, type QuarantineRemoval } from "../core/scanned.js";
import { vendorError } from "../messaging/common.js";

const KYC = "KYC";
const ADAPTER = "digio-ckyc";
const PATH = "/digio-ckyc/v4/client/kyc/ckyc";
const REF = /^[A-Za-z0-9]{10,40}$/;

const UNSUPPORTED = [
  "verifyPan",
  "verifyAadhaarOffline",
  "startDigilocker",
  "digilockerPull",
  "digilockerAttributes",
  "aadhaarOtpRequest",
  "aadhaarOtpVerify",
  // One call with a date of birth: version 1.0 of the registry, which 2.0 ended.
  "ckycDownload",
  "startVcip",
  "vcipStatus",
  "launchVcip",
  "livenessCheck",
  "faceMatch",
  "bankAccountVerify",
  "ovdOcr",
  "amlScreen",
  "verifyWebhook",
  "handleWebhook",
] as const;

/** Where a tenant's CKYC container is and how it is called. */
export interface DigioCkycConnection {
  /** `https://<host>[:port]`, the host one of `hosts`. */
  baseUrl: string;
  clientId: string;
  clientSecret: string;
}

export interface DigioCkycOptions {
  storage: StoragePort;
  /** What the registry sends is stored only after it was scanned (IPB-02-44); without it nothing is. */
  scan: FileScanPort;
  /** Removes the quarantined copies once the clean ones were read back. */
  removal?: QuarantineRemoval;
  appEnv?: AppEnv;
  warn?: (message: string) => void;
  /** `int.kyc.digio_ckyc.enabled`, read on every call. */
  enabled: () => Promise<boolean> | boolean;
  /** The hosts that a connection may name, exactly. Fixed in the product, never by a tenant. */
  hosts: readonly string[];
  /** The tenant's own container; its secret comes from SECRETS. `undefined`: it has none. */
  connection: (
    tenantId: string,
  ) => Promise<DigioCkycConnection | undefined> | DigioCkycConnection | undefined;
  currentTenant?: () => string | undefined;
  /** Tests only: the stub. */
  allowLoopbackHttp?: boolean;
  now?: () => Date;
}

const ID_TYPES: Record<(typeof CKYC_ID_TYPES)[number], string> = {
  PAN: "PAN",
  PASSPORT: "PASSPORT",
  VOTER_ID: "VOTER_ID",
  DRIVING_LICENCE: "DRIVING_LICENSE",
  CKYC_NUMBER: "CKYC_NO",
};
const MODES: Record<CkycConsentMode, string> = {
  otp: "OTP",
  physical: "PHYSICAL",
  face: "FACEAUTH",
};

const refused = (detail: string, reason: string): PortError =>
  new PortError("IPB-PORT-001", KYC, {
    adapter: ADAPTER,
    detail,
    meta: { reason, definite: true },
  });

const text = (v: unknown, max = 200): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, max) : undefined;

/** `DD-MM-YYYY`, with or without a time, as an ISO date; undefined for anything else. */
const isoDay = (v: unknown): string | undefined => {
  const m = typeof v === "string" ? /^(\d{2})-(\d{2})-(\d{4})(?:$|[ T])/.exec(v) : null;
  if (!m) return undefined;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso) ? iso : undefined;
};
const vendorDay = (iso: string) => iso.split("-").reverse().join("-");

type Match = NonNullable<CkycSearchResult["matches"]>[number];

/** The answer of a search. Several records are listed and none is chosen. */
export function mapDigioCkycSearch(
  json: unknown,
): Pick<
  CkycSearchResult,
  "found" | "ckycNumber" | "referenceId" | "name" | "updatedAt" | "matches"
> {
  const r = json as { success?: unknown; search_response?: unknown; search_results?: unknown };
  if (r?.success !== true) {
    if (r?.success === false) throw refused("the CKYC search was refused", "registry_refused");
    throw vendorError(KYC, ADAPTER, 502, "a CKYC search without `success`");
  }
  const rows = Array.isArray(r.search_results) ? (r.search_results as unknown[]) : [];
  if (rows.length === 0 && r.search_response) rows.push(r.search_response);
  const found = new Map<string, Match>();
  for (const row of rows as Record<string, unknown>[]) {
    const ref = text(row?.ckyc_reference_id, 60);
    if (!ref || !REF.test(ref))
      throw vendorError(KYC, ADAPTER, 502, "a CKYC record without its reference");
    const name = text(row.name);
    const updatedAt = isoDay(row.updated_date);
    found.set(ref, {
      referenceId: ref,
      ...(name ? { name } : {}),
      ...(updatedAt ? { updatedAt } : {}),
    });
  }
  const list = [...found.values()];
  if (list.length === 0) return { found: false };
  if (list.length > 1) return { found: true, matches: list };
  const one = list[0]!;
  return {
    found: true,
    ...one,
    ...(/^[0-9]{14}$/.test(one.referenceId) ? { ckycNumber: one.referenceId } : {}),
  };
}

/** Every Aadhaar number or Virtual ID in a value of any depth, masked to its last four digits. */
export function maskAadhaarDeep(v: unknown): unknown {
  if (typeof v === "string" || typeof v === "number") {
    const s = String(v);
    const finds = findAadhaarLike(s);
    if (finds.length === 0) return v;
    let out = "";
    let at = 0;
    for (const f of finds) {
      out += s.slice(at, f.start) + f.masked;
      at = f.end;
    }
    return out + s.slice(at);
  }
  if (Array.isArray(v)) return v.map(maskAadhaarDeep);
  if (typeof v === "object" && v !== null)
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, maskAadhaarDeep(x)]));
  return v;
}

const TYPES: readonly [readonly number[], string, string][] = [
  [[0xff, 0xd8, 0xff], "jpg", "image/jpeg"],
  [[0x89, 0x50, 0x4e, 0x47], "png", "image/png"],
  [[0x25, 0x50, 0x44, 0x46], "pdf", "application/pdf"],
  [[0x49, 0x49, 0x2a, 0x00], "tif", "image/tiff"],
  [[0x4d, 0x4d, 0x00, 0x2a], "tif", "image/tiff"],
];
/** What the bytes are, by themselves: the name that came with them is not asked. */
const typeOf = (b: Uint8Array): [ext: string, contentType: string] => {
  const t = TYPES.find(([magic]) => magic.every((x, i) => b[i] === x));
  return t ? [t[1], t[2]] : ["bin", "application/octet-stream"];
};

export class DigioCkyc implements KycPort {
  readonly descriptor: AdapterDescriptor = {
    port: KYC,
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "REGULATED",
    capabilities: Object.fromEntries(UNSUPPORTED.map((m) => [m, "unsupported"])),
  };
  private readonly egress;
  private readonly now: () => Date;

  constructor(private readonly o: DigioCkycOptions) {
    this.now = o.now ?? (() => new Date());
    warnWithoutScanner({ port: KYC, adapter: ADAPTER, ...o });
    this.egress = createEgress({
      port: KYC,
      adapter: ADAPTER,
      allow: o.hosts,
      // Each call is paid, sends a code or uses one: the caller begins again, never this adapter.
      retries: 0,
      timeoutMs: 30_000,
      maxBytes: 24 * 1024 * 1024,
      ...(o.allowLoopbackHttp ? { allowLoopbackHttp: true } : {}),
    });
  }

  private async open(call?: PortCall): Promise<{ tenant: string; at: DigioCkycConnection }> {
    if (!(await this.o.enabled()))
      throw refused(
        "the Digio CKYC adapter is off (int.kyc.digio_ckyc.enabled)",
        "adapter_disabled",
      );
    const tenant = call?.tenantId ?? this.o.currentTenant?.();
    if (!tenant) throw refused("a CKYC call needs a tenant", "no_tenant");
    const at = await this.o.connection(tenant);
    if (!at?.baseUrl || !at.clientId || !at.clientSecret)
      throw refused("the tenant has no CKYC connection", "not_configured");
    return { tenant, at };
  }

  /** The container's address, checked before any secret goes to it. */
  private url(at: DigioCkycConnection, path: string): string {
    let u: URL | undefined;
    try {
      u = new URL(at.baseUrl);
    } catch {
      u = undefined;
    }
    const safe = u?.protocol === "https:" || this.o.allowLoopbackHttp;
    const bare = u && safe && !u.username && !u.password && !u.search && !u.hash;
    if (!u || !bare || !(hostAllowed(u.hostname, this.o.hosts) || this.o.allowLoopbackHttp))
      throw refused("the CKYC address is not on the product's list of hosts", "not_configured");
    return `${u.origin}${u.pathname.replace(/\/$/, "")}${PATH}${path}`;
  }

  /** One call. `refusal`: the reason for what the service does not take. */
  private async post(
    at: DigioCkycConnection,
    path: string,
    body: unknown,
    refusal: string,
  ): Promise<Record<string, unknown>> {
    const res = await this.egress(this.url(at, path), {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${at.clientId}:${at.clientSecret}`, "utf8").toString("base64")}`,
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if ([400, 404, 409, 422].includes(res.status))
      throw refused("Digio's CKYC service refused the call", refusal);
    if (res.status !== 200) throw vendorError(KYC, ADAPTER, res.status, "Digio CKYC");
    const json: unknown = res.json();
    if (typeof json !== "object" || json === null || Array.isArray(json))
      throw vendorError(KYC, ADAPTER, 502, "Digio CKYC without an answer");
    return json as Record<string, unknown>;
  }

  private evidence(vendorRef: string) {
    return {
      vendorRef,
      adapter: ADAPTER,
      modelVersion: "ckyc-2.0-v4",
      checkedAt: this.now().toISOString(),
    };
  }

  async ckycSearch(
    raw: Parameters<KycPort["ckycSearch"]>[0],
    call?: PortCall,
  ): Promise<CkycSearchResult> {
    const r = CkycSearch.parse(raw);
    const { at } = await this.open(call);
    const customer = newId("cky");
    const json = await this.post(
      at,
      "/search",
      {
        customer_id: customer,
        customer_type: "INDIVIDUAL",
        id_values: [{ id_no: r.idNumber, id_type: ID_TYPES[r.idType] }],
      },
      "invalid_request",
    );
    return {
      ...this.evidence(text(json.search_key, 100) ?? customer),
      ...mapDigioCkycSearch(json),
    };
  }

  async ckycDownloadStart(
    raw: Parameters<NonNullable<KycPort["ckycDownloadStart"]>>[0],
    call?: PortCall,
  ): Promise<CkycDownloadStarted> {
    const r = CkycDownloadStart.parse(raw);
    const { at } = await this.open(call);
    const customer = newId("cky");
    const json = await this.post(
      at,
      "/download/initiate",
      {
        customer_id: customer,
        ckyc_id: r.ckycRef,
        customer_type: "INDIVIDUAL",
        ...(r.mode ? { consent_type: MODES[r.mode] } : {}),
        ...(r.factors
          ? {
              auth_values: r.factors.map((f) =>
                "dob" in f
                  ? { auth_factor_type: "DOB", auth_factor_value: vendorDay(f.dob) }
                  : {
                      auth_factor_type: "BIRTHYEARPINCODE",
                      pincode: f.pincode,
                      year: f.birthYear,
                    },
              ),
            }
          : {}),
      },
      "registry_refused",
    );
    if (json.success !== true)
      throw refused("the registry did not begin the download", "registry_refused");
    const request = text(json.request_id, 100);
    if (!request || !/^[A-Za-z0-9-]{8,100}$/.test(request))
      throw vendorError(KYC, ADAPTER, 502, "a CKYC download without its request");
    const named = (Object.keys(MODES) as CkycConsentMode[]).find((m) => MODES[m] === json.mode);
    const held = json.consent_check === true;
    // Another way than the one asked would need another proof of the customer.
    if (r.mode && !held && named && named !== r.mode)
      throw refused("the registry does not take this way for the record", "consent_mode_refused");
    // Only a way that was really begun is named. An empty `mode` says that no code could be sent; and
    // PHYSICAL by itself, where none was asked, has not begun without the factors that it needs.
    const mode = held || named === "otp" || r.mode ? named : undefined;
    const mobile = text(json.mobile, 60);
    const email = text(json.email);
    const masked = (v?: string) => v?.includes("*");
    return {
      ...this.evidence(text(json.transaction_id, 100) ?? request),
      downloadRef: `${customer}.${request}`,
      ...(mode ? { mode } : {}),
      consentHeld: held,
      ...(mode === "otp" && !held
        ? {
            sentTo: {
              ...(masked(mobile) ? { mobile: mobile! } : {}),
              ...(masked(email) ? { email: email! } : {}),
            },
          }
        : {}),
    };
  }

  async ckycDownloadFinish(
    raw: Parameters<NonNullable<KycPort["ckycDownloadFinish"]>>[0],
    call?: PortCall,
  ): Promise<CkycRecord> {
    const r = CkycDownloadFinish.parse(raw);
    const { tenant, at } = await this.open(call);
    const ref = /^(cky_[0-9A-Z]{26})\.([A-Za-z0-9-]{8,100})$/.exec(r.downloadRef);
    if (!ref) throw refused("this download was not begun here", "unknown_download");
    const {
      image_details,
      ocr_result: _ocr,
      ...body
    } = await this.post(
      at,
      "/download",
      {
        customer_id: ref[1],
        request_id: ref[2],
        ...(r.otp ? { otp: r.otp } : {}),
        ...(r.otpChannel ? { otp_channel: r.otpChannel.toUpperCase() } : {}),
        ...(r.signedForm ? { base64_file: await this.file(r.signedForm) } : {}),
        ...(r.photo ? { b64_photo: await this.file(r.photo) } : {}),
        validate: "Y",
      },
      "consent_refused",
    );
    const ckycNumber = text(body.ckyc_no, 60);
    if (!ckycNumber) {
      // `success` without a record: a new code was sent, or the proof was not taken.
      if (typeof body.success === "boolean")
        throw refused("the registry gave no record for this proof", "consent_refused");
      throw vendorError(KYC, ADAPTER, 502, "a CKYC record without its number");
    }
    if (
      !REF.test(ckycNumber) ||
      typeof body.personal_details !== "object" ||
      !body.personal_details
    )
      throw vendorError(KYC, ADAPTER, 502, "a CKYC record without its fields");

    const images: KycFileRef[] = [];
    const listed: Record<string, unknown>[] = [];
    for (const i of (Array.isArray(image_details) ? image_details : []) as Record<
      string,
      unknown
    >[]) {
      const { data, ...about } = i ?? {};
      const bytes = Buffer.from(
        typeof data === "string" ? data.replace(/^data:[^,;]*(;base64)?,?/, "") : "",
        "base64",
      );
      // A picture that came without its content stays in the list, so that somebody sees it.
      const file = bytes.length > 0 ? await this.store(tenant, bytes, ...typeOf(bytes)) : undefined;
      if (file) images.push(file);
      listed.push({ ...(maskAadhaarDeep(about) as object), ...file });
    }
    // Only what the registry sent is masked: twelve digits in a file's hash are no Aadhaar number.
    const record = { ...(maskAadhaarDeep(body) as object), image_details: listed };
    return {
      ...this.evidence(ref[2]!),
      ckycNumber,
      record: await this.store(
        tenant,
        Buffer.from(JSON.stringify(record), "utf8"),
        "json",
        "application/json",
      ),
      images,
    };
  }

  /** A file of the product as base64, compared with its hash. */
  private async file(ref: KycFileRef): Promise<string> {
    const { body } = await this.o.storage.get(ref.storageKey);
    if (sha256Hex(body) !== ref.sha256)
      throw refused("the stored file does not match its SHA-256", "hash_mismatch");
    return Buffer.from(body).toString("base64");
  }

  private async store(
    tenant: string,
    bytes: Uint8Array,
    ext: string,
    contentType: string,
  ): Promise<KycFileRef> {
    const f = await writeScanned(
      {
        port: KYC,
        adapter: ADAPTER,
        storage: this.o.storage,
        scan: this.o.scan,
        removal: this.o.removal,
      },
      {
        key: storageKey(tenant, "kyc", newId("kyc").slice(4), ext),
        bytes,
        contentType,
        bucketClass: "REGULATED",
      },
    );
    return { storageKey: f.storageKey, sha256: f.sha256 };
  }

  /** Whether it is on and set up. Digio names no call that costs nothing, so none is made. */
  async health(): Promise<PortHealth> {
    const status: PortHealth["status"] = await this.open()
      .then(({ at }) => this.url(at, ""))
      .then(
        () => "up" as const,
        () => "down" as const,
      );
    return {
      status,
      latency_ms: 0,
      checked_at: this.now().toISOString(),
      detail: { probed: false },
    };
  }

  private async unsupported(method: string): Promise<never> {
    throw refused(`${ADAPTER} does not provide ${method}`, "unsupported");
  }
  verifyPan(): Promise<never> {
    return this.unsupported("verifyPan");
  }
  verifyAadhaarOffline(): Promise<never> {
    return this.unsupported("verifyAadhaarOffline");
  }
  startDigilocker(): Promise<never> {
    return this.unsupported("startDigilocker");
  }
  digilockerPull(): Promise<never> {
    return this.unsupported("digilockerPull");
  }
  digilockerAttributes(): Promise<never> {
    return this.unsupported("digilockerAttributes");
  }
  aadhaarOtpRequest(): Promise<never> {
    return this.unsupported("aadhaarOtpRequest");
  }
  aadhaarOtpVerify(): Promise<never> {
    return this.unsupported("aadhaarOtpVerify");
  }
  ckycDownload(): Promise<never> {
    return this.unsupported("ckycDownload");
  }
  startVcip(): Promise<never> {
    return this.unsupported("startVcip");
  }
  vcipStatus(): Promise<never> {
    return this.unsupported("vcipStatus");
  }
  launchVcip(): Promise<never> {
    return this.unsupported("launchVcip");
  }
  livenessCheck(): Promise<never> {
    return this.unsupported("livenessCheck");
  }
  faceMatch(): Promise<never> {
    return this.unsupported("faceMatch");
  }
  bankAccountVerify(): Promise<never> {
    return this.unsupported("bankAccountVerify");
  }
  ovdOcr(): Promise<never> {
    return this.unsupported("ovdOcr");
  }
  amlScreen(): Promise<never> {
    return this.unsupported("amlScreen");
  }
  verifyWebhook(): Promise<never> {
    return this.unsupported("verifyWebhook");
  }
  handleWebhook(): Promise<never> {
    return this.unsupported("handleWebhook");
  }
}
