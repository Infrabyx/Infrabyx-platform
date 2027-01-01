// Erasing accounts, stored files and workspaces (docs/phases/R1-deletion-plan.md, approved 24 Dec 2026;
// R1-D-667; IPB-02-24, -80, -81). What a request, an approval, the register and the report hold.
// Everything is off until a platform setting and the product's own option both name the decision.
import { z } from "zod";
import type { Tx } from "./kernel.js";

/** `account`: one customer's account. `account_list`: accounts nobody ever signed in to. */
export const ERASURE_KINDS = ["account", "account_list", "objects", "workspace"] as const;
export type ErasureKind = (typeof ERASURE_KINDS)[number];

export interface ErasureKindRule {
  /** People who approve, besides the one who asks. */
  checkers: 1 | 2;
  /** The wait after the last approval. */
  waitHours: number;
  /** Whether a product may make the wait longer; never shorter. */
  waitFixed: boolean;
}
/** Floors in code: no setting and no option makes them smaller. */
export const ERASURE_RULES: Readonly<Record<ErasureKind, ErasureKindRule>> = {
  account: { checkers: 1, waitHours: 72, waitFixed: false },
  account_list: { checkers: 1, waitHours: 72, waitFixed: false },
  objects: { checkers: 1, waitHours: 72, waitFixed: false },
  workspace: { checkers: 2, waitHours: 168, waitFixed: true },
};
/** From the closing of the data to the first day it may be purged (IPB-02-24). */
export const ERASURE_CLOSED_DAYS = 30;
/** An approval lapses this long after it could first be used, for the closing and for the purge. */
export const ERASURE_LAPSE_DAYS = 14;
/** The first day of a purge that a product gives is at most eight years after the closing (PR-UDF-172). */
export const ERASURE_CLOSED_MAX_DAYS = 2922;
/**
 * An account that stays closed: how long before its day the checks are asked and, when needed, a new
 * approval; and by how much an open check moves the day.
 */
export const ERASURE_MOVE_DAYS = 7;
/** A message to the people concerned is sent at least this long before the closing and the purge. */
export const ERASURE_NOTICE_HOURS = 48;
export const ERASURE_MAX_TARGETS = 500;

/** The client's written yes to the erasure of its workspace: a stored file, by key and hash. */
export const ErasureAgreement = z.strictObject({
  /** The storage key; never a name or an address. */
  key: z
    .string()
    .min(1)
    .max(1024)
    .regex(/^[^\s@\p{Cc}]+$/u, "a key, never an address"),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** The day of the client's yes, in India. */
  on: z.iso.date(),
});
export type ErasureAgreement = z.infer<typeof ErasureAgreement>;

export const ErasureRequestInput = z.strictObject({
  kind: z.enum(ERASURE_KINDS),
  tenantId: z.string().min(1).max(255),
  /**
   * What is erased, by id or storage key: never a name or an address. For a workspace, its own id
   * alone; for one account, one id.
   */
  targets: z
    .array(
      z
        .string()
        .min(1)
        .max(1024)
        .regex(/^[^\s@\p{Cc}]+$/u, "an id or a key, never an address"),
    )
    .min(1)
    .max(ERASURE_MAX_TARGETS)
    .refine((t) => new Set(t).size === t.length, "each target once"),
  /**
   * PR-LD-75: files that a person deleted already and whose period is over. Two people of the platform's
   * own staff ask and approve, in place of the workspace's. For `objects` alone, and off by itself.
   */
  periodOver: z.literal(true).optional(),
  /**
   * PR-UDF-180: a workspace that has left. Three people of the product's own staff ask and approve, in
   * place of the workspace's, and the client's written yes is on record. For `workspace` alone, and off
   * by itself.
   */
  left: ErasureAgreement.optional(),
});
export type ErasureRequestInput = z.infer<typeof ErasureRequestInput>;

/** One place where data lies: a table, a bucket, an index, an account at the identity provider. */
export interface ErasurePlace {
  /** `^[a-z][a-z0-9_.:-]{0,127}$`, such as `docs.file` or `storage:documents`. */
  place: string;
  /** `erase`; `stay`: kept, and why; `elsewhere`: the platform cannot reach it, and who must. */
  does: "erase" | "stay" | "elsewhere";
  /** How many there are now. Null when nobody can count them, for `stay` and `elsewhere` only. */
  count: number | null;
  /** Needed for `stay` and `elsewhere`: no personal data. */
  why?: string;
}

