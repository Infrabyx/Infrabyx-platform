// One vendor for another in each service that has two adapters (owner order of 29 Dec 2026, group C
// step 7; R1-D-761): the same code asks the same thing, only `int.connections.<service>` changes, and the
// other vendor answers with the same shape. Against the stand-ins, so the time is that of the software;
// a drill at the vendors belongs in docs/exit/drills.json. With INFRABYX_SWAP_RECORD=<file> the times are
// written for the exit runbook. Credit bureaus swap in ../../bureau/__tests__ as well.
import { performance } from "node:perf_hooks";
import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  AccountAggregatorPort,
  CaptchaPort,
  EmailPort,
  EsignPort,
  EstampPort,
  KycPort,
  PaymentsPort,
  Port,
  PushPort,
  SmsPort,
  StatementAnalysisPort,
  WhatsappPort,
} from "@infrabyx/contracts/ports";
import { generateWebhookSecret, newId, sha256Hex, ulid } from "@infrabyx/crypto";
import {
  contractStatement,
  FakeFileScan,
  MemoryEsignEnvelopeStore,
  MemoryPushTokenStore,
  MemoryStorage,
  startBrevoStub,
  startCaptchaStub,
  startCashfreeAaStub,
  startCashfreeKycStub,
  startCashfreeStub,
  startDigioEstampStub,
  startDigioStub,
  startExpoStub,
  startFcmStub,
  startGupshupSmsStub,
  startGupshupWhatsappStub,
  startIdfyKycStub,
  startLeegalityStub,
  startMetaGraphStub,
  startMsg91Stub,
  startRazorpayStub,
  startSesStub,
  startSetuAaStub,
  startShcilEstampStub,
  startStatementAnalysisStub,
} from "@infrabyx/testing";
import { CashfreeAccountAggregator } from "../../aa-fiu/cashfree.js";
import { SetuAccountAggregator } from "../../aa-fiu/setu.js";
import { HCaptchaCaptcha, TurnstileCaptcha } from "../../captcha/siteverify.js";
import { BrevoEmail } from "../../email/brevo.js";
import { SesEmail } from "../../email/ses.js";
import { DigioEsign } from "../../esign/digio.js";
import { LeegalityEsign } from "../../esign/leegality.js";
import { DigioEstamp } from "../../estamp/digio-estamp.js";
import { MemoryStampRecordStore } from "../../estamp/record.js";
import { ShcilEstamp } from "../../estamp/shcil.js";
import { CashfreeKyc } from "../../kyc/cashfree.js";
import { IdfyKyc } from "../../kyc/idfy.js";
import { CashfreePayments } from "../../payments/cashfree.js";
import { RazorpayPayments } from "../../payments/razorpay.js";
import { ExpoPush } from "../../push/expo.js";
import { FcmPush } from "../../push/fcm.js";
import { GupshupSms } from "../../sms/gupshup-sms.js";
import { Msg91Sms } from "../../sms/msg91.js";
import { HttpStatementAnalyser } from "../../statement-analysis/http.js";
import { PlatformStatementAnalyser } from "../../statement-analysis/platform.js";
import { GupshupWhatsapp } from "../../whatsapp/gupshup.js";
import { MetaCloudWhatsapp } from "../../whatsapp/meta-cloud.js";
import { chosenPort, connectionService } from "../index.js";

const TENANT = "tnt_swap";
const loop = { allowLoopbackHttp: true };
const secret = generateWebhookSecret();
const storage = new MemoryStorage();
const file = async (body: Uint8Array, contentType: string, ext: string) => {
  const storageKey = `tenant/${TENANT}/swap/${ulid()}.${ext}`;
  await storage.put(storageKey, body, { bucketClass: "REGULATED", contentType });
  return { storageKey, sha256: sha256Hex(body) };
};
const agreement = () => file(Buffer.from(`%PDF-1.7\n${ulid()}\n%%EOF\n`), "application/pdf", "pdf");

