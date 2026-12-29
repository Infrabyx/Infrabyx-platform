// The ESCROW and FX stand-ins keep the rules of their ports (ADR-0022; R1-D-747).
import { defineContractSuite } from "../contract.js";
import { FakeEscrow, escrowContractCases } from "./escrow.js";
import { FakeFx, fxContractCases } from "./fx.js";

const now = Date.parse("2026-12-29T20:00:00Z"); // 30 December, 01:30 in India
const escrow = new FakeEscrow({ now: () => now });
defineContractSuite(
  "ESCROW",
  () => escrow,
  escrowContractCases({
    payIn: (a, n, f) => escrow.payIn(a, n, f),
    settle: (a, n, f) => escrow.settle(a, n, f),
    setState: (a, s) => escrow.setState(a, s),
    day: () => "2026-12-30",
  }),
);

const fx = new FakeFx();
defineContractSuite("FX", () => fx, fxContractCases({ publish: (r) => void fx.publish(r) }));
