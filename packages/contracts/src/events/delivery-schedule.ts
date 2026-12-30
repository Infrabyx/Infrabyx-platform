// When a message to another product is tried again (IPB-10 §10.4.5.3; Ecosystem Spec §3.4): growing
// pauses for 72 hours, then the dead letters. The sender of `@infrabyx/connectors` and the outbox
// relay of `@infrabyx/tenancy` use the same one (PR-LD-68 (3); R1-D-771).

/**
 * When each attempt falls, in seconds after the first: IPB-10 §10.4.5.3 up to eight hours, then every
 * eight hours up to the 72 of Ecosystem Spec §3.4. (The Standard's "attempt 24" would be five days.)
 */
export const WEBHOOK_ATTEMPT_OFFSETS: readonly number[] = Object.freeze([
  0,
  5,
  30,
  120,
  600,
  1800,
  3600,
  7200,
  14_400,
  ...Array.from({ length: 9 }, (_, i) => (i + 1) * 28_800),
]);

/**
 * When to try again after attempt number `attempt` (the first is 1), with 20 per cent either way so
 * that many deliveries do not come at one moment. Null after the last one, three days on: the
 * delivery belongs to the dead letters, and somebody on both sides is told.
 */
export function nextAttemptAt(o: {
  attempt: number;
  now: Date;
  retryAfterSeconds?: number;
  /** 0 up to 1; default `Math.random`. */
  random?: () => number;
}): Date | null {
  if (!Number.isInteger(o.attempt) || o.attempt < 1)
    throw new RangeError("the first attempt is number 1");
  const next = WEBHOOK_ATTEMPT_OFFSETS[o.attempt];
  if (next === undefined) return null;
  const wait = next - (WEBHOOK_ATTEMPT_OFFSETS[o.attempt - 1] as number);
  const spread = wait * (0.8 + 0.4 * (o.random ?? Math.random)());
  return new Date(o.now.getTime() + Math.max(spread, o.retryAfterSeconds ?? 0) * 1000);
}
