// Findings: a data defect is returned, never thrown (plan §1). A finding names where the defect is
// (line, segment, field) and never the value, so a stored or logged report holds no borrower data
// (owner, R1-D-401 (5)).

export type FindingSeverity = "error" | "warning";

export interface Finding {
  /** A stable code, such as `pan_invalid`; the catalogue is each checker's. */
  readonly code: string;
  readonly severity: FindingSeverity;
  /** The file's line, from 1, where there is one. */
  readonly line?: number;
  /** The segment identifier (`BS`, `CR`, …) the finding is about. */
  readonly segment?: string;
  /** The field's number in the format pack (1 is the segment identifier). */
  readonly field?: number;
}
