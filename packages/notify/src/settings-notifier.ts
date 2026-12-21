// The NOTIFY side of `@infrabyx/config`'s `SettingVersionObserver` (owner question #312,
// R1-D-511): a settings version approved for a later instant goes out as
// `settings.change_scheduled` to its maker and the person who decided it, and a scheduled version
// taking effect as `settings.change_effective` to its maker and the members of the key's owner
// function. Recorded inside the version's transaction (`enqueue`), so a rolled-back change sends
// nothing; never the value. Members of a function come from the product (the identity directory).
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";
import type { NotifyService } from "./service.js";

/** What `@infrabyx/config` passes (its `SettingVersionNotice`), restated to keep notify's deps. */
export interface SettingVersionNoticeLike {
  versionId: string;
  key: string;
  effectiveFrom: string;
  makerId: string;
  decidedBy: string | null;
  owner: string | null;
}

export function notifySettingsNotifier(
  notify: NotifyService,
  members: (ctx: KernelContext, fn: string) => Promise<readonly string[]>,
): {
  scheduled(tx: Tx, v: SettingVersionNoticeLike): Promise<void>;
  effective(tx: Tx, v: SettingVersionNoticeLike): Promise<void>;
} {
  const send = async (
    tx: Tx,
    cls: "settings.change_scheduled" | "settings.change_effective",
    v: SettingVersionNoticeLike,
    refs: Iterable<string | null>,
  ) => {
    // People only: a service or the pipeline (the activation sweep) has no in-app list.
    const to = [...new Set([...refs].filter((r): r is string => !!r && r.startsWith("usr_")))];
    if (!to.length) return;
    await notify.enqueue(tx, {
      class: cls,
      to: to.sort().map((ref) => ({ ref })),
      vars: { key: v.key, id: v.versionId, effective_from: v.effectiveFrom },
      deepLink: `/settings/changes/${v.versionId}`,
      idempotencyKey: `${cls}:${v.versionId}`,
    });
  };
  return {
    async scheduled(tx, v) {
      await send(tx, "settings.change_scheduled", v, [v.makerId, v.decidedBy]);
    },
    async effective(tx, v) {
      const owners = v.owner ? await members(tx.ctx, v.owner) : [];
      await send(tx, "settings.change_effective", v, [v.makerId, ...owners]);
    },
  };
}
