// `.docx` to ODT with LibreOffice itself (PR-UDF-094; R1-D-755): the one of the Gotenberg image, in a
// container without a network. Two of the filed templates, so that tables, numbering, headers and a
// letterhead go through it.
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TEST_IMAGES } from "@infrabyx/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { odtProblems, SofficeOdtConverter } from "../soffice.js";

const filed = (rel: string) =>
  new Uint8Array(
    readFileSync(
      fileURLToPath(
        new URL(`../../../../../docs/regulatory-templates/Templates/${rel}`, import.meta.url),
      ),
    ),
  );

describe("a filed .docx to ODT, without a network", () => {
  let dir: string;
  let c: SofficeOdtConverter;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "soffice-contract-"));
    chmodSync(dir, 0o755);
    c = new SofficeOdtConverter({
      enabled: () => true,
      workDir: dir,
      timeoutMs: 180_000,
      // The folder of the run under the same path, as this user, and nothing else.
      command: [
        "docker",
        "run",
        "--rm",
        "--network",
        "none",
        "--read-only",
        "--tmpfs",
        "/tmp",
        "--cap-drop",
        "ALL",
        "--user",
        `${process.getuid!()}:${process.getgid!()}`,
        "-v",
        `${dir}:${dir}`,
        "-e",
        "HOME=/tmp",
        "--entrypoint",
        "soffice",
        TEST_IMAGES.gotenberg.image,
      ],
    });
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.each([
    "NBFC Policies/Acceptance of Public Deposits/Annexures/PD-A02 Deposit Receipt.docx",
    "NBFC Policies/Managing Risks in Outsourcing/Annexures/OUT-A03 Outsourcing Agreement Clause Checklist.docx",
  ])(
    "%s",
    async (rel) => {
      const docx = filed(rel);
      const odt = await c.convertDocxToOdt(docx);
      expect(odtProblems(odt, docx)).toEqual([]);
      expect(odt.byteLength).toBeGreaterThan(5_000);
      expect(readdirSync(dir)).toEqual([]);
    },
    240_000,
  );
});
