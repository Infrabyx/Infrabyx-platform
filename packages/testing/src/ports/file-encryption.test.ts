// The FILE_ENCRYPTION stand-in keeps the rules of its port (ADR-0023; R1-D-757).
import { defineContractSuite } from "../contract.js";
import { MemoryStorage } from "@infrabyx/fakes";
import { FakeFileEncryption, fileEncryptionContractCases } from "./file-encryption.js";

const storage = new MemoryStorage();
const fingerprint = "AB".repeat(20);
const port = new FakeFileEncryption({
  storage,
  recipients: {
    bureau: { fingerprint },
    ended: { fingerprint, problem: "key_expired" },
    withdrawn: { fingerprint, problem: "key_revoked" },
  },
});
defineContractSuite(
  "FILE_ENCRYPTION",
  () => port,
  fileEncryptionContractCases({
    storage,
    prefix: "tenant/tnt_fileenc/bureau",
    good: { name: "bureau", fingerprint },
    bad: { key_expired: "ended", key_revoked: "withdrawn" },
  }),
);
