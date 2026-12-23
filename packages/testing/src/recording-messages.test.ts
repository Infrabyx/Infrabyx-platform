// The recording message fakes (PR-EQ-014; R1-D-563).
import { describe, expect, it } from "vitest";
import { RecordingEmail, RecordingSms } from "@infrabyx/fakes";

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