export type ErasureEndState = "done" | "incomplete" | "cancelled" | "lapsed";
export type ErasureState =
  /** Waits for its approvals. With `closedAt`: closed, and its approval has grown old (`staysClosed`). */
  | "requested"
  /** Approved; the wait runs, or a checker may close the data. */
  | "approved"
  | "closed"
  | "running"
  | "held"
  | ErasureEndState;

/** Why a run stands still or a step is refused. `unknown`: a check gave no clear answer. */
export type ErasureStop =
  | "hold"
  | "open_request"
  | "retention"
  /** A workspace that has left: its exit is not complete, or the client's written yes is not there. */
  | "exit"
  | "switched_off"
  | "unknown";

export interface Erasure {
  id: string;
  tenantId: string;
  kind: ErasureKind;
  product: string;
  /** The owner's recorded decision that switched this on. */
  decision: string;
  targets: string[];
  state: ErasureState;
  requestedBy: string;
  requestedAt: Date;
  /** How many have to approve in this round. */
  checkers: number;
  /** Of this round alone. */
  approvals: Array<{ by: string; via: "tenant" | "platform"; role: string; at: Date }>;
  /** When a checker may close the data; null until every checker has approved. */
  opensAt: Date | null;
  closedAt: Date | null;
  /** The first day of the purge. */
  purgeAt: Date | null;
  startedAt: Date | null;
  heldWhy: ErasureStop | null;
  endedAt: Date | null;
  /** What the request showed. */
  plan: ErasurePlace[];
  report: SignedErasureReport | null;
  /** Repeated from the register after a restore. */
  repeated: boolean;
  /** Once closed, only a cancellation by two people opens it again (PR-UDF-172). */
  staysClosed: boolean;
  /** Asked for and approved by the platform's staff, for files whose period is over (PR-LD-75). */
  periodOver: boolean;
  /** Asked for and approved by the product's staff, for a workspace that has left (PR-UDF-180). */
  left: ErasureAgreement | null;
  /** 1, and one more each time that an approval grew old while the account stayed closed. */
  round: number;
  /** The first of the two people who open such an account again; it counts for 14 days. */
  cancelAsked: { by: string; at: Date } | null;
}

export interface ErasureReport {
  format: "infrabyx-erasure/1";
  erasure_id: string;
  tenant_id: string;
  kind: ErasureKind;
  product: string;
  decision: string;
  state: "done" | "incomplete";
  started_at: string;
  ended_at: string;
  /** The day after which no backup holds a copy. */
  backups_until: string;
  places: Array<{
    place: string;
    does: ErasurePlace["does"];
    erased: number;
    /** Counted again at the end; null when nobody can count them. */
    left: number | null;
    why?: string;
  }>;
  /** The number of its entry in the register. */
  register: number;
}
export interface ErasureSignature {
  alg: string;
  digest_alg: "sha-256";
  key_id: string;
  created_at: string;
  cert_chain_ref: string | null;
  value: string;
}
export interface SignedErasureReport {
  report: ErasureReport;
  /** A signature record of `@infrabyx/crypto` over the report in canonical form. */
  signature: ErasureSignature;
}

/** One entry of the register outside the database. Ids still point to people: personal data. */
export interface ErasureRegisterEntry {
  format: "infrabyx-erasure-register/1";
  no: number;
  /** SHA-256 of the entry before it; null in the first one. */
  previous: string | null;
  phase: "first" | "open" | "close";
  at: string;
  erasure_id?: string;
  tenant_id?: string;
  kind?: ErasureKind;
  product?: string;
  decision?: string;
  targets?: string[];
  /** Nothing newer than this is ever touched, also when the erasure is repeated. */
  cutoff?: string;
  /** Who asked, approved, closed and started, with the times: the evidence of the approval. */
  evidence?: Record<string, unknown>;
  /** What the handler needs to do the same again, such as versions of files. */
  extra?: Record<string, unknown>;
  state?: ErasureEndState;
}

export type ErasureNoticeKind =
  | "requested"
  | "closing"
  | "closed"
  | "purging"
  | "done"
  | "cancelled"
  | "lapsed"
  /** For the checkers: an account stays closed, and its approval has grown old. */
  | "approve_again"
  /** For the owners: somebody who approved signed in to the closed workspace, to start (PR-UDF-180). */
  | "checker_signed_in";
