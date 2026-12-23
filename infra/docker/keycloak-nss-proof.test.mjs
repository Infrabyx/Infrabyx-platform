// The NSS proof (infra/docker/keycloak-nss-proof.sh, R1-D-532) reads text through `grep`. With
// `pipefail`, `docker logs | grep -q` fails when grep stops at its match while docker still
// writes, so a Keycloak that started was reported as not started (the `containers` job of PR #738).
// `docker` and `curl` are stubs here; the job itself runs the script on the real image.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "nss-proof-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const stub = (name, body) => {
  writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(join(dir, name), 0o755);
};
stub("curl", `echo '{"access_token":"abc"}'`);
stub("sleep", "exit 0");
stub(
  "docker",
  `case "$*" in
  run*) echo kc ;;
  logs*) echo 'Listening on: http://0.0.0.0:8080'; seq 1 200000 ;;
  *'jcmd -l'*) echo '7 QuarkusEntryPoint' ;;
  *VM.system_properties*) echo 'java.home=/jdk' ;;
  *'cat /proc/7/maps'*) echo "7f00 r-xp 0 08:01 1 /usr/lib64/$LIB"; seq -f 'x libnss3 /usr/lib64/pad-%.0f-libnss3.so' 1 20000 ;;
  *fips_enabled*) echo 0 ;;
esac`,
);
const run = (lib) =>
  spawnSync("bash", ["infra/docker/keycloak-nss-proof.sh", "image"], {
    encoding: "utf8",
    maxBuffer: 1 << 26,
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, LIB: lib },
  });

describe("keycloak-nss-proof.sh", () => {
  it("sees that Keycloak started while its log is still being written", () => {
    const r = run("libnss3.so");
    expect(r.stdout.split("\n").filter((l) => l.startsWith("proof:"))).toEqual([
      "proof: signed in (access token of 3 characters)",
      expect.stringMatching(/^proof: OK/),
    ]);
    expect(r.status).toBe(0);
  });

  it("fails on a mapped gate library, however long the list of libraries", () => {
    const r = run("libfreebl3.so");
    expect(r.stdout).toMatch(/proof: FAILED: .*libfreebl3/);
    expect(r.status).toBe(1);
  });
});
