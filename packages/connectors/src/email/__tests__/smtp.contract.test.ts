// EMAIL alternative `smtp` (Finbyx PR-FBX-998, R1-D-507): the contract cases against an in-process
// SMTP server over TLS with a throwaway CA. TLS is required both ways (implicit and STARTTLS), the
// certificate is checked, credentials come from SECRETS and never cross before TLS, rendered content
// goes as MIME with attachments, replies map to transient or definite errors, and the address guard
// refuses a private host. The provider is chosen later (owner); its sandbox leg is added then.
import { createServer as netServer, type Server, type Socket } from "node:net";
import { TLSSocket, createServer as tlsServer } from "node:tls";
import { afterEach, describe, expect, it } from "vitest";
import { mtlsTestAuthority } from "@infrabyx/crypto/mtls-test";
import { sha256Hex } from "@infrabyx/crypto";
import type { EmailMessage } from "@infrabyx/contracts/ports";
import {
  SmtpEmail,
  ZEPTOMAIL_IN,
  smtpMime,
  smtpRelayOptions,
  type SmtpEmailOptions,
} from "../smtp.js";

const ca = mtlsTestAuthority({ CN: "Test Mail Root CA", O: "Test" });
const leaf = ca.issue({ CN: "localhost" }, { extendedKeyUsage: ["serverAuth"] });
const otherCa = mtlsTestAuthority({ CN: "Other Root CA" });
const USER = "mailer@example.test";
const PASS = "app-password-for-tests";

interface Fake {
  port: number;
  /** What the server saw, in order, with AUTH lines as "AUTH <mech>" and DATA's body kept apart. */
  log: string[];
  bodies: string[];
  plaintextAuth: boolean;
  /** TCP connections accepted. */
  connections: number;
  close(): Promise<void>;
}

interface FakeOptions {
  mode: "implicit" | "starttls";
  offerStartTls?: boolean;
  auth?: string[];
  size?: number;
  rcptReply?: string;
  mailReply?: string;
  /** Sent in plaintext right after the 220 to STARTTLS. */
  injectAfterStartTls?: string;
  cert?: { certPem: string; keyPem: string };
}

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

async function fake(o: FakeOptions): Promise<Fake> {
  const log: string[] = [];
  const bodies: string[] = [];
  const state = { plaintextAuth: false, connections: 0 };
  const cert = o.cert ?? leaf;
  const secureCtx = { cert: cert.certPem, key: cert.keyPem, minVersion: "TLSv1.2" as const };
  const handle = (sock: Socket, secure: boolean) => {
    let buf = "";
    let inData = false;
    let data = "";
    let authStep = 0;
    const w = (l: string) => sock.write(`${l}\r\n`);
    const ehlo = (tls: boolean) => {
      const ext = [
        ...(!tls && o.mode === "starttls" && o.offerStartTls !== false ? ["STARTTLS"] : []),
        ...(o.size ? [`SIZE ${o.size}`] : []),
        ...(tls && (o.auth ?? ["PLAIN", "LOGIN"]).length
          ? [`AUTH ${(o.auth ?? ["PLAIN", "LOGIN"]).join(" ")}`]
          : []),
        "8BITMIME",
      ];
      const lines = ["mail.test", ...ext];
      lines.forEach((l, i) => w(`250${i === lines.length - 1 ? " " : "-"}${l}`));
    };
    sock.setEncoding("latin1");
    sock.on("data", (chunk: string) => {
      buf += chunk;
      let i: number;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (inData) {
          if (line === ".") {
            inData = false;
            bodies.push(data);
            data = "";
            w("250 2.0.0 queued as Q1");
          } else data += `${line}\r\n`;
          continue;
        }
        const up = line.toUpperCase();
        if (authStep === 1) {
          authStep = 2;
          if (Buffer.from(line, "base64").toString() !== USER) authStep = 9;
          w("334 UGFzc3dvcmQ6");
          continue;
        }
        if (authStep === 2 || authStep === 9) {
          const ok = authStep === 2 && Buffer.from(line, "base64").toString() === PASS;
          authStep = 0;
          w(ok ? "235 2.7.0 ok" : "535 5.7.8 bad credentials");
          continue;
        }
        if (up.startsWith("EHLO")) {
          log.push("EHLO");
          ehlo(secure || sock instanceof TLSSocket);
        } else if (up === "STARTTLS") {
          log.push("STARTTLS");
          // One write, so the injected line reaches the client in the same read as the 220.
          sock.write(`220 go ahead\r\n${o.injectAfterStartTls ?? ""}`);
          sock.removeAllListeners("data");
          const t = new TLSSocket(sock, { isServer: true, ...secureCtx });
          t.on("error", () => undefined);
          handle(t, true);
          return;
        } else if (up.startsWith("AUTH PLAIN ")) {
          log.push("AUTH PLAIN");
          if (!(sock instanceof TLSSocket) && !secure) state.plaintextAuth = true;
          const [, u, p] = Buffer.from(line.slice(11), "base64").toString().split("\0");
          w(u === USER && p === PASS ? "235 2.7.0 ok" : "535 5.7.8 bad credentials");
        } else if (up === "AUTH LOGIN") {
          log.push("AUTH LOGIN");
          authStep = 1;
          w("334 VXNlcm5hbWU6");
        } else if (up.startsWith("MAIL FROM:")) {
          log.push(line);
          w(o.mailReply ?? "250 ok");
        } else if (up.startsWith("RCPT TO:")) {
          log.push(line);
          w(o.rcptReply ?? "250 ok");
        } else if (up === "DATA") {
          log.push("DATA");
          inData = true;
          w("354 end with .");
        } else if (up === "QUIT") {
          log.push("QUIT");
          w("221 bye");
          sock.end();
        } else w("500 unknown");
      }
    });
    sock.on("error", () => undefined);
  };
  const server =
    o.mode === "implicit"
      ? tlsServer(secureCtx, (s) => {
          s.write("220 mail.test ESMTP\r\n");
          handle(s, true);
        })
      : netServer((s) => {
          s.write("220 mail.test ESMTP\r\n");
          handle(s, false);
        });
  server.on("connection", () => state.connections++);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return {
    port,
    log,
    bodies,
    get plaintextAuth() {
      return state.plaintextAuth;
    },
    get connections() {
      return state.connections;
    },
    close: () => new Promise((r) => server.close(() => r())),
  };
}

