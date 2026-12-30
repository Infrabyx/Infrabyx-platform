// AA_FIU adapters (OWNER-QUESTIONS #97, R1-D-43, R1-D-61, R1-D-777): `setu-aa`, Setu's FIU APIs, the
// first Account Aggregator technology service provider in the owner's order, and `cashfree-aa`, the
// second. Each is off behind `int.aa_fiu.<vendor>.enabled` and `unproven` until its sandbox exists;
// built against a stub meanwhile.
export * from "./cashfree.js";
export * from "./setu.js";
