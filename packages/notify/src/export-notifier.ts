// The notice of a full export that one person made alone in a personal workspace (PR-LD-21; owner,
// 24 Dec 2026; R1-D-599): `personalWorkspace.tell` of `@infrabyx/export`. It goes to that person as
// `export.sole_member`, by e-mail and in the app, whatever they have switched off, and is recorded
// inside the export's transaction (`enqueue`). It names the job and the time, never the data.
import type { Tx } from "@infrabyx/contracts/kernel";
import type { NotifyService } from "./service.js";

/** What `@infrabyx/export` passes (its `SoleMemberExportNotice`), restated to keep notify's deps. */
export interface SoleMemberExportNoticeLike {
  jobId: string;
  userId: string;
  requestedAt: string;
}

export const notifySoleMemberExport =
  (notify: Pick<NotifyService, "enqueue">) =>
  async (tx: Tx, n: SoleMemberExportNoticeLike): Promise<void> => {
    await notify.enqueue(tx, {
      class: "export.sole_member",
      to: [{ ref: n.userId }],
      vars: { id: n.jobId, requested_at: n.requestedAt },
      deepLink: `/settings/exports/${n.jobId}`,
      idempotencyKey: `export.sole_member:${n.jobId}`,
    });
  };
