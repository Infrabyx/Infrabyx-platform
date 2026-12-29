// PR-OH-47 (R1-D-713): a package that is used and not listed is found before a product's image is.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportedFiles, loadedLater, packageOf } from "./listed-packages.mjs";

let dir;
const put = (path, text) => {
  const at = join(dir, path);
  mkdirSync(join(at, ".."), { recursive: true });
  writeFileSync(at, text);
  return at;
};
const run = (file) =>
  spawnSync(
    process.execPath,
    ["--import", join(import.meta.dirname, "listed-packages.mjs"), file],
    {
      encoding: "utf8",
    },
  );

// The layout of pnpm: `lib` stands beside the packages it lists, `hidden` only where pnpm links all.
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "ipb-listed-")));
  const lib = "node_modules/.pnpm/lib@1.0.0/node_modules";
  put(`${lib}/lib/package.json`, `{"name":"lib","version":"1.0.0"}`);
  put(`${lib}/lib/good.js`, `require("lib/self.js"); require("node:fs"); require("listed");`);
  put(`${lib}/lib/self.js`, "");
  put(`${lib}/lib/bad.js`, `require("hidden");`);
  put(`${lib}/lib/bad.mjs`, `import "hidden";`);
  put(`${lib}/lib/maybe.js`, `try { require("hidden"); process.exit(3); } catch {}`);
  put(`${lib}/listed/index.js`, "");
  put("node_modules/.pnpm/node_modules/hidden/index.js", "");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const lib = (f) => join(dir, "node_modules/.pnpm/lib@1.0.0/node_modules/lib", f);

describe("listed packages", () => {
  it("loads what a package lists, itself and Node's own modules", () => {
    expect(run(lib("good.js"))).toMatchObject({ status: 0, stderr: "" });
  });

  it("does not find what only pnpm's common folder holds, by require and by import", () => {
    // Without the rule both are found, which is why the fault was not seen here.
    expect(spawnSync(process.execPath, [lib("bad.js")]).status).toBe(0);
    for (const f of ["bad.js", "bad.mjs"]) {
      const r = run(lib(f));
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/Cannot find module 'hidden'/);
    }
    // A library that can do without it goes on, as in an image.
    expect(run(lib("maybe.js")).status).toBe(0);
  });

  it("knows a package's name in a specifier", () => {
    expect(
      [
        "lodash/merge.js",
        "@a/b/c",
        "./x.js",
        "/x",
        "..",
        "#in",
        "node:fs",
        "fs/promises",
        "file:///x",
      ].map(packageOf),
    ).toEqual(["lodash", "@a/b", null, null, null, null, null, null, null]);
  });

  it("reads the exports of a package, and what it loads later", () => {
    const a = put(
      "pkg/dist/a.js",
      `const x = () => import("late"); require('./b.js'); import("late");`,
    );
    put("pkg/dist/b.js", "");
    const pkg = {
      exports: { ".": { import: "./dist/a.js" }, "./*": "./dist/*.js", "./d.json": "./d.json" },
    };
    expect(exportedFiles(join(dir, "pkg"), pkg).sort()).toEqual([a, join(dir, "pkg/dist/b.js")]);
    expect(loadedLater([a])).toEqual([{ file: a, spec: "late" }]);
  });
});
