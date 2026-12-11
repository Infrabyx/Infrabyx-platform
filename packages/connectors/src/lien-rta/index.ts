// LIEN_RTA adapters (Finbyx PR-FBX-909, R1-D-433, ADR-0019): `mf-central` (reference), `cams` and
// `kfintech`, stub-shaped [VERIFY], off (`int.lien_rta.<adapter>.enabled`) and unproven until the owner
// opens an account. `FakeLienRta` (@infrabyx/fakes) is the CI-green alternative. No migration.
export * from "./registrar.js";
