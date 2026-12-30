// The tags of DLT template variables (PR-FBX-1018).
import { describe, expect, it } from "vitest";
import type { AdapterDescriptor } from "@infrabyx/contracts/ports";
import { DltRegistry } from "../common.js";

const d: AdapterDescriptor = {
  port: "SMS",
  adapter: "msg91",
  residency: "IN",
  maxDataClass: "INTERNAL",
};
const entityId = "1201160000000000001";
const check = (text: string, vars: string[]) =>
  new DltRegistry(d, {
    entityId,
    senders: ["LWDOCS"],
    templates: [{ templateId: "t", dltTemplateId: "1207160000000000011", text }],
  }).check({
    to: "+919999900001",
    templateId: "t",
    vars,
    senderId: "LWDOCS",
    dltEntityId: entityId,
  }).text;
const refusal = (text: string, vars: string[]) => {
  try {
    check(text, vars);
  } catch (e) {
    return { detail: String(e), reason: (e as { meta: { reason: string } }).meta.reason };
  }
  throw new Error("not refused");
};

describe("PR-FBX-1018: a variable's tag", () => {
  it("fills every tag, and the old form beside them", () => {
    expect(
      check("{#numeric#} {#alphanumeric#} {#url#} {#urlott#} {#cbn#} {#email#} {#var#}", [
        "482913",
        "Hearing 12/01",
        "https://a.example.test/x",
        "https://b.example.test/y",
        "18001234567",
        "help@example.test",
        "",
      ]),
    ).toBe(
      "482913 Hearing 12/01 https://a.example.test/x https://b.example.test/y 18001234567 help@example.test ",
    );
  });

  it.each([
    ["{#numeric#}", "4,829"],
    ["{#numeric#}", "४८२"],
    ["{#cbn#}", "+918001234567"],
    ["{#alphanumeric#}", "x".repeat(41)],
    ["{#alphanumeric#}", ""],
    ["{#url#}", "https://a.example.test/ x"],
    ["{#email#}", "help @example.test"],
  ])("%s refuses a value that is something else, and names its place only", (tag, value) => {
    const r = refusal(`{#var#} ${tag}`, ["first", value]);
    expect(r.reason).toBe("variable_does_not_fit");
    expect(r.detail).toContain("variable 2");
    if (value) expect(r.detail).not.toContain(value);
  });

  it("counts characters, not bytes, and takes 40", () => {
    expect(check("{#alphanumeric#}", ["क".repeat(40)])).toHaveLength(40);
  });

  it("refuses a wrong number of values, and a tag that nobody knows", () => {
    expect(refusal("{#numeric#} {#email#}", ["1"]).reason).toBe("variables_mismatch");
    expect(refusal("{#amount#}", ["1"]).reason).toBe("unknown_tag");
  });
});