const secrets = {
  get: async (path: string) => ({
    value: path.endsWith("username") ? USER : PASS,
    version: "1",
  }),
};

const adapter = (f: Fake, over: Partial<SmtpEmailOptions> = {}) =>
  new SmtpEmail({
    enabled: () => true,
    host: "localhost",
    tls: "starttls",
    port: f.port,
    secrets: secrets as unknown as SmtpEmailOptions["secrets"],
    usernamePath: "secrets/test/email/smtp/username",
    passwordPath: "secrets/test/email/smtp/password",
    brands: {
      fx: {
        from: "noreply@fx.example.test",
        fromName: "Finance Co",
        replyTo: "help@fx.example.test",
      },
    },
    testOnlyCa: ca.certPem,
    testOnlyResolve: async () => [{ address: "127.0.0.1", family: 4 }],
    testOnlyAllowLoopback: true,
    timeoutMs: 5_000,
    ...over,
  });

const msg = (over: Partial<EmailMessage> = {}): EmailMessage => ({
  to: ["borrower@example.test"],
  template: "statement",
  vars: {},
  brand: "fx",
  content: {
    subject: "Your statement — दिसंबर",
    text: "Hello.\n.Line starting with a dot",
    html: "<p>Hello.</p>",
  },
  ...over,
});

const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; meta?: Record<string, unknown> }) => ({ code: e.code, ...e.meta }),
  );

