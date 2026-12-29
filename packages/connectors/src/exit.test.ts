import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PORT_CATALOGUE } from "@infrabyx/contracts/ports";
import { PORT_EXIT } from "./exit.js";

const SRC = fileURLToPath(new URL(".", import.meta.url));
/**
 * Adapter folders under src/ and their ports (`llm` is LLM; shared folders have no port;
 * `provisioning` consumes an Ecosystem event and is not an IPB-01 port, R1-D-68; `web-snapshot` is
 * a platform service over EGRESS, STORAGE and AV, R1-D-176; `upload` is the IPB-02-44 step after
 * the AV scan, over MEDIA, R1-D-292; `connections` chooses among adapters, R1-D-760; `intake` is a service over AV, STORAGE and CRYPTO, R1-D-675).
 */
const NOT_PORTS = new Set([
  "__tests__",
  "ai",
  "connections",
  "content-coding",
  "core",
  "intake",
  "messaging",
  "provisioning",
  "upload",
  "web-snapshot",
]);
const portFolders = readdirSync(SRC).filter(
  (d) => statSync(join(SRC, d)).isDirectory() && !NOT_PORTS.has(d),
);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === "__tests__" ? [] : sources(p);
    return p.endsWith(".ts") && !p.endsWith(".test.ts") ? [readFileSync(p, "utf8")] : [];
  });
}

describe("PORT_EXIT (IPB-01 §01.4.13)", () => {
  it("has one entry for every port this package builds adapters for, and only catalogue ports", () => {
    const ports = PORT_EXIT.map((e) => e.port);
    expect(new Set(ports).size).toBe(ports.length);
    for (const d of portFolders) expect(ports).toContain(d.toUpperCase().replace(/-/g, "_"));
    for (const p of ports) expect(Object.keys(PORT_CATALOGUE)).toContain(p);
  });

  it("names adapters that exist in this package (their descriptor names)", () => {
    const text = sources(SRC).join("\n");
    for (const e of PORT_EXIT)
      for (const name of e.pending ? [e.primary] : [e.primary, e.exitTarget])
        expect(
          text.includes(`"${name}"`) || text.includes(`"${name.replace(/-/g, "_")}"`),
          `${e.port}: adapter ${name}`,
        ).toBe(true);
  });

  it("an exit target is missing only with its reason, and never for the ports PL6 drilled", () => {
    for (const e of PORT_EXIT)
      if (e.pending) {
        expect(e.exitTarget, e.port).toBe("none");
        expect(e.pending.length, e.port).toBeGreaterThan(20);
      } else expect(e.exitTarget, e.port).not.toBe("none");
    // AA_FIU: the second vendor waits for its document and sandbox (owner answer #97, R1-D-61).
    expect(PORT_EXIT.filter((e) => e.pending).map((e) => e.port)).toEqual([
      "AA_FIU",
      "VIDEO_MEET",
      "DOCGEN",
      // MAILBOX: Microsoft Graph needs an account (R1-D-621).
      "MAILBOX",
      "OCR",
      // AV: the alternatives need an external account the owner has not chosen (R1-D-117).
      "AV",
      // PDF: only the in-process text extractor exists (PR-LDC-39, R1-D-160).
      "PDF",
      // EGRESS: the IPB-01 alternative is the network layer (cloud NAT with egress rules, R1-D-176).
      "EGRESS",
      // ACCOUNTING: SAP and Zoho Books only when a tenant needs them (R1-D-122, R1-D-178).
      "ACCOUNTING",
      // SEARCH: Amazon OpenSearch is a paid service, so it waits for the owner (R1-D-604).
      "SEARCH",
    ]);
  });

  it("states a data-move method and the lock-in residue for every port", () => {
    for (const e of PORT_EXIT) {
      expect(e.dataMove.length, e.port).toBeGreaterThan(10);
      expect(e.lockIn.length, e.port).toBeGreaterThan(3);
      expect(["S", "M", "L"]).toContain(e.volumeClass);
    }
  });
});
