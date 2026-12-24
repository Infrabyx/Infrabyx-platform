// A provider's own limits, one for each group of its endpoints (Operations Hub PR-OH-33): a provider
// may count one group apart from everything else, for example ten calls a second beside a hundred an
// hour. It is better to wait here than to be refused there.
//
// The counts are kept by this process. With several senders, give each its share of the limit, or
// send from one worker. For a limit shared by every pod use `RateLimiter` of `@infrabyx/tenancy`.

export interface EndpointLimit {
  /** Most calls in any second. */
  perSecond?: number;
  /** Most calls in any minute. */
  perMinute?: number;
  /** Most calls in any hour. */
  perHour?: number;
}

const SPANS = [
  ["perSecond", 1_000],
  ["perMinute", 60_000],
  ["perHour", 3_600_000],
] as const;
const MAX_CALLS = 1_000_000;

export class EndpointLimits<G extends string> {
  private readonly calls = new Map<G, number[]>();

  constructor(
    private readonly limits: Readonly<Record<G, EndpointLimit>>,
    private readonly now: () => number = Date.now,
  ) {
    for (const [group, limit] of Object.entries<EndpointLimit>(limits))
      for (const [name] of SPANS) {
        const n = limit[name];
        if (n !== undefined && !(Number.isInteger(n) && n >= 1 && n <= MAX_CALLS))
          throw new RangeError(`${group}.${name} is a whole number from 1 to ${MAX_CALLS}`);
      }
  }

  /** Take one call of the group now (0), or say in how many milliseconds there is room for it. */
  take(group: G): number {
    const limit = Object.hasOwn(this.limits, group) ? this.limits[group] : undefined;
    if (!limit) throw new RangeError(`no limit is set for the group ${group}`);
    const at = this.now();
    const longest = SPANS.reduce((ms, [name, span]) => (limit[name] ? span : ms), 0);
    if (longest === 0) return 0;
    const kept = (this.calls.get(group) ?? []).filter((t) => t > at - longest);
    this.calls.set(group, kept);
    const wait = Math.max(
      ...SPANS.map(([name, span]) => {
        const n = limit[name];
        // With n calls in the last span, the oldest of them has to leave it first.
        return n === undefined || kept.length < n
          ? 0
          : Math.max(0, kept[kept.length - n]! + span - at);
      }),
    );
    if (wait === 0) kept.push(at);
    return wait;
  }
}
