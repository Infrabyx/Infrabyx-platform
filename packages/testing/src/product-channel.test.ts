// The other product in memory (LawDocs PR-LD-68; R1-D-771).
import { describe, expect, it } from "vitest";
import type { EcosystemEnvelope } from "@infrabyx/contracts/events";
import { ProductChannelStandIn } from "@infrabyx/fakes";

const PLAIN = "in.infrabyx.ops.UsageRecorded.v1";
const SIGNED = "in.infrabyx.ops.EntitlementChanged.v1";
const event = (n: number, type = PLAIN): EcosystemEnvelope => ({
  specversion: "1.0",
  id: `01922a4f-9a3c-7b1e-8f00-${String(n).padStart(12, "0")}`,
  source: "urn:infrabyx:oh:tnt_a",
  type,
  subject: "sub_1",
  time: "2026-12-30T10:00:00+05:30",
  datacontenttype: "application/json",
  dataschema: "https://registry.example.in/schemas/ops/UsageRecorded/1.0.0.json",
  tenantid: "tnt_a",
  reid: "re_a",
  productfamily: "NA",
  dataclass: "INTERNAL",
  schemaver: "1.0.0",
  seq: n,
  data: {},
});

describe("ProductChannelStandIn", () => {
  it("keeps each message once, and answers as it was told", async () => {
    const c = new ProductChannelStandIn("OPERATIONS_HUB");
    c.answers.push({ outcome: "retry", reason: "status", status: 503 });
    expect(await c.send(event(1))).toMatchObject({ outcome: "retry" });
    expect(c.sent).toEqual([]);
    expect(await c.send(event(1))).toEqual({ outcome: "delivered", status: 202 });
    await c.send(event(1));
    expect(c.sent).toEqual([event(1)]);
    expect(await c.send({ ...event(2), id: "x" })).toMatchObject({ outcome: "refused" });
  });

  it("gives missed messages in pages, the regulated ones on their own", async () => {
    const c = new ProductChannelStandIn();
    c.log.push(event(1), event(2), event(3, SIGNED), event(4));
    const q = { types: [PLAIN, SIGNED], limit: 2 };
    expect(await c.missed({ after: event(1).id, ...q })).toEqual({
      outcome: "page",
      events: [event(2)],
      after: event(3).id,
      more: true,
    });
    expect(c.redelivered).toEqual([event(3, SIGNED)]);
    expect(await c.missed({ after: event(3).id, ...q })).toMatchObject({
      events: [event(4)],
      more: false,
    });
    c.answers.push({ outcome: "gone", status: 410 });
    expect(await c.missed({ after: "a", ...q })).toEqual({
      outcome: "refused",
      reason: "status_410",
    });
    await expect(c.missed({ after: "a", types: [] })).rejects.toThrow(RangeError);
  });
});