describe("SMTP adapter (PR-FBX-998)", () => {
  it("sends over STARTTLS with AUTH PLAIN inside TLS, as MIME", async () => {
    const f = await fake({ mode: "starttls" });
    const r = await adapter(f).send(msg({ cc: ["officer@example.test"] }));
    expect(r.messageId).toMatch(/^ipb\.[0-9a-z]{26}@fx\.example\.test$/);
    expect(f.log).toEqual([
      "EHLO",
      "STARTTLS",
      "EHLO",
      "AUTH PLAIN",
      "MAIL FROM:<noreply@fx.example.test>",
      "RCPT TO:<borrower@example.test>",
      "RCPT TO:<officer@example.test>",
      "DATA",
      "QUIT",
    ]);
    expect(f.plaintextAuth).toBe(false);
    const body = f.bodies[0]!;
    expect(body).toContain(`Message-ID: <${r.messageId}>`);
    expect(body).toContain('From: "Finance Co" <noreply@fx.example.test>');
    expect(body).toContain("Cc: officer@example.test");
    expect(body).toContain("Reply-To: help@fx.example.test");
    expect(body).toMatch(/Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=/);
    expect(body).toContain("multipart/alternative");
    const parts = [...body.matchAll(/base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)/g)].map((m) =>
      Buffer.from(m[1]!.replace(/\r\n/g, ""), "base64").toString(),
    );
    expect(parts).toEqual(["Hello.\n.Line starting with a dot", "<p>Hello.</p>"]);
  });

  it("sends over implicit TLS, with AUTH LOGIN where PLAIN is not offered", async () => {
    const f = await fake({ mode: "implicit", auth: ["LOGIN"] });
    await adapter(f, { tls: "implicit" }).send(msg());
    expect(f.log.slice(0, 2)).toEqual(["EHLO", "AUTH LOGIN"]);
    expect(f.bodies).toHaveLength(1);
  });

  it("refuses a server without STARTTLS, or with plaintext after it, before credentials leave", async () => {
    const none = await fake({ mode: "starttls", offerStartTls: false });
    expect(await code(adapter(none).send(msg()))).toMatchObject({
      code: "IPB-PORT-002",
      reason: "tls_required",
    });
    expect(none.log).toEqual(["EHLO"]);
    const inj = await fake({ mode: "starttls", injectAfterStartTls: "250 injected\r\n" });
    expect(await code(adapter(inj).send(msg()))).toMatchObject({ reason: "tls_required" });
    expect(inj.log).toEqual(["EHLO", "STARTTLS"]);
  });

  it("refuses a certificate from another CA, or for another host", async () => {
    const f = await fake({ mode: "implicit" });
    expect(
      await code(adapter(f, { tls: "implicit", testOnlyCa: otherCa.certPem }).send(msg())),
    ).toMatchObject({
      code: "IPB-PORT-002",
      reason: "tls",
    });
    const wrong = await fake({
      mode: "starttls",
      cert: ca.issue({ CN: "mail.other.test" }, { extendedKeyUsage: ["serverAuth"] }),
    });
    expect(await code(adapter(wrong).send(msg()))).toMatchObject({ reason: "tls" });
    expect(wrong.log).toEqual(["EHLO", "STARTTLS"]);
  });

  it("maps refused credentials, recipients and deferrals", async () => {
    const auth = await fake({ mode: "starttls" });
    const bad = { ...secrets, get: async () => ({ value: "wrong", version: "1" }) };
    expect(
      await code(
        adapter(auth, { secrets: bad as unknown as SmtpEmailOptions["secrets"] }).send(msg()),
      ),
    ).toMatchObject({ code: "IPB-PORT-001", reason: "credentials", definite: true });
    const rcpt = await fake({ mode: "starttls", rcptReply: "550 5.1.1 no such user" });
    expect(await code(adapter(rcpt).send(msg()))).toMatchObject({
      code: "IPB-PORT-001",
      reason: "smtp_550",
      step: "rcpt",
      definite: true,
    });
    expect(rcpt.log).not.toContain("DATA");
    const later = await fake({ mode: "starttls", mailReply: "451 4.3.0 try later" });
    expect(await code(adapter(later).send(msg()))).toMatchObject({
      code: "IPB-PORT-002",
      reason: "smtp_451",
    });
  });

  it("is off until int.email.smtp.enabled is on, and connects to nothing while off", async () => {
    const f = await fake({ mode: "starttls" });
    expect(await code(adapter(f, { enabled: () => false }).send(msg()))).toMatchObject({
      code: "IPB-PORT-001",
      reason: "adapter_disabled",
    });
    expect(f.connections).toBe(0);
  });

  it("refuses an over-size message, a template message, a private host and the unsupported methods", async () => {
    const small = await fake({ mode: "starttls", size: 200 });
    expect(await code(adapter(small).send(msg()))).toMatchObject({
      code: "IPB-PORT-003",
      reason: "size",
    });
    expect(small.log).not.toContain("MAIL FROM:<noreply@fx.example.test>");
    const f = await fake({ mode: "starttls" });
    const a = adapter(f);
    const { content: _c, ...template } = msg();
    expect(await code(a.send(template))).toMatchObject({ reason: "unsupported" });
    for (const p of [
      a.sendRaw(new Uint8Array(1)),
      a.getStatus("x"),
      a.verifyWebhook(new Uint8Array(1), {}),
      a.verifyDomain("fx.example.test"),
      a.suppress("x@example.test", "manual"),
    ])
      expect(await code(p)).toMatchObject({ code: "IPB-PORT-001", reason: "unsupported" });
    const priv = adapter(f, {
      testOnlyResolve: async () => [{ address: "10.0.0.5", family: 4 }],
      testOnlyAllowLoopback: false,
    });
    expect(await code(priv.send(msg()))).toMatchObject({ code: "IPB-PORT-003", reason: "address" });
    expect(() => adapter(f, { tls: "none" as "implicit" })).toThrow(/plaintext/);
    expect(() => adapter(f, { residency: "GLOBAL" })).toThrow(/DPA/);
    expect(f.log).toEqual([]);
  });

  it("carries attachments, and derives the Message-ID from the idempotency key", async () => {
    const f = await fake({ mode: "starttls" });
    const pdf = new TextEncoder().encode("%PDF-1.7 statement");
    const m = msg({
      files: [
        {
          filename: "statement-dec 2026.pdf",
          contentType: "application/pdf",
          body: pdf,
          sha256: sha256Hex(pdf),
        },
      ],
    });
    const a = adapter(f);
    const r1 = await a.send(m, { idempotencyKey: "stmt-2026-12:loan-1" });
    const r2 = await a.send(m, { idempotencyKey: "stmt-2026-12:loan-1" });
    expect(r1.messageId).toBe(r2.messageId);
    expect(r1.messageId).toMatch(/^ipb\.[0-9a-f]{32}@fx\.example\.test$/);
    expect(f.bodies[0]).toContain("multipart/mixed");
    expect(f.bodies[0]).toContain(
      'Content-Disposition: attachment; filename="statement-dec 2026.pdf"',
    );
    expect(f.bodies[0]).toContain(Buffer.from(pdf).toString("base64"));
  });

  it("probes health only when asked", async () => {
    const f = await fake({ mode: "starttls" });
    expect((await adapter(f).health()).detail).toEqual({ probed: false });
    const h = await adapter(f, { healthProbe: true }).health();
    expect([h.status, h.detail]).toEqual(["up", { probed: true }]);
    expect(f.log).toEqual(["EHLO", "STARTTLS", "EHLO", "QUIT"]);
  });

  it("builds MIME whose body lines never start with a dot", () => {
    const mime = smtpMime({
      from: "a@b.test",
      to: ["c@d.test"],
      subject: "x",
      text: ".\n..\n.leading",
      messageId: "<m@b.test>",
      date: 0,
    });
    const body = mime.split("\r\n\r\n").slice(1).join("\r\n\r\n");
    expect(body.split("\r\n").some((l) => l.startsWith("."))).toBe(false);
    expect(mime).toContain("Date: Thu, 01 Jan 1970 00:00:00 +0000");
  });
});

