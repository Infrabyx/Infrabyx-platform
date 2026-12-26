// Kill switches (IPB-03-48, 03-49; PL4 plan §3.5). The switches are settings keys: `ai.kill.all`,
// `ai.kill.adapter.<key>`, `ai.kill.feature.<key>` and `ai.kill.tenant`, plus the tenant's
// `ai.enabled`. They turn on at once and turn off only through a checker (`mc_deactivate` in the
// settings registry). Reads are cached for at most 30 seconds, so a change reaches every gateway
// instance within 60 seconds. A switch that cannot be read counts as on once its last value has aged.
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { isBool, readSettingOr, type ExplainedSetting } from "@infrabyx/contracts/setting-read";

/** The slice of `SettingsService` the gateway reads. */
export interface SettingsReader {
  get(ctx: KernelContext, key: string): Promise<unknown>;
  /** Used in place of `get` where it is given. A wrapper hands it on: see `SettingSource`. */
  explain?(ctx: KernelContext, key: string): Promise<ExplainedSetting>;
}

/** `ld.summarise_document` → `ld_summarise_document`: the `{feature}`/`{key}` segment of a key. */
export const keySegment = (s: string): string => s.toLowerCase().replace(/[^a-z0-9_-]/g, "_");

export interface KillState {
  /** The first switch found on, or null. `ai.enabled=false` reports as `ai.enabled`. */
  on: string | null;
  /**
   * No switch was found on, but `on` could not be read. Nothing may start or go on, but nobody has
   * stopped anything, so do not undo work for it.
   */
  unread?: true;
}

export class KillSwitches {
  private readonly cache = new Map<string, { at: number; value: boolean }>();
  constructor(
    private readonly settings: SettingsReader,
    private readonly o: { cacheSeconds?: number; now?: () => number } = {},
  ) {}

  private async flag(
    ctx: KernelContext,
    key: string,
    onWhen: boolean,
  ): Promise<boolean | "unread"> {
    const now = (this.o.now ?? Date.now)();
    const ttl = (this.o.cacheSeconds ?? 30) * 1000;
    const ck = `${ctx.tenantId}|${key}`;
    const hit = this.cache.get(ck);
    if (hit && now - hit.at < ttl) return hit.value;
    const o = { is: isBool, unreadable: "unread", used: "strict" } as const;
    const v = await readSettingOr(this.settings, ctx, key, o);
    // Fail closed (IPB-03-20): an older "off" is not kept, or a stop pulled meanwhile would be missed.
    // Not cached, so the next run asks again.
    if (v === "unread") return v;
    this.cache.set(ck, { at: now, value: v === onWhen });
    return v === onWhen;
  }

  /** Gateway-level switches for this tenant and feature (IPB-AI-001 when one is on). */
  async gateway(ctx: KernelContext, featureKey: string): Promise<KillState> {
    let unread: string | null = null;
    for (const [key, onWhen] of [
      ["ai.enabled", false],
      ["ai.kill.all", true],
      ["ai.kill.tenant", true],
      [`ai.kill.feature.${keySegment(featureKey)}`, true],
    ] as const) {
      const v = await this.flag(ctx, key, onWhen);
      if (v === true) return { on: key };
      if (v === "unread") unread ??= key;
    }
    return unread ? { on: unread, unread: true } : { on: null };
  }

  /** True when the provider-level switch for an adapter is on (IPB-03-49). */
  async adapterKilled(ctx: KernelContext, adapterKey: string): Promise<boolean> {
    return (await this.flag(ctx, `ai.kill.adapter.${keySegment(adapterKey)}`, true)) !== false;
  }

  /** Forget cached values (on a SettingChanged signal for an `ai.kill.*` key). */
  invalidate(): void {
    this.cache.clear();
  }
}