const start = async () => ({
  brevo: await startBrevoStub(),
  captcha: await startCaptchaStub(),
  cfAa: await startCashfreeAaStub(),
  cfKyc: await startCashfreeKycStub(),
  cf: await startCashfreeStub(),
  digioStamp: await startDigioEstampStub(),
  digio: await startDigioStub(),
  expo: await startExpoStub(),
  fcm: await startFcmStub(),
  gupSms: await startGupshupSmsStub(),
  gupWa: await startGupshupWhatsappStub(),
  idfy: await startIdfyKycStub(),
  leegality: await startLeegalityStub(),
  meta: await startMetaGraphStub(),
  msg91: await startMsg91Stub(),
  razorpay: await startRazorpayStub(),
  ses: await startSesStub(),
  setu: await startSetuAaStub(),
  shcil: await startShcilEstampStub(),
  statement: await startStatementAnalysisStub(),
});
let s: Awaited<ReturnType<typeof start>>;
const swaps: Record<string, { from: string; to: string; ms: number }> = {};
beforeAll(async () => {
  s = await start();
  s.brevo.domains.set("ld.example.test", true);
  s.msg91.flows.add("flow-otp");
  s.gupSms.templates.set(dlt.templates[0]!.dltTemplateId, dlt.templates[0]!.text);
  for (const w of [s.meta, s.gupWa])
    w.templates = [
      { id: "tpl-1", name: "login_code", status: "APPROVED", category: "UTILITY", language: "en" },
    ];
});
afterAll(async () => {
  await Promise.all(Object.values(s ?? {}).map((x) => x.close()));
  // eslint-disable-next-line ipb/no-process-env -- only a test run that writes the record sets it
  const out = process.env["INFRABYX_SWAP_RECORD"];
  if (out) writeFileSync(out, `${JSON.stringify({ swaps }, null, 2)}\n`);
});

interface Swap<P extends Port = Port> {
  adapters: () => Record<string, P>;
  /** What the product does; its result has nothing of the vendor in it. */
  use: (p: P) => Promise<unknown>;
}
const swap = <P extends Port>(x: Swap<P>) => x as unknown as Swap;

