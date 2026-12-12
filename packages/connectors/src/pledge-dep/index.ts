// PLEDGE_DEP adapters (Finbyx PR-FBX-909, R1-D-433, ADR-0019): `cdsl-las` (reference) and
// `nsdl-epledge` (second), stub-shaped [VERIFY], off (`int.pledge_dep.<adapter>.enabled`) and unproven
// until the owner opens a depository account. `FakePledgeDepository` (@infrabyx/fakes) is the CI-green
// alternative. No migration: the depository is the system of record for the encumbrance.
export * from "./depository.js";
