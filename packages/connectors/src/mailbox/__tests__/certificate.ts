// A throwaway certificate for one name, its own authority (as egress/__tests__/governed.test.ts makes its
// own with the openssl CLI). Nothing is committed.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function certificateFor(name: string): { cert: string; key: string } {
  const dir = mkdtempSync(join(tmpdir(), "ibx-mailbox-"));
  try {
    const args =
      `req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 ` +
      `-subj /CN=${name} -addext subjectAltName=DNS:${name} -keyout key.pem -out cert.pem`;
    execFileSync("openssl", args.split(" "), { cwd: dir, stdio: "ignore" });
    return {
      cert: readFileSync(join(dir, "cert.pem"), "utf8"),
      key: readFileSync(join(dir, "key.pem"), "utf8"),
    };
  } finally {
    rmSync(dir, { recursive: true });
  }
}
