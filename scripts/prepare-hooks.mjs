// `prepare`: installs the git hooks (PL1-D-17) in a git checkout. Skipped where there is no `.git`
// (a container build context) or when LEFTHOOK=0 says hooks are off (CI, image builds).
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

if (process.env.LEFTHOOK === "0" || !existsSync(".git")) {
  console.log("prepare: git hooks not installed (no checkout, or LEFTHOOK=0)");
} else if (!existsSync("lefthook.yml")) {
  // A product scaffolded without hooks yet (PR-OH-13 (d)): nothing to install, and no failure.
  console.log("prepare: no lefthook.yml, so no git hooks to install");
} else {
  execFileSync("lefthook", ["install"], { stdio: "inherit" });
}
