// The deterministic package.json the release packs (R1-D-373 (4), R1-D-385).
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveManifest, resolveWorkspaceRange } from "./publish-manifests.mjs";

const script = new URL("./publish-manifests.mjs", import.meta.url).pathname;

describe("resolveWorkspaceRange", () => {
  it("writes what pnpm publishes for each workspace form", () => {
    expect(resolveWorkspaceRange("workspace:*", "1.2.3")).toBe("1.2.3");
    expect(resolveWorkspaceRange("workspace:^", "1.2.3")).toBe("^1.2.3");
    expect(resolveWorkspaceRange("workspace:~", "1.2.3")).toBe("~1.2.3");
    expect(resolveWorkspaceRange("workspace:^1.0.0", "1.2.3")).toBe("^1.0.0");
  });
});

describe("resolveManifest", () => {
  const versions = new Map([
    ["@infrabyx/audit", "1.14.1"],
    ["@infrabyx/contracts", "1.62.0"],
    ["@infrabyx/testing", "1.49.3"],
  ]);

  it("resolves every map and keeps the source's key order", () => {
    const out = resolveManifest(
      {
        name: "@infrabyx/x",
        version: "1.0.0",
        dependencies: {
          "@infrabyx/audit": "workspace:*",
          zod: "4.6.7",
          "@infrabyx/contracts": "workspace:^",
        },
        peerDependencies: { "@infrabyx/contracts": "workspace:*" },
        devDependencies: { "@infrabyx/testing": "workspace:*" },
      },
      versions,
    );
    expect(Object.entries(out.dependencies)).toEqual([
      ["@infrabyx/audit", "1.14.1"],
      ["zod", "4.6.7"],
      ["@infrabyx/contracts", "^1.62.0"],
    ]);
    expect(out.peerDependencies).toEqual({ "@infrabyx/contracts": "1.62.0" });
    expect(out.devDependencies).toEqual({ "@infrabyx/testing": "1.49.3" });
  });

  it("refuses a workspace range to a package the workspace does not have", () => {
    expect(() =>
      resolveManifest(
        { name: "@infrabyx/x", dependencies: { "@infrabyx/gone": "workspace:*" } },
        versions,
      ),
    ).toThrow(/not a workspace package/);
  });
});

describe("the CLI on a checkout (--root)", () => {
  it("rewrites published packages only, and --check then passes", () => {
    const root = mkdtempSync(join(tmpdir(), "publish-manifests-"));
    try {
      const write = (dir, json) => {
        mkdirSync(join(root, dir), { recursive: true });
        writeFileSync(join(root, dir, "package.json"), `${JSON.stringify(json, null, 2)}\n`);
      };
      write("packages/a", { name: "@infrabyx/a", version: "2.0.0" });
      write("packages/b", {
        name: "@infrabyx/b",
        version: "1.0.0",
        dependencies: { "@infrabyx/a": "workspace:*" },
        devDependencies: { "@infrabyx/tool": "workspace:*" },
      });
      write("apps/tool", { name: "@infrabyx/tool", version: "0.0.0", private: true });
      write("apps/reference/web", {
        name: "@infrabyx/reference-web",
        private: true,
        dependencies: { "@infrabyx/b": "workspace:*" },
      });
      const run = (...a) =>
        execFileSync(process.execPath, [script, "--root", root, ...a], { encoding: "utf8" });
      expect(() => run("--check")).toThrow();
      expect(run()).toMatch(/resolved workspace ranges in 1 manifest/);
      expect(JSON.parse(readFileSync(join(root, "packages/b/package.json"), "utf8"))).toMatchObject(
        {
          dependencies: { "@infrabyx/a": "2.0.0" },
          devDependencies: { "@infrabyx/tool": "0.0.0" },
        },
      );
      expect(readFileSync(join(root, "apps/reference/web/package.json"), "utf8")).toContain(
        "workspace:*",
      );
      expect(run("--check")).toMatch(/would resolve workspace ranges in 0 manifest/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
