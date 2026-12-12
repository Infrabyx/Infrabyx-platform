// @infrabyx/registers — regulatory registers (ADR-0016): a versioned, tenant-scoped row store with
// RLS, a retention trigger (no row deleted before its date, no purge) and maker-checker per row,
// driven by `@infrabyx/contracts/registers` `RegisterDefinition`. Published from 1.0.0 (R1-D-335).
// Migrations: `registers/0001_init.sql` and `0002_sealed.sql` (sealed REGULATED values, R1-D-330),
// applied by `infrabyx-migrate` when this package is installed.
export const PACKAGE_NAME = "@infrabyx/registers" as const;
export * from "./store.js";
export * from "./derive.js";
