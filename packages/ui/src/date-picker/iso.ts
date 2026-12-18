// The picker's date helper, outside the client view so a server module can call it (PR-FBX-991): a
// value a server module imports from a "use client" module is a client reference, not the value.

/** "2026-11-30" → "30-11-2026". */
export const displayIso = (iso: string) => iso.split("-").reverse().join("-");
