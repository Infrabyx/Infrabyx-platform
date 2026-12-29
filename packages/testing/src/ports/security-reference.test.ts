// The SECURITY_REFERENCE stand-in keeps the rules of its port (ADR-0023; R1-D-751).
import { defineContractSuite } from "../contract.js";
import { FakeSecurityReference, securityReferenceContractCases } from "./security-reference.js";

const fake = new FakeSecurityReference();
defineContractSuite(
  "SECURITY_REFERENCE",
  () => fake,
  securityReferenceContractCases({
    publishListings: (f) => fake.publishListings(f),
    publishAction: (a) => void fake.publishAction(a),
  }),
);
