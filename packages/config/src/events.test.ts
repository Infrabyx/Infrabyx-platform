import { describe, expect, it } from "vitest";
import { eventTraceIdOf, internalEvent } from "./events.js";

const TENANT = "00000000-0000-4000-8000-000000000001";

describe("event trace IDs (PR-FBX-984, R1-D-527)", () => {
  it("keeps a W3C trace ID, in lower case", () => {
    expect(eventTraceIdOf("4bf92f3577b34da6a3ce929d0e0e4736")).toBe(
      "4bf92f3577b34da6a3ce929d0e0e4736",
    );
    expect(eventTraceIdOf("4BF92F3577B34DA6A3CE929D0E0E4736")).toBe(
      "4bf92f3577b34da6a3ce929d0e0e4736",
    );
  });

  it("derives one from any other ID, the same each time", () => {
    const a = eventTraceIdOf("req-0193f1c2-7a3b-7c4d-8e5f-0a1b2c3d4e5f");
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(eventTraceIdOf("req-0193f1c2-7a3b-7c4d-8e5f-0a1b2c3d4e5f")).toBe(a);
    expect(eventTraceIdOf("req-0193f1c2-7a3b-7c4d-8e5f-0a1b2c3d4e60")).not.toBe(a);
  });

  it("derives one for the all-zero trace ID, which W3C calls invalid", () => {
    const z = "0".repeat(32);
    expect(eventTraceIdOf(z)).not.toBe(z);
    expect(eventTraceIdOf(z)).toMatch(/^[0-9a-f]{32}$/);
  });

  it("builds an event from a request ID instead of refusing it", () => {
    const e = internalEvent({
      product: "ref",
      event: { module: "config", name: "SettingChanged" },
      tenantId: TENANT,
      data: {},
      traceId: "req-0193f1c2-7a3b-7c4d-8e5f-0a1b2c3d4e5f",
    });
    expect(e.traceid).toBe(eventTraceIdOf("req-0193f1c2-7a3b-7c4d-8e5f-0a1b2c3d4e5f"));
  });

  it("omits traceid without a trace ID", () => {
    const e = internalEvent({
      product: "ref",
      event: { module: "config", name: "SettingChanged" },
      tenantId: TENANT,
      data: {},
    });
    expect(e.traceid).toBeUndefined();
  });
});
