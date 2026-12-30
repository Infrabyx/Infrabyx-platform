// The services that a product takes from a vendor, and the vendors for each (owner order of 29 Dec
// 2026, group C; R1-D-760). One list for the choice in the settings (`int.connections.<service>`), the
// "Connections" page, the swap test and docs/connections/README.md. A service that one adapter alone
// can give is here as well: the page then shows that there is no second way.
//
// Not here: what holds the product's own data or its keys (database, storage, KMS, secrets, identity,
// workflow, search). Leaving those is a move with a plan (docs/exit/EXIT_RUNBOOK.md), not a choice on a
// page. AI models have settings of their own (`ai.routing.*`).
import type { PortName } from "@infrabyx/contracts/ports";

export interface ConnectionVendor {
  /** The adapter's name, as in its descriptor and in sandbox-status.json. */
  adapter: string;
  /** The vendor's own name. */
  name: string;
  /** The platform's switch for it. Without one the vendor is on where the product has built it. */
  enabledBy?: string;
}

export interface ConnectionService {
  /** The last part of `int.connections.<service>`. */
  service: string;
  port: PortName;
  /** The methods of the port that belong to it, where a vendor may give only some. */
  methods?: readonly string[];
  /**
   * The platform's own setting for this service, where it has one. It counts while a tenant has chosen
   * nothing, so that the choice changes nothing by being there.
   */
  provider?: string;
  /** Without a `provider` this order counts while a tenant has chosen nothing. */
  vendors: readonly ConnectionVendor[];
}

const DIGIO = { adapter: "digio-kyc", name: "Digio", enabledBy: "int.kyc.digio.enabled" };
const IDFY = { adapter: "idfy-kyc", name: "IDfy", enabledBy: "int.kyc.idfy.enabled" };
const CASHFREE = {
  adapter: "cashfree-kyc",
  name: "Cashfree Payments",
  enabledBy: "int.kyc.cashfree.enabled",
};

export const CONNECTIONS: readonly ConnectionService[] = [
  {
    service: "kyc_pan",
    port: "KYC",
    methods: ["verifyPan"],
    vendors: [IDFY, CASHFREE],
  },
  {
    service: "kyc_face_match",
    port: "KYC",
    methods: ["faceMatch"],
    vendors: [IDFY, CASHFREE],
  },
  {
    service: "kyc_liveness",
    port: "KYC",
    methods: ["livenessCheck"],
    vendors: [IDFY, CASHFREE],
  },
  {
    service: "kyc_aadhaar_offline",
    port: "KYC",
    methods: ["verifyAadhaarOffline"],
    vendors: [DIGIO],
  },
  {
    service: "kyc_digilocker",
    port: "KYC",
    methods: ["startDigilocker", "digilockerPull", "digilockerAttributes"],
    vendors: [DIGIO],
  },
  {
    service: "kyc_aadhaar_otp",
    port: "KYC",
    methods: ["aadhaarOtpRequest", "aadhaarOtpVerify"],
    vendors: [DIGIO, IDFY],
  },
  {
    service: "kyc_bank_account",
    port: "KYC",
    methods: ["bankAccountVerify"],
    vendors: [DIGIO, IDFY],
  },
  {
    service: "kyc_ckyc",
    port: "KYC",
    methods: ["ckycSearch", "ckycDownloadStart", "ckycDownloadFinish"],
    vendors: [{ adapter: "digio-ckyc", name: "Digio", enabledBy: "int.kyc.digio_ckyc.enabled" }],
  },
  {
    service: "credit_bureau",
    port: "BUREAU",
    vendors: [
      { adapter: "cibil", name: "TransUnion CIBIL", enabledBy: "int.bureau.cibil.enabled" },
      { adapter: "experian", name: "Experian", enabledBy: "int.bureau.experian.enabled" },
      { adapter: "equifax", name: "Equifax", enabledBy: "int.bureau.equifax.enabled" },
      { adapter: "crif", name: "CRIF High Mark", enabledBy: "int.bureau.crif.enabled" },
    ],
  },
  {
    service: "account_aggregator",
    port: "AA_FIU",
    vendors: [
      { adapter: "setu-aa", name: "Setu", enabledBy: "int.aa_fiu.setu.enabled" },
      { adapter: "cashfree-aa", name: "Cashfree", enabledBy: "int.aa_fiu.cashfree.enabled" },
    ],
  },
  {
    service: "statement_analysis",
    port: "STATEMENT_ANALYSIS",
    vendors: [
      {
        adapter: "platform-statement",
        name: "Infrabyx",
        enabledBy: "int.statement_analysis.platform.enabled",
      },
      {
        adapter: "http-statement",
        name: "Statement analyser over HTTP",
        enabledBy: "int.statement_analysis.http.enabled",
      },
    ],
  },
  {
    service: "payments",
    port: "PAYMENTS",
    vendors: [
      { adapter: "razorpay", name: "Razorpay" },
      { adapter: "cashfree", name: "Cashfree Payments" },
    ],
  },
  {
    service: "esign",
    port: "ESIGN",
    provider: "int.esign.provider",
    vendors: [
      { adapter: "leegality", name: "Leegality" },
      { adapter: "digio", name: "Digio" },
      { adapter: "nsdl-esign", name: "NSDL e-Gov", enabledBy: "int.esign.nsdl.enabled" },
    ],
  },
  {
    service: "estamp",
    port: "ESTAMP",
    vendors: [
      { adapter: "nesl-dde", name: "NeSL", enabledBy: "int.estamp.nesl_dde.enabled" },
      { adapter: "shcil-estamp", name: "SHCIL", enabledBy: "int.estamp.shcil.enabled" },
      { adapter: "digio-estamp", name: "Digio", enabledBy: "int.estamp.digio.enabled" },
      { adapter: "manual-paper", name: "Paper", enabledBy: "int.estamp.manual_paper.enabled" },
    ],
  },
  {
    service: "email",
    port: "EMAIL",
    provider: "int.email.provider",
    vendors: [
      { adapter: "ses", name: "Amazon SES" },
      { adapter: "brevo", name: "Brevo" },
      { adapter: "smtp", name: "SMTP", enabledBy: "int.email.smtp.enabled" },
    ],
  },
  {
    service: "sms",
    port: "SMS",
    provider: "int.sms.provider",
    vendors: [
      { adapter: "msg91", name: "MSG91" },
      { adapter: "gupshup-sms", name: "Gupshup" },
    ],
  },
  {
    service: "whatsapp",
    port: "WHATSAPP",
    provider: "int.whatsapp.provider",
    vendors: [
      { adapter: "meta-cloud", name: "Meta" },
      { adapter: "gupshup", name: "Gupshup" },
    ],
  },
  {
    service: "push",
    port: "PUSH",
    provider: "int.push.provider",
    vendors: [
      { adapter: "fcm", name: "Firebase Cloud Messaging" },
      { adapter: "expo", name: "Expo" },
    ],
  },
  {
    service: "captcha",
    port: "CAPTCHA",
    vendors: [
      {
        adapter: "turnstile",
        name: "Cloudflare Turnstile",
        enabledBy: "int.captcha.turnstile.enabled",
      },
      { adapter: "hcaptcha", name: "hCaptcha", enabledBy: "int.captcha.hcaptcha.enabled" },
    ],
  },
];

/** The setting in which a tenant chooses the vendors of a service, the first one first. */
export const connectionKey = (service: string): `int.connections.${string}` =>
  `int.connections.${service}`;

export const connectionService = (service: string): ConnectionService | undefined =>
  CONNECTIONS.find((c) => c.service === service);
