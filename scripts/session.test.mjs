// The session's own scripts stop at the first failed check (owner, 24 Dec 2026): a check whose exit
// code a pipe had hidden was followed by a commit, twice. Each check is made to fail here in turn,
// in a small repository with stubs in place of the tools, and nothing may be committed or pushed.
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), "session");
const FILES = readdirSync(SCRIPTS).filter((f) => f.endsWith(".sh"));
const dirs = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A repository with a remote, one change, and stubs: `failing` names the check that fails. */
function repo(failing) {
  const root = mkdtempSync(join(tmpdir(), "ipb-session-"));
  dirs.push(root);
  const at = (...p) => join(root, ...p);
  const bin = at("bin");
  mkdirSync(bin);
  const stub = (path, name) => {
    writeFileSync(path, `#!/bin/sh\necho "${name} ran"\nexit ${failing === name ? 3 : 0}\n`);
    chmodSync(path, 0o755);
  };
  // `npx prettier …` and `npx eslint …`.
  writeFileSync(join(bin, "npx"), `#!/bin/sh\ntool=$1; shift\nexec "${bin}/$tool" "$@"\n`);
  chmodSync(join(bin, "npx"), 0o755);
  stub(join(bin, "prettier"), "format");
  stub(join(bin, "eslint"), "eslint");
  stub(join(bin, "pnpm"), "migration lint");
  stub(join(bin, "commitlint"), "title");
  stub(join(bin, "turbo"), "types");
  stub(join(bin, "gitleaks"), "secrets");
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.org",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.org",
  };
  const git = (...a) =>
    execFileSync("git", a, { cwd: at("work"), env, encoding: "utf8", stdio: "pipe" }).trim();
  execFileSync("git", ["init", "--quiet", "--bare", at("origin")], { env });
  mkdirSync(at("work", "scripts"), { recursive: true });
  mkdirSync(at("work", "packages/export/dist"), { recursive: true });
  cpSync(SCRIPTS, at("work", "scripts/session"), { recursive: true });
  const js = (name) =>
    `console.log("${name} ran"); process.exitCode = ${failing === name ? 3 : 0};\n`;
  writeFileSync(at("work", "scripts/ipb-check.mjs"), js("ipb-check"));
  writeFileSync(at("work", "packages/export/dist/cli.js"), js("export map"));
  git("init", "--quiet", "--initial-branch=main");
  git("remote", "add", "origin", at("origin"));
  git("add", "-A");
  git("commit", "--quiet", "-m", "start");
  git("push", "--quiet", "origin", "main");
  git("checkout", "--quiet", "-b", "work");
  writeFileSync(at("work", "change.mjs"), "export {};\n");
  writeFileSync(at("trailer"), "\nTrailer: yes\n");
  const run = (script, ...a) =>
    spawnSync(at("work", "scripts/session", script), a, { cwd: at("work"), env, encoding: "utf8" });
  return { run, git, trailer: at("trailer") };
}

describe("the session's scripts", () => {
  it.each(FILES)("%s stops on errors, unset names and failures inside a pipe", (f) => {
    const text = readFileSync(join(SCRIPTS, f), "utf8");
    const code = text.split("\n").filter((l) => l.trim() && !l.startsWith("#"));
    expect(text.startsWith("#!/usr/bin/env bash\n")).toBe(true);
    expect(code[0]).toBe("set -euo pipefail");
    expect(text).not.toMatch(/\|\|\s*(true|:)(\s|$)/);
    expect(text).not.toMatch(/set \+[eou]/);
    expect(text).not.toMatch(/\|\s*(tail|head|grep)\b/);
  });

  it("commit when every check passes", () => {
    const r = repo();
    const out = r.run("commit.sh", "docs: a change", r.trailer);
    expect(out.status, out.stdout + out.stderr).toBe(0);
    expect(r.git("log", "-1", "--format=%B")).toBe("docs: a change\n\nTrailer: yes");
  });

  it.each(["format", "eslint", "ipb-check", "migration lint", "export map"])(
    "commit nothing when %s fails, and say so",
    (check) => {
      const r = repo(check);
      const out = r.run("commit.sh", "docs: a change", r.trailer);
      expect(out.status).toBe(3);
      expect(out.stdout).toContain(`${check} ran`);
      expect(out.stdout).toContain(`STOP: ${check} (exit 3)`);
      expect(r.git("rev-list", "--count", "HEAD")).toBe("1");
    },
  );

  it("commit nothing under a title that commitlint refuses", () => {
    const r = repo("title");
    const out = r.run("commit.sh", "docs,test: a change", r.trailer);
    expect(out.status).toBe(3);
    expect(r.git("rev-list", "--count", "HEAD")).toBe("1");
  });

  it("lint every script but the stored archives, which are output", () => {
    const r = repo("eslint");
    const root = r.git("rev-parse", "--show-toplevel");
    rmSync(join(root, "change.mjs"));
    mkdirSync(join(root, "packages/export/golden/x"), { recursive: true });
    writeFileSync(join(root, "packages/export/golden/x/verify.mjs"), "export {};\n");
    expect(r.run("checks.sh").status).toBe(0);
    writeFileSync(join(root, "packages/export/other.mjs"), "export {};\n");
    expect(r.run("checks.sh").status).toBe(3);
  });

  it.each([
    "format",
    "eslint",
    "ipb-check",
    "migration lint",
    "export map",
    "title",
    "types",
    "secrets",
  ])("push nothing when %s fails", (check) => {
    const r = repo(check);
    r.git("add", "-A");
    r.git("commit", "--quiet", "-m", "x");
    expect(r.run("push.sh", "work", "claude/x").status).toBe(3);
    expect(r.git("ls-remote", "origin", "refs/heads/claude/x")).toBe("");
  });

  it("push a clean checkout, never main, never with changes left out", () => {
    const r = repo();
    expect(r.run("push.sh", "work", "claude/x").status).toBe(1);
    r.git("add", "-A");
    r.git("commit", "--quiet", "-m", "x");
    expect(r.run("push.sh", "work", "main").status).toBe(1);
    const out = r.run("push.sh", "work", "claude/x");
    expect(out.status, out.stdout + out.stderr).toBe(0);
    expect(r.git("ls-remote", "origin", "refs/heads/claude/x")).toContain(
      r.git("rev-parse", "HEAD"),
    );
  });

  it("a refused push is a failure, not a success", () => {
    const r = repo();
    r.git("add", "-A");
    r.git("commit", "--quiet", "-m", "x");
    r.git("push", "--quiet", "origin", "work:refs/heads/claude/x");
    r.git("commit", "--quiet", "--amend", "-m", "y");
    expect(r.run("push.sh", "work", "claude/x").status).not.toBe(0);
  });
});
