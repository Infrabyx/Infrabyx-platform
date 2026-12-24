// scripts/ci/webkit.sh: a slow mirror is left after the time limit; a failure is never hidden.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Runs the script with a `sudo` that only runs its command and a Playwright that does `body`. */
function run(body) {
  const dir = mkdtempSync(join(tmpdir(), "webkit-"));
  writeFileSync(join(dir, "sudo"), '#!/bin/sh\nexec "$@"\n');
  chmodSync(join(dir, "sudo"), 0o755);
  const at = (f) => join(dir, f);
  writeFileSync(at("mirrors.txt"), "http://slow.example/ubuntu/\n");
  writeFileSync(
    at("cli.cjs"),
    `const fs = require("node:fs");
     const slow = fs.readFileSync(process.env.APT_MIRRORS, "utf8").includes("slow.example");
     const only = Boolean(process.env.APT_CONFIG);
     fs.appendFileSync(${JSON.stringify(at("calls"))}, [process.argv[2], only ? "download" : "all", slow ? "slow" : "main"].join(" ") + "\\n");
     ${body}`,
  );
  const r = spawnSync("bash", ["scripts/ci/webkit.sh"], {
    encoding: "utf8",
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      WEBKIT_DOWNLOAD_SECONDS: "1",
      APT_MIRRORS: at("mirrors.txt"),
      PLAYWRIGHT_CLI: at("cli.cjs"),
    },
  });
  const calls = existsSync(at("calls")) ? readFileSync(at("calls"), "utf8").trim().split("\n") : [];
  return { status: r.status, calls };
}

describe("scripts/ci/webkit.sh", () => {
  it("keeps the runner's mirror while it answers", () => {
    expect(run("")).toEqual({
      status: 0,
      calls: ["install-deps download slow", "install-deps all slow", "install all slow"],
    });
  });

  it("changes to the main server when the download takes too long", () => {
    expect(run("if (only && slow) setTimeout(() => {}, 60_000);")).toEqual({
      status: 0,
      calls: [
        "install-deps download slow",
        "install-deps download main",
        "install-deps all main",
        "install all main",
      ],
    });
  }, 20_000);

  it("fails when both servers fail, and when the installation fails", () => {
    expect(run("if (only) process.exit(3);").status).not.toBe(0);
    expect(
      run('if (!only && process.argv[2] === "install-deps") process.exit(3);').status,
    ).not.toBe(0);
    expect(run('if (process.argv[2] === "install") process.exit(3);').status).not.toBe(0);
  });
});
