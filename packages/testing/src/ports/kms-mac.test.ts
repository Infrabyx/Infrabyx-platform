// PR-FBX-90 (R1-D-436): the KMS MAC contract cases on the unit leg, against LocalKms. AwsKms and
// VaultTransit run the same cases on their hermetic legs (connectors). LocalKms keys are derived
// from a public seed, so here the MAC can also be checked against a fixed computation.
import { expect, it } from "vitest";
import { LocalKms, hmacSha256, localDevKey, toHex } from "@infrabyx/crypto";
import { defineContractSuite } from "../contract.js";
import { kmsMacContractCases } from "./kms-mac.js";

defineContractSuite(
  "KMS",
  () => new LocalKms(),
  kmsMacContractCases(() => ({
    tenant: "tnt_mac",
    symmetric: "local:platform",
    signing: "local:sign:regulated-contract",
    unknown: ["arn:aws:kms:ap-south-1:000000000000:key/none", "no-such-key"],
  })),
);

it("PR-FBX-90: LocalKms.mac is HMAC-SHA256 under the derived key (a fixed computation)", async () => {
  const id = "local:mac:fixed-vector";
  const m = new TextEncoder().encode("loan_01HZX");
  expect(toHex(await new LocalKms().mac(id, m))).toBe(toHex(hmacSha256(localDevKey(id), m)));
});
