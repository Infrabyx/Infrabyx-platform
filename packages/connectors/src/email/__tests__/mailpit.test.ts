// EMAIL `mailpit` (Equator PR-EQ-014; R1-D-563): plain SMTP to the local stack and nowhere else.
import { createServer, type Server } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { AppEnv } from "@infrabyx/contracts/env";
import type { EmailMessage } from "@infrabyx/contracts/ports";
import { MailpitEmail } from "../mailpit.js";

const servers: Server[] = [];
afterEach(() => Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r)))));

async function server(rcpt = "250 ok") {
  const log: string[] = [];
  let body = "";
  const s = createServer((sock) => {
    let data = false;
    let buf = "";
    sock.write("220 mailpit\r\n");
    sock.on("error", () => undefined);
    sock.on("data", (d) => {
      buf += d.toString("latin1");
      if (data) {
        if (!buf.endsWith("\r\n.\r\n")) return;
        body = buf;
        data = false;
        buf = "";
        return void sock.write("250 kept\r\n");
      }
      for (let i = buf.indexOf("\r\n"); i >= 0; i = buf.indexOf("\r\n")) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        log.push(line);
        if (line === "DATA") {
          data = true;
          sock.write("354 go\r\n");
        } else sock.write(`${line.startsWith("RCPT") ? rcpt : "250 ok"}\r\n`);
      }
    });
  });
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return { port: (s.address() as { port: number }).port, log, body: () => body };
}
const brands = { equator: { from: "no-reply@equator.example", fromName: "Equator" } };
const message: EmailMessage = {
  to: ["asha@example.test"],
  template: "otp",
  vars: {},
  brand: "equator",
  content: { subject: "Your code", text: "Your code is 123456" },
};
const adapter = (
  port: number,
  over: { env?: AppEnv; host?: string; enabled?: () => boolean } = {},
) =>
  new MailpitEmail({ env: "local", enabled: () => true, brands, host: "127.0.0.1", port, ...over });

describe("PR-EQ-014: the local stack's mail", () => {
  it("puts a rendered message in the inbox", async () => {
    const s = await server();
    const r = await adapter(s.port).send(message, { idempotencyKey: "k1" });
    expect(r).toEqual(await adapter(s.port).send(message, { idempotencyKey: "k1" }));
    expect(s.log).toContain("RCPT TO:<asha@example.test>");
    const text = s.body().split("\r\n\r\n")[1]!;
    expect(Buffer.from(text, "base64").toString()).toContain("Your code is 123456");
    expect((await adapter(s.port).health()).status).toBe("up");
  });

  it("is off until int.email.mailpit.enabled is on, and connects to nothing while off", async () => {
    const s = await server();
    await expect(adapter(s.port, { enabled: () => false }).send(message)).rejects.toMatchObject({
      code: "IPB-PORT-001",
      meta: { reason: "adapter_disabled", definite: true },
    });
    expect(s.log).toEqual([]);
  });

  it("does not exist above test, and never leaves the local network", async () => {
    for (const env of ["preview", "staging", "demo", "pre-prod", "prod", "dr"] as const)
      expect(() => adapter(1, { env })).toThrow(
        expect.objectContaining({ code: "IPB-PORT-005" }) as Error,
      );
    await expect(adapter(25, { host: "8.8.8.8" }).send(message)).rejects.toMatchObject({
      code: "IPB-PORT-003",
    });
  });

  it("says definitely what was refused, and what may be tried again", async () => {
    const s = await server("550 no");
    await expect(adapter(s.port).send(message)).rejects.toMatchObject({
      code: "IPB-PORT-001",
      meta: { reason: "smtp_550", definite: true },
    });
    const closed = await server();
    await new Promise((r) => servers.pop()!.close(r));
    await expect(adapter(closed.port).send(message)).rejects.toMatchObject({
      code: "IPB-PORT-002",
    });
    const { content: _content, ...template } = message;
    await expect(adapter(s.port).send(template)).rejects.toMatchObject({ code: "IPB-PORT-001" });
  });
});