describe("ZeptoMail settings and a tenant's own sender (owner question #313, R1-D-513)", () => {
  const lender = {
    address: "loans@mail.lender-one.example.test",
    domain: "mail.lender-one.example.test",
    fromName: "Lender One",
  };

  it("mails from the tenant's verified sender, envelope and From alike", async () => {
    const f = await fake({ mode: "starttls" });
    const a = adapter(f, {
      tenantSender: (t) => (t === "tnt_one" ? lender : null),
    });
    const r = await a.send(msg(), { tenantId: "tnt_one" });
    expect(r.messageId).toMatch(/@mail\.lender-one\.example\.test>?$/);
    expect(f.log).toContain("MAIL FROM:<loans@mail.lender-one.example.test>");
    const body = f.bodies[0]!;
    expect(body).toContain('From: "Lender One" <loans@mail.lender-one.example.test>');
    expect(body).toContain("Reply-To: help@fx.example.test");
    // No sender for the tenant, or no tenant on the call: the brand's.
    await a.send(msg(), { tenantId: "tnt_two" });
    await a.send(msg());
    expect(f.log.filter((l) => l.startsWith("MAIL FROM:"))).toEqual([
      "MAIL FROM:<loans@mail.lender-one.example.test>",
      "MAIL FROM:<noreply@fx.example.test>",
      "MAIL FROM:<noreply@fx.example.test>",
    ]);
  });

  it("refuses an address off the tenant's domain before connecting", async () => {
    const f = await fake({ mode: "starttls" });
    const off = adapter(f, {
      tenantSender: () => ({ ...lender, address: "loans@other.example.test" }),
    });
    expect(await code(off.send(msg(), { tenantId: "tnt_one" }))).toMatchObject({
      code: "IPB-PORT-001",
      reason: "sender_domain_mismatch",
      definite: true,
    });
    const bad = adapter(f, { tenantSender: () => ({ ...lender, domain: "localhost" }) });
    expect(await code(bad.send(msg(), { tenantId: "tnt_one" }))).toMatchObject({
      reason: "invalid_request",
    });
    expect(f.connections).toBe(0);
  });

  it("maps the relay settings to the adapter, ZeptoMail India by default", () => {
    expect(ZEPTOMAIL_IN).toEqual({
      host: "smtp.zeptomail.in",
      port: 587,
      tls: "starttls",
      residency: "IN",
    });
    expect(
      smtpRelayOptions(
        { host: ZEPTOMAIL_IN.host, port: 587, tls: "starttls", credentialPath: "email/smtp" },
        { prefix: "secrets", env: "staging" },
      ),
    ).toEqual({
      host: "smtp.zeptomail.in",
      port: 587,
      tls: "starttls",
      usernamePath: "secrets/staging/email/smtp/username",
      passwordPath: "secrets/staging/email/smtp/password",
    });
    for (const credentialPath of ["", "/abs", "a/../b", "Send-Mail-Token value"])
      expect(() =>
        smtpRelayOptions(
          { host: "smtp.zeptomail.in", port: 587, tls: "starttls", credentialPath },
          { prefix: "secrets", env: "staging" },
        ),
      ).toThrow(/SECRETS path/);
  });
});
