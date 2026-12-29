// CVE-2026-114938 ("Java4Shell"; owner answer #143, waiver OWNER-WAIVER-CRIT-01, R1-D-192): every
// definition the platform ships that starts an OpenJDK JVM carries -XX:-UseBASE64Intrinsics, every
// image is classified (JVM or none), and the CRITICAL waiver exists only together with the
// mitigation. Static checks; jvm-mitigation.e2e.test.mjs reads the flag from the live JVMs in the
// `containers` job.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  JVM_BASE64_INTRINSIC_OFF,
  TEST_IMAGES,
  TEST_IMAGE_JVM_OPTIONS_VAR,
} from "../../packages/testing/src/images.ts";
import { JVM_IMAGES, JVM_MITIGATION, NO_JVM_IMAGES, repository } from "./jvm-images.mjs";

const ROOT = join(import.meta.dirname, "..", "..");
const read = (...p) => readFileSync(join(ROOT, ...p), "utf8");
const compose = parse(read("infra/compose/docker-compose.yml"));
const KC = "infra/keycloak/customer-otp";
const known = (repo) => repo in JVM_IMAGES || NO_JVM_IMAGES.includes(repo);
const envOf = (service) => {
  const e = service.environment ?? {};
  return Array.isArray(e) ? Object.fromEntries(e.map((x) => x.split(/=(.*)/s).slice(0, 2))) : e;
};
const endsWithFlag = (value) =>
  String(value ?? "")
    .trim()
    .split(/\s+/)
    .at(-1) === JVM_MITIGATION;

describe("@IPB-01-AT-15 JVM mitigation for CVE-2026-114938 (R1-D-192): definitions", () => {
  it("is one flag everywhere", () => {
    expect(JVM_MITIGATION).toBe("-XX:-UseBASE64Intrinsics");
    expect(JVM_BASE64_INTRINSIC_OFF).toBe(JVM_MITIGATION);
  });

  it("every Compose service runs an image that was scanned, and each JVM service carries the flag last", () => {
    const jvmServices = [];
    for (const [name, service] of Object.entries(compose.services)) {
      const repo = repository(service.image);
      if (repo.startsWith("infrabyx/")) continue; // built here; checked below
      expect(known(repo), `${name}: ${repo} was never scanned for a JVM`).toBe(true);
      if (!(repo in JVM_IMAGES)) continue;
      jvmServices.push(name);
      const { variable } = JVM_IMAGES[repo];
      expect(endsWithFlag(envOf(service)[variable]), `${name}: ${variable}`).toBe(true);
    }
    expect(jvmServices.sort()).toEqual(["gotenberg", "keycloak", "opensearch"]);
  });

  it("every test image was scanned, and the harness sets the flag on each JVM image's variable", () => {
    const jvm = {};
    for (const [name, { image }] of Object.entries(TEST_IMAGES)) {
      const repo = repository(image);
      expect(known(repo), `${name}: ${repo} was never scanned for a JVM`).toBe(true);
      if (repo in JVM_IMAGES) jvm[name] = JVM_IMAGES[repo].variable;
    }
    expect(TEST_IMAGE_JVM_OPTIONS_VAR).toEqual(jvm);
  });

  it("the images built here run on a base without a JVM", () => {
    const files = [
      ...readdirSync(join(ROOT, "infra/docker"), { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => `infra/docker/${d.name}/Dockerfile`),
      "infra/compose/minio/Dockerfile",
    ];
    for (const f of files) {
      const from = new Map();
      let last = "";
      const copied = new Map();
      for (const [, image, name, source] of read(f).matchAll(
        /^FROM\s+(\S+)(?:\s+AS\s+(\S+))?|^COPY\s.*--from=(\S+)/gm,
      )) {
        if (source) copied.set(last, [...(copied.get(last) ?? []), source]);
        else from.set((last = name ?? image), image);
      }
      // The last stage is what ships. One that begins with nothing ships what it copies, so the
      // image behind each stage it copies from counts.
      const base = (x) => (from.has(x) && from.get(x) !== x ? base(from.get(x)) : x);
      const shipped = base(last) === "scratch" ? (copied.get(last) ?? []).map(base) : [base(last)];
      expect(shipped.length, `${f}: ships nothing that is known`).toBeGreaterThan(0);
      for (const image of shipped) expect(NO_JVM_IMAGES, f).toContain(repository(image));
    }
  });

  it("the Keycloak customer image sets the flag in its ENV, its entrypoint and its build check", () => {
    const dockerfile = read(KC, "Dockerfile");
    expect(dockerfile).toContain(`ENV JAVA_OPTS_APPEND="${JVM_MITIGATION}"`);
    expect(dockerfile).toMatch(/^ENTRYPOINT \["\/opt\/keycloak\/bin\/ipb-kc\.sh"\]$/m);
    expect(dockerfile).toMatch(/&& \/opt\/keycloak\/bin\/ipb-kc\.sh --ipb-verify-jvm \\\n/);
    // The entrypoint is the last instruction that sets it: nothing after it replaces it.
    expect(dockerfile.trimEnd().split("\n").at(-1)).not.toMatch(/^ENTRYPOINT/);
    expect(dockerfile.match(/^ENTRYPOINT/gm)).toHaveLength(1);
  });

  it("the entrypoint appends the flag last, refuses JVM variables that name it, and hands over to kc.sh", () => {
    const sh = read(KC, "ipb-kc.sh");
    expect(sh).toContain(`readonly IPB_JVM_MITIGATION="${JVM_MITIGATION}"`);
    expect(sh).toContain("for var in _JAVA_OPTIONS JDK_JAVA_OPTIONS JAVA_TOOL_OPTIONS; do");
    expect(sh).toContain(
      'export JAVA_OPTS_APPEND="${JAVA_OPTS_APPEND:+${JAVA_OPTS_APPEND} }${IPB_JVM_MITIGATION}"',
    );
    expect(sh).toMatch(/\nexec \/opt\/keycloak\/bin\/kc\.sh "\$@"\n$/);
    expect(sh.startsWith("#!/bin/bash\n")).toBe(true);
    expect(sh).toContain("set -euo pipefail");
  });

  it("no CRITICAL is waived: OWNER-WAIVER-CRIT-01 ended with the fixed Keycloak 26.8.2-3 (R1-D-375)", () => {
    const ignore = parse(read("infra/docker/trivyignore.yaml"));
    // CVE-2026-114938 and the four HIGH findings of the same OpenJDK build are fixed in 26.8.2-3's
    // java-21-openjdk-headless 1:21.0.13.1.2-1.2.el9 (RHSA-2026:100567); their waivers are gone and
    // any return of them fails the `containers` job.
    const openjdk = [
      "CVE-2026-114938",
      "CVE-2026-114939",
      "CVE-2026-114940",
      "CVE-2026-114941",
      "CVE-2026-114942",
    ];
    expect(ignore.vulnerabilities.filter((v) => openjdk.includes(v.id))).toEqual([]);
    expect(
      ignore.vulnerabilities.some((v) => String(v.statement).includes("OWNER-WAIVER-CRIT-01")),
    ).toBe(false);
    // The mitigation stays (defence in depth, the owner's order of 19 Nov) on the fixed base.
    expect(read(KC, "Dockerfile")).toContain(
      "keycloak/keycloak:26.8.4-2@sha256:d6fa62cdbf02f731d58ecc23d26dc90d3696a7bd839d6452189ad19b454bb165",
    );
  });
});
