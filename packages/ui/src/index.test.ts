import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PACKAGE_NAME } from "./index.js";

describe("@infrabyx/ui", () => {
  it("names itself", () => {
    expect(PACKAGE_NAME).toBe("@infrabyx/ui");
  });

  it("has a root that only re-exports, and names what it takes from a client component (PR-FBX-1010)", () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    const code = read("./index.ts").replace(/^\s*\/\/.*$/gm, "");
    const reExport = /export (?:\*|\{[^}]*\}) from "(\.\/[^"]+)\.js";/g;
    // Next.js takes a file as a list only when it holds nothing else.
    expect(code.replace(reExport, "").trim()).toBe("");
    const isClient = (path: string) => {
      for (const ext of [".tsx", ".ts"])
        try {
          return /^\s*["']use client["']/m.test(read(path + ext).slice(0, 2000));
        } catch {
          // The other extension.
        }
      throw new Error(`no source for ${path}`);
    };
    const all = [...code.matchAll(reExport)];
    expect(all.length).toBeGreaterThan(30);
    expect(
      all.filter((m) => m[0].startsWith("export *") && isClient(m[1]!)).map((m) => m[1]),
    ).toEqual([]);
    expect(all.some((m) => isClient(m[1]!))).toBe(true);
  });
});
