// The product roles this api gives its seed personas, by persona key (LDC-69, R1-D-325), e.g.
// `{ ld_client_admin: ["LD_CLIENT_ADMIN"] }`. Kept apart from `adapters.ts` and free of side effects:
// `pnpm dev:up` imports the built `dist/seed/persona-roles.js` before the credentials step, so the
// local realm holds these roles (PR-OH-13 (b)); `adapters.ts`, which validates the environment on
// import, re-exports them for `infrabyx-seed credentials`. The reference api adds none.
import type { PersonaRoles } from "@infrabyx/seed";

export const personaRoles: PersonaRoles = {};