const SWAPS: Record<string, Swap> = {
  kyc_pan: swap<KycPort>({
    adapters: () => kyc(),
    use: async (p) => {
      const r = await p.verifyPan({ pan: s.cfKyc.pan.pan, name: s.cfKyc.pan.name });
      return { status: r.status, nameMatch: r.nameMatch };
    },
  }),
  kyc_face_match: swap<KycPort>({
    adapters: () => kyc(),
    use: async (p) => {
      const f = "idfy-kyc" === p.descriptor.adapter ? s.idfy.faces : s.cfKyc.faces;
      const [a, b] = [
        await file(f.a, "image/jpeg", "jpg"),
        await file(f.same, "image/jpeg", "jpg"),
      ];
      const r = await p.faceMatch({ a, b });
      return { passed: r.passed, scored: typeof r.score };
    },
  }),
  account_aggregator: swap<AccountAggregatorPort>({
    adapters: () => {
      const store = () => {
        const m = new Map<string, never>();
        return {
          get: async (k: string) => m.get(k),
          set: async (k: string, v: unknown) => void m.set(k, v as never),
          patch: async (k: string, v: object) =>
            void m.set(k, { ...((m.get(k) ?? {}) as object), ...v } as never),
        };
      };
      const both = { storage, scan: new FakeFileScan(storage), appEnv: "test", ...loop } as const;
      return {
        "setu-aa": new SetuAccountAggregator({
          ...both,
          consents: store(),
          enabled: () => true,
          clientId: () => s.setu.clientId,
          clientSecret: () => s.setu.clientSecret,
          productInstanceId: () => s.setu.productInstanceId,
          pollDelayMs: 0,
          baseUrl: s.setu.url,
        }),
        "cashfree-aa": new CashfreeAccountAggregator({
          ...both,
          consents: store(),
          enabled: () => true,
          clientId: () => s.cfAa.clientId,
          clientSecret: () => s.cfAa.clientSecret,
          returnUrl: "https://app.example.test/consent",
          purposeCodes: ["101"],
          approvalHosts: [s.cfAa.approvalHost],
          pollDelayMs: 0,
          baseUrl: s.cfAa.url,
        }),
      };
    },
    use: async (p) => {
      const now = Date.now();
      const day = (n: number) => new Date(now + n * 86_400_000).toISOString();
      const c = await p.requestConsent({
        // A handle that begins with the mobile number works at both.
        customerHandle: s.cfAa.customerHandle,
        subjectRef: "cus:swap",
        consentRef: newId("cpr"),
        purposeCode: "101",
        fiTypes: ["DEPOSIT"],
        fetchType: "ONETIME",
        dataRange: { from: day(-180), to: day(0) },
        dataLife: { unit: "MONTH", value: 3 },
        consentStart: day(0),
        consentExpiry: day(30),
      });
      (p.descriptor.adapter === "setu-aa" ? s.setu : s.cfAa).approve(c.consentId);
      const r = await p.fetch({
        consentId: c.consentId,
        range: c.dataRange,
        dataPrefix: `tenant/${TENANT}/aa/`,
      });
      return {
        asked: c.state,
        link: typeof c.approvalUrl,
        state: r.state,
        payloads: r.payloads.map((x) => [x.fiType, x.scan?.verdict]),
      };
    },
  }),
  statement_analysis: swap<StatementAnalysisPort>({
    adapters: () => ({
      "platform-statement": new PlatformStatementAnalyser({
        storage,
        enabled: () => true,
        tenantId: () => TENANT,
      }),
      "http-statement": new HttpStatementAnalyser({
        storage,
        enabled: () => true,
        host: () => "analyser.example.in",
        apiKey: () => s.statement.apiKey,
        tenantId: () => TENANT,
        baseUrl: s.statement.url,
        ...loop,
      }),
    }),
    use: async (p) => {
      const input = await file(contractStatement(ulid()), "application/json", "json");
      const r = await p.analyse({
        subjectRef: "cus:swap",
        inputs: [{ fiType: "DEPOSIT", ...input }],
        reportPrefix: `tenant/${TENANT}/reports/`,
      });
      return { state: r.state, report: Object.keys(r.report ?? {}).sort() };
    },
  }),
  payments: swap<PaymentsPort>({
    adapters: () => ({
      razorpay: new RazorpayPayments({
        env: "dev",
        keyId: s.razorpay.keyId,
        keySecret: () => s.razorpay.secret,
        webhookSecret: secret,
        approvals,
        killed: () => false,
        baseUrl: `${s.razorpay.url}/v1`,
        ...loop,
      }),
      cashfree: new CashfreePayments({
        env: "dev",
        environment: "sandbox",
        appId: s.cf.keyId,
        secretKey: () => s.cf.secret,
        customerContact: async () => ({ phone: "9999900001", email: "customer@example.test" }),
        approvals,
        killed: () => false,
        baseUrl: `${s.cf.url}/pg`,
        ...loop,
      }),
    }),
    use: async (p) => {
      const o = await p.createOrder(
        { amountMinor: 12_345, currency: "INR", customerRef: "cus_0001" },
        `swap-${ulid()}`,
      );
      return { status: o.status, amountMinor: o.amountMinor, currency: o.currency };
    },
  }),
  esign: swap<EsignPort>({
    adapters: () => ({
      leegality: new LeegalityEsign({
        store: new MemoryEsignEnvelopeStore(),
        storage,
        authToken: () => s.leegality.authToken,
        privateSalt: () => s.leegality.privateSalt,
        profiles: { AADHAAR_OTP_ESIGN: "PRF-AADHAAR", DSC: "PRF-DSC", E_ACCEPTANCE_OTP: "PRF-OTP" },
        baseUrl: s.leegality.url,
        ...loop,
      }),
      digio: new DigioEsign({
        store: new MemoryEsignEnvelopeStore(),
        storage,
        clientId: () => s.digio.clientId,
        clientSecret: () => s.digio.clientSecret,
        webhookToken: () => secret,
        baseUrl: s.digio.url,
        ...loop,
      }),
    }),
    use: async (p) => {
      const { envelopeId } = await p.createEnvelope(
        { documentId: "doc_swap", ...(await agreement()) },
        [{ ref: "usr_1", name: "Asha", email: "asha@example.test", method: "AADHAAR_OTP_ESIGN" }],
        "sequential",
        [],
      );
      const e = await p.sendForSignature(envelopeId);
      return { state: e.state, signers: e.signers.map((x) => [x.ref, x.state]) };
    },
  }),
  estamp: swap<EstampPort>({
    adapters: () => ({
      "shcil-estamp": new ShcilEstamp({
        enabled: () => true,
        storage,
        records: new MemoryStampRecordStore(),
        clientId: () => s.shcil.clientId,
        clientSecret: () => s.shcil.clientSecret,
        baseUrl: s.shcil.url,
        ...loop,
      }),
      "digio-estamp": new DigioEstamp({
        enabled: () => true,
        storage,
        records: new MemoryStampRecordStore(),
        clientId: () => s.digioStamp.clientId,
        clientSecret: () => s.digioStamp.clientSecret,
        baseUrl: s.digioStamp.url,
        ...loop,
      }),
    }),
    use: async (p) => ({
      // Its vendor answers. Recording a stamp asks the vendor for a paid one only (contract tests).
      answers: (await p.health()).status,
      records: p.descriptor.capabilities?.["recordCertificate"],
      buys: await p.purchase({} as never, `swap-${ulid()}`).then(
        () => true,
        () => false,
      ),
    }),
  }),
  email: swap<EmailPort>({
    adapters: () => ({
      ses: new SesEmail({
        region: "ap-south-1",
        brands: { ld: { from: "noreply@ld.example.test", configurationSet: "ld-events" } },
        events: { topicArn: "arn:aws:sns:ap-south-1:111122223333:ses-events-ld" },
        storage,
        endpoint: s.ses.url,
        credentials: { accessKeyId: "test", secretAccessKey: "test" },
      }),
      brevo: new BrevoEmail({
        apiKey: () => s.brevo.apiKey,
        brands: { ld: { from: "noreply@ld.example.test", templates: {} } },
        dpaRef: "VAR-DPA-BREVO-001",
        webhook: { secret: generateWebhookSecret },
        storage,
        baseUrl: `${s.brevo.url}/v3`,
        ...loop,
      }),
    }),
    use: async (p) => {
      const r = await p.send({
        to: ["client@example.test"],
        template: "case.reminder",
        vars: {},
        brand: "ld",
        tags: { flow: "swap" },
        content: { subject: "Hello", text: "Hello", html: "<p>Hello</p>" },
      });
      return { sent: r.messageId.length > 0 };
    },
  }),
  sms: swap<SmsPort>({
    adapters: () => ({
      msg91: new Msg91Sms({
        ...dlt,
        authKey: () => s.msg91.authKey,
        flows: { otp: { flowId: "flow-otp" } },
        webhook: { secret: () => secret },
        baseUrl: s.msg91.url,
        ...loop,
      }),
      "gupshup-sms": new GupshupSms({
        ...dlt,
        credentials: () => ({ userId: s.gupSms.userId, password: s.gupSms.password }),
        webhook: { secret: () => secret },
        baseUrl: s.gupSms.url,
        ...loop,
      }),
    }),
    use: async (p) => {
      const r = await p.send({
        to: "+919999900001",
        templateId: "otp",
        vars: ["482913", "10"],
        senderId: "LWDOCS",
        dltEntityId: ENTITY,
      });
      return { sent: r.messageId.length > 0 };
    },
  }),
  whatsapp: swap<WhatsappPort>({
    adapters: () => ({
      "meta-cloud": new MetaCloudWhatsapp({
        ...wa,
        accessToken: () => s.meta.credential,
        appSecret: () => secret,
        verifyToken: secret,
        phoneNumberId: "1000000001",
        wabaId: "2000000001",
        dpaRef: "VAR-DPA-META-001",
        baseUrl: s.meta.url,
        ...loop,
      }),
      gupshup: new GupshupWhatsapp({
        ...wa,
        apiKey: () => s.gupWa.credential,
        appId: "app-1",
        appName: "ldapp",
        source: "+919999900099",
        dpaRef: "VAR-DPA-GUPSHUP-001",
        webhook: { secret: () => secret },
        baseUrl: s.gupWa.url,
        ...loop,
      }),
    }),
    use: async (p) => {
      const r = await p.sendTemplate({
        to: "+919999900011",
        templateName: "login_code",
        lang: "en",
        components: [{ type: "body", parameters: [{ type: "text", text: "482913" }] }],
      });
      return { sent: r.messageId.length > 0 };
    },
  }),
  push: swap<PushPort>({
    adapters: () => ({
      fcm: new FcmPush({
        store: new MemoryPushTokenStore(),
        dpaRef: "VAR-PUSH-TEST",
        projectId: s.fcm.projectId,
        credentials: {
          kind: "service_account",
          clientEmail: s.fcm.clientEmail,
          privateKey: () => s.fcm.privateKeyPem,
        },
        baseUrl: s.fcm.url,
        tokenUrl: `${s.fcm.url}/token`,
        ...loop,
      }),
      expo: new ExpoPush({
        store: new MemoryPushTokenStore(),
        dpaRef: "VAR-PUSH-TEST",
        baseUrl: s.expo.url,
        ...loop,
      }),
    }),
    // A device token belongs to its vendor: the app registers again after the swap.
    use: async (p) => {
      const token =
        p.descriptor.adapter === "expo"
          ? "ExponentPushToken[swapabcdefghij]"
          : "fcm-swap-token-abcdefghijklmnop";
      await p.register(token, "android", "usr_a");
      const r = await p.send(["usr_a"], { title: "Your document is ready", deepLink: "/docs/1" });
      return r.tickets.map((t) => t.status);
    },
  }),
  captcha: swap<CaptchaPort>({
    adapters: () => {
      const o = {
        enabled: () => true,
        secret: () => s.captcha.secret,
        baseUrl: s.captcha.url,
        ...loop,
      };
      return { turnstile: new TurnstileCaptcha(o), hcaptcha: new HCaptchaCaptcha(o) };
    },
    use: async (p) => {
      const { ok } = (await p.verify({ token: s.captcha.issue() })) as { ok?: boolean };
      return { ok };
    },
  }),
};