/**
 * One checker of a closed workspace, let in for the start alone (PR-UDF-180). Keep it on your server,
 * by a cookie of its own; it opens nothing else.
 */
export interface ErasureVisit {
  erasureId: string;
  tenantId: string;
  personId: string;
  /** 15 minutes after the sign-in. */
  until: Date;
  /** `cancel` only for who may cancel alone: who asked, or an owner. */
  may: readonly ("start" | "cancel")[];
}
export const ERASURE_VISIT_MINUTES = 15;

export interface ErasureNotice {
  notice: ErasureNoticeKind;
  erasureId: string;
  tenantId: string;
  kind: ErasureKind;
  targets: readonly string[];
  /** The earliest day of the closing and of the purge. Null while nobody has approved. */
  closesAt: Date | null;
  purgesAt: Date | null;
  /** The platform's staff asked, because the period of these deleted files is over (PR-LD-75). */
  periodOver?: true;
  /** The product's staff asked, because this workspace has left (PR-UDF-180). */
  left?: true;
}

/** What a handler is told for each step. */
export interface ErasureWork {
  id: string;
  tenantId: string;
  targets: readonly string[];
  /** Nothing created later is touched. Null before the start: a `close` that has one is a repetition. */
  cutoff: Date | null;
  /** The plan as it was asked for; from a new round on, that round's. Absent while it is first made. */
  plan?: readonly ErasurePlace[];
  /** Only for the `close` of a repetition, and always there: what `registerExtra` gave to the register then. */
  extra?: Readonly<Record<string, unknown>>;
  /** These files were deleted already: `reopen` leaves them deleted (PR-LD-75). */
  periodOver?: true;
  /** The client's written yes, for a workspace that has left (PR-UDF-180). */
  left?: Readonly<ErasureAgreement>;
}

/**
 * What one kind of erasure does. `close`, `reopen` and `eraseBatch` may run again after a failure:
 * each does what is still missing, and nothing twice.
 */
export interface ErasureHandler {
  /**
   * Every place that holds data of the targets, with its count. It throws when a place is found that
   * nobody named, and nothing can then be asked for.
   */
  plan(tx: Tx, w: ErasureWork): Promise<ErasurePlace[]>;
  /**
   * Nobody signs in, and nothing is shown, sent or processed from now on. Keep the mark by the id of
   * the erasure: two erasures can close the same data, and the end of one must not open the other's.
   */
  close(tx: Tx, w: ErasureWork): Promise<void>;
  /** Asked before a person's start is accepted: it throws when the purge could not go through now. */
  ready?(tx: Tx, w: ErasureWork): Promise<void>;
  /** The way back after a cancellation or a lapse of a closed erasure. */
  reopen(tx: Tx, w: ErasureWork): Promise<void>;
  /** For the register: what a repetition needs besides the ids. Called before the first batch. */
  registerExtra?(tx: Tx, w: ErasureWork): Promise<Record<string, unknown>>;
  /**
   * Erase at most `size` of one place of the plan. `finished`: nothing is left there that may go.
   * Called while the lock is held and after the checks, in the transaction that keeps the progress.
   * `passed`: how many were looked at in this batch and stay for a reason. A batch that neither
   * erases nor passes anything ends the place too; what is left there makes the end "incomplete".
   */
  eraseBatch(
    tx: Tx,
    w: ErasureWork & { place: string; size: number; cutoff: Date },
  ): Promise<{ erased: number; finished: boolean; passed?: number }>;
  /** Every place counted again, at the end. */
  remaining(tx: Tx, w: ErasureWork): Promise<ErasurePlace[]>;
}

/** `clear`, or it stops. Anything but exactly `clear` counts as an obstacle, also an error. */
export type ErasureCheck = (
  tx: Tx,
  w: ErasureWork & { kind: ErasureKind },
) => Promise<"clear" | "stop">;
/** All three are needed: a product that leaves one out cannot switch an erasure on. */
export interface ErasureChecks {
  /** A legal hold. */
  hold: ErasureCheck;
  /** A request about the same data that is not answered yet. */
  openRequest: ErasureCheck;
  /** A legal retention period that has not ended. */
  retention: ErasureCheck;
}
