// How far each part of the returns desk is proved. `unproven` stays until a product has compared the part with
// the tool in use, on the tests and on filed returns, and the owner says so (PR-OH-53).

export interface ReturnsDeskProof {
  readonly part: string;
  readonly status: "unproven" | "proven";
  /** What its golden tests compare it with; null where none exists. */
  readonly golden: string | null;
}
const TOOL = "the outputs of the owner's tool on invented companies";
export const RETURNS_DESK_PROOF: readonly ReturnsDeskProof[] = [
  { part: "applicability, dates and status", status: "unproven", golden: TOOL },
  { part: "events", status: "unproven", golden: TOOL },
  { part: "late report", status: "unproven", golden: TOOL },
  { part: "import of source data", status: "unproven", golden: TOOL },
  { part: "DNBS-02 working", status: "unproven", golden: "the owner's workbook, recalculated" },
  { part: "NIL DNBS-13", status: "unproven", golden: TOOL },
  { part: "NIL DNBS-08", status: "unproven", golden: null },
  { part: "NIL DNBS-09", status: "unproven", golden: null },
  { part: "consumer pre-check", status: "unproven", golden: TOOL },
];
