// kubeconform.sh tries a broken schema download again, and nothing else (with stand-ins for the tools).
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

const SCRIPT = new URL("./kubeconform.sh", import.meta.url).pathname;
let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kubeconform-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Runs the script; the stand-in for kubeconform runs `body`, with `$n` the number of its call. */
function run(body, helm = "echo kind: Service") {
  const tool = (name, text) => {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${text}\n`, { mode: 0o755 });
    return join(dir, name);
  };
  const count = join(dir, "count");
  writeFileSync(count, "");
  const r = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: {
      PATH: "/usr/bin:/bin",
      IPB_KUBECONFORM_PAUSE: "0",
      IPB_HELM: tool("helm", helm),
      IPB_KUBECONFORM: tool("kubeconform", `echo x >> ${count}\nn=$(wc -l < ${count})\n${body}`),
    },
  });
  return { status: r.status, out: r.stdout, calls: readFileSync(count, "utf8").length / 2 };
}
const DOWNLOAD =
  "echo 'Service r failed validation: failed downloading schema at https://x'; exit 1";

it("checks every values file once when all is well", () => {
  expect(run("exit 0")).toMatchObject({ status: 0, calls: 4 });
});
it("tries a broken download again and goes on", () => {
  expect(run(`if [ $n -le 2 ]; then ${DOWNLOAD}; fi`)).toMatchObject({ status: 0, calls: 6 });
});
it("fails when the download stays broken", () => {
  expect(run(DOWNLOAD)).toMatchObject({ status: 1, calls: 4 });
});
it("fails at once on a manifest that is wrong", () => {
  const r = run("echo 'Service r is invalid: problem validating schema'; exit 1");
  expect(r).toMatchObject({ status: 1, calls: 1 });
  expect(r.out).toContain("is invalid");
});
it("fails when the chart does not render", () => {
  expect(run("exit 0", "exit 3")).toMatchObject({ status: 3, calls: 0 });
});
