// OWNER-KMS-SIGN-01 (R1-D-426): the KMS signing contract cases on the unit leg, against LocalKms
// (`fakeKms`). AwsKms and VaultTransit run the same cases on their hermetic legs (connectors).
import { LocalKms } from "@infrabyx/crypto";
import { defineContractSuite } from "../contract.js";
import { kmsSigningContractCases } from "./kms-signing.js";

defineContractSuite(
  "KMS",
  () => new LocalKms(),
  kmsSigningContractCases(() => ({
    signing: "local:sign:regulated-contract",
    symmetric: "local:platform",
    http: "local:sign-ed25519:contract",
  })),
);