const ENTITY = "1201160000000000001";
const dlt = {
  entityId: ENTITY,
  senders: ["LWDOCS"],
  templates: [
    {
      templateId: "otp",
      dltTemplateId: "1207160000000000011",
      text: "{#numeric#} is your login code for LawDocs. It expires in {#numeric#} minutes.",
    },
  ],
};
const wa = {
  rateCard: { currency: "INR", amountMinor: { utility: 101, authentication: 102 } },
  marketingEnabled: () => false,
  lastInboundAt: async () => undefined,
};
const approvals = {
  get: async (): Promise<never> => {
    throw new Error("no refund here");
  },
};
const kyc = (): Record<string, KycPort> => ({
  "idfy-kyc": new IdfyKyc({
    storage,
    enabled: () => true,
    accountId: () => s.idfy.accountId,
    apiKey: () => s.idfy.apiKey,
    baseUrl: s.idfy.url,
    ...loop,
  }),
  "cashfree-kyc": new CashfreeKyc({
    storage,
    enabled: () => true,
    clientId: () => s.cfKyc.clientId,
    clientSecret: () => s.cfKyc.clientSecret,
    currentTenant: () => TENANT,
    baseUrl: s.cfKyc.url,
    ...loop,
  }),
});

describe("the swap of one vendor for another", () => {
  it.each(Object.keys(SWAPS))(
    "%s: the setting alone changes, and the answer keeps its shape",
    async (service) => {
      const { adapters: build, use } = SWAPS[service]!;
      const adapters = build();
      const names = Object.keys(adapters);
      const known = connectionService(service)!.vendors.map((v) => v.adapter);
      expect(names).toHaveLength(2);
      for (const n of names) {
        expect(known).toContain(n);
        expect(adapters[n]!.descriptor.adapter).toBe(n);
      }
      let setting = [names[0]!];
      const port = chosenPort({
        service,
        adapters,
        facts: () => ({
          chosen: () => setting,
          provider: () => undefined,
          isOn: () => true,
          unproven: new Set(),
          env: "test",
        }),
      });
      const first = await port.now();
      const before = await use(first);
      const t = performance.now();
      setting = [names[1]!];
      const second = await port.now();
      const after = await use(second);
      swaps[service] = { from: names[0]!, to: names[1]!, ms: Math.ceil(performance.now() - t) };
      expect([first.descriptor.adapter, second.descriptor.adapter]).toEqual(names);
      expect(after).toEqual(before);
    },
  );
});
