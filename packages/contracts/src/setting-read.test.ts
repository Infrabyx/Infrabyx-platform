// "Nobody set it" and "it could not be read" are two answers (R1-D-631).
import { afterEach, describe, expect, it, vi } from "vitest";
import { IpbError } from "./errors.js";
import type { KernelContext } from "./kernel.js";
import { isNumber, isRecord, isTexts, readSetting, readSettingOr } from "./setting-read.js";

const ctx: KernelContext = {
  tenantId: "tnt_a",
  principal: { id: "usr_a", type: "user", roles: [] },
};
const get = (v: unknown) => ({
  get: async () => {
    if (v instanceof Error) throw v;
    return v;
  },
});
const lines: string[] = [];
const log = vi.spyOn(process.stderr, "write").mockImplementation((l) => {
  lines.push(String(l));
  return true;
});
afterEach(() => void (lines.length = 0));

describe("readSetting", () => {
  it("gives the value, and null where nobody set one or the key is not registered", async () => {
    expect(await readSetting(get(5), ctx, "a.one", { is: isNumber })).toBe(5);
    for (const none of [null, undefined, new IpbError("IPB-UX-007")])
      expect(await readSetting(get(none), ctx, "a.one", { is: isNumber })).toBeNull();
    expect(await readSetting(undefined, ctx, "a.one", { is: isNumber })).toBeNull();
    expect(lines).toEqual([]);
  });

  it("refuses with IPB-UX-016 what cannot be read, is of another kind, or was left out", async () => {
    const down = new Error("connection terminated to db.internal");
    for (const source of [
      get(down),
      get("5"),
      get(Number.NaN),
      { get: async () => 5, explain: async () => ({ value: 5, ignored: [{ reason: "type" }] }) },
      { get: async () => 5, explain: async () => Promise.reject(down) },
    ])
      await expect(readSetting(source, ctx, "a.two", { is: isNumber })).rejects.toMatchObject({
        code: "IPB-UX-016",
        key: "a.two",
      });
    // One line, without the value, the tenant or the message of the error.
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toEqual({
      level: "error",
      code: "IPB-UX-016",
      msg: "a setting could not be read",
      key: "a.two",
      used: "refused",
      error: "Error",
    });
  });

  it("a stored value that was left out because it was looser changes nothing", async () => {
    const seen: unknown[] = [];
    const source = {
      get: async () => 1,
      explain: async (...a: unknown[]) => {
        seen.push(a[2]);
        return { value: 5, ignored: [{ looser: true as const }] };
      },
    };
    const o = { is: isNumber, scope: { userId: "usr_a" } };
    expect(await readSetting(source, ctx, "a.three", o)).toBe(5);
    expect(seen).toEqual([{ userId: "usr_a" }]);
  });

  it("readSettingOr takes the side it is given, and says so in the log", async () => {
    const o = { is: isTexts, unreadable: "none" as const, used: "strict" as const };
    expect(await readSettingOr(get(new Error("x")), ctx, "a.four", o)).toBe("none");
    expect(await readSettingOr(get(null), ctx, "a.four", o)).toBeNull();
    expect(await readSettingOr(get(["a"]), ctx, "a.four", o)).toEqual(["a"]);
    expect(lines.map((l) => JSON.parse(l).used)).toEqual(["strict"]);
    expect(isRecord([])).toBe(false);
    log.mockRestore();
  });
});
