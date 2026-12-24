import { defineContractSuite } from "../contract.js";
import { FakeMailbox, mailboxContractCases } from "./mailbox.js";

defineContractSuite(
  "MAILBOX",
  () => new FakeMailbox(),
  mailboxContractCases<FakeMailbox>({
    deliver: (p, raw, at) => p.deliver(raw, at),
    renumber: (p) => p.renumber(),
  }),
);
