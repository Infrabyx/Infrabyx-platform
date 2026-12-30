// The recording message fakes (PR-EQ-014; R1-D-563).
import { describe, expect, it } from "vitest";
import { RecordingEmail, RecordingPush, RecordingSms, RecordingWhatsapp } from "./fakes.js";

describe("PR-EQ-014: recording fakes", () => {
  it("keep what they sent, once per key, and never run above test", async () => {
    const sms = new RecordingSms({ env: "test" });
    const m = {
      to: "+919999900001",
      templateId: "otp",
      vars: ["123456"],
      senderId: "EQUATR",
      dltEntityId: "1".repeat(19),
    };
    await sms.send(m, { idempotencyKey: "a" });
    await sms.send(m, { idempotencyKey: "a" });
    expect(sms.sent).toHaveLength(1);
    expect(sms.lastTo("+919999900001")?.vars).toEqual(["123456"]);
    const mail = new RecordingEmail({ env: "local" });
    await mail.send({ to: ["Asha@example.test"], template: "otp", vars: { code: 1 }, brand: "eq" });
    expect(mail.lastTo("asha@example.test")?.vars).toEqual({ code: 1 });
    for (const env of ["preview", "staging", "demo", "pre-prod", "prod", "dr"] as const) {
      expect(() => new RecordingSms({ env })).toThrow();
      expect(() => new RecordingEmail({ env })).toThrow();
    }
  });
});

describe("PR-EQ-1009: WhatsApp, push, and the receipt that comes later", () => {
  const to = "+919999900001";
  const template = { to, templateName: "hearing_date", lang: "en", components: [] };
  const note = { title: "Hearing tomorrow", deepLink: "/cases/1" };

  it("WhatsApp keeps both kinds of message and reports sent, delivered, read and refused", async () => {
    const wa = new RecordingWhatsapp({ env: "test" });
    const { messageId } = await wa.sendTemplate(template, { idempotencyKey: "a" });
    expect(await wa.sendTemplate(template, { idempotencyKey: "a" })).toEqual({ messageId });
    await wa.sendSession({ to, text: "Thank you" });
    expect(wa.sent).toHaveLength(2);
    expect(wa.lastTo(to)).toEqual({ to, text: "Thank you" });
    for (const type of ["sent", "delivered", "read"] as const) {
      const r = wa.receipt(messageId, type);
      expect(await wa.verifyWebhook(r.body, r.headers)).toEqual([
        expect.objectContaining({ messageId, type }),
      ]);
    }
    const no = wa.receipt(messageId, "failed", { errorCode: "131047" });
    expect(await wa.verifyWebhook(no.body, no.headers)).toEqual([
      expect.objectContaining({ type: "failed", errorCode: "131047" }),
    ]);
    expect(() => wa.receipt("rec_other", "read")).toThrow(/no message/);
  });

  it("push writes one ticket for each device, is silent until told, and forgets a dead device", async () => {
    const push = new RecordingPush({ env: "test" });
    const { tokenRef } = await push.register("device-token-1", "android", "u1");
    expect(tokenRef).not.toContain("device-token-1");
    await push.register("device-token-2", "ios", "u1");
    await push.register("device-token-3", "web", "u2");
    const { tickets } = await push.send(["u1"], note, { idempotencyKey: "n1" });
    expect(tickets.map((t) => t.status)).toEqual(["accepted", "accepted"]);
    await push.send(["u1"], note, { idempotencyKey: "n1" });
    expect(push.sent).toHaveLength(2);
    expect(push.lastTo("u1")).toMatchObject(note);
    expect(push.lastTo("u2")).toBeUndefined();
    const ids = tickets.map((t) => t.vendorId!);
    expect(await push.receipts(ids)).toEqual([]);
    const r = push.receipt(ids[0]!, "invalid_token");
    expect(await push.verifyWebhook(r.body, r.headers)).toEqual(await push.receipts(ids));
    expect((await push.send(["u1"], note)).tickets).toHaveLength(1);
    await expect(push.send(["u1"], { ...note, title: "" })).rejects.toThrow();
  });

  it("SMS and e-mail report later too, only under the fake's own signature", async () => {
    const sms = new RecordingSms({ env: "test" });
    const { messageId } = await sms.send({
      to,
      templateId: "otp",
      vars: ["123456"],
      senderId: "EQUATR",
      dltEntityId: "1".repeat(19),
    });
    expect((await sms.getStatus(messageId)).status).toBe("delivered");
    const r = sms.receipt(messageId, "rejected");
    expect(await sms.verifyWebhook(r.body, r.headers)).toEqual([
      expect.objectContaining({ messageId, status: "rejected" }),
    ]);
    expect((await sms.getStatus(messageId)).status).toBe("rejected");
    expect(await sms.verifyWebhook()).toEqual([]);
    const other = new RecordingSms({ env: "test" });
    await expect(other.verifyWebhook(r.body, r.headers)).rejects.toMatchObject({
      code: "IPB-API-018",
    });
    const mail = new RecordingEmail({ env: "test" });
    const m = await mail.send({ to: ["a@example.test"], template: "x", vars: {}, brand: "eq" });
    const b = mail.receipt(m.messageId, "bounced");
    expect(await mail.verifyWebhook(b.body, b.headers)).toEqual([
      expect.objectContaining({ type: "bounced", recipient: "a@example.test" }),
    ]);
  });

  it("none of them runs above test", () => {
    for (const env of ["staging", "pre-prod", "prod"] as const) {
      expect(() => new RecordingWhatsapp({ env })).toThrow();
      expect(() => new RecordingPush({ env })).toThrow();
    }
  });
});
