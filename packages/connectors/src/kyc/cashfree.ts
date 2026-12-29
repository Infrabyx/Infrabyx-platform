// KYC adapter `cashfree-kyc` (owner order of 29 Dec 2026, group C; R1-D-758): a second source for the
// check of a PAN, for a face match and for photo liveness, so that none of them hangs on one vendor.
// Cashfree's Verification Suite over the egress client; its SDK is read, not installed. India (IN).
// Off behind `int.kyc.cashfree.enabled` (default false) and `unproven` until its sandbox leg runs.
//
// Vendor facts are from Cashfree's own published SDK `cashfree-verification` 4.0.1 (npm, made from its
// OpenAPI document; read on 29 Dec 2026), and nothing else:
// - hosts `api.cashfree.com` and `sandbox.cashfree.com`, both under `/verification`; headers
//   `x-client-id`, `x-client-secret`, `x-api-version` (`2024-12-01` in the SDK's README);
// - `POST /pan` `{ pan, name }`, answered `{ reference_id, valid, registered_name, … }`; "Invalid PAN"
//   is a 200 with `valid: false`;
// - `POST /face-match`, a form with `verification_id`, `first_image`, `second_image` (JPEG or PNG, 10 MB
//   for both), answered `{ ref_id, face_match_score }`, on the scale of its threshold, 0 to 1;
// - `POST /face-liveness`, a form with `verification_id` and `image`, answered `{ reference_id, status,
//   liveness, liveness_score }`, a score from 0 to 1; `status` is `SUCCESS`, `REAL_FACE_NOT_DETECTED`,
//   `MULTIPLE_FACES_DETECTED` or `FACE_NOT_DETECTED`.
//
// What the SDK does not say is not guessed: the values of `name_match_result` and of
// `aadhaar_seeding_status` and the scale of `name_match_score` are not there. So the platform compares
// the registered name itself, and `aadhaarSeeded` is absent. `/pan` takes no date of birth, so
// `dobMatch` is absent too. Everything else that the vendor sends back (a father's name, an age, a
// gender) is dropped here. Cashfree takes calls from listed addresses only; the signature that it
// offers in place of the list is not built.
import { PortError } from "@infrabyx/contracts/errors";
import {
  FaceMatch,
  LivenessCheck,
  PanCheck,
  type AdapterDescriptor,
  type KycFileRef,
  type KycPort,
  type LivenessMode,
  type PanResult,
  type PortCall,
  type PortHealth,
  type ScoreResult,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { newId, sha256Hex } from "@infrabyx/crypto";
import { createEgress } from "../core/http.js";
import { vendorError } from "../messaging/common.js";
import { bankNameMatch } from "./bank-account.js";
import {
  keyedScoreCheck,
  livenessMode,
  MemoryKycScoreCheckStore,
  scoreOnScale,
  scoreThreshold,
  type KycScoreCheckStore,
} from "./score-checks.js";

const KYC = "KYC";
const ADAPTER = "cashfree-kyc";
const HOSTS = { production: "api.cashfree.com", sandbox: "sandbox.cashfree.com" } as const;
/** The version of the interface that this adapter was written for. */
export const CASHFREE_KYC_API_VERSION = "2024-12-01";
/** One photo without a gesture is a passive check. */
export const CASHFREE_LIVENESS_MODES: readonly LivenessMode[] = ["passive"];
/** Cashfree's limit for the images of one call. */
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const NOT_LIVE = new Set([
  "REAL_FACE_NOT_DETECTED",
  "MULTIPLE_FACES_DETECTED",
  "FACE_NOT_DETECTED",
]);

const UNSUPPORTED = [
  "verifyAadhaarOffline",
  "startDigilocker",
  "digilockerPull",
  "digilockerAttributes",
  "aadhaarOtpRequest",
  "aadhaarOtpVerify",
  "ckycSearch",
  "ckycDownload",
  "startVcip",
  "vcipStatus",
  "launchVcip",
  "bankAccountVerify",
  "ovdOcr",
  "amlScreen",
  "verifyWebhook",
  "handleWebhook",
] as const;

export interface CashfreeKycOptions {
  storage: StoragePort;
  /** `int.kyc.cashfree.enabled`, read on every call. */
  enabled: () => Promise<boolean> | boolean;
  /** `secrets/<env>/kyc/cashfree/client_id` and `client_secret`. */
  clientId: () => Promise<string> | string;
  clientSecret: () => Promise<string> | string;
  /** `sandbox` takes Cashfree's test data only. */
  environment?: keyof typeof HOSTS;
  /** The tenant's pass marks, from 0 to 1; 0.8 each by default. */
  faceMatchThreshold?: number;
  livenessThreshold?: number;
  /** `PgKycScoreCheckStore` in production, so that a retry gets the first answer. */
  scoreChecks?: KycScoreCheckStore;
  currentTenant?: () => string | undefined;
  /** Tests only: the stub. */
  baseUrl?: string;
  allowLoopbackHttp?: boolean;
  now?: () => Date;
}

const refused = (detail: string, reason: string): PortError =>
  new PortError("IPB-PORT-001", KYC, {
    adapter: ADAPTER,
    detail,
    meta: { reason, definite: true },
  });

const refOf = (v: unknown): string => {
  if (typeof v === "number" || typeof v === "string") return String(v).slice(0, 100);
  throw vendorError(KYC, ADAPTER, 502, "an answer without its reference");
};

/** The answer of `POST /pan`. The platform compares the names; the vendor's own scale is not published. */
export function mapCashfreePan(
  json: unknown,
  asked: string,
): Pick<PanResult, "status" | "nameMatch"> {
  const r = json as { valid?: unknown; registered_name?: unknown } | undefined;
  if (typeof r?.valid !== "boolean")
    throw vendorError(KYC, ADAPTER, 502, "a PAN answer without `valid`");
  if (!r.valid) return { status: "invalid", nameMatch: "mismatch" };
  return {
    status: "valid",
    nameMatch:
      typeof r.registered_name === "string" && r.registered_name.trim() !== ""
        ? bankNameMatch(asked, r.registered_name)
        : "mismatch",
  };
}

/** The score of one photo: 0 where the vendor saw no living face, whatever score came with it. */
export function mapCashfreeLiveness(json: unknown): number {
  const r = json as { status?: unknown; liveness?: unknown; liveness_score?: unknown } | undefined;
  if (typeof r?.status === "string" && NOT_LIVE.has(r.status)) return 0;
  if (r?.status !== "SUCCESS" || typeof r.liveness !== "boolean" || r.liveness_score === undefined)
    throw vendorError(KYC, ADAPTER, 502, "a liveness answer without its status or score");
  const score = scoreOnScale(ADAPTER, "liveness_score", r.liveness_score, 1);
  return r.liveness ? score : 0;
}

function imageType(b: Uint8Array): "image/jpeg" | "image/png" | undefined {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  return undefined;
}

export class CashfreeKyc implements KycPort {
  readonly descriptor: AdapterDescriptor = {
    port: KYC,
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "REGULATED",
    capabilities: Object.fromEntries(UNSUPPORTED.map((m) => [m, "unsupported"])),
  };
  private readonly egress;
  private readonly base: string;
  private readonly now: () => Date;
  private readonly scoreChecks: KycScoreCheckStore;
  private readonly livenessThreshold: number;
  private readonly faceMatchThreshold: number;

  constructor(private readonly o: CashfreeKycOptions) {
    this.livenessThreshold = scoreThreshold(ADAPTER, o.livenessThreshold, 0.8);
    this.faceMatchThreshold = scoreThreshold(ADAPTER, o.faceMatchThreshold, 0.8);
    this.now = o.now ?? (() => new Date());
    this.scoreChecks = o.scoreChecks ?? new MemoryKycScoreCheckStore({ now: () => this.now() });
    const host = HOSTS[o.environment ?? "production"];
    this.base = (o.baseUrl ?? `https://${host}/verification`).replace(/\/$/, "");
    this.egress = createEgress({
      port: KYC,
      adapter: ADAPTER,
      allow: [host],
      // Each call is a paid check with an id of its own: a lost answer is asked again by the caller.
      retries: 0,
      maxBytes: 1024 * 1024,
      ...(o.allowLoopbackHttp ? { allowLoopbackHttp: true } : {}),
    });
  }

  private async guard(): Promise<void> {
    if (!(await this.o.enabled()))
      throw refused(
        "the Cashfree KYC adapter is off (int.kyc.cashfree.enabled)",
        "adapter_disabled",
      );
  }

  private evidence(vendorRef: string, check: string) {
    return {
      vendorRef,
      adapter: ADAPTER,
      // Cashfree names no model: the version of its interface says what answered.
      modelVersion: `${check}-${CASHFREE_KYC_API_VERSION}`,
      checkedAt: this.now().toISOString(),
    };
  }

  private async post(path: string, body: string | FormData): Promise<Record<string, unknown>> {
    const res = await this.egress(`${this.base}${path}`, {
      method: "POST",
      headers: await this.headers(typeof body === "string"),
      body,
    });
    if (res.status === 400) throw refused("Cashfree refused the request", "invalid_request");
    // 401 a wrong key, 403 an address that is not listed, 422 no balance left: ours to repair.
    if (res.status !== 200) throw vendorError(KYC, ADAPTER, res.status, "Cashfree verification");
    const json: unknown = res.json();
    if (typeof json !== "object" || json === null || Array.isArray(json))
      throw vendorError(KYC, ADAPTER, 502, "Cashfree verification without an answer");
    return json as Record<string, unknown>;
  }

  private async headers(json: boolean): Promise<Record<string, string>> {
    return {
      "x-client-id": await this.o.clientId(),
      "x-client-secret": await this.o.clientSecret(),
      "x-api-version": CASHFREE_KYC_API_VERSION,
      accept: "application/json",
      // A form names its own type with its boundary.
      ...(json ? { "content-type": "application/json" } : {}),
    };
  }

  /** A form with an id of our own and the images, each read from STORAGE and compared with its hash. */
  private async form(files: Record<string, KycFileRef>): Promise<FormData> {
    const f = new FormData();
    f.set("verification_id", newId("kyt"));
    let total = 0;
    for (const [field, ref] of Object.entries(files)) {
      const { body } = await this.o.storage.get(ref.storageKey);
      if (sha256Hex(body) !== ref.sha256)
        throw refused("the stored file does not match its SHA-256", "hash_mismatch");
      const type = imageType(body);
      total += body.length;
      if (!type || total > IMAGE_MAX_BYTES)
        throw refused("Cashfree takes JPEG and PNG images, 10 MB for one call", "file_unsupported");
      f.set(
        field,
        new Blob([new Uint8Array(body)], { type }),
        `${field}.${type === "image/png" ? "png" : "jpg"}`,
      );
    }
    return f;
  }

  private tenant(call?: PortCall): string {
    const t = call?.tenantId ?? this.o.currentTenant?.();
    if (!t) throw refused("a keyed KYC check needs a tenant", "no_tenant");
    return t;
  }

  async verifyPan(raw: Parameters<KycPort["verifyPan"]>[0]): Promise<PanResult> {
    const r = PanCheck.parse(raw);
    await this.guard();
    const json = await this.post("/pan", JSON.stringify({ pan: r.pan, name: r.name }));
    return { ...this.evidence(refOf(json.reference_id), "pan"), ...mapCashfreePan(json, r.name) };
  }

  async faceMatch(raw: Parameters<KycPort["faceMatch"]>[0], call?: PortCall): Promise<ScoreResult> {
    const r = FaceMatch.parse(raw);
    await this.guard();
    const threshold = this.faceMatchThreshold;
    return keyedScoreCheck({
      store: this.scoreChecks,
      request:
        call?.idempotencyKey === undefined
          ? undefined
          : {
              tenantId: this.tenant(call),
              adapter: ADAPTER,
              method: "face_match",
              idempotencyKey: call.idempotencyKey,
              files: [r.a, r.b],
            },
      check: async () => {
        const json = await this.post(
          "/face-match",
          await this.form({ first_image: r.a, second_image: r.b }),
        );
        if (json.face_match_score === undefined || json.face_match_score === null)
          throw vendorError(KYC, ADAPTER, 502, "a face match without its score");
        const score = scoreOnScale(ADAPTER, "face_match_score", json.face_match_score, 1);
        return {
          ...this.evidence(refOf(json.ref_id), "face-match"),
          score,
          passed: score >= threshold,
          threshold,
        };
      },
    });
  }

  /** Each photo is a check of its own; the session gets the score of the weakest one. */
  async livenessCheck(
    raw: Parameters<KycPort["livenessCheck"]>[0],
    call?: PortCall,
  ): Promise<ScoreResult> {
    const r = LivenessCheck.parse(raw);
    const mode = livenessMode(ADAPTER, r.mode, {
      honoured: CASHFREE_LIVENESS_MODES,
      configured: "passive",
    });
    await this.guard();
    const threshold = this.livenessThreshold;
    return keyedScoreCheck({
      store: this.scoreChecks,
      request:
        call?.idempotencyKey === undefined
          ? undefined
          : {
              tenantId: this.tenant(call),
              adapter: ADAPTER,
              method: "liveness",
              idempotencyKey: call.idempotencyKey,
              files: r.frames,
              mode,
            },
      check: async () => {
        let min = 1;
        let ref = "";
        // Every photo is read and compared before the first one is paid for.
        const forms: FormData[] = [];
        for (const image of r.frames) forms.push(await this.form({ image }));
        for (const form of forms) {
          const json = await this.post("/face-liveness", form);
          const score = mapCashfreeLiveness(json);
          if (score <= min) {
            min = score;
            ref = refOf(json.reference_id);
          }
        }
        return {
          ...this.evidence(ref, "face-liveness"),
          score: min,
          passed: min >= threshold,
          threshold,
          mode,
        };
      },
    });
  }

  async health(): Promise<PortHealth> {
    const started = performance.now();
    let status: PortHealth["status"] = "down";
    try {
      // Without credentials Cashfree answers 400 too, so they are looked at first.
      if ((await this.o.enabled()) && (await this.o.clientId()) && (await this.o.clientSecret())) {
        // Without a PAN nothing is checked: 400 shows that the key and the route are right.
        const res = await this.egress(`${this.base}/pan`, {
          method: "POST",
          headers: await this.headers(true),
          body: "{}",
        });
        if (res.status === 400) status = "up";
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

  private async unsupported(method: string): Promise<never> {
    throw refused(`${ADAPTER} does not provide ${method}`, "unsupported");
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
  ckycSearch(): Promise<never> {
    return this.unsupported("ckycSearch");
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
